// Another family's travel, stays and stops on a trip they shared are theirs (village-trips.ts, travel.ts
// readTrip): never counted, booked, dated or added to the calendar as ours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptInvites } from './village-accept.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';

const KEY = 'theirs_fake_admin';
const peers = new Map<string, any>();
const wire: string[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (!peers.has(u.origin)) return new Response('{}', { status: 503 });
  if (u.pathname === '/api/village/inbox') wire.push(String(init.body));
  const p = peers.get(u.origin);
  return p.app.request(u.pathname + u.search, init, p.env);
}) as typeof fetch;

let seq = 0;
async function family(name: string) {
  const origin = `http://localhost:${19900 + ++seq}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const f = { origin, db, env, app, send }; peers.set(origin, f);
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', timezone: 'America/New_York', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name });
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
const honoluluToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Honolulu' }).format(new Date());
const day = (offset: number) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);

test('theirs: a shared flight is never booked, counted, dated or added to the calendar as ours', async () => {
  const parkers = await family('The Parkers'), rivers = await family('The Rivers');
  const pr = await link(parkers, rivers);
  const g = (await parkers.send('POST', '/api/village/groups', { name: 'Family', color: '#336699' })).body;
  await parkers.send('PUT', `/api/village/groups/${g.id}/families/${pr.onA}`);
  await flushAll(parkers, rivers);
  // The Rivers' trip: a booked flight leaving later today in another time zone, a booked stay.
  let t = (await rivers.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: day(-1), endDate: day(6) })).body;
  const add = async (part: string, body: any) => { t = (await rivers.send('POST', `/api/trips/${t.id}/${part}`, { ...body, revision: t.revision })).body; };
  await add('legs', { mode: 'flight', from: 'DEN', to: 'ALB', departDate: honoluluToday(), departTime: '23:59', departTz: 'Pacific/Honolulu', arriveDate: day(1), arriveTime: '10:00', arriveTz: 'America/New_York', carrier: 'Cape Air', number: '123', booking: 'booked', details: { confirmation: 'QX7K2P' } });
  await add('stay-groups', { label: 'The cabin', checkIn: day(1), checkOut: day(6) });
  await add('stays', { groupId: t.stayGroups[0].id, name: 'Pine Cabin', kind: 'rental', booking: 'booked' });
  t = (await rivers.send('POST', `/api/trips/${t.id}/stay-groups/${t.stayGroups[0].id}/choose`, { optionId: t.stayGroups[0].options[0].id, revision: t.revision })).body;
  wire.length = 0;
  assert.equal((await rivers.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: true, legs: true })).status, 200);
  await flushAll(rivers, parkers); await acceptInvites(rivers, parkers); await flushAll(rivers, parkers);
  const sent = wire.filter((w) => w.includes('"type":"trip"'));
  assert.ok(sent.length > 0);
  assert.ok(!sent.some((w) => /booking|QX7K2P|confirmation/.test(w)), 'whether they booked it never leaves');
  // The Parkers' copy, with a drive of their own a day later.
  const copyId = parkers.db.prepare("SELECT event_id FROM village_events WHERE kind = 'trip'").first().event_id;
  let copy = (await parkers.send('GET', `/api/trips/${copyId}`)).body;
  copy = (await parkers.send('POST', `/api/trips/${copyId}/legs`, { mode: 'drive', from: 'Home', to: 'Lake', departDate: day(1), revision: copy.revision })).body;
  const theirs = copy.legs.find((l: any) => l.shared), ours = copy.legs.find((l: any) => !l.shared);
  assert.ok(theirs && ours);
  assert.deepEqual([theirs.booking, theirs.details, theirs.hasDetails], [null, null, false], 'no booking state for their flight');
  const stay = copy.stayGroups[0];
  assert.equal(stay.shared, true);
  assert.deepEqual([stay.options[0].name, stay.options[0].booking], ['Pine Cabin', null]);
  assert.deepEqual(
    [copy.counts.legs, copy.counts.legsBooked, copy.counts.sharedLegs, copy.counts.stayGroups, copy.counts.staysBooked, copy.counts.staysChosen, copy.counts.sharedStayGroups],
    [1, 0, 1, 0, 0, 0, 1],
    'counted as ours only when ours',
  );
  // Their flight leaves today in Honolulu: our clock stays ours.
  assert.notEqual(copy.travelDay.timeZone, 'Pacific/Honolulu');
  assert.notEqual(copy.travelDay.source, 'leg');
  const listed = (await parkers.send('GET', '/api/trips')).body.find((x: any) => x.id === copyId);
  assert.deepEqual([listed.counts.legs, listed.counts.sharedLegs, listed.travelDay.timeZone !== 'Pacific/Honolulu'], [1, 1, true]);
  assert.deepEqual(copy.checks, []);
  // Never on our calendar as ours.
  const cal = (await parkers.send('POST', '/api/calendars', { kind: 'local', name: 'Home' })).body;
  const pub = await parkers.send('POST', `/api/trips/${copyId}/calendar`, { revision: copy.revision, calendarId: cal.id, span: false, legs: [theirs.id], stays: [], items: [] });
  assert.equal(pub.status, 400);
  const pubStay = await parkers.send('POST', `/api/trips/${copyId}/calendar`, { revision: copy.revision, calendarId: cal.id, span: false, legs: [], stays: [stay.options[0].id], items: [] });
  assert.equal(pubStay.status, 400);
  // The Rivers still see their own booking.
  const own = (await rivers.send('GET', `/api/trips/${t.id}`)).body;
  assert.deepEqual([own.legs[0].booking, own.counts.legsBooked, own.counts.sharedLegs], ['booked', 1, 0]);
});

test('theirs: a day plan entry with no day stays with our family until it is on a day; notes and links never leave', async () => {
  const parkers = await family('The Parkers'), rivers = await family('The Rivers');
  const pr = await link(parkers, rivers);
  const g = (await parkers.send('POST', '/api/village/groups', { name: 'Family', color: '#336699' })).body;
  await parkers.send('PUT', `/api/village/groups/${g.id}/families/${pr.onA}`);
  await flushAll(parkers, rivers);
  const t = (await rivers.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: day(3), endDate: day(9) })).body;
  assert.equal((await rivers.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  await flushAll(rivers, parkers); await acceptInvites(rivers, parkers); await flushAll(rivers, parkers);
  const copyId = parkers.db.prepare("SELECT event_id FROM village_events WHERE kind = 'trip'").first().event_id;
  let copy = (await parkers.send('GET', `/api/trips/${copyId}`)).body;
  wire.length = 0;
  copy = (await parkers.send('POST', `/api/trips/${copyId}/items`, { kind: 'activity', title: 'Canoe rental', notes: 'PRIVATE-NOTE', url: 'https://private.example/canoe', revision: copy.revision })).body;
  await flushAll(parkers, rivers);
  assert.ok(!wire.some((w) => w.includes('Canoe rental')), 'not sent while it has no day');
  const item = copy.items.find((i: any) => i.title === 'Canoe rental');
  copy = (await parkers.send('PATCH', `/api/trips/${copyId}/items/${item.id}`, { date: day(4), revision: copy.revision })).body;
  await flushAll(parkers, rivers);
  assert.ok(wire.some((w) => w.includes('Canoe rental')), 'sent once it is on a day');
  assert.ok(!wire.some((w) => /PRIVATE-NOTE|private\.example/.test(w)), 'notes and links never leave');
  const onRivers = (await rivers.send('GET', `/api/trips/${t.id}`)).body.items.find((i: any) => i.title === 'Canoe rental');
  assert.deepEqual([onRivers?.notes ?? null, onRivers?.url ?? null, onRivers?.addedBy?.name], [null, null, 'The Parkers']);
});

test('theirs: notes in the bell tell two families with the same name apart', async () => {
  const rivers = await family('The Rivers'), a = await family('The Parkers'), b = await family('the parkers');
  const ra = await link(rivers, a), rb = await link(rivers, b);
  const g = (await rivers.send('POST', '/api/village/groups', { name: 'Lake crew', color: '#336699' })).body;
  await rivers.send('PUT', `/api/village/groups/${g.id}/families/${ra.onA}`);
  await rivers.send('PUT', `/api/village/groups/${g.id}/families/${rb.onA}`);
  await flushAll(rivers, a, b);
  const t = (await a.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: day(3), endDate: day(9) })).body;
  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  await flushAll(a, rivers, b);
  const titles = rivers.db.prepare("SELECT title FROM notifications WHERE kind = 'village'").all().results.map((n: any) => n.title) as string[];
  const shared = titles.find((x) => x.includes('Lake week'));
  assert.ok(shared, titles.join(' | '));
  assert.ok(shared!.includes(`The Parkers (${new URL(a.origin).host})`), shared);
});
