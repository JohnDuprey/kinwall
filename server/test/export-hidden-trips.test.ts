// The export follows who may see a trip (trip-audience.ts), like the trip routes: a connected app
// gets no trip it can't open there, nor its stay vote or its name on away days. A parent's own
// device still exports everything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const ADMIN = 'kw_fake_export_hidden_admin';
const NAMES = ['FAKE-SURPRISE-7731', 'FAKE-STOP-Cove', 'FAKE-GROUP-Harbor', 'FAKE-STAY-Cottage', 'FAKE-STAY-Hotel', 'FAKE-LEG-Ferry'];
const SHARED = 'FAKE-SHARED-TRIP-5120';

async function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '../migrations'));
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'https://kinwall.example', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as Env;
  const app = createApp();
  const req = async (method: string, url: string, body?: unknown, key = ADMIN, extra: Record<string, string> = {}) => {
    const res = await app.request(url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    const text = await res.text();
    return { status: res.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) as any : null };
  };
  const signIn = async () => {
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    const reg = (await req('POST', '/oauth/register', { client_name: 'Assistant', redirect_uris: [redirect] })).json;
    const verifier = Buffer.from(randomBytes(32)).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const approved = (await req('POST', '/api/authorizations/approve', { decision: 'approve', client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', scope: 'admin', owner: 'shared' })).json;
    const code = new URL(approved.redirect).searchParams.get('code')!;
    const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect });
    return ((await (await app.request('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() }, env)).json()) as any).access_token as string;
  };
  const features = (await req('GET', '/api/settings')).json.features;
  await req('PATCH', '/api/settings', { features: { ...features, trips: true } });
  const alex = (await req('POST', '/api/members', { name: 'Alex', color: '#336699', grownUp: true })).json;
  const maya = (await req('POST', '/api/members', { name: 'Maya', color: '#339966' })).json;
  // A surprise trip with every part, a stay vote and away days made from it.
  const [title, stop, group, ...rest] = NAMES;
  let trip = (await req('POST', '/api/trips', { title, audience: 'grownups', startDate: '2027-07-10', endDate: '2027-07-14', memberIds: [alex.id, maya.id] })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/stops`, { revision: trip.revision, label: stop })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/stay-groups`, { revision: trip.revision, label: group })).json;
  const groupId = trip.stayGroups[0].id;
  for (const name of rest.slice(0, 2)) trip = (await req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/legs`, { revision: trip.revision, mode: 'ferry', title: rest[2] })).json;
  trip = (await req('POST', `/api/trips/${trip.id}/stay-groups/${groupId}/vote`, { revision: trip.revision })).json;
  const draft = { label: 'Away', tripId: trip.id, people: [{ memberId: maya.id, startDate: '2027-07-10', endDate: '2027-07-14' }] };
  const review = (await req('POST', '/api/away/preview', draft)).json;
  const away = await req('POST', '/api/away', { ...draft, token: review.token });
  assert.ok(away.status < 300, away.text);
  const shared = (await req('POST', '/api/trips', { title: SHARED, audience: 'grownups', connectedApps: true })).json;
  return { db, req, app: await signIn(), trip, shared, awayId: away.json.id as string };
}

test('export: a connected app gets only the trips it can open, a parent gets them all', async () => {
  const f = await fixture();
  const parent = await f.req('GET', '/api/export');
  for (const name of [...NAMES, SHARED]) assert.ok(parent.text.includes(name), `parent export has ${name}`);
  assert.equal(parent.json.awayPeriods[0].tripId, f.trip.id);

  for (const [who, key, extra] of [['MCP', ADMIN, { 'X-Kinwall-Source': 'mcp' }], ['OAuth app', f.app, {}]] as [string, string, Record<string, string>][]) {
    const out = await f.req('GET', '/api/export', undefined, key, extra);
    assert.equal(out.status, 200, `${who}: ${out.text}`);
    for (const name of NAMES) assert.equal(out.text.includes(name), false, `${who}: ${name} left out`);
    assert.equal(out.text.includes(f.trip.id), false, `${who}: nothing points at the hidden trip`);
    assert.ok(out.json.trips.some((t: any) => t.title === SHARED), `${who}: a trip shared with connected apps stays`);
    const period = out.json.awayPeriods.find((p: any) => p.id === f.awayId);
    assert.ok(period, `${who}: away days stay, as on /api/away`);
    assert.equal(period.tripId, null);
    assert.equal(period.tripTitle, null);
  }
});

test('export: restoring a full or an app export keeps every trip', async () => {
  const f = await fixture();
  const full = (await f.req('GET', '/api/export')).json;
  const restored = await f.req('POST', '/api/import', full);
  assert.equal(restored.status, 200, restored.text);
  assert.equal((await f.req('GET', '/api/export')).json.trips.length, 2);

  // An app re-importing its own export: the hidden trip, its vote and its away-day link stay put.
  const partial = (await f.req('GET', '/api/export', undefined, f.app)).json;
  assert.ok(partial.trips.length, 'it has the trip shared with connected apps');
  assert.equal((await f.req('POST', '/api/import', partial, f.app)).status, 403, 'a file with trips is restored only from a grown-up\'s own device');
  partial.trips = []; // the rest of the file goes in
  const back = await f.req('POST', '/api/import', partial, f.app);
  assert.equal(back.status, 200, back.text);
  const after = await f.req('GET', '/api/export');
  for (const name of NAMES) assert.ok(after.text.includes(name), `${name} still there`);
  assert.equal(after.json.awayPeriods.find((p: any) => p.id === f.awayId).tripId, f.trip.id, 'away days keep their trip');
  assert.equal(after.json.polls.find((p: any) => p.tripId === f.trip.id)?.options.length, 2, 'the stay vote keeps its choices');
});

test('import: a connected app can\'t link away days to a trip it can\'t see', async () => {
  const f = await fixture();
  const template = (await f.req('GET', '/api/export')).json.awayPeriods[0];
  const period = (id: string, tripId: string | null) => ({ ...template, id, tripId, tripTitle: null, handoffs: [], keepDue: [] });
  const file = { ...(await f.req('GET', '/api/export', undefined, f.app)).json, trips: [], awayPeriods: [
    period('fake-away-new-hidden', f.trip.id), // a new period pointing at the hidden trip
    period(f.awayId, f.trip.id), // already linked to it
    period('fake-away-new-shared', f.shared.id), // a trip the app can see
  ] };
  const res = await f.req('POST', '/api/import', file, f.app);
  assert.equal(res.status, 200, res.text);
  const links = Object.fromEntries((await f.req('GET', '/api/export')).json.awayPeriods.map((p: any) => [p.id, p.tripId]));
  assert.equal(links['fake-away-new-hidden'], null);
  assert.equal(links[f.awayId], f.trip.id);
  assert.equal(links['fake-away-new-shared'], f.shared.id);
  // A parent's own device links it as before.
  const parent = await f.req('POST', '/api/import', { ...file, awayPeriods: [period('fake-away-parent', f.trip.id)] });
  assert.equal(parent.status, 200, parent.text);
  assert.equal((await f.req('GET', '/api/export')).json.awayPeriods.find((p: any) => p.id === 'fake-away-parent').tripId, f.trip.id);
});
