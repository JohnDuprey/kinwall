// Rules of picking a place together (docs/using/village.md): who gets amounts, what a rating says about a
// family, who a picture's site hears from, and what stays out or goes away. Made-up families in memory only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage, signMessage } from '../src/village.ts';
import { createApiKey } from '../src/auth.ts';
import { decrypt } from '../src/crypto.ts';
import { MAX_RECIPE_IMAGE_BYTES } from '../src/outbound.ts';

const KEY = 'placerules_fake_admin';
const peers = new Map<string, any>();
const wire: { to: string; msg: any; status: number }[] = [];
const offline = new Set<string>();
const fetched: string[] = []; // anything asked of an address that isn't a family here
const sentHeaders: string[] = []; // and what those were told
const sites = new Map<string, () => Response>(); // what a made-up picture site answers; unknown: 503
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  const p = peers.get(u.origin);
  if (p && offline.has(u.origin)) return new Response('{}', { status: 503 });
  if (!p) { fetched.push(u.href); sentHeaders.push(JSON.stringify([...new Headers(init.headers)])); return sites.get(u.href)?.() ?? new Response('{}', { status: 503 }); }
  const res = await p.app.request(u.pathname + u.search, init, p.env);
  if (u.pathname === '/api/village/inbox') wire.push({ to: u.origin, msg: JSON.parse(String(init.body)), status: res.status });
  return res;
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${23700 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, key = KEY) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    const text = await r.text();
    return { status: r.status, text, body: (/^[[{]/.test(text) ? JSON.parse(text) : null) as any };
  };
  const f = { origin, db, env, app, send, name, people: [] as { id: string; name: string }[] }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', timezone: 'America/New_York', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name });
  return f;
}
type F = Awaited<ReturnType<typeof family>>;
const settle = () => new Promise((r) => setTimeout(r, 50));
async function flush(...fs: F[]) { for (let i = 0; i < 4; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }
async function link(a: F, b: F) {
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite }); assert.equal(j.status, 201);
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  assert.equal((await a.send('POST', `/api/village/links/${row.id}/accept`)).status, 200);
  return { onA: row.id as string, onB: j.body.id as string };
}
async function addPeople(f: F, ...names: [string, boolean][]) {
  for (const [name, grownUp] of names) f.people.push((await f.send('POST', '/api/members', { name, color: '#336699', grownUp })).body);
}
const tokenOf = async (from: F, to: F) => { const r = from.db.prepare('SELECT id, their_token FROM village_links WHERE url = ?').bind(to.origin).first(); return decrypt(from.env, r.their_token, `village:${r.id}`); };
const deliver = async (to: F, from: F, msg: any) => (await to.app.request('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${await tokenOf(from, to)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(msg) }, to.env)).status;
const accept = async (f: F) => { const [inv] = (await f.send('GET', '/api/village/trip-invites')).body; assert.ok(inv, `${f.name} has an invitation`); return (await f.send('POST', `/api/village/trip-invites/${inv.id}/accept`)).body.tripId as string; };
const places = async (f: F, id: string, key = KEY) => (await f.send('GET', `/api/trips/${id}/village/places`, undefined, key)).body;
const named = async (f: F, id: string, name: string, key = KEY) => (await places(f, id, key)).places.find((p: any) => p.name === name);
const going = async (f: F, id: string, ids: string[]) => { const t = (await f.send('GET', `/api/trips/${id}`)).body; const r = await f.send('PATCH', `/api/trips/${id}`, { revision: t.revision, memberIds: ids }); assert.equal(r.status, 200, r.text); };
const rate = (f: F, id: string, place: string, member: string, stars: number | null, key = KEY) => f.send('PUT', `/api/trips/${id}/village/places/${place}/stars`, { memberId: member, stars }, key);
const suggestion = (over: any = {}) => ({ name: 'Birch Point Lodge', kind: 'rental', town: 'Bolton Landing', url: 'https://stays.example.com/birch-point', image: 'https://pictures.example.com/birch.jpg', sleeps: 14, price: { amountMinor: 420000, currency: 'USD', basis: 'stay', fees: 'extra' }, ...over });
const kid = async (f: F, i: number) => (await createApiKey(f.db, 'Kid tablet', 'display', { owner: f.people[i].id, deviceKind: 'kid' })).key;
const wall = async (f: F) => (await createApiKey(f.db, 'Wall', 'display', { owner: 'shared', deviceKind: 'wall' })).key;

/** The Rivers (their group) share "Lake week" with the Parkers and the Nolans, who accept. */
async function setup() {
  const s = await family('The Rivers'), a = await family('The Parkers'), b = await family('The Nolans');
  await addPeople(s, ['Alex', true], ['Sam', true], ['Maya', false], ['Leo', false]);
  await addPeople(a, ['Casey', true], ['Riley', false]);
  await addPeople(b, ['Jordan', true], ['Quinn', true], ['Avery', false]);
  const la = await link(s, a), lb = await link(s, b);
  const g = (await s.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699', emoji: '🛶' })).body;
  for (const l of [la, lb]) await s.send('PUT', `/api/village/groups/${g.id}/families/${l.onA}`);
  await flush(s, a, b);
  const t = (await s.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17', memberIds: s.people.map((p) => p.id) })).body;
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  await flush(s, a, b);
  const ta = await accept(a), tb = await accept(b);
  await flush(s, a, b);
  wire.length = 0; fetched.length = 0;
  return { s, a, b, g, la, lb, ts: t.id as string, ta, tb };
}
const add = async (f: F, id: string, over: any = {}) => { const r = await f.send('POST', `/api/trips/${id}/village/places`, suggestion(over)); assert.equal(r.status, 201, r.text); return r.body.places.find((p: any) => p.name === (over.name ?? 'Birch Point Lodge')); };

const amounts = (body: any) => ({ split: body.split, prices: body.places.map((p: any) => [p.price ?? null, p.total ?? null, p.each ?? null, p.ours ?? null]) });

test('amounts are for grown-ups: an everyday key with no kind of its own gets none, like a wall; a full-access key and a grown-up’s device do', async () => {
  const { s, ts } = await setup();
  await add(s, ts);
  const everyday = (await createApiKey(s.db, 'Kitchen display', 'display', { owner: 'shared' })).key;
  const nobodys = (await createApiKey(s.db, 'Dashboard', 'display')).key;
  const kids = (await createApiKey(s.db, 'Script', 'display', { owner: s.people[2].id })).key;
  const grownUp = (await createApiKey(s.db, 'Phone', 'display', { owner: s.people[0].id })).key;
  const full = (await createApiKey(s.db, 'Backup script', 'admin')).key;
  const control = await wall(s);
  for (const key of [control, everyday, nobodys, kids]) assert.deepEqual(amounts(await places(s, ts, key)), { split: null, prices: [[null, null, null, null]] });
  for (const key of [grownUp, full]) assert.equal((await places(s, ts, key)).places[0].price.amountMinor, 420000);
});

test('a rating never says how many people a family is before it has sent a headcount, and says it again no more once it can’t go', async () => {
  const { s, a, ts, ta } = await setup();
  await addPeople(a, ['Morgan', false], ['Drew', false]); // the Parkers: four people
  const p = await add(s, ts);
  await flush(s, a);
  await a.send('PUT', `/api/trips/${ta}/village/rsvp`, { answer: 'no' });
  await flush(a, s);
  const aPlace = await named(a, ta, 'Birch Point Lodge');
  assert.equal((await rate(a, ta, aPlace.id, a.people[0].id, 4)).status, 200);
  await flush(a, s, a, s);
  const theirs = (await named(s, ts, 'Birch Point Lodge')).ratings.find((r: any) => r.family.name === 'The Parkers');
  assert.deepEqual([theirs.rated, theirs.of], [1, null], 'their rating arrived; how many could rate isn’t known');
  const said = () => wire.filter((w) => w.to === s.origin && w.msg.type === 'trip.rating').map((w) => [w.msg.rated, w.msg.of]);
  assert.deepEqual(said().at(-1), [1, 1]);
  // Going with people picked: the headcount says how many already, so the rating may too.
  await a.send('PUT', `/api/trips/${ta}/village/rsvp`, { answer: 'yes' });
  await going(a, ta, a.people.slice(0, 3).map((x) => x.id));
  await flush(a, s, a, s);
  assert.deepEqual(said().at(-1), [1, 3]);
  assert.equal((await named(s, ts, p.name)).ratings.find((r: any) => r.family.name === 'The Parkers').of, 3);
  // Back to Can't go: what was said is put right.
  await a.send('PUT', `/api/trips/${ta}/village/rsvp`, { answer: 'no' });
  await flush(a, s, a, s);
  assert.deepEqual(said().at(-1), [1, 1]);
  assert.equal((await named(s, ts, p.name)).ratings.find((r: any) => r.family.name === 'The Parkers').of, null);
  assert.equal((await named(a, ta, p.name)).ratings.find((r: any) => r.family.mine).of, 3, 'at home the family still sees its own count');
});

test('suggestions sent at the same moment stay within the 20 places a family can add', async () => {
  const { s, ts } = await setup();
  for (let i = 0; i < 18; i++) await add(s, ts, { name: `Place ${i}` });
  await Promise.all(Array.from({ length: 6 }, (_, i) => s.send('POST', `/api/trips/${ts}/village/places`, suggestion({ name: `Rush ${i}` }))));
  const n = s.db.prepare("SELECT count(*) n FROM village_trip_parts WHERE trip_id = ? AND kind = 'place' AND family = ''").bind(ts).first().n;
  assert.ok(n <= 20, `${n} places kept`);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...new Array(40).fill(1)]);
const picture = (body: BodyInit, type = 'image/png', headers: Record<string, string> = {}) => () => new Response(body, { headers: { 'content-type': type, ...headers } });
const look = (f: F, id: string, place: string, key = KEY) => f.app.request(`/api/trips/${id}/village/places/${place}/image`, { headers: { Authorization: `Bearer ${key}`, 'X-Forwarded-For': '203.0.113.9' } }, f.env);
const copies = (f: F) => f.db.prepare('SELECT count(*) n FROM village_place_images').first().n;

test('a place’s picture is fetched each time it’s shown and passed on like a stay’s own; no copy is kept; it stops with the place', async () => {
  const { s, a, ta, ts } = await setup();
  const url = 'https://pictures.example.net/cabin.png', next = 'https://pictures.example.net/porch.png';
  sites.set(url, picture(PNG, 'image/png', { etag: '"cabin-1"', 'set-cookie': 'visit=1' })); sites.set(next, picture(PNG));
  const mine = await add(s, ts, { image: url });
  await flush(s, a);
  const pl = await named(a, ta, 'Birch Point Lodge');
  assert.deepEqual(fetched, [], 'never on arrival');
  for (const key of [KEY, await kid(a, 1), await wall(a)]) {
    const r = await look(a, ta, pl.id, key);
    assert.equal(r.status, 200);
    assert.deepEqual(['content-type', 'cache-control', 'etag', 'set-cookie'].map((h) => r.headers.get(h)), ['image/png', 'private, max-age=604800', '"cabin-1"', null]);
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  }
  assert.deepEqual(fetched, [url, url, url]);
  assert.ok(!sentHeaders.some((h) => /203\.0\.113\.9|bearer/i.test(h)), 'the site hears nothing about who looks');
  await s.send('PUT', `/api/trips/${ts}/village/places/${mine.id}`, suggestion({ image: next }));
  await flush(s, a);
  fetched.length = 0;
  assert.equal((await look(a, ta, pl.id)).status, 200);
  assert.deepEqual(fetched, [next]);
  assert.equal(copies(a), 0);
  assert.equal((await a.send('GET', '/api/photos/quota')).body.usedBytes, 0);
  await s.send('DELETE', `/api/trips/${ts}/village/places/${mine.id}`);
  await flush(s, a);
  fetched.length = 0;
  for (const [f, trip, id] of [[a, ta, pl.id], [s, ts, mine.id]] as const) assert.equal((await look(f, trip, id)).status, 404);
  assert.deepEqual(fetched, []);
});

test('only a JPEG, PNG, WebP or GIF of at most 8 MB from a public https address is passed on, also after a redirect', async () => {
  const { s, a, ta, ts } = await setup();
  const at = (x: string) => `https://pictures.example.net/${x}`;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>', moved = (to: string) => () => new Response(null, { status: 302, headers: { location: to } });
  const big = new Uint8Array(MAX_RECIPE_IMAGE_BYTES + 1); big.set(PNG);
  sites.set(at('big'), picture(big));
  sites.set(at('page'), picture('<html>', 'text/html'));
  sites.set(at('svg'), picture(svg, 'image/svg+xml'));
  sites.set(at('fake'), picture(svg));
  sites.set(at('lan'), moved('https://192.168.1.10/cabin.png'));
  sites.set(at('http'), moved('http://pictures.example.net/cabin.png'));
  sites.set(at('moved'), moved(at('cabin.png'))); sites.set(at('cabin.png'), picture(PNG));
  const want: Record<string, number> = { down: 502, big: 502, page: 502, svg: 502, fake: 502, lan: 400, http: 400, moved: 200 };
  for (const x of Object.keys(want)) await add(s, ts, { name: x, image: at(x) });
  await flush(s, a);
  a.env.ALLOW_PRIVATE_FEED_URLS = '1'; // for the family's own feeds, never for another family's link
  fetched.length = 0;
  for (const p of (await places(a, ta)).places) assert.equal((await look(a, ta, p.id)).status, want[p.name], p.name);
  assert.ok(fetched.every((u) => u.startsWith('https://pictures.example.net/')), fetched.join(' '));
  assert.equal(copies(a), 0);
});

test('leaving a trip stops its places’ pictures at once', async () => {
  const { s, a, ta, ts } = await setup();
  const url = 'https://pictures.example.net/dock.png'; sites.set(url, picture(PNG));
  await add(s, ts, { image: url });
  await flush(s, a);
  const { id } = await named(a, ta, 'Birch Point Lodge');
  assert.equal((await look(a, ta, id)).status, 200);
  const left = await a.send('POST', `/api/trips/${ta}/village/leave`, { keep: true });
  fetched.length = 0;
  for (const trip of [ta, left.body.tripId]) assert.equal((await look(a, trip, id)).status, 404);
  assert.deepEqual(fetched, []);
});

test('copies kept by an earlier version are cleared once when it updates', () => {
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  db.exec("INSERT INTO trips (id, data, created_at, updated_at) VALUES ('t1', '{}', '2026-12-31', '2026-12-31'); INSERT INTO village_place_images VALUES ('t1', 'p1', 'https://pictures.example.net/a.png', 'image/png', x'89', '2026-12-31'); DELETE FROM _migrations WHERE name LIKE '0217%'");
  applyMigrations(db, './migrations');
  assert.equal(db.prepare('SELECT count(*) n FROM village_place_images').first().n, 0);
});

test('a kid\'s own device rates only as the kid; a wall rates only people going; a connected app gets nothing', async () => {
  const { s, ts } = await setup();
  const p = await add(s, ts);
  const maya = await kid(s, 2);
  assert.equal((await rate(s, ts, p.id, s.people[3].id, 5, maya)).status, 403, 'Maya rates for Leo');
  assert.equal((await rate(s, ts, p.id, s.people[2].id, 5, maya)).status, 200);
  const r = await s.app.request(`/api/trips/${ts}/village/places`, { headers: { Authorization: `Bearer ${KEY}`, 'X-Kinwall-Source': 'mcp' } }, s.env);
  assert.equal(r.status, 403);
});

test('a family off the trip, or one forging another family, gets no place, rating or headcount in', async () => {
  const { s, a, b, g, ts, ta, tb } = await setup();
  // The Nolans leave; their old signed place and a new one are refused on the Parkers' copy.
  await b.send('POST', `/api/trips/${tb}/village/places`, suggestion({ name: 'Nolan cabin' }));
  await flush(b, s, a);
  const old = wire.find((w) => w.to === a.origin && w.msg.type === 'trip.place' && w.msg.place.name === 'Nolan cabin')!.msg;
  await b.send('POST', `/api/trips/${tb}/village/leave`, { keep: false });
  await flush(b, s, a, s, a);
  assert.equal(await named(a, ta, 'Nolan cabin'), undefined);
  await deliver(a, s, old);
  const { sig: _s, ...base } = old;
  const fresh = await signMessage(b.env, { ...base, updatedAt: new Date().toISOString(), place: { ...base.place, id: crypto.randomUUID(), name: 'Nolan cabin 2' } });
  await deliver(a, s, fresh);
  assert.equal(await named(a, ta, 'Nolan cabin'), undefined);
  assert.equal(await named(a, ta, 'Nolan cabin 2'), undefined);
  // Nobody can put a rating in the Parkers' name.
  const pl = await add(s, ts);
  await flush(s, a);
  const forged = { type: 'trip.rating', groupId: g.id, tripId: base.tripId, tripFamily: s.origin, family: { url: a.origin, name: 'The Parkers' }, updatedAt: new Date().toISOString(), placeFamily: s.origin, placeId: pl.id, average: 1, rated: 2, of: 2, sig: 'A'.repeat(86) };
  assert.equal(await deliver(b, s, forged), 403);
});

test('stop sharing leaves no stars, ratings, headcounts or chosen place behind', async () => {
  const { s, a, ts, ta } = await setup();
  const p = await add(s, ts);
  await rate(s, ts, p.id, s.people[0].id, 5);
  await s.send('PUT', `/api/trips/${ts}/village/places`, { chosen: p.id });
  await flush(s, a);
  const ap = await named(a, ta, 'Birch Point Lodge');
  await rate(a, ta, ap.id, a.people[0].id, 3);
  await flush(a, s);
  assert.equal((await s.send('DELETE', `/api/trips/${ts}/village`)).status, 200);
  await flush(s, a, s, a);
  for (const f of [s, a]) {
    assert.equal(f.db.prepare('SELECT count(*) n FROM trip_place_stars').first().n, 0, `${f.name}: stars`);
    assert.equal(f.db.prepare("SELECT count(*) n FROM village_trip_parts WHERE kind IN ('place','rating','heads')").first().n, 0, `${f.name}: parts`);
  }
});
