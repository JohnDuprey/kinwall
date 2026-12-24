// Kudos (POST /api/newscast/kudos): a thank-you from one person to another in Newscast, picked from
// kind preset phrases (no free text), published at once and moderated like any post. A grown-up's
// device can add bonus points; nobody else can, pets never give or get one, and nobody is pushed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, body?: unknown, key = ADMIN_KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const device = async (name: string, scope: 'admin' | 'display', kind: 'kid' | 'wall' | 'grownup', owner?: string) => {
    const k = (await send('POST', '/api/keys', { name, scope })).body;
    assert.equal((await send('PATCH', `/api/keys/${k.id}`, { kind, owner: owner ?? 'shared' })).status, 200);
    return k.key as string;
  };
  await send('PATCH', '/api/settings', { timezone: 'UTC' });
  const alex = (await send('POST', '/api/members', { name: 'Alex', color: '#336699', grownUp: true })).body;
  const maya = (await send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const leo = (await send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const pet = (await send('POST', '/api/members', { name: 'Mochi', color: '#d79954', avatar: '🐈', kind: 'pet', petType: 'cat', caregiverIds: [alex.id] })).body;
  const sql = (q: string, ...binds: unknown[]) => env.DB.prepare(q).bind(...binds).all();
  return {
    send, sql, device, alex, maya, leo, pet,
    leoKey: await device("Leo's tablet", 'display', 'kid', leo.id),
    wallKey: await device('Kitchen wall', 'display', 'wall'),
    alexKey: await device("Alex's phone", 'admin', 'grownup', alex.id),
  };
}

test('a kid thanks a sibling: it shows in Newscast at once, with the phrase and who it is for', async () => {
  const s = await setup();
  const r = await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help' }, s.leoKey);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.kind, 'post');
  assert.deepEqual(r.body.post.kudos, { to: s.maya.id, kudo: 'help', points: null });
  assert.equal(r.body.memberId, s.leo.id);
  const feed = (await s.send('GET', '/api/newscast', undefined, s.wallKey)).body.items;
  const item = feed.find((i: any) => i.key === r.body.key);
  assert.equal(item.title, 'Leo to Maya: Thanks for helping!');
  assert.equal(item.emoji, '🤝');
  // Reactions work as on any post.
  assert.equal((await s.send('PUT', '/api/newscast/reactions', { itemKey: r.body.key, emoji: '❤️', on: true, memberId: s.maya.id }, s.wallKey)).status, 200);
});

test('only preset phrases, only people, never yourself; a wall says who is giving', async () => {
  const s = await setup();
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'you are the worst' }, s.leoKey)).status, 400);
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.leo.id, kudo: 'help' }, s.leoKey)).status, 400, 'not to yourself');
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.pet.id, kudo: 'help' }, s.leoKey)).status, 400, 'pets never get one');
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help', memberId: s.pet.id }, s.wallKey)).status, 400, 'pets never give one');
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help' }, s.wallKey)).status, 400, "a wall must say who's giving");
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help', memberId: s.alex.id }, s.leoKey)).status, 403, "a kid's device gives only as the kid");
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'kindness', memberId: s.leo.id }, s.wallKey)).status, 201);
});

test("bonus points: only from a grown-up's device, into the points ledger, with no push", async () => {
  const s = await setup();
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'teamwork', points: 10 }, s.leoKey)).status, 403);
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'teamwork', points: 10, memberId: s.leo.id }, s.wallKey)).status, 403);
  // A grown-up's everyday phone is a grown-up's device, so say what it's missing: full access.
  const everyday = await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'teamwork', points: 10 }, await s.device("Alex's everyday phone", 'display', 'grownup', s.alex.id));
  assert.equal(everyday.status, 403);
  assert.equal(everyday.body.error, "Bonus points need a grown-up's device with full access.");
  const r = await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'teamwork', points: 10 }, s.alexKey);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.post.kudos.points, 10);
  const points = (await s.send('GET', `/api/members/${s.maya.id}/points`)).body;
  assert.equal(points.balance, 10);
  assert.equal(points.entries[0].reason, 'bonus');
  const pushes = await s.sql("SELECT * FROM notifications WHERE body LIKE '%bonus%' OR title LIKE '%bonus%'");
  assert.equal(pushes.results.length, 0, 'kudos never notify');
});

test("parents' moderation applies: paused posting, removal, and people left out of Newscast", async () => {
  const s = await setup();
  await s.send('PATCH', '/api/settings', { newscastPostingPaused: [s.leo.id] });
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help' }, s.leoKey)).status, 403);
  await s.send('PATCH', '/api/settings', { newscastPostingPaused: [] });
  const r = await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'laugh' }, s.leoKey);
  assert.equal((await s.send('DELETE', `/api/newscast/posts/${r.body.post.id}`)).status, 200);
  const removed = (await s.send('GET', '/api/newscast', undefined, s.wallKey)).body.items.find((i: any) => i.key === r.body.key);
  assert.equal(removed, undefined, 'a removed one is gone for everyone but its author and parents');
  const again = await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'proud' }, s.leoKey);
  await s.send('PATCH', '/api/settings', { newscastNotFeatured: [s.maya.id] });
  assert.equal((await s.send('GET', '/api/newscast', undefined, s.wallKey)).body.items.find((i: any) => i.key === again.body.key), undefined);
});

test('turned off with Newscast', async () => {
  const s = await setup();
  const { features } = (await s.send('GET', '/api/settings')).body;
  await s.send('PATCH', '/api/settings', { features: { ...features, newscast: false } });
  assert.equal((await s.send('POST', '/api/newscast/kudos', { to: s.maya.id, kudo: 'help' }, s.leoKey)).status, 404);
});
