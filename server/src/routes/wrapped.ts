// Kinwall Wrapped: a family's (or one person's) year in review, GET /api/wrapped/{year}.
// Read-only, from history Kinwall already keeps: approved chore completions, cooked meals, finished
// books (Reading tracker), rewards, Free time grants, trips and outings, one-off events, pet care
// and home upkeep. Worked out once and kept in wrapped_cache (a past year for good, this year for a
// few hours), then narrowed on every read to who's looking (wrapped.ts forViewer).
// Never in it: health, medicines, check-in answers or journal words, school grades, and any
// ranking (counts come back in the family's member order). Pets are thanked, never ranked, and
// never get a year of their own.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { KinwallDb } from '../db.ts';
import { deviceOwner, ownDevice, requestKey } from '../auth.ts';
import { idsOf } from '../pets.ts';
import { stored } from '../i18n.ts';
import { ErrorSchema, WrappedSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { readSettings } from './settings.ts';
import { localMidnight } from '../recurrence.ts';
import { cacheFresh, eventDayIn, eventsNear, forSettings, forViewer, HOME_DINNER, longestRun, nightsIn, type Wrapped } from '../wrapped.ts';

export const wrappedRoutes = createRouter();

/** A dinner made fewer times than this isn't "cooked the most". */
export const TOP_DINNER_MIN = 3;

type MemberRow = { id: string; kind: string; grown_up: number; helper: number };

/** Everything for `year`, before it's narrowed to who's looking. `memberId`: one person's year.
 * `today` (the household's day, in `tz`) ends dinners and events: a dinner on the plan for a day
 * gone by was eaten, whether or not anyone tapped Mark cooked, and one still ahead wasn't; an
 * event still ahead hasn't happened yet. */
export async function computeWrapped(db: KinwallDb, year: number, memberId: string | null, now: Date, today: string, tz: string): Promise<Wrapped> {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const eaten = today < to ? today : to;
  const homeDinner = HOME_DINNER;
  const near = eventsNear(from, eaten);
  const who = memberId ? ' AND member_id = ?' : '';
  const b = (...args: unknown[]) => (memberId ? [...args, memberId] : args);
  const [membersRes, choresRes, daysRes, topChoreRes, mealsRes, homeDinnersRes, newRes, favRes, booksRes, rewardsRes, freeRes, tripsRes, outingsRes, eventsRes, petChoresRes, petUpkeepRes, homeRes, checkInsRes, flavorRes, bestNewRes, kitsRes, takeoutRes] = await db.batch<unknown>([
    db.prepare("SELECT id FROM members WHERE kind = 'person' ORDER BY sort, created_at"),
    db.prepare(`SELECT member_id, COUNT(*) AS n, SUM(COALESCE(points_awarded, 0)) AS p FROM chore_completions WHERE status = 'approved' AND date BETWEEN ? AND ?${who} GROUP BY member_id`).bind(...b(from, to)),
    db.prepare(`SELECT DISTINCT member_id, date FROM chore_completions WHERE status = 'approved' AND date BETWEEN ? AND ?${who}`).bind(...b(from, to)),
    db.prepare(`SELECT c.title, c.emoji, COUNT(*) AS n FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id WHERE cc.status = 'approved' AND cc.date BETWEEN ? AND ?${memberId ? ' AND cc.member_id = ?' : ''} GROUP BY cc.chore_id ORDER BY n DESC, c.title LIMIT 1`).bind(...b(from, to)),
    // Dinners made at home (takeout and eating out aren't cooking), by recipe or by name when
    // there's none; a tie goes to the one made most recently.
    db.prepare(`SELECT m.recipe_id, COALESCE(r.name, m.title) AS title, COUNT(*) AS n, MAX(m.date) AS last FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id
      WHERE ${homeDinner} AND m.date BETWEEN ? AND ? GROUP BY COALESCE(m.recipe_id, lower(m.title)) ORDER BY n DESC, last DESC, title LIMIT 4`).bind(from, eaten),
    db.prepare(`SELECT COUNT(*) AS n FROM meals m WHERE ${homeDinner} AND m.date BETWEEN ? AND ?`).bind(from, eaten),
    db.prepare(`SELECT COUNT(*) AS n FROM (SELECT recipe_id, MIN(date) AS first FROM meals m WHERE ${homeDinner} AND recipe_id IS NOT NULL AND date <= ? GROUP BY recipe_id) WHERE first >= ?`).bind(eaten, from),
    db.prepare(`SELECT r.id, r.name, COUNT(m.id) AS n FROM recipe_ratings rr JOIN recipes r ON r.id = rr.recipe_id
      LEFT JOIN meals m ON m.recipe_id = r.id AND ${homeDinner} AND m.date BETWEEN ? AND ?
      WHERE rr.member_id = ? AND rr.stars = 5 GROUP BY r.id ORDER BY n DESC, r.name LIMIT 1`).bind(from, eaten, memberId ?? ''),
    db.prepare(`SELECT member_id, data FROM tracker_entries WHERE kind = 'reading'${who}`).bind(...b()),
    db.prepare(`SELECT title, emoji, COUNT(*) AS n FROM reward_redemptions WHERE status IN ('approved', 'given') AND date BETWEEN ? AND ?${who} GROUP BY title, emoji ORDER BY n DESC, title`).bind(...b(from, to)),
    db.prepare(`SELECT COALESCE(SUM(minutes), 0) AS n FROM routine_bonus_grants WHERE revoked_at IS NULL AND date BETWEEN ? AND ?${who}`).bind(...b(from, to)),
    db.prepare("SELECT data FROM trips WHERE id NOT IN (SELECT event_id FROM village_events WHERE kind = 'trip' AND owner IS NOT NULL)"), // our own trips, not ones shared with us
    db.prepare(`SELECT COUNT(*) AS n FROM outings WHERE last_visited_on BETWEEN ? AND ?${memberId ? " AND (member_ids IS NULL OR member_ids = '[]' OR EXISTS (SELECT 1 FROM json_each(outings.member_ids) WHERE value = ?))" : ''}`).bind(...b(from, to)),
    db.prepare("SELECT start, end, all_day FROM events WHERE (rrule IS NULL OR rrule = '') AND start < ? AND end > ?").bind(near.before, near.after),
    db.prepare("SELECT c.pet_ids, COUNT(*) AS n FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id WHERE cc.status = 'approved' AND cc.date BETWEEN ? AND ? AND c.pet_ids != '[]' GROUP BY c.pet_ids").bind(from, to),
    db.prepare("SELECT pet_ids, COUNT(*) AS n FROM upkeep_log WHERE done_on BETWEEN ? AND ? AND pet_ids != '[]' GROUP BY pet_ids").bind(from, to),
    db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(cost_cents), 0) AS cents FROM upkeep_log WHERE done_on BETWEEN ? AND ?${who}`).bind(...b(from, to)),
    db.prepare(`SELECT COUNT(DISTINCT date) AS n FROM check_ins WHERE date BETWEEN ? AND ?${who}`).bind(...b(from, to)),
    // The favorite flavor: the recipe tag (or, for takeout, the restaurant's cuisine) on the most dinners.
    db.prepare(`SELECT MIN(name) AS name, SUM(n) AS n, MAX(last) AS last FROM (
        SELECT t.name AS name, COUNT(*) AS n, MAX(m.date) AS last FROM meals m JOIN recipe_tag_links l ON l.recipe_id = m.recipe_id JOIN recipe_tags t ON t.id = l.tag_id
          WHERE ${homeDinner} AND m.date BETWEEN ? AND ? GROUP BY t.id
        UNION ALL
        SELECT trim(r.cuisine), COUNT(*), MAX(m.date) FROM meals m JOIN restaurants r ON r.id = m.restaurant_id
          WHERE m.slot = 'dinner' AND m.meal_kind = 'dining_out' AND trim(COALESCE(r.cuisine, '')) != '' AND m.date BETWEEN ? AND ? GROUP BY lower(trim(r.cuisine))
      ) GROUP BY lower(name) ORDER BY n DESC, last DESC LIMIT 1`).bind(from, eaten, from, eaten),
    // The best-rated main dish added this year: the family's average stars.
    db.prepare(`SELECT r.id, r.name, AVG(rr.stars) AS stars FROM recipes r JOIN recipe_ratings rr ON rr.recipe_id = r.id
      WHERE r.created_at >= ? AND r.created_at < ? AND r.course IS NULL GROUP BY r.id ORDER BY stars DESC, COUNT(*) DESC, r.created_at DESC LIMIT 1`).bind(localMidnight(from, tz).toISOString(), localMidnight(`${year + 1}-01-01`, tz).toISOString()),
    db.prepare(`SELECT COUNT(*) AS n FROM meals m WHERE ${homeDinner} AND m.date BETWEEN ? AND ? AND m.recipe_id IN (SELECT recipe_id FROM meal_kits)`).bind(from, eaten),
    db.prepare("SELECT COUNT(*) AS n FROM meals m WHERE m.slot = 'dinner' AND m.meal_kind = 'dining_out' AND m.date BETWEEN ? AND ?").bind(from, eaten),
  ]);
  const rows = <T>(r: { results: unknown[] }) => r.results as T[];
  const n = (r: { results: unknown[] }) => Number((r.results[0] as { n: number } | undefined)?.n ?? 0);
  const people = rows<{ id: string }>(membersRes).map((m) => m.id);
  const inOrder = (counts: Map<string, number>) => people.filter((id) => counts.get(id)).map((id) => ({ memberId: id, count: counts.get(id)! }));

  const choreRows = rows<{ member_id: string; n: number; p: number }>(choresRes).filter((r) => people.includes(r.member_id));
  const choresDone = choreRows.reduce((s, r) => s + Number(r.n), 0);
  const chores = choresDone
    ? { done: choresDone, points: choreRows.reduce((s, r) => s + Number(r.p), 0), members: memberId ? [] : inOrder(new Map(choreRows.map((r) => [r.member_id, Number(r.n)]))) }
    : null;

  // Days in a row anyone (or, for a person, they) did a chore: the family's streak, never whose.
  const run = longestRun(rows<{ member_id: string; date: string }>(daysRes).filter((r) => people.includes(r.member_id)).map((r) => r.date));
  const streak: Wrapped['streak'] = run && run.days > 1 ? run : null;
  const top = rows<{ title: string; emoji: string | null; n: number }>(topChoreRes)[0];
  const topChore = memberId && top ? { title: top.title, emoji: top.emoji, count: Number(top.n) } : null;

  // "Cooked the most" needs a dinner made at least 3 times; below that the year was one of variety.
  const cooked = rows<{ recipe_id: string | null; title: string; n: number }>(mealsRes);
  const flavor = rows<{ name: string; n: number }>(flavorRes)[0];
  const best = rows<{ id: string; name: string; stars: number }>(bestNewRes)[0];
  const dinners = !memberId && (n(homeDinnersRes) || n(takeoutRes))
    ? {
        cooked: n(homeDinnersRes),
        newRecipes: n(newRes),
        top: Number(cooked[0]?.n ?? 0) >= TOP_DINNER_MIN ? cooked.map((r) => ({ title: r.title, recipeId: r.recipe_id, count: Number(r.n) })) : [],
        flavor: flavor && Number(flavor.n) >= TOP_DINNER_MIN ? { name: flavor.name, dinners: Number(flavor.n) } : null,
        bestNew: best && Number(best.stars) >= 4 ? { title: best.name, recipeId: best.id, stars: Math.round(Number(best.stars) * 10) / 10 } : null,
        kits: n(kitsRes),
        takeout: n(takeoutRes),
      }
    : null;
  const fav = rows<{ id: string; name: string; n: number }>(favRes)[0];
  const favoriteDinner = memberId && fav ? { title: fav.name, recipeId: fav.id, count: Number(fav.n) } : null;

  const finished = new Map<string, number>();
  let pages = 0;
  for (const r of rows<{ member_id: string | null; data: string }>(booksRes)) {
    let d: { status?: string; finishedOn?: string; format?: string; totalPages?: number; pagesRead?: number } = {};
    try { d = JSON.parse(r.data); } catch { continue; }
    if (d.status !== 'finished' || !d.finishedOn?.startsWith(`${year}-`) || !r.member_id || !people.includes(r.member_id)) continue;
    finished.set(r.member_id, (finished.get(r.member_id) ?? 0) + 1);
    if (d.format !== 'audiobook') pages += Number(d.totalPages ?? d.pagesRead ?? 0);
  }
  const booksDone = [...finished.values()].reduce((s, x) => s + x, 0);
  const books = booksDone ? { finished: booksDone, pages, members: memberId ? [] : inOrder(finished) } : null;

  const picked = rows<{ title: string; emoji: string | null; n: number }>(rewardsRes);
  const pickedTotal = picked.reduce((s, r) => s + Number(r.n), 0);
  const rewardsOut = pickedTotal ? { picked: pickedTotal, top: picked[0] ? { title: picked[0].title, emoji: picked[0].emoji, count: Number(picked[0].n) } : null } : null;
  const freeTimeMinutes = n(freeRes) || null;

  // Trips everyone in the family may see (a grown-ups-only or private trip never counts), and for a
  // person's year only the ones they went on. Counts only: no places.
  let tripCount = 0;
  let nights = 0;
  for (const r of rows<{ data: string }>(tripsRes)) {
    let d: { startDate?: string; endDate?: string; audience?: string; memberIds?: string[] } = {};
    try { d = JSON.parse(r.data); } catch { continue; }
    if (!d.startDate || !d.endDate || (d.audience ?? 'everyone') !== 'everyone' || d.startDate > to || d.endDate < from) continue;
    if (memberId && d.memberIds?.length && !d.memberIds.includes(memberId)) continue;
    tripCount++;
    nights += nightsIn(year, d.startDate, d.endDate);
  }
  const outings = n(outingsRes);
  const trips = tripCount || outings ? { trips: tripCount, nights, outings } : null;

  let calendar: Wrapped['calendar'] = null;
  if (!memberId) {
    // Each event once, on its household day (the first of its days this year), up to today.
    const perDay = new Map<string, number>();
    for (const e of rows<{ start: string; end: string; all_day: number }>(eventsRes)) {
      const day = eventDayIn({ start: e.start, end: e.end, allDay: !!e.all_day }, tz, from, eaten);
      if (day) perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    const months = Array.from({ length: 12 }, () => 0);
    let busiest: { date: string; events: number } | null = null;
    for (const [day, n] of [...perDay].sort(([a], [b]) => a.localeCompare(b))) {
      months[Number(day.slice(5, 7)) - 1] += n;
      if (!busiest || n > busiest.events) busiest = { date: day, events: n };
    }
    const events = months.reduce((s, x) => s + x, 0);
    if (events) calendar = { events, months, busiestDay: busiest };
  }

  let pets: Wrapped['pets'] = null;
  if (!memberId) {
    const tally = new Map<string, number>();
    for (const r of [...rows<{ pet_ids: string; n: number }>(petChoresRes), ...rows<{ pet_ids: string; n: number }>(petUpkeepRes)])
      for (const id of idsOf(r.pet_ids)) tally.set(id, (tally.get(id) ?? 0) + Number(r.n));
    const petRows = (await db.prepare("SELECT id FROM members WHERE kind = 'pet' ORDER BY sort, created_at").all<{ id: string }>()).results;
    const list = petRows.filter((p) => tally.get(p.id)).map((p) => ({ memberId: p.id, tasks: tally.get(p.id)! }));
    if (list.length) pets = list;
  }

  const homeRow = rows<{ n: number; cents: number }>(homeRes)[0];
  const home = homeRow && Number(homeRow.n) ? { jobs: Number(homeRow.n), spentCents: Number(homeRow.cents) } : null;
  const checkIns = memberId && n(checkInsRes) ? { days: n(checkInsRes) } : null;

  return { year, memberId, computedAt: now.toISOString(), chores, topChore, streak, dinners, favoriteDinner, books, rewards: rewardsOut, freeTimeMinutes, trips, calendar, pets, home, checkIns };
}

const NOT_FOUND = stored('error', 'There is no year in review for that.');

wrappedRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/wrapped/{year}',
    tags: ['Wrapped'],
    summary: "Kinwall Wrapped: the family's year in review, or one person's (?member=)",
    description:
      'Counts from the history Kinwall keeps, in the family\'s member order (never a ranking). Grown-up-only parts (what home upkeep cost) come back only to grown-ups\' devices, and a person\'s check-in count only to their own device. A kid\'s own device sees the family\'s year and their own. Pets have no year of their own (404). 404 too while a grown-up has Wrapped turned off.',
    security: [{ Bearer: [] }],
    request: {
      params: z.object({ year: z.coerce.number().int().min(2000).max(2100) }),
      query: z.object({ member: z.string().optional().openapi({ description: "A person's id, for their year." }) }),
    },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: WrappedSchema } } },
      400: { description: 'a year still ahead', content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "another person's year, from a kid's own device", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'turned off, not a person, or a pet', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { year } = c.req.valid('param');
    const memberId = c.req.valid('query').member ?? null;
    const db = c.env.DB;
    const settings = await readSettings(db);
    if (!settings.wrappedEnabled) return c.json({ error: NOT_FOUND }, 404);
    const { tz } = await household(db);
    const now = new Date();
    const today = todayInTz(tz, now);
    const thisYear = Number(today.slice(0, 4));
    if (year > thisYear) return c.json({ error: stored('error', 'That year hasn’t happened yet.') }, 400);

    const members = new Map((await db.prepare('SELECT id, kind, grown_up, helper FROM members').all<MemberRow>()).results.map((m) => [m.id, m]));
    if (memberId && members.get(memberId)?.kind !== 'person') return c.json({ error: NOT_FOUND }, 404);
    const paired = await deviceOwner(c);
    const grownUpOf = (id: string | null) => !!id && !!members.get(id)?.grown_up && !members.get(id)?.helper;
    if (memberId && paired && paired !== memberId && !grownUpOf(paired)) return c.json({ error: stored('error', 'This device can only show its own year.') }, 403);
    const own = await ownDevice(c);
    const viewer = { grownUp: (await requestKey(c))?.scope === 'admin' || grownUpOf(paired), self: !!memberId && own === memberId };

    const scope = memberId ?? 'family';
    const cached = await db.prepare('SELECT data, computed_at FROM wrapped_cache WHERE year = ? AND scope = ?').bind(year, scope).first<{ data: string; computed_at: string }>();
    let w: Wrapped | null = null;
    if (cached && cacheFresh(year, cached.computed_at, now)) {
      try { w = JSON.parse(cached.data) as Wrapped; } catch { w = null; }
    }
    if (!w) {
      w = await computeWrapped(db, year, memberId, now, today, tz);
      await db.prepare('INSERT INTO wrapped_cache (year, scope, data, computed_at) VALUES (?, ?, ?, ?) ON CONFLICT(year, scope) DO UPDATE SET data = excluded.data, computed_at = excluded.computed_at')
        .bind(year, scope, JSON.stringify(w), w.computedAt).run();
    }
    return c.json(forViewer(forSettings(w, settings.features, settings.rewardsEnabled), viewer), 200);
  },
);
