// Booking details and the village: an invited family never sees the sharing family's booking details,
// not on its own devices and not through its own connected app (MCP or REST), even with appTripDetails
// set to read on both sides; nothing an app saves goes out with a trip; an app can't share, invite or
// accept. Every test also scans everything sent between the families. Made-up families in memory only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';

const KEY = 'privacy_fake_admin';
// The sharing family's booking details (made up).
const S_CODE = 'FAKE-RIVERS-DOOR-5521', S_ARRIVAL = 'FAKE-RIVERS-key-in-the-mailbox', S_CONF = 'FAKE-RIVERS-CONF-7731';
const S_LINK = 'https://example.com/fake-rivers-manage/7731', S_LEG = 'FAKE-RIVERS-LEG-CONF-4410', S_APP = 'FAKE-RIVERS-APP-SAVED-2290';
// The invited family's own (made up).
const A_CONF = 'FAKE-PARKERS-LEG-CONF-6602', A_APP = 'FAKE-PARKERS-APP-SAVED-8813';
const RIVERS = [S_CODE, S_ARRIVAL, S_CONF, S_LINK, S_LEG, S_APP];
const PARKERS = [A_CONF, A_APP];

const peers = new Map<string, any>();
const wire: { to: string; body: string }[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  const p = peers.get(u.origin);
  if (!p) return new Response('{}', { status: 503 });
  if (u.pathname === '/api/village/inbox') wire.push({ to: u.origin, body: String(init.body) });
  return p.app.request(u.pathname + u.search, init, p.env);
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${21900 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, key = KEY) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    const text = await r.text();
    return { status: r.status, text, body: (text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null) as any };
  };
  /** A tool call from the family's connected assistant (MCP, the family's full key). */
  const tool = async (tool: string, args: Record<string, unknown>) => {
    const r = await app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) }, env);
    const text = await r.text();
    return { text, result: JSON.parse(text).result as any };
  };
  const f = { origin, db, env, app, send, tool, name, app_token: '' }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', timezone: 'America/New_York', features: { ...features, village: true, trips: true } });
  assert.equal((await send('PATCH', '/api/settings', { appTripDetails: 'read' })).status, 200);
  await send('PUT', '/api/village/name', { name });
  f.app_token = await signIn(f);
  return f;
}
type F = Awaited<ReturnType<typeof family>>;

/** A connected app's OAuth sign-in with full access: the same app on REST. */
async function signIn(f: { send: F['send']; app: any; env: any }) {
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const reg = (await f.send('POST', '/oauth/register', { client_name: 'Assistant', redirect_uris: [redirect] })).body;
  const verifier = Buffer.from(randomBytes(32)).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const approved = (await f.send('POST', '/api/authorizations/approve', { decision: 'approve', client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', scope: 'admin', owner: 'shared' })).body;
  const code = new URL(approved.redirect).searchParams.get('code')!;
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect });
  return ((await (await f.app.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() }, f.env)).json()) as any).access_token as string;
}

const settle = () => new Promise((r) => setTimeout(r, 60));
async function flush(...fs: F[]) { for (let i = 0; i < 4; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }
const noneOf = (text: string, secrets: string[], why: string) => { for (const s of secrets) assert.equal(text.includes(s), false, `${why}: ${s}`); };
const wireClean = () => { const all = wire.map((w) => w.body).join('\n'); noneOf(all, [...RIVERS, ...PARKERS], 'sent between the families'); };
const latest = async (f: F, id: string) => (await f.send('GET', `/api/trips/${id}`)).body;

/** The Rivers share a trip with booking details on its stay and travel (both switches on); the
 * Parkers accept, and add travel of their own with its own booking details. */
async function setup() {
  wire.length = 0;
  const s = await family('The Rivers'), a = await family('The Parkers');
  const j = await a.send('POST', '/api/village/join', { invite: (await s.send('POST', '/api/village/invites')).body.invite });
  assert.equal(j.status, 201);
  const linkRow = (await s.send('GET', '/api/village')).body.links.find((l: any) => l.url === a.origin);
  assert.equal((await s.send('POST', `/api/village/links/${linkRow.id}/accept`)).status, 200);
  const g = (await s.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699', emoji: '🛶' })).body;
  await s.send('PUT', `/api/village/groups/${g.id}/families/${linkRow.id}`);
  await flush(s, a);
  let t = (await s.send('POST', '/api/trips', { title: 'Lake week', emoji: '🛶', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17', location: 'Lake George' })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/stops`, { label: 'Cabin', town: 'Bolton Landing', arriveDate: '2027-07-10', leaveDate: '2027-07-17', revision: t.revision })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/stay-groups`, { revision: t.revision, label: 'Lake', checkIn: '2027-07-10', checkOut: '2027-07-17' })).body;
  const groupId = t.stayGroups[0].id;
  t = (await s.send('POST', `/api/trips/${t.id}/stays`, { revision: t.revision, groupId, name: 'Pine cabin', kind: 'rental', details: { codes: S_CODE, arrival: S_ARRIVAL, confirmation: S_CONF, manageUrl: S_LINK } })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/stay-groups/${groupId}/choose`, { revision: t.revision, optionId: t.stayGroups[0].options[0].id })).body;
  t = (await s.send('POST', `/api/trips/${t.id}/legs`, { revision: t.revision, mode: 'drive', from: 'Albany', to: 'Bolton Landing', departDate: '2027-07-10', departTime: '09:00', details: { confirmation: S_LEG } })).body;
  assert.equal(t.legs.length, 1, JSON.stringify(t));
  assert.equal(t.stayGroups[0].options[0].details.codes, S_CODE, 'setup: the Rivers see their own details');
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, families: [a.origin], stays: true, legs: true })).status, 200);
  await flush(s, a);
  const [inv] = (await a.send('GET', '/api/village/trip-invites')).body;
  const acc = await a.send('POST', `/api/village/trip-invites/${inv.id}/accept`);
  assert.equal(acc.status, 200, acc.text);
  await flush(a, s, a, s);
  const copyId = acc.body.tripId as string;
  let copy = await latest(a, copyId);
  assert.equal(copy.legs.length, 1, 'setup: the Rivers\' travel reached the Parkers');
  assert.equal(copy.stayGroups.length, 1, 'setup: the Rivers\' stay reached the Parkers');
  copy = (await a.send('POST', `/api/trips/${copyId}/legs`, { revision: copy.revision, mode: 'flight', from: 'BOS', to: 'ALB', departDate: '2027-07-10', departTime: '07:00', carrier: 'Cape Air', number: '123', details: { confirmation: A_CONF } })).body;
  assert.equal(copy.legs.length, 2, JSON.stringify(copy));
  await flush(a, s, a);
  const theirLeg = copy.legs.find((l: any) => l.from === 'Albany'), ownLeg = copy.legs.find((l: any) => l.from === 'BOS');
  const theirStay = copy.stayGroups[0].options[0];
  return { s, a, g, tripId: t.id as string, copyId, theirLeg, ownLeg, theirStay, groupId: copy.stayGroups[0].id as string };
}

test('privacy: the invited family reads none of the sharing family\'s booking details, on its devices or its connected app', async () => {
  const { a, copyId, theirLeg, theirStay } = await setup();
  const reads: [string, () => Promise<string>][] = [
    ['own device: trip', async () => (await a.send('GET', `/api/trips/${copyId}`)).text],
    ['own device: list', async () => (await a.send('GET', '/api/trips?archived=1')).text],
    ['own device: trip links', async () => (await a.send('GET', '/api/trips/links')).text],
    ['MCP get_trip', async () => (await a.tool('get_trip', { trip: copyId })).text],
    ['MCP list_trips', async () => (await a.tool('list_trips', {})).text],
    ['REST app: trip', async () => (await a.send('GET', `/api/trips/${copyId}`, undefined, a.app_token)).text],
    ['REST app: list', async () => (await a.send('GET', '/api/trips?archived=1', undefined, a.app_token)).text],
  ];
  for (const [why, read] of reads) noneOf(await read(), RIVERS, why);
  // Their connected app doesn't get the copy at all (trip-audience.ts villageCopies): not listed, not read.
  assert.equal((await a.send('GET', `/api/trips/${copyId}`, undefined, a.app_token)).status, 404);
  assert.equal((await a.tool('get_trip', { trip: copyId })).result.isError, true);
  assert.equal(((await a.send('GET', '/api/trips?archived=1', undefined, a.app_token)).body as any[]).some((x) => x.id === copyId), false);
  const trip = await latest(a, copyId);
  const leg = trip.legs.find((l: any) => l.id === theirLeg.id), stay = trip.stayGroups[0].options.find((o: any) => o.id === theirStay.id);
  for (const [part, x] of [['leg', leg], ['stay', stay]] as const) {
    assert.ok(x, `the Rivers' ${part} is on the copy`);
    assert.equal(x.details ?? null, null, `no details on the Rivers' ${part}`);
    assert.equal(x.hasDetails ?? false, false, `not even whether the Rivers' ${part} has details`);
    assert.deepEqual(x.detailsFilled ?? [], [], 'nor which fields');
  }
  // The Parkers' own travel on the copy: theirs to read, as their setting allows.
  assert.equal((await latest(a, copyId)).legs.find((l: any) => l.from === 'BOS').details.confirmation, A_CONF);
  wireClean();
});

test('privacy: the sharing family and its app read none of the invited family\'s booking details', async () => {
  const { s, tripId } = await setup();
  for (const [why, text] of [
    ['own device', (await s.send('GET', `/api/trips/${tripId}`)).text],
    ['MCP', (await s.tool('get_trip', { trip: tripId })).text],
    ['REST app', (await s.send('GET', `/api/trips/${tripId}`, undefined, s.app_token)).text],
  ] as const) noneOf(text, PARKERS, why);
  // Their own details, to their own app, as their setting allows (door codes and arrival notes never).
  const mine = (await s.send('GET', `/api/trips/${tripId}`, undefined, s.app_token)).text;
  assert.ok(mine.includes(S_CONF));
  noneOf(mine, [S_CODE, S_ARRIVAL], 'never to an app');
  wireClean();
});

test('privacy: the write tools can\'t put or change booking details on the other family\'s stay or travel', async () => {
  const { a, copyId, theirLeg, theirStay, groupId } = await setup();
  const rev = async () => (await latest(a, copyId)).revision;
  const tries: [string, () => Promise<{ status: number; text: string }>][] = [
    ['own device: leg', async () => a.send('PATCH', `/api/trips/${copyId}/legs/${theirLeg.id}`, { revision: await rev(), details: { confirmation: 'FAKE-GUESS' } })],
    ['own device: stay', async () => a.send('PATCH', `/api/trips/${copyId}/stays/${theirStay.id}`, { revision: await rev(), details: { codes: 'FAKE-GUESS' } })],
    ['REST app: leg', async () => a.send('PATCH', `/api/trips/${copyId}/legs/${theirLeg.id}`, { revision: await rev(), details: { confirmation: 'FAKE-GUESS' }, replaceDetails: true }, a.app_token)],
    ['REST app: stay', async () => a.send('PATCH', `/api/trips/${copyId}/stays/${theirStay.id}`, { revision: await rev(), details: { codes: 'FAKE-GUESS' }, replaceDetails: true }, a.app_token)],
    ['REST app: new option in their stay', async () => a.send('POST', `/api/trips/${copyId}/stays`, { revision: await rev(), groupId, name: 'Guess', kind: 'hotel', details: { confirmation: 'FAKE-GUESS' } }, a.app_token)],
    ['MCP save_trip_leg', async () => { const r = await a.tool('save_trip_leg', { trip: copyId, revision: await rev(), id: theirLeg.id, details: { confirmation: 'FAKE-GUESS' }, replaceDetails: true }); return { status: r.result.isError ? 403 : 200, text: r.text }; }],
    ['MCP save_trip_stay', async () => { const r = await a.tool('save_trip_stay', { trip: copyId, revision: await rev(), id: theirStay.id, details: { codes: 'FAKE-GUESS' }, replaceDetails: true }); return { status: r.result.isError ? 403 : 200, text: r.text }; }],
    ['MCP delete_trip_part', async () => { const r = await a.tool('delete_trip_part', { trip: copyId, revision: await rev(), part: 'legs', id: theirLeg.id }); return { status: r.result.isError ? 403 : 200, text: r.text }; }],
  ];
  for (const [why, go] of tries) {
    const r = await go();
    assert.ok(r.status >= 400, `${why} refused: ${r.status} ${r.text.slice(0, 200)}`);
    noneOf(r.text, RIVERS, `${why}: the refusal`);
  }
  assert.equal(a.db.prepare('SELECT count(*) n FROM trip_private WHERE id IN (?, ?)').bind(theirLeg.id, theirStay.id).first().n, 0, 'nothing saved on their parts');
  await flush(a, (peers.values().next().value as F));
  wireClean();
});

test('privacy: booking details an app saves are never sent with the trip, either way', async () => {
  const { s, a, tripId, copyId } = await setup();
  const sLeg = (await latest(s, tripId)).legs[0], aLeg = (await latest(a, copyId)).legs.find((l: any) => l.from === 'BOS');
  // Each family's assistant saves booking details on that family's own travel, and changes it a little.
  let r = await s.tool('save_trip_leg', { trip: tripId, revision: (await latest(s, tripId)).revision, id: sLeg.id, departTime: '09:30', details: { notes: S_APP } });
  assert.ok(!r.result.isError, r.text);
  // The Parkers' assistant can't reach their copy at all, not even their own travel on it.
  r = await a.tool('save_trip_leg', { trip: copyId, revision: (await latest(a, copyId)).revision, id: aLeg.id, departTime: '07:15', details: { notes: A_APP } });
  assert.equal(r.result.isError, true, r.text);
  assert.equal((await a.send('PATCH', `/api/trips/${copyId}/legs/${aLeg.id}`, { revision: (await latest(a, copyId)).revision, details: { notes: A_APP } }, a.app_token)).status, 404);
  const viaRest = await s.send('PATCH', `/api/trips/${tripId}/legs/${sLeg.id}`, { revision: (await latest(s, tripId)).revision, to: 'Bolton', details: { manageUrl: 'https://example.com/fake-rivers-app/2290' } }, s.app_token);
  assert.equal(viaRest.status, 200, viaRest.text);
  wire.length = 0;
  await flush(s, a, s, a);
  assert.ok(wire.some((w) => w.to === a.origin && w.body.includes('"trip"')), 'setup: the change went to the Parkers');
  noneOf(wire.map((w) => w.body).join('\n'), [...RIVERS, ...PARKERS, 'fake-rivers-app'], 'sent');
  // The change arrived (the time), its details didn't.
  const copy = await latest(a, copyId);
  assert.equal(copy.legs.find((l: any) => l.id === sLeg.id || l.from === 'Albany').departTime, '09:30');
  noneOf(JSON.stringify(copy), RIVERS, 'the Parkers\' copy');
});

test('privacy: export and import keep each family\'s booking details to itself', async () => {
  const { s, a, tripId, copyId, theirLeg } = await setup();
  const aExport = await a.send('GET', '/api/export?includeTripDetails=1');
  assert.equal(aExport.status, 200, aExport.text.slice(0, 200));
  noneOf(aExport.text, RIVERS, 'the Parkers\' export');
  const sExport = await s.send('GET', '/api/export?includeTripDetails=1');
  assert.equal(sExport.status, 200);
  noneOf(sExport.text, PARKERS, 'the Rivers\' export');
  assert.ok(sExport.text.includes(S_CONF) && aExport.text.includes(A_CONF), 'each export has the family\'s own details');
  for (const [f, why] of [[a, 'Parkers'], [s, 'Rivers']] as const) {
    const app = await f.send('GET', '/api/export?includeTripDetails=1', undefined, f.app_token);
    noneOf(app.text, [...RIVERS, ...PARKERS], `the ${why}' app's export`);
  }
  // The Parkers restore their export, and then one naming the Rivers' travel with made-up details.
  const back = await a.send('POST', '/api/import', aExport.body);
  assert.ok(back.status < 300, back.text.slice(0, 300));
  wire.length = 0;
  const forged = structuredClone(aExport.body);
  const tripsOf = (x: any) => x.travel ?? x;
  const t = (tripsOf(forged).trips as any[]).find((x) => x.id === copyId);
  assert.ok(t, 'the Parkers\' export keeps their copy (what they added to it)');
  {
    const own = t.legs.find((l: any) => l.from === 'BOS');
    t.legs.push({ ...own, id: theirLeg.id, from: 'Albany', to: 'Bolton Landing' });
    (tripsOf(forged).tripDetails ??= []).push({ id: theirLeg.id, tripId: copyId, kind: 'leg', details: { confirmation: 'FAKE-FORGED-IMPORT' } });
    const r = await a.send('POST', '/api/import', forged);
    assert.ok(r.status < 300 || r.status === 400, r.text.slice(0, 300));
    assert.equal(a.db.prepare('SELECT count(*) n FROM trip_private WHERE id = ?').bind(theirLeg.id).first().n, 0, 'the import saved nothing on the Rivers\' leg here');
    noneOf((await a.send('GET', `/api/trips/${copyId}`)).text, ['FAKE-FORGED-IMPORT'], 'read on the copy right after the import');
  }
  await flush(a, s, a, s);
  noneOf(wire.map((w) => w.body).join('\n'), [...RIVERS, ...PARKERS, 'FAKE-FORGED-IMPORT'], 'sent after the imports');
  noneOf((await s.send('GET', `/api/trips/${tripId}`)).text, ['FAKE-FORGED-IMPORT', ...PARKERS], 'the Rivers\' trip after the Parkers\' import');
  noneOf((await a.send('GET', `/api/trips/${copyId}`)).text, [...RIVERS, 'FAKE-FORGED-IMPORT'], 'the Parkers\' copy after the import');
});

test('import: a backup can\'t change what another family shared in our copy of their trip, nor its name and dates', async () => {
  const { s, a, tripId, copyId } = await setup();
  let st = await latest(s, tripId);
  st = (await s.send('POST', `/api/trips/${tripId}/items`, { kind: 'activity', title: 'Boat tour', date: '2027-07-12', time: '10:00', revision: st.revision })).body;
  await flush(s, a, s, a);
  const before = await latest(a, copyId);
  const rows = (table: string) => a.db.prepare(`SELECT id, data FROM ${table} WHERE trip_id = ? ORDER BY id`).bind(copyId).all().results.map((r: any) => ({ ...r }));
  const tables = ['trip_stops', 'trip_stay_groups', 'trip_stays', 'trip_legs', 'trip_items'];
  const snapshot = () => Object.fromEntries(tables.map((x) => [x, rows(x)]));
  const was = snapshot();
  const theirs = new Set(a.db.prepare("SELECT local_id FROM village_trip_parts WHERE trip_id = ? AND family != ''").bind(copyId).all().results.map((r: any) => r.local_id));
  assert.equal(theirs.size, 4, 'setup: their stop, stay, travel and plan are on the copy');
  for (const r of a.db.prepare('SELECT id, group_id FROM trip_stays WHERE trip_id = ?').bind(copyId).all().results as any[]) if (theirs.has(r.group_id)) theirs.add(r.id); // a stay's options go with it
  // A backup naming each of their parts on our copy, changed, with made-up booking details.
  const backup = (await a.send('GET', '/api/export?includeTripDetails=1')).body;
  const travel = backup.travel ?? backup;
  const t = (travel.trips as any[]).find((x) => x.id === copyId);
  assert.ok(t, 'setup: our export keeps our copy');
  t.title = 'FAKE-RENAMED'; t.startDate = '2027-01-01'; t.endDate = '2027-01-02'; t.location = 'FAKE-PLACE';
  const own = t.legs.find((l: any) => l.from === 'BOS');
  for (const leg of before.legs.filter((l: any) => theirs.has(l.id))) t.legs.push({ ...own, id: leg.id, from: 'FAKE-FROM', to: 'FAKE-TO' });
  for (const stop of before.stops.filter((x: any) => theirs.has(x.id))) t.stops.push({ ...stop, shared: undefined, label: 'FAKE-STOP' });
  for (const g of before.stayGroups.filter((x: any) => theirs.has(x.id))) t.stayGroups.push({ ...g, shared: undefined, label: 'FAKE-GROUP', options: g.options.map((o: any) => ({ ...o, shared: undefined, booking: 'none', name: 'FAKE-STAY', details: null, hasDetails: false })) });
  for (const item of before.items.filter((x: any) => theirs.has(x.id))) { const { addedBy: _, shared: __, ...rest } = item; t.items.push({ ...rest, title: 'FAKE-ITEM' }); }
  travel.tripDetails = [...(travel.tripDetails ?? []), ...before.legs.filter((l: any) => theirs.has(l.id)).map((l: any) => ({ id: l.id, tripId: copyId, kind: 'leg', details: { confirmation: 'FAKE-FORGED' } }))];
  const r = await a.send('POST', '/api/import', JSON.parse(JSON.stringify(backup)));
  assert.equal(r.status, 200, r.text.slice(0, 300));
  const after = snapshot();
  for (const x of tables) assert.deepEqual(after[x].filter((row: any) => theirs.has(row.id)), was[x].filter((row: any) => theirs.has(row.id)), `their ${x} unchanged`);
  assert.equal(a.db.prepare(`SELECT count(*) n FROM trip_private WHERE id IN (${[...theirs].map(() => '?').join(',')})`).bind(...theirs).first().n, 0, 'no details saved on their parts');
  const now = await latest(a, copyId);
  for (const k of ['title', 'emoji', 'status', 'startDate', 'endDate', 'dateNote', 'location']) assert.equal(now[k], before[k], `the copy's ${k} stays theirs`);
  // Our own travel on the copy came back as it was in the backup.
  assert.ok(now.legs.some((l: any) => l.from === 'BOS'));
  wire.length = 0;
  await flush(a, s, a, s);
  const FORGED = ['FAKE-RENAMED', 'FAKE-PLACE', 'FAKE-FROM', 'FAKE-STOP', 'FAKE-GROUP', 'FAKE-STAY', 'FAKE-ITEM', 'FAKE-FORGED'];
  noneOf(wire.map((w) => w.body).join('\n'), FORGED, 'sent after the import');
  noneOf((await s.send('GET', `/api/trips/${tripId}`)).text, FORGED, 'the Rivers\' trip');
});

test('privacy: a connected app can\'t share a trip, invite a family or accept an invitation', async () => {
  wire.length = 0;
  const s = await family('The Rivers'), a = await family('The Parkers');
  const j = await a.send('POST', '/api/village/join', { invite: (await s.send('POST', '/api/village/invites')).body.invite });
  const linkRow = (await s.send('GET', '/api/village')).body.links.find((l: any) => l.url === a.origin);
  await s.send('POST', `/api/village/links/${linkRow.id}/accept`);
  assert.equal(j.status, 201);
  const g = (await s.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699' })).body;
  await s.send('PUT', `/api/village/groups/${g.id}/families/${linkRow.id}`);
  await flush(s, a);
  const t = (await s.send('POST', '/api/trips', { title: 'Lake week', startDate: '2027-07-10', endDate: '2027-07-17' })).body;
  const share = { groupId: g.id, families: [a.origin] };
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, share, s.app_token)).status, 403, 'an app shares');
  assert.equal(s.db.prepare("SELECT count(*) n FROM village_events WHERE kind = 'trip'").first().n, 0);
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, share)).status, 200, 'a parent shares');
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] }, s.app_token)).status, 403, 'an app invites');
  assert.equal((await s.send('DELETE', `/api/trips/${t.id}/village/invites?family=${encodeURIComponent(a.origin)}`, undefined, s.app_token)).status, 403, 'an app cancels');
  await flush(s, a);
  assert.equal((await a.send('GET', '/api/village/trip-invites', undefined, a.app_token)).status, 403, 'an app lists invitations');
  const [inv] = (await a.send('GET', '/api/village/trip-invites')).body;
  assert.ok(inv, 'setup: the Parkers are invited');
  assert.equal((await a.send('POST', `/api/village/trip-invites/${inv.id}/accept`, undefined, a.app_token)).status, 403, 'an app accepts');
  assert.equal((await a.send('POST', `/api/village/trip-invites/${inv.id}/decline`, undefined, a.app_token)).status, 403, 'an app declines');
  assert.equal(a.db.prepare("SELECT count(*) n FROM village_events WHERE kind = 'trip'").first().n, 0, 'nothing accepted');
  // And the assistant has no tool for any of it.
  const list = await a.app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }, a.env);
  const names = (JSON.parse(await list.text()).result.tools as { name: string }[]).map((x) => x.name);
  assert.deepEqual(names.filter((n) => /village|invit|share_trip|accept/.test(n)), []);
});
