// Blocking a family, choosing to stay in a group with it, and removing one: what's hidden, sent and kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptInvites } from './village-accept.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createInvite, parseInvite, redeem, signMessage, flushVillage } from '../src/village.ts';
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

test('a family unsharing while the group is hidden still takes effect after "stay"', async () => {
  const { h, b, c, m, bm, g } = await hubWithFour();
  const e = ev();
  assert.equal(await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: e }), 200);
  await flushAll(h);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(c.origin).first().n, 1, 'setup: B has C\'s event');
  assert.equal((await b.send('POST', `/api/village/links/${bm.onA}/block`)).status, 200);
  // While B's parent hasn't answered, C stops sharing.
  assert.equal(await inbox(h, c, { type: 'event.removed', groupId: g.id, family: fam(c), eventId: e.id }), 200);
  await flushAll(h);
  assert.equal((await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'stay' })).status, 200);
  const left = b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(c.origin).first().n;
  assert.equal(left, 0, 'C unshared it, but B still shows C\'s event after choosing stay');
});

test('what we shared just before a block, or while it waited, reaches the group after "stay"', async () => {
  const { h, b, c, m, bm, g } = await hubWithFour();
  const cal = b.db.prepare("SELECT id FROM calendars WHERE kind = 'local' LIMIT 1").first().id;
  const mine = async (title: string) => { const e = (await b.send('POST', '/api/events', { calendarId: cal, title, start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false, memberIds: [] })).body; assert.equal((await b.send('PUT', `/api/events/${e.id}/village`, { groupId: g.id })).status, 200); return e; };
  const onH = (title: string) => h.db.prepare('SELECT count(*) n FROM events e JOIN village_events v ON v.event_id = e.id WHERE v.owner = ? AND e.title = ?').bind(b.origin, title).first().n;
  assert.equal(await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: ev() }), 200);
  await flushAll(h);
  const theirs = b.db.prepare('SELECT event_id FROM village_events WHERE owner = ?').bind(c.origin).first().event_id;
  offline.add(h.origin);
  await mine('Queued before the block');
  assert.equal((await b.send('POST', `/api/events/${theirs}/village/comments`, { body: 'We can bring drinks' })).status, 201);
  assert.equal((await b.send('POST', `/api/village/links/${bm.onA}/block`)).status, 200);
  await mine('Shared while waiting');
  const gone = await mine('Unshared while waiting');
  assert.equal((await b.send('DELETE', `/api/events/${gone.id}/village`)).status, 200);
  offline.delete(h.origin);
  await flushAll(b, h);
  assert.equal(onH('Queued before the block'), 0, 'held back while the parent decides');
  assert.equal((await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'stay' })).status, 200);
  await flushAll(b, h);
  assert.equal(onH('Queued before the block'), 1);
  assert.equal(onH('Shared while waiting'), 1);
  assert.equal(onH('Unshared while waiting'), 0, 'taken back: never sent');
  assert.equal(h.db.prepare("SELECT count(*) n FROM village_comments WHERE family = ? AND body = 'We can bring drinks'").bind(b.origin).first().n, 1);
});

test('a hidden group\'s comments are not readable through GET /api/events/{id}/village', async () => {
  const { h, b, c, bm, g } = await hubWithFour();
  const e = ev();
  await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: e }); await flushAll(h);
  await inbox(h, c, { type: 'comment', groupId: g.id, eventId: e.id, eventFamily: c.origin, family: fam(c), comment: { id: crypto.randomUUID(), author: 'Sam', body: 'Bring snacks', createdAt: stamp() } }); await flushAll(h);
  const local = b.db.prepare('SELECT event_id FROM village_events WHERE owner=?').bind(c.origin).first();
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  assert.equal((await b.send('GET', `/api/events/${local.event_id}`)).status, 404, 'event itself is hidden');
  const side = await b.send('GET', `/api/events/${local.event_id}/village`);
  assert.ok(side.status === 404 || side.body.comments.length === 0, `hidden group's comments readable: ${JSON.stringify(side.body?.comments)}`);
});

test('while a group waits on the block question, its answers and comments stay hidden and closed', async () => {
  const { h, b, c, m, bm, g } = await hubWithFour();
  const cal = b.db.prepare("SELECT id FROM calendars WHERE kind = 'local' LIMIT 1").first().id;
  const ours = (await b.send('POST', '/api/events', { calendarId: cal, title: 'Our party', start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false, memberIds: [] })).body;
  await b.send('PUT', `/api/events/${ours.id}/village`, { groupId: g.id }); await flushAll(b, h);
  const wire = b.db.prepare('SELECT share_id FROM village_events WHERE event_id=?').bind(ours.id).first().share_id;
  await inbox(h, c, { type: 'comment', groupId: g.id, eventId: wire, eventFamily: b.origin, family: fam(c), comment: { id: crypto.randomUUID(), author: 'Sam', body: 'Bring snacks', createdAt: stamp() } }); await flushAll(h);
  let t = (await b.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17' })).body;
  await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id }); await flushAll(b, h); await acceptInvites(h, c, m); await flushAll(h, c, m, b, h);
  const tripWire = b.db.prepare('SELECT share_id FROM village_events WHERE event_id=?').bind(t.id).first().share_id;
  await inbox(h, c, { type: 'comment', groupId: g.id, eventId: tripWire, eventFamily: b.origin, family: fam(c), comment: { id: crypto.randomUUID(), author: 'Sam', body: 'Count us in', createdAt: stamp() } }); await flushAll(h);
  assert.equal((await b.send('GET', `/api/events/${ours.id}/village`)).body.comments.length, 1, 'setup: C commented on our event');
  assert.equal((await b.send('GET', `/api/trips/${t.id}/village`)).body.comments.length, 1, 'setup: C commented on our trip');
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  const side = await b.send('GET', `/api/events/${ours.id}/village`);
  assert.equal(side.status, 200);
  assert.equal(side.body.shared.group.id, g.id, 'our share still shows, so we can stop sharing');
  assert.deepEqual([side.body.comments, side.body.rsvps], [[], []]);
  assert.deepEqual((await b.send('GET', `/api/trips/${t.id}/village`)).body.comments, []);
  assert.equal((await b.send('POST', `/api/events/${ours.id}/village/comments`, { body: 'Hello?' })).status, 404);
  assert.equal((await b.send('PUT', `/api/events/${ours.id}/village/rsvp`, { answer: 'yes' })).status, 404);
  assert.equal((await b.send('POST', `/api/trips/${t.id}/village/comments`, { body: 'Hello?' })).status, 404);
  assert.equal((await b.send('PUT', `/api/trips/${t.id}/village/rsvp`, { answer: 'yes' })).status, 404);
  assert.equal((await b.send('DELETE', `/api/events/${ours.id}/village`)).status, 200, 'stopping sharing still works');
  await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'stay' });
  assert.equal((await b.send('GET', `/api/trips/${t.id}/village`)).body.comments.length, 1, 'back after choosing stay');
});

test('removing a block lets that family back into groups another family runs', async () => {
  const { h, b, c, m, bm, g } = await hubWithFour();
  const cal = b.db.prepare("SELECT id FROM calendars WHERE kind = 'local' LIMIT 1").first().id;
  assert.equal((await b.send('POST', `/api/village/links/${bm.onA}/block`)).status, 200);
  const ours = (await b.send('POST', '/api/events', { calendarId: cal, title: 'Shared while waiting', start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false, memberIds: [] })).body;
  assert.equal((await b.send('PUT', `/api/events/${ours.id}/village`, { groupId: g.id })).status, 200);
  assert.equal((await b.send('DELETE', `/api/village/links/${bm.onA}`)).status, 200);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_group_blocks').first().n, 0, 'no group waits on a question any more');
  await flushAll(b, h);
  assert.equal(h.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(b.origin).first().n, 1, 'what we held back is sent');
  assert.equal(await inbox(h, m, { type: 'event', groupId: g.id, family: fam(m), updatedAt: stamp(), event: ev() }), 200);
  await flushAll(h);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n, 1, 'their new shares show again');
  void c;
});

test('a busy group at the queue total never pushes out another group\'s unsent shares', async () => {
  const a = await family(), b = await family(), c = await family();
  const ab = await link(a, b), ac = await link(a, c);
  const g1 = await group(a, ab.onA), g2 = await group(a, ac.onA);
  const cal = a.db.prepare("SELECT id FROM calendars WHERE kind = 'local' LIMIT 1").first().id;
  const share = async (g: any, title: string) => { const e = (await a.send('POST', '/api/events', { calendarId: cal, title, start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false, memberIds: [] })).body; await a.send('PUT', `/api/events/${e.id}/village`, { groupId: g.id }); };
  offline.add(b.origin); offline.add(c.origin);
  a.db.prepare("UPDATE village_limits SET maximum = 4 WHERE name = 'outbox_total'").run();
  await share(g1, 'Scouts picnic'); await share(g1, 'Scouts hike');
  for (let i = 0; i < 6; i++) await share(g2, `Class party ${i}`);
  const queued = (l: string) => a.db.prepare("SELECT count(*) n FROM village_outbox WHERE link_id = ? AND mtype = 'event'").bind(l).first().n;
  assert.equal(queued(ab.onA), 2, "the quiet group's shares are still waiting");
  assert.ok(a.db.prepare('SELECT count(*) n FROM village_outbox').first().n <= 4, 'the total holds');
  offline.clear();
});

test('one invite redeemed concurrently by two origins makes one link', async () => {
  const a = await family();
  const code = parseInvite((await createInvite(a.env)).invite)!.code;
  const r = await Promise.all([1, 2].map((i) => redeem(a.env, { code, url: `http://localhost:${29000 + i}`, name: 'Our Family', replyCode: 'ABCDE-FGHJK-MNPQR-STUVW' }, `10.0.0.${i}`)));
  assert.equal(r.filter((x) => x.status === 200).length, 1);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_links').first().n, 1);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_tokens').first().n, 1);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_guard').first().n, 0);
});

test('a family already linked that uses a new invite hears so', async () => {
  const a = await family(), b = await family();
  await link(a, b);
  const code = parseInvite((await createInvite(a.env)).invite)!.code;
  const r = await redeem(a.env, { code, url: b.origin, name: 'Our Family', replyCode: 'ABCDE-FGHJK-MNPQR-STUVW' }, '10.0.0.9');
  assert.deepEqual([r.status, r.body.error], [409, "You're already in each other's village."]);
});

test('a block while confirmation is in flight sticks, and the late peer is told', async () => {
  const a = await family(), b = await family();
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite });
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  let release!: () => void; gate = { origin: b.origin, path: '/api/village/redeem', wait: new Promise<void>((r) => (release = r)) };
  const pending = a.send('POST', `/api/village/links/${row.id}/accept`);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/block`)).status, 200);
  release();
  const res = await pending;
  assert.notEqual(res.status, 200);
  const after = a.db.prepare('SELECT status, their_token FROM village_links WHERE id=?').bind(row.id).first();
  assert.equal(after.status, 'blocked'); assert.equal(after.their_token, null);
  await flushAll(a);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_links WHERE id=?').bind(j.body.id).first().n, 0, 'B told via the sealed notice');
});

test('a blocked family in a NEW group from another hub hides that group too', async () => {
  const { h, b, m, bm } = await hubWithFour();
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  const h2 = await family(); const h2b = await link(h2, b); const h2m = await link(h2, m);
  const g2 = await group(h2, h2b.onA, h2m.onA);
  const blocks = (await b.send('GET', '/api/village')).body.blocks.filter((x: any) => x.groupId === g2.id);
  assert.equal(blocks.length, 1); assert.equal(blocks[0].choice, null);
  const e = ev();
  assert.equal(await inbox(h2, m, { type: 'event', groupId: g2.id, family: fam(m), updatedAt: stamp(), event: e }), 200);
  await flushAll(h2);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(m.origin).first().n, 0);
  void h;
});

test('removing an offline member cancels queued content, including rows queued before the upgrade', async () => {
  const a = await family(), b = await family(); const ab = await link(a, b); const g = await group(a, ab.onA);
  offline.add(b.origin);
  const local = (await a.send('POST', '/api/events', { title: 'Secret party', start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false })).body;
  assert.equal((await a.send('PUT', `/api/events/${local.id}/village`, { groupId: g.id })).status, 200);
  // An old-format row, as 0199 left it (no delivery key or group column).
  a.db.prepare('INSERT INTO village_outbox (id, link_id, message, next_at, created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(), ab.onA, JSON.stringify({ type: 'event', groupId: g.id, family: fam(a), updatedAt: stamp(), event: { ...ev(), title: 'Old queued secret' } }), stamp(), stamp()).run();
  assert.ok(a.db.prepare('SELECT count(*) n FROM village_outbox WHERE link_id=?').bind(ab.onA).first().n >= 2);
  assert.equal((await a.send('DELETE', `/api/village/groups/${g.id}/families/${ab.onA}`)).status, 200);
  offline.delete(b.origin); deliveries.length = 0;
  await flushAll(a);
  const leaked = deliveries.filter((d) => d.to === b.origin && /secret/i.test(JSON.stringify(d.msg)));
  assert.equal(leaked.length, 0, `delivered after removal: ${leaked.map((d) => d.msg.event?.title)}`);
});

test('turning stays off after a queued trip snapshot never delivers the stays', async () => {
  const a = await family(), b = await family(); const ab = await link(a, b); const g = await group(a, ab.onA);
  let t = (await a.send('POST', '/api/trips', { title: 'Lake week', startDate: '2027-06-01', endDate: '2027-06-03' })).body;
  const add = async (kind: string, body: any) => { const r = await a.send('POST', `/api/trips/${t.id}/${kind}`, { ...body, revision: t.revision }); assert.ok(r.status < 300, JSON.stringify(r.body)); t = r.body; };
  await add('stay-groups', { label: 'Where', checkIn: '2027-06-01', checkOut: '2027-06-03' });
  await add('stays', { groupId: t.stayGroups[0].id, name: 'Seaside Inn', town: 'Lakeside', kind: 'hotel' });
  t = (await a.send('POST', `/api/trips/${t.id}/stay-groups/${t.stayGroups[0].id}/choose`, { optionId: t.stayGroups[0].options[0].id, revision: t.revision })).body;
  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: true })).status, 200);
  await flushAll(a, b); await acceptInvites(b); await flushAll(b, a);
  offline.add(b.origin);
  t = (await a.send('PATCH', `/api/trips/${t.id}`, { title: 'Lake week!', revision: (await a.send('GET', `/api/trips/${t.id}`)).body.revision })).body;
  const queued = a.db.prepare("SELECT message FROM village_outbox WHERE json_extract(message,'$.type')='trip'").all().results;
  assert.ok(queued.some((r: any) => JSON.parse(r.message).trip.stays.length), 'setup: a snapshot with stays is queued');
  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: false })).status, 200);
  offline.delete(b.origin); deliveries.length = 0;
  await flushAll(a);
  assert.ok(deliveries.some((d) => d.to === b.origin && d.msg.type === 'trip'), 'the trip is still delivered');
  assert.equal(deliveries.filter((d) => d.to === b.origin && d.msg.type === 'trip' && d.msg.trip?.stays?.length).length, 0);
});

test('removing an offline peer tells it once it returns, even after a restart', async () => {
  const a = await family(), b = await family(); const ab = await link(a, b);
  offline.add(b.origin);
  assert.equal((await a.send('DELETE', `/api/village/links/${ab.onA}`)).status, 200);
  await flushAll(a);
  offline.delete(b.origin);
  const restarted = { ...a.env }; // fresh env object: in-memory flush state gone, DB kept
  restarted.DB.prepare("UPDATE village_revocations SET next_at='2000-01-01T00:00:00.000Z'").run();
  await flushVillage(restarted);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_links WHERE id=?').bind(ab.onB).first().n, 0);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_revocations').first().n, 0);
});

test('a full replay fence does not stop a family\'s unshare', async () => {
  const h = await family(), b = await family(), c = await family(), x = await family();
  const hb = await link(h, b), hc = await link(h, c), xb = await link(x, b);
  const g = await group(h, hb.onA, hc.onA);
  const gx = await group(x, xb.onA); // X runs a group of its own
  const e = ev();
  await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: e }); await flushAll(h);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(c.origin).first().n, 1);
  // Scaled down: X fills B's total tombstone budget with removals of ids that never existed.
  b.db.prepare("UPDATE village_limits SET maximum=3 WHERE name='seen_total'").run();
  for (let i = 0; i < 3; i++) assert.equal(await inbox(b, x, { type: 'event.removed', groupId: gx.id, family: fam(x), eventId: crypto.randomUUID() }), 200);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_seen').first().n, 3, 'setup: X filled the fence');
  await inbox(h, c, { type: 'event.removed', groupId: g.id, family: fam(c), eventId: e.id });
  for (let i = 0; i < 2; i++) await flushAll(h);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(c.origin).first().n, 0, 'C unshared, but B still shows it (429 retried, then dropped)');
  // Removing X gives its room back; its markers stay, so nothing it took back can be replayed.
  assert.equal((await b.send('DELETE', `/api/village/links/${xb.onB}`)).status, 200);
  assert.equal(await inbox(b, h, { type: 'event', groupId: g.id, family: fam(h), updatedAt: stamp(), event: ev() }), 200);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(h.origin).first().n, 1, 'an honest new share lands again');
  assert.ok(b.db.prepare('SELECT count(*) n FROM village_seen WHERE link_id=?').bind(xb.onB).first().n >= 3, "X's markers are kept");
});

test('a share taken back stays back when replayed, after its link is removed and after relinking', async () => {
  const h = await family(), b = await family(), c = await family();
  const hb = await link(h, b), hc = await link(h, c);
  const g = await group(h, hb.onA, hc.onA);
  const e = ev();
  await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: e }); await flushAll(h);
  const captured = deliveries.filter((d) => d.to === b.origin && d.msg.type === 'event' && d.msg.event?.id === e.id).at(-1)!.msg;
  await inbox(h, c, { type: 'event.removed', groupId: g.id, family: fam(c), eventId: e.id }); await flushAll(h);
  const fromC = () => b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(c.origin).first().n;
  assert.equal(fromC(), 0);
  const replay = async () => (await b.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await token(h, b)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(captured) }, b.env)).status;
  assert.equal(await replay(), 200);
  assert.equal(fromC(), 0, 'refused while linked');
  // B removes H: the group goes, H's markers stop counting against B's room, but they're kept.
  assert.equal((await b.send('DELETE', `/api/village/links/${hb.onB}`)).status, 200);
  assert.equal(b.db.prepare("SELECT count(*) n FROM village_counts WHERE scope LIKE 'sn_link%' || ?").bind(hb.onB).first().n, 0);
  assert.ok(b.db.prepare("SELECT count(*) n FROM village_seen WHERE key LIKE 'event:%'").first().n >= 1);
  // Linked again and back in the same group: the captured message still doesn't bring the event back.
  const again = await link(h, b);
  assert.equal((await h.send('PUT', `/api/village/groups/${g.id}/families/${again.onA}`)).status, 200);
  await flushAll(h);
  assert.ok(b.db.prepare('SELECT 1 FROM village_groups WHERE id=?').bind(g.id).first(), 'back in the group');
  await replay();
  assert.equal(fromC(), 0, 'refused after relinking');
});

test('limits reached: a parent can still remove, block, unshare and leave', async () => {
  const h = await family(), b = await family(), m = await family(); const hb = await link(h, b), hm = await link(h, m), bm = await link(b, m);
  const g = await group(h, hb.onA, hm.onA);
  const local = (await b.send('POST', '/api/events', { title: 'Ours', start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false })).body;
  await b.send('PUT', `/api/events/${local.id}/village`, { groupId: g.id }); await flushAll(b, h);
  for (const f of [b, h]) f.db.prepare('UPDATE village_limits SET maximum=1').run();
  assert.equal((await b.send('DELETE', `/api/events/${local.id}/village`)).status, 200);
  assert.equal((await b.send('POST', `/api/village/links/${bm.onA}/block`)).status, 200);
  assert.equal((await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'leave' })).status, 200);
  assert.equal(b.db.prepare('SELECT count(*) n FROM village_groups').first().n, 0);
  assert.equal((await h.send('DELETE', `/api/village/groups/${g.id}/families/${hm.onA}`)).status, 200);
});

test('migrations 0200-0207 on a database with existing Village rows', async () => {
  const { mkdtempSync, readdirSync, copyFileSync } = await import('node:fs');
  const dir = mkdtempSync('/tmp/kw-mig-');
  for (const f of readdirSync('./migrations')) if (f.endsWith('.sql') && f < '0200') copyFileSync(`./migrations/${f}`, `${dir}/${f}`);
  const db: any = openDb(':memory:'); applyMigrations(db, dir);
  const now = stamp();
  db.prepare("INSERT INTO village_links (id,url,name,status,created_at) VALUES ('l1','https://a.example','A','linked',?),('l2','https://b.example','B','blocked',?)").bind(now, now).run();
  db.prepare("INSERT INTO calendars (id,kind,name,color,config,writable,enabled,display_edit) VALUES ('cal1','village','G','#336699','{}',0,1,0)").run();
  db.prepare("INSERT INTO categories (id,name,color,keywords,sort,created_at) VALUES ('cat1','G','#336699','[]',99,?)").bind(now).run();
  db.prepare("INSERT INTO village_groups (id,hub,name,color,emoji,families,category_id,calendar_id,created_at) VALUES ('g1','l1','G','#336699',NULL,?, 'cat1','cal1',?)").bind(JSON.stringify([{ url: 'https://a.example', name: 'A' }, { url: 'https://b.example', name: 'B' }]), now).run();
  db.prepare("INSERT INTO events (id,calendar_id,external_id,title,start,end,all_day,member_ids,updated_at) VALUES ('e1','cal1','s1','T','2027-01-01T00:00:00Z','2027-01-01T01:00:00Z',0,'[]',?)").bind(now).run();
  db.prepare("INSERT INTO village_events (id,share_id,group_id,owner,event_id,updated_at) VALUES ('v1','s1','g1','https://b.example','e1',?)").bind(now).run();
  db.prepare("INSERT INTO village_outbox (id,link_id,message,next_at,created_at) VALUES ('o1','l1',?,?,?)").bind(JSON.stringify({ type: 'comment', groupId: 'g1', eventId: 's1' }), now, now).run();
  db.prepare("INSERT INTO village_seen (key,at) VALUES ('event:g1:x:y',?)").bind(now).run();
  applyMigrations(db, './migrations');
  assert.equal(db.prepare('SELECT count(*) n FROM village_events').first().n, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM village_outbox').first().n, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM village_seen').first().n, 1);
  // An existing row from an origin that is already blocked: does a harmless update now fail?
  let err = '';
  try { db.prepare("UPDATE village_events SET updated_at=? WHERE id='v1'").bind(stamp()).run(); } catch (e) { err = String(e); }
  assert.match(err, /membership changed/, 'expected: writes for a blocked origin are refused');
  // Deleting it (cleanup) still works.
  db.prepare("DELETE FROM village_events WHERE id='v1'").run();
  assert.equal(db.prepare('SELECT count(*) n FROM village_events').first().n, 0);
});

async function tripCopySetup() {
  const h = await family(), a = await family(), b = await family();
  const ha = await link(h, a), hb = await link(h, b);
  const g = await group(h, ha.onA, hb.onA);
  const t = (await b.send('POST', '/api/trips', { title: 'Lake week', emoji: '🏕️', location: 'Cabin area', dateNote: 'Mid June', status: 'ready', startDate: '2027-06-01', endDate: '2027-06-09' })).body;
  assert.equal((await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  await flushAll(b, h, b, h); await acceptInvites(a, h); await flushAll(b, h, a, b, h);
  const copy = (await a.send('GET', '/api/trips')).body.find((v: any) => v.title === 'Lake week'); assert.ok(copy, 'setup: A has the copy');
  await a.send('POST', `/api/trips/${copy.id}/items`, { kind: 'activity', title: 'Our picnic', date: '2027-06-04', revision: copy.revision });
  await a.send('POST', `/api/trips/${copy.id}/village/comments`, { body: 'Count us in' });
  await flushAll(a, h, b);
  return { h, a, b, ha, hb, g, copy };
}
function plain(a: any, id: string) {
  const row = a.db.prepare('SELECT data FROM trips WHERE id=?').bind(id).first();
  assert.ok(row, 'A keeps its own copy (it added an entry)');
  const d = JSON.parse(row.data);
  assert.notEqual(d.title, 'Lake week'); assert.equal(d.location ?? null, null); assert.equal(d.emoji ?? null, null); assert.equal(d.dateNote ?? null, null);
  assert.equal(d.startDate, '2027-06-04'); assert.equal(d.endDate, '2027-06-04');
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_events WHERE event_id=?').bind(id).first().n, 0);
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_comments').first().n, 0, 'no comments left behind');
}

test('trip copy: hub removes the sharing family -> plain name, own entries only', async () => {
  const { h, a, hb, g, copy } = await tripCopySetup();
  assert.equal((await h.send('DELETE', `/api/village/groups/${g.id}/families/${hb.onA}`)).status, 200);
  await flushAll(h);
  plain(a, copy.id);
});

test('trip copy: our family leaves the group -> plain name, own entries only', async () => {
  const { a, g, copy } = await tripCopySetup();
  assert.equal((await a.send('DELETE', `/api/village/groups/${g.id}`)).status, 200);
  plain(a, copy.id);
});

test('trip copy: hub ends the group -> plain name, own entries only', async () => {
  const { h, a, g, copy } = await tripCopySetup();
  assert.equal((await h.send('DELETE', `/api/village/groups/${g.id}`)).status, 200);
  await flushAll(h);
  plain(a, copy.id);
});

test('removing the family that filled the replay fence does not reopen the village', async () => {
  const b = await family(), x = await family(), h = await family(), c = await family();
  const xb = await link(x, b); const hb = await link(h, b), hc = await link(h, c);
  const gx = await group(x, xb.onA); const g = await group(h, hb.onA, hc.onA);
  b.db.prepare("UPDATE village_limits SET maximum=3 WHERE name='seen_total'").run();
  for (let i = 0; i < 3; i++) await inbox(b, x, { type: 'event.removed', groupId: gx.id, family: fam(x), eventId: crypto.randomUUID() });
  assert.equal((await b.send('DELETE', `/api/village/links/${xb.onB}`)).status, 200);
  assert.equal(await inbox(b, h, { type: 'event', groupId: g.id, family: fam(h), updatedAt: stamp(), event: ev() }), 200, 'an honest new share is accepted again');
  void c;
});

test('notifications from a hidden group are not listed', async () => {
  const { h, b, c, m, bm, g } = await hubWithFour();
  const e = ev();
  await inbox(h, c, { type: 'event', groupId: g.id, family: fam(c), updatedAt: stamp(), event: { ...e, title: 'Secret hike' } }); await flushAll(h);
  await b.send('POST', `/api/village/links/${bm.onA}/block`);
  const notes = JSON.stringify((await b.send('GET', '/api/notifications')).body);
  assert.ok(!notes.includes('Secret hike'), 'a hidden group\'s share is still in the notification list');
  assert.ok(notes.includes('A blocked family is in a group'), 'the question for the parent stays');
  await b.send('PUT', `/api/village/groups/${g.id}/block-choice`, { family: m.origin, choice: 'stay' });
  assert.ok(JSON.stringify((await b.send('GET', '/api/notifications')).body).includes('Secret hike'), 'back after choosing stay');
});

test('after Remove, the removed family still gets what we share in a group another family runs', async () => {
  const h = await family(), a = await family(), b = await family();
  const ha = await link(h, a), hb = await link(h, b), ab = await link(a, b);
  const g = await group(h, ha.onA, hb.onA);
  assert.equal((await a.send('DELETE', `/api/village/links/${ab.onA}`)).status, 200);
  const local = (await a.send('POST', '/api/events', { title: 'Our party', start: '2027-02-01T18:00:00.000Z', end: '2027-02-01T20:00:00.000Z', allDay: false })).body;
  assert.equal((await a.send('PUT', `/api/events/${local.id}/village`, { groupId: g.id })).status, 200);
  await flushAll(a, h, a, h);
  const got = b.db.prepare('SELECT count(*) n FROM village_events WHERE owner=?').bind(a.origin).first().n;
  assert.equal(got, 1, 'B still receives it: the Remove dialog says so');
});
