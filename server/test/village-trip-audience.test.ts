// Who's on a shared trip decides who gets its messages and who can answer. Made-up families in memory
// only; some messages are sent again or crafted with a family's own token and key.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage, signMessage } from '../src/village.ts';
import { decrypt } from '../src/crypto.ts';

const KEY = 'invites_fake_admin';
const peers = new Map<string, any>();
const wire: { to: string; msg: any; status: number }[] = [];
const offline = new Set<string>();
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (!peers.has(u.origin) || offline.has(u.origin)) return new Response('{}', { status: 503 });
  const p = peers.get(u.origin);
  const res = await p.app.request(u.pathname + u.search, init, p.env);
  if (u.pathname === '/api/village/inbox') wire.push({ to: u.origin, msg: JSON.parse(String(init.body)), status: res.status });
  return res;
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${20500 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, headers: Record<string, string> = {}) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const f = { origin, db, env, app, send, name }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', timezone: 'America/New_York', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name });
  return f;
}
type F = Awaited<ReturnType<typeof family>>;
const settle = () => new Promise((r) => setTimeout(r, 60));
async function flushAll(...fs: F[]) { for (let i = 0; i < 4; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }
async function link(a: F, b: F) {
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite }); assert.equal(j.status, 201);
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/accept`)).status, 200);
  return { onA: row.id, onB: j.body.id };
}
/** hub makes a group with the others in it. */
async function crew(hub: F, ...others: F[]) {
  const links = [];
  for (const o of others) links.push(await link(hub, o));
  const g = (await hub.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699', emoji: '🛶' })).body;
  for (const l of links) await hub.send('PUT', `/api/village/groups/${g.id}/families/${l.onA}`);
  await flushAll(hub, ...others);
  return { g, links };
}
const all = (fs: F[]) => flushAll(...fs);
const invites = async (f: F) => (await f.send('GET', '/api/village/trip-invites')).body as any[];
const copyOf = async (f: F, title = 'Lake week') => { const s = ((await f.send('GET', '/api/trips?archived=1')).body as any[]).find((t) => t.title === title); return s && (await f.send('GET', `/api/trips/${s.id}`)).body; };
const accept = async (f: F) => { const [inv] = await invites(f); assert.ok(inv, `${f.name} has an invitation`); const r = await f.send('POST', `/api/village/trip-invites/${inv.id}/accept`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.tripId as string; };
/** A change to a trip, on its latest revision (background delivery bumps it meanwhile). */
async function edit(f: F, id: string, body: any) {
  for (let i = 0; i < 5; i++) { await settle(); const r = await f.send('PATCH', `/api/trips/${id}`, { ...body, revision: (await f.send('GET', `/api/trips/${id}`)).body.revision }); if (r.status !== 409) return r; }
  throw new Error('kept changing');
}
const states = async (f: F, tripId: string) => Object.fromEntries(((await f.send('GET', `/api/trips/${tripId}/village`)).body.families as any[]).map((x) => [x.family.name, x.state]));
const notes = async (f: F) => ((await f.send('GET', '/api/notifications')).body as any[]).map((n) => n.title).join('\n');
const sentTo = (f: F) => wire.filter((w) => w.to === f.origin);
async function lakeTrip(s: F) {
  let t = (await s.send('POST', '/api/trips', { title: 'Lake week', emoji: '🛶', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17', location: 'Lake George', description: 'PRIVATE-DESCRIPTION' })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/stops`, { label: 'Cabin', town: 'Bolton Landing', arriveDate: '2027-07-10', leaveDate: '2027-07-17', revision: t.revision })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/items`, { kind: 'activity', title: 'Boat tour', date: '2027-07-12', time: '10:00', revision: t.revision })).body;
  return t;
}
async function tokenOf(from: F, to: F) { const r = from.db.prepare('SELECT id, their_token FROM village_links WHERE url = ?').bind(to.origin).first(); return decrypt(from.env, r.their_token, `village:${r.id}`); }
const replay = async (to: F, from: F, msg: any) => (await to.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await tokenOf(from, to)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }, to.env)).status;

const typesTo = (f: F) => sentTo(f).filter((w) => /^(trip|rsvp|comment)/.test(w.msg.type));
const shareWith = async (s: F, g: any, tripId: string, fams: F[]) => assert.equal((await s.send('PUT', `/api/trips/${tripId}/village`, { groupId: g.id, families: fams.map((f) => f.origin) })).status, 200);

test('an old "left" sent again after a family was invited back changes nothing on any copy', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers'), c = await family('The Cousins');
  const { g } = await crew(h, s, a, c);
  const t = await lakeTrip(s);
  await shareWith(s, g, t.id, [a, c]);
  await all([s, h, a, c]);
  const aCopy = await accept(a), cCopy = await accept(c);
  await all([a, c, h, s, h, a, c, h, c]);
  wire.length = 0;
  assert.equal((await a.send('POST', `/api/trips/${aCopy}/village/leave`, { keep: false })).status, 200);
  await all([a, h, s, h, c]);
  const oldLeave = wire.find((w) => w.to === c.origin && w.msg.type === 'trip.reply.removed')?.msg;
  assert.ok(oldLeave, 'setup: the hub passed the leave on to the cousins');
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200);
  await all([s, h, a]);
  const again = await accept(a);
  await all([a, h, s, h, a, c, h, c]);
  await a.send('POST', `/api/trips/${again}/village/comments`, { body: 'Back on, bringing the canoe' });
  await all([a, h, s, c, h, c]);
  const onC = async () => (await c.send('GET', `/api/trips/${cCopy}/village`)).body;
  assert.ok((await onC()).comments.some((m: any) => m.body.includes('canoe')), 'setup: the cousins see the new message');
  // The hub sends the Parkers' old leave again. It's signed by them, so it passes the signature check.
  assert.equal(await replay(c, h, oldLeave), 200);
  const v = await onC();
  assert.deepEqual([v.comments.some((m: any) => m.body.includes('canoe')), v.rsvps.some((r: any) => r.family.name === 'The Parkers')], [true, true],
    "the Parkers' message and answer since their new invitation stay on the cousins' copy");
});

test('a trip shared before invitations: an old "taken off" (invitedAt null) sent again leaves a later invitation alone', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(h, s, a);
  const t = await lakeTrip(s);
  await shareWith(s, g, t.id, [a]);
  await all([s, h, a]);
  await accept(a);
  await all([a, h, s, h, a]);
  // As migration 0211 leaves a trip shared before invitations: no invitation time on either side.
  s.db.prepare("UPDATE village_trip_audience SET invited_at = NULL").run();
  a.db.prepare("UPDATE village_events SET invited_at = NULL WHERE kind = 'trip'").run();
  wire.length = 0;
  assert.equal((await s.send('DELETE', `/api/trips/${t.id}/village/invites?family=${encodeURIComponent(a.origin)}`)).status, 200);
  await all([s, h, a]);
  const old = wire.find((w) => w.to === a.origin && w.msg.type === 'trip.invite.removed')?.msg;
  assert.ok(old && old.invitedAt === null, 'setup: the removal names no invitation');
  assert.equal(await copyOf(a), undefined, 'setup: taken off');
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200);
  await all([s, h, a]);
  await accept(a);
  await all([a, h, s, h, a]);
  assert.ok(await copyOf(a), 'setup: on it again');
  assert.equal(await replay(a, h, old), 200);
  assert.ok(await copyOf(a), 'an old removal of no particular invitation leaves the new one alone');
});

test('stopping and sharing a trip again keeps counting toward the three-a-week limit on inviting a family', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  wire.length = 0;
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) {
    codes.push((await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, families: [a.origin] })).status);
    await all([s, a]);
    await s.send('DELETE', `/api/trips/${t.id}/village`);
    await all([s, a]);
  }
  const invited = sentTo(a).filter((w) => w.msg.type === 'trip.invite').length;
  assert.deepEqual({ invited, codes }, { invited: 3, codes: [200, 200, 200, 429, 429] }, 'at most three invitations a week to one family for one trip');
});

test('the hub passes on only what it takes itself, whatever a `to` list says', async () => {
  const h = await family('Hub Family'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(h, a, n);
  wire.length = 0;
  const fam = { url: a.origin, name: 'The Parkers' };
  // A comment on an event that doesn't exist anywhere: the hub refuses it for itself...
  const junk = await signMessage(a.env, { type: 'comment', groupId: g.id, eventId: crypto.randomUUID(), family: fam, comment: { id: crypto.randomUUID(), author: null, body: 'x'.repeat(1900), createdAt: new Date().toISOString() } });
  assert.equal(await replay(h, a, { ...junk, to: [n.origin] }), 200);
  // ...and an event removal with `to` as a plain string (no schema checks `to` on event messages).
  const gone = await signMessage(a.env, { type: 'event.removed', groupId: g.id, family: fam, eventId: crypto.randomUUID() });
  assert.equal(await replay(h, a, { ...gone, to: n.origin }), 200);
  await all([h, n]);
  assert.deepEqual(sentTo(n).map((w) => w.msg.type).filter((x) => x === 'comment' || x === 'event.removed'), [], 'nothing the hub refused is passed on to the Nolans');
});

test('a trip shared before invitations: a family added to the group later gets none of its messages and can\'t post on it', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(h, s, a);
  const t = await lakeTrip(s);
  await shareWith(s, g, t.id, [a, h]);
  await all([s, h, a]);
  await accept(a); await accept(h);
  await all([a, h, s, h, a, h]);
  // As migration 0211 leaves every trip shared before invitations, until the sharer next changes it.
  s.db.prepare('UPDATE village_trip_audience SET invited_at = NULL').run();
  for (const f of [s, a, h]) f.db.prepare("UPDATE village_events SET audience = NULL, invited_at = NULL WHERE kind = 'trip'").run();
  // The fix for this (0214) runs again over that state. Only that one: a later migration that adds a
  // column (0215) can't run twice.
  for (const f of [s, a, h]) { f.db.prepare("DELETE FROM _migrations WHERE name = '0214_village_trip_rosters.sql'").run(); applyMigrations(f.db, './migrations'); }
  // A family joins the group afterwards: never invited.
  const n = await family('The Nolans');
  const l = await link(h, n);
  await h.send('PUT', `/api/village/groups/${g.id}/families/${l.onA}`);
  await all([h, s, a, n]);
  wire.length = 0;
  const aCopy = (await copyOf(a)).id;
  await a.send('POST', `/api/trips/${aCopy}/village/comments`, { body: 'Gate code is 4321' });
  await all([a, h, s, n, h]);
  const problems: string[] = [];
  const received = typesTo(n);
  if (received.length) problems.push(`the Nolans got ${received.map((w) => w.msg.type).join(', ')}: ${JSON.stringify(received.map((w) => w.msg.comment?.body ?? ''))}`);
  // With the trip's id (here read from the Parkers' copy; as they could have been told it) the Nolans post on it.
  const { wire_id, owner } = a.db.prepare("SELECT wire_id, owner FROM village_events WHERE kind = 'trip'").first();
  const forged = await signMessage(n.env, { type: 'comment', groupId: g.id, eventId: wire_id, eventFamily: owner, family: { url: n.origin, name: 'The Nolans' }, comment: { id: crypto.randomUUID(), author: null, body: 'Nolans were never invited', createdAt: new Date().toISOString() } });
  await replay(h, n, forged);
  await all([h, a, s]);
  if ((await a.send('GET', `/api/trips/${aCopy}/village`)).body.comments.some((m: any) => m.body.includes('never invited'))) problems.push("the Nolans' comment shows on the Parkers' copy");
  assert.deepEqual(problems, []);
});

test('an invited family whose clock is five minutes behind keeps its Going answer everywhere', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await shareWith(s, g, t.id, [a]);
  await all([s, a]);
  const [inv] = await invites(a);
  mock.timers.enable({ apis: ['Date'], now: Date.now() - 5 * 60_000 });
  let r;
  try { r = await a.send('POST', `/api/village/trip-invites/${inv.id}/accept`); } finally { mock.timers.reset(); }
  assert.equal(r.status, 200);
  await all([a, s, a, s]);
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'accepted' });
  assert.deepEqual((await s.send('GET', `/api/trips/${t.id}/village`)).body.rsvps.map((x: any) => [x.family.name, x.answer]), [['The Parkers', 'yes']]);
});

test('one day plan entry from another family reads a bounded number of rows', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await shareWith(s, g, t.id, [a]);
  await all([s, a]);
  const copy = await accept(a);
  await all([a, s, a]);
  const c0 = (await a.send('GET', `/api/trips/${copy}`)).body;
  wire.length = 0;
  await a.send('POST', `/api/trips/${copy}/items`, { kind: 'activity', title: 'Parkers picnic', date: '2027-07-13', revision: c0.revision });
  await all([a, s]);
  const sent = wire.find((w) => w.to === s.origin && w.msg.type === 'trip.entry')!.msg;
  // A busy trip: 2,000 parts already (the sharer's own entries, written straight in).
  const ins = s.db.prepare("INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at) VALUES (?, 'entry', '', ?, ?, ?)");
  for (let i = 0; i < 2000; i++) ins.bind(t.id, crypto.randomUUID(), crypto.randomUUID(), new Date().toISOString()).run();
  const { sig: _sig, to: _to, ...base } = sent;
  const next = await signMessage(a.env, { ...base, updatedAt: new Date().toISOString(), entry: { ...base.entry, id: crypto.randomUUID(), title: 'Parkers swim' } });
  const token = await tokenOf(a, s);
  const proto = Object.getPrototypeOf(s.db.prepare('SELECT 1')) as any;
  const realAll = proto.all;
  let rows = 0;
  proto.all = function (...args: any[]) { const out = realAll.apply(this, args); rows += out.results.length; return out; };
  let status;
  try { status = (await s.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(next) }, s.env)).status; } finally { proto.all = realAll; }
  assert.equal(status, 200);
  assert.ok(s.db.prepare("SELECT 1 FROM village_trip_parts WHERE family = ? AND share_id = ?").bind(a.origin, next.entry.id).first(), 'setup: the entry landed');
  assert.ok(rows < 200, `rows returned for one entry: ${rows} (the trip has 2,000 parts)`);
});

test('invitations refused by the 30-a-day limit leave no rate_limits row', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const at = new Date().toISOString();
  for (let i = 0; i < 80; i++) {
    const inv = await signMessage(s.env, { type: 'trip.invite', groupId: g.id, family: { url: s.origin, name: 'The Rivers' }, tripId: crypto.randomUUID(), invitee: a.origin, invitedAt: at, updatedAt: at, trip: { title: `Spam ${i}`, startDate: null, endDate: null, dateNote: null, location: null } });
    assert.equal(await replay(a, s, inv), 200);
  }
  const kept = a.db.prepare('SELECT count(*) n FROM village_trip_invites').first().n;
  const rows = a.db.prepare("SELECT count(*) n FROM rate_limits WHERE key LIKE 'village-trip-invite-in:%'").first().n;
  assert.equal(kept, 30, 'setup: 30 a day taken');
  assert.ok(rows <= 31, `rate_limits rows left by 80 invitations: ${rows}`);
});
