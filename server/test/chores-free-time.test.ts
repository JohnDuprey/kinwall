// GET /api/chores/day `freeTime`: the chores Free time (routine mode) needs, marked on the Chores
// page. It must be exactly what GET /api/routine-mode counts in total and remaining.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';
import type { Env } from '../src/env.ts';
import { todayInTz } from '../src/routes/members.ts';

const ADMIN = 'test-admin-key';
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost' } as unknown as Env;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const as = (key: string) => async (p: string, method = 'GET', body?: unknown) => {
    const res = await app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env, ctx as never);
    return { status: res.status, json: (await res.json()) as any };
  };
  const req = as(ADMIN);
  const features = (await req('/api/settings')).json.features;
  await req('/api/settings', 'PATCH', { features: { ...features, school: true } });
  const member = async (name: string) => (await req('/api/members', 'POST', { name, color: '#339966' })).json;
  const maya = await member('Maya'), leo = await member('Leo');
  const today = todayInTz('UTC');
  const chore = async (body: object) => { const r = await req('/api/chores', 'POST', { rrule: 'FREQ=DAILY', dueDate: today, points: 5, needsApproval: false, ...body }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json; };
  const routine = (m: { id: string }, extra: object = {}) => req(`/api/routine-mode/${m.id}`, 'PUT', { enabled: true, appMode: 'all', start: '00:00', cutoff: '23:59', allowedWebsitesOnly: false, allowedWebDomains: [], ...extra });
  const day = async (d = today, read = req) => (await read(`/api/chores/day?date=${d}`)).json as any[];
  const flagged = async (m: { id: string }, d = today, read = req) => (await day(d, read)).filter(c => c.memberId === m.id && c.freeTime).map(c => c.title).sort();
  return { db, req, as, maya, leo, today, chore, routine, day, flagged };
}

test('free time flags: the same chores the Free time page counts, ticked, waiting or not', async () => {
  const t = await setup();
  const feed = await t.chore({ title: 'Feed Mochi', memberId: t.maya.id });
  const table = await t.chore({ title: 'Set the table', memberId: t.maya.id, needsApproval: true });
  await t.chore({ title: 'Practice piano', memberId: t.maya.id });
  const room = await t.chore({ title: 'Clean your room', memberId: t.maya.id, rrule: null });
  await t.chore({ title: 'Take out the trash', memberId: null });
  const spelling = await t.chore({ title: 'Spelling practice', memberId: t.maya.id, schoolDaysOnly: true });
  const dog = await t.chore({ title: 'Walk the dog', memberId: t.leo.id });
  // Leo is away today and hands the dog to Maya: handoffs count for Free time.
  t.db.prepare("INSERT INTO away_periods(id,data,created_at,updated_at) VALUES('p','{}','x','x')").run();
  t.db.prepare('INSERT INTO away_people VALUES(?,?,?,?)').bind('p', t.leo.id, t.today, t.today).run();
  t.db.prepare("INSERT INTO away_rules VALUES('r','p',?,?,?,'handoff',?,?)").bind(dog.id, t.leo.id, t.maya.id, t.today, t.today).run();
  // Maya has no school today: Spelling practice is optional and never counts, even when picked.
  await t.req(`/api/school/kids/${t.maya.id}`, 'PUT', { mode: 'enrolled', calendarIds: [] });
  await t.req(`/api/school/days/${t.maya.id}/${t.today}`, 'PUT', { kind: 'off' });
  assert.equal((await t.routine(t.maya, { requiredChoreIds: [feed.id, table.id, room.id, spelling.id] })).status, 200);

  const agree = async (label: string) => {
    const s = (await t.req(`/api/routine-mode/${t.maya.id}`)).json;
    const day = (await t.day()).filter(c => c.memberId === t.maya.id && c.freeTime);
    assert.equal(day.length, s.total, `${label}: total`);
    assert.deepEqual(day.filter(c => !c.completed).map(c => c.id).sort(), s.remaining.map((c: any) => c.id).sort(), `${label}: remaining`);
    return day.map(c => c.title).sort();
  };
  assert.deepEqual(await agree('fresh'), ['Clean your room', 'Feed Mochi', 'Set the table', 'Walk the dog']);
  const kid = await createApiKey(t.db, 'Maya iPad', 'display', { owner: t.maya.id, deviceKind: 'kid' });
  assert.equal((await t.as(kid.key)(`/api/chores/${table.id}/complete`, 'POST', { date: t.today })).status, 200);
  await t.req(`/api/chores/${feed.id}/complete`, 'POST', { date: t.today });
  await t.req(`/api/chores/${room.id}/complete`, 'POST', { date: t.today });
  assert.deepEqual(await agree('ticked and waiting'), ['Clean your room', 'Feed Mochi', 'Set the table', 'Walk the dog'], 'a done chore keeps its flag');

  // No saved selection: every chore of hers due today, still never the Anyone or optional ones.
  assert.equal((await t.routine(t.maya, { requiredChoreIds: null })).status, 200);
  assert.deepEqual(await agree('everything'), ['Clean your room', 'Feed Mochi', 'Practice piano', 'Set the table', 'Walk the dog']);
  assert.equal((await t.day()).some(c => c.memberId === null && c.freeTime), false, 'Anyone chores never count');
});

test('free time flags: only with routine mode on, from today on, and a kid’s device sees only its own', async () => {
  const t = await setup();
  await t.chore({ title: 'Feed Mochi', memberId: t.maya.id });
  await t.chore({ title: 'Walk the dog', memberId: t.leo.id });
  assert.deepEqual(await t.flagged(t.maya), [], 'routine mode never set up');
  await t.routine(t.maya);
  assert.deepEqual(await t.flagged(t.maya), ['Feed Mochi']);
  assert.deepEqual(await t.flagged(t.leo), [], 'Leo has routine mode off');
  assert.deepEqual(await t.flagged(t.maya, addDays(t.today, 1)), ['Feed Mochi'], 'tomorrow, with today’s settings');
  assert.deepEqual(await t.flagged(t.maya, addDays(t.today, -1)), [], 'a past day can’t be worked out');

  await t.routine(t.leo);
  const wall = await createApiKey(t.db, 'Kitchen', 'display', {});
  const mayaIpad = await createApiKey(t.db, 'Maya iPad', 'display', { owner: t.maya.id, deviceKind: 'kid' });
  assert.deepEqual([await t.flagged(t.maya, t.today, t.as(wall.key)), await t.flagged(t.leo, t.today, t.as(wall.key))], [['Feed Mochi'], ['Walk the dog']], 'a wall sees every kid');
  assert.deepEqual([await t.flagged(t.maya, t.today, t.as(mayaIpad.key)), await t.flagged(t.leo, t.today, t.as(mayaIpad.key))], [['Feed Mochi'], []], 'Maya’s iPad learns nothing about Leo');

  // Turning it off takes effect on the next read.
  await t.routine(t.maya, { enabled: false });
  assert.deepEqual(await t.flagged(t.maya), []);
  const features = (await t.req('/api/settings')).json.features;
  await t.req('/api/settings', 'PATCH', { features: { ...features, chores: false } });
  assert.equal((await t.day()).some(c => c.freeTime), false, 'Chores off: no Free time');
});
