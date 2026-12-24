// Our week (docs/using/newscast.md#our-week): a short recap of the family's last full week (the
// household's weeks: Sunday or Monday first, Settings → General), shown at the top of Newscast for
// a few days after it ends, and once a week as an optional push to grown-ups' phones (notify.ts
// runWeeklyRecap). Worked out like Kinwall Wrapped (routes/wrapped.ts): one batch of counts from
// history Kinwall already keeps, people's counts in the family's member order, never a ranking.
// Pets are thanked for the care they got, never counted as doing anything.
// Never in it: health, medicines, check-ins, journals or insights; they're never read here.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { KinwallDb } from '../db.ts';
import { idsOf } from '../pets.ts';
import { stored } from '../i18n.ts';
import { ErrorSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { readSettings } from './settings.ts';
import { localMidnight } from '../recurrence.ts';
import { eventDayIn, eventsNear, HOME_DINNER } from '../wrapped.ts';

type Settings = Awaited<ReturnType<typeof readSettings>>;

export const ourWeekRoutes = createRouter();

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** The last full week before `today` (YYYY-MM-DD), weeks starting on `weekStart` (0 Sunday, 1 Monday). */
export function lastWeek(today: string, weekStart: number): { from: string; to: string } {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const thisStart = addDays(today, -((dow - weekStart + 7) % 7));
  return { from: addDays(thisStart, -7), to: addDays(thisStart, -1) };
}

const CountSchema = z.object({ memberId: z.string(), count: z.number().int() });
export const OurWeekSchema = z
  .object({
    from: z.string().openapi({ description: 'First day of the week (YYYY-MM-DD).' }),
    to: z.string().openapi({ description: 'Last day of the week (YYYY-MM-DD).' }),
    chores: z.object({ done: z.number().int(), members: z.array(CountSchema) }).nullable().openapi({ description: "Approved chores. members: each person's count in the family's member order (never ranked)." }),
    dinners: z.number().int().nullable().openapi({ description: 'Dinners made at home (not takeout or eating out): every dinner on the plan for the week, marked cooked or not, as in Wrapped.' }),
    books: z.object({ finished: z.number().int(), members: z.array(CountSchema) }).nullable(),
    pictures: z.number().int().nullable().openapi({ description: 'Family photos and drawings added.' }),
    outings: z.number().int().nullable().openapi({ description: 'Outings visited.' }),
    rewards: z.number().int().nullable().openapi({ description: 'Rewards picked.' }),
    pets: z.array(z.object({ memberId: z.string(), care: z.number().int() })).nullable().openapi({ description: 'Pets and how many times someone looked after them (chores and upkeep for them). Pets are thanked, never ranked.' }),
    nextWeek: z.object({ events: z.number().int().nullable(), dinners: z.number().int().nullable() }).openapi({ description: 'A look ahead: one-off events and dinners already planned for this week, the one after the recap.' }),
  })
  .openapi('OurWeek');
export type OurWeek = z.infer<typeof OurWeekSchema>;

/** The recap for from..to (household days in `tz`), each part following its feature switch; people
 *  a parent left out of Newscast aren't listed by name (their chores still count toward the family's total). */
export async function computeWeek(db: KinwallDb, from: string, to: string, tz: string, settings: Pick<Settings, 'features' | 'rewardsEnabled' | 'newscastNotFeatured'>): Promise<OurWeek> {
  const f = settings.features;
  const nextFrom = addDays(to, 1);
  const nextTo = addDays(to, 7);
  const near = eventsNear(nextFrom, nextTo);
  const [peopleRes, choresRes, dinnersRes, booksRes, picturesRes, outingsRes, rewardsRes, petChoresRes, petUpkeepRes, petsRes, eventsRes, plannedRes] = await db.batch<unknown>([
    db.prepare("SELECT id FROM members WHERE kind = 'person' ORDER BY sort, created_at"),
    db.prepare("SELECT member_id, COUNT(*) AS n FROM chore_completions WHERE status = 'approved' AND date BETWEEN ? AND ? GROUP BY member_id").bind(from, to),
    db.prepare(`SELECT COUNT(*) AS n FROM meals m WHERE ${HOME_DINNER} AND m.date BETWEEN ? AND ?`).bind(from, to),
    db.prepare("SELECT member_id, data FROM tracker_entries WHERE kind = 'reading' AND member_id IS NOT NULL AND json_extract(data, '$.status') = 'finished' AND json_extract(data, '$.finishedOn') BETWEEN ? AND ?").bind(from, to),
    db.prepare('SELECT COUNT(*) AS n FROM photos WHERE (family = 1 OR drawing = 1) AND created_at >= ? AND created_at < ?').bind(localMidnight(from, tz).toISOString(), localMidnight(nextFrom, tz).toISOString()),
    db.prepare('SELECT COUNT(*) AS n FROM outings WHERE last_visited_on BETWEEN ? AND ?').bind(from, to),
    db.prepare("SELECT COUNT(*) AS n FROM reward_redemptions WHERE status IN ('approved', 'given') AND date BETWEEN ? AND ?").bind(from, to),
    db.prepare("SELECT c.pet_ids, COUNT(*) AS n FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id WHERE cc.status = 'approved' AND cc.date BETWEEN ? AND ? AND c.pet_ids != '[]' GROUP BY c.pet_ids").bind(from, to),
    db.prepare("SELECT pet_ids, COUNT(*) AS n FROM upkeep_log WHERE done_on BETWEEN ? AND ? AND pet_ids != '[]' GROUP BY pet_ids").bind(from, to),
    db.prepare("SELECT id FROM members WHERE kind = 'pet' ORDER BY sort, created_at"),
    db.prepare("SELECT e.start, e.end, e.all_day FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE c.enabled = 1 AND (e.rrule IS NULL OR e.rrule = '') AND e.start < ? AND e.end > ?").bind(near.before, near.after),
    db.prepare("SELECT COUNT(*) AS n FROM meals WHERE slot = 'dinner' AND date BETWEEN ? AND ?").bind(nextFrom, nextTo),
  ]);
  const rows = <T>(r: { results: unknown[] }) => r.results as T[];
  const n = (r: { results: unknown[] }) => Number((r.results[0] as { n: number } | undefined)?.n ?? 0);
  const people = rows<{ id: string }>(peopleRes).map((m) => m.id);
  const named = people.filter((id) => !(settings.newscastNotFeatured ?? []).includes(id));
  const inOrder = (counts: Map<string, number>) => named.filter((id) => counts.get(id)).map((id) => ({ memberId: id, count: counts.get(id)! }));

  const choreCounts = new Map(rows<{ member_id: string; n: number }>(choresRes).filter((r) => people.includes(r.member_id)).map((r) => [r.member_id, Number(r.n)]));
  const done = [...choreCounts.values()].reduce((s, x) => s + x, 0);
  const finished = new Map<string, number>();
  for (const r of rows<{ member_id: string }>(booksRes)) if (people.includes(r.member_id)) finished.set(r.member_id, (finished.get(r.member_id) ?? 0) + 1);
  const booksDone = [...finished.values()].reduce((s, x) => s + x, 0);

  const care = new Map<string, number>();
  for (const r of [...rows<{ pet_ids: string; n: number }>(petChoresRes), ...rows<{ pet_ids: string; n: number }>(petUpkeepRes)])
    for (const id of idsOf(r.pet_ids)) care.set(id, (care.get(id) ?? 0) + Number(r.n));
  const pets = rows<{ id: string }>(petsRes).filter((p) => care.get(p.id)).map((p) => ({ memberId: p.id, care: care.get(p.id)! }));

  const nextEvents = rows<{ start: string; end: string; all_day: number }>(eventsRes).filter((e) => eventDayIn({ start: e.start, end: e.end, allDay: !!e.all_day }, tz, nextFrom, nextTo)).length;

  const on = (x: boolean | undefined, v: number) => (x !== false && v ? v : null);
  return {
    from,
    to,
    chores: f.chores && done ? { done, members: inOrder(choreCounts) } : null,
    dinners: on(f.meals, n(dinnersRes)),
    books: f.trackersReading && booksDone ? { finished: booksDone, members: inOrder(finished) } : null,
    pictures: on(f.photos, n(picturesRes)),
    outings: on(f.outings, n(outingsRes)),
    rewards: f.chores && settings.rewardsEnabled ? on(true, n(rewardsRes)) : null,
    pets: pets.length ? pets : null,
    nextWeek: { events: on(true, nextEvents), dinners: on(f.meals, n(plannedRes)) },
  };
}

/** The family's last full week, as of `now`; null while Newscast is turned off. */
export async function lastWeekRecap(db: KinwallDb, now: Date): Promise<OurWeek | null> {
  const [settings, { tz }] = await Promise.all([readSettings(db), household(db)]);
  if (!settings.features.newscast) return null;
  const { from, to } = lastWeek(todayInTz(tz, now), settings.weekStart);
  return computeWeek(db, from, to, tz, settings);
}

ourWeekRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/our-week',
    tags: ['Newscast'],
    summary: "Our week: a recap of the family's last full week",
    description:
      "Family counts from the last full week (the household's week, Sunday or Monday first): chores done, dinners cooked at home, books finished, pictures added, outings, rewards picked, the pets who were looked after, and a look at the week ahead. People's counts come in the family's member order, never ranked. Each part is null when it's empty or its feature is off. Never health, check-ins, journals or insights.",
    security: [{ Bearer: [] }],
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: OurWeekSchema } } },
      404: { description: 'Newscast is turned off (settings.features.newscast)', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const week = await lastWeekRecap(c.env.DB, new Date());
    return week ? c.json(week, 200) : c.json({ error: stored('error', 'Newscast is turned off.') }, 404);
  },
);
