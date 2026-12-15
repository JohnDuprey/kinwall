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
  return { req, maya, leo, alex, key, db };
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
  assert.deepEqual((await req('/api/countdown')).json, { title: 'Holiday Countdown', start: null, styles: ['stripes'], styleOrder: 'rotate', days: [], today: '2026-12-03', opens: [], gate: { needsOk: false, afterChores: false, opensAt: null }, asks: [] });
  assert.deepEqual((await req(`/api/members/${maya.id}/countdown`)).json, { title: 'Holiday Countdown', waiting: [], days: [], lock: null });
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

test('holiday shop: holiday rewards show and can be bought only while the countdown is on', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  const wall = await key();
  const art = (await req('/api/rewards', 'POST', { title: 'Art kit', emoji: '🎨', cost: 40, holiday: true, needsApproval: false })).json;
  const movie = (await req('/api/rewards', 'POST', { title: 'Movie night', cost: 10 })).json;
  assert.deepEqual([art.holiday, movie.holiday], [true, false]);
  await req('/api/points/awards', 'POST', { memberId: maya.id, points: 100 });

  // Off: kids don't see it or get it; parents still see it to set it up.
  assert.deepEqual((await req('/api/countdown/shop', 'GET', undefined, wall)).json, { open: false, title: 'Holiday Countdown', until: null, style: 'stripes' });
  assert.deepEqual((await req(`/api/rewards?memberId=${maya.id}`, 'GET', undefined, wall)).json.map((r: any) => r.title), ['Movie night']);
  assert.deepEqual((await req('/api/rewards')).json.map((r: any) => r.title).sort(), ['Art kit', 'Movie night']);
  assert.equal((await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).status, 409);

  // On: open until a week after the last day, named after the countdown.
  await req('/api/countdown', 'PUT', { title: 'Winter Countdown', start: '2026-12-01', days: DAYS, styles: ['snow'] });
  assert.deepEqual((await req('/api/countdown/shop', 'GET', undefined, wall)).json, { open: true, title: 'Winter Countdown', until: '2026-12-11', style: 'snow' });
  assert.deepEqual((await req(`/api/rewards?memberId=${maya.id}`, 'GET', undefined, wall)).json.map((r: any) => [r.title, r.holiday]), [['Art kit', true], ['Movie night', false]]);
  assert.equal((await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).status, 201);

  // Turning the reward back into an all-year one.
  assert.equal((await req(`/api/rewards/${art.id}`, 'PATCH', { holiday: false })).json.holiday, false);
});

test('holiday shop: closed, kids and walls never list holiday rewards, any way they ask; parents always do', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, holiday: true });
  await req('/api/rewards', 'POST', { title: 'Movie night', cost: 10 });
  const mine = await key(maya.id), wall = await key();
  for (const k of [mine, wall]) {
    for (const q of ['', '?archived=true', `?memberId=${maya.id}`]) assert.deepEqual((await req(`/api/rewards${q}`, 'GET', undefined, k)).json.map((r: any) => r.title), ['Movie night'], q);
  }
  assert.deepEqual((await req('/api/rewards')).json.map((r: any) => r.title).sort(), ['Art kit', 'Movie night']);
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  assert.deepEqual((await req('/api/rewards', 'GET', undefined, mine)).json.map((r: any) => r.title).sort(), ['Art kit', 'Movie night']);
});

test('holiday shop: a goal on a holiday reward rests while the shop is closed and comes back with it', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  const art = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, holiday: true })).json;
  const mine = await key(maya.id);
  const goalOf = async () => (await req('/api/members')).json.find((m: any) => m.id === maya.id).rewardGoal;
  assert.equal((await req(`/api/members/${maya.id}/reward-goal`, 'PUT', { rewardId: art.id }, mine)).status, 409); // closed
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  assert.equal((await req(`/api/members/${maya.id}/reward-goal`, 'PUT', { rewardId: art.id }, mine)).status, 200);
  assert.equal((await goalOf()).title, 'Art kit');
  await req('/api/countdown', 'PUT', { start: null, days: DAYS }); // off
  assert.equal(await goalOf(), null);
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  assert.equal((await goalOf()).title, 'Art kit');
});

test('holiday shop: an export from before the holiday shop leaves a reward that is here alone', async (t) => {
  t.after(() => mock.timers.reset());
  const { req } = await setup();
  const art = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, holiday: true })).json;
  const file = (await req('/api/export')).json;
  const old = { ...file, rewards: file.rewards.map(({ holiday, ...r }: any) => r) };
  const fresh = { ...old.rewards[0], id: '00000000-0000-4000-8000-000000000abc', title: 'Kite' };
  old.rewards.push(fresh);
  assert.equal((await req('/api/import', 'POST', old)).status, 200);
  const after = (await req('/api/rewards')).json;
  assert.deepEqual([after.find((r: any) => r.id === art.id).holiday, after.find((r: any) => r.title === 'Kite').holiday], [true, false]);
});

test('countdown gates: off by default; a time of day, then chores, then a grown-up OK; all must pass', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, leo, key } = await setup();
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  assert.deepEqual((await req('/api/countdown')).json.gate, { needsOk: false, afterChores: false, opensAt: null });
  const mine = await key(maya.id);
  const waiting = async () => (await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, mine)).json;
  assert.equal((await waiting()).lock, null);
  assert.equal((await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS, gate: { needsOk: false, afterChores: false, opensAt: '25:00' } })).status, 400);

  // It's 10 pm in Los Angeles: an 11 pm opening holds it.
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS, gate: { needsOk: true, afterChores: true, opensAt: '23:00' } });
  assert.deepEqual((await waiting()).lock, { kind: 'time', opensAt: '23:00', choresLeft: 0, asked: false });
  assert.equal((await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, mine)).status, 409);

  // From 9 pm, the chores come next.
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS, gate: { needsOk: true, afterChores: true, opensAt: '21:00' } });
  const chore = (await req('/api/chores', 'POST', { title: 'Feed the fish', memberId: maya.id, dueDate: '2026-12-03', points: 5 })).json;
  assert.deepEqual((await waiting()).lock, { kind: 'chores', opensAt: null, choresLeft: 1, asked: false });
  assert.equal((await req(`/api/chores/${chore.id}/complete`, 'POST', { date: '2026-12-03', memberId: maya.id })).status, 200);

  // Then a grown-up's OK: asking tells parents, the OK unlocks every waiting day for today.
  assert.deepEqual((await waiting()).lock, { kind: 'ok', opensAt: null, choresLeft: 0, asked: false });
  assert.equal((await req(`/api/members/${maya.id}/countdown/ask`, 'POST', undefined, await key(leo.id))).status, 403);
  assert.equal((await req(`/api/members/${maya.id}/countdown/ask`, 'POST', undefined, mine)).json.lock.asked, true);
  assert.deepEqual((await req('/api/countdown')).json.asks, [{ memberId: maya.id, asked: true, approved: false }]);
  assert.equal((await req(`/api/members/${maya.id}/countdown/approve`, 'POST', undefined, mine)).status, 403); // parents only
  assert.equal((await req(`/api/members/${maya.id}/countdown/approve`, 'POST')).status, 200);
  assert.equal((await waiting()).lock, null);
  for (const day of [1, 2, 3]) assert.equal((await req(`/api/members/${maya.id}/countdown/${day}/open`, 'POST', undefined, mine)).status, 200);

  // Leo hasn't been OK'd; a grown-up can say OK before he asks.
  assert.equal((await req(`/api/members/${leo.id}/countdown`)).json.lock.kind, 'ok');
  await req(`/api/members/${leo.id}/countdown/approve`, 'POST');
  assert.equal((await req(`/api/members/${leo.id}/countdown`)).json.lock, null);
});

test('countdown: a gift day can give points too, once', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  const saved = await req('/api/countdown', 'PUT', { start: '2026-12-01', days: [{ kind: 'points', points: 20 }, { kind: 'gift', title: 'Art kit', points: 25 }, { kind: 'gift', title: 'Kite' }] });
  assert.deepEqual(saved.json.days.map((d: any) => [d.kind, d.points]), [['points', 20], ['gift', 25], ['gift', 0]]);
  const wall = await key();
  const art = await req(`/api/members/${maya.id}/countdown/2/open`, 'POST', undefined, wall);
  assert.deepEqual([art.json.kind, art.json.title, art.json.points, art.json.awarded, art.json.balance], ['gift', 'Art kit', 25, 25, 25]);
  assert.equal((await req(`/api/members/${maya.id}/countdown/2/open`, 'POST', undefined, wall)).json.awarded, 0);
  assert.equal((await req(`/api/members/${maya.id}/countdown/3/open`, 'POST', undefined, wall)).json.awarded, 0);
});

test('countdown: a kid looks at a day they opened again, read-only; unopened and future days stay shut', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, leo, key } = await setup();
  const days = [{ kind: 'points', points: 0, message: 'A quiet start' }, { kind: 'gift', title: 'Book box', imageUrl: 'https://img.example.com/box.jpg', points: 5, message: 'Read it together' }, ...DAYS.slice(2)];
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days });
  const mine = await key(maya.id), wall = await key();
  assert.equal((await req(`/api/members/${maya.id}/countdown/1/open`, 'POST', undefined, mine)).json.awarded, 0);
  assert.equal((await req(`/api/members/${maya.id}/countdown/2/open`, 'POST', undefined, mine)).json.awarded, 5);

  // The list says which days are opened, waiting or still to come, never what's in them.
  const list = (await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, mine)).json;
  assert.deepEqual(list.days.map((d: any) => [d.day, d.date, d.state]), [[1, '2026-12-01', 'opened'], [2, '2026-12-02', 'opened'], [3, '2026-12-03', 'waiting'], [4, '2026-12-04', 'later']]);
  assert.deepEqual(list.waiting.map((w: any) => w.day), [3]);

  const again = await req(`/api/members/${maya.id}/countdown/2`, 'GET', undefined, mine);
  assert.deepEqual([again.status, again.json.kind, again.json.title, again.json.message, again.json.image, again.json.points, again.json.awarded, again.json.balance], [200, 'gift', 'Book box', 'Read it together', '/api/countdown/2/image', 5, 0, 5]);
  assert.equal((await req(`/api/members/${maya.id}/countdown/2`, 'GET', undefined, wall)).status, 200); // walls too
  assert.equal((await req(`/api/members/${maya.id}/countdown/2`)).status, 200); // a grown-up looking as Maya
  assert.equal((await req(`/api/members/${maya.id}/countdown/3`, 'GET', undefined, mine)).status, 404); // waiting, not opened yet
  assert.equal((await req(`/api/members/${maya.id}/countdown/4`, 'GET', undefined, mine)).status, 404); // tomorrow
  assert.equal((await req(`/api/members/${leo.id}/countdown/2`, 'GET', undefined, wall)).status, 404); // Leo hasn't opened it
  assert.equal((await req(`/api/members/${maya.id}/countdown/2`, 'GET', undefined, await key(leo.id))).status, 403);

  // Looking again, or opening again, never gives points, even when a grown-up changed the day since.
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: days.map((d) => ({ ...d, points: 40 })) });
  for (const day of [1, 2]) {
    assert.equal((await req(`/api/members/${maya.id}/countdown/${day}/open`, 'POST', undefined, mine)).json.awarded, 0);
    assert.equal((await req(`/api/members/${maya.id}/countdown/${day}`, 'GET', undefined, mine)).json.awarded, 0);
  }
  assert.equal((await req(`/api/members/${maya.id}/points`, 'GET', undefined, mine)).json.balance, 5);
});

test('countdown: kid devices and walls get nothing about a day still ahead, any way they ask', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key } = await setup();
  const days = [...DAYS.slice(0, 3), { kind: 'gift', title: 'Secret sled', imageUrl: 'https://img.example.com/sled.jpg', points: 77, message: 'Snow day surprise' }];
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days });
  const secrets = ['Secret sled', 'sled.jpg', '77', 'Snow day'];
  for (const k of [await key(maya.id), await key()]) {
    assert.equal((await req('/api/countdown', 'GET', undefined, k)).status, 403);
    const list = await req(`/api/members/${maya.id}/countdown`, 'GET', undefined, k);
    const later = list.json.days.find((d: any) => d.day === 4);
    assert.deepEqual(Object.keys(later).sort(), ['date', 'day', 'state', 'style']);
    const answers = [
      list,
      await req(`/api/members/${maya.id}/countdown/4/open`, 'POST', undefined, k),
      await req(`/api/members/${maya.id}/countdown/4`, 'GET', undefined, k),
      await req('/api/countdown/4/image', 'GET', undefined, k),
    ];
    assert.deepEqual(answers.slice(1).map((a) => a.status), [400, 404, 404]);
    for (const a of answers) for (const s of secrets) assert.ok(!JSON.stringify(a.json).includes(s), s);
  }
});

test('holiday shop: "in total" counts this season only, so last year\'s don\'t use it up', async (t) => {
  t.after(() => mock.timers.reset());
  const { req, maya, key, db } = await setup();
  const wall = await key();
  await req('/api/countdown', 'PUT', { start: '2026-12-01', days: DAYS });
  await req('/api/points/awards', 'POST', { memberId: maya.id, points: 100 });
  const art = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 10, holiday: true, needsApproval: false, limit: { count: 1, period: 'total' } })).json;
  const first = (await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).json.redemption;
  assert.equal((await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).json.error, "That's all for you");
  // Last year's season (before this countdown's first day) doesn't count toward this one.
  db.prepare("UPDATE reward_redemptions SET date = '2025-12-05' WHERE id = ?").bind(first.id).run();
  assert.equal((await req(`/api/rewards?memberId=${maya.id}`, 'GET', undefined, wall)).json.find((r: any) => r.id === art.id).used, 0);
  assert.equal((await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).status, 201);
  assert.equal((await req(`/api/rewards/${art.id}/redeem`, 'POST', { memberId: maya.id }, wall)).status, 409);
});
