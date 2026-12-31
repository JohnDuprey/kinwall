// The name other families see (village.ts setVillageName, takeName): confirmed before linking, never the
// wall's family name, and changed only by the family it names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { signMessage, flushVillage } from '../src/village.ts';
import { decrypt } from '../src/crypto.ts';

const KEY = 'names_fake_admin';
const peers = new Map<string, any>();
const wire: string[] = []; // every request and answer between Kinwalls
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (!peers.has(u.origin)) return new Response('{}', { status: 503 });
  const p = peers.get(u.origin);
  const res = await p.app.request(u.pathname + u.search, init, p.env);
  const text = await res.text();
  wire.push(String(init.body ?? ''), text);
  return new Response(text, { status: res.status, headers: res.headers });
}) as typeof fetch;

let seq = 0;
async function family(name: string | null, wallName = 'Our Family') {
  const origin = `http://localhost:${19800 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, key = KEY) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const f = { origin, db, env, app, send }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: wallName, features: { ...features, village: true, trips: true } });
  if (name) assert.equal((await send('PUT', '/api/village/name', { name })).status, 200);
  await send('POST', '/api/calendars', { kind: 'local', name: 'Home' });
  return f;
}
const settle = () => new Promise((r) => setTimeout(r, 120));
async function flushAll(...fs: any[]) { for (let i = 0; i < 3; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }
async function link(a: any, b: any) {
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite }); assert.equal(j.status, 201);
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/accept`)).status, 200);
  return { onA: row.id, onB: j.body.id };
}
async function group(hub: any, ...linkIds: string[]) { const g = (await hub.send('POST', '/api/village/groups', { name: 'Scouts', color: '#336699' })).body; for (const id of linkIds) await hub.send('PUT', `/api/village/groups/${g.id}/families/${id}`); await settle(); return g; }
async function token(a: any, b: any) { const r = await a.db.prepare('SELECT id, their_token FROM village_links WHERE url = ?').bind(b.origin).first(); return decrypt(a.env, r.their_token, `village:${r.id}`); }
const post = async (to: any, from: any, body: any) => (await to.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await token(from, to)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, to.env)).status;
const linkName = (f: any, url: string) => f.db.prepare('SELECT name FROM village_links WHERE url = ?').bind(url).first()?.name;
const rosterName = (f: any, groupId: string, url: string) => JSON.parse(f.db.prepare('SELECT families FROM village_groups WHERE id = ?').bind(groupId).first().families).find((x: any) => x.url === url)?.name;
async function sharedEvent(f: any, g: any) {
  const cal = (await f.send('GET', '/api/calendars')).body.find((c: any) => c.kind === 'local');
  const e = (await f.send('POST', '/api/events', { calendarId: cal.id, title: 'Campout', start: '2027-05-01T15:00:00.000Z', end: '2027-05-01T18:00:00.000Z', allDay: false })).body;
  assert.equal((await f.send('PUT', `/api/events/${e.id}/village`, { groupId: g.id })).status, 200);
  return e;
}

test('names: inviting, joining and accepting wait for a confirmed name, checked on the server', async () => {
  const a = await family(null), b = await family('Lake Family');
  const v = (await a.send('GET', '/api/village')).body;
  assert.deepEqual([v.name, v.nameConfirmed], ['Our Family', false], 'prefilled with the wall name, not confirmed');
  assert.equal((await a.send('POST', '/api/village/invites')).status, 409);
  assert.equal((await a.send('POST', '/api/village/join', { invite: (await b.send('POST', '/api/village/invites')).body.invite })).status, 409);
  for (const bad of ['', '   ', 'our family', ' Unsere  Familie ', 'NUESTRA FAMILIA', 'Notre famille', 'x'.repeat(81), 'Lake\u202EFamily', 'Lake\u2066Family', 'Lake\u0007Family', 'Lake\nFamily']) {
    assert.equal((await a.send('PUT', '/api/village/name', { name: bad })).status, 400, JSON.stringify(bad));
  }
  const wall = (await a.send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' })).body.key;
  assert.equal((await a.send('PUT', '/api/village/name', { name: 'Hill Family' }, wall)).status, 403, 'a full-access parent only');
  assert.equal((await a.send('PUT', '/api/village/name', { name: '  Hill Family 🏔️ ' })).body.name, 'Hill Family 🏔️', 'trimmed; emoji are fine');
  // Accepting checks too: a family that used our invite waits until the name is confirmed again.
  const c = await family('River Family');
  assert.equal((await c.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite })).status, 201);
  a.db.prepare("DELETE FROM settings WHERE key = 'villageName'").run();
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === c.origin);
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/accept`)).status, 409);
  // Changing the wall's family name doesn't change the confirmed one, nor the other way round.
  await a.send('PUT', '/api/village/name', { name: 'Hill Family' });
  await a.send('PATCH', '/api/settings', { familyName: 'The Hills at home' });
  assert.equal((await a.send('GET', '/api/village')).body.name, 'Hill Family');
  assert.equal((await a.send('GET', '/api/settings')).body.familyName, 'The Hills at home');
});

test('names: the wall\'s family name never reaches another family, also before a name was confirmed', async () => {
  wire.length = 0;
  const a = await family('Lake Family', 'Secret Wall Name'), b = await family('Hill Family');
  const ab = await link(a, b);
  const g = await group(a, ab.onA);
  const e = await sharedEvent(a, g);
  await a.send('PUT', `/api/events/${e.id}/village/rsvp`, { answer: 'yes' });
  await a.send('POST', `/api/events/${e.id}/village/comments`, { body: 'We bring the tent' });
  const trip = (await a.send('POST', '/api/trips', { title: 'Lake week', startDate: '2027-07-10', endDate: '2027-07-17' })).body;
  await a.send('PUT', `/api/trips/${trip.id}/village`, { groupId: g.id });
  // A link made before there was a name keeps working: our address goes out until a parent confirms one.
  a.db.prepare("DELETE FROM settings WHERE key = 'villageName'").run();
  await a.send('PATCH', `/api/events/${e.id}`, { title: 'Campout by the lake' });
  await a.send('DELETE', `/api/events/${e.id}/village`);
  await flushAll(a, b);
  assert.ok(wire.length > 10);
  assert.ok(!wire.some((w) => w.includes('Secret Wall Name')), 'the wall name stayed home');
  assert.ok(wire.some((w) => w.includes('Lake Family')));
  assert.ok(wire.some((w) => w.includes(`"name":"${new URL(a.origin).host}"`)), 'the address stands in for an unconfirmed name');
  assert.equal((await a.send('GET', '/api/village')).body.nameConfirmed, false, 'and the parent is asked to confirm');
});

test('names: a new name reaches a linked family and a family in a group only through its maker', async () => {
  const h = await family('Hub Family'), b = await family('Lake Family'), c = await family('River Family');
  const hb = await link(h, b), hc = await link(h, c);
  const g = await group(h, hb.onA, hc.onA);
  const e = await sharedEvent(h, g);
  await flushAll(h, b, c);
  const onC = c.db.prepare('SELECT event_id FROM village_events WHERE group_id = ?').bind(g.id).first().event_id;
  await b.send('PUT', `/api/events/${b.db.prepare('SELECT event_id FROM village_events WHERE group_id = ?').bind(g.id).first().event_id}/village/rsvp`, { answer: 'yes' });
  await flushAll(h, b, c);
  assert.equal(c.db.prepare('SELECT name FROM village_rsvps WHERE family = ?').bind(b.origin).first().name, 'Lake Family');
  assert.equal((await b.send('PUT', '/api/village/name', { name: 'Lakeside Family' })).status, 200);
  await flushAll(b, h, c);
  assert.equal(linkName(h, b.origin), 'Lakeside Family', 'the family linked with them');
  assert.equal(rosterName(b, g.id, b.origin), 'Lakeside Family', 'their own line in a group someone else runs');
  await h.send('PUT', '/api/village/name', { name: 'Hub House' });
  await flushAll(h, b, c);
  assert.equal(rosterName(h, g.id, h.origin), 'Hub House', 'the maker\'s own line in its group');
  assert.equal(rosterName(c, g.id, h.origin), 'Hub House');
  assert.equal(rosterName(h, g.id, b.origin), 'Lakeside Family');
  assert.equal(rosterName(c, g.id, b.origin), 'Lakeside Family', 'a family that only shares a group with them');
  assert.equal(c.db.prepare('SELECT name FROM village_rsvps WHERE family = ?').bind(b.origin).first().name, 'Lakeside Family', 'their answers');
  const answers = (await c.send('GET', `/api/events/${onC}/village`)).body.rsvps.map((r: any) => r.family.name);
  assert.deepEqual(answers, ['Lakeside Family']);
  // A family added to the group later gets the name as they signed it.
  const d = await family('Hill Family');
  const hd = await link(h, d);
  await h.send('PUT', `/api/village/groups/${g.id}/families/${hd.onA}`);
  await flushAll(h, d);
  assert.equal(rosterName(d, g.id, b.origin), 'Lakeside Family');
  assert.equal(d.db.prepare('SELECT name FROM village_names WHERE url = ?').bind(b.origin).first()?.name, 'Lakeside Family');
  assert.ok(e);
});

test('names: a forged, replayed or blocked rename is refused, and a group\'s maker cannot rename a member', async () => {
  const h = await family('Hub Family'), b = await family('Lake Family'), c = await family('River Family');
  const hb = await link(h, b), hc = await link(h, c);
  const g = await group(h, hb.onA, hc.onA);
  await flushAll(h, b, c);
  // The maker signs a new name for Lake Family itself: Lake Family didn't sign it.
  const forged = await signMessage(h.env, { type: 'family.name', groupId: g.id, family: { url: b.origin, name: 'Others' }, at: new Date().toISOString() });
  assert.equal(await post(c, h, forged), 403);
  // The maker lists another name for them in the group: the one we had stays.
  const roster = JSON.parse(h.db.prepare('SELECT families FROM village_groups WHERE id = ?').bind(g.id).first().families).map((f: any) => (f.url === b.origin ? { ...f, name: 'Others' } : f));
  assert.equal(await post(c, h, { type: 'group', group: { id: g.id, nonce: h.db.prepare('SELECT nonce FROM village_groups WHERE id = ?').bind(g.id).first().nonce, name: 'Scouts', color: '#336699', emoji: null, families: roster } }), 200);
  assert.equal(rosterName(c, g.id, b.origin), 'Lake Family');
  // A real rename, then the older one sent again: the newer stays.
  await b.send('PUT', '/api/village/name', { name: 'Lakeside Family' });
  const first = await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: 'Lakeside Family' }, at: b.db.prepare("SELECT value FROM settings WHERE key = 'villageNameAt'").first().value });
  await flushAll(b, h, c);
  await b.send('PUT', '/api/village/name', { name: 'Lake House' });
  await flushAll(b, h, c);
  assert.equal(rosterName(c, g.id, b.origin), 'Lake House');
  assert.equal(await post(c, h, { ...first, groupId: g.id }), 200, 'taken as already known');
  assert.equal(await post(h, b, first), 200);
  assert.equal(rosterName(c, g.id, b.origin), 'Lake House', 'the old name does not come back');
  assert.equal(linkName(h, b.origin), 'Lake House');
  // Passed on without a group, or in a group they aren't in: refused.
  const fresh = await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: 'Lake Cabin' }, at: new Date(Date.now() + 1000).toISOString() });
  assert.equal(await post(c, h, fresh), 403);
  assert.equal(await post(c, h, { ...fresh, groupId: crypto.randomUUID() }), 403);
  // Too far ahead, so it would win over every later one.
  assert.equal(await post(h, b, await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: 'Lake Cabin' }, at: new Date(Date.now() + 3 * 86400_000).toISOString() })), 400);
  // Names we refuse from our own parents are refused from others too.
  assert.equal(await post(h, b, await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: 'Lake\u202ECabin' }, at: new Date(Date.now() + 2000).toISOString() })), 400);
  // A rename limit: 10 a day from one family.
  let last = 0;
  for (let i = 0; i < 12; i++) last = await post(h, b, await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: `Lake ${i}` }, at: new Date(Date.now() + 10_000 + i * 1000).toISOString() }));
  assert.equal(last, 429);
  // Blocked: C blocks B, and B's name passed on by the maker is refused.
  const onC = c.db.prepare('SELECT id FROM village_links WHERE url = ?').bind(h.origin).first();
  assert.ok(onC);
  const cb = c.db.prepare('SELECT id FROM village_links WHERE url = ?').bind(b.origin).first();
  assert.equal(cb ?? null, null, 'C and B are not linked');
  await flushAll(h, c);
  const before = rosterName(c, g.id, b.origin);
  c.db.prepare("INSERT INTO village_group_blocks (group_id, family, name, choice) VALUES (?, ?, 'Lake House', 'stay')").bind(g.id, b.origin).run();
  assert.equal(await post(c, h, { ...(await signMessage(b.env, { type: 'family.name', family: { url: b.origin, name: 'Lake Cabin' }, at: new Date(Date.now() + 60_000).toISOString() })), groupId: g.id }), 403);
  assert.equal(rosterName(c, g.id, b.origin), before);
});
