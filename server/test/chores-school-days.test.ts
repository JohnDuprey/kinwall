// "Only required on school days" (chores.schoolDaysOnly, school-days.ts schoolworkOff().optional): an
// ordinary chore that still shows on a kid's day with no school, marked optional, and then is never
// left, late, nagged, counted, streak-breaking or holding Free time. Schoolwork is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { runNotifications } from '../src/notify.ts';
import { todayInTz } from '../src/routes/members.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'test-admin-key';
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

async function setup({ school = true } = {}) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as unknown as Env;
  const app = createApp();
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const req = async (p: string, method = 'GET', body?: unknown) => {
    const res = await app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${ADMIN}`, 'Content-Type': 'application/json' } }, env, ctx as never);
    return { status: res.status, json: (await res.json()) as any };
  };
  const features = (await req('/api/settings')).json.features;
  const setSchool = (on: boolean) => req('/api/settings', 'PATCH', { features: { ...features, school: on } });
  if (school) await setSchool(true);
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#339966' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#996633' })).json;
  const sam = (await req('/api/members', 'POST', { name: 'Sam', color: '#663399' })).json;
  const lincoln = (await req('/api/calendars', 'POST', { kind: 'local', name: 'Lincoln Elementary' })).json;
  const hillside = (await req('/api/calendars', 'POST', { kind: 'local', name: 'Hillside Middle' })).json;
  const event = async (calendarId: string, title: string, start: string, end: string) => assert.equal((await req('/api/events', 'POST', { calendarId, title, start, end, allDay: true, reminders: [] })).status, 201);
  const enroll = (m: { id: string }, calendarIds: string[] = [], extra: object = {}) => req(`/api/school/kids/${m.id}`, 'PUT', { mode: 'enrolled', calendarIds, ...extra });
  const mark = (m: { id: string }, date: string, kind: string | null) => req(`/api/school/days/${m.id}/${date}`, 'PUT', { kind });
  const chore = async (body: object) => { const r = await req('/api/chores', 'POST', { rrule: 'FREQ=DAILY', dueDate: '2026-11-01', points: 5, ...body }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json; };
  const day = async (d: string) => (await req(`/api/chores/day?date=${d}`)).json as any[];
  const shown = async (d: string) => Object.fromEntries((await day(d)).map(c => [`${c.title}${c.memberId === leo.id ? ' (Leo)' : ''}`, !!c.optional]));
  const counts = async (from: string, to = from) => (await req(`/api/chores/counts?from=${from}&to=${to}`)).json as any[];
  return { db, env, req, maya, leo, sam, lincoln, hillside, event, enroll, mark, chore, day, shown, counts, setSchool };
}

// 2026-11-23 is a Monday.
test('school days only: required on school and half days, optional (still shown) on weekends, days off and summer', async () => {
  const t = await setup();
  await t.enroll(t.maya, [t.lincoln.id], { lastDay: '2026-11-27' });
  await t.event(t.lincoln.id, 'Early Release', '2026-11-24', '2026-11-25');
  await t.event(t.lincoln.id, 'No School', '2026-11-25', '2026-11-26');
  const pack = await t.chore({ title: 'Pack backpack', memberId: t.maya.id, schoolDaysOnly: true });
  await t.chore({ title: 'Dishes', memberId: t.maya.id });
  assert.equal(pack.schoolDaysOnly, true);
  const optional = async (d: string) => (await t.shown(d))['Pack backpack'];
  assert.equal(await optional('2026-11-23'), false, 'school day');
  assert.equal(await optional('2026-11-24'), false, 'half day');
  assert.equal(await optional('2026-11-25'), true, 'day off');
  assert.equal(await optional('2026-11-28'), true, 'weekend (and summer: after the last day)');
  assert.equal(await optional('2026-11-30'), true, 'summer on a weekday');
  assert.deepEqual(await t.shown('2026-11-25'), { 'Pack backpack': true, Dishes: false }, 'it still shows beside the required chore');
  // The repeat rule still decides the days: a Monday-only one isn't on a Tuesday at all.
  await t.chore({ title: 'Library books', memberId: t.maya.id, rrule: 'FREQ=WEEKLY;BYDAY=MO', schoolDaysOnly: true });
  assert.equal((await t.shown('2026-11-24'))['Library books'], undefined);
  assert.equal((await t.shown('2026-11-23'))['Library books'], false);
});

test('school days only: a grown-up’s day mark wins both ways', async () => {
  const t = await setup();
  await t.enroll(t.maya, [t.lincoln.id]);
  await t.event(t.lincoln.id, 'No School', '2026-11-25', '2026-11-26');
  await t.chore({ title: 'Pack backpack', memberId: t.maya.id, schoolDaysOnly: true });
  await t.mark(t.maya, '2026-11-25', 'school');
  await t.mark(t.maya, '2026-11-23', 'off');
  assert.equal((await t.shown('2026-11-25'))['Pack backpack'], false, 'marked a school day: required');
  assert.equal((await t.shown('2026-11-23'))['Pack backpack'], true, 'marked a day off: optional');
  await t.mark(t.maya, '2026-11-28', 'half');
  assert.equal((await t.shown('2026-11-28'))['Pack backpack'], false, 'a Saturday marked a half day: required');
});

test('school days only: School off, or a person not in School, is always required', async () => {
  const t = await setup();
  await t.enroll(t.maya);
  await t.chore({ title: 'Pack backpack', memberId: t.maya.id, schoolDaysOnly: true });
  await t.chore({ title: 'Walk the dog', memberId: t.sam.id, schoolDaysOnly: true });
  await t.chore({ title: 'Water plants', memberId: null, schoolDaysOnly: true });
  assert.deepEqual(await t.shown('2026-11-28'), { 'Pack backpack': true, 'Walk the dog': false, 'Water plants': false }, 'Sam isn’t in School; Anyone is always required');
  await t.setSchool(false);
  assert.deepEqual(await t.shown('2026-11-28'), { 'Pack backpack': false, 'Walk the dog': false, 'Water plants': false }, 'School off: it never vanishes, just required');
  assert.equal((await t.counts('2026-11-28')).reduce((n, c) => n + c.total, 0), 3);
});

test('school days only: copies for two kids share the setting, each following their own school', async () => {
  const t = await setup();
  await t.enroll(t.maya, [t.lincoln.id]);
  await t.enroll(t.leo, [t.hillside.id]);
  await t.event(t.lincoln.id, 'No School', '2026-11-25', '2026-11-26');
  const pack = await t.chore({ title: 'Pack backpack', memberIds: [t.maya.id, t.leo.id], schoolDaysOnly: true });
  assert.deepEqual(await t.shown('2026-11-25'), { 'Pack backpack': true, 'Pack backpack (Leo)': false });
  // Editing one copy changes both; turning it off makes both required.
  const off = await t.req(`/api/chores/${pack.id}`, 'PATCH', { schoolDaysOnly: false });
  assert.equal(off.json.schoolDaysOnly, false);
  assert.deepEqual(await t.shown('2026-11-25'), { 'Pack backpack': false, 'Pack backpack (Leo)': false });
  await t.req(`/api/chores/${pack.id}`, 'PATCH', { schoolDaysOnly: true });
  assert.ok((await t.req('/api/chores')).json.filter((c: any) => c.groupId === pack.groupId).every((c: any) => c.schoolDaysOnly));
});

test('school days only: a one-of chore is optional only when none of its people have school', async () => {
  const t = await setup();
  await t.enroll(t.maya, [t.lincoln.id]);
  await t.enroll(t.leo, [t.hillside.id]);
  await t.event(t.lincoln.id, 'No School', '2026-11-25', '2026-11-26');
  await t.chore({ title: 'Feed the cat', memberIds: [t.maya.id, t.leo.id], oneOf: true, schoolDaysOnly: true });
  assert.equal((await t.shown('2026-11-25'))['Feed the cat'], false, 'Leo has school');
  assert.equal((await t.shown('2026-11-28'))['Feed the cat'], true, 'a weekend for both');
  await t.req(`/api/school/kids/${t.leo.id}`, 'DELETE');
  assert.equal((await t.shown('2026-11-28'))['Feed the cat'], false, 'Leo isn’t in School any more');
});

test('school days only: not for schoolwork, ongoing chores or repeat goals, and schoolwork keeps its own rule', async () => {
  const t = await setup();
  await t.enroll(t.maya);
  const lesson = await t.chore({ title: 'Math lesson', memberId: t.maya.id, schoolSubjectId: 'ss-math', schoolDaysOnly: true });
  const goal = await t.chore({ title: 'Piano', memberId: t.maya.id, repeatGoal: { times: 3, every: 1, unit: 'week' }, schoolDaysOnly: true });
  const anytime = await t.chore({ title: 'Tidy up', memberId: null, rrule: undefined, ongoing: true, schoolDaysOnly: true });
  assert.deepEqual([lesson.schoolDaysOnly, goal.schoolDaysOnly, anytime.schoolDaysOnly], [false, false, false]);
  assert.equal((await t.shown('2026-11-28'))['Math lesson'], false, 'schoolwork on a weekend is still due, as before');
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM chores WHERE school_days_only = 1').first<{ n: number }>()!.n, 0);
});

test('school days only: optional days are in no count, ticked or not, and ticking still earns the points', async () => {
  const t = await setup();
  const today = todayInTz('UTC');
  await t.enroll(t.maya);
  await t.mark(t.maya, today, 'off');
  const pack = await t.chore({ title: 'Pack backpack', memberId: t.maya.id, dueDate: today, schoolDaysOnly: true });
  await t.chore({ title: 'Dishes', memberId: t.maya.id, dueDate: today });
  assert.deepEqual((await t.counts(today)).map(c => [c.total, c.remaining]), [[1, 1]], 'only the required chore counts');
  assert.equal((await t.req(`/api/chores/${pack.id}/complete`, 'POST', { date: today })).status, 200);
  assert.deepEqual((await t.counts(today)).map(c => [c.total, c.remaining]), [[1, 1]], 'ticked: still out of the total and done');
  const card = (await t.day(today)).find(c => c.id === pack.id);
  assert.deepEqual([card.completed, card.optional], [true, true]);
  const maya = (await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id);
  assert.equal(maya.pointsToday, 5, 'its normal points');
  // The Board: shown, flagged, but not in the person's count.
  const board = (await t.req('/api/board')).json;
  assert.deepEqual(board.chores.map((c: any) => [c.total, c.remaining]), [[1, 1]]);
  assert.deepEqual(board.otherChores.map((c: any) => [c.title, !!c.optional]), [['Dishes', false]], 'ticked ones leave the open list');
  await t.req(`/api/chores/${pack.id}/complete?date=${today}`, 'DELETE');
  assert.deepEqual((await t.req('/api/board')).json.otherChores.map((c: any) => [c.title, !!c.optional]), [['Pack backpack', true], ['Dishes', false]]);
  // MCP's list_chores summary leaves it out too (it reads the same day list).
  assert.equal((await t.day(today)).filter(c => !c.optional).length, 1);
});

test('school days only: an optional day is never late on the Board', async () => {
  const t = await setup();
  const today = todayInTz('UTC'), yesterday = addDays(today, -1);
  await t.enroll(t.maya);
  await t.mark(t.maya, yesterday, 'off');
  await t.chore({ title: 'Pack backpack', memberId: t.maya.id, dueDate: addDays(today, -3), schoolDaysOnly: true });
  await t.chore({ title: 'Dishes', memberId: t.maya.id, dueDate: addDays(today, -3) });
  assert.deepEqual((await t.req('/api/board')).json.overdueChores.map((c: any) => c.title), ['Dishes']);
});

test('school days only: no reminder or nag for an optional chore', async () => {
  const t = await setup();
  await t.enroll(t.maya);
  await t.chore({ title: 'Pack backpack', memberId: t.maya.id, dueDate: '2030-03-02', schoolDaysOnly: true });
  await runNotifications(t.env, new Date('2030-03-02T07:30:00Z')); // a Saturday
  await runNotifications(t.env, new Date('2030-03-02T08:00:00Z'));
  const rows = (await t.req('/api/notifications')).json as any[];
  assert.equal(rows.some(n => n.kind === 'chore'), false, 'no "chores left" nudge');
  assert.match(rows.find(n => n.kind === 'summary').body, /^0 events · 0 chores/);
  await runNotifications(t.env, new Date('2030-03-04T07:30:00Z')); // Monday: a school day
  await runNotifications(t.env, new Date('2030-03-04T08:00:00Z'));
  assert.equal(((await t.req('/api/notifications')).json as any[]).find(n => n.kind === 'chore')?.title, '1 chore left today');
});

test('school days only: an optional day neither breaks nor uses up a streak', async () => {
  const t = await setup();
  await t.req('/api/settings', 'PATCH', { streakGraceDays: 0, leaderboardEnabled: true });
  const today = todayInTz('UTC'), weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  // Yesterday and the day before are Maya's "weekend", whatever today is.
  const off = [weekday(addDays(today, -1)), weekday(addDays(today, -2))];
  await t.enroll(t.maya, [], { schoolDays: [0, 1, 2, 3, 4, 5, 6].filter(d => !off.includes(d)) });
  const pack = await t.chore({ title: 'Pack backpack', memberId: t.maya.id, dueDate: addDays(today, -4), schoolDaysOnly: true });
  for (const d of [addDays(today, -4), addDays(today, -3), today]) await t.req(`/api/chores/${pack.id}/complete`, 'POST', { date: d });
  const streak = async () => (await t.req('/api/leaderboard?period=month')).json.find((e: any) => e.memberId === t.maya.id).streak;
  assert.equal(await streak(), 3, 'the two optional days in between are skipped');
  await t.req(`/api/chores/${pack.id}`, 'PATCH', { schoolDaysOnly: false });
  assert.equal(await streak(), 1, 'required every day, the missed days break it');
});

test('school days only: an optional chore never holds Free time, even picked as a required one', async () => {
  const t = await setup();
  const today = todayInTz('UTC');
  await t.enroll(t.maya);
  await t.mark(t.maya, today, 'off');
  const pack = await t.chore({ title: 'Pack backpack', memberId: t.maya.id, dueDate: today, schoolDaysOnly: true });
  const policy = { enabled: true, appMode: 'all', start: '00:00', cutoff: '23:59', requiredChoreIds: [pack.id], allowedWebsitesOnly: false, allowedWebDomains: [] };
  assert.equal((await t.req(`/api/routine-mode/${t.maya.id}`, 'PUT', policy)).status, 200);
  let s = (await t.req(`/api/routine-mode/${t.maya.id}`)).json;
  assert.deepEqual([s.remaining, s.locked], [[], false]);
  await t.mark(t.maya, today, null);
  await t.mark(t.maya, today, 'school');
  s = (await t.req(`/api/routine-mode/${t.maya.id}`)).json;
  assert.deepEqual([s.remaining.map((c: any) => c.title), s.locked], [['Pack backpack'], true], 'a school day: it holds Free time again');
});

test('school days only: away still wins', async () => {
  const t = await setup();
  await t.enroll(t.maya);
  await t.chore({ title: 'Pack backpack', memberId: t.maya.id, schoolDaysOnly: true });
  t.db.prepare("INSERT INTO away_periods (id, data, created_at, updated_at) VALUES ('p1', '{}', 'x', 'x')").run();
  t.db.prepare("INSERT INTO away_people (period_id, member_id, start_date, end_date) VALUES ('p1', ?, '2026-11-28', '2026-11-29')").bind(t.maya.id).run();
  assert.equal((await t.shown('2026-11-28'))['Pack backpack'], undefined, 'paused while away');
  assert.equal((await t.shown('2026-11-30'))['Pack backpack'], false);
});

test('school days only: export and import keep it', async () => {
  const t = await setup();
  await t.enroll(t.maya);
  const pack = await t.chore({ title: 'Pack backpack', memberId: t.maya.id, schoolDaysOnly: true });
  const file = (await t.req('/api/export')).json;
  assert.equal(file.chores.find((c: any) => c.id === pack.id).schoolDaysOnly, true);
  const u = await setup();
  assert.equal((await u.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await u.req('/api/chores')).json.find((c: any) => c.id === pack.id).schoolDaysOnly, true);
  // An older backup without the field imports as required.
  delete file.chores.find((c: any) => c.id === pack.id).schoolDaysOnly;
  const v = await setup();
  assert.equal((await v.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await v.req('/api/chores')).json.find((c: any) => c.id === pack.id).schoolDaysOnly, false);
});
