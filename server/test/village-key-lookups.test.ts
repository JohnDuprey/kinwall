// A group's maker can list made-up family addresses in its roster and send messages in their names: each
// one makes us ask that address for its key (village.ts signedBy). A lookup that failed is remembered
// for a while and lookups in all are limited, so it can't make us fetch hosts over and over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';
import { decrypt } from '../src/crypto.ts';

const KEY = 'keys_fake_admin';
const peers = new Map<string, any>();
const asked: string[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (u.pathname === '/api/village/key' && !peers.has(u.origin)) asked.push(u.origin);
  if (!peers.has(u.origin)) return new Response('{}', { status: 503 });
  const p = peers.get(u.origin);
  return p.app.request(u.pathname + u.search, init, p.env);
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${20900 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const f = { origin, db, env, app, send }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { features: { ...features, village: true } });
  await send('PUT', '/api/village/name', { name });
  return f;
}
type F = Awaited<ReturnType<typeof family>>;
async function flush(...fs: F[]) { for (let i = 0; i < 3; i++) for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } }
async function tokenOf(from: F, to: F) { const r = from.db.prepare('SELECT id, their_token FROM village_links WHERE url = ?').bind(to.origin).first(); return decrypt(from.env, r.their_token, `village:${r.id}`); }
const inbox = async (to: F, from: F, msg: any) => (await to.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await tokenOf(from, to)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }, to.env)).status;

test('village keys: a made-up family is asked for its key once a while, and made-up families in all a bounded number of times', async () => {
  const h = await family('Hub Family'), a = await family('The Parkers');
  const j = await a.send('POST', '/api/village/join', { invite: (await h.send('POST', '/api/village/invites')).body.invite });
  const row = (await h.send('GET', '/api/village')).body.links.find((l: any) => l.url === a.origin);
  await h.send('POST', `/api/village/links/${row.id}/accept`);
  assert.equal(j.status, 201);
  const g = (await h.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699', emoji: '🛶' })).body;
  await h.send('PUT', `/api/village/groups/${g.id}/families/${row.id}`);
  await flush(h, a);
  const fakes = Array.from({ length: 100 }, (_, i) => `http://localhost:${29000 + i}`);
  const group = h.db.prepare('SELECT * FROM village_groups WHERE id = ?').bind(g.id).first();
  const families = [...JSON.parse(group.families), ...fakes.map((url, i) => ({ url, name: `Made up ${i}` }))];
  assert.equal(await inbox(a, h, { type: 'group', group: { id: g.id, name: 'Lake crew', color: '#336699', emoji: '🛶', families } }), 200);
  const said = (url: string) => ({ type: 'event.removed', groupId: g.id, family: { url, name: 'Made up' }, eventId: crypto.randomUUID(), sig: 'A'.repeat(86) });
  asked.length = 0;
  for (let i = 0; i < 5; i++) assert.equal(await inbox(a, h, said(fakes[0])), 503);
  assert.equal(asked.length, 1, 'the same made-up address is asked once');
  for (const url of fakes.slice(1)) await inbox(a, h, said(url));
  assert.ok(asked.length <= 60, `made-up addresses asked in an hour: ${asked.length}`);
  assert.ok(a.db.prepare("SELECT count(*) n FROM rate_limits WHERE key LIKE 'village-key-miss:%'").first().n <= 60, 'and what is remembered stays bounded');
});
