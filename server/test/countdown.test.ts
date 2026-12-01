// Holiday countdown: one calendar for every kid; days open from their date, missed ones wait, days
// ahead stay hidden, and points go in once.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { dayStyles, openableDays } from '../src/routes/countdown.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';

// Thursday 2026-12-03, 10 pm in Los Angeles (already Friday in UTC).
const NOW = new Date('2026-12-04T06:00:00Z');

async function setup() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS);
  const env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as Env;
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  await req('/api/settings', 'PATCH', { timezone: 'America/Los_Angeles' });
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#5B8DEF' })).json;
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#FF8FA3', grownUp: true })).json;
  const key = async (owner?: string) => {
    const k = (await req('/api/keys', 'POST', { name: `k-${owner ?? 'wall'}`, scope: 'display' })).json;
    if (owner) assert.equal((await req(`/api/keys/${k.id}`, 'PATCH', { owner })).status, 200);
    return k.key as string;
  };
  return { req, maya, leo, alex, key };
}

const DAYS = [
  { kind: 'points', points: 20 },
  { kind: 'gift', title: 'Book box', imageUrl: 'https://img.example.com/box.jpg' },
  { kind: 'points', points: 50 },
  { kind: 'points', points: 100 },
];

test('countdown: openableDays runs from the first day through today, until a week after the last', () => {
  assert.deepEqual(openableDays(null, 24, '2026-12-03'), []);
  assert.deepEqual(openableDays('2026-12-01', 24, '2026-11-30'), []);
  assert.deepEqual(openableDays('2026-12-01', 24, '2026-12-03'), [1, 2, 3]);
  assert.equal(openableDays('2026-12-01', 24, '2026-12-31').length, 24);
  assert.deepEqual(openableDays('2026-12-01', 24, '2027-01-01'), []);
});

test('countdown: off until a parent sets it up; only parents read or change the setup', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  assert.deepEqual((await req('/api/countdown')).json, { title: 'Holiday Countdown', start: null, styles: ['stripes'], styleOrder: 'rotate', days: [], today: '2026-12-03', opens: [] });
  assert.deepEqual((await req(`/api/members/${maya.id}/countdown`)).json, { title: 'Holiday Countdown', waiting: [] });
  const wall = await key();
  assert.equal((await req('/api/countdown', 'GET', undefined, wall)).status, 403);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS }, wall)).status, 403);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-13-01', days: DAYS })).status, 400);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: [{ kind: 'gift' }] })).status, 400);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: [{ kind: 'gift', title: 'x', imageUrl: 'http://192.168.1.2/a.jpg' }] })).status, 400);
  const saved = await req('/api/countdown', 'PUT', { title: 'Winter Countdown', start: '2026-12-01', days: DAYS });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.title, 'Winter Countdown');
  assert.deepEqual(saved.json.days.map((d: any) => [d.day, d.date, d.kind, d.points, d.title]), [
    [1, '2026-12-01', 'points', 20, null],
    [2, '2026-12-02', 'gift', 0, 'Book box'],
    [3, '2026-12-03', 'points', 50, null],
    [4, '2026-12-04', 'points', 100, null],
  ]);
});

test('countdown: missed days wait, days ahead stay hidden, points go in once, every kid gets the same', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, leo, alex, key } = await setup();
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  const wall = await key();

  const waiting = await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, wall);
  assert.equal(waiting.status, 200);
  assert.deepEqual(waiting.json.waiting.map((w: any) => [w.day, w.date, w.style]), [[1, '2026-12-01', 'stripes'], [2, '2026-12-02', 'stripes'], [3, '2026-12-03', 'stripes']]);
  assert.ok(!JSON.stringify(waiting.json).includes('Book box')); // never says what's inside

  const one = await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, wall);
  assert.deepEqual([one.status, one.json.kind, one.json.points, one.json.awarded, one.json.balance], [200, 'points', 20, 20, 20]);
  const again = await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, wall);
  assert.deepEqual([again.json.awarded, again.json.balance], [0, 20]);

  const gift = await req(`/api/members/${maya.id}/countdown/2/open`, 'POST', undefined, wall);
  assert.deepEqual([gift.json.kind, gift.json.title, gift.json.image, gift.json.awarded], ['gift', 'Book box', '/api/countdown/2/image', 0]);

  assert.equal((await req(`/api/members/${maya.id}/countdown/4/open`, 'POST', undefined, wall)).status, 400); // tomorrow, in Los Angeles
  assert.equal((await req('/api/countdown/4/image', 'GET', undefined, wall)).status, 404);
  assert.deepEqual((await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, wall)).json.waiting.map((w: any) => w.day), [3]);

  const leoOne = await req(`/api/members/${leo.id}/countdown/1/open`, 'POST', undefined, wall);
  assert.deepEqual([leoOne.json.points, leoOne.json.awarded], [20, 20]);

  assert.deepEqual((await req(`/api/members/${alex.id}/countdown`)).json.waiting, []);
  assert.equal((await req(`/api/members/${alex.id}/countdown/1/open`, 'POST')).status, 400);

  const leoDevice = await key(leo.id);
  assert.equal((await req(`/api/members/${maya.id}/countdown/3/open`, 'POST', undefined, leoDevice)).status, 403);
  assert.equal((await req(`/api/members/${leo.id}/countdown/3/open`, 'POST', undefined, leoDevice)).json.awarded, 50);

  // Changing the setup later doesn't hand out a day twice.
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS.map((d) => (d.kind === 'points' ? { ...d, points: 30 } : d)) });
  const reopened = await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, wall);
  assert.deepEqual([reopened.json.points, reopened.json.awarded, reopened.json.balance], [30, 0, 20]);
});

test('countdown: wrapping papers rotate or mix (never the same two days running), the same for every kid', async (t) => {
  t.after(() => mock.timers.reset());
  assert.deepEqual(dayStyles(['stripes', 'snow', 'stars'], 'rotate', '2026-12-01', 5), ['stripes', 'snow', 'stars', 'stripes', 'snow']);
  const mixed = dayStyles(['stripes', 'snow', 'stars', 'plaid'], 'random', '2026-12-01', 24);
  assert.deepEqual(mixed, dayStyles(['stripes', 'snow', 'stars', 'plaid'], 'random', '2026-12-01', 24)); // stable
  assert.ok(mixed.every((s, i) => i === 0 || s !== mixed[i - 1]));
  assert.ok(new Set(mixed).size > 2);

  const { req, maya, leo } = await setup();
  const saved = await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS, styles: ['snow', 'plaid'], styleOrder: 'rotate' });
  assert.deepEqual([saved.json.styles, saved.json.styleOrder, saved.json.days.map((d: any) => d.style)], [['snow', 'plaid'], 'rotate', ['snow', 'plaid', 'snow', 'plaid']]);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS, styles: ['glitter'] })).status, 400);
  const a = (await req(`/api/members/${maya.id}/countdown`)).json.waiting.map((w: any) => w.style);
  const b = (await req(`/api/members/${leo.id}/countdown`)).json.waiting.map((w: any) => w.style);
  assert.deepEqual(a, ['snow', 'plaid', 'snow']);
  assert.deepEqual(a, b);
  // Saving without styles keeps the ones chosen before.
  assert.deepEqual((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS })).json.styles, ['snow', 'plaid']);
});

test('countdown: a day can carry a message, shown when it opens; parents see who opened what', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, leo, key } = await setup();
  const days = [{ kind: 'points', points: 20, message: 'Thanks for helping with dinner!' }, { kind: 'gift', title: 'Book box', message: '  ' }, ...DAYS.slice(2)];
  const saved = await req('/api/countdown', 'PUT', { start: '2026-12-01', days });
  assert.deepEqual(saved.json.days.map((d: any) => d.message), ['Thanks for helping with dinner!', null, null, null]);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: [{ kind: 'points', points: 5, message: 'x'.repeat(201) }] })).status, 400);
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days });
  const wall = await key();
  const one = await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, wall);
  assert.equal(one.json.message, 'Thanks for helping with dinner!');
  assert.equal((await req(`/api/members/${maya.id}/countdown/2/open`, 'POST', undefined, wall)).json.message, null);
  await req(`/api/members/${leo.id}/countdown/1/open`, 'POST', undefined, wall);
  const setup2 = (await req('/api/countdown')).json;
  assert.equal(setup2.today, '2026-12-03');
  assert.deepEqual(setup2.opens.map((o: any) => [o.memberId === maya.id ? 'maya' : 'leo', o.day]).sort(), [['leo', 1], ['maya', 1], ['maya', 2]]);
  assert.ok(!JSON.stringify((await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, wall)).json).includes('dinner')); // never ahead of opening
});
