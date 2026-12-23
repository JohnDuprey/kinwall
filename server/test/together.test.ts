// Together goal and personal best (routes/together.ts, together.ts, migration 0184): the family's
// weekly total and streak, each person against their own best week, cooperative defaults for new
// families only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { togetherProgress, weekOf } from '../src/together.ts';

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
  return { env, send, sql };
}

test('weekOf: Sunday or Monday first', () => {
  assert.equal(weekOf('2026-12-23', 0), '2026-12-20');
  assert.equal(weekOf('2026-12-23', 1), '2026-12-21');
  assert.equal(weekOf('2026-12-20', 1), '2026-12-14');
});

test('togetherProgress: family total, weeks in a row, and each person against their own best', () => {
  const rows = [
    { date: '2026-12-21', memberId: 'maya', n: 3 }, { date: '2026-12-22', memberId: 'leo', n: 2 }, // this week: 5
    { date: '2026-12-14', memberId: 'maya', n: 6 }, // last week: 6
    { date: '2026-12-08', memberId: 'leo', n: 4 }, { date: '2026-12-09', memberId: 'maya', n: 2 }, // two weeks back: 6
    { date: '2026-12-01', memberId: 'leo', n: 1 }, // three back: 1, breaks the run
    { date: '2026-12-21', memberId: 'gone', n: 9 }, // not a person in the family (a pet, or removed)
  ];
  const p = togetherProgress(rows, ['maya', 'leo'], '2026-12-23', 0, 5);
  assert.equal(p.from, '2026-12-20');
  assert.equal(p.done, 5);
  assert.equal(p.met, true);
  assert.equal(p.streak, 3, 'this week and the two before');
  assert.deepEqual(p.members, [{ memberId: 'maya', thisWeek: 3, best: 6 }, { memberId: 'leo', thisWeek: 2, best: 4 }]);
  assert.equal(togetherProgress(rows, ['maya', 'leo'], '2026-12-23', 0, 6).streak, 2, 'not met yet this week: only past weeks count');
});

test('new family: together goal and personal best on, leaderboard off', async () => {
  const f = await setup();
  const s = (await f.send('GET', '/api/settings')).body;
  assert.equal(s.leaderboardEnabled, false);
  assert.equal(s.personalBest, true);
  assert.deepEqual(s.togetherGoal, { on: true, chores: 30, reward: null });
});

test('a family from before keeps its settings: leaderboard as it was, the new switches off', async () => {
  const f = await setup();
  await f.sql("DELETE FROM settings WHERE key IN ('leaderboardEnabled', 'personalBest', 'togetherGoal')");
  await f.send('POST', '/api/members', { name: 'Sam', color: '#993366', grownUp: true });
  const migration = fs.readFileSync(path.join(MIGRATIONS_DIR, '0186_together_goal.sql'), 'utf8');
  for (const stmt of migration.replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await f.env.DB.prepare(stmt).run();
  let s = (await f.send('GET', '/api/settings')).body;
  assert.equal(s.leaderboardEnabled, true);
  assert.equal(s.personalBest, false);
  assert.equal(s.togetherGoal.on, false);
  assert.equal((await f.send('GET', '/api/together')).status, 404, 'both off: nothing to show');

  // A family that had turned the leaderboard off keeps it off.
  await f.sql("UPDATE settings SET value = 'false' WHERE key = 'leaderboardEnabled'");
  for (const stmt of migration.replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await f.env.DB.prepare(stmt).run();
  s = (await f.send('GET', '/api/settings')).body;
  assert.equal(s.leaderboardEnabled, false);
});

test('GET /api/together: this week together, and a kid’s own device sees only its own best', async () => {
  const f = await setup();
  await f.send('PATCH', '/api/settings', { timezone: 'UTC', togetherGoal: { on: true, chores: 3, reward: 'Pizza and a movie' } });
  const maya = (await f.send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const leo = (await f.send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const today = new Date().toISOString().slice(0, 10);
  const done = async (memberId: string, status = 'approved') => {
    const id = crypto.randomUUID();
    await f.sql('INSERT INTO chores (id, title, member_id, points, created_at) VALUES (?, ?, ?, 0, ?)', id, 'Chore', memberId, `${today}T08:00:00Z`);
    await f.sql('INSERT INTO chore_completions (id, chore_id, date, member_id, completed_at, points_awarded, status) VALUES (?, ?, ?, ?, ?, 0, ?)', crypto.randomUUID(), id, today, memberId, `${today}T10:00:00Z`, status);
  };
  await done(maya.id);
  await done(leo.id);
  await done(leo.id, 'pending'); // waiting for a grown-up: doesn't count yet

  const r = (await f.send('GET', '/api/together')).body;
  assert.deepEqual(r.goal, { chores: 3, reward: 'Pizza and a movie', done: 2, met: false, streak: 0 });
  assert.deepEqual(r.best.map((b: any) => [b.memberId, b.thisWeek]), [[maya.id, 1], [leo.id, 1]], 'member order');

  const k = (await f.send('POST', '/api/keys', { name: "Leo's tablet", scope: 'display' })).body;
  await f.send('PATCH', `/api/keys/${k.id}`, { kind: 'kid', owner: leo.id });
  const own = await f.send('GET', '/api/together', undefined, k.key);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.best.map((b: any) => b.memberId), [leo.id]);
  assert.equal(own.body.goal.done, 2, 'the family total, never who did what');

  const s = (await f.send('GET', '/api/settings')).body;
  await f.send('PATCH', '/api/settings', { features: { ...s.features, chores: false } });
  assert.equal((await f.send('GET', '/api/together')).status, 404);
});
