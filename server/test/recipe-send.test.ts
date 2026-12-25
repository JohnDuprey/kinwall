// Send a recipe to the family (routes/recipe-send.ts): who may send, who sees it, which devices get a push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { recipeSendSubs } from '../src/routes/recipe-send.ts';
import type { Env } from '../src/env.ts';

async function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: 'test-admin', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const request = (path: string, method = 'GET', body?: unknown, key = 'test-admin') => app.request(`https://ourfamily.kinwall.test${path}`, { method, headers: { ...(key && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
  const json = async (path: string, method = 'GET', body?: unknown, key = 'test-admin'): Promise<any> => {
    const res = await request(path, method, body, key); const data = await res.json();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(data)}`); return data;
  };
  const member = (name: string, grownUp: boolean) => json('/api/members', 'POST', { name, color: '#123456', grownUp });
  const alex = await member('Alex', true), sam = await member('Sam', true), maya = await member('Maya', false), leo = await member('Leo', false);
  const rex = await json('/api/members', 'POST', { name: 'Rex', color: '#654321', kind: 'pet', petType: 'dog', caregiverIds: [alex.id] });
  const key = async (name: string, owner: string, scope = 'display') => {
    const made = await json('/api/keys', 'POST', { name, scope });
    await json(`/api/keys/${made.id}`, 'PATCH', { owner });
    return made.key as string;
  };
  const keys = { alex: await key("Alex's phone", alex.id, 'admin'), maya: await key("Maya's tablet", maya.id), leo: await key("Leo's tablet", leo.id), wall: (await json('/api/keys', 'POST', { name: 'Kitchen', scope: 'display' })).key as string };
  const recipe = await json('/api/recipes', 'POST', { name: 'Tuesday Tacos', defaultServings: 4, ingredients: [], steps: [] });
  const feed = async (k: string) => (await json('/api/notifications', 'GET', undefined, k)).filter((n: any) => n.url?.includes('recipe='));
  return { db, request, json, alex, sam, maya, leo, rex, keys, recipe, feed };
}

test('send: a grown-up sends to one kid with a note; only that kid (and grown-ups) see it, never the sender', async () => {
  const f = await fixture();
  const sent = await f.json(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.maya.id], note: 'Saturday?' }, f.keys.alex);
  assert.deepEqual(sent, { to: [f.maya.id] });
  const [note] = await f.feed(f.keys.maya);
  assert.equal(note.title, 'Alex shared a recipe: Tuesday Tacos');
  assert.equal(note.body, 'Saturday?');
  assert.equal(note.url, `/#/meals?recipe=${f.recipe.id}`, 'tapping it opens the recipe');
  assert.deepEqual(note.memberIds, [f.maya.id]);
  assert.equal((await f.feed(f.keys.leo)).length, 0, "not on Leo's device");
  assert.equal((await f.feed(f.keys.alex)).length, 0, "not on the sender's own phone");
  assert.equal((await f.feed('test-admin')).length, 1, 'parents see the family feed');
});

test('send: a kid sends to everyone as themselves; links, long notes, pets and posing as someone else are refused', async () => {
  const f = await fixture();
  const sent = await f.json(`/api/recipes/${f.recipe.id}/send`, 'POST', { note: 'Can we have this?' }, f.keys.maya);
  assert.deepEqual(new Set(sent.to), new Set([f.alex.id, f.sam.id, f.leo.id]), 'everyone but Maya, no pet');
  assert.equal((await f.feed(f.keys.leo))[0].title, 'Maya shared a recipe: Tuesday Tacos');
  assert.equal((await f.feed(f.keys.maya)).length, 0);
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { note: 'look at tacos.example.com' }, f.keys.maya)).status, 400);
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { note: 'x'.repeat(141) }, f.keys.maya)).status, 400);
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.rex.id] }, f.keys.maya)).status, 400, 'never to a pet');
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { memberId: f.leo.id }, f.keys.maya)).status, 403, 'a kid device sends as its kid');
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.maya.id] }, f.keys.maya)).status, 400, 'not to yourself');
  // A paused poster can still send, without a note.
  await f.json('/api/settings', 'PATCH', { newscastPostingPaused: [f.maya.id] });
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { note: 'pls' }, f.keys.maya)).status, 403);
  await f.json(`/api/recipes/${f.recipe.id}/send`, 'POST', {}, f.keys.maya);
});

test('send: a wall screen asks who is sending; unknown and archived recipes are not found; Meals off is gone', async () => {
  const f = await fixture();
  const wall = await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.alex.id] }, f.keys.wall);
  assert.equal(wall.status, 400);
  assert.match(((await wall.json()) as any).error, /Pick who/);
  await f.json(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.alex.id], memberId: f.leo.id }, f.keys.wall);
  assert.equal((await f.feed(f.keys.alex))[0].title, 'Leo shared a recipe: Tuesday Tacos');
  assert.equal((await f.request('/api/recipes/nope/send', 'POST', { to: [f.alex.id] }, f.keys.maya)).status, 404);
  await f.json(`/api/recipes/${f.recipe.id}`, 'PATCH', { archived: true });
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.alex.id] }, f.keys.maya)).status, 404);
  await f.json(`/api/recipes/${f.recipe.id}`, 'PATCH', { archived: false });
  const { features } = await f.json('/api/settings');
  await f.json('/api/settings', 'PATCH', { features: { ...features, meals: false } });
  assert.equal((await f.request(`/api/recipes/${f.recipe.id}/send`, 'POST', { to: [f.alex.id] }, f.keys.maya)).status, 404);
});

test('send: pushes go to the recipients\' own devices with "Recipes sent to you" on, never the sender\'s or a wall', async () => {
  const f = await fixture();
  const sub = (id: string, owner: string | null, prefs = '{}') => f.db.prepare(`INSERT INTO push_subscriptions (id, api_key_id, endpoint, p256dh, auth, device_name, member_ids, prefs, created_at) SELECT ?, id, ?, 'p', 'a', 'd', '[]', ?, '2026-01-01' FROM api_keys WHERE ${owner ? 'owner = ?' : "owner IS NULL AND scope = 'display'"} LIMIT 1`).bind(id, `https://push.example/${id}`, prefs, ...(owner ? [owner] : [])).run();
  await sub('alex', f.alex.id);
  await sub('maya', f.maya.id);
  await sub('leo-off', f.leo.id, '{"sharedRecipes":false}');
  await sub('wall', null);
  const ids = async (to: string[], memberId: string) => (await recipeSendSubs(f.db as never, to, { keyId: null, memberId })).map((s) => s.id).sort();
  assert.deepEqual(await ids([f.maya.id, f.leo.id], f.alex.id), ['maya'], "Leo turned it off; the wall isn't anyone's");
  assert.deepEqual(await ids([f.alex.id, f.maya.id], f.alex.id), ['maya'], "never the sender's own devices");
  assert.deepEqual(await ids([f.sam.id], f.alex.id), [], 'Sam has no device');
});
