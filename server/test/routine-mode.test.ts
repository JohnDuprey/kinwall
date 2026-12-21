import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRoutine } from '../src/routine-mode.ts';
import { createApp } from '../src/app.ts';
import { D1Sqlite, openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const now = new Date('2026-10-22T20:00:00Z');
const policy = { enabled: true, cutoff: '19:30' };
const chore = { id: 'c', title: 'Read', completed: false, pending: false };
test('saving and re-saving one child preserves the other policy, including after reopening storage', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'kinwall-routine-persistence-'));
  const file = join(dir, 'demo.sqlite'), raw = new DatabaseSync(file), db = new D1Sqlite(raw);
  let reopened: DatabaseSync | undefined;
  t.after(() => { reopened?.close(); try { raw.close(); } catch { /* already closed for reopening */ } rmSync(dir, { recursive: true, force: true }); });
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  const app = createApp(), env = { DB: db, ADMIN_API_KEY: 'parent' } as any;
  const req = (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers: { Authorization: 'Bearer parent', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
  const maya = await (await req('/api/members', 'POST', { name: 'Maya', color: '#557799' })).json() as any;
  const leo = await (await req('/api/members', 'POST', { name: 'Leo', color: '#779955' })).json() as any;
  const path = (id: string) => `/api/routine-mode/${id}`;
  const mayaPolicy = { enabled: true, appMode: 'all', start: '07:30', cutoff: '19:30', requiredChoreIds: [], requiredOneTimeChoreNames: ['Clean your room'], allowedWebsitesOnly: true, allowedWebDomains: ['clever.com'], schoolLinkDomains: [], daySchedules: [null, { start: '08:00', cutoff: '18:00' }, null, null, null, null, null] };
  const leoPolicy = { enabled: false, appMode: 'selected', start: '08:30', cutoff: '20:45', requiredChoreIds: null, allowedWebsitesOnly: false, allowedWebDomains: ['student.freckle.com'], schoolLinkDomains: ['student.freckle.com'], daySchedules: Array(7).fill(null) };
  for (const [id, value] of [[maya.id, mayaPolicy], [leo.id, leoPolicy]]) assert.equal((await req(path(id), 'PUT', value)).status, 200);
  const savedLeo = await (await req(path(leo.id))).json() as any;
  assert.equal((await req(path(maya.id), 'PUT', { ...mayaPolicy, cutoff: '18:30', enabled: false })).status, 200);
  const afterLeo = await (await req(path(leo.id))).json() as any;
  for (const field of Object.keys(leoPolicy)) assert.deepEqual(afterLeo[field], savedLeo[field], field);
  const savedMaya = await (await req(path(maya.id))).json() as any;
  assert.equal((await req(path(leo.id), 'PUT', { ...leoPolicy, enabled: true, start: '09:00' })).status, 200);
  const afterMaya = await (await req(path(maya.id))).json() as any;
  for (const field of Object.keys(mayaPolicy)) assert.deepEqual(afterMaya[field], savedMaya[field], field);
  const savedLeoAfter = await (await req(path(leo.id))).json() as any;
  raw.close();
  reopened = new DatabaseSync(file);
  const freshApp = createApp(), freshEnv = { ...env, DB: new D1Sqlite(reopened) };
  for (const [id, expected] of [[maya.id, afterMaya], [leo.id, savedLeoAfter]]) {
    const response = await freshApp.request(path(id), { headers: { Authorization: 'Bearer parent' } }, freshEnv);
    assert.equal(response.status, 200);
    const actual = await response.json() as any;
    for (const field of Object.keys(mayaPolicy)) assert.deepEqual(actual[field], expected[field], `${id}:${field} after reopen`);
  }
});
test('routine: requires approved completion, allows empty days, and respects household cutoff', () => {
  assert.equal(evaluateRoutine(policy, [chore], 'America/New_York', now).locked, true);
  assert.equal(evaluateRoutine(policy, [{ ...chore, pending: true }], 'America/New_York', now).locked, true);
  const unlocked = evaluateRoutine(policy, [{ ...chore, completed: true }], 'America/New_York', now);
  assert.equal(unlocked.locked, false);
  assert.equal(unlocked.validUntil, '2026-10-22T23:30:00.000Z');
  assert.equal(evaluateRoutine(policy, [], 'America/New_York', now).locked, false);
  assert.equal(evaluateRoutine(policy, [], 'America/New_York', new Date(unlocked.validUntil)).locked, true);
  assert.equal(evaluateRoutine({ ...policy, enabled: false }, [chore], 'America/New_York', now).locked, false);
});
test('routine: cutoff handles DST and next-day reset', () => {
  const unlocked = evaluateRoutine(policy, [], 'America/New_York', new Date('2026-11-01T17:00:00Z'));
  assert.equal(unlocked.validUntil, '2026-11-02T00:30:00.000Z');
});
test('routine API: parents configure, children read only their own status, pending approvals do not unlock', async () => {
  const db = openDb(':memory:');
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const app = createApp();
  const req = (path: string, key = 'k', method = 'GET', body?: unknown) => app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
  const maya = await (await req('/api/members', 'k', 'POST', { name: 'Maya', color: '#557799' })).json() as any;
  const leo = await (await req('/api/members', 'k', 'POST', { name: 'Leo', color: '#779955' })).json() as any;
  const child = await createApiKey(db, 'Maya device', 'display', { owner: maya.id, deviceKind: 'kid' });
  const wall = await createApiKey(db, 'Wall', 'display', { owner: 'shared', deviceKind: 'wall' });
  assert.equal((await req(`/api/routine-mode/${maya.id}`, child.key, 'PUT', policy)).status, 403);
  assert.equal((await req(`/api/routine-mode/${leo.id}`, child.key)).status, 403);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, wall.key)).status, 200, 'a wall screen reads Free time status');
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...policy, cutoff: '25:00' })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...policy, cutoff: '23:59' })).status, 200);
  const schoolPolicy = { ...policy, cutoff: '23:59', allowedWebsitesOnly: true, allowedWebDomains: ['https://Clever.com/login', 'student.freckle.com', 'clever.com'], schoolLinkDomains: ['clever.com'] };
  assert.equal((await req(`/api/routine-mode/${maya.id}`, child.key, 'PUT', schoolPolicy)).status, 403);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, allowedWebDomains: ['*'] })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, allowedWebDomains: [] })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', schoolPolicy)).status, 200);
  const leoSchedule = { ...policy, start: '08:00', cutoff: '21:00', daySchedules: [null, null, null, null, null, { start: '09:00', cutoff: '22:00' }, null] };
  assert.equal((await req(`/api/routine-mode/${leo.id}`, 'k', 'PUT', leoSchedule)).status, 200);
  const leoState = await (await req(`/api/routine-mode/${leo.id}`, 'k')).json() as any;
  assert.deepEqual(leoState.daySchedules, leoSchedule.daySchedules);
  assert.equal(leoState.start, '08:00');
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, appMode: 'all' })).status, 200);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, appMode: 'unknown' })).status, 400);
  const schoolState = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(schoolState.allowedWebsitesOnly, true);
  assert.equal(schoolState.appMode, 'all');
  assert.equal(leoState.appMode, 'selected');
  assert.equal(schoolState.start, '00:00');
  assert.equal(schoolState.cutoff, '23:59');
  assert.deepEqual(schoolState.allowedWebDomains, ['clever.com', 'student.freckle.com']);
  assert.deepEqual(schoolState.schoolLinkDomains, ['clever.com']);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, schoolLinkDomains: ['unlisted.example'] })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, schoolLinkDomains: [] })).status, 200);
  const hidden = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.deepEqual(hidden.schoolLinkDomains, []);
  assert.deepEqual(hidden.allowedWebDomains, ['clever.com', 'student.freckle.com']);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, start: '21:00' })).status, 200);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, start: '23:59' })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, daySchedules: [{ start: '08:00', cutoff: '20:00' }] })).status, 400);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', schoolPolicy)).status, 200);
  const task = await (await req('/api/chores', 'k', 'POST', { title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY', needsApproval: true })).json() as any;
  let state = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(state.remaining.length, 1);
  assert.equal(state.locked, true);
  await req(`/api/chores/${task.id}/complete`, child.key, 'POST', { date: state.date });
  state = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(state.remaining[0].pending, true);
  assert.equal(state.locked, true);
  assert.equal((await req(`/api/chores/${task.id}/approve`, 'k', 'POST', { date: state.date })).status, 200);
  state = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(state.remaining.length, 0);
  assert.equal(state.reason === 'ready' || state.reason === 'bedtime', true);
  const extra = await (await req('/api/chores', 'k', 'POST', { title: 'Feed the dog', memberId: maya.id, rrule: 'FREQ=DAILY' })).json() as any;
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, requiredChoreIds: [task.id] })).status, 200);
  const selected = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(selected.total, 1);
  assert.equal(selected.remaining.length, 0);
  assert.ok(selected.availableChores.some((entry: any) => entry.id === extra.id));
  assert.equal((await req(`/api/routine-mode/${leo.id}`, 'k', 'PUT', { ...policy, requiredChoreIds: [extra.id] })).status, 400);
  const futureDate = new Date(`${selected.date}T12:00:00Z`); futureDate.setUTCDate(futureDate.getUTCDate() + 2);
  const future = await (await req('/api/chores', 'k', 'POST', { title: 'Weekend practice', memberId: maya.id, dueDate: futureDate.toISOString().slice(0, 10) })).json() as any;
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, requiredChoreIds: [future.id] })).status, 200);
  const notDue = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(notDue.total, 0);
  assert.ok(notDue.availableChores.some((entry: any) => entry.id === future.id));
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, requiredChoreIds: [extra.id] })).status, 200);
  assert.equal((await req(`/api/chores/${extra.id}`, 'k', 'PATCH', { memberId: leo.id })).status, 200);
  const reassigned = await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any;
  assert.equal(reassigned.total, 0);
  assert.equal(reassigned.availableChores.some((entry: any) => entry.id === extra.id), false);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { ...schoolPolicy, requiredChoreIds: [] })).status, 200);
  assert.equal((await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any).total, 0);
  assert.equal((await req(`/api/routine-mode/${maya.id}`, 'k', 'PUT', { enabled: false, cutoff: '19:30' })).status, 200);
  assert.equal((await (await req(`/api/routine-mode/${maya.id}`, child.key)).json() as any).enabled, false);
});

test('routine websites: normalizes hosts and rejects wildcard rules, credentials and query strings', async () => {
  const { schoolDomain } = await import('../src/routine-mode.ts');
  assert.equal(schoolDomain('https://Student.Freckle.com/login'), 'student.freckle.com');
  assert.equal(schoolDomain('clever.com'), 'clever.com');
  for (const input of ['*', '*.com', 'https://clever.com@evil.example', 'https://clever.com:8443', 'javascript:alert(1)', 'localhost', 'https://clever.com/?token=secret']) assert.equal(schoolDomain(input), null, input);
});

test('routine schedule: daily window and weekday overrides use the family timezone', () => {
  const schedule = { ...policy, start: '16:30', daySchedules: [null, null, null, null, { start: '15:00', cutoff: '20:00' }, null, null] };
  const before = evaluateRoutine(schedule, [chore], 'America/New_York', now);
  assert.equal(before.locked, true); // Thursday override starts at 15:00, now is 16:00.
  assert.equal(before.effectiveCutoff, '20:00');
  const morning = evaluateRoutine(schedule, [chore], 'America/New_York', new Date('2026-10-22T17:00:00Z'));
  assert.equal(morning.locked, false);
  assert.equal(morning.reason, 'scheduled');
  assert.equal(morning.validUntil, '2026-10-22T19:00:00.000Z');
  const friday = evaluateRoutine(schedule, [chore], 'America/New_York', new Date('2026-10-23T20:00:00Z'));
  assert.equal(friday.locked, false); // Default window starts at 16:30.
  assert.equal(friday.effectiveStart, '16:30');
  assert.equal(evaluateRoutine(schedule, [], 'America/New_York', new Date('2026-10-23T23:30:00Z')).locked, true);
});

test('routine: only selected due chores are prerequisites; an empty selection is schedule-only', () => {
  const second = { ...chore, id: 'second', title: 'Practice' };
  const selected = evaluateRoutine({ ...policy, requiredChoreIds: ['second'] }, [chore, { ...second, completed: true }], 'America/New_York', now);
  assert.equal(selected.locked, false);
  assert.equal(selected.total, 1);
  assert.deepEqual(selected.remaining, []);
  assert.equal(evaluateRoutine({ ...policy, requiredChoreIds: [] }, [chore], 'America/New_York', now).total, 0);
  assert.equal(evaluateRoutine({ ...policy, requiredChoreIds: ['not-due'] }, [chore], 'America/New_York', now).locked, false);
});

test('routine API: a wall screen reads a kid\'s Free time status only, and can change nothing', async () => {
  const db = openDb(':memory:');
  applyMigrations(db, join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const app = createApp();
  const req = (path: string, key = 'k', method = 'GET', body?: unknown) => app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
  const maya = await (await req('/api/members', 'k', 'POST', { name: 'Maya', color: '#557799' })).json() as any;
  const mom = await (await req('/api/members', 'k', 'POST', { name: 'Alex', color: '#335577', grownUp: true })).json() as any;
  const wall = await createApiKey(db, 'Wall', 'display', { owner: 'shared', deviceKind: 'wall' });
  const path = `/api/routine-mode/${maya.id}`;
  const settings = { ...policy, cutoff: '23:59', appMode: 'all', allowedWebsitesOnly: true, allowedWebDomains: ['clever.com'], schoolLinkDomains: ['clever.com'], requiredOneTimeChoreNames: ['Clean your room'] };
  assert.equal((await req(path, 'k', 'PUT', settings)).status, 200);
  await req('/api/chores', 'k', 'POST', { title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY' });
  const grant = await (await req(`${path}/bonus`, 'k', 'POST', { minutes: 15 })).json() as any;

  const res = await req(path, wall.key);
  assert.equal(res.status, 200);
  const seen = await res.json() as any;
  assert.equal(seen.readOnly, true);
  assert.equal(seen.enabled, true);
  assert.equal(typeof seen.locked, 'boolean');
  assert.equal(typeof seen.reason, 'string');
  assert.deepEqual(seen.remaining.map((c: any) => c.title), ['Read']);
  assert.equal(seen.effectiveCutoff, '23:59');
  assert.ok(seen.bonus.until, 'when the bonus Free time ends');
  // Nothing a wall screen doesn't need: no app or website lists, enrollment, chores to pick or other settings.
  for (const field of ['appMode', 'allowedWebsitesOnly', 'allowedWebDomains', 'schoolLinkDomains', 'requiredChoreIds', 'requiredOneTimeChoreNames', 'availableChores', 'enrolled', 'enrollmentRevision', 'appChoicesAfterRevision', 'daySchedules', 'bonusLatest', 'bonusBeforeChores', 'bonusDailyCapMinutes']) assert.equal(field in seen, false, field);
  assert.deepEqual(Object.keys(seen.bonus).sort(), ['active', 'grantedMinutesToday', 'until']);

  // Only kids: a grown-up or a pet has no Free time, on any device.
  const pet = await (await req('/api/members', 'k', 'POST', { name: 'Mochi', color: '#c9a27e', kind: 'pet', petType: 'dog', caregiverIds: [mom.id] })).json() as any;
  for (const id of [mom.id, pet.id]) for (const key of [wall.key, 'k']) assert.equal((await req(`/api/routine-mode/${id}`, key)).status, 404);
  assert.equal((await req(`/api/routine-mode/${pet.id}/bonus`, 'k', 'POST', { minutes: 15 })).status, 400, 'not a person');
  // Every change and every other routine read stays a grown-up's (or the kid's own device's).
  const refused: [string, string, unknown?][] = [
    [path, 'PUT', { ...policy, enabled: false }],
    [`${path}/bonus`, 'POST', { minutes: 15 }],
    [`${path}/bonus/${grant.bonus.grants[0].id}`, 'DELETE'],
    [`${path}/bonus/use`, 'POST'],
    [`${path}/apps`, 'GET'],
    [`${path}/apps`, 'PUT', { expectedRevision: 0, data: 'AAAA', selectedApps: 1, selectedCategories: 0, allowedApps: 0 }],
    [`${path}/devices`, 'GET'],
    [`${path}/device`, 'GET'],
    [`${path}/device`, 'PUT', { authorized: true, appliedRevision: 0, locked: false }],
  ];
  for (const [url, method, body] of refused) assert.equal((await req(url, wall.key, method, body)).status, 403, `${method} ${url}`);
  const after = await (await req(path, 'k')).json() as any;
  assert.equal(after.enabled, true);
  assert.equal(after.bonus.grants.length, 1);
  assert.equal(after.appMode, 'all');
});
