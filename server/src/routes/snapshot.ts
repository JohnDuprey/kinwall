import {loadAway,effectiveChore} from '../away.ts';
import { cachedChoreRead } from '../chore-read-cache.ts';
import type { KinwallDb } from '../db.ts';
import { schoolworkVisibleSql } from '../schoolwork.ts';
import { schoolworkOff } from '../school-days.ts';
import { goalProgressFor } from '../chore-goals.ts';
// A member's day (or week) at a glance: greeting, weather, their events + everyone's, their chores,
// their due/important list items, birthdays, and a peek at tomorrow. What the header avatar opens,
// and the MCP get_snapshot tool.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { hostTimezone } from '../env.ts';
import { localMidnight } from '../recurrence.ts';
import { readMealKits } from '../meal-kits.ts';
import { BoardSchema, ErrorSchema, SnapshotSchema } from '../schemas.ts';
import { readMeals } from '../meals.ts';
import { checkInPointsFor, parseFeatures, readSettings } from './settings.ts';
import { eventInstances } from './events.ts';
import { isConnectedApp } from '../auth.ts';
import { DISPLAY_DAYS_BACK, dueDates, dueOnDate, eligibleOf, type ChoreRow } from './chores.ts';
import { FLAGGED_OPEN, groupSteps, priorityRankSql, stepsQuery, toItemApi, type ListItemRow, type ListItemStepRow } from './lists.ts';
import { todayInTz } from './members.ts';
import { getWeather, weatherIn } from './weather.ts';
import { requestLang, words, type Lang } from '../i18n.ts';

export const snapshotRoutes = createRouter();

type Snapshot = z.infer<typeof SnapshotSchema>;

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`); // noon: no DST-edge date shift
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Good morning, Maya" by the household-local hour (morning 5-11, afternoon 12-16, else evening). */
export function greetingFor(name: string, hour: number, lang: Lang = 'en'): string {
  const { t } = words(lang);
  return hour >= 5 && hour < 12 ? t('Good morning, {name}', { name }) : hour >= 12 && hour < 17 ? t('Good afternoon, {name}', { name }) : t('Good evening, {name}', { name });
}

/** The date in `year` a YYYY-MM-DD / --MM-DD birthday falls on (Feb 29 -> Feb 28 outside leap years). */
export function birthdayIn(birthday: string, year: number): string {
  const md = birthday.slice(-5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${md === '02-29' && !leap ? '02-28' : md}`;
}

type Birthday = Snapshot['birthdays'][number];

// Member birthdays plus "Birthdays"-category events, within `dates`, sorted by date. Shared by
// /api/snapshot and /api/board so the "which day a birthday falls on" logic lives in one place.
function birthdaysInRange(
  members: { id: string; name: string; avatar: string | null; birthday: string | null }[],
  events: { id: string; title: string; date: string; categoryId: string | null }[],
  dates: string[],
  birthdayCats: Set<string>,
): Birthday[] {
  const birthdays: Birthday[] = [];
  for (const m of members) {
    if (!m.birthday) continue;
    for (const y of new Set(dates.map((d) => Number(d.slice(0, 4))))) {
      const date = birthdayIn(m.birthday, y);
      if (!dates.includes(date)) continue;
      birthdays.push({ memberId: m.id, eventId: null, name: m.name, avatar: m.avatar, date, age: m.birthday.startsWith('--') ? null : y - Number(m.birthday.slice(0, 4)) });
    }
  }
  for (const ev of events) {
    if (!ev.categoryId || !birthdayCats.has(ev.categoryId)) continue;
    // "Sam's Birthday" on the day Sam's own birthday is already listed: once is enough.
    if (birthdays.some((b) => b.memberId && b.date === ev.date && ev.title.toLowerCase().includes(b.name.toLowerCase()))) continue;
    birthdays.push({ memberId: null, eventId: ev.id, name: ev.title, avatar: null, date: ev.date, age: null });
  }
  birthdays.sort((a, b) => a.date.localeCompare(b.date));
  return birthdays;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const priorityRank = (p: string) => ({ urgent: 0, high: 1, normal: 2, low: 3 } as Record<string, number>)[p] ?? 2;

async function boardSettings(db: KinwallDb) {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('timezone','features')").all<{ key: string; value: string }>();
  const values = new Map(results.map(row => [row.key, row.value]));
  return { timezone: values.get('timezone') ?? null, features: parseFeatures(values.get('features')) };
}

// The expensive, date-specific chore inputs are independent of the live board's generatedAt,
// weather, events and list items. Source counters invalidate them on edits/imports/cascades.
async function boardChores(db: KinwallDb, today: string, tz: string) {
  return cachedChoreRead(db, JSON.stringify(['board', today, tz]), async () => {
    const [choresRes, completionsRes] = await db.batch<unknown>([
      db.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND active = 1 ORDER BY sort, created_at`),
      db.prepare('SELECT chore_id, status FROM chore_completions WHERE date = ?').bind(today),
    ]);
    const rows = choresRes.results as ChoreRow[];
    const completions = completionsRes.results as { chore_id: string; status: string }[];
    const completedToday = new Set(completions.filter(r => r.status === 'approved').map(r => r.chore_id));
    const pendingToday = new Set(completions.filter(r => r.status === 'pending').map(r => r.chore_id));
    const goalStates = await goalProgressFor(db, rows, today);
    const since = addDays(today, -DISPLAY_DAYS_BACK), yesterday = addDays(today, -1);
    const away = await loadAway(db, since, today);
    const noSchool = await schoolworkOff(db, since, today, rows, away);
    // Optional today (only required on school days): shown, but in no count.
    const optionalToday = new Set(rows.filter(row => noSchool.optional(row, today)).map(row => row.id));
    const dueToday = rows.filter(row => dueOnDate(row, today, tz) && (completedToday.has(row.id) || pendingToday.has(row.id) || optionalToday.has(row.id) || !noSchool(row, today)) && (!goalStates.get(row.id)?.full || completedToday.has(row.id) || pendingToday.has(row.id))).map(row => effectiveChore(row, today, away));
    const lastDue = rows.flatMap(r => {
      if (r.school_kind) return [];
      const date = r.repeat_goal ? null : [...dueDates(r, since, yesterday, tz)].filter(d => !away.duty(r, d).excused).sort().pop();
      // An optional day is never late.
      return date && date >= since && date < today && !noSchool.optional(r, date) ? [{ r: effectiveChore(r, date, away), date }] : [];
    });
    const ticked = !lastDue.length ? new Set<string>() : new Set((await db.prepare(
      "SELECT chore_id FROM chore_completions WHERE (chore_id, date) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1)) UNION ALL SELECT chore_id FROM chore_dismissals WHERE (chore_id, date) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1))",
    ).bind(JSON.stringify(lastDue.map(({ r, date }) => [r.id, date]))).all<{ chore_id: string }>()).results.map(x => x.chore_id));
    const overdueChores = lastDue.filter(({ r }) => !ticked.has(r.id)).sort((a, b) => a.date.localeCompare(b.date))
      .map(({ r, date }) => ({ id: r.id, title: r.title, emoji: r.emoji, memberId: r.member_id, eligibleMemberIds: eligibleOf(r), points: r.points, date }));
    return { dueToday, completedToday, pendingToday, optionalToday, overdueChores };
  });
}

snapshotRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/snapshot',
    tags: ['Snapshot'],
    summary: "One member's day (or next 7 days): greeting, weather, events, chores, due/important list items, birthdays, and tomorrow at a glance. A feature that's off answers empty in the same shape: no chores while features.chores is off, checkInPoints 0 while features.chores or features.checkIns is off, no items while features.lists is off, no meals while features.meals is off.",
    security: [{ Bearer: [] }],
    request: { query: z.object({ member: z.string(), range: z.enum(['day', 'week']).default('day') }) },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: SnapshotSchema } } },
      404: { description: 'no such member', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const lang = await requestLang(c);
    const { member: memberId, range } = c.req.valid('query');
    const db = c.env.DB;
    const now = new Date();
    const settings = await readSettings(db);
    const tz = settings.timezone ?? hostTimezone();
    const today = todayInTz(tz, now);
    const [membersRes, choresRes, itemsRes, stepsRes, categoriesRes, checkInRes] = await db.batch<unknown>([
      db.prepare('SELECT id, name, color, avatar, birthday, helper FROM members ORDER BY sort, created_at'),
      db.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND active = 1 ORDER BY sort, created_at`),
      db
        .prepare(
          `SELECT li.*, l.name AS list_name, l.emoji AS list_emoji FROM list_items li JOIN lists l ON l.id = li.list_id
           WHERE l.archived = 0 AND l.purpose IS NOT 'pantry' AND ${FLAGGED_OPEN} AND li.member_id = ?
           ORDER BY li.due_date IS NULL, li.due_date, ${priorityRankSql('li.priority')}, li.sort`,
        )
        .bind(memberId),
      stepsQuery(db, `member_id = ? AND ${FLAGGED_OPEN}`, memberId),
      db.prepare("SELECT id FROM categories WHERE name LIKE '%birthday%'"),
      db.prepare('SELECT 1 FROM check_ins WHERE member_id = ? AND date = ?').bind(memberId, today),
    ]);
    const members = membersRes.results as { id: string; name: string; color: string; avatar: string | null; birthday: string | null; helper: number }[];
    const member = members.find((m) => m.id === memberId);
    if (!member) return c.json({ error: 'member not found' }, 404);
    const helper = !!member.helper; // a helper's day has only their own events, not everyone's (family.ts)

    const tomorrow = addDays(today, 1);
    const to = range === 'week' ? addDays(today, 6) : today;
    const last = range === 'week' ? to : tomorrow; // day range also looks at tomorrow
    const dates: string[] = [];
    for (let d = today; d <= last; d = addDays(d, 1)) dates.push(d);

    // Events: theirs plus everyone's (untagged), except for a helper. Birthdays-category events go to birthdays instead,
    // whoever they're tagged to. Each is listed under its local start day (or today, if it began earlier).
    const birthdayCats = new Set((categoriesRes.results as { id: string }[]).map((r) => r.id));
    const dayOf = (start: string, allDay: boolean) => {
      const d = allDay ? start.slice(0, 10) : todayInTz(tz, new Date(start));
      return d < today ? today : d;
    };
    const all = (await eventInstances(db, localMidnight(today, tz), localMidnight(addDays(last, 1), tz), undefined, { noVillage: await isConnectedApp(c) }))
      .map((ev) => ({ ...ev, date: dayOf(ev.start, ev.allDay) }))
      .filter((ev) => ev.date <= last && (!ev.allDay || ev.end.slice(0, 10) > today)); // all-day ends are exclusive
    const events = all.filter((ev) => !(ev.categoryId && birthdayCats.has(ev.categoryId)) && ((ev.memberIds.length === 0 && !helper) || ev.memberIds.includes(memberId)));

    const birthdays = birthdaysInRange(members, all, dates, birthdayCats);

    const choreDays = range === 'week' ? dates : [today];
    // chore:date -> who it was credited to (null = nobody in particular)
    const completions = new Map(
      ((await db.prepare('SELECT chore_id, date, member_id, status FROM chore_completions WHERE date >= ? AND date <= ?').bind(today, to).all<{ chore_id: string; date: string; member_id: string | null; status: string }>()).results).map((r) => [`${r.chore_id}:${r.date}`, r] as const),
    );
    // A feature that's off answers empty, in the same shape (settings.features).
    const goalDays = new Map(await Promise.all(choreDays.map(async date => [date, await goalProgressFor(db, choresRes.results as ChoreRow[], date)] as const)));
    const away=await loadAway(db,choreDays[0],choreDays[choreDays.length-1]);
    const noSchool = await schoolworkOff(db, choreDays[0], choreDays[choreDays.length - 1], choresRes.results as ChoreRow[]);
    const chores = !settings.features.chores ? [] : choreDays.flatMap((date) =>
      (choresRes.results as unknown as ChoreRow[])
        .filter((row) => away.forMember(row,date,memberId) && dueOnDate(row, date, tz) && (completions.has(`${row.id}:${date}`) || !noSchool(row, date)) && (!goalDays.get(date)?.get(row.id)?.full || completions.has(`${row.id}:${date}`)))
        .map((row) => {
          const cc = completions.get(`${row.id}:${date}`);
          // Waiting for a parent's OK is not done yet.
          return { id: row.id, title: row.title, emoji: row.emoji, points: row.points, dueTime: row.due_time, date, done: cc?.status === 'approved', pending: cc?.status === 'pending', doneBy: cc?.member_id ?? null, shared: !row.member_id };
        }),
    );

    const steps = groupSteps(stepsRes.results as unknown as ListItemStepRow[]);
    const itemRows = settings.features.lists ? itemsRes.results as unknown as (ListItemRow & { list_name: string; list_emoji: string | null })[] : [];
    const toItem = (r: (typeof itemRows)[number]) => ({ ...toItemApi(r, steps.get(r.id)), listName: r.list_name, listEmoji: r.list_emoji, overdue: !!r.due_date && r.due_date < today });
    const items = itemRows.filter((r) => (r.due_date && r.due_date <= to) || r.priority === 'high' || r.priority === 'urgent').map(toItem);

    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
    const isBirthday = birthdays.some((b) => b.memberId === memberId && b.date === today);
    const weather = weatherIn(await getWeather(db, now), lang);

    const meals = settings.features.meals ? await readMeals(db, today, last) : [];
    const body: Snapshot = {
      greeting: isBirthday ? words(lang).t('Happy birthday, {name}! 🎉', { name: member.name }) : greetingFor(member.name, hour, lang),
      member,
      range,
      from: today,
      to,
      generatedAt: now.toISOString(),
      weather: weather && { ...weather, days: weather.days.filter((d) => dates.includes(d.date)) },
      events: events.filter((ev) => ev.date <= to),
      chores,
      items,
      birthdays: birthdays.filter((b) => b.date <= to),
      meals: meals.filter((m) => m.date <= to),
      tomorrow:
        range === 'day'
          ? {
              date: tomorrow,
              events: events.filter((ev) => ev.date === tomorrow),
              items: itemRows.filter((r) => r.due_date === tomorrow).map(toItem),
              birthdays: birthdays.filter((b) => b.date === tomorrow),
              meals: meals.filter((m) => m.date === tomorrow),
            }
          : null,
      checkedIn: checkInRes.results.length > 0,
      checkInPoints: checkInPointsFor(settings),
    };
    return c.json(body, 200);
  },
);

type Board = z.infer<typeof BoardSchema>;

snapshotRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/board',
    tags: ['Snapshot'],
    summary: 'Household bulletin board: everyone\'s events, due/important list items, chores, birthdays and borrowed library books due back for the next `days` days. A feature that\'s off answers empty in the same shape: chores while features.chores is off, items while features.lists is off, meals while features.meals is off, booksDue while features.trackersReading is off.',
    security: [{ Bearer: [] }],
    request: { query: z.object({ days: z.coerce.number().int().min(1).max(14).default(7) }) },
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: BoardSchema } } } },
  }),
  async (c) => {
    const lang = await requestLang(c);
    const { days } = c.req.valid('query');
    const db = c.env.DB;
    const now = new Date();
    const settings = await boardSettings(db);
    const tz = settings.timezone ?? hostTimezone();
    const today = todayInTz(tz, now);
    const to = addDays(today, days - 1);
    const dates: string[] = [];
    for (let d = today; d <= to; d = addDays(d, 1)) dates.push(d);

    const boardRows = await db.batch<unknown>([
      db.prepare('SELECT id, name, color, avatar, birthday FROM members ORDER BY sort, created_at'),
      ...(settings.features.lists ? [db.prepare(
        `SELECT li.*, l.name AS list_name, l.emoji AS list_emoji FROM list_items li JOIN lists l ON l.id = li.list_id
         WHERE l.archived = 0 AND l.purpose IS NOT 'pantry' AND ${FLAGGED_OPEN}
         ORDER BY li.due_date IS NULL, li.due_date, ${priorityRankSql('li.priority')}, li.sort`,
      ),
      stepsQuery(db, FLAGGED_OPEN)] : []),
      db.prepare("SELECT id FROM categories WHERE name LIKE '%birthday%'"),
    ]);
    const membersRes = boardRows[0], categoriesRes = boardRows.at(-1)!;
    const itemsRes = settings.features.lists ? boardRows[1] : { results: [] };
    const stepsRes = settings.features.lists ? boardRows[2] : { results: [] };
    const members = membersRes.results as { id: string; name: string; color: string; avatar: string | null; birthday: string | null }[];

    const birthdayCats = new Set((categoriesRes.results as { id: string }[]).map((r) => r.id));
    const dayOf = (start: string, allDay: boolean) => {
      const d = allDay ? start.slice(0, 10) : todayInTz(tz, new Date(start));
      return d < today ? today : d;
    };
    const all = (await eventInstances(db, localMidnight(today, tz), localMidnight(addDays(to, 1), tz), undefined, { noVillage: await isConnectedApp(c) }))
      .map((ev) => ({ ...ev, date: dayOf(ev.start, ev.allDay) }))
      .filter((ev) => ev.date <= to && (!ev.allDay || ev.end.slice(0, 10) > today)); // all-day ends are exclusive
    const events = all.filter((ev) => !(ev.categoryId && birthdayCats.has(ev.categoryId)));

    const birthdays = birthdaysInRange(members, all, dates, birthdayCats);

    const { dueToday, completedToday, pendingToday, optionalToday, overdueChores } = settings.features.chores
      ? await boardChores(db, today, tz)
      : { dueToday: [] as ChoreRow[], completedToday: new Set<string>(), pendingToday: new Set<string>(), optionalToday: new Set<string>(), overdueChores: [] };
    const optional = (r: ChoreRow) => (optionalToday.has(r.id) ? { optional: true } : {});
    const memberById = new Map(members.map((m) => [m.id, m]));
    // Each person's count, chores and schoolwork apart: schoolwork opens School, chores the Chores tab.
    const isWork = (r: ChoreRow) => !!(r.school_subject_id || r.school_kind);
    const counts = (list: ChoreRow[]) => {
      const byMember = new Map<string | null, ChoreRow[]>();
      for (const row of list) byMember.set(row.member_id, [...(byMember.get(row.member_id) ?? []), row]);
      return [...byMember.entries()].map(([memberId, rows]) => {
        const m = memberId ? memberById.get(memberId) : undefined;
        return { memberId, name: m?.name ?? null, avatar: m?.avatar ?? null, color: m?.color ?? null, remaining: rows.filter((r) => !completedToday.has(r.id)).length, total: rows.length, pending: rows.filter((r) => pendingToday.has(r.id)).length };
      }).filter((c) => c.total > 0);
    };
    const chores = !settings.features.chores ? [] : counts(dueToday.filter((r) => !isWork(r) && !optionalToday.has(r.id)));
    const schoolwork = !settings.features.chores ? [] : counts(dueToday.filter(isWork));
    // A start time that isn't "HH:MM" (an older free-text one from the API) isn't a time to sort by.
    const timedChores = !settings.features.chores ? [] : dueToday
      .filter((r) => (r.due_time && HHMM.test(r.due_time)) || r.timer_minutes)
      .map((r) => ({ id: r.id, title: r.title, emoji: r.emoji, memberId: r.member_id, dueTime: r.due_time && HHMM.test(r.due_time) ? r.due_time : null, timerMinutes: r.timer_minutes ?? null, done: completedToday.has(r.id), pending: pendingToday.has(r.id), school: isWork(r), ...optional(r) }));
    // The rest of today's open chores and schoolwork (no start time or timer), each on its own: the
    // Board's Today card fills spare room with them.
    const otherChores = !settings.features.chores ? [] : dueToday
      .filter((r) => !((r.due_time && HHMM.test(r.due_time)) || r.timer_minutes) && !completedToday.has(r.id) && !pendingToday.has(r.id))
      .map((r) => ({ id: r.id, title: r.title, emoji: r.emoji, memberId: r.member_id, dueTime: null, timerMinutes: null, done: false, pending: false, school: isWork(r), ...optional(r) }))
      .sort((a, b) => Number(b.school) - Number(a.school)); // schoolwork first: it's the day's must-dos
    const steps = groupSteps(stepsRes.results as unknown as ListItemStepRow[]);
    const itemRows = settings.features.lists ? itemsRes.results as unknown as (ListItemRow & { list_name: string; list_emoji: string | null })[] : [];
    const items = itemRows
      .filter((r) => (r.due_date && r.due_date <= to) || (!r.due_date && (r.priority === 'high' || r.priority === 'urgent')))
      .map((r) => ({ ...toItemApi(r, steps.get(r.id)), listName: r.list_name, listEmoji: r.list_emoji, overdue: !!r.due_date && r.due_date < today }))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || priorityRank(a.priority) - priorityRank(b.priority));

    const weather = weatherIn(await getWeather(db, now), lang);

    const mealKitCount = settings.features.meals ? (await readMealKits(db)).filter((k) => k.receivedOn <= today).reduce((n, k) => n + k.left, 0) : 0;
    const meals = settings.features.meals ? await readMeals(db, today, to) : [];
    // Borrowed library books due back (routes/library.ts), on their day; an overdue one stays on today.
    const booksDue = settings.features.trackersReading
      ? (await db.prepare('SELECT id, title, borrowed_from, due_on FROM library_books WHERE borrowed_from IS NOT NULL AND returned_on IS NULL AND due_on <= ? ORDER BY due_on, title').bind(to).all<{ id: string; title: string; borrowed_from: string; due_on: string }>()).results
        .map((b) => ({ id: b.id, title: b.title, borrowedFrom: b.borrowed_from, dueOn: b.due_on, date: b.due_on < today ? today : b.due_on, overdue: b.due_on < today }))
      : [];
    const body: Board = {
      today,
      to,
      generatedAt: now.toISOString(),
      weather: weather && { ...weather, days: weather.days.filter((d) => dates.includes(d.date)) },
      events,
      items,
      chores,
      timedChores,
      otherChores,
      schoolwork,
      overdueChores,
      birthdays: birthdays.filter((b) => b.date <= to),
      mealKitCount,
      meals: meals.filter((m) => m.date <= to),
      booksDue,
    };
    return c.json(body, 200);
  },
);
