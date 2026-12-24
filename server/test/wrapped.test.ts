// GET /api/wrapped/{year}: Kinwall Wrapped, the year in review. Counts from stored history, narrowed
// on the server to who's looking (money for grown-ups, check-ins for the person themself), pets never
// ranked or given their own year, and the grown-up switch that turns it off.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { cacheFresh, eventDayIn, forSettings, forViewer, longestRun, nightsIn, wrappedYear, type Wrapped } from '../src/wrapped.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';
const NOW = new Date('2026-12-27T18:00:00Z'); // Dec 27 in Los Angeles: Wrapped season

async function setup() {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS);
  const env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as Env;
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const sql = (q: string, ...args: unknown[]) => db.prepare(q).bind(...args).run();
  const features = async (patch: Record<string, boolean>) =>
    assert.equal((await req('/api/settings', 'PATCH', { features: { ...(await req('/api/settings')).json.features, ...patch } })).status, 200);
  await req('/api/settings', 'PATCH', { timezone: 'America/Los_Angeles' });
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#7AB8FF', grownUp: true })).json;
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#F5A65B' })).json;
  const mochi = (await req('/api/members', 'POST', { name: 'Mochi', color: '#C9A27E', kind: 'pet', petType: 'dog', caregiverIds: [alex.id] })).json;
  assert.ok(mochi.id, JSON.stringify(mochi));
  const key = async (owner?: string) => {
    const k = (await req('/api/keys', 'POST', { name: `k-${owner ?? 'wall'}`, scope: 'display' })).json;
    if (owner) assert.equal((await req(`/api/keys/${k.id}`, 'PATCH', { owner })).status, 200);
    return k.key as string;
  };
  let n = 0;
  const chore = async (title: string, memberId: string, petIds: string[] = []) => {
    const c = (await req('/api/chores', 'POST', { title, memberId, points: 2 })).json;
    if (petIds.length) await sql('UPDATE chores SET pet_ids = ? WHERE id = ?', JSON.stringify(petIds), c.id);
    return c.id as string;
  };
  const done = (choreId: string, memberId: string, date: string, status = 'approved') =>
    sql('INSERT INTO chore_completions (id, chore_id, date, member_id, completed_at, points_awarded, status) VALUES (?,?,?,?,?,?,?)', `cc${n++}`, choreId, date, memberId, `${date}T18:00:00Z`, 2, status);
  return { db, req, sql, features, key, alex, maya, leo, mochi, chore, done, next: () => `x${n++}` };
}

test('wrapped: pure helpers', () => {
  assert.deepEqual(longestRun(['2026-03-03', '2026-03-01', '2026-03-02', '2026-03-02', '2026-03-05']), { days: 3, from: '2026-03-01', to: '2026-03-03' });
  assert.deepEqual(longestRun(['2026-12-31', '2026-01-01']), { days: 1, from: '2026-01-01', to: '2026-01-01' });
  assert.equal(longestRun([]), null);
  assert.equal(nightsIn(2026, '2026-07-01', '2026-07-06'), 5);
  assert.equal(nightsIn(2026, '2026-12-29', '2027-01-03'), 3); // only this year's nights
  assert.equal(nightsIn(2026, '2025-12-30', '2026-01-02'), 1);
  assert.equal(wrappedYear('2026-12-19'), 2025);
  assert.equal(wrappedYear('2026-12-20'), 2026);
  assert.equal(wrappedYear('2027-01-15'), 2026);
  // Shown from Dec 20 while the year is still going: worked out again as the last days come in.
  assert.equal(cacheFresh(2026, '2026-12-20T10:00:00.000Z', new Date('2026-12-21T10:00:00Z')), false);
  // A year worked out on Dec 31 is worked out again later (late entries), one from February is kept.
  assert.equal(cacheFresh(2026, '2026-12-31T10:00:00.000Z', new Date('2027-01-02T00:00:00Z')), false);
  assert.equal(cacheFresh(2026, '2027-02-03T10:00:00.000Z', new Date('2028-06-01T00:00:00Z')), true);
  assert.equal(cacheFresh(2026, '2026-12-27T10:00:00.000Z', new Date('2026-12-27T12:00:00Z')), true);
});

test('wrapped: viewer and feature filters leave out what they should', () => {
  const w = { year: 2026, memberId: 'm', computedAt: '', chores: { done: 1, points: 2, members: [] }, topChore: null, streak: null, dinners: { cooked: 1, newRecipes: 0, top: [], flavor: null, bestNew: null, kits: 0, takeout: 0 }, favoriteDinner: null, books: null, rewards: { picked: 1, top: null }, freeTimeMinutes: 5, trips: { trips: 1, nights: 2, outings: 3 }, calendar: null, pets: null, home: { jobs: 1, spentCents: 500 }, checkIns: { days: 4 } } satisfies Wrapped;
  assert.equal(forViewer(w, { grownUp: false, self: true }).home, null);
  assert.equal(forViewer(w, { grownUp: true, self: false }).checkIns, null);
  assert.deepEqual(forViewer(w, { grownUp: true, self: true }).home, { jobs: 1, spentCents: 500 });
  const all = { chores: true, meals: true, trackersReading: true, outings: true, trips: true, upkeep: true, checkIns: true };
  const off = forSettings(w, { ...all, chores: false, meals: false, trips: false, checkIns: false }, true);
  assert.equal(off.chores, null); assert.equal(off.rewards, null); assert.equal(off.freeTimeMinutes, null); assert.equal(off.dinners, null); assert.equal(off.checkIns, null);
  assert.deepEqual(off.trips, { trips: 0, nights: 0, outings: 3 });
  assert.equal(forSettings(w, all, false).rewards, null); // rewards turned off
});

test('wrapped: the family year counts chores, streaks, dinners, books, rewards, trips, events and pet care', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, sql, features, alex, maya, leo, mochi, chore, done, next } = await setup();
  const feed = await chore('Feed Mochi', maya.id, [mochi.id]);
  const dishes = await chore('Unload dishes', alex.id);
  for (const d of ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04']) await done(feed, maya.id, d);
  await done(feed, maya.id, '2026-06-01');
  await done(dishes, alex.id, '2026-03-05'); // the family's run goes on a day after Maya's
  await done(dishes, alex.id, '2026-05-06');
  await done(dishes, leo.id, '2026-05-07', 'pending'); // waiting for a grown-up: not counted
  await done(dishes, alex.id, '2025-12-31'); // last year
  // Dinners: tacos twice, a new soup once, and an order in that isn't cooking.
  await sql("INSERT INTO recipes (id, name, default_servings, created_at, updated_at) VALUES ('r1', 'Taco night', 4, '2025-01-01', '2025-01-01'), ('r2', 'Soup', 4, '2026-01-01', '2026-01-01')");
  await sql("INSERT INTO meals (id, date, slot, title, meal_kind, recipe_id, status, servings, created_at, updated_at) VALUES ('m0', '2025-11-01', 'dinner', 'Taco night', 'recipe', 'r1', 'prepared', 4, '', ''), ('m1', '2026-02-01', 'dinner', 'Taco night', 'recipe', 'r1', 'prepared', 4, '', ''), ('m2', '2026-02-08', 'dinner', 'Taco night', 'recipe', 'r1', 'prepared', 4, '', ''), ('m3', '2026-02-09', 'dinner', 'Soup', 'recipe', 'r2', 'prepared', 4, '', ''), ('m4', '2026-02-10', 'dinner', 'Pizza place', 'dining_out', NULL, 'prepared', 4, '', ''), ('m5', '2026-02-11', 'dinner', 'Pasta', 'freeform', NULL, 'planned', 4, '', '')");
  const book = (memberId: string, finishedOn: string, totalPages: number) => sql("INSERT INTO tracker_entries (id, kind, member_id, date, title, data, created_at, updated_at) VALUES (?, 'reading', ?, ?, 'A book', ?, '', '')", next(), memberId, finishedOn, JSON.stringify({ status: 'finished', finishedOn, totalPages }));
  await book(maya.id, '2026-04-01', 120);
  await book(maya.id, '2026-09-01', 80);
  await book(leo.id, '2025-08-01', 50); // last year
  await sql("INSERT INTO reward_redemptions (id, reward_id, member_id, title, emoji, cost, status, date, requested_at) VALUES ('rr1', NULL, ?, 'Pick the movie', '🎬', 5, 'given', '2026-04-04', ''), ('rr2', NULL, ?, 'Pick the movie', '🎬', 5, 'approved', '2026-05-04', ''), ('rr3', NULL, ?, 'Ice cream', '🍦', 5, 'declined', '2026-05-04', '')", maya.id, leo.id, leo.id);
  await sql("INSERT INTO trips (id, data, revision, created_by, created_at, updated_at) VALUES ('t1', ?, 1, NULL, '', ''), ('t2', ?, 1, NULL, '', '')",
    JSON.stringify({ title: 'Lake cabin', startDate: '2026-07-01', endDate: '2026-07-06', audience: 'everyone' }),
    JSON.stringify({ title: 'Grown-ups away', startDate: '2026-08-01', endDate: '2026-08-03', audience: 'grownups' }));
  await features({ trips: true });
  const cal = (await req('/api/calendars')).json.find((c: { kind: string }) => c.kind === 'local') ?? (await req('/api/calendars', 'POST', { name: 'Family', kind: 'local' })).json;
  for (const [id, start] of [['e1', '2026-10-18T09:00:00Z'], ['e2', '2026-10-18T15:00:00Z'], ['e3', '2026-03-02T10:00:00Z']]) await sql("INSERT INTO events (id, calendar_id, title, start, end, all_day, updated_at) VALUES (?, ?, 'Busy', ?, ?, 0, '')", id, cal.id, start, start);
  await sql("INSERT INTO upkeep_log (id, title, done_on, member_id, cost_cents, pet_ids, created_at) VALUES ('u1', 'Vet visit', '2026-05-01', ?, 12000, ?, ''), ('u2', 'Furnace filter', '2026-09-01', ?, 2000, '[]', '')", alex.id, JSON.stringify([mochi.id]), alex.id);

  const r = await req('/api/wrapped/2026');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const w = r.json;
  assert.equal(w.memberId, null);
  // In the family's order (Alex, Maya), counts only: never a ranking.
  assert.deepEqual(w.chores, { done: 7, points: 14, members: [{ memberId: alex.id, count: 2 }, { memberId: maya.id, count: 5 }] });
  // The family's streak: days in a row anyone did a chore, never whose run it was.
  assert.deepEqual(w.streak, { days: 5, from: '2026-03-01', to: '2026-03-05' });
  // Tacos twice, soup once, pasta planned but never marked cooked: no dinner made 3 times yet.
  assert.deepEqual(w.dinners, { cooked: 4, newRecipes: 1, top: [], flavor: null, bestNew: null, kits: 0, takeout: 1 });
  assert.deepEqual(w.books, { finished: 2, pages: 200, members: [{ memberId: maya.id, count: 2 }] });
  assert.deepEqual(w.rewards, { picked: 2, top: { title: 'Pick the movie', emoji: '🎬', count: 2 } });
  assert.deepEqual(w.trips, { trips: 1, nights: 5, outings: 0 }); // the grown-ups-only trip never counts
  assert.equal(w.calendar.events, 3);
  assert.equal(w.calendar.months[9], 2);
  assert.deepEqual(w.calendar.busiestDay, { date: '2026-10-18', events: 2 });
  assert.deepEqual(w.pets, [{ memberId: mochi.id, tasks: 6 }]); // 5 feedings and a vet visit
  assert.deepEqual(w.home, { jobs: 2, spentCents: 14000 }); // a grown-up's device
  assert.equal(w.checkIns, null); // the family's year never has anyone's check-ins
  assert.ok(!JSON.stringify(w).includes('Lake cabin'), 'no places');
});

test('wrapped: dinners count what was on the plan for days gone by, marked cooked or not', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, sql, alex, maya } = await setup();
  const long = 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon';
  // The long one came in a meal kit this year; tacos and soup are old favorites.
  await sql("INSERT INTO recipes (id, name, default_servings, created_at, updated_at) VALUES ('r1', 'Taco night', 4, '2024-05-01', ''), ('r2', 'Soup', 4, '2024-05-01', ''), ('r3', ?, 4, '2026-03-30T10:00:00Z', '')", long);
  await sql("INSERT INTO recipe_tags (id, name, name_key) VALUES ('tm', 'Tex-Mex', 'tex-mex'), ('cf', 'Comfort food', 'comfort food')");
  await sql("INSERT INTO recipe_tag_links (recipe_id, tag_id) VALUES ('r1', 'tm'), ('r3', 'tm'), ('r2', 'cf')");
  await sql("INSERT INTO meal_kits (id, recipe_id, provider, received_on, created_at, updated_at) VALUES ('k1', 'r3', 'HelloFresh', '2026-03-28', '', '')");
  await sql("INSERT INTO recipe_ratings (recipe_id, member_id, stars) VALUES ('r3', ?, 5), ('r3', ?, 4), ('r1', ?, 5)", alex.id, maya.id, alex.id);
  await sql("INSERT INTO restaurants (id, name, cuisine, created_at, updated_at) VALUES ('casa', 'Casa Verde', ' tex-mex ', '', '')");
  const meal = (id: string, date: string, recipe: string | null, title: string, extra: { slot?: string; kind?: string; status?: string } = {}) =>
    sql("INSERT INTO meals (id, date, slot, title, meal_kind, recipe_id, status, servings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 4, '', '')",
      id, date, extra.slot ?? 'dinner', title, extra.kind ?? (recipe ? 'recipe' : 'freeform'), recipe, extra.status ?? 'planned');
  // Soup three times in January, tacos three times in March (later, so tacos win the tie), the long
  // one once and marked cooked. A soup still ahead, a soup lunch and takeout don't count.
  for (const [i, d] of ['2026-01-05', '2026-01-12', '2026-01-19'].entries()) await meal(`s${i}`, d, 'r2', 'Soup');
  for (const [i, d] of ['2026-03-02', '2026-03-09', '2026-03-16'].entries()) await meal(`t${i}`, d, 'r1', 'Taco night');
  await meal('c0', '2026-04-01', 'r3', long, { status: 'prepared' });
  await meal('f0', '2026-12-30', 'r2', 'Soup');
  await meal('l0', '2026-05-01', 'r2', 'Soup', { slot: 'lunch' });
  for (const [i, d] of ['2026-06-01', '2026-06-08'].entries()) await meal(`o${i}`, d, null, 'Pizza place', { kind: 'dining_out' });
  for (const [i, d] of ['2026-07-01', '2026-07-08'].entries()) {
    await meal(`v${i}`, d, null, 'Casa Verde', { kind: 'dining_out' });
    await sql("UPDATE meals SET restaurant_id = 'casa' WHERE id = ?", `v${i}`);
  }
  const w = (await req('/api/wrapped/2026')).json;
  assert.deepEqual(w.dinners, { cooked: 7, newRecipes: 3, top: [
    { title: 'Taco night', recipeId: 'r1', count: 3 }, { title: 'Soup', recipeId: 'r2', count: 3 }, { title: long, recipeId: 'r3', count: 1 },
  ],
  // Tex-Mex: 3 taco nights, the skillet and 2 Casa Verde takeouts (its cuisine, any case).
  flavor: { name: 'Tex-Mex', dinners: 6 },
  bestNew: { title: long, recipeId: 'r3', stars: 4.5 }, // tacos have 5 stars but aren't new
  kits: 1,
  takeout: 4 });
});

test('wrapped: money only to grown-ups, check-ins only to the person, a kid device only its own year', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, sql, key, alex, maya, leo, chore, done } = await setup();
  const c = await chore('Tidy room', maya.id);
  await done(c, maya.id, '2026-02-02');
  await sql("INSERT INTO upkeep_log (id, title, done_on, member_id, cost_cents, created_at) VALUES ('u1', 'Gutters', '2026-05-01', ?, 9900, '')", alex.id);
  await sql("INSERT INTO check_ins (member_id, date, points, at) VALUES (?, '2026-02-02', 0, ''), (?, '2026-02-03', 0, ''), (?, '2026-02-03', 0, '')", maya.id, maya.id, leo.id);
  const wall = await key();
  const mayas = await key(maya.id);
  const alexs = await key(alex.id);

  const onWall = await req('/api/wrapped/2026', 'GET', undefined, wall);
  assert.equal(onWall.status, 200, JSON.stringify(onWall.json));
  assert.equal(onWall.json.home, null, 'no money on a wall');
  assert.equal(onWall.json.chores.done, 1);
  assert.deepEqual((await req('/api/wrapped/2026', 'GET', undefined, alexs)).json.home, { jobs: 1, spentCents: 9900 }); // a grown-up's own device

  const own = await req(`/api/wrapped/2026?member=${maya.id}`, 'GET', undefined, mayas);
  assert.equal(own.status, 200);
  assert.deepEqual(own.json.checkIns, { days: 2 });
  assert.deepEqual(own.json.topChore, { title: 'Tidy room', emoji: null, count: 1 });
  assert.equal(own.json.home, null);
  assert.equal((await req(`/api/wrapped/2026?member=${maya.id}`)).json.checkIns, null, 'not even a parent sees her check-ins');
  assert.equal((await req(`/api/wrapped/2026?member=${maya.id}`, 'GET', undefined, wall)).json.checkIns, null);
  assert.equal((await req(`/api/wrapped/2026?member=${leo.id}`, 'GET', undefined, mayas)).status, 403, "a kid's device: only her own year");
  assert.equal((await req(`/api/wrapped/2026?member=${maya.id}`, 'GET', undefined, alexs)).status, 200, "a grown-up's device: any person's");
});

test('wrapped: pets have no year of their own; off means 404; years ahead are refused; kept and refreshed', async (t) => {
  t.after(() => mock.timers.reset());
  const { db, req, features, maya, mochi, chore, done } = await setup();
  assert.equal((await req(`/api/wrapped/2026?member=${mochi.id}`)).status, 404);
  assert.equal((await req('/api/wrapped/2027')).status, 400);
  const c = await chore('Tidy room', maya.id);
  await done(c, maya.id, '2026-02-02');
  assert.equal((await req('/api/wrapped/2026')).json.chores.done, 1);
  await done(c, maya.id, '2026-02-03');
  assert.equal((await req('/api/wrapped/2026')).json.chores.done, 1, 'kept for a few hours');
  mock.timers.setTime(NOW.getTime() + 7 * 60 * 60 * 1000);
  assert.equal((await req('/api/wrapped/2026')).json.chores.done, 2, 'then worked out again');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM wrapped_cache').all<{ n: number }>().results[0].n, 1);

  await features({ chores: false });
  assert.equal((await req('/api/wrapped/2026')).json.chores, null, 'a feature turned off leaves its part out');
  assert.equal((await req('/api/settings', 'PATCH', { wrappedEnabled: false })).json.wrappedEnabled, false);
  assert.equal((await req('/api/wrapped/2026')).status, 404);
});

test('eventDayIn: the household day an event counts on, east and west of UTC, over DST and year edges', () => {
  const timed = (start: string, end = start) => ({ start, end, allDay: false });
  const allDay = (start: string, end: string) => ({ start, end, allDay: true });
  const year = (tz: string, e: { start: string; end: string; allDay: boolean }) => eventDayIn(e, tz, '2026-01-01', '2026-12-31');
  // West of UTC: an evening event is still that day, not the next UTC day.
  assert.equal(eventDayIn(timed('2026-12-06T01:30:00Z'), 'America/New_York', '2026-12-01', '2026-12-31'), '2026-12-05');
  assert.equal(year('America/New_York', timed('2027-01-01T02:00:00Z')), '2026-12-31', "New Year's Eve at 9 PM is this year");
  assert.equal(year('America/New_York', timed('2026-01-01T02:00:00Z')), null, "last New Year's Eve is last year");
  // East of UTC: the morning is already the next day.
  assert.equal(year('Pacific/Auckland', timed('2026-12-31T19:00:00Z')), null, 'Jan 1 2027 in Auckland');
  assert.equal(year('Pacific/Auckland', timed('2025-12-31T12:00:00Z')), '2026-01-01');
  assert.equal(eventDayIn(timed('2026-07-04T22:30:00Z'), 'Asia/Tokyo', '2026-07-05', '2026-07-05'), '2026-07-05');
  // Daylight saving: late on the night the clocks change is still that day.
  assert.equal(year('America/Los_Angeles', timed('2026-03-09T06:30:00Z')), '2026-03-08'); // 11:30 PM PDT
  assert.equal(year('America/Los_Angeles', timed('2026-11-02T07:30:00Z')), '2026-11-01'); // 11:30 PM PST
  assert.equal(year('Europe/London', timed('2026-03-28T23:30:00Z')), '2026-03-28'); // before the clocks go forward
  assert.equal(year('Europe/London', timed('2026-03-29T23:30:00Z')), '2026-03-30'); // 12:30 AM BST
  // All-day events keep their dates in any zone; the end date is exclusive.
  assert.equal(year('Pacific/Auckland', allDay('2026-12-31', '2027-01-01')), '2026-12-31');
  assert.equal(year('America/Los_Angeles', allDay('2027-01-01', '2027-01-02')), null);
  // An event over several days counts once, on its first day inside the range.
  assert.equal(year('America/New_York', allDay('2025-12-30', '2026-01-03')), '2026-01-01');
  assert.equal(eventDayIn(allDay('2026-12-18', '2026-12-21'), 'UTC', '2026-12-20', '2026-12-26'), '2026-12-20');
  assert.equal(eventDayIn(allDay('2026-12-18', '2026-12-20'), 'UTC', '2026-12-20', '2026-12-26'), null, 'ended the day before');
  assert.equal(eventDayIn(timed('2026-12-20T02:00:00Z', '2026-12-21T15:00:00Z'), 'America/New_York', '2026-12-20', '2026-12-26'), '2026-12-20', 'a timed event running into the range');
  assert.equal(eventDayIn(timed('2026-12-19T23:00:00Z', '2026-12-20T05:00:00Z'), 'America/New_York', '2026-12-20', '2026-12-26'), null, 'ends at midnight: not in the range');
});

test('wrapped: events by the household day, up to today (evenings west of UTC, year edges, multi-day)', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, sql } = await setup(); // Los Angeles, Dec 27 2026
  const cal = (await req('/api/calendars')).json.find((c: { kind: string }) => c.kind === 'local') ?? (await req('/api/calendars', 'POST', { name: 'Family', kind: 'local' })).json;
  const ev = (id: string, start: string, end: string, allDay = 0) => sql("INSERT INTO events (id, calendar_id, title, start, end, all_day, updated_at) VALUES (?, ?, 'Busy', ?, ?, ?, '')", id, cal.id, start, end, allDay);
  // Three on Dec 5 between 8:30 and 9:30 PM in Los Angeles (Dec 6 in UTC), one on Dec 6 at noon.
  for (const [i, s] of ['2026-12-06T04:30:00Z', '2026-12-06T05:00:00Z', '2026-12-06T05:30:00Z'].entries()) await ev(`d${i}`, s, s);
  await ev('noon', '2026-12-06T20:00:00Z', '2026-12-06T21:00:00Z');
  await ev('nye-last', '2026-01-01T05:00:00Z', '2026-01-01T06:00:00Z'); // Dec 31 2025, 9 PM: last year
  await ev('trip', '2025-12-30', '2026-01-03', 1); // all-day across New Year: counted once, in January
  await ev('today', '2026-12-27T17:00:00Z', '2026-12-27T18:00:00Z');
  await ev('ahead', '2026-12-30T17:00:00Z', '2026-12-30T18:00:00Z'); // still ahead: not yet
  const w = (await req('/api/wrapped/2026')).json;
  assert.deepEqual(w.calendar, { events: 6, months: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5], busiestDay: { date: '2026-12-05', events: 3 } });
  const last = (await req('/api/wrapped/2025')).json;
  assert.deepEqual(last.calendar, { events: 2, months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2], busiestDay: { date: '2025-12-30', events: 1 } });
});
