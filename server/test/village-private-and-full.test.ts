// A trip only some of the family can see is never shared, and storage limits hold when everything is full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptInvites } from './village-accept.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createInvite, redeem, signMessage, flushVillage } from '../src/village.ts';
import { decrypt } from '../src/crypto.ts';

const KEY = 'final_village_fake_admin';
const peers = new Map<string, any>();
const offline = new Set<string>();
const deliveries: { to: string; msg: any }[] = [];
let gate: { origin: string; path: string; wait: Promise<void> } | null = null;
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (!peers.has(u.origin) || offline.has(u.origin)) return new Response('{}', { status: 503 });
  if (u.pathname === '/api/village/inbox') deliveries.push({ to: u.origin, msg: JSON.parse(init.body) });
  const p = peers.get(u.origin);
  const res = await p.app.request(u.pathname + u.search, init, p.env);
  if (gate && gate.origin === u.origin && gate.path === u.pathname) { const g = gate; gate = null; await g.wait; }
  return res;
}) as typeof fetch;

let seq = 0;
async function family() {
  const origin = `http://localhost:${19700 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, extra: any = {}) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const f = { origin, db, env, app, send }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name: `Family at ${new URL(origin).host}` }); // the name other families see, confirmed
  await send('POST', '/api/calendars', { kind: 'local', name: 'Home' });
  return f;
}
const settle = () => new Promise((r) => setTimeout(r, 120));
async function link(a: any, b: any) {
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite }); assert.equal(j.status, 201);
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/accept`)).status, 200);
  return { onA: row.id, onB: j.body.id };
}
async function token(a: any, b: any) { const r = await a.db.prepare('SELECT id,their_token FROM village_links WHERE url=?').bind(b.origin).first(); return decrypt(a.env, r.their_token, `village:${r.id}`); }
async function inbox(to: any, from: any, m: any) { const r = await to.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await token(from, to)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(await signMessage(from.env, m)) }, to.env); return r.status; }
async function group(hub: any, ...linkIds: string[]) { const g = (await hub.send('POST', '/api/village/groups', { name: 'Family', color: '#336699' })).body; for (const id of linkIds) await hub.send('PUT', `/api/village/groups/${g.id}/families/${id}`); await settle(); return g; }
const stamp = () => new Date().toISOString();
const ev = () => ({ id: crypto.randomUUID(), title: 'Picnic', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false, location: null });
const fam = (f: any) => ({ url: f.origin, name: 'Our Family' });
async function flushAll(...fs: any[]) { for (let i = 0; i < 3; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); f.db.prepare("UPDATE village_revocations SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }

// Three-family hub setup: H hosts a group with B, C and M; B is also directly linked to M.
async function hubWithFour() {
  const h = await family(), b = await family(), c = await family(), m = await family();
  const hb = await link(h, b), hc = await link(h, c), hm = await link(h, m), bm = await link(b, m);
  const g = await group(h, hb.onA, hc.onA, hm.onA);
  return { h, b, c, m, hb, hc, hm, bm, g };
}

const shared = (f: any, tripId: string) => f.db.prepare("SELECT count(*) n FROM village_events WHERE event_id = ? AND kind = 'trip'").bind(tripId).first().n;
async function sharedTrip(a: any, g: any, title = 'Family outing') {
  let t = (await a.send('POST', '/api/trips', { title, startDate: '2027-07-10', endDate: '2027-07-17' })).body;
  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  return (await a.send('GET', `/api/trips/${t.id}`)).body;
}

test('private trips: a trip made private while its group waits is never sent after Stay', async () => {
  const { h, b, m, bm, g } = await hubWithFour();
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  const t = await sharedTrip(b, g);
  const edit = await b.send('PATCH', `/api/trips/${t.id}`, { audience: 'grownups', title: 'Private surprise', revision: t.revision });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.audience, 'grownups');
  assert.equal(shared(b, t.id), 0, 'making it private stops sharing it');
  deliveries.length = 0;
  assert.equal((await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'stay' })).status, 200);
  await flushAll(b, h);
  assert.equal(deliveries.filter((d) => d.to === h.origin && d.msg.trip?.title === 'Private surprise').length, 0);
});

test('private trips: making a shared trip private takes it back from the other families', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const t = await sharedTrip(a, g);
  await flushAll(a, b); await acceptInvites(b); await flushAll(a, b);
  assert.ok((await b.send('GET', '/api/trips')).body.some((x: any) => x.title === 'Family outing'), 'setup: B has the copy');
  deliveries.length = 0;
  const edit = await a.send('PATCH', `/api/trips/${t.id}`, { audience: 'grownups', title: 'Just us', revision: t.revision });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.village ?? null, null);
  await flushAll(a, b);
  assert.ok(!(await b.send('GET', '/api/trips')).body.some((x: any) => ['Family outing', 'Just us'].includes(x.title)), "gone from B's Trips");
  assert.ok(!JSON.stringify(deliveries).includes('Just us'), 'the new title never left');
});

test('private trips: a queued trip message is not delivered once the trip is private, whoever changed it', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  let t = await sharedTrip(a, g);
  await flushAll(a, b); await acceptInvites(b); await flushAll(a, b);
  offline.add(b.origin);
  t = (await a.send('PATCH', `/api/trips/${t.id}`, { title: 'Secret plan', revision: t.revision })).body;
  assert.ok(a.db.prepare("SELECT count(*) n FROM village_outbox WHERE mtype = 'trip'").first().n >= 1, 'setup: queued');
  a.db.prepare("UPDATE trips SET data = json_set(data, '$.audience', 'grownups') WHERE id = ?").bind(t.id).run(); // a writer that skipped the route
  offline.delete(b.origin);
  deliveries.length = 0;
  await flushAll(a, b);
  assert.ok(!JSON.stringify(deliveries).includes('Secret plan'));
});

test('private trips: restoring a backup that makes a shared trip private stops sharing it', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const t = await sharedTrip(a, g);
  await flushAll(a, b); await acceptInvites(b); await flushAll(a, b);
  const backup = (await a.send('GET', '/api/export')).body;
  const trip = backup.trips.find((x: any) => x.id === t.id);
  trip.audience = 'grownups'; trip.title = 'Restored secret';
  assert.equal((await a.send('POST', '/api/import', backup)).status, 200);
  assert.equal(shared(a, t.id), 0);
  deliveries.length = 0;
  await flushAll(a, b);
  assert.ok(!(await b.send('GET', '/api/trips')).body.some((x: any) => x.title === 'Family outing'), "gone from B's Trips");
  assert.ok(!JSON.stringify(deliveries).includes('Restored secret'));
});

const rows = (f: any, sql = 'SELECT count(*) n FROM village_outbox', ...v: any[]) => f.db.prepare(sql).bind(...v).first().n;
const limit = (f: any, name: string, n: number) => f.db.prepare('UPDATE village_limits SET maximum = ? WHERE name = ?').bind(n, name).run();

test('full queue: the total holds when the new message\'s group has nothing older to give', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  offline.add(b.origin);
  limit(a, 'outbox_total', 2);
  for (let i = 0; i < 3; i++) await group(a, ab.onA);
  assert.equal(rows(a), 2);
  offline.delete(b.origin);
});

test('full queue: the byte total holds for a new message and for one that grows when it replaces an older one', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g1 = await group(a, ab.onA);
  offline.add(b.origin);
  const t = await sharedTrip(a, g1, 'Lake');
  const before = rows(a, "SELECT count(*) n FROM village_outbox WHERE group_id = ?", g1.id);
  const bytes = () => rows(a, 'SELECT coalesce(sum(length(CAST(message AS BLOB))), 0) n FROM village_outbox');
  limit(a, 'outbox_bytes_total', bytes());
  // A new group's announcement doesn't fit, and nothing older in its group can go.
  await group(a, ab.onA);
  assert.ok(bytes() <= rows(a, "SELECT maximum n FROM village_limits WHERE name = 'outbox_bytes_total'"));
  assert.equal(rows(a, "SELECT count(*) n FROM village_outbox WHERE group_id = ?", g1.id), before, "the first group's messages stay");
  // The queued trip grows when renamed: it no longer fits, so it goes; the rename itself is saved.
  const edit = await a.send('PATCH', `/api/trips/${t.id}`, { title: 'Lake '.repeat(39), revision: t.revision });
  assert.equal(edit.status, 200);
  assert.ok(bytes() <= rows(a, "SELECT maximum n FROM village_limits WHERE name = 'outbox_bytes_total'"));
  offline.delete(b.origin);
});

test('full queue: a removal notice is kept at a full queue', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const t = await sharedTrip(a, g, 'Lake');
  await flushAll(a, b);
  offline.add(b.origin);
  await group(a, ab.onA); // something queued
  limit(a, 'outbox_total', rows(a));
  assert.equal((await a.send('DELETE', `/api/trips/${t.id}/village`)).status, 200);
  assert.equal(rows(a, "SELECT count(*) n FROM village_outbox WHERE mtype = 'trip.removed'"), 1);
  offline.delete(b.origin);
});

test('kept markers: they have a ceiling across relinking; taking back something stored still lands', async () => {
  const a = await family(), b = await family();
  for (const name of ['seen_total', 'seen_link', 'seen_link_origin', 'seen_rows']) limit(a, name, 2);
  for (let cycle = 0; cycle < 2; cycle++) {
    const ab = await link(a, b);
    const g = await group(a, ab.onA);
    for (let i = 0; i < 2; i++) assert.equal(await inbox(a, b, { type: 'event.removed', groupId: g.id, eventId: crypto.randomUUID(), family: fam(b) }), cycle === 0 ? 200 : 429);
    if (cycle === 1) {
      // New shares wait too, but nothing stored here is stuck: there's nothing new to take back.
      assert.equal(await inbox(a, b, { type: 'event', groupId: g.id, family: fam(b), updatedAt: stamp(), event: ev() }), 429);
    }
    assert.equal((await a.send('DELETE', `/api/village/links/${ab.onA}`)).status, 200);
    await flushAll(a, b);
  }
  assert.equal(rows(a, 'SELECT count(*) n FROM village_seen'), 2, 'no more markers than the ceiling');
});

test('kept markers: at the marker ceiling, a stored share can still be taken back', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const e = ev();
  assert.equal(await inbox(a, b, { type: 'event', groupId: g.id, family: fam(b), updatedAt: stamp(), event: e }), 200);
  assert.equal(await inbox(a, b, { type: 'event.removed', groupId: g.id, eventId: crypto.randomUUID(), family: fam(b) }), 200);
  limit(a, 'seen_rows', rows(a, 'SELECT count(*) n FROM village_seen'));
  assert.equal(await inbox(a, b, { type: 'event.removed', groupId: g.id, eventId: crypto.randomUUID(), family: fam(b) }), 429, 'an unknown id needs room');
  assert.equal(await inbox(a, b, { type: 'event.removed', groupId: g.id, eventId: e.id, family: fam(b) }), 200);
  assert.equal(rows(a, 'SELECT count(*) n FROM village_events WHERE owner = ?', b.origin), 0);
});

test('backup: what we added to a shared copy carries nothing worked out from their plan', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  let t = (await a.send('POST', '/api/trips', { title: 'Lake week', startDate: day(-7), endDate: day(7) })).body;
  t = (await a.send('POST', `/api/trips/${t.id}/stops`, { label: 'Cabin', town: 'Lake town', timezone: 'Pacific/Honolulu', arriveDate: day(-7), leaveDate: day(7), revision: t.revision })).body;
  await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await flushAll(a); await acceptInvites(b); await flushAll(b, a);
  let copy = (await b.send('GET', '/api/trips')).body.find((x: any) => x.title === 'Lake week');
  copy = (await b.send('POST', `/api/trips/${copy.id}/items`, { kind: 'activity', title: 'Picnic', date: day(0), revision: copy.revision })).body;
  const backup = (await b.send('GET', '/api/export')).body.trips.find((x: any) => x.id === copy.id);
  assert.deepEqual([backup.stops.length, backup.counts.stops, backup.counts.planned, backup.travelDay ?? null], [0, 0, 1, null]);
  assert.ok(!JSON.stringify(backup).includes('Pacific/Honolulu'));
  // Our own trip that the other family added to: their entry isn't counted either.
  let mine = (await b.send('POST', '/api/trips', { title: 'Our week', startDate: day(1), endDate: day(3) })).body;
  const g2 = await group(b, (await b.send('GET', '/api/village')).body.links[0].id);
  await b.send('PUT', `/api/trips/${mine.id}/village`, { groupId: g2.id });
  await flushAll(b); await acceptInvites(a); await flushAll(a, b);
  const onA = (await a.send('GET', '/api/trips')).body.find((x: any) => x.title === 'Our week');
  await a.send('POST', `/api/trips/${onA.id}/items`, { kind: 'activity', title: 'Their hike', date: day(2), revision: onA.revision });
  await flushAll(a, b);
  mine = (await b.send('GET', `/api/trips/${mine.id}`)).body;
  assert.ok(mine.items.some((i: any) => i.title === 'Their hike'), 'setup: their entry is on our trip');
  const ours = (await b.send('GET', '/api/export')).body.trips.find((x: any) => x.id === mine.id);
  assert.deepEqual([ours.items.length, ours.counts.planned], [0, 0]);
});

test('while a group waits, a hub signing as itself cannot remove another family\'s event or comment', async () => {
  const { h, b, c, bm, g } = await hubWithFour();
  const e = ev();
  await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: e });
  const commentId = crypto.randomUUID();
  await inbox(h, c, { type: 'comment', groupId: g.id, eventId: e.id, eventFamily: c.origin, family: fam(c), comment: { id: commentId, author: 'Sam', body: 'Bring snacks', createdAt: stamp() } });
  await flushAll(h);
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  const row = b.db.prepare('SELECT event_id FROM village_events WHERE owner = ?').bind(c.origin).first();
  assert.equal(await inbox(b, h, { type: 'event.removed', groupId: g.id, eventId: e.id, family: fam(h) }), 200);
  assert.equal(await inbox(b, h, { type: 'comment.removed', groupId: g.id, eventId: e.id, eventFamily: c.origin, commentId, family: fam(h) }), 200);
  assert.ok(b.db.prepare('SELECT 1 FROM events WHERE id = ?').bind(row.event_id).first());
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_comments WHERE share_id = ?').bind(commentId).first().n, 1);
});
