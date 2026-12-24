import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const KEY = 'fc_test_brunch_cooks';
function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const json = async (method: string, path: string, body?: unknown, status = 200, key = KEY): Promise<any> => {
    const res = await app.request(path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    const text = await res.text();
    assert.equal(res.status, status, `${method} ${path}: ${text}`);
    return JSON.parse(text);
  };
  const deviceKey = async (owner: string) => {
    const created = await json('POST', '/api/keys', { name: 'Tablet', scope: 'display' }, 201);
    await json('PATCH', `/api/keys/${created.id}`, { owner });
    return created.key as string;
  };
  let rpc = 0;
  const tool = async (name: string, args: unknown) => {
    const res = await app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }) }, env);
    const body = await res.json() as any;
    assert.equal(body.result?.isError, undefined, JSON.stringify(body));
    return body.result.structuredContent;
  };
  return { db, json, deviceKey, tool };
}

test('brunch: a meal slot of its own, between breakfast and lunch, with a usual time', async () => {
  const { db, json, tool } = fixture();
  const lunch = await json('POST', '/api/meals', { date: '2026-10-05', slot: 'lunch', title: 'Soup' }, 201);
  const brunch = await json('POST', '/api/meals', { date: '2026-10-05', slot: 'brunch', title: 'Waffles' }, 201);
  await json('POST', '/api/meals', { date: '2026-10-05', slot: 'breakfast', title: 'Toast' }, 201);
  assert.equal(brunch.slot, 'brunch');
  assert.deepEqual((await json('GET', '/api/meals?from=2026-10-05&to=2026-10-05')).map((m: any) => m.slot), ['breakfast', 'brunch', 'lunch']);
  assert.equal((await json('PATCH', `/api/meals/${lunch.id}`, { slot: 'brunch' })).slot, 'brunch');
  assert.equal((await json('PATCH', `/api/meals/${brunch.id}`, { slot: 'dinner' })).slot, 'dinner');
  assert.equal((await db.prepare('SELECT meal_slot FROM meals WHERE id = ?').bind(brunch.id).first<{ meal_slot: string | null }>())!.meal_slot, null);
  assert.equal((await tool('create_meal', { date: '2026-10-06', slot: 'brunch', title: 'Frittata' })).meal.slot, 'brunch');
  const settings = await json('GET', '/api/settings');
  assert.equal(settings.mealTimes.brunch, '10:30');
  assert.equal((await json('PATCH', '/api/settings', { mealTimes: { ...settings.mealTimes, brunch: '11:00' } })).mealTimes.brunch, '11:00');
  await json('POST', '/api/meals', { date: '2026-10-05', slot: 'supper', title: 'No' }, 400);
});

test('cooks: one or more, the first stays assigneeMemberId, old single-cook writes still work', async () => {
  const { json, deviceKey, tool } = fixture();
  const alex = await json('POST', '/api/members', { name: 'Alex', color: '#ff0000' }, 201);
  const sam = await json('POST', '/api/members', { name: 'Sam', color: '#00ff00' }, 201);
  const both = await json('POST', '/api/meals', { date: '2026-10-05', slot: 'dinner', title: 'Tacos', cookIds: [alex.id, sam.id] }, 201);
  assert.deepEqual([both.cookIds, both.assigneeMemberId], [[alex.id, sam.id], alex.id]);
  const old = await json('POST', '/api/meals', { date: '2026-10-06', slot: 'dinner', title: 'Pasta', assigneeMemberId: sam.id }, 201);
  assert.deepEqual(old.cookIds, [sam.id]);
  assert.deepEqual((await json('PATCH', `/api/meals/${both.id}`, { cookIds: [] })).cookIds, []);
  assert.equal((await json('GET', `/api/meals/${both.id}`)).assigneeMemberId, null);
  await json('PATCH', `/api/meals/${both.id}`, { cookIds: [alex.id, sam.id] });
  assert.deepEqual((await json('PATCH', `/api/meals/${both.id}`, { assigneeMemberId: sam.id })).cookIds, [sam.id], 'an older app picking one cook replaces the cooks');
  await json('PATCH', `/api/meals/${both.id}`, { cookIds: [alex.id, sam.id] });
  await json('POST', '/api/meals', { date: '2026-10-07', slot: 'dinner', title: 'X', cookIds: ['nobody'] }, 400);
  // Any cook's own device may mark it cooked.
  assert.equal((await json('PATCH', `/api/meals/${both.id}`, { status: 'prepared' }, 200, await deviceKey(sam.id))).status, 'prepared');
  // Anything more from a cook's device, or anything from someone else's, is a parent's to change: said plainly.
  const refused = await json('PATCH', `/api/meals/${both.id}`, { title: 'Burritos' }, 403, await deviceKey(sam.id));
  assert.equal(refused.error, 'A parent changes the meal plan. The cooks can add notes and mark it cooked.');
  // MCP takes names.
  const viaMcp = (await tool('create_meal', { date: '2026-10-08', slot: 'dinner', title: 'Curry', cooks: ['alex', 'Sam'] })).meal;
  assert.deepEqual(viaMcp.cookIds, [alex.id, sam.id]);
  assert.deepEqual((await tool('update_meal', { id: viaMcp.id, cooks: [] })).meal.cookIds, []);
});

test('export + import: a brunch and its cooks come back as they were', async () => {
  const source = fixture();
  const alex = await source.json('POST', '/api/members', { name: 'Alex', color: '#3a86ff' }, 201);
  const sam = await source.json('POST', '/api/members', { name: 'Sam', color: '#ff006e' }, 201);
  const brunch = await source.json('POST', '/api/meals', { date: '2026-12-27', slot: 'brunch', title: 'Pancakes', cookIds: [alex.id, sam.id] }, 201);
  const file = await source.json('GET', '/api/export');
  const target = fixture();
  await target.json('POST', '/api/import', file);
  const back = (await target.json('GET', '/api/meals?from=2026-12-27&to=2026-12-27')).find((m: any) => m.id === brunch.id);
  assert.deepEqual([back.slot, back.cookIds], ['brunch', [alex.id, sam.id]]);
});
