// Bonus Free time: parent grants and Free time rewards add windows to a child's routine decision.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { evaluateRoutine, placeGrant, type BonusGrant } from '../src/routine-mode.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';

const tz = 'UTC';
const at = (hm: string) => new Date(`2026-10-22T${hm}:00Z`);
const iso = (hm: string) => at(hm).toISOString();
const policy = { enabled: true, start: '08:00', cutoff: '19:30' };
const todo = { id: 'c', title: 'Read', completed: false, pending: false };
const done = { ...todo, completed: true };
const grant = (id: string, source: 'parent' | 'reward', from: string, to: string, minutes = 30): BonusGrant => ({ id, source, startsAt: iso(from), endsAt: iso(to), minutes });

test('bonus: without grants the decision is unchanged', () => {
  const d = evaluateRoutine(policy, [done], tz, at('15:00'));
  assert.equal(d.reason, 'ready');
  assert.equal(d.validUntil, iso('19:30'));
  assert.deepEqual({ ...d.bonus, latest: undefined }, { active: false, until: iso('19:30'), grantedMinutesToday: 0, bankedMinutes: 0, usableNow: false, nextMinutes: null, capRemaining: 60, latest: undefined, midnight: '2026-10-23T00:00:00.000Z', usableIndex: -1, grants: [] });
  assert.equal(d.bonus.latest, iso('20:30'), 'rewards can go an hour past the cutoff by default');
});

test('bonus: a grant before chores are done unlocks with reason bonus until it ends', () => {
  const d = evaluateRoutine(policy, [todo], tz, at('15:10'), { grants: [grant('g', 'parent', '15:00', '15:30')], banked: [] });
  assert.equal(d.locked, false);
  assert.equal(d.reason, 'bonus');
  assert.equal(d.validUntil, iso('15:30'));
  assert.equal(d.bonus.active, true);
  const after = evaluateRoutine(policy, [todo], tz, at('15:30'), { grants: [grant('g', 'parent', '15:00', '15:30')], banked: [] });
  assert.equal(after.locked, true);
  assert.equal(after.reason, 'routine');
});

test('bonus: a chain that crosses the cutoff keeps Free time going and is ready until the cutoff', () => {
  const grants = [grant('a', 'reward', '19:30', '20:00'), grant('b', 'parent', '20:00', '20:15', 15)];
  const ready = evaluateRoutine(policy, [done], tz, at('19:00'), { grants, banked: [] });
  assert.equal(ready.reason, 'ready');
  assert.equal(ready.validUntil, iso('20:15'));
  const late = evaluateRoutine(policy, [done], tz, at('20:05'), { grants, banked: [] });
  assert.equal(late.locked, false);
  assert.equal(late.reason, 'bonus');
  assert.equal(late.validUntil, iso('20:15'));
  assert.equal(late.bonus.grantedMinutesToday, 45);
  assert.equal(late.bonus.capRemaining, 30, 'only reward minutes count toward the cap');
  assert.equal(evaluateRoutine(policy, [done], tz, at('20:15'), { grants, banked: [] }).reason, 'bedtime');
});

test('bonus: placing extends an unlocked chain, starts now when locked, and stops at the hard stop', () => {
  const ready = evaluateRoutine(policy, [done], tz, at('19:00'));
  assert.deepEqual(placeGrant(ready, 30, 'reward', at('19:00')), { startsAt: iso('19:30'), endsAt: iso('20:00'), minutes: 30 });
  assert.equal(placeGrant(ready, 90, 'reward', at('19:00')), null, 'a reward that does not fit whole before the latest is not started');
  const bedtime = evaluateRoutine(policy, [done], tz, at('21:00'));
  assert.equal(placeGrant(bedtime, 30, 'reward', at('21:00')), null, 'past the latest a reward has no time left');
  assert.deepEqual(placeGrant(bedtime, 30, 'parent', at('21:00')), { startsAt: iso('21:00'), endsAt: iso('21:30'), minutes: 30 });
  assert.deepEqual(placeGrant(bedtime, 240, 'parent', at('23:00')), { startsAt: iso('23:00'), endsAt: '2026-10-23T00:00:00.000Z', minutes: 60 }, 'parent time stops at midnight and counts what was placed');
  const routine = evaluateRoutine(policy, [todo], tz, at('15:00'));
  assert.deepEqual(placeGrant(routine, 15, 'parent', at('15:00')), { startsAt: iso('15:00'), endsAt: iso('15:15'), minutes: 15 });
});

test('bonus: banked reward minutes are usable only after chores (unless allowed), before the latest and within the cap', () => {
  const banked = { grants: [], banked: [30] };
  assert.equal(evaluateRoutine(policy, [done], tz, at('19:00'), banked).bonus.usableNow, true);
  assert.equal(evaluateRoutine(policy, [done], tz, at('20:00'), banked).bonus.usableNow, true, 'after the cutoff, until the latest');
  assert.equal(evaluateRoutine(policy, [done], tz, at('20:30'), banked).bonus.usableNow, false);
  assert.equal(evaluateRoutine(policy, [done], tz, at('20:25'), { grants: [], banked: [60] }).bonus.usableNow, false, '60 minutes do not fit before a 20:30 latest');
  assert.equal(evaluateRoutine(policy, [done], tz, at('20:00'), { grants: [], banked: [30] }).bonus.usableNow, true, '30 minutes fit exactly');
  assert.equal(evaluateRoutine(policy, [todo], tz, at('15:00'), banked).bonus.usableNow, false);
  assert.equal(evaluateRoutine({ ...policy, bonusBeforeChores: true }, [todo], tz, at('15:00'), banked).bonus.usableNow, true);
  assert.equal(evaluateRoutine({ ...policy, bonusLatest: '19:30' }, [done], tz, at('19:40'), banked).bonus.usableNow, false, 'a latest at the cutoff means no later');
  assert.equal(evaluateRoutine({ ...policy, bonusLatest: '22:00' }, [done], tz, at('21:00'), banked).bonus.latest, iso('22:00'));
  const used = { grants: [grant('a', 'reward', '19:30', '20:15', 45)], banked: [30] };
  assert.equal(evaluateRoutine(policy, [done], tz, at('19:00'), used).bonus.usableNow, false, 'only 15 minutes of the cap left');
  const skip = evaluateRoutine(policy, [done], tz, at('19:00'), { grants: [], banked: [90, 30] }).bonus;
  assert.deepEqual([skip.usableNow, skip.usableIndex, skip.nextMinutes], [true, 1, 30], 'a reward bigger than the cap does not block a smaller one saved after it');
  assert.equal(evaluateRoutine({ ...policy, bonusDailyCapMinutes: null }, [done], tz, at('19:00'), used).bonus.capRemaining, null);
  assert.equal(evaluateRoutine({ ...policy, enabled: false }, [done], tz, at('19:00'), banked).bonus.usableNow, false);
});

test('bonus API: parents grant and revoke, children use their own saved Free time rewards', async (t) => {
  mock.timers.enable({ apis: ['Date'], now: at('15:00') });
  t.after(() => mock.timers.reset());
  const db = openDb(':memory:');
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (path: string, key = 'k', method = 'GET', body?: unknown) => {
    const res = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env, ctx as never);
    return { status: res.status, json: await res.json() as any };
  };
  const maya = (await req('/api/members', 'k', 'POST', { name: 'Maya', color: '#557799' })).json;
  const leo = (await req('/api/members', 'k', 'POST', { name: 'Leo', color: '#779955' })).json;
  const mayaKey = (await createApiKey(db, 'Maya iPad', 'display', { owner: maya.id, deviceKind: 'kid' })).key;
  const wall = (await createApiKey(db, 'Wall', 'display', { owner: 'shared', deviceKind: 'wall' })).key;
  const path = `/api/routine-mode/${maya.id}`;
  assert.equal((await req(path, 'k', 'PUT', { ...policy, bonusBeforeChores: false })).status, 200);
  const chore = (await req('/api/chores', 'k', 'POST', { title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY', points: 50 })).json;

  // Parent grant: starts now while locked, only from a parent's device.
  assert.equal((await req(`${path}/bonus`, mayaKey, 'POST', { minutes: 30 })).status, 403);
  assert.equal((await req(`${path}/bonus`, wall, 'POST', { minutes: 30 })).status, 403);
  assert.equal((await req(`${path}/bonus`, 'k', 'POST', { minutes: 2 })).status, 400);
  const granted = await req(`${path}/bonus`, 'k', 'POST', { minutes: 30 });
  assert.equal(granted.status, 200);
  assert.equal(granted.json.reason, 'bonus');
  assert.equal(granted.json.validUntil, iso('15:30'));
  const seen = (await req(path, mayaKey)).json;
  assert.equal(seen.locked, false);
  assert.equal(seen.bonus.grants.length, 1);
  assert.equal(seen.bonus.grants[0].source, 'parent');
  // A second grant extends the chain.
  assert.equal((await req(`${path}/bonus`, 'k', 'POST', { minutes: 15 })).json.validUntil, iso('15:45'));
  // Revoke ends it now.
  const id = seen.bonus.grants[0].id;
  assert.equal((await req(`${path}/bonus/${id}`, mayaKey, 'DELETE')).status, 403);
  assert.equal((await req(`/api/routine-mode/${leo.id}/bonus/${id}`, 'k', 'DELETE')).status, 404);
  const revoked = await req(`${path}/bonus/${id}`, 'k', 'DELETE');
  assert.equal(revoked.status, 200);
  assert.deepEqual([revoked.json.locked, revoked.json.validUntil], [false, iso('15:15')], 'the later window moved up to now');
  assert.equal(revoked.json.bonus.grants.length, 1, 'the revoked grant is gone');

  // A Free time reward: no approval by default, banked until used.
  const reward = (await req('/api/rewards', 'k', 'POST', { title: 'Extra screen time', emoji: '📱', cost: 20, freeMinutes: 30 })).json;
  assert.equal(reward.kind, 'freeTime');
  assert.equal(reward.freeMinutes, 30);
  assert.equal(reward.needsApproval, false);
  assert.equal((await req('/api/rewards', 'k', 'POST', { title: 'Bad', cost: 20, freeMinutes: 3 })).status, 400);
  assert.equal((await req(`/api/chores/${chore.id}/complete`, 'k', 'POST', { date: seen.date })).status, 200);
  const redeemed = await req(`/api/rewards/${reward.id}/redeem`, mayaKey, 'POST', { memberId: maya.id });
  assert.equal(redeemed.status, 201);
  assert.equal(redeemed.json.redemption.status, 'approved');
  assert.equal(redeemed.json.redemption.freeMinutes, 30);
  assert.equal((await req(`/api/rewards/${reward.id}/redeem`, 'k', 'POST', { memberId: maya.id, shares: [{ memberId: maya.id, points: 10 }, { memberId: leo.id, points: 10 }] })).status, 400, 'Free time is not split');
  let state = (await req(path, mayaKey)).json;
  assert.equal(state.bonus.bankedMinutes, 30);
  assert.equal(state.bonus.usableNow, true);
  // Use: the child's own device, or a parent; not a sibling's or the wall.
  assert.equal((await req(`/api/routine-mode/${leo.id}/bonus/use`, mayaKey, 'POST', {})).status, 403);
  assert.equal((await req(`${path}/bonus/use`, wall, 'POST', {})).status, 403);
  const used = await req(`${path}/bonus/use`, mayaKey, 'POST', {});
  assert.equal(used.status, 200);
  assert.equal(used.json.validUntil, iso('20:00'), 'extends past the cutoff');
  assert.equal(used.json.bonus.bankedMinutes, 0);
  const given = (await req(`/api/rewards/redemptions?memberId=${maya.id}`, 'k')).json[0];
  assert.equal(given.status, 'given');
  assert.equal((await req(`${path}/bonus/use`, mayaKey, 'POST', {})).status, 409, 'nothing saved');

  // Policy fields round-trip, and a PUT without them keeps them.
  assert.equal((await req(path, 'k', 'PUT', { ...policy, bonusLatest: '21:00', bonusBeforeChores: true, bonusDailyCapMinutes: null })).status, 200);
  assert.equal((await req(path, 'k', 'PUT', { ...policy, cutoff: '19:00' })).status, 200);
  state = (await req(path, 'k')).json;
  assert.deepEqual([state.bonusLatest, state.bonusBeforeChores, state.bonusDailyCapMinutes], ['21:00', true, null]);
  assert.equal((await req(path, 'k', 'PUT', { ...policy, bonusLatest: '25:00' })).status, 400);
});

test('bonus: a Free time reward that needs approval is saved only once approved, and declining gives the points back', async (t) => {
  mock.timers.enable({ apis: ['Date'], now: at('15:00') });
  t.after(() => mock.timers.reset());
  const db = openDb(':memory:');
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (path: string, key = 'k', method = 'GET', body?: unknown) => {
    const res = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env, ctx as never);
    return { status: res.status, json: await res.json() as any };
  };
  const maya = (await req('/api/members', 'k', 'POST', { name: 'Maya', color: '#557799' })).json;
  const mayaKey = (await createApiKey(db, 'Maya iPad', 'display', { owner: maya.id, deviceKind: 'kid' })).key;
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...policy, bonusBeforeChores: true })).status, 200);
  const chore = (await req('/api/chores', 'k', 'POST', { title: 'Job', memberId: maya.id, points: 100, dueDate: '2026-10-22' })).json;
  await req(`/api/chores/${chore.id}/complete`, 'k', 'POST', { date: '2026-10-22' });
  const reward = (await req('/api/rewards', 'k', 'POST', { title: 'Late night', cost: 40, freeMinutes: 60, needsApproval: true })).json;
  assert.equal(reward.needsApproval, true);
  const asked = (await req(`/api/rewards/${reward.id}/redeem`, mayaKey, 'POST', { memberId: maya.id })).json.redemption;
  assert.equal(asked.status, 'pending');
  assert.equal((await req(`/api/routine-mode/${maya.id}`, mayaKey)).json.bonus.bankedMinutes, 0);
  assert.equal((await req(`/api/rewards/redemptions/${asked.id}/approve`, 'k', 'POST')).status, 200);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, mayaKey)).json.bonus.bankedMinutes, 60);
  assert.equal((await req(`/api/rewards/redemptions/${asked.id}/decline`, 'k', 'POST', {})).status, 200);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, mayaKey)).json.bonus.bankedMinutes, 0);
  assert.equal((await req(`/api/members/${maya.id}/points`)).json.balance, 100);
});

test('bonus: only Free time reward events wake that child\'s routine devices', async () => {
  const { routineRefreshQuery } = await import('../src/routine-refresh.ts');
  const db = openDb(':memory:');
  assert.equal(routineRefreshQuery(db, 'reward.approved', { memberId: 'm' }), null);
  assert.notEqual(routineRefreshQuery(db, 'reward.approved', { memberId: 'm', routineMemberId: 'm' }), null);
  assert.notEqual(routineRefreshQuery(db, 'reward.given', { routineMemberId: 'm' }), null);
});

async function apiSetup(t: { after(fn: () => void): void }, nowAt: string) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: at(nowAt) });
  t.after(() => mock.timers.reset());
  const db = openDb(':memory:');
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (path: string, key = 'k', method = 'GET', body?: unknown) => {
    const res = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env, ctx as never);
    return { status: res.status, json: await res.json() as any };
  };
  const maya = (await req('/api/members', 'k', 'POST', { name: 'Maya', color: '#557799' })).json;
  const mayaKey = (await createApiKey(db, 'Maya iPad', 'display', { owner: maya.id, deviceKind: 'kid' })).key;
  const path = `/api/routine-mode/${maya.id}`;
  assert.equal((await req(path, 'k', 'PUT', policy)).status, 200);
  return { req, maya, mayaKey, path, tick: (hm: string) => mock.timers.setTime(at(hm).getTime()) };
}

test('bonus API: a grown-up grant unlocks before chores are done and after the cutoff', async (t) => {
  const { req, maya, path } = await apiSetup(t, '15:00');
  await req('/api/chores', 'k', 'POST', { title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY' });
  const before = (await req(`${path}/bonus`, 'k', 'POST', { minutes: 30 })).json;
  assert.deepEqual([before.locked, before.reason, before.validUntil], [false, 'bonus', iso('15:30')]);
  const { req: req2, path: path2 } = await apiSetup(t, '21:00');
  const after = (await req2(`${path2}/bonus`, 'k', 'POST', { minutes: 45 })).json;
  assert.deepEqual([after.locked, after.reason, after.validUntil], [false, 'bonus', iso('21:45')]);
});

test('bonus API: ending a window moves chained later windows up, so there is no locked gap', async (t) => {
  const { req, maya, path, tick } = await apiSetup(t, '15:00');
  await req('/api/chores', 'k', 'POST', { title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY' });
  const first = (await req(`${path}/bonus`, 'k', 'POST', { minutes: 30 })).json.bonus.grants[0];
  assert.equal((await req(`${path}/bonus`, 'k', 'POST', { minutes: 15 })).json.validUntil, iso('15:45'));
  tick('15:10');
  const ended = (await req(`${path}/bonus/${first.id}`, 'k', 'DELETE')).json;
  assert.deepEqual([ended.locked, ended.reason, ended.validUntil], [false, 'bonus', iso('15:25')]);
  assert.deepEqual(ended.bonus.grants.map((g: any) => [g.startsAt, g.endsAt]), [[iso('15:10'), iso('15:25')]]);
});

test('bonus API: Free time rewards longer than the daily limit are refused, and saved ones are started, not marked given', async (t) => {
  const { req, maya, mayaKey, path } = await apiSetup(t, '15:00');
  const chore = (await req('/api/chores', 'k', 'POST', { title: 'Job', memberId: maya.id, points: 200, dueDate: '2026-10-22' })).json;
  await req(`/api/chores/${chore.id}/complete`, 'k', 'POST', { date: '2026-10-22' });
  const long = (await req('/api/rewards', 'k', 'POST', { title: 'Movie marathon', cost: 10, freeMinutes: 90 })).json;
  assert.equal((await req(`/api/rewards/${long.id}/redeem`, mayaKey, 'POST', { memberId: maya.id })).status, 409, 'over the default 60-minute limit');
  const short = (await req('/api/rewards', 'k', 'POST', { title: 'Screen time', cost: 10, freeMinutes: 30 })).json;
  const saved = (await req(`/api/rewards/${short.id}/redeem`, mayaKey, 'POST', { memberId: maya.id })).json.redemption;
  assert.equal((await req(`/api/rewards/redemptions/${saved.id}/given`, 'k', 'POST')).status, 409);
  const used = (await req(`${path}/bonus/use`, mayaKey, 'POST', {})).json;
  assert.equal(used.bonus.grants[0].minutes, 30);
  assert.equal((await req(`/api/rewards/redemptions?memberId=${maya.id}`, 'k')).json[0].status, 'given');
});

test('bonus API: Use is refused when the whole reward does not fit before the latest', async (t) => {
  const { req, maya, mayaKey, path } = await apiSetup(t, '20:25');
  const reward = (await req('/api/rewards', 'k', 'POST', { title: 'Hour', cost: 1, freeMinutes: 60 })).json;
  {
    const chore = (await req('/api/chores', 'k', 'POST', { title: 'Job', memberId: maya.id, points: 5, dueDate: '2026-10-21' })).json;
    await req(`/api/chores/${chore.id}/complete`, 'k', 'POST', { date: '2026-10-21' });
  }
  assert.equal((await req(`/api/rewards/${reward.id}/redeem`, mayaKey, 'POST', { memberId: maya.id })).status, 201);
  const state = (await req(path, mayaKey)).json;
  assert.deepEqual([state.bonus.usableNow, state.bonus.nextMinutes, state.bonus.bankedMinutes], [false, 60, 60]);
  assert.equal((await req(`${path}/bonus/use`, mayaKey, 'POST', {})).status, 409);
});


test("bonus API: Use skips an oversized saved reward after the daily cap is lowered", async (t) => {
  const { req, maya, mayaKey, path, tick } = await apiSetup(t, "19:30");
  await req(path, "k", "PUT", { ...policy, bonusDailyCapMinutes: 120 });
  const chore = (await req("/api/chores", "k", "POST", { title: "Job", memberId: maya.id, points: 200, dueDate: "2026-10-21" })).json;
  await req(`/api/chores/${chore.id}/complete`, "k", "POST", { date: "2026-10-21" });
  const saved: string[] = [];
  for (const minutes of [90, 30]) {
    const reward = (await req("/api/rewards", "k", "POST", { title: `${minutes} minutes`, cost: 10, freeMinutes: minutes })).json;
    saved.push((await req(`/api/rewards/${reward.id}/redeem`, mayaKey, "POST", { memberId: maya.id })).json.redemption.id);
    tick("19:31");
  }
  await req(path, "k", "PUT", { ...policy, bonusDailyCapMinutes: 60 });
  const state = (await req(`${path}/bonus/use`, mayaKey, "POST", {})).json;
  assert.deepEqual([state.bonus.grants[0].minutes, state.bonus.capRemaining, state.bonus.bankedMinutes], [30, 30, 90]);
  const history = (await req(`/api/rewards/redemptions?memberId=${maya.id}`)).json;
  assert.equal(history.find((r: any) => r.id === saved[0]).status, "approved");
  assert.equal(history.find((r: any) => r.id === saved[1]).status, "given");
});
