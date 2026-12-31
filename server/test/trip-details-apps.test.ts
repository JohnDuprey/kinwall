// Booking details and connected apps (trip-details-access.ts): off by default; a parent may let
// full-access apps add and update them (seeing only which fields are filled in), or also read them,
// except door codes and arrival notes, which are never returned to an app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { detailsAccess, projectDetails, mergeAppDetails, type DetailsViewer } from '../src/trip-details-access.ts';

const ADMIN = 'kw_fake_trip_details_admin';
const CODE = 'FAKE-DOOR-4417';
const ARRIVAL = 'FAKE-key-under-the-blue-pot';
const CONFIRM = 'FAKE-CONF-99812';
const LINK = 'https://example.com/fake-manage/99812';
const LEG_NOTE = 'FAKE-seat-12A-window';

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '../migrations'));
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'https://kinwall.example', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as Env;
  const app = createApp();
  const req = async (method: string, url: string, body?: unknown, key = ADMIN, extra: Record<string, string> = {}) => {
    const res = await app.request(url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) as any : null };
  };
  const tool = async (name: string, args: Record<string, unknown>, key = ADMIN) => {
    const res = await app.request('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }, env);
    const text = await res.text();
    return { text, result: JSON.parse(text).result as any };
  };
  // A connected app's OAuth sign-in, with full or everyday access.
  const signIn = async (scope: 'admin' | 'display') => {
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    const reg = (await req('POST', '/oauth/register', { client_name: 'Assistant', redirect_uris: [redirect] })).json;
    const verifier = Buffer.from(randomBytes(32)).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const approved = (await req('POST', '/api/authorizations/approve', { decision: 'approve', client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', scope, owner: 'shared' })).json;
    const code = new URL(approved.redirect).searchParams.get('code')!;
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect });
    return ((await (await app.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() }, env)).json()) as any).access_token as string;
  };
  const features = (await req('GET', '/api/settings')).json.features;
  await req('PATCH', '/api/settings', { features: { ...features, trips: true } });
  let trip = (await req('POST', '/api/trips', { title: 'Lake cabin', startDate: '2027-07-10', endDate: '2027-07-14' })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/stay-groups`, { revision: trip.revision, label: 'Lake' })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId: trip.stayGroups[0].id, name: 'Pine cabin', kind: 'rental', details: { codes: CODE, arrival: ARRIVAL, confirmation: CONFIRM } })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/legs`, { revision: trip.revision, mode: 'drive', title: 'Drive up', details: { notes: LEG_NOTE } })).json;
  const full = await signIn('admin'), everyday = await signIn('display');
  const wall = (await req('POST', '/api/keys', { name: 'Kitchen', scope: 'display' })).json.key as string;
  const latest = async () => (await req('GET', `/api/trips/${trip.id}`)).json;
  const setMode = (appTripDetails: string) => req('PATCH', '/api/settings', { appTripDetails });
  return { db, req, tool, full, everyday, wall, trip, latest, setMode };
}
type F = Awaited<ReturnType<typeof setup>>;
const stay = (t: any) => t.stayGroups[0].options[0];
const noSecrets = (text: string, secrets: string[], why: string) => { for (const s of secrets) assert.equal(text.includes(s), false, `${why}: ${s}`); };
// The ways a connected app reads a trip: MCP with the family's full key, and REST with an app's token.
const appReads = (f: F) => [
  ['MCP', async () => { const r = await f.tool('get_trip', { trip: f.trip.id }); return { text: r.text, trip: r.result.structuredContent?.trip }; }],
  ['REST', async () => { const r = await f.req('GET', `/api/trips/${f.trip.id}`, undefined, f.full); return { text: r.text, trip: r.json }; }],
] as const;

test('trip details access: one check that refuses unless the trip is our own', () => {
  const viewers: DetailsViewer[] = [];
  for (const connectedApp of [false, true]) for (const fullAccess of [false, true]) for (const familyMaySee of [false, true]) for (const appSetting of ['off', 'write', 'read'] as const) viewers.push({ connectedApp, fullAccess, familyMaySee, appSetting });
  for (const v of viewers) {
    assert.equal(detailsAccess(v), 'none', 'a trip not known to be this family\'s own gets nothing');
    assert.equal(detailsAccess(v, 'other'), 'none');
  }
  assert.equal(detailsAccess({ connectedApp: true, fullAccess: true, familyMaySee: true, appSetting: 'off' }, 'own'), 'none');
  assert.equal(detailsAccess({ connectedApp: true, fullAccess: false, familyMaySee: true, appSetting: 'read' }, 'own'), 'none');
  assert.equal(detailsAccess({ connectedApp: true, fullAccess: true, familyMaySee: false, appSetting: 'write' }, 'own'), 'app-write');
  assert.equal(detailsAccess({ connectedApp: true, fullAccess: true, familyMaySee: false, appSetting: 'read' }, 'own'), 'app-read');
  assert.equal(detailsAccess({ connectedApp: false, fullAccess: true, familyMaySee: false, appSetting: 'read' }, 'own'), 'none', 'the setting never widens what a family device sees');
  assert.equal(detailsAccess({ connectedApp: false, fullAccess: false, familyMaySee: true, appSetting: 'off' }, 'own'), 'family');

  const saved = { codes: CODE, arrival: ARRIVAL, confirmation: CONFIRM, address: null };
  assert.deepEqual(projectDetails(saved, 'app-write'), { details: null, detailsFilled: ['codes', 'arrival', 'confirmation'] });
  assert.deepEqual(projectDetails(saved, 'app-read'), { details: { codes: null, arrival: null, confirmation: CONFIRM, address: null }, detailsFilled: ['codes', 'arrival', 'confirmation'] });
  assert.deepEqual(projectDetails(saved, 'none'), { details: null });
  assert.deepEqual(projectDetails(saved, 'family'), { details: saved });

  assert.deepEqual(mergeAppDetails(saved, { address: '1 Lake Rd' }, false), { merged: { ...saved, address: '1 Lake Rd' } });
  for (const sent of [{ codes: CODE }, { codes: 'other' }, { codes: null }]) {
    const r = mergeAppDetails(saved, sent, false);
    assert.ok('conflict' in r && r.conflict.includes('codes') && !r.conflict.includes(CODE), 'the same value is refused too, so a guess is never confirmed');
  }
  assert.deepEqual(mergeAppDetails(saved, { codes: null }, true), { merged: { ...saved, codes: null } });
  assert.ok('conflict' in mergeAppDetails(saved, null, false));
  assert.deepEqual(mergeAppDetails(saved, null, true), { merged: null });
});

test('trip details for apps: off by default, changed only on a parent device, and logged', async () => {
  const f = await setup();
  assert.equal((await f.req('GET', '/api/settings')).json.appTripDetails, 'off');
  for (const [key, extra] of [[ADMIN, { 'X-Kinwall-Source': 'mcp' }], [f.full, {}], [f.everyday, {}], [f.wall, {}]] as [string, Record<string, string>][])
    assert.equal((await f.req('PATCH', '/api/settings', { appTripDetails: 'read' }, key, extra)).status, 403);
  assert.equal((await f.req('GET', '/api/settings')).json.appTripDetails, 'off');
  assert.equal((await f.setMode('sometimes')).status, 400);
  assert.equal((await f.setMode('read')).status, 200);
  assert.equal((await f.setMode('read')).status, 200);
  assert.equal((await f.setMode('off')).status, 200);
  const log = (await f.req('GET', '/api/security-events?kinds=apps.trip_details')).json;
  assert.deepEqual(log.map((e: any) => e.summary), ['Connected apps can no longer add or read booking details', 'Connected apps can now read and update booking details'], 'one line per change, newest first');
  assert.deepEqual(log[1].detail, { from: 'off', to: 'read' });
});

test('trip details for apps, off: nothing returned, nothing saved (MCP and REST)', async () => {
  const f = await setup();
  for (const [how, read] of appReads(f)) {
    const { text, trip } = await read();
    assert.equal(stay(trip).details, null, how);
    assert.equal(stay(trip).detailsFilled, undefined, how);
    assert.equal(stay(trip).hasDetails, true, how);
    noSecrets(text, [CODE, ARRIVAL, CONFIRM, LEG_NOTE], how);
  }
  const t = await f.latest();
  const mcp = await f.tool('save_trip_stay', { trip: t.id, revision: t.revision, id: stay(t).id, details: { address: '1 Lake Rd' } });
  assert.equal(mcp.result.isError, true);
  assert.match(mcp.result.content[0].text, /Settings, Access, Connected apps/);
  const rest = await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { address: '1 Lake Rd' } }, f.full);
  assert.equal(rest.status, 403);
  assert.equal(stay(await f.latest()).details.address, null);
});

test('trip details for apps, add and update: saves field by field, shows only what is filled in', async () => {
  const f = await setup();
  await f.setMode('write');
  for (const [how, read] of appReads(f)) {
    const { text, trip } = await read();
    assert.equal(stay(trip).details, null, how);
    assert.deepEqual([...stay(trip).detailsFilled].sort(), ['arrival', 'codes', 'confirmation'], how);
    assert.deepEqual(trip.legs[0].detailsFilled, ['notes'], how);
    assert.equal(trip.canSeeDetails, false, how);
    noSecrets(text, [CODE, ARRIVAL, CONFIRM, LEG_NOTE], how);
  }
  // MCP: add a field; the ones left out keep their values.
  let t = await f.latest();
  const added = await f.tool('save_trip_stay', { trip: t.id, revision: t.revision, id: stay(t).id, details: { address: '1 Lake Rd', manageUrl: LINK } });
  assert.equal(added.result.isError, undefined, added.text);
  noSecrets(added.text, [CODE, ARRIVAL, CONFIRM, LINK, '1 Lake Rd'], 'the save answer');
  assert.deepEqual([...stay(added.result.structuredContent.trip).detailsFilled].sort(), ['address', 'arrival', 'codes', 'confirmation', 'manageUrl']);
  t = await f.latest();
  assert.deepEqual(stay(t).details, { address: '1 Lake Rd', contact: null, arrival: ARRIVAL, confirmation: CONFIRM, manageUrl: LINK, codes: CODE });
  // Changing a filled field: refused without replaceDetails, naming the field and not its value.
  for (const codes of [CODE, 'FAKE-GUESS-1', null]) {
    const refused = await f.tool('save_trip_stay', { trip: t.id, revision: t.revision, id: stay(t).id, details: { codes } });
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /codes/);
    noSecrets(refused.text, [CODE, ARRIVAL, CONFIRM], 'the conflict');
  }
  const rest = await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { confirmation: 'FAKE-NEW' } }, f.full);
  assert.equal(rest.status, 409);
  assert.match(rest.text, /confirmation/);
  noSecrets(rest.text, [CONFIRM, CODE], 'the REST conflict');
  const replaced = await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { confirmation: 'FAKE-NEW', codes: null }, replaceDetails: true }, f.full);
  assert.equal(replaced.status, 200, replaced.text);
  noSecrets(replaced.text, ['FAKE-NEW', ARRIVAL], 'the REST save answer');
  t = await f.latest();
  assert.deepEqual(stay(t).details, { address: '1 Lake Rd', contact: null, arrival: ARRIVAL, confirmation: 'FAKE-NEW', manageUrl: LINK, codes: null });
  // The revision check still holds, and the link is checked like any other.
  assert.equal((await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision - 1, details: { contact: 'Host' } }, f.full)).status, 409);
  const badLink = await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { contact: 'Host', manageUrl: 'http://10.0.0.1/fake-private' } }, f.full);
  assert.equal(badLink.status, 400);
  noSecrets(badLink.text, ['10.0.0.1', 'Host'], 'the validation error');
  // A new leg with details over MCP.
  const leg = await f.tool('save_trip_leg', { trip: t.id, revision: t.revision, mode: 'flight', title: 'Home', details: { confirmation: 'FAKE-FLY-1' } });
  assert.equal(leg.result.isError, undefined, leg.text);
  noSecrets(leg.text, ['FAKE-FLY-1'], 'the new leg');
  assert.equal((await f.latest()).legs.find((l: any) => l.title === 'Home').details.confirmation, 'FAKE-FLY-1');
});

test('trip details for apps, read and update: values back, except door codes and arrival notes', async () => {
  const f = await setup();
  await f.setMode('read');
  let t = await f.latest();
  await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { codes: CODE, arrival: ARRIVAL, confirmation: CONFIRM, manageUrl: LINK } });
  for (const [how, read] of appReads(f)) {
    const { text, trip } = await read();
    assert.equal(stay(trip).details.confirmation, CONFIRM, how);
    assert.equal(stay(trip).details.manageUrl, LINK, how);
    assert.equal(stay(trip).details.codes, null, how);
    assert.equal(stay(trip).details.arrival, null, how);
    assert.ok(stay(trip).detailsFilled.includes('codes') && stay(trip).detailsFilled.includes('arrival'), how);
    assert.equal(trip.legs[0].details.notes, LEG_NOTE, `${how}: leg notes are readable`);
    noSecrets(text, [CODE, ARRIVAL], how);
  }
  // Saving codes is fine; they still never come back, in the answer or later.
  t = await f.latest();
  const saved = await f.tool('save_trip_stay', { trip: t.id, revision: t.revision, id: stay(t).id, details: { codes: 'FAKE-NEW-CODE', arrival: 'FAKE-NEW-ARRIVAL' }, replaceDetails: true });
  assert.equal(saved.result.isError, undefined, saved.text);
  noSecrets(saved.text, ['FAKE-NEW-CODE', 'FAKE-NEW-ARRIVAL'], 'the save answer');
  assert.equal(stay(await f.latest()).details.codes, 'FAKE-NEW-CODE');
  // Lists never carry details.
  noSecrets((await f.tool('list_trips', {})).text, [CONFIRM, LINK, LEG_NOTE], 'list_trips');
});

test('trip details for apps: everyday access, hidden trips and sharing settings stay as they were', async () => {
  const f = await setup();
  await f.setMode('read');
  const everydayMcp = (await f.req('POST', '/api/keys', { name: 'Everyday MCP', scope: 'display' })).json.key as string;
  let t = await f.latest();
  for (const [how, read] of [
    ['everyday REST', async () => (await f.req('GET', `/api/trips/${t.id}`, undefined, f.everyday)).text],
    ['everyday MCP', async () => (await f.tool('get_trip', { trip: t.id }, everydayMcp)).text],
  ] as const) {
    const text = await read();
    noSecrets(text, [CODE, ARRIVAL, CONFIRM, LEG_NOTE], how);
    assert.equal(text.includes('detailsFilled'), false, how);
  }
  assert.equal((await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { address: 'x' } }, f.everyday)).status, 403);
  // A surprise trip stays hidden from apps unless "Connected apps can see it" is on for it.
  t = (await f.req('PATCH', `/api/trips/${t.id}`, { revision: t.revision, audience: 'grownups' })).json;
  assert.equal((await f.req('GET', `/api/trips/${t.id}`, undefined, f.full)).status, 404);
  assert.equal((await f.tool('get_trip', { trip: t.id })).result.isError, true);
  assert.equal((await f.req('PATCH', `/api/trips/${t.id}/stays/${stay(t).id}`, { revision: t.revision, details: { address: 'x' } }, f.full)).status, 404);
  t = (await f.req('PATCH', `/api/trips/${t.id}`, { revision: t.revision, connectedApps: true })).json;
  assert.equal(stay((await f.req('GET', `/api/trips/${t.id}`, undefined, f.full)).json).details.confirmation, CONFIRM);
  // Who sees the trip or its details is still changed only in Kinwall.
  for (const change of [{ detailsAudience: 'everyone' }, { detailsOnWall: true }, { audience: 'everyone' }, { audienceMemberIds: [] }, { connectedApps: false }])
    assert.equal((await f.req('PATCH', `/api/trips/${t.id}`, { revision: t.revision, ...change }, f.full)).status, 403);
  // Walls and kids see what they did before.
  noSecrets((await f.req('GET', `/api/trips/${t.id}`, undefined, f.wall)).text, [CODE, CONFIRM], 'a wall');
});

test('trip details for apps: the export is the same in every mode, and keeps its rules', async () => {
  const f = await setup();
  const exported = async () => { const e = (await f.req('GET', '/api/export')).json; delete e.exportedAt; return JSON.stringify(e); };
  const off = await exported();
  noSecrets(off, [CODE, ARRIVAL, CONFIRM, LEG_NOTE], 'the export');
  assert.equal(off.includes('appTripDetails'), false, 'a backup neither carries nor restores the setting');
  for (const mode of ['write', 'read']) {
    await f.setMode(mode);
    assert.equal(await exported(), off, mode);
    assert.equal((await f.req('GET', '/api/export?includeTripDetails=1', undefined, ADMIN, { 'X-Kinwall-Source': 'mcp' })).status, 403);
    assert.equal((await f.req('GET', '/api/export?includeTripDetails=1', undefined, f.full)).status, 403);
  }
  // Restoring a backup that names the setting leaves it as it is.
  const backup = (await f.req('GET', '/api/export')).json;
  backup.settings.appTripDetails = 'off';
  assert.equal((await f.req('POST', '/api/import', backup)).status, 200);
  assert.equal((await f.req('GET', '/api/settings')).json.appTripDetails, 'read');
});
