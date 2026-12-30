// rrule expansion in a given IANA timezone. Workers-compatible (Intl + rrule only).
// rrule's package resolves to different builds depending on the loader: esbuild (Workers/
// wrangler) picks the real ESM build with a named `RRule` export, while Node's native ESM
// loader resolves the CJS build via cjs-module-lexer, which only synthesizes a `default`
// export for it. A namespace import with a fallback works under both.
import * as RRuleNS from 'rrule';
const RRule = ((RRuleNS as unknown as { RRule?: typeof import('rrule').RRule }).RRule ??
  (RRuleNS as unknown as { default: { RRule: typeof import('rrule').RRule } }).default.RRule)!;

export type DateParts = { y: number; mo: number; d: number; h: number; mi: number; s: number };

// One formatter per timezone: building an Intl.DateTimeFormat costs far more than using one, and
// expanding a week of repeating events asks for thousands of these.
const formatters = new Map<string, Intl.DateTimeFormat>();

function zonedParts(utcDate: Date, tz: string): DateParts {
  let dtf = formatters.get(tz);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, dtf);
  }
  const map: Record<string, string> = {};
  for (const p of dtf.formatToParts(utcDate)) map[p.type] = p.value;
  return {
    y: Number(map.year),
    mo: Number(map.month) - 1,
    d: Number(map.day),
    h: Number(map.hour) === 24 ? 0 : Number(map.hour),
    mi: Number(map.minute),
    s: Number(map.second),
  };
}

function tzOffsetMinutes(tz: string, utcDate: Date): number {
  const p = zonedParts(utcDate, tz);
  const asUtc = Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s);
  return (asUtc - utcDate.getTime()) / 60000;
}

// Wall-clock time in tz -> real UTC instant. Iterates once to handle DST boundaries.
// Exported for reuse by providers/ics.ts to interpret floating (no TZID, no Z) ICS times in
// the household timezone instead of UTC.
export function zonedTimeToUtc(p: DateParts, tz: string): Date {
  const guess = new Date(Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s));
  const offset1 = tzOffsetMinutes(tz, guess);
  const ts1 = guess.getTime() - offset1 * 60000;
  const offset2 = tzOffsetMinutes(tz, new Date(ts1));
  const ts = offset2 !== offset1 ? guess.getTime() - offset2 * 60000 : ts1;
  return new Date(ts);
}

/** The instant a household day (YYYY-MM-DD) starts in `tz`. */
export const localMidnight = (date: string, tz: string) => {
  const [y, mo, d] = date.split('-').map(Number);
  return zonedTimeToUtc({ y, mo: mo - 1, d, h: 0, mi: 0, s: 0 }, tz);
};

function floatingDate(p: DateParts): Date {
  // A Date whose UTC getters return the wall-clock time, for use as rrule's own clock.
  return new Date(Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s));
}

function partsFromFloating(d: Date): DateParts {
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}

export type Instance = { start: string; end: string };

/** The most instances one series gives per expansion: a stored rule can't make a read unbounded. */
export const MAX_SERIES_INSTANCES = 1000;
/** The most steps (days, weeks, months or years) a read walks from a series' start: about 137 years
 * of a daily repeat. A series that started longer ago than that has no instances. */
const MAX_STEPS = 50_000;
/** The longest INTERVAL per FREQ (YEARLY, MONTHLY, WEEKLY, DAILY; finer ones 9999 too): the chore
 * editor's 9999, and at most one 400-year calendar cycle, which occursFrom relies on. */
const MAX_INTERVAL = [400, 4800, 9999, 9999];

/**
 * Expand an RRULE string between [from, to) for a series, in household timezone `tz`.
 * `start`/`end` are the series' first occurrence, in stored format (UTC ISO for timed, YYYY-MM-DD for all-day).
 * A stored series that can't be expanded (a rule isValidRrule refuses, a start or end that isn't a
 * date) has no instances, rather than failing the read of everything around it.
 */
export function expand(rruleString: string, start: string, end: string, allDay: boolean, tz: string, from: Date, to: Date): Instance[] {
  // Looser than isEventTime: whatever an older server stored and Date can read still expands.
  const readable = (s: string) => !Number.isNaN(Date.parse(s)) && (!allDay || /^\d{4}-\d{2}-\d{2}$/.test(s));
  if (!isValidRrule(rruleString) || !readable(start) || !readable(end)) return [];
  const startParts = allDay ? dateOnlyParts(start) : zonedParts(new Date(start), tz);
  const dtstart = floatingDate(startParts);
  if (!occursFrom(rruleString, dtstart)) return [];
  const opts = RRule.parseString(rruleString);
  const durationMs = allDay
    ? (dateOnlyToUtcMs(dateOnlyParts(end)) - dateOnlyToUtcMs(startParts)) || 24 * 60 * 60 * 1000
    : new Date(end).getTime() - new Date(start).getTime();

  // Widen the floating window by a day on each side to be safe across offset shifts, then filter precisely after conversion.
  const floatFrom = allDay ? floatingDate(dateOnlyParts(toDateOnlyString(from))) : floatingDate(zonedParts(from, tz));
  const floatTo = allDay ? floatingDate(dateOnlyParts(toDateOnlyString(to))) : floatingDate(zonedParts(to, tz));
  floatFrom.setUTCDate(floatFrom.getUTCDate() - 1);
  floatTo.setUTCDate(floatTo.getUTCDate() + 1);
  // rrule walks every step from the start to the window: a daily series said to start in the year
  // 1000 would cost seconds on every read. Months count as 28 days so the estimate never runs short.
  const stepMs = [365, 28, 7, 1][opts.freq!] * 24 * 60 * 60 * 1000 * (opts.interval ?? 1);
  if ((floatTo.getTime() - dtstart.getTime()) / stepMs > MAX_STEPS) return [];

  const rule = new RRule({ ...opts, dtstart });

  const occurrences = rule.between(floatFrom, floatTo, true, (_, n) => n < MAX_SERIES_INSTANCES);

  const out: Instance[] = [];
  for (const occ of occurrences) {
    const p = partsFromFloating(occ);
    if (allDay) {
      const startMs = dateOnlyToUtcMs(p);
      const endMs = startMs + durationMs;
      if (endMs > from.getTime() && startMs < to.getTime()) {
        out.push({ start: dateOnlyString(p), end: dateOnlyString(msToDateOnlyParts(endMs)) });
      }
    } else {
      const instStart = zonedTimeToUtc(p, tz);
      const instEnd = new Date(instStart.getTime() + durationMs);
      if (instEnd > from && instStart < to) {
        out.push({ start: instStart.toISOString(), end: instEnd.toISOString() });
      }
    }
  }
  return out;
}

const verdicts = new Map<string, boolean>();
const MAX_VERDICTS = 2000;

/** True if the rule has an occurrence from this start on (the wall-clock `dtstart`). rrule can't stop
 * a scan early (its `until`, `between` window and iterator callback only act on days that match),
 * so a rule that never matches scans to year 9999: ~110 ms monthly, ~30 ms yearly. The calendar
 * repeats exactly every 400 years (146,097 days, a whole number of weeks), so the anchor is moved
 * forward by whole 400-year steps to the year 9000-9399 and only the 600+ years left are scanned
 * (about 8 ms). A rule that occurs at all occurs within one 400-year cycle of its anchor, except a
 * yearly/monthly INTERVAL of more than that, which is refused. Verdicts are kept per (rule, anchor)
 * in a map bounded at MAX_VERDICTS, so a stored rule that never occurs costs one scan per process. */
function occursFrom(rule: string, dtstart: Date): boolean {
  const key = `${dtstart.getTime()}|${rule}`;
  const known = verdicts.get(key);
  if (known !== undefined) return known;
  const opts = RRule.parseString(rule);
  const shift = Math.max(0, Math.floor((9400 - dtstart.getUTCFullYear()) / 400)) * 400;
  const move = (d: Date) => new Date(Date.UTC(d.getUTCFullYear() + shift, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  const anchor = move(dtstart);
  const found = new RRule({ ...opts, dtstart: anchor, until: opts.until ? move(opts.until) : null }).after(anchor, true) !== null;
  if (verdicts.size >= MAX_VERDICTS) verdicts.clear();
  verdicts.set(key, found);
  return found;
}

/** Whether a repeat rule that isValidRrule accepts ever happens when it starts at `start` (stored
 * format, household timezone `tz`): "the 30th of February" never does. Judged against its own start,
 * so a rule whose COUNT or UNTIL has long passed still counts as having happened. */
export function rruleOccurs(rule: string, start: string, allDay: boolean, tz: string): boolean {
  if (Number.isNaN(Date.parse(start))) return false;
  return occursFrom(rule, floatingDate(allDay ? dateOnlyParts(start) : zonedParts(new Date(start), tz)));
}

function dateOnlyParts(s: string): DateParts {
  const [y, mo, d] = s.split('-').map(Number);
  return { y, mo: mo - 1, d, h: 0, mi: 0, s: 0 };
}

function dateOnlyToUtcMs(p: DateParts): number {
  return Date.UTC(p.y, p.mo, p.d);
}

function msToDateOnlyParts(ms: number): DateParts {
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: 0, mi: 0, s: 0 };
}

function dateOnlyString(p: DateParts): string {
  return `${p.y}-${String(p.mo + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

function toDateOnlyString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const list = (v: unknown) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** rrule's options for a rule that finishes expanding, or null. rrule's parser throws on garbage;
 * on top of that each part appears once with a value (rrule quietly keeps the last of a repeated
 * one), FREQ is given (rrule silently defaults it to YEARLY), INTERVAL is a whole number from 1
 * (rrule loops forever on a zero, negative or fractional one) to MAX_INTERVAL, and COUNT a whole
 * number from 1. */
function finiteRule(s: string) {
  try {
    const keys = s.replace(/^RRULE:/i, '').split(';').filter(Boolean).map((part) => /^([^=]+)=[^=]+$/.exec(part)?.[1]);
    if (keys.some((k) => !k) || new Set(keys).size !== keys.length) return null;
    const opts = RRule.parseString(s);
    new RRule(opts);
    if (opts.freq == null) return null;
    const whole = (v: unknown, max: number) => v == null || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max);
    if (!whole(opts.interval, MAX_INTERVAL[opts.freq] ?? 9999) || !whole(opts.count, Number.MAX_SAFE_INTEGER)) return null;
    if (list(opts.bymonth).some((m) => !(Number(m) >= 1 && Number(m) <= 12))) return null;
    // A daily (or finer) or weekly rule narrowed to days that may never come (the 30th of February,
    // the 3rd Monday of a day) is scanned day by day to the year 9999; weekdays and months are all
    // such a rule needs. Monthly and yearly rules scan in far bigger steps.
    const byNth = list(opts.byweekday).some((d) => typeof d === 'object' && !!(d as { n?: number }).n);
    if (opts.freq >= RRule.WEEKLY && (opts.bymonthday != null || opts.byyearday != null || opts.byweekno != null || opts.bysetpos != null || opts.byeaster != null || byNth)) return null;
    return { ...opts, freq: opts.freq };
  } catch {
    return null;
  }
}

/** True for a repeat Kinwall's own events and chores may have: one that finishes expanding
 * (finiteRule), daily or slower, with no times of day: nothing in Kinwall repeats within a day.
 * expand() checks this too, so a bad rule already stored is skipped on read. */
export function isValidRrule(s: string): boolean {
  const opts = finiteRule(s);
  return !!opts && opts.freq <= RRule.DAILY && opts.byhour == null && opts.byminute == null && opts.bysecond == null;
}

/** Whether a calendar feed's repeat (ical.js expands those) finishes: ical.js looks for the next
 * date with no limit. Wider than isValidRrule, since feeds may repeat at set times or within a day.
 * Times of day must be real ones. Daily or slower: times only pick among the days the rule gives,
 * so the days must come (rruleOccurs on the rule without times, UNTIL and COUNT: those only end
 * it, and UNTIL is in UTC unlike `start`), and BYSETPOS
 * with times is refused (which ones it picks depends on the times). Hourly or finer: only plain
 * steps, or steps of one with times of day and nothing else, whose dates surely come within a day.
 * `start` is the event's own wall-clock start ('YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM:SSZ'). */
export function feedRepeatEnds(rule: string, start: string, allDay: boolean): boolean {
  const opts = finiteRule(rule);
  if (!opts) return false;
  const times = [[opts.byhour, 23], [opts.byminute, 59], [opts.bysecond, 60]] as const;
  if (times.some(([v, max]) => list(v).some((n) => !(Number.isInteger(n) && n >= 0 && n <= max)))) return false;
  const timed = times.some(([v]) => v != null);
  if (opts.freq > RRule.DAILY) return opts.bymonth == null && opts.byweekday == null && (!timed || (opts.interval ?? 1) === 1);
  if (timed && opts.bysetpos != null) return false;
  const days = rule.replace(/^RRULE:/i, '').split(';').filter((part) => !/^(UNTIL|COUNT|BYHOUR|BYMINUTE|BYSECOND)=/i.test(part)).join(';');
  return rruleOccurs(days, start, allDay, 'UTC');
}

/** True for a time in the stored format (providers/types.ts): a real YYYY-MM-DD for all-day, else an
 * ISO date-time with a UTC offset ('2026-09-24T14:00:00.000Z', seconds optional, 'Z' or '+02:00'). */
export function isEventTime(s: string, allDay: boolean): boolean {
  const m = (allDay ? /^(\d{4}-\d{2}-\d{2})$/ : /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/).exec(s);
  if (!m || Number.isNaN(Date.parse(s))) return false;
  return new Date(`${m[1]}T00:00:00Z`).toISOString().slice(0, 10) === m[1]; // Date.parse rolls February 30 over to March
}
