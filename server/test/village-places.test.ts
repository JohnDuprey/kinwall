// Picking a place together (village-places.ts, docs/using/village.md): families on a shared trip suggest
// places to stay and rate them. What goes between the families is a suggestion's public fields, a
// family's average and a headcount, never a person, a note or a booking detail; amounts are for grown-ups
// only; who may change what; score and split maths; leaving, taking off and late or repeated messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage, signMessage, stayLinkExchange } from '../src/village.ts';
import { createApiKey } from '../src/auth.ts';
import { decrypt } from '../src/crypto.ts';
import { overallScore, placeTotal, splitPlace } from '../src/village-places.ts';

const KEY = 'places_fake_admin';
const peers = new Map<string, any>();
const wire: { to: string; msg: any; status: number }[] = [];
const offline = new Set<string>();
const fetched: string[] = []; // anything asked of an address that isn't a family here
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  const p = peers.get(u.origin);
  if (p && offline.has(u.origin)) return new Response('{}', { status: 503 });
  if (!p) { fetched.push(u.href); return new Response('{}', { status: 503 }); }
  const res = await p.app.request(u.pathname + u.search, init, p.env);
  if (u.pathname === '/api/village/inbox') wire.push({ to: u.origin, msg: JSON.parse(String(init.body)), status: res.status });
  return res;
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${23100 + ++seq}`;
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

// ---- maths ----

test('places: the overall score is the average of the family averages, whatever their size', () => {
  assert.equal(overallScore([4, 4.8, 4.7]), 4.5);
  assert.equal(overallScore([5, null, 1]), 3, 'a family with no rating is left out');
  assert.equal(overallScore([null, null]), null);
});

test('places: a price is worked out for the trip, then split by family or by person', () => {
  const price = (amountMinor: number, basis: any) => ({ amountMinor, currency: 'USD', basis, fees: 'unknown' as const });
  assert.equal(placeTotal(price(420000, 'stay'), null, 0), 420000);
  assert.equal(placeTotal(price(20000, 'night'), 7, 0), 140000);
  assert.equal(placeTotal(price(20000, 'night'), null, 0), null, 'no dates: only the listed price');
  assert.equal(placeTotal(price(140000, 'week'), 7, 0), 140000);
  assert.equal(placeTotal(price(140000, 'week'), 10, 0), 200000);
  assert.equal(placeTotal(price(140000, 'week'), null, 0), null);
  assert.equal(placeTotal(price(15000, 'person'), null, 9), 135000);
  assert.equal(placeTotal(price(15000, 'person'), 7, 0), null, 'nobody has said who is going');
  assert.equal(placeTotal(price(15000, null), 7, 9), null, 'nobody knows what the price is for');
  assert.deepEqual(splitPlace(420000, 'family', { ways: 4, people: 9, ours: 2 }), { each: 105000, ours: 105000 });
  assert.deepEqual(splitPlace(420000, 'person', { ways: 4, people: 9, ours: 2 }), { each: 46667, ours: 93333 });
  assert.deepEqual(splitPlace(420000, 'person', { ways: 4, people: 9, ours: null }), { each: 46667, ours: null });
  assert.deepEqual(splitPlace(420000, 'person', { ways: 4, people: 0, ours: null }), { each: null, ours: null });
});

// ---- between families ----

test('places: a suggestion reaches every family on the trip with only its public fields, and nothing is fetched', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  const refused = await a.send('POST', `/api/trips/${ta}/village/places`, suggestion({ notes: 'FAKE-NOTE' }));
  assert.equal(refused.status, 400, 'a note has no place in a suggestion');
  await add(a, ta);
  await flush(a, s, b);
  const sent = wire.filter((w) => w.msg.type === 'trip.place');
  assert.deepEqual([...new Set(sent.map((w) => w.to))].sort(), [s.origin, b.origin].sort());
  for (const { msg } of sent) {
    assert.deepEqual(Object.keys(msg.place).sort(), ['id', 'image', 'kind', 'name', 'price', 'sleeps', 'town', 'url']);
    assert.deepEqual(Object.keys(msg.place.price).sort(), ['amountMinor', 'basis', 'currency', 'fees']);
    assert.ok(msg.sig, 'signed');
  }
  assert.ok(!/Casey|Riley|notes|booking|details/.test(JSON.stringify(sent)), 'no person, note or booking');
  for (const [f, id] of [[s, ts], [b, tb]] as const) {
    const p = await named(f, id, 'Birch Point Lodge');
    assert.deepEqual([p.town, p.sleeps, p.url, p.addedBy.name, p.addedBy.mine, p.price.amountMinor], ['Bolton Landing', 14, 'https://stays.example.com/birch-point', 'The Parkers', false, 420000]);
  }
  assert.deepEqual(fetched, [], 'no listing page or picture asked for on receipt');
});

test('places: only the average and how many rated goes out; the hub and the others never see who gave what', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await going(b, tb, b.people.map((p) => p.id));
  const p = await add(a, ta);
  await flush(a, s, b);
  const atB = await named(b, tb, 'Birch Point Lodge');
  for (const [i, stars] of [[0, 5], [1, 4], [2, 2]] as const) assert.equal((await rate(b, tb, atB.id, b.people[i].id, stars)).status, 200);
  await flush(b, s, a);
  const said = wire.filter((w) => w.msg.type === 'trip.rating');
  assert.ok(said.length > 0);
  for (const { msg } of said) assert.deepEqual(Object.keys(msg).filter((k) => k !== 'to').sort(), ['average', 'family', 'groupId', 'of', 'placeFamily', 'placeId', 'rated', 'sig', 'tripFamily', 'tripId', 'type', 'updatedAt']);
  const all = JSON.stringify(wire);
  for (const who of b.people) assert.ok(!all.includes(who.id) && !all.includes(who.name), `${who.name} never leaves`);
  const atA = await named(a, ta, 'Birch Point Lodge');
  assert.deepEqual(atA.ratings.find((r: any) => r.family.name === 'The Nolans'), { family: { url: b.origin, name: 'The Nolans', mine: false }, average: 3.7, rated: 3, of: 3 });
  assert.deepEqual(atA.stars, [], 'only our own family’s stars, by person');
  assert.equal(atA.overall, 3.7);
  // Every family counts the same: one person at 1 against three at 3.7.
  await rate(a, ta, p.id, a.people[0].id, 1);
  await flush(a, s, b);
  assert.equal((await named(s, ts, 'Birch Point Lodge')).overall, 2.4); // (3.7 + 1) / 2 = 2.35
  assert.equal((await named(b, tb, 'Birch Point Lodge')).overall, 2.4);
  // Cleared again: that family is left out.
  await rate(a, ta, p.id, a.people[0].id, null);
  await flush(a, s, b);
  assert.equal((await named(s, ts, 'Birch Point Lodge')).overall, 3.7);
});

test('places: a headcount is only a number, sent after Going or Maybe, changed with the people and taken back', async () => {
  const { s, a, b, ts, ta } = await setup();
  await add(s, ts);
  const missing = async (f: F, id: string) => (await places(f, id)).split.missing.map((x: any) => x.name).sort();
  assert.deepEqual(wire.filter((w) => w.msg.type === 'trip.heads'), [], 'the Rivers picked people but have not answered');
  assert.equal((await s.send('PUT', `/api/trips/${ts}/village/rsvp`, { answer: 'maybe' })).status, 200);
  await going(a, ta, a.people.map((p) => p.id));
  await flush(s, a, b);
  const heads = wire.filter((w) => w.msg.type === 'trip.heads');
  for (const { msg } of heads) assert.deepEqual(Object.keys(msg).filter((k) => k !== 'to').sort(), ['count', 'family', 'groupId', 'sig', 'tripFamily', 'tripId', 'type', 'updatedAt']);
  const said = JSON.stringify(heads.map(({ msg: { sig, ...rest } }) => rest)); // not the signature: random letters can spell "Sam"
  for (const who of [...s.people, ...a.people]) { assert.ok(!JSON.stringify(wire).includes(who.id), 'no person id'); assert.ok(!said.includes(who.name), said); }
  assert.equal((await places(s, ts)).split.people, 6);
  assert.deepEqual(await missing(s, ts), ['The Nolans']);
  await going(a, ta, [a.people[0].id]);
  await flush(a, s, b);
  assert.equal((await places(s, ts)).split.people, 5);
  // Can't go: the number is taken back, and the family is out of the split.
  await a.send('PUT', `/api/trips/${ta}/village/rsvp`, { answer: 'no' });
  await flush(a, s, b);
  assert.equal(wire.filter((w) => w.msg.type === 'trip.heads').at(-1)!.msg.count, null);
  const split = (await places(s, ts)).split;
  assert.deepEqual([split.people, split.ways], [4, 2]);
  assert.deepEqual(await missing(s, ts), ['The Nolans']);
});

test('places: a price per person has no total or family share until every family has said how many are coming', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await add(s, ts, { price: { amountMinor: 10000, currency: 'USD', basis: 'person', fees: 'included' } });
  await s.send('PUT', `/api/trips/${ts}/village/rsvp`, { answer: 'yes' });
  await going(a, ta, a.people.map((p) => p.id));
  await flush(s, a, b);
  const { people, ours } = (await places(s, ts)).split;
  const amounts = async () => { const p = await named(s, ts, 'Birch Point Lodge'); return [p.total, p.each, p.ours]; };
  assert.deepEqual(await amounts(), [null, null, null], 'the Nolans have not said, so a family share would be too low');
  await s.send('PUT', `/api/trips/${ts}/village/places`, { split: 'person' });
  assert.deepEqual(await amounts(), [null, 10000, 10000 * ours], 'what we pay for our own people is known');
  await going(b, tb, [b.people[0].id]);
  await flush(b, s, a);
  assert.deepEqual(await amounts(), [10000 * (people + 1), 10000, 10000 * ours]);
});

test('places: a removed member no longer counts in what other families were told', async () => {
  const { s, a, b, ts, ta } = await setup();
  await going(a, ta, a.people.map((p) => p.id));
  await flush(a, s, b);
  assert.equal((await places(s, ts)).split.people, 2);
  assert.equal((await a.send('DELETE', `/api/members/${a.people[1].id}`)).status, 200);
  await flush(a, s, b);
  assert.equal((await places(s, ts)).split.people, 1);
});

// ---- who sees and does what ----

test('places: kids and walls get links and pictures but no amount of any kind, and rate only as they may', async () => {
  const { s, a, b, ts, ta } = await setup();
  await s.send('PUT', `/api/trips/${ts}/village/rsvp`, { answer: 'yes' });
  await add(s, ts, { name: 'Pine Cabin', price: { amountMinor: 987654, currency: 'USD', basis: 'night', fees: 'included' } });
  await flush(s, a, b);
  const maya = await kid(s, 2), screen = await wall(s);
  for (const key of [maya, screen]) {
    const r = await s.send('GET', `/api/trips/${ts}/village/places`, undefined, key);
    assert.equal(r.status, 200, r.text);
    assert.ok(!/987654|6913578|amountMinor|currency|"total"|"each"|"price"/.test(r.text), r.text);
    assert.equal(r.body.split, null);
    const p = r.body.places[0];
    assert.deepEqual([p.url, p.image], ['https://stays.example.com/birch-point', 'https://pictures.example.com/birch.jpg']);
    for (const [method, path, body] of [['POST', '', suggestion()], ['PUT', '', { split: 'person' }], ['PUT', `/${p.id}`, suggestion()], ['DELETE', `/${p.id}`, undefined]] as const) {
      assert.equal((await s.send(method, `/api/trips/${ts}/village/places${path}`, body, key)).status, 403, `${method} ${path}`);
    }
  }
  const p = await named(s, ts, 'Pine Cabin');
  assert.equal(p.total, 987654 * 7);
  assert.equal((await rate(s, ts, p.id, s.people[2].id, 5, maya)).status, 200, 'a kid rates as themselves');
  const other = await rate(s, ts, p.id, s.people[3].id, 1, maya);
  assert.equal(other.status, 403, 'never as someone else');
  assert.equal((await rate(s, ts, p.id, s.people[3].id, 4, screen)).status, 200, 'a wall rates as whoever it asked');
  assert.deepEqual((await named(s, ts, 'Pine Cabin')).stars.map((x: any) => x.stars).sort(), [4, 5]);
  // The other family's wall gets none either.
  const theirs = await a.send('GET', `/api/trips/${ta}/village/places`, undefined, await wall(a));
  assert.ok(theirs.body.places.length === 1 && !/987654|amountMinor|"price"/.test(theirs.text));
  for (const stars of [0, 6, 2.5]) assert.equal((await rate(s, ts, p.id, s.people[0].id, stars)).status, 400);
});

test('places: only people going rate, once the family has said who is; helpers never', async () => {
  const { s, a, b, ts, ta } = await setup();
  const mine = await add(a, ta);
  assert.equal((await rate(a, ta, mine.id, a.people[1].id, 4)).status, 200, 'nobody picked yet: anyone in the family');
  await going(a, ta, [a.people[0].id]);
  assert.equal((await rate(a, ta, mine.id, a.people[1].id, 5)).status, 403);
  await flush(a, s, b);
  assert.equal((await named(s, ts, 'Birch Point Lodge')).ratings.find((r: any) => r.family.name === 'The Parkers').average, null, 'a rating by someone not going no longer counts');
  const helper = (await a.send('POST', '/api/members', { name: 'Robin', color: '#336699', helper: true })).body;
  await going(a, ta, []);
  assert.equal((await rate(a, ta, mine.id, helper.id, 5)).status, 403);
});

test('places: a connected app reaches none of it, on either side', async () => {
  const { s, a, b, ts, ta } = await setup();
  await add(s, ts); await flush(s, a, b);
  for (const [f, id] of [[s, ts], [a, ta]] as const) {
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    const reg = (await f.send('POST', '/oauth/register', { client_name: 'Assistant', redirect_uris: [redirect] })).body;
    const verifier = Buffer.from(randomBytes(32)).toString('base64url');
    const approved = (await f.send('POST', '/api/authorizations/approve', { decision: 'approve', client_id: reg.client_id, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: 'admin', owner: 'shared' })).body;
    const form = new URLSearchParams({ grant_type: 'authorization_code', code: new URL(approved.redirect).searchParams.get('code')!, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect });
    const token = ((await (await f.app.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() }, f.env)).json()) as any).access_token;
    const p = await named(f, id, 'Birch Point Lodge');
    for (const [method, path, body] of [['GET', '', undefined], ['POST', '', suggestion()], ['GET', `/${p.id}/image`, undefined], ['PUT', `/${p.id}/stars`, { memberId: f.people[0].id, stars: 5 }]] as const) {
      assert.equal((await f.send(method, `/api/trips/${id}/village/places${path}`, body, token)).status, 403, `${method} ${path}`);
    }
    assert.ok(!(await f.send('GET', `/api/trips/${id}`, undefined, token)).text.includes('Birch Point'));
    const mcp = await f.app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_trip', arguments: { trip: id } } }) }, f.env);
    assert.ok(!(await mcp.text()).includes('Birch Point'));
    assert.ok(!(await f.send('GET', '/api/export')).text.includes('Birch Point'), 'nor a backup');
  }
});

test('places: only the family that added one changes it; the sharing family takes any off, for everyone', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await add(a, ta); await add(b, tb, { name: 'Heron Cove House' });
  await flush(a, b, s, a, b);
  const atS = await named(s, ts, 'Birch Point Lodge'), atB = await named(b, tb, 'Birch Point Lodge');
  assert.equal((await s.send('PUT', `/api/trips/${ts}/village/places/${atS.id}`, suggestion({ name: 'Changed' }))).status, 403);
  assert.equal((await b.send('PUT', `/api/trips/${tb}/village/places/${atB.id}`, suggestion({ name: 'Changed' }))).status, 403);
  assert.equal((await b.send('DELETE', `/api/trips/${tb}/village/places/${atB.id}`)).status, 403);
  const mine = await named(a, ta, 'Birch Point Lodge');
  assert.equal((await a.send('PUT', `/api/trips/${ta}/village/places/${mine.id}`, suggestion({ sleeps: 12 }))).status, 200);
  await flush(a, s, b);
  assert.equal((await named(b, tb, 'Birch Point Lodge')).sleeps, 12);
  assert.equal((await s.send('DELETE', `/api/trips/${ts}/village/places/${atS.id}`)).status, 200);
  await flush(s, a, b);
  for (const [f, id] of [[s, ts], [a, ta], [b, tb]] as const) assert.deepEqual((await places(f, id)).places.map((p: any) => p.name), ['Heron Cove House'], f.name);
  // The place it came from sends nothing back, and the old message doesn't return it.
  const old = wire.filter((w) => w.msg.type === 'trip.place' && w.msg.place.name === 'Birch Point Lodge' && w.to === s.origin);
  for (const w of old) await deliver(s, a, w.msg);
  assert.equal(await named(s, ts, 'Birch Point Lodge'), undefined);
});

test('places: only the sharing family chooses, undoes, closes ratings and picks the split; every family sees it', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await add(a, ta); await flush(a, s, b);
  const mine = await named(a, ta, 'Birch Point Lodge'), atS = await named(s, ts, 'Birch Point Lodge');
  for (const body of [{ chosen: mine.id }, { closed: true }, { split: 'person' }]) assert.equal((await a.send('PUT', `/api/trips/${ta}/village/places`, body)).status, 403);
  assert.equal((await places(a, ta)).canManage, false);
  assert.equal((await s.send('PUT', `/api/trips/${ts}/village/places`, { chosen: 'nope' })).status, 404);
  const set = await s.send('PUT', `/api/trips/${ts}/village/places`, { chosen: atS.id, closed: true, split: 'person' });
  assert.equal(set.status, 200, set.text);
  await flush(s, a, b);
  for (const [f, id] of [[a, ta], [b, tb]] as const) {
    const r = await places(f, id);
    const p = r.places[0];
    assert.deepEqual([r.chosen, r.closed, r.split.mode], [p.id, true, 'person']);
    assert.equal((await rate(f, id, p.id, f.people[0].id, 5)).status, 409, 'ratings are closed');
  }
  await s.send('PUT', `/api/trips/${ts}/village/places`, { chosen: null, closed: false });
  await flush(s, a, b);
  const after = await places(b, tb);
  assert.deepEqual([after.chosen, after.closed, after.split.mode], [null, false, 'person']);
  // Another family can't say so for them, even signed by itself.
  const forged = await signMessage(b.env, { ...wire.find((w) => w.msg.type === 'trip.places')!.msg, sig: undefined, family: { url: b.origin, name: b.name }, at: new Date().toISOString(), closed: true });
  assert.notEqual((await deliver(s, b, forged), (await places(s, ts)).closed), true);
});

// ---- leaving, taking off, blocking, late and repeated ----

test('places: leaving takes a family’s places, ratings and headcount from everyone; invited again it starts clean', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await add(a, ta); await add(s, ts, { name: 'Pine Cabin' });
  await going(a, ta, a.people.map((p) => p.id));
  await flush(a, s, b);
  await rate(a, ta, (await named(a, ta, 'Pine Cabin')).id, a.people[0].id, 5);
  await rate(b, tb, (await named(b, tb, 'Birch Point Lodge')).id, b.people[0].id, 2);
  await flush(a, b, s, a, b);
  const old = wire.filter((w) => w.to === s.origin && w.msg.family?.url === a.origin && /^trip\.(place|rating|heads)$/.test(w.msg.type)).map((w) => w.msg);
  assert.ok(old.length >= 3);
  assert.equal((await a.send('POST', `/api/trips/${ta}/village/leave`, { keep: true })).status, 200);
  await flush(a, s, b);
  const gone = async () => { for (const [f, id] of [[s, ts], [b, tb]] as const) {
    const r = await places(f, id);
    assert.deepEqual(r.places.map((p: any) => [p.name, p.overall]), [['Pine Cabin', null]], f.name);
    assert.ok(!JSON.stringify(r).includes('The Parkers'));
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM village_trip_parts WHERE family = ?").bind(a.origin).first().n, 0);
  } };
  await gone();
  assert.equal(a.db.prepare('SELECT count(*) AS n FROM trip_place_stars').first().n, 0);
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM trip_place_stars').first().n, 0, 'stars for a place that went, go');
  for (const m of old) await deliver(s, a, m); // late or replayed after leaving
  await gone();
  assert.equal((await s.send('POST', `/api/trips/${ts}/village/invites`, { families: [a.origin] })).status, 200);
  await flush(s, a, b);
  const again = await accept(a);
  await flush(a, s, b, a);
  for (const m of old) await deliver(s, a, m); // from before this invitation
  await gone0();
  async function gone0() { const r = await places(s, ts); assert.deepEqual(r.places.map((p: any) => p.name), ['Pine Cabin']); assert.equal(r.places[0].overall, null); }
  assert.deepEqual((await places(a, again)).places.map((p: any) => p.name), ['Pine Cabin'], 'what the others suggested comes along');
});

test('places: taking a family off, blocking and stop sharing remove it all', async () => {
  const { s, a, b, lb, ts, ta, tb } = await setup();
  await add(a, ta); await add(b, tb, { name: 'Heron Cove House' }); await add(s, ts, { name: 'Pine Cabin' });
  await flush(a, b, s, a, b);
  assert.equal((await s.send('DELETE', `/api/trips/${ts}/village/invites?family=${encodeURIComponent(a.origin)}`)).status, 200);
  await flush(s, a, b);
  assert.deepEqual((await places(b, tb)).places.map((p: any) => p.name).sort(), ['Heron Cove House', 'Pine Cabin']);
  assert.equal(a.db.prepare("SELECT count(*) AS n FROM village_trip_parts").first().n, 0, 'and none of it stays with them');
  assert.equal((await s.send('POST', `/api/village/links/${lb.onA}/block`)).status, 200);
  await flush(s, a, b);
  assert.deepEqual((await places(s, ts)).places.map((p: any) => p.name), ['Pine Cabin']);
  await rate(s, ts, (await named(s, ts, 'Pine Cabin')).id, s.people[0].id, 5);
  assert.equal((await s.send('DELETE', `/api/trips/${ts}/village`)).status, 200);
  for (const table of ['village_trip_parts', 'trip_place_stars']) assert.equal(s.db.prepare(`SELECT count(*) AS n FROM ${table}`).first().n, 0, table);
  assert.equal((await s.send('GET', `/api/trips/${ts}/village/places`)).status, 404);
});

test('places: a price waiting for a family that has been taken off is never delivered', async () => {
  const { s, a, b, ts } = await setup();
  offline.add(a.origin);
  await add(s, ts);
  await settle();
  assert.ok(s.db.prepare("SELECT 1 FROM village_outbox WHERE mtype = 'trip.place'").first(), 'waiting while they are offline');
  await s.send('DELETE', `/api/trips/${ts}/village/invites?family=${encodeURIComponent(a.origin)}`);
  wire.length = 0; offline.clear();
  await flush(s, a, b);
  assert.deepEqual(wire.filter((w) => w.to === a.origin && w.msg.type === 'trip.place'), []);
});

test('places: older, repeated, unsigned, far-off and oversized messages change nothing', async () => {
  const { s, a, b, ts, ta } = await setup();
  const p = await add(a, ta, { sleeps: 10 });
  await flush(a, s, b);
  const first = wire.find((w) => w.to === s.origin && w.msg.type === 'trip.place')!.msg;
  await a.send('PUT', `/api/trips/${ta}/village/places/${p.id}`, suggestion({ sleeps: 12 }));
  await flush(a, s, b);
  await deliver(s, a, first);
  assert.equal((await named(s, ts, 'Birch Point Lodge')).sleeps, 12);
  const base = { ...first, sig: undefined, to: undefined };
  assert.equal(await deliver(s, a, { ...first, place: { ...first.place, name: 'Forged' } }), 403);
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  assert.equal(await deliver(s, a, await signMessage(a.env, { ...base, updatedAt: at(3 * 86400_000) })), 400);
  for (const place of [{ url: 'http://stays.example.com/x' }, { url: 'javascript:alert(1)' }, { image: 'https://127.0.0.1/x.jpg' }, { image: 'https://u:p@example.com/x.jpg' }, { name: 'x'.repeat(201) }, { price: { amountMinor: -1, currency: 'USD' } }, { price: { amountMinor: 1.5, currency: 'USD' } }]) {
    assert.equal(await deliver(s, a, await signMessage(a.env, { ...base, updatedAt: at(1000), place: { ...first.place, ...place } })), 400, JSON.stringify(place));
  }
  const rating = { type: 'trip.rating', groupId: first.groupId, tripId: first.tripId, tripFamily: s.origin, family: first.family, placeFamily: a.origin, placeId: p.id, updatedAt: at(1000) };
  for (const bad of [{ average: 6, rated: 1, of: 1 }, { average: 3, rated: 0, of: 2 }, { average: 3, rated: 3, of: 2 }, { average: null, rated: 1, of: 2 }]) assert.equal(await deliver(s, a, await signMessage(a.env, { ...rating, ...bad })), 400, JSON.stringify(bad));
  // Someone else's rating isn't theirs to send.
  assert.equal(await deliver(s, a, await signMessage(a.env, { ...rating, average: 5, rated: 1, of: 1, family: { url: b.origin, name: b.name } })), 403);
});

test('places: how many a family can add is limited, here and on receipt', async () => {
  const { s, a, b, ts, ta } = await setup();
  for (let i = 0; i < 20; i++) await add(a, ta, { name: `Place ${i}` });
  assert.equal((await a.send('POST', `/api/trips/${ta}/village/places`, suggestion())).status, 400);
  await flush(a, s, b, a, s, b);
  const first = wire.find((w) => w.to === s.origin && w.msg.type === 'trip.place')!.msg;
  await deliver(s, a, await signMessage(a.env, { ...first, sig: undefined, to: undefined, updatedAt: new Date().toISOString(), place: { ...first.place, id: crypto.randomUUID(), name: 'One too many' } }));
  assert.equal(await named(s, ts, 'One too many'), undefined);
});

test('places: a change to the trip keeps every suggestion, rating and choice', async () => {
  const { s, a, b, ts, ta } = await setup();
  await add(s, ts); await add(a, ta, { name: 'Pine Cabin' });
  await flush(s, a, b);
  const t = (await s.send('GET', `/api/trips/${ts}`)).body;
  assert.equal((await s.send('PATCH', `/api/trips/${ts}`, { revision: t.revision, title: 'Lake week!', endDate: '2027-07-20' })).status, 200);
  await flush(s, a, b);
  const r = await places(a, ta);
  assert.deepEqual(r.places.map((p: any) => p.name).sort(), ['Birch Point Lodge', 'Pine Cabin']);
  assert.equal(r.split.nights, 10);
});

test('places: a rating that arrives before its place is kept and shown once the place comes', async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  await add(a, ta); await flush(a, s, b);
  await rate(b, tb, (await named(b, tb, 'Birch Point Lodge')).id, b.people[0].id, 4);
  await flush(b, s, a);
  const place = wire.find((w) => w.to === s.origin && w.msg.type === 'trip.place')!.msg;
  s.db.prepare("DELETE FROM village_trip_parts WHERE kind = 'place'").run();
  assert.equal((await places(s, ts)).places.length, 0);
  await deliver(s, a, place);
  assert.equal((await named(s, ts, 'Birch Point Lodge')).overall, 4);
});

for (const mode of ['family', 'person'] as const) test(`places: ${mode} split excludes every family that can’t go, on every copy`, async () => {
  const { s, a, b, ts, ta, tb } = await setup();
  const copies = [[s, ts], [a, ta], [b, tb]] as const;
  await add(s, ts);
  await add(s, ts, { name: 'Nightly cottage', price: { amountMinor: 10000, currency: 'USD', basis: 'night', fees: 'included' } });
  for (const [f, id] of copies) {
    await going(f, id, f.people.map(p => p.id));
    assert.equal((await f.send('PUT', `/api/trips/${id}/village/rsvp`, { answer: 'yes' })).status, 200);
  }
  await s.send('PUT', `/api/trips/${ts}/village/places`, { split: mode });
  await flush(s, a, b);
  const check = async (excluded: F[]) => {
    const included = copies.filter(([f]) => !excluded.includes(f));
    const people = included.reduce((n, [f]) => n + f.people.length, 0);
    for (const [f, id] of copies) {
      const v = await places(f, id), p = v.places[0];
      assert.deepEqual([v.split.ways, v.split.people, v.split.mode], [included.length, people, mode], `${f.name} has the same split`);
      assert.deepEqual(v.split.missing, [], 'excluded families never need a headcount');
      const each = !included.length ? null : Math.round(420000 / (mode === 'family' ? included.length : people));
      const ours = excluded.includes(f) || !included.length ? null : mode === 'family' ? each : Math.round(420000 * f.people.length / people);
      assert.deepEqual([p.each, p.ours], [each, ours], `${f.name} only pays when attending`);
      if (!included.length) for (const place of v.places) assert.deepEqual([place.total, place.each, place.ours], [null, null, null], 'only listed prices when nobody attends');
      const answers = (await f.send('GET', `/api/trips/${id}/village`)).body.rsvps;
      assert.equal(answers.find((r: any) => f === s ? r.mine : r.family.url === s.origin)?.answer, excluded.includes(s) ? 'no' : 'yes', 'the sharing family’s existing answer reaches every copy');
    }
  };
  await check([]);
  await s.send('PUT', `/api/trips/${ts}/village/rsvp`, { answer: 'no' });
  await flush(s, a, b); await check([s]);
  await a.send('PUT', `/api/trips/${ta}/village/rsvp`, { answer: 'no' });
  await flush(a, s, b); await check([s, a]);
  await b.send('PUT', `/api/trips/${tb}/village/rsvp`, { answer: 'no' });
  await flush(b, s, a); await check([s, a, b]);
  await s.send('PUT', `/api/trips/${ts}/village/rsvp`, { answer: 'yes' });
  await flush(s, a, b); await check([a, b]);
});

const mintStay = (f: F, trip: string, kind: 'stay' | 'place', id: string, key = KEY) =>
  f.send('POST', `/api/trips/${trip}/stay-links`, { kind, id }, key);
const findStay = (f: F, link: string, key = KEY) =>
  f.send('POST', '/api/stay-links/open', { link }, key);

test('stay links: public previews are constant and authenticated refusals agree', async () => {
  const f = await family('Alex and Sam');
  await addPeople(f, ['Maya', false]);
  const t = (await f.send('POST', '/api/trips', { title: 'Surprise trip', audience: 'grownups' })).body;
  const g = (await f.send('POST', `/api/trips/${t.id}/stay-groups`, { revision: t.revision, label: 'The lake' })).body;
  const updated = (await f.send('POST', `/api/trips/${t.id}/stays`, { revision: g.revision, groupId: g.stayGroups[0].id, name: 'Cedar cabin', kind: 'rental' })).body;
  const id = updated.stayGroups[0].options[0].id;
  const made = await mintStay(f, t.id, 'stay', id);
  assert.equal(made.status, 200, made.text);
  assert.equal(made.body.shared, false);
  const { url } = made.body;
  const preview = await f.app.request('/stay-link', {}, f.env);
  const otherPreview = await f.app.request('/stay-link?ignored=Surprise', {}, f.env);
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('X-Robots-Tag') ?? '', /noindex/);
  assert.equal(await preview.text(), await otherPreview.text());
  const unknown = new URL(url);
  unknown.hash = '#/stay-link?code=ffffffff-ffff-4fff-8fff-ffffffffffff';
  const denied = await findStay(f, unknown.href);
  assert.equal(denied.status, 200);
  assert.deepEqual(denied.body, { destination: null });
  unknown.hash = '#/stay-link?code=abc';
  assert.equal((await findStay(f, unknown.href)).text, denied.text);
  const child = await kid(f, 0);
  assert.equal((await findStay(f, url, child)).text, denied.text);
  assert.equal((await findStay(f, url, '')).text, denied.text);
  assert.equal((await mintStay(f, t.id, 'stay', id, child)).status, 404);
  assert.deepEqual((await findStay(f, url)).body.destination, { trip: t.id, part: 'stays', place: id, removed: false });
  const without = await f.send('DELETE', `/api/trips/${t.id}/stays/${id}?revision=${updated.revision}`);
  assert.equal(without.status, 200);
  assert.deepEqual((await findStay(f, url)).body.destination, { trip: t.id, part: 'stays', place: null, removed: true });
  assert.equal((await f.send('DELETE', `/api/trips/${t.id}?revision=${without.body.revision}`)).status, 200);
  assert.equal((await findStay(f, url)).text, denied.text);
});

test('stay links: a relayed suggestion resolves the exact copy and current accepted membership', async () => {
  const { s, a, b, g, ts, ta, tb } = await setup();
  const p = await add(a, ta);
  await flush(s, a, b);
  const made = await mintStay(a, ta, 'place', p.id, await wall(a));
  assert.equal(made.status, 200, made.text);
  assert.equal(made.body.shared, true);
  const url = made.body.url;
  const peer = await named(b, tb, 'Birch Point Lodge');
  assert.notEqual(peer.id, p.id);
  assert.deepEqual((await findStay(b, url)).body.destination, { trip: tb, part: 'places', place: peer.id, removed: false });
  assert.equal((await findStay(s, url)).body.destination.trip, ts);

  const invited = await family('Maya and Leo');
  const li = await link(s, invited);
  await s.send('PUT', `/api/village/groups/${g.id}/families/${li.onA}`);
  await flush(s, invited);
  await s.send('POST', `/api/trips/${ts}/village/invites`, { families: [invited.origin] });
  await flush(s, invited);
  assert.equal((await invited.send('GET', '/api/village/trip-invites')).body.length, 1);
  const denied = (await findStay(invited, url)).text;
  assert.equal(denied, JSON.stringify({ destination: null }));
  const outsider = await family('Alex and Maya');
  assert.equal((await findStay(outsider, url)).text, denied);

  await a.send('DELETE', `/api/trips/${ta}/village/places/${p.id}`);
  await flush(s, a, b);
  assert.deepEqual((await findStay(b, url)).body.destination, { trip: tb, part: 'places', place: null, removed: true });
  const kept = await add(s, ts, { name: 'Maple Cottage' });
  await flush(s, a, b);
  const keptUrl = (await mintStay(s, ts, 'place', kept.id)).body.url;
  offline.add(b.origin);
  try {
    assert.equal((await s.send('DELETE', `/api/trips/${ts}/village/invites?family=${encodeURIComponent(b.origin)}`)).status, 200);
    assert.equal((await b.send('GET', `/api/trips/${tb}`)).status, 200, 'this Kinwall has not received the removal');
    assert.equal((await findStay(b, keptUrl)).text, denied);
    // The creator also has an old roster. A linked server speaking directly to it still gets no
    // routing IDs for a place after the owner takes its family off.
    const m = new URLSearchParams(new URL(url).hash.split('?')[1]);
    a.db.prepare("UPDATE village_events SET audience = ? WHERE event_id = ?").bind(JSON.stringify([{ url: b.origin }]), ta).run();
    assert.equal(await stayLinkExchange(b.env, g.id, a.origin, { action: 'lookup', code: m.get('code')! }), null);
  } finally { offline.delete(b.origin); }
  await a.send('POST', `/api/trips/${ta}/village/leave`, { keep: true });
  assert.equal((await findStay(a, keptUrl)).text, denied);
  await s.send('DELETE', `/api/trips/${ts}/village`);
  assert.equal((await findStay(s, keptUrl)).text, denied);
});

test('stay links: a chosen shared stay maps to the exact option even when its copy is stale', async () => {
  const { s, a, b, g, ts, ta } = await setup();
  let t = (await s.send('GET', `/api/trips/${ts}`)).body;
  t = (await s.send('POST', `/api/trips/${ts}/stay-groups`, { revision: t.revision, label: 'The lake' })).body;
  const gid = t.stayGroups[0].id;
  for (const name of ['Cedar Cabin', 'Maple Cottage']) {
    t = (await s.send('POST', `/api/trips/${ts}/stays`, { revision: t.revision, groupId: gid, name, kind: 'rental' })).body;
  }
  const [first, second] = t.stayGroups[0].options;
  const choose = async (id: string) => {
    const answer = await s.send('POST', `/api/trips/${ts}/stay-groups/${gid}/choose`, { revision: t.revision, optionId: id });
    assert.equal(answer.status, 200, answer.text);
    t = answer.body;
  };
  await choose(first.id);
  assert.equal((await s.send('PUT', `/api/trips/${ts}/village`, { groupId: g.id, stays: true })).status, 200);
  await flush(s, a, b);
  const privateLink = await mintStay(s, ts, 'stay', second.id);
  assert.equal(privateLink.body.shared, false);
  const sharedLink = await mintStay(s, ts, 'stay', first.id);
  assert.equal(sharedLink.status, 200, sharedLink.text);
  assert.equal(sharedLink.body.shared, true);
  const copy = (await a.send('GET', `/api/trips/${ta}`)).body.stayGroups[0].options[0];
  assert.notEqual(copy.id, first.id);
  assert.deepEqual((await findStay(a, sharedLink.body.url, await kid(a, 1))).body.destination, { trip: ta, part: 'stays', place: copy.id, removed: false });
  const fromCopy = await mintStay(a, ta, 'stay', copy.id);
  assert.equal(fromCopy.body.shared, true);
  assert.deepEqual((await findStay(s, fromCopy.body.url)).body.destination, { trip: ts, part: 'stays', place: first.id, removed: false });
  // A plan written by the previous version carried the stay group, but lacked an option ID.
  s.db.prepare("UPDATE village_events SET signed = json_remove(signed, '$.stays[0].optionId') WHERE event_id = ?").bind(ts).run();
  a.db.prepare("UPDATE village_events SET signed = json_remove(signed, '$.trip.stays[0].optionId') WHERE event_id = ?").bind(ta).run();
  assert.deepEqual((await findStay(a, sharedLink.body.url)).body.destination, { trip: ta, part: 'stays', place: copy.id, removed: false });
  const denied = await findStay(a, privateLink.body.url);
  assert.deepEqual(denied.body, { destination: null });

  offline.add(a.origin);
  try {
    t = (await s.send('GET', `/api/trips/${ts}`)).body;
    await choose(second.id);
    assert.equal((await a.send('GET', `/api/trips/${ta}`)).body.stayGroups[0].options[0].name, first.name);
    assert.deepEqual((await findStay(a, sharedLink.body.url)).body.destination, { trip: ta, part: 'stays', place: null, removed: true });
    assert.equal((await s.send('DELETE', `/api/trips/${ts}/village`)).status, 200);
    assert.equal((await a.send('GET', `/api/trips/${ta}`)).status, 200, 'this Kinwall has not heard that sharing stopped');
    assert.equal((await findStay(a, sharedLink.body.url)).text, denied.text);
  } finally { offline.delete(a.origin); }
});
