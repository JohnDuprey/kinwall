// What an invited family sets up for itself on a trip another family shared (docs/using/village.md): its
// own calendar events, who sees its booking details, and away days. All of it stays here: nothing is
// sent, the other families' parts never land in it, and their updates never write over it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';
import { createApiKey } from '../src/auth.ts';

const KEY = 'ours_fake_admin', CODE = 'FAKE-PARKERS-CONF-3301', THEIR_CODE = 'FAKE-RIVERS-CONF-9917';
const peers = new Map<string, any>();
const wire: { to: string; body: string }[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url), p = peers.get(u.origin);
  if (!p) return new Response('{}', { status: 503 });
  if (u.pathname === '/api/village/inbox') wire.push({ to: u.origin, body: String(init.body) });
  return p.app.request(u.pathname + u.search, init, p.env);
}) as typeof fetch;

let seq = 0;
async function family(name: string, ...names: [string, boolean][]) {
  const origin = `http://localhost:${24100 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any, key = KEY) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    const text = await r.text();
    return { status: r.status, text, body: (/^[[{]/.test(text) ? JSON.parse(text) : null) as any };
  };
  const f = { origin, db, env, app, send, people: [] as string[], cal: '' }; peers.set(origin, f); 
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', timezone: 'America/New_York', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name });
  for (const [n, grownUp] of names) f.people.push((await send('POST', '/api/members', { name: n, color: '#336699', grownUp })).body.id);
  f.cal = (await send('POST', '/api/calendars', { kind: 'local', name: 'Home' })).body.id;
  return f;
}
type F = Awaited<ReturnType<typeof family>>;
const settle = () => new Promise((r) => setTimeout(r, 50));
async function flush(...fs: F[]) { for (let i = 0; i < 4; i++) { for (const f of fs) { f.db.prepare("UPDATE village_outbox SET next_at='2000-01-01T00:00:00.000Z'").run(); await flushVillage(f.env); } await settle(); } }
const read = async (f: F, id: string, key = KEY) => (await f.send('GET', `/api/trips/${id}`, undefined, key)).body;
const patch = async (f: F, id: string, body: any, key = KEY) => f.send('PATCH', `/api/trips/${id}`, { revision: (await read(f, id)).revision, ...body }, key);
const part = async (f: F, id: string, path: string, body: any) => { const r = await f.send('POST', `/api/trips/${id}/${path}`, { ...body, revision: (await read(f, id)).revision }); assert.ok(r.status < 300, r.text); return r.body; };
const publish = async (f: F, id: string, body: any) => f.send('POST', `/api/trips/${id}/calendar`, { revision: (await read(f, id)).revision, calendarId: f.cal, ...body });
const events = (f: F) => f.db.prepare('SELECT title FROM events ORDER BY title').all().results?.map((e: any) => e.title) ?? [];
const leg = { mode: 'flight', departDate: '2027-07-10', departTime: '08:00', departTz: 'America/New_York', arriveDate: '2027-07-10', arriveTime: '10:00', arriveTz: 'America/New_York', booking: 'booked' };
const saveAway = async (f: F, body: any) => f.send('POST', '/api/away', { ...body, token: (await f.send('POST', '/api/away/preview', body)).body.token });
const activity = (title: string) => ({ kind: 'activity', title, date: '2027-07-12', time: '10:00', tz: 'America/New_York' });

/** The Rivers share "Lake week" with everything on; the Parkers accept and add their own flight and plan. */
async function setup() {
  const s = await family('The Rivers', ['Alex', true], ['Sam', true]), a = await family('The Parkers', ['Casey', true], ['Riley', false]);
  assert.equal((await a.send('POST', '/api/village/join', { invite: (await s.send('POST', '/api/village/invites')).body.invite })).status, 201);
  const link = (await s.send('GET', '/api/village')).body.links[0];
  await s.send('POST', `/api/village/links/${link.id}/accept`);
  const g = (await s.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699' })).body;
  await s.send('PUT', `/api/village/groups/${g.id}/families/${link.id}`);
  await flush(s, a);
  const ts = (await s.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17' })).body.id as string;
  await part(s, ts, 'legs', { ...leg, from: 'DEN', to: 'ALB', details: { confirmation: THEIR_CODE } });
  await part(s, ts, 'items', activity('Rivers canoe race'));
  assert.equal((await s.send('PUT', `/api/trips/${ts}/village`, { groupId: g.id, stays: true, legs: true })).status, 200);
  await flush(s, a);
  const [inv] = (await a.send('GET', '/api/village/trip-invites')).body;
  const ta = (await a.send('POST', `/api/village/trip-invites/${inv.id}/accept`)).body.tripId as string;
  await flush(s, a);
  await part(a, ta, 'legs', { ...leg, from: 'BOS', to: 'BTV', title: 'Parkers fly up', details: { confirmation: CODE } });
  await part(a, ta, 'items', activity('Parkers bake sale'));
  await flush(s, a);
  wire.length = 0;
  return { s, a, g, ts, ta, link };
}

test('ours: an invited family puts the trip and its own parts on its own calendar, never another family\'s', async () => {
  const { s, a, ts, ta } = await setup();
  const t = await read(a, ta);
  const mine = t.legs.find((l: any) => !l.shared), theirs = t.legs.find((l: any) => l.shared);
  const ourPlan = t.items.find((i: any) => i.addedBy.mine), theirPlan = t.items.find((i: any) => !i.addedBy.mine);
  assert.equal((await publish(a, ta, { legs: [theirs.id] })).status, 400);
  assert.equal((await publish(a, ta, { items: [theirPlan.id] })).status, 400, 'another family\'s day plan entry');
  assert.deepEqual(events(a), []);
  const ok = await publish(a, ta, { span: true, legs: [mine.id], items: [ourPlan.id] });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(events(a), ['Lake week', 'Parkers bake sale', 'Parkers fly up']);
  // And the sharing family: not the entry a guest added either.
  const onS = (await read(s, ts)).items.find((i: any) => !i.addedBy.mine);
  assert.equal(onS.title, 'Parkers bake sale');
  assert.equal((await publish(s, ts, { items: [onS.id] })).status, 400);
  assert.deepEqual(events(s), []);
  await flush(a, s);
  assert.deepEqual(wire, [], 'nothing about our calendar is sent');
});

test('ours: who sees our booking details is set on our copy, covers only our own, and stays here', async () => {
  const { s, a, ts, ta } = await setup();
  const kid = (await createApiKey(a.db, 'Kid tablet', 'display', { owner: a.people[1], deviceKind: 'kid' })).key;
  const wall = (await createApiKey(a.db, 'Wall', 'display', { owner: 'shared', deviceKind: 'wall' })).key;
  assert.ok(!(await a.send('GET', `/api/trips/${ta}`, undefined, kid)).text.includes(CODE));
  assert.equal((await patch(a, ta, { detailsAudience: 'everyone' }, kid)).status, 403, 'grown-ups with full access only');
  const r = await patch(a, ta, { detailsAudience: 'everyone', detailsOnWall: true });
  assert.equal(r.status, 200, r.text);
  for (const key of [kid, wall]) {
    const seen = (await a.send('GET', `/api/trips/${ta}`, undefined, key)).text;
    assert.ok(seen.includes(CODE), 'our own');
    assert.ok(!seen.includes(THEIR_CODE));
  }
  assert.equal((await patch(a, ta, { title: 'Ours now' })).status, 403, 'the trip itself stays theirs');
  assert.equal((await patch(a, ta, { audience: 'grownups' })).status, 403);
  await flush(a, s);
  assert.ok(!wire.some((w) => /FAKE-|detailsAudience|detailsOnWall/.test(w.body)));
  assert.equal((await read(s, ts)).detailsAudience, 'grownups', 'the sharing family keeps its own setting');
});

test('ours: the sharer\'s new dates move only the trip; what we set up stays, and we hear about it once', async () => {
  const { s, a, ts, ta } = await setup();
  await patch(a, ta, { memberIds: a.people, detailsAudience: 'everyone', detailsOnWall: true });
  await publish(a, ta, { span: true });
  const person = (memberId: string) => ({ memberId, startDate: '2027-07-10', endDate: '2027-07-17', leaveDayAway: true, returnDayAway: true });
  const away = await saveAway(a, { label: 'Lake week', tripId: ta, people: a.people.map(person), handoffs: [], keepDue: [] });
  assert.ok(away.status < 300, away.text);
  await flush(a, s); wire.length = 0;
  const bell = () => a.db.prepare("SELECT title, body, url FROM notifications WHERE url LIKE '%dates=1'").all().results as any[];
  await patch(s, ts, { emoji: '🛶' }); await flush(s, a);
  assert.deepEqual(bell(), [], 'only for new dates');
  await patch(s, ts, { startDate: '2027-07-11', endDate: '2027-07-18' }); await flush(s, a);
  await patch(s, ts, { startDate: '2027-07-12', endDate: '2027-07-19' }); await flush(s, a);
  const t = await read(a, ta);
  assert.deepEqual([t.startDate, t.detailsAudience, t.detailsOnWall, t.memberIds, t.calendar.span.state, t.awayPeriodIds.length], ['2027-07-12', 'everyone', true, a.people, 'added', 1]);
  assert.equal(a.db.prepare("SELECT start FROM events WHERE title = 'Lake week'").first().start, '2027-07-10', 'the event stays, as after changing our own trip');
  assert.equal(bell().length, 1, 'one note, however many changes');
  assert.match(bell()[0].title, /Lake week/);
  assert.ok(!wire.some((w) => /away|Riley|Casey/i.test(w.body.replace(/"sig":"[^"]*"/g, ''))), 'away days and names are never sent');
});

test('ours: with nothing tied to the old dates there is no note, and events outlive leaving or being taken off', async () => {
  const { s, a, g, ts, ta, link } = await setup();
  await patch(s, ts, { startDate: '2027-07-11' }); await flush(s, a);
  assert.equal(a.db.prepare("SELECT count(*) AS n FROM notifications WHERE url LIKE '%dates=1'").first().n, 0);
  const mine = (await read(a, ta)).legs.find((l: any) => !l.shared);
  await publish(a, ta, { span: true, legs: [mine.id] });
  assert.equal((await s.send('DELETE', `/api/village/groups/${g.id}/families/${link.id}`)).status, 200);
  await flush(s, a);
  const left = await read(a, ta);
  assert.equal(left.village, null);
  assert.deepEqual(events(a), ['Lake week', 'Parkers fly up'], 'ordinary events now');
  assert.equal(left.calendar.span, null, 'the trip\'s own event no longer belongs to what is left of it');
  assert.equal(left.calendar.items.length, 1, 'our flight still does');
});
