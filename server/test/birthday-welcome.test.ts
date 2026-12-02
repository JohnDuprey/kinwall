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
  const key = async (owner = 'shared') => {
    const k = (await req('/api/keys', 'POST', { name: 'Demo device', scope: 'display' })).json;
    await req(`/api/keys/${k.id}`, 'PATCH', { owner });
    return k.key as string;
  };
  const claim = (id = maya.id, token = ADMIN, source?: string) => req(`/api/members/${id}/birthday-welcome`, 'POST', undefined, token, source);
  return { db, req, maya, leo, key, claim };
}

test('birthday welcome: household date, once across devices, no changes to family records', async () => {
  const t = await setup();
  const own = await t.key(t.maya.id), wall = await t.key();
  const results = await Promise.all([t.claim(t.maya.id, own), t.claim(t.maya.id, wall)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  assert.equal(results.filter(r => r.json.show).length, 1);
  assert.equal(results[0].json.date, '2026-12-02');
  assert.equal((await t.claim()).json.show, false);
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
  assert.equal((await t.claim(t.maya.id, ADMIN, 'mcp')).status, 403);
  const widgets = (await t.req('/api/device-keys', 'POST', { name: 'Widgets' }, own)).json.key;
  assert.equal((await t.claim(t.leo.id, widgets)).status, 403);
  assert.equal((await t.claim('missing')).status, 404);
  assert.equal((await t.claim()).json.show, true, 'refused calls did not consume it');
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
  for (const m of file.members) delete m.birthdayMessage;
  assert.equal((await t.req('/api/import', 'POST', file)).status, 200);
  assert.equal((await t.req('/api/members')).json.find((m: any) => m.id === t.maya.id).birthdayMessage, null);
  mock.timers.reset();
});
