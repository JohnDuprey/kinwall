// Trip invitations over time: old messages sent again, many at once, and clocks that disagree. Made-up
// families in memory only.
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
  const origin = `http://localhost:${20900 + ++seq}`;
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

const shareStatus = async (s: F, g: any, tripId: string, fams: F[]) => (await s.send('PUT', `/api/trips/${tripId}/village`, { groupId: g.id, families: fams.map((f) => f.origin) })).status;
const cancel = (s: F, tripId: string, f: F) => s.send('DELETE', `/api/trips/${tripId}/village/invites?family=${encodeURIComponent(f.origin)}`);
const inviteAgain = async (s: F, tripId: string, f: F) => (await s.send('POST', `/api/trips/${tripId}/village/invites`, { families: [f.origin] })).status;

// ---- old messages and clocks ----

test('an old leave replayed by the hub to the sharer, after the family is back on, changes nothing', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(h, s, a);
  const t = await lakeTrip(s);
  assert.equal(await shareStatus(s, g, t.id, [a]), 200);
  await all([s, h, a]);
  const aCopy = await accept(a);
  await all([a, h, s, h, a]);
  wire.length = 0;
  await a.send('POST', `/api/trips/${aCopy}/village/leave`, { keep: false });
  await all([a, h, s]);
  const oldLeave = wire.find((w) => w.to === s.origin && w.msg.type === 'trip.reply.removed')!.msg;
  assert.equal(await inviteAgain(s, t.id, a), 200);
  await all([s, h, a]);
  await accept(a);
  await all([a, h, s, h, a]);
  await replay(s, h, oldLeave);
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'accepted' });
});

test('an old removal with a real (older) invitedAt leaves a pending later invitation alone', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(h, s, a);
  const t = await lakeTrip(s);
  await shareStatus(s, g, t.id, [a]);
  await all([s, h, a]);
  wire.length = 0;
  await cancel(s, t.id, a);
  await all([s, h, a]);
  const old = wire.find((w) => w.to === a.origin && w.msg.type === 'trip.invite.removed')!.msg;
  await inviteAgain(s, t.id, a);
  await all([s, h, a]);
  assert.equal((await invites(a)).length, 1);
  await replay(a, h, old);
  assert.equal((await invites(a)).length, 1, 'the later invitation stays');
});

test('cancel, invite again, stop and share again all count toward the same three a week', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  const codes = [await shareStatus(s, g, t.id, [a])];
  await all([s, a]); await cancel(s, t.id, a); await all([s, a]);
  codes.push(await inviteAgain(s, t.id, a));
  await all([s, a]); await s.send('DELETE', `/api/trips/${t.id}/village`); await all([s, a]);
  codes.push(await shareStatus(s, g, t.id, [a]));
  await all([s, a]); await cancel(s, t.id, a); await all([s, a]);
  codes.push(await inviteAgain(s, t.id, a));
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

test('a comment naming a real family of the group on an event nobody has is passed on at most 300 an hour', async () => {
  const h = await family('Hub Family'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(h, a, n);
  const fam = { url: a.origin, name: 'The Parkers' };
  let relayed = 0;
  for (let i = 0; i < 320; i++) {
    const m = await signMessage(a.env, { type: 'comment', groupId: g.id, eventId: crypto.randomUUID(), eventFamily: a.origin, family: fam, comment: { id: crypto.randomUUID(), author: null, body: 'x', createdAt: new Date().toISOString() } });
    await replay(h, a, { ...m, to: [n.origin] });
  }
  relayed = h.db.prepare("SELECT count(*) n FROM village_outbox o JOIN village_links l ON l.id = o.link_id WHERE l.url = ? AND o.mtype = 'comment'").bind(n.origin).first().n;
  assert.ok(relayed <= 300, `relayed ${relayed}`);
});

test('a comment right after accepting, with the clock five minutes behind, still reaches the sharer', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await shareStatus(s, g, t.id, [a]);
  await all([s, a]);
  const [inv] = await invites(a);
  mock.timers.enable({ apis: ['Date'], now: Date.now() - 5 * 60_000 });
  try {
    const id = (await a.send('POST', `/api/village/trip-invites/${inv.id}/accept`)).body.tripId;
    await a.send('POST', `/api/trips/${id}/village/comments`, { body: 'On our way' });
    await a.send('PUT', `/api/trips/${id}/village/rsvp`, { answer: 'maybe' });
  } finally { mock.timers.reset(); }
  await all([a, s, a, s]);
  const v = (await s.send('GET', `/api/trips/${t.id}/village`)).body;
  assert.deepEqual([v.comments.map((c: any) => c.body), v.rsvps.map((r: any) => r.answer)], [['On our way'], ['maybe']]);
});

// ---- limits and many at once ----

test('made-up families in one group\'s roster never use up the key lookups for families in another group', async () => {
  const h = await family('Hub Family'), b = await family('The Bakers'), r = await family('The Rivers'), m = await family('Others');
  const { g } = await crew(h, b);
  // Others makes a group on the Bakers listing 61 made-up families, and speaks for each once.
  const ml = await link(m, b);
  const fakes = Array.from({ length: 61 }, (_, i) => ({ url: `http://localhost:${29000 + i}`, name: `Fake ${i}` }));
  const mg = (await m.send('POST', '/api/village/groups', { name: 'Spam', color: '#336699' })).body;
  await m.send('PUT', `/api/village/groups/${mg.id}/families/${ml.onA}`);
  await all([m, b]);
  m.db.prepare('UPDATE village_groups SET families = ? WHERE id = ?').bind(JSON.stringify([{ url: m.origin, name: 'Others' }, { url: b.origin, name: 'The Bakers' }, ...fakes]), mg.id).run();
  const groupMsg = { type: 'group', group: { ...(wire.find((w) => w.to === b.origin && w.msg.type === 'group' && w.msg.group.id === mg.id)!.msg.group), families: [{ url: m.origin, name: 'Others' }, { url: b.origin, name: 'The Bakers' }, ...fakes] } };
  assert.equal(await replay(b, m, groupMsg), 200);
  for (const f of fakes) {
    const ev = { type: 'event.removed', groupId: mg.id, family: f, eventId: crypto.randomUUID(), sig: 'A'.repeat(86) };
    await replay(b, m, ev);
  }
  // Now the Rivers join the hub's group: the Bakers have never had their key.
  const rl = await link(h, r);
  await h.send('PUT', `/api/village/groups/${g.id}/families/${rl.onA}`);
  await all([h, r, b]);
  const rt = await lakeTrip(r);
  assert.equal(await shareStatus(r, g, rt.id, [b]), 200);
  wire.length = 0;
  await all([h, r, b, h, b]);
  const toB = wire.filter((w) => w.to === b.origin && w.msg.family?.url === r.origin).map((w) => w.status);
  assert.ok(toB.length > 0, 'setup: something of the Rivers reached the Bakers');
  assert.deepEqual(toB.filter((s) => s === 503), [], `the Bakers answered 503 to the Rivers (key lookups used up): ${toB}`);
});

test('big trip messages passed on never push an offline family\'s own news out of the hub\'s queue', async () => {
  const h = await family('Hub Family'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(h, a, n);
  offline.add(n.origin);
  // Real news for the Nolans waits in the hub's queue: an invitation to the hub's own trip.
  const ht = await lakeTrip(h);
  assert.equal(await shareStatus(h, g, ht.id, [n]), 200);
  await all([h]);
  const nLink = h.db.prepare('SELECT id FROM village_links WHERE url = ?').bind(n.origin).first().id;
  const real = () => h.db.prepare("SELECT count(*) n FROM village_outbox WHERE link_id = ? AND mtype = 'trip.invite'").bind(nLink).first().n;
  assert.equal(real(), 1, 'setup: the invitation waits for the Nolans');
  // The Parkers send about 60 KB trip messages for made-up trips, addressed to the Nolans.
  const long = (k: number) => 'x'.repeat(k);
  const fam = { url: a.origin, name: 'The Parkers' };
  for (let i = 0; i < 220; i++) {
    const trip = { id: crypto.randomUUID(), title: long(200), emoji: null, status: 'idea', startDate: null, endDate: null, dateNote: long(200), location: long(200),
      stops: Array.from({ length: 50 }, () => ({ id: crypto.randomUUID(), label: long(200), town: long(200), timezone: null, arriveDate: null, leaveDate: null })),
      stays: [], legs: Array.from({ length: 30 }, () => ({ id: crypto.randomUUID(), mode: 'other', from: long(200), to: long(200), departDate: null, departTime: null, departTz: null, arriveDate: null, arriveTime: null, arriveTz: null, carrier: long(200), number: null })) };
    const m = await signMessage(a.env, { type: 'trip', groupId: g.id, family: fam, updatedAt: new Date().toISOString(), trip });
    const st = await replay(h, a, { ...m, to: [n.origin] });
    if (st !== 200) { assert.fail(`message ${i}: ${st}`); }
  }
  offline.delete(n.origin);
  assert.equal(real(), 1, "the Nolans' real news is still queued");
});

test('a share that fails uses up none of the week\'s invitations to that family', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  // The share's batch fails (here: no room for another shared thing).
  s.db.prepare("UPDATE village_limits SET maximum = 1 WHERE name = 'events_total'").run();
  s.db.prepare("INSERT INTO village_counts (scope, n) VALUES ('ev_total', 1) ON CONFLICT(scope) DO UPDATE SET n = 1").run();
  const failed = [];
  for (let i = 0; i < 3; i++) failed.push(await shareStatus(s, g, t.id, [a]));
  assert.ok(failed.every((c) => c !== 200), `setup: the shares failed: ${failed}`);
  assert.equal(s.db.prepare("SELECT count(*) n FROM village_events WHERE kind = 'trip'").first().n, 0);
  s.db.prepare("UPDATE village_limits SET maximum = 100000 WHERE name = 'events_total'").run();
  s.db.prepare("DELETE FROM village_counts WHERE scope = 'ev_total'").run();
  assert.equal(await shareStatus(s, g, t.id, [a]), 200, 'no invitation was ever sent, so the family can be invited');
});

test('an invitation dated far ahead is refused', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await shareStatus(s, g, t.id, [a]);
  await all([s, a]);
  const real = wire.filter((w) => w.to === a.origin && w.msg.type === 'trip.invite').at(-1)!.msg;
  const { sig: _s, ...base } = real;
  const ahead = new Date(Date.now() + 30 * 86400_000).toISOString();
  const forged = await signMessage(s.env, { ...base, tripId: crypto.randomUUID(), invitedAt: ahead, updatedAt: new Date().toISOString() });
  const status = await replay(a, s, forged);
  assert.equal(status, 400, 'an invitation more than a day ahead is refused like any other time');
});

test('two shares of one trip at the same moment make one share and one invitation', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await Promise.all([shareStatus(s, g, t.id, [a]), shareStatus(s, g, t.id, [a])]);
  await all([s, a]);
  assert.equal(s.db.prepare("SELECT count(*) n FROM village_events WHERE kind = 'trip' AND event_id = ?").bind(t.id).first().n, 1, 'one share per trip');
});

test('taking off a family with 200 day plan entries takes a bounded number of statements', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await shareStatus(s, g, t.id, [a]);
  await all([s, a]);
  const copy = await accept(a);
  await all([a, s, a]);
  for (let i = 0; i < 200; i++) {
    const c = (await a.send('GET', `/api/trips/${copy}`)).body;
    await a.send('POST', `/api/trips/${copy}/items`, { kind: 'activity', title: `Plan ${i}`, date: '2027-07-13', revision: c.revision });
    if (i % 50 === 49) await all([a, s]);
  }
  await all([a, s, a, s]);
  assert.equal(s.db.prepare("SELECT count(*) n FROM village_trip_parts WHERE family = ?").bind(a.origin).first().n, 200, 'setup: 200 entries on the sharer');
  const proto = Object.getPrototypeOf(s.db) as any, realBatch = proto.batch, realPrep = proto.prepare;
  let biggest = 0, statements = 0;
  proto.batch = function (st: any[]) { if (this === s.db) { biggest = Math.max(biggest, st.length); statements += st.length; } return realBatch.call(this, st); };
  try { assert.equal((await cancel(s, t.id, a)).status, 200); } finally { proto.batch = realBatch; void realPrep; }
  assert.ok(biggest <= 1000, `biggest batch ${biggest} statements, ${statements} batched in the request`);
});
