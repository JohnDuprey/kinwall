import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const ADMIN = 'kw_test_admin';
async function setup() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T02:00:00Z') });
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as unknown as Env;
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN, source?: string) => {
    const res = await createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(source ? { 'X-Kinwall-Source': source } : {}) } }, env);
    return { status: res.status, json: await res.json() as any };
  };
  await req('/api/settings', 'PATCH', { timezone: 'America/New_York' });
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6', birthday: '--12-02' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#F5A65B', birthday: '2020-12-03' })).json;
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#7AB8FF', birthday: '--12-02', grownUp: true })).json;
  const key = async (owner = 'shared', scope: 'display' | 'admin' = 'display') => {
    const k = (await req('/api/keys', 'POST', { name: 'Demo device', scope })).json;
    if (owner) await req(`/api/keys/${k.id}`, 'PATCH', { owner });
    return k.key as string;
  };
  const wall = await key();
  const claim = (id = maya.id, token = wall, source?: string) => req(`/api/members/${id}/birthday-welcome`, 'POST', undefined, token, source);
  const dismiss = (id = maya.id, token = wall, date = '2026-12-02') => req(`/api/members/${id}/birthday-welcome/dismiss`, 'POST', { date }, token);
  const receipts = () => db.prepare('SELECT member_id, date, dismissed FROM birthday_welcomes').all().results.map(r => ({ ...(r as object) }));
  return { db, req, maya, leo, alex, key, wall, claim, dismiss, receipts };
}

test('birthday welcome: household date, once across devices, no changes to family records', async () => {
  const t = await setup();
  const own = await t.key(t.maya.id), hall = await t.key();
  const results = await Promise.all([t.claim(t.maya.id, own), t.claim(t.maya.id, t.wall), t.claim(t.maya.id, hall)]);
  assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
  assert.equal(results.filter(r => r.json.show).length, 1);
  assert.equal(results[0].json.date, '2026-12-02');
  const winner = [own, t.wall, hall][results.findIndex(r => r.json.show)];
  const losers = [own, t.wall, hall].filter(k => k !== winner);
  for (const k of losers) assert.equal((await t.claim(t.maya.id, k)).json.show, false, 'other devices never get it');
  assert.equal((await t.claim(t.leo.id)).json.show, false, 'UTC birthday is not the household birthday');
  const members = (await t.req('/api/members')).json;
  assert.equal(members.find((m: any) => m.id === t.maya.id).birthday, '--12-02');
  assert.equal(members.find((m: any) => m.id === t.maya.id).balance, 0);
  mock.timers.reset();
});

test('birthday welcome: other kids, widgets and connected apps cannot consume the greeting', async () => {
  const t = await setup();
  const own = await t.key(t.leo.id);
  assert.equal((await t.claim(t.maya.id, own)).status, 403);
  assert.equal((await t.claim(t.maya.id, t.wall, 'mcp')).status, 403);
  const widgets = (await t.req('/api/device-keys', 'POST', { name: 'Widgets' }, own)).json.key;
  assert.equal((await t.claim(t.leo.id, widgets)).status, 403);
  assert.equal((await t.claim('missing')).status, 404);
  assert.equal((await t.claim()).json.show, true, 'refused calls did not consume it');
  mock.timers.reset();
});

test("birthday welcome: a grown-up's full-access device greets only its owner", async () => {
  const t = await setup();
  const unassigned = await t.key('', 'admin'), shared = await t.key('shared', 'admin'), alexs = await t.key(t.alex.id, 'admin');
  for (const token of [ADMIN, unassigned, shared, alexs]) {
    const res = await t.claim(t.maya.id, token);
    assert.equal(res.status, 403);
    assert.equal(res.json.error, "Birthday welcomes show on the person's own device or a shared family screen.");
    assert.equal((await t.dismiss(t.maya.id, token)).status, 403);
  }
  assert.deepEqual(t.receipts(), [], 'refused calls write no receipt');
  assert.equal((await t.claim(t.maya.id, await t.key(t.maya.id))).json.show, true, "Maya's own device still gets it");
  assert.equal((await t.claim(t.alex.id, unassigned)).status, 403, 'an unassigned parent device is nobody’s');
  assert.equal((await t.claim(t.alex.id, alexs)).json.show, true, "Alex's own full-access phone greets Alex");
  mock.timers.reset();
});

test('birthday welcome: the claiming device gets it again until it is dismissed', async () => {
  const t = await setup();
  const own = await t.key(t.maya.id);
  const first = await t.claim(t.maya.id, own);
  assert.equal(first.json.show, true);
  // The response was lost or the app remounted: the same device asks again and still gets it.
  assert.deepEqual((await t.claim(t.maya.id, own)).json, first.json);
  assert.equal((await t.claim()).json.show, false, 'another device does not');
  assert.equal((await t.dismiss(t.maya.id, t.wall)).status, 200);
  assert.equal((await t.dismiss(t.maya.id, own, '2026-12-01')).status, 200);
  assert.equal((await t.claim(t.maya.id, own)).json.show, true, "another device's or another day's dismissal changes nothing");
  assert.equal((await t.dismiss(t.maya.id, own)).status, 200);
  assert.equal((await t.dismiss(t.maya.id, own)).status, 200, 'dismissing again is harmless');
  assert.equal((await t.claim(t.maya.id, own)).json.show, false, 'once dismissed, it stays shown for the day');
  assert.equal((await t.claim()).json.show, false);
  assert.equal((await t.dismiss(t.maya.id, own, 'yesterday')).status, 400);
  mock.timers.setTime(new Date('2027-12-02T15:00:00Z').getTime());
  assert.equal((await t.claim()).json.show, true, 'next birthday, any eligible device may claim again');
  mock.timers.reset();
});

test('birthday welcome: receipts from before 0166 stay shown (no replay after deploy)', async () => {
  const t = await setup();
  t.db.prepare("INSERT INTO birthday_welcomes (member_id, date) VALUES (?, '2026-12-02')").bind(t.maya.id).run();
  assert.deepEqual(t.receipts(), [{ member_id: t.maya.id, date: '2026-12-02', dismissed: 1 }]);
  assert.equal((await t.claim()).json.show, false);
  assert.equal((await t.claim(t.maya.id, await t.key(t.maya.id))).json.show, false);
  mock.timers.reset();
});

test('birthday welcome: birthday returns next year, Feb 29 follows snapshot convention', async () => {
  const t = await setup();
  assert.equal((await t.claim()).json.show, true);
  mock.timers.setTime(new Date('2027-12-02T15:00:00Z').getTime());
  assert.equal((await t.claim()).json.show, true);
  await t.req(`/api/members/${t.maya.id}`, 'PATCH', { birthday: '--02-29' });
  mock.timers.setTime(new Date('2028-02-28T15:00:00Z').getTime());
  assert.equal((await t.claim()).json.show, false);
  mock.timers.setTime(new Date('2028-02-29T15:00:00Z').getTime());
  assert.equal((await t.claim()).json.show, true);
  mock.timers.setTime(new Date('2029-02-28T15:00:00Z').getTime());
  assert.equal((await t.claim()).json.show, true);
  mock.timers.reset();
});

test('birthday messages: adults customize, clear and preserve on other edits; kids cannot edit', async () => {
  const t = await setup();
  const url = `/api/members/${t.maya.id}`;
  const saved = await t.req(url, 'PATCH', { birthdayMessage: '  We love your big ideas, Maya!  ' });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.birthdayMessage, 'We love your big ideas, Maya!');
  assert.equal((await t.req(url, 'PATCH', { color: '#7AB8FF' })).json.birthdayMessage, 'We love your big ideas, Maya!');
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: 'x'.repeat(201) })).status, 400);
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: '🎉'.repeat(101) })).status, 400, '202 UTF-16 units, as the editor counts');
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: '🎉'.repeat(100) })).json.birthdayMessage, '🎉'.repeat(100));
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: `  ${'x'.repeat(200)}  ` })).json.birthdayMessage, 'x'.repeat(200), 'counted after trimming');
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: '   ' })).json.birthdayMessage, null, 'whitespace only uses the default');
  assert.equal((await t.req('/api/members', 'POST', { name: 'Sam', color: '#FF9E7A', birthdayMessage: '🎉'.repeat(101) })).status, 400);
  await t.req(url, 'PATCH', { birthdayMessage: 'We love your big ideas, Maya!' });
  const own = await t.key(t.maya.id);
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: 'Changed' }, own)).status, 403);
  assert.equal((await t.claim(t.maya.id, own)).json.message, 'We love your big ideas, Maya!');
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: '' })).json.birthdayMessage, null);
  assert.equal((await t.req(url, 'PATCH', { birthdayMessage: null })).json.birthdayMessage, null);
  mock.timers.reset();
});

test('birthday messages: exports round-trip and old exports default to the standard message', async () => {
  const t = await setup();
  await t.req(`/api/members/${t.maya.id}`, 'PATCH', { birthdayMessage: 'Have a magical day!' });
  const file = (await t.req('/api/export')).json;
  assert.equal(file.members.find((m: any) => m.id === t.maya.id).birthdayMessage, 'Have a magical day!');
  assert.equal((await t.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id).birthdayMessage, 'Have a magical day!');
  file.members.find((m: any) => m.id === t.maya.id).birthdayMessage = '🎉'.repeat(100);
  assert.equal((await t.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id).birthdayMessage, '🎉'.repeat(100));
  file.members.find((m: any) => m.id === t.maya.id).birthdayMessage = '🎉'.repeat(101);
  assert.equal((await t.req('/api/import', 'POST', file)).status, 400, 'a backup is checked like the editor');
  assert.equal((await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id).birthdayMessage, '🎉'.repeat(100), 'a refused import changes nothing');
  for (const m of file.members) delete m.birthdayMessage;
  assert.equal((await t.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id).birthdayMessage, null);
  mock.timers.reset();
});
