// The energy battery (routes/insights.ts GET /api/members/{id}/battery, notify.ts heads-up): a rough
// daily guess at how much energy a person has, for someone who finds a full day hard to keep up with.
// Pure and deterministic, no AI. Each day starts from a charge (sleep, feelings, recent days) and
// drains with what the day asks (events, chore points, a goal). Every point comes with its reason, so
// nothing is a hidden score. The person's own evening "How drained do you feel?" answers (sealed with
// the day's Temp check) calibrate it: `calibrate` compares what it said with how they felt, and the
// average gap nudges their drain. The method is in docs/using/battery.md.
//
// The weights are a rough guide picked by hand, not a measurement: keep them here, in one place,
// and keep the docs' table in step with them.
import type { Sleep } from './insights.ts';
import { msg, tm, words, type Lang } from './i18n.ts';

export const SLEEP_CHARGE: Record<Sleep, number> = { great: 100, good: 75, ok: 60, poorly: 40, terrible: 25 };
export const SLEEP_DAYS = 7;
export const USUAL_CHARGE = 65; // no sleep answers in the last week to go on
export const FEELING_COST: Record<string, number> = { tired: 10, awful: 10, sore: 5, bad: 5 };
// The answers' words in a reason ("Sleep: good", "Feeling tired"): the ones that can show.
const ANSWER_WORDS: Record<string, string> = { great: msg('great'), good: msg('good'), ok: msg('ok'), poorly: msg('poorly'), terrible: msg('terrible'), tired: msg('tired'), awful: msg('awful'), sore: msg('sore'), bad: msg('bad') };
export const LATE_YESTERDAY = 10; // an event ended after 8 PM the day before
export const RECENT_DAYS = 3; // busy days this far back lower the start...
export const BUSY_DAY = 40; // ...a day with this much planned workload, before calibration...
export const BUSY_COST = 5; // ...by this much each
export const EVENT = 10; // each timed event: getting ready, going, switching back
export const LONG_HOUR = 5; // each hour an event runs past its first...
export const LONG_MAX = 3; // ...up to this many hours
export const BACK_TO_BACK = 5; // an event starting under 15 minutes after the one before ends
export const BACK_TO_BACK_MINUTES = 15;
export const LATE_EVENING = 10; // the day's events end after 8 PM
export const CHORE_POINTS = 2; // chores drain 1 for every this many points (rounded up)...
export const CHORE_MAX = 15; // ...up to this much a day
export const GOAL = 5; // a Temp check goal for the day
export const LOW = 25; // a day ending under this (with something planned) gets a heads-up
export const HISTORY_DAYS = 7; // today and the 6 days before
export const FORECAST_DAYS = 3; // after today
// Calibration from "How drained do you feel?": each answer's range of levels by evening.
export const DRAINED_ANSWERS = ['full', 'ok', 'low', 'empty'] as const;
export type Drained = (typeof DRAINED_ANSWERS)[number];
export const FELT: Record<Drained, [number, number]> = { full: [75, 100], ok: [50, 74], low: [25, 49], empty: [0, 24] };
export const CALIBRATE_DAYS = 28; // answers from the last 4 weeks...
export const CALIBRATE_MIN = 10; // ...at least this many before it adjusts anything...
export const CALIBRATE_SHRINK = 5; // ...the average gap x n / (n + this), so few answers move it less...
export const CALIBRATE_MAX = 25; // ...and never more than this either way

// Absolute milliseconds preserve elapsed duration and overlaps across midnight/DST.
// late is determined separately from the event's end in household wall time.
export type BatteryEvent = { title: string; start: number; end: number; late: boolean };
// chores: how many of theirs are due (for the heads-up's words). choreDone: points of chores they
// finished that day; choreDue: points of their chores due and not done yet.
export type BatteryInput = { date: string; sleep: Sleep | null; feelings: string[]; goalSet: boolean; chores: number; choreDone: number; choreDue: number; events: BatteryEvent[] };
export type Reason = { text: string; points: number };
export type BatteryDay = { date: string; forecast: boolean; start: number; drain: number; level: number; reasons: Reason[]; lowBefore: string | null };
export type BatteryWarning = { date: string; text: string; suggestions: string[] };
// answered: their check-ins in the last 28 days; adjust: points added to each day's level (null until CALIBRATE_MIN).
export type Calibration = { answered: number; adjust: number | null };

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lateEnd = (d: BatteryInput | undefined) => !!d?.events.some((e) => e.late);
const weekday = (date: string, locale: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/** What each of the day's events costs, in time order (long, back to back, the late evening on the one ending last). */
function eventCosts(events: BatteryEvent[]) {
  const sorted = [...events].sort((a, b) => a.start - b.start || a.end - b.end);
  const last = sorted.reduce((l, e, i) => (e.end >= sorted[l].end ? i : l), 0);
  let latestEnd = -Infinity;
  return sorted.map((e, i) => {
    const long = Math.min(LONG_MAX, Math.max(0, Math.ceil((e.end - e.start) / 3_600_000) - 1));
    const b2b = i > 0 && e.start - latestEnd < BACK_TO_BACK_MINUTES * 60_000;
    latestEnd = Math.max(latestEnd, e.end);
    const late = i === last && e.late;
    return { e, long, b2b, late, cost: EVENT + long * LONG_HOUR + (b2b ? BACK_TO_BACK : 0) + (late ? LATE_EVENING : 0) };
  });
}

/** The points a day's chores count for: what they did on days gone; today, what they did plus
 * what's still due (so ticking one off never adds more); days ahead, what's due. */
const chorePoints = (d: BatteryInput, today: string) => (d.date < today ? d.choreDone : d.choreDone + d.choreDue);
const choreDrain = (points: number) => Math.min(CHORE_MAX, Math.ceil(points / CHORE_POINTS));

/** How far off the battery has been for them: for each answered day in the last 28 up to today,
 * the gap from its level by evening to the range they said they felt (0 inside it). The average,
 * times n / (n + 5), within ±25; null until 10 answers. Skip isn't an answer. */
export function calibrate(days: Pick<BatteryDay, 'date' | 'level'>[], felt: Record<string, string | null | undefined>, today: string): Calibration {
  const gaps = days.filter((d) => d.date <= today && d.date > addDays(today, -CALIBRATE_DAYS) && FELT[felt[d.date] as Drained]).map((d) => {
    const [lo, hi] = FELT[felt[d.date] as Drained];
    return d.level < lo ? lo - d.level : d.level > hi ? hi - d.level : 0;
  });
  const n = gaps.length;
  if (n < CALIBRATE_MIN) return { answered: n, adjust: null };
  const shrunk = Math.round((gaps.reduce((s, g) => s + g, 0) / n) * (n / (n + CALIBRATE_SHRINK)));
  return { answered: n, adjust: Math.max(-CALIBRATE_MAX, Math.min(CALIBRATE_MAX, shrunk)) || 0 };
}

/** Each day's charge, drain and reasons for consecutive `inputs` (oldest first), and heads-ups for
 * today and after. Days after `today` are forecasts: no sleep or feelings yet, so they start from
 * the person's usual night (their average over the last week). `cal` (from `calibrate`) adds its
 * adjustment to every day's drain (never under 0), or says how many check-ins it has so far.
 * The reasons and heads-ups are in `lang`. */
export function battery(inputs: BatteryInput[], today: string, cal: Calibration = { answered: 0, adjust: null }, lang: Lang = 'en'): { days: BatteryDay[]; warnings: BatteryWarning[] } {
  const { t, tn, list, locale } = words(lang);
  const answer = (a: string) => tm(lang, ANSWER_WORDS[a] ?? a);
  const usual = (date: string) => {
    const week = inputs.filter((d) => d.date <= date && d.date > addDays(date, -SLEEP_DAYS) && d.sleep);
    return week.length ? Math.round(week.reduce((s, d) => s + SLEEP_CHARGE[d.sleep!], 0) / week.length) : USUAL_CHARGE;
  };
  const days: BatteryDay[] = [];
  const workloads = new Map<string, number>();
  const warnings: BatteryWarning[] = [];
  inputs.forEach((d, i) => {
    const forecast = d.date > today;
    const reasons: Reason[] = [];
    const add = (text: string, points: number) => { if (points) reasons.push({ text, points }); };
    // The start: sleep, feelings, and the days before.
    if (d.sleep && !forecast) add(t('Sleep: {sleep}', { sleep: answer(d.sleep) }), SLEEP_CHARGE[d.sleep]);
    else add(forecast ? t('Sleep: usual') : t('Sleep: no answer yet'), usual(forecast ? today : d.date));
    if (!forecast) for (const f of new Set(d.feelings.map((f) => f.toLowerCase()))) add(t('Feeling {feeling}', { feeling: answer(f) }), -(FEELING_COST[f] ?? 0));
    const before = inputs[i - 1]?.date === addDays(d.date, -1) ? inputs[i - 1] : undefined;
    if (lateEnd(before)) add(t('Late evening yesterday'), -LATE_YESTERDAY);
    const busy = days.slice(-RECENT_DAYS).filter((p) => p.date >= addDays(d.date, -RECENT_DAYS) && workloads.get(p.date)! >= BUSY_DAY).length;
    add(tn(busy, '{n} busy day before', '{n} busy days before'), -busy * BUSY_COST);
    const start = clamp(reasons.reduce((s, r) => s + r.points, 0));
    // The drain: what the day asks.
    const costs = eventCosts(d.events);
    const goal = !forecast && d.goalSet;
    add(tn(costs.length, '{n} event', '{n} events'), -costs.length * EVENT);
    add(t('Long events'), -costs.reduce((s, c) => s + c.long, 0) * LONG_HOUR);
    const b2b = costs.filter((c) => c.b2b).length;
    add(t('{n} back-to-back', { n: b2b }), -b2b * BACK_TO_BACK);
    add(t('Late evening'), costs.some((c) => c.late) ? -LATE_EVENING : 0);
    const points = chorePoints(d, today);
    const chores = choreDrain(points);
    add(t('Chores: {points}', { points: tn(points, '{n} point', '{n} points') }), -chores);
    add(t('Goal for today'), goal ? -GOAL : 0);
    const planned = chores + (goal ? GOAL : 0) + costs.reduce((s, c) => s + c.cost, 0);
    workloads.set(d.date, planned);
    // How they've felt lately: a positive adjustment takes off at most what the day drains.
    const adjust = cal.adjust === null ? 0 : Math.max(-planned, -cal.adjust);
    add(t("Adjusted for how you've felt lately"), -adjust);
    if (cal.adjust === null && cal.answered && d.date === today) reasons.push({ text: t('Learning: {n} of {of} check-ins', { n: cal.answered, of: CALIBRATE_MIN }), points: 0 });
    const drain = planned + adjust;
    // The first event that takes it under LOW (chores, the goal and the adjustment count from the morning).
    let running = start - chores - (goal ? GOAL : 0) - adjust;
    const lowBefore = costs.find((c) => (running -= c.cost) < LOW)?.e.title ?? null;
    const day = { date: d.date, forecast, start, drain, level: Math.max(0, start - drain), reasons, lowBefore };
    days.push(day);
    if (d.date < today || !planned || day.level >= LOW) return;
    const parts = [costs.length && tn(costs.length, '{n} event', '{n} events'), chores && d.chores && tn(d.chores, '{n} chore', '{n} chores'), costs.some((c) => c.late) && t('a late evening')].filter((p): p is string => !!p);
    const when = d.date === today ? t('Today') : d.date === addDays(today, 1) ? t('Tomorrow') : weekday(d.date, locale);
    warnings.push({
      date: d.date,
      text: t('{when} looks full: {list}. Maybe plan a rest or move something?', { when, list: parts.length ? list(parts) : t('a goal') }),
      suggestions: [lowBefore ? t('Rest before {event}', { event: lowBefore }) : t('Plan a rest in the middle of the day'), t('Pick one thing to skip')],
    });
  });
  return { days, warnings };
}
