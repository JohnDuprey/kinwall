// Reward stock: how many are left for the whole family. Getting one takes one, a waiting request
// holds one, "not this time" and taking a request back return it, and none can go below zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS);
  const env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as Env;
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, env);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6' })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#5B8DEF' })).json;
  for (const m of [maya, leo]) await req('/api/points/awards', 'POST', { memberId: m.id, points: 300 });
  const key = async (owner: string) => {
    const k = (await req('/api/keys', 'POST', { name: `k-${owner}`, scope: 'display' })).json;
    assert.equal((await req(`/api/keys/${k.id}`, 'PATCH', { owner })).status, 200);
    return k.key as string;
  };
  return { req, maya, leo, key };
}
const stockOf = async (req: Awaited<ReturnType<typeof setup>>['req'], id: string) => (await req('/api/rewards')).json.find((r: any) => r.id === id).stock;

test('reward stock: none set means no limit; each one gotten takes one until all are gone', async () => {
  const { req, maya, leo, key } = await setup();
  const plain = (await req('/api/rewards', 'POST', { title: 'Movie night', cost: 10, needsApproval: false })).json;
  assert.equal(plain.stock, null);
  const kit = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, stock: 2, needsApproval: false })).json;
  assert.equal(kit.stock, 2);
  assert.equal((await req('/api/rewards', 'POST', { title: 'Bad', cost: 1, stock: -1 })).status, 400);
  const [m, l] = [await key(maya.id), await key(leo.id)];
  assert.equal((await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: maya.id }, m)).status, 201);
  assert.equal(await stockOf(req, kit.id), 1);
  assert.equal((await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: leo.id }, l)).status, 201);
  assert.equal(await stockOf(req, kit.id), 0);
  const gone = await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: maya.id }, m);
  assert.equal(gone.status, 409);
  assert.match(gone.json.error, /All gone/);
  // A grown-up adds more.
  assert.equal((await req(`/api/rewards/${kit.id}`, 'PATCH', { stock: 1 })).json.stock, 1);
  assert.equal((await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: maya.id }, m)).status, 201);
  assert.equal((await req(`/api/rewards/${plain.id}/redeem`, 'POST', { memberId: maya.id }, m)).status, 201);
  assert.equal(await stockOf(req, plain.id), null);
});

test('reward stock: a waiting request holds one; declining or taking it back returns it, once', async () => {
  const { req, maya, leo, key } = await setup();
  const kit = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, stock: 1 })).json; // needs an OK
  const [m, l] = [await key(maya.id), await key(leo.id)];
  const asked = (await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: maya.id }, m)).json.redemption;
  assert.equal(asked.status, 'pending');
  assert.equal(await stockOf(req, kit.id), 0);
  assert.equal((await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: leo.id }, l)).status, 409); // Maya's holds the last one
  assert.equal((await req(`/api/rewards/redemptions/${asked.id}/cancel`, 'POST', undefined, m)).status, 200);
  assert.equal(await stockOf(req, kit.id), 1);
  assert.equal((await req(`/api/rewards/redemptions/${asked.id}/cancel`, 'POST', undefined, m)).status, 404);
  assert.equal(await stockOf(req, kit.id), 1);
  const leos = (await req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: leo.id }, l)).json.redemption;
  assert.equal(await stockOf(req, kit.id), 0);
  assert.equal((await req(`/api/rewards/redemptions/${leos.id}/decline`, 'POST', { note: 'Not today' })).status, 200);
  assert.equal(await stockOf(req, kit.id), 1);
  assert.equal((await req(`/api/rewards/redemptions/${leos.id}/decline`, 'POST', {})).status, 409);
  assert.equal(await stockOf(req, kit.id), 1);
});

test('reward stock: two at once for the last one, only one gets it', async () => {
  const { req, maya, leo, key } = await setup();
  const kit = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, stock: 1, needsApproval: false })).json;
  const [m, l] = [await key(maya.id), await key(leo.id)];
  const results = await Promise.all([req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: maya.id }, m), req(`/api/rewards/${kit.id}/redeem`, 'POST', { memberId: leo.id }, l)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(await stockOf(req, kit.id), 0);
});

test('reward stock: an export from before stock leaves a reward here alone; a newer one restores it', async () => {
  const { req } = await setup();
  const kit = (await req('/api/rewards', 'POST', { title: 'Art kit', cost: 40, stock: 3 })).json;
  const file = (await req('/api/export')).json;
  assert.equal(file.rewards.find((r: any) => r.id === kit.id).stock, 3);
  const old = { ...file, rewards: file.rewards.map(({ stock, ...r }: any) => r) };
  await req(`/api/rewards/${kit.id}`, 'PATCH', { stock: 5 });
  assert.equal((await req('/api/import', 'POST', old)).status, 200);
  assert.equal(await stockOf(req, kit.id), 5);
  assert.equal((await req('/api/import', 'POST', file)).status, 200);
  assert.equal(await stockOf(req, kit.id), 3);
});
