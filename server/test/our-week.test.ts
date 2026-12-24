// Our week (routes/our-week.ts): last full week's family counts in member order (never ranked),
// pets thanked, feature switches respected, and the optional weekly push to grown-ups only.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { lastWeek } from '../src/routes/our-week.ts';
import { runNotifications } from '../src/notify.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, body?: unknown, key = ADMIN_KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const sql = (q: string, ...binds: unknown[]) => env.DB.prepare(q).bind(...binds).run();
  await send('PATCH', '/api/settings', { timezone: 'UTC' });
  const sam = (await send('POST', '/api/members', { name: 'Sam', color: '#993366', grownUp: true })).body;
  const maya = (await send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const leo = (await send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const dog = (await send('POST', '/api/members', { name: 'Biscuit', color: '#d79954', avatar: '🐕', kind: 'pet', petType: 'dog', caregiverIds: [sam.id] })).body;
  const device = async (name: string, kind: 'kid' | 'wall', owner?: string) => {
    const k = (await send('POST', '/api/keys', { name, scope: 'display' })).body;
    assert.equal((await send('PATCH', `/api/keys/${k.id}`, { kind, owner: owner ?? 'shared' })).status, 200);
    return k.key as string;
  };
  const done = async (title: string, memberId: string, date: string, petIds: string[] = []) => {
    const id = crypto.randomUUID();
    await sql("INSERT INTO chores (id, title, member_id, points, created_at, pet_ids) VALUES (?, ?, ?, 0, ?, ?)", id, title, memberId, `${date}T08:00:00Z`, JSON.stringify(petIds));
    await sql("INSERT INTO chore_completions (id, chore_id, date, member_id, completed_at, points_awarded, status) VALUES (?, ?, ?, ?, ?, 0, 'approved')", crypto.randomUUID(), id, date, memberId, `${date}T10:00:00Z`);
  };
  const meal = (date: string, status = 'prepared', kind = 'freeform') =>
    sql("INSERT INTO meals (id, date, slot, title, meal_kind, servings, status, created_at, updated_at) VALUES (?, ?, 'dinner', 'Tacos', ?, 4, ?, ?, ?)", crypto.randomUUID(), date, kind, status, `${date}T08:00:00Z`, `${date}T08:00:00Z`);
  return { env, send, sql, sam, maya, leo, dog, device, done, meal };
}

test('lastWeek: the full week before today, Sunday or Monday first', () => {
  assert.deepEqual(lastWeek('2026-12-23', 0), { from: '2026-12-13', to: '2026-12-19' }); // a Wednesday
  assert.deepEqual(lastWeek('2026-12-23', 1), { from: '2026-12-14', to: '2026-12-20' });
  assert.deepEqual(lastWeek('2026-12-20', 0), { from: '2026-12-13', to: '2026-12-19' }); // a Sunday starts a new week
  assert.deepEqual(lastWeek('2026-12-20', 1), { from: '2026-12-07', to: '2026-12-13' }); // still in Monday's week
});

test('our week: family counts, people in member order, pets thanked, this week left out', async () => {
  const f = await setup();
  const { from, to } = lastWeek(new Date().toISOString().slice(0, 10), 0);
  await f.done('Feed Biscuit', f.leo.id, from, [f.dog.id]);
  await f.done('Dishes', f.maya.id, from);
  await f.done('Laundry', f.maya.id, to);
  await f.done('Too late', f.maya.id, new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)); // this week
  await f.meal(from);
  await f.meal(to, 'prepared', 'dining_out'); // eaten out: not cooked at home
  await f.meal(to, 'planned'); // on the plan, not marked cooked: still made (as in Wrapped)
  await f.sql("INSERT INTO tracker_entries (id, kind, member_id, date, title, data, created_at, updated_at) VALUES (?, 'reading', ?, ?, 'Wonder', ?, ?, ?)", crypto.randomUUID(), f.leo.id, from, JSON.stringify({ status: 'finished', finishedOn: to }), `${from}T12:00:00Z`, `${from}T12:00:00Z`);

  const wall = await f.device('Kitchen wall', 'wall');
  const res = await f.send('GET', '/api/our-week', undefined, wall);
  assert.equal(res.status, 200);
  const w = res.body;
  assert.equal(w.from, from);
  assert.equal(w.to, to);
  assert.equal(w.chores.done, 3);
  assert.deepEqual(w.chores.members, [{ memberId: f.maya.id, count: 2 }, { memberId: f.leo.id, count: 1 }], 'member order, not most first');
  assert.equal(w.dinners, 2);
  assert.deepEqual(w.books, { finished: 1, members: [{ memberId: f.leo.id, count: 1 }] });
  assert.deepEqual(w.pets, [{ memberId: f.dog.id, care: 1 }]);
  assert.equal(w.outings, null);
  assert.ok(!JSON.stringify(w).includes('Wonder'), 'counts only, no titles');

  // Left out of Newscast: still counted, never named. Chores turned off: no chores part.
  const settings = (await f.send('GET', '/api/settings')).body;
  await f.send('PATCH', '/api/settings', { newscastNotFeatured: [f.maya.id] });
  assert.deepEqual((await f.send('GET', '/api/our-week')).body.chores, { done: 3, members: [{ memberId: f.leo.id, count: 1 }] });
  await f.send('PATCH', '/api/settings', { features: { ...settings.features, chores: false } });
  assert.equal((await f.send('GET', '/api/our-week')).body.chores, null);
  await f.send('PATCH', '/api/settings', { features: { ...settings.features, newscast: false } });
  assert.equal((await f.send('GET', '/api/our-week')).status, 404, 'Newscast off: no recap');
});

test('our week push: once, on the first day of the week, only to grown-ups who turned it on', async () => {
  const f = await setup();
  await f.done('Dishes', f.maya.id, '2030-02-28'); // last week (Sun 2030-02-24 .. Sat 2030-03-02)
  const leoKey = await f.device("Leo's tablet", 'kid', f.leo.id);
  const subscribe = async (key: string, name: string) => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const res = await f.send('POST', '/api/push/subscriptions', { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: b64u(raw), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } }, deviceName: name, prefs: { weeklyRecap: true, eventReminders: false, outingReminders: false, upkeepReminders: false, schoolReminders: false } }, key);
    assert.equal(res.status, 201, JSON.stringify(res.body));
  };
  const samPhone = (await f.send('POST', '/api/keys', { name: "Sam's phone", scope: 'admin' })).body;
  await f.send('PATCH', `/api/keys/${samPhone.id}`, { owner: f.sam.id });
  await subscribe(samPhone.key, 'grownup');
  await subscribe(await f.device('Kitchen wall', 'wall'), 'wall');
  await subscribe(leoKey, 'leo');

  const realFetch = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = (async (url: unknown) => { sent.push(String(url)); return new Response('', { status: 201 }); }) as typeof fetch;
  try {
    await runNotifications(f.env, new Date('2030-03-02T09:00:00Z')); // Saturday: not a new week
    assert.deepEqual(sent, []);
    await runNotifications(f.env, new Date('2030-03-03T09:00:00Z')); // Sunday 9:00
    assert.deepEqual(sent, ['https://fcm.googleapis.com/fcm/send/grownup'], "never a kid's device or a wall");
    await runNotifications(f.env, new Date('2030-03-03T09:00:30Z'));
    assert.equal(sent.length, 1, 'once a week');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("our week: days are the household's, not UTC's; planned dinners count like Wrapped", async (t) => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-23T15:00:00Z') }); // Wed Dec 23, New York
  t.after(() => mock.timers.reset());
  const f = await setup();
  await f.send('PATCH', '/api/settings', { timezone: 'America/New_York' });
  const cal = (await f.send('GET', '/api/calendars')).body.find((c: { kind: string }) => c.kind === 'local') ?? (await f.send('POST', '/api/calendars', { name: 'Family', kind: 'local' })).body;
  const ev = (start: string, end: string, allDay = 0) => f.sql("INSERT INTO events (id, calendar_id, title, start, end, all_day, updated_at) VALUES (?, ?, 'Busy', ?, ?, ?, '')", crypto.randomUUID(), cal.id, start, end, allDay);
  await ev('2026-12-27T01:30:00Z', '2026-12-27T02:30:00Z'); // Sat Dec 26, 8:30 PM: next week
  await ev('2026-12-20T02:00:00Z', '2026-12-20T03:00:00Z'); // Sat Dec 19, 9 PM: this week, not next
  await ev('2026-12-18', '2026-12-22', 1); // a long weekend running into next week
  await ev('2026-12-18T23:00:00Z', '2026-12-21T15:00:00Z'); // Fri 6 PM to Mon 10 AM: already running when next week starts
  await ev('2026-12-18T23:00:00Z', '2026-12-20T05:00:00Z'); // Fri 6 PM to Sat midnight: over before next week
  await ev('2026-12-27', '2026-12-28', 1); // the week after
  const photo = (at: string) => f.sql("INSERT INTO photos (id, mime, width, height, bytes, data, created_at, family) VALUES (?, 'image/webp', 1, 1, 1, x'00', ?, 1)", crypto.randomUUID(), at);
  await photo('2026-12-16T17:00:00Z');
  await photo('2026-12-20T02:00:00Z'); // Sat Dec 19, 9 PM: last week
  await photo('2026-12-13T03:00:00Z'); // Sat Dec 12, 10 PM: the week before
  for (const d of ['2026-12-14', '2026-12-16', '2026-12-18']) await f.meal(d, 'planned'); // never marked cooked
  await f.meal('2026-12-17', 'planned', 'dining_out'); // takeout isn't cooking
  const w = (await f.send('GET', '/api/our-week')).body;
  assert.deepEqual([w.from, w.to], ['2026-12-13', '2026-12-19']);
  assert.equal(w.nextWeek.events, 3, 'Sat 8:30 PM, and the long weekend and the trip already running');
  assert.equal(w.pictures, 2);
  assert.equal(w.dinners, 3);
});
