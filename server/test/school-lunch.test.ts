// School lunch (school-lunch.ts, routes/school.ts, notify.ts runSchoolLunch): a kid's school lunch or
// packed lunch lives in Meals (the packed lunch is a lunch meal with them as eaters, and they come off
// the school lunch); the packing chore follows who packs; kids pick only their own and only until the
// morning's cutoff; the evening question goes out once school is out before a school day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { lunchAskAt, lunchCutoff } from '../src/school-lunch.ts';
import { runNotifications } from '../src/notify.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';
const FUTURE = '2030-01-08'; // a Tuesday, never past its cutoff

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as unknown as Env;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env, ctx as never);
    return { status: res.status, json: (await res.json()) as any };
  };
  const features = (await req('/api/settings')).json.features;
  await req('/api/settings', 'PATCH', { features: { ...features, school: true } });
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#336699', grownUp: true })).json;
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#339966' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#996633' })).json;
  const device = async (name: string, kind: 'kid' | 'wall', owner = 'shared') => {
    const k = (await req('/api/keys', 'POST', { name, scope: 'display' })).json;
    await req(`/api/keys/${k.id}`, 'PATCH', { kind, owner });
    return k.key as string;
  };
  for (const k of [maya, leo]) assert.equal((await req(`/api/school/kids/${k.id}`, 'PUT', { mode: 'enrolled', lunch: 'ask', dayEnd: '15:00', toSchoolBy: 'bus', toSchoolTime: '07:40' })).status, 200);
  const schoolLunch = async (date: string) => { const r = await req('/api/meals', 'POST', { date, slot: 'lunch', mealKind: 'freeform', title: 'Chicken nuggets', eaterIds: [maya.id, leo.id] }); assert.equal(r.status, 201, JSON.stringify(r.json)); };
  const lunchMeals = async (date: string) => (await env.DB.prepare("SELECT title, eater_ids, packed_lunch FROM meals WHERE date = ? AND slot = 'lunch' ORDER BY packed_lunch").bind(date).all<{ title: string; eater_ids: string; packed_lunch: number }>()).results;
  const chores = async (date: string) => (await env.DB.prepare('SELECT title, member_id, due_date FROM chores WHERE lunch_date = ? ORDER BY title').bind(date).all<{ title: string; member_id: string | null; due_date: string }>()).results.map(c => ({ ...c }));
  return { env, req, alex, maya, leo, device, schoolLunch, lunchMeals, chores, mayaKey: await device("Maya's tablet", 'kid', maya.id), wallKey: await device('Kitchen wall', 'wall') };
}

test('school lunch: asked once school is out (early on a half day), changeable until the bus', () => {
  assert.equal(lunchAskAt({ dayEnd: '15:10', halfDayEnd: '12:00' }, 'school'), '15:10');
  assert.equal(lunchAskAt({ dayEnd: '15:10', halfDayEnd: '12:00' }, 'half'), '12:00');
  assert.equal(lunchAskAt({ dayEnd: null, halfDayEnd: null }, 'weekend'), '15:00');
  assert.equal(lunchCutoff({ toSchoolTime: '07:40', dayStart: '08:15' }), '07:40');
  assert.equal(lunchCutoff({ toSchoolTime: null, dayStart: '08:15' }), '08:15');
  assert.equal(lunchCutoff({ toSchoolTime: null, dayStart: null }), '08:00');
});

test('school lunch: a packed lunch is a meal; the kid comes off the school lunch and back again', async () => {
  const t = await setup();
  await t.schoolLunch(FUTURE);

  const before = (await t.req(`/api/school/lunch?date=${FUTURE}`)).json;
  assert.deepEqual(before.kids.map((k: any) => [k.choice, k.menu, k.day, k.locked]), [['school', ['Chicken nuggets'], 'school', false], ['school', ['Chicken nuggets'], 'school', false]]);

  const packed = await t.req(`/api/school/lunch/${t.maya.id}/${FUTURE}`, 'PUT', { choice: 'packed' }, t.mayaKey);
  assert.equal(packed.status, 200);
  assert.equal(packed.json.kids.find((k: any) => k.memberId === t.maya.id).choice, 'packed');
  assert.deepEqual((await t.lunchMeals(FUTURE)).map(m => [m.title, JSON.parse(m.eater_ids), m.packed_lunch]), [['Chicken nuggets', [t.leo.id], 0], ['Packed lunch', [t.maya.id], 1]]);
  assert.deepEqual((await t.chores(FUTURE)), [{ title: 'Pack lunch for Maya', member_id: null, due_date: '2030-01-07' }], 'anyone packs it, the night before');

  // Alex packs lunches; Leo packs his own.
  const school = (await t.req('/api/settings')).json.school;
  await t.req('/api/settings', 'PATCH', { school: { ...school, lunchPackerId: t.alex.id } });
  await t.req(`/api/school/kids/${t.leo.id}`, 'PUT', { mode: 'enrolled', packsOwnLunch: true });
  await t.req(`/api/school/lunch/${t.leo.id}/${FUTURE}`, 'PUT', { choice: 'packed' }, t.wallKey);
  assert.deepEqual((await t.chores(FUTURE)).map(c => [c.title, c.member_id]), [['Pack lunch for Maya', t.alex.id], ['Pack your lunch', t.leo.id]].sort());
  assert.equal((await t.lunchMeals(FUTURE)).length, 2, 'one packed lunch for both');

  await t.req(`/api/school/lunch/${t.maya.id}/${FUTURE}`, 'PUT', { choice: 'school' }, t.mayaKey);
  await t.req(`/api/school/lunch/${t.leo.id}/${FUTURE}`, 'PUT', { choice: 'school' });
  assert.deepEqual((await t.lunchMeals(FUTURE)).map(m => JSON.parse(m.eater_ids).sort()), [[t.maya.id, t.leo.id].sort()], 'the packed lunch goes, both are back on school lunch');
  assert.deepEqual((await t.chores(FUTURE)), []);
});

test("school lunch: a kid's device picks only for its kid, and only a grown-up after the cutoff", async () => {
  const t = await setup();
  assert.equal((await t.req(`/api/school/lunch/${t.leo.id}/${FUTURE}`, 'PUT', { choice: 'packed' }, t.mayaKey)).status, 403);
  assert.equal((await t.req(`/api/school/lunch/${t.alex.id}/${FUTURE}`, 'PUT', { choice: 'packed' })).status, 404, 'not in school');
  assert.equal((await t.req(`/api/school/lunch/${t.maya.id}/2020-01-07`, 'PUT', { choice: 'packed' }, t.wallKey)).status, 403, 'too late');
  assert.equal((await t.req(`/api/school/lunch/${t.maya.id}/2020-01-07`, 'PUT', { choice: 'packed' })).status, 200, 'a grown-up still can');

  const features = (await t.req('/api/settings')).json.features;
  await t.req('/api/settings', 'PATCH', { features: { ...features, meals: false } });
  assert.equal((await t.req(`/api/school/lunch?date=${FUTURE}`)).status, 404, 'needs Meals');
});

test('school lunch: asked after school before a school day, packed every day is planned, and the bus asks "Lunch packed?"', async () => {
  const t = await setup();
  await t.req(`/api/school/kids/${t.leo.id}`, 'PUT', { mode: 'enrolled', lunch: 'packed' });
  await t.schoolLunch('2026-11-17');
  const asked = async () => (await t.env.DB.prepare("SELECT key FROM sent_notifications WHERE key LIKE 'school-lunch:%' ORDER BY key").all<{ key: string }>()).results.map(r => r.key);
  await runNotifications(t.env, new Date('2026-11-16T14:30:00Z'));
  assert.deepEqual(await asked(), [], 'school is still in');
  await runNotifications(t.env, new Date('2026-11-16T15:05:00Z'));
  assert.deepEqual(await asked(), [`school-lunch:${t.leo.id}:2026-11-17`, `school-lunch:${t.maya.id}:2026-11-17`].sort());
  assert.deepEqual((await t.lunchMeals('2026-11-17')).map(m => [m.title, JSON.parse(m.eater_ids)]), [['Chicken nuggets', [t.maya.id]], ['Packed lunch', [t.leo.id]]]);
  await runNotifications(t.env, new Date('2026-11-20T15:05:00Z'));
  assert.ok(!(await asked()).some(k => k.endsWith('2026-11-21')), 'Friday: no school tomorrow, no question');

  await runNotifications(t.env, new Date('2026-11-17T07:31:00Z'));
  const bus = (await t.env.DB.prepare("SELECT body FROM notifications WHERE kind = 'reminder' AND title LIKE '%Bus at%'").first<{ body: string }>())!;
  assert.equal(bus.body, 'Time to get Maya and Leo to the bus stop. Lunch packed?');
});
