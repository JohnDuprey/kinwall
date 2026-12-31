// Trip invitations (village-trips.ts, docs/using/village.md): a shared trip goes only to the families
// invited, and nothing but its name, dates and place until a parent accepts. Accept, decline, leave,
// cancel, take off and invite again, crossing and replayed messages, a hub that isn't the sharer.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';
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
  const origin = `http://localhost:${20100 + ++seq}`;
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

test('invites: only the families picked are invited; before accepting they get the name, dates and place, nothing else', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(s, a, n);
  const t = await lakeTrip(s);
  wire.length = 0;
  const shared = await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: true, legs: true, families: [a.origin] });
  assert.equal(shared.status, 200);
  await all([s, a, n]);
  // The Nolans weren't invited: nothing about the trip reaches them.
  assert.deepEqual(sentTo(n).filter((w) => /^(trip|rsvp|comment)/.test(w.msg.type)), []);
  assert.deepEqual(await invites(n), []);
  // The Parkers: one invitation, with only the name, dates, place and who invited them.
  const got = sentTo(a).filter((w) => /^(trip|rsvp|comment)/.test(w.msg.type));
  assert.deepEqual(got.map((w) => w.msg.type), ['trip.invite']);
  assert.deepEqual(got[0].msg.trip, { title: 'Lake week', startDate: '2027-07-10', endDate: '2027-07-17', dateNote: null, location: 'Lake George' });
  assert.ok(!/Boat tour|Cabin|Bolton|PRIVATE|🛶|planning|The Nolans/.test(JSON.stringify(got)), 'no day plan, stops, emoji, status or other families');
  const [inv] = await invites(a);
  assert.deepEqual([inv.by.name, inv.group.name, inv.trip.title, inv.trip.location], ['The Rivers', 'Lake crew', 'Lake week', 'Lake George']);
  assert.equal(await copyOf(a), undefined, 'not in Trips yet');
  assert.match(await notes(a), /The Rivers invited you to “Lake week” in Lake crew/);
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'invited' });
  // Walls and kids' devices can't answer.
  const wall = (await a.send('POST', '/api/keys', { name: 'Wall', scope: 'display' })).body.key;
  const tried = await a.app.request(`/api/village/trip-invites/${inv.id}/accept`, { method: 'POST', headers: { Authorization: `Bearer ${wall}` } }, a.env);
  assert.equal(tried.status, 403);
  // Accept: the trip comes in, answered Going.
  const copyId = await accept(a);
  await all([a, s, n]);
  const copy = (await a.send('GET', `/api/trips/${copyId}`)).body;
  assert.deepEqual([copy.title, copy.stops.length, copy.items.map((i: any) => i.title)], ['Lake week', 1, ['Boat tour']]);
  const talk = (await a.send('GET', `/api/trips/${copyId}/village`)).body;
  assert.deepEqual(talk.rsvps.map((r: any) => [r.family.name, r.answer]), [['The Parkers', 'yes']]);
  assert.equal(talk.families, null, 'only the sharer sees who was invited');
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'accepted' });
  assert.match(await notes(s), /The Parkers accepted “Lake week”/);
  // They change it to Can't go and stay on it.
  await a.send('PUT', `/api/trips/${copyId}/village/rsvp`, { answer: 'no' });
  await all([a, s]);
  assert.deepEqual((await s.send('GET', `/api/trips/${t.id}/village`)).body.rsvps.map((r: any) => r.answer), ['no']);
  assert.ok(await copyOf(a), "Can't go is only an answer");
  // Still nothing for the Nolans, though they're in the group; adding a family later shares nothing either.
  assert.deepEqual(sentTo(n).filter((w) => /^(trip|rsvp|comment)/.test(w.msg.type)), []);
});

test('invites: decline tells the sharer; invite again; cancel; take off; at most three invitations a week', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a]);
  const [inv] = await invites(a);
  assert.equal((await a.send('POST', `/api/village/trip-invites/${inv.id}/decline`)).status, 200);
  await all([a, s]);
  assert.deepEqual(await invites(a), []);
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'declined' });
  assert.match(await notes(s), /The Parkers declined “Lake week”/);
  // The old invitation replayed: stays declined.
  const old = wire.find((w) => w.to === a.origin && w.msg.type === 'trip.invite')!.msg;
  assert.equal(await replay(a, s, old), 200);
  assert.deepEqual(await invites(a), []);
  // Invite again: a new invitation.
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200);
  await all([s, a]);
  assert.equal((await invites(a)).length, 1);
  // Cancel it before they answer: gone there, and a late accept changes nothing.
  const pending = (await invites(a))[0];
  offline.add(a.origin);
  assert.equal((await s.send('DELETE', `/api/trips/${t.id}/village/invites?family=${encodeURIComponent(a.origin)}`)).status, 200);
  assert.equal((await a.send('POST', `/api/village/trip-invites/${pending.id}/accept`)).status, 200, 'accepted while the cancel was on its way');
  offline.delete(a.origin);
  await all([s, a]);
  assert.deepEqual(await states(s, t.id), {});
  assert.equal(await copyOf(a), undefined, 'the cancel took the copy back');
  assert.ok(!sentTo(a).some((w) => w.msg.type === 'trip' && w.status === 200 && w.msg.trip), 'and the trip itself never went');
  // A third invitation this week is fine, a fourth is refused.
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200);
  await all([s, a]);
  await accept(a);
  await all([a, s]);
  assert.deepEqual(await states(s, t.id), { 'The Parkers': 'accepted' });
  // Take them off: confirmed in the app; their copy goes, keeping what they added.
  assert.equal((await s.send('DELETE', `/api/trips/${t.id}/village/invites?family=${encodeURIComponent(a.origin)}`)).status, 200);
  await all([s, a]);
  assert.equal(await copyOf(a), undefined);
  assert.match(await notes(a), /The Rivers took your family off “Lake week”/);
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 429, 'nobody is nagged');
});

test('invites: leaving takes our entries, answer and comments off for everyone; replays never bring it back; a new invitation starts clean', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers'), c = await family('The Cousins');
  const { g } = await crew(s, a, c);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a, c]);
  const aCopy = await accept(a), cCopy = await accept(c);
  await all([a, c, s, a, c]);
  let copy = (await a.send('GET', `/api/trips/${aCopy}`)).body;
  copy = (await a.send('POST', `/api/trips/${aCopy}/items`, { kind: 'activity', title: 'Parkers picnic', date: '2027-07-13', revision: copy.revision })).body;
  copy = (await a.send('POST', `/api/trips/${aCopy}/legs`, { mode: 'drive', from: 'Home', to: 'Lake', departDate: '2027-07-10', revision: copy.revision })).body;
  await a.send('POST', `/api/trips/${aCopy}/village/comments`, { body: 'Parkers will bring the kayak' });
  await all([a, s, c, a]);
  const onC = () => c.send('GET', `/api/trips/${cCopy}`).then((r) => r.body);
  assert.ok((await onC()).items.some((i: any) => i.title === 'Parkers picnic'), 'the cousins see the picnic');
  assert.ok((await c.send('GET', `/api/trips/${cCopy}/village`)).body.comments.some((x: any) => x.body.includes('kayak')));
  const oldEntry = wire.find((w) => w.to === c.origin && w.msg.type === 'trip.entry' && w.msg.entry.title === 'Parkers picnic')!.msg;
  const oldTrip = wire.filter((w) => w.to === a.origin && w.msg.type === 'trip').at(-1)!.msg;
  const oldInvite = wire.find((w) => w.to === a.origin && w.msg.type === 'trip.invite')!.msg;
  // They left: wall can't, a parent can; their drive stays as a private trip.
  assert.equal(copy.village.ownParts, true);
  assert.equal((await a.send('POST', `/api/trips/${aCopy}/village/leave`, { keep: true })).status, 200);
  // An update crossing the leave.
  const renamed = await edit(s, t.id, { title: 'Lake week!' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  await all([a, s, c, a, s, c]);
  const kept = (await a.send('GET', `/api/trips/${aCopy}`)).body;
  assert.deepEqual([kept.title, kept.village, kept.legs.length, kept.stops.length], ['Trip', null, 1, 0], 'only our drive, under a plain name');
  assert.equal(await copyOf(a, 'Lake week!'), undefined, "the crossing update didn't bring it back");
  assert.deepEqual(await states(s, t.id), { 'The Cousins': 'accepted', 'The Parkers': 'left' });
  assert.match(await notes(s), /The Parkers left “Lake week”/);
  for (const [f, id] of [[s, t.id], [c, cCopy]] as const) {
    const x = (await f.send('GET', `/api/trips/${id}`)).body, v = (await f.send('GET', `/api/trips/${id}/village`)).body;
    assert.ok(!x.items.some((i: any) => i.title === 'Parkers picnic'), `${f.name}: their entry is gone`);
    assert.ok(!v.comments.some((m: any) => m.family.name === 'The Parkers') && !v.rsvps.some((r: any) => r.family.name === 'The Parkers'), `${f.name}: their words are gone`);
  }
  // Replays: the old trip, the old invitation, their old entry.
  assert.equal(await replay(a, s, oldTrip), 200);
  assert.equal(await replay(a, s, oldInvite), 200);
  assert.deepEqual(await invites(a), []);
  assert.ok(!(await onC()).items.some((i: any) => i.title === 'Parkers picnic'));
  // Invited again: a clean start. Their old entry replayed doesn't come back on the cousins' copy.
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200);
  await all([s, a]);
  const again = await accept(a);
  await all([a, s, c, a, c]);
  const fresh = (await a.send('GET', `/api/trips/${again}`)).body;
  assert.deepEqual([fresh.title, fresh.legs.length, fresh.items.map((i: any) => i.title)], ['Lake week!', 0, ['Boat tour']]);
  assert.ok((await c.send('GET', `/api/trips/${cCopy}/village`)).body.rsvps.some((r: any) => r.family.name === 'The Parkers'), 'their new answer reaches the cousins');
  assert.equal(await replay(c, s, oldEntry), 200);
  assert.ok(!(await onC()).items.some((i: any) => i.title === 'Parkers picnic'), 'their entry from before stays gone');
});

test('invites: leaving and deleting our own parts; put away stays ours and stays put away', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a]);
  const id = await accept(a);
  await all([a, s]);
  let copy = (await a.send('GET', `/api/trips/${id}`)).body;
  assert.equal(copy.village.ownParts, false);
  // Put away: allowed on their trip, here only.
  wire.length = 0;
  const away = await a.send('PATCH', `/api/trips/${id}`, { archivedAt: new Date().toISOString(), revision: copy.revision });
  assert.equal(away.status, 200, JSON.stringify(away.body));
  await all([a, s]);
  assert.deepEqual(wire.filter((w) => w.to === s.origin), [], 'nothing is sent');
  await edit(s, t.id, { location: 'Lake Placid' });
  await all([s, a]);
  copy = (await a.send('GET', `/api/trips/${id}`)).body;
  assert.deepEqual([copy.location, !!copy.archivedAt], ['Lake Placid', true], 'an update keeps it put away');
  assert.ok(!((await a.send('GET', '/api/trips')).body as any[]).some((x) => x.id === id));
  copy = (await a.send('PATCH', `/api/trips/${id}`, { archivedAt: null, revision: copy.revision })).body;
  assert.equal(copy.archivedAt ?? null, null);
  copy = (await a.send('POST', `/api/trips/${id}/legs`, { mode: 'drive', from: 'Home', to: 'Lake', revision: copy.revision })).body;
  assert.equal((await a.send('POST', `/api/trips/${id}/village/leave`, { keep: false })).status, 200);
  assert.equal((await a.send('GET', `/api/trips/${id}`)).status, 404, 'deleted, with our drive');
});

test('invites: a hub that is not the sharer passes on only what is addressed, and keeps nothing of a trip it is not on', async () => {
  const h = await family('Hub Family'), s = await family('The Rivers'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(h, s, a, n);
  const t = await lakeTrip(s);
  wire.length = 0;
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, families: [a.origin] })).status, 200);
  await all([s, h, a, n]);
  assert.deepEqual(await invites(h), [], 'the hub is not invited');
  assert.deepEqual(await invites(n), []);
  await accept(a);
  await all([a, h, s, h, a]);
  const copy = await copyOf(a);
  assert.deepEqual(copy.items.map((i: any) => i.title), ['Boat tour']);
  assert.deepEqual([copy.village.by.name, copy.village.via.name], ['The Rivers', 'Hub Family']);
  await a.send('POST', `/api/trips/${copy.id}/village/comments`, { body: 'See you there' });
  await all([a, h, s]);
  assert.ok((await s.send('GET', `/api/trips/${t.id}/village`)).body.comments.some((c: any) => c.body === 'See you there'));
  // The hub relayed it, but holds no copy, invitation, part, answer or comment, and the Nolans got nothing.
  for (const table of ['village_trip_invites', 'village_trip_parts', 'village_rsvps', 'village_comments']) assert.equal(h.db.prepare(`SELECT count(*) n FROM ${table}`).first().n, 0, table);
  assert.equal(h.db.prepare("SELECT count(*) n FROM village_events WHERE kind = 'trip'").first().n, 0);
  assert.ok(!((await h.send('GET', '/api/trips')).body as any[]).length);
  assert.deepEqual(sentTo(n).filter((w) => /^(trip|rsvp|comment)/.test(w.msg.type)), []);
  assert.ok(!wire.some((w) => w.msg.to && w.to !== h.origin), 'who to pass it on to is taken off before it is');
  // The hub can't answer for a family: an accept for the Nolans, made by the hub, is refused.
  const accepted = wire.find((w) => w.msg.type === 'trip.reply')!.msg;
  const forged = { ...accepted, family: { url: n.origin, name: 'The Nolans' } };
  assert.equal(await replay(s, h, forged), 403);
  // Stop sharing while the Nolans' invitation is open: it goes from their list.
  await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [n.origin] });
  await all([s, h, n]);
  assert.equal((await invites(n)).length, 1);
  await s.send('DELETE', `/api/trips/${t.id}/village`);
  await all([s, h, n, a]);
  assert.deepEqual(await invites(n), []);
  assert.equal(await copyOf(a), undefined);
});

test('invites: leaving the group, or being removed or blocked, ends invitations and trips', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers'), b = await family('The Bakers');
  const { g, links } = await crew(s, a, b);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a, b]);
  await accept(b);
  await all([b, s]);
  // The Parkers leave the group with the invitation open: gone, and off the sharer's list.
  const gOnA = (await a.send('GET', '/api/village')).body.groups[0].id;
  assert.equal((await a.send('DELETE', `/api/village/groups/${gOnA}`)).status, 200);
  await all([a, s]);
  assert.deepEqual(await invites(a), []);
  assert.deepEqual(await states(s, t.id), { 'The Bakers': 'accepted' });
  // The sharer blocks the Bakers: they're off the trip, their copy goes.
  assert.equal((await s.send('POST', `/api/village/links/${links[1].onA}/block`)).status, 200);
  await all([s, b]);
  assert.deepEqual(await states(s, t.id), {});
  assert.equal(await copyOf(b), undefined);
});

test('invites: a trip shared before invitations counts as accepted, and an older Kinwall gets no more than an invitation', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a]);
  await accept(a);
  await all([a, s]);
  // As if shared before invitations: no audience said yet, no invitation kept.
  const ve = s.db.prepare("SELECT id FROM village_events WHERE kind = 'trip'").first().id;
  s.db.prepare("UPDATE village_trip_audience SET invited_at = NULL WHERE share = ?").bind(ve).run();
  s.db.prepare('UPDATE village_events SET audience = NULL WHERE id = ?').bind(ve).run();
  a.db.prepare("UPDATE village_events SET invited_at = NULL, audience = NULL WHERE kind = 'trip'").run();
  await edit(s, t.id, { title: 'Lake week', location: 'Lake Placid' });
  await all([s, a]);
  assert.equal((await copyOf(a)).location, 'Lake Placid', 'still on it');
  assert.ok(a.db.prepare("SELECT audience FROM village_events WHERE kind = 'trip'").first().audience, 'told who is on it');
  // An older Kinwall answers 400 to an invitation: it gets nothing more.
  const o = await family('Old Kinwall');
  const ol = await link(s, o);
  await s.send('PUT', `/api/village/groups/${g.id}/families/${ol.onA}`);
  await all([s, o]);
  const real = o.app;
  o.app = { request: async (p: string, init: any, env: any) => { const m = JSON.parse(String(init?.body ?? '{}')); return String(m.type).startsWith('trip.') && !['trip.removed', 'trip.entry', 'trip.entry.removed'].includes(m.type) ? new Response('{}', { status: 400 }) : real.request(p, init, env); } } as any;
  wire.length = 0;
  await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [o.origin] });
  await all([s, o]);
  await edit(s, t.id, { title: 'Lake week', status: 'ready' });
  await all([s, o]);
  assert.deepEqual([...new Set(sentTo(o).map((w) => w.msg.type).filter((x) => x.startsWith('trip')))], ['trip.invite']);
  assert.deepEqual(await states(s, t.id), { 'Old Kinwall': 'invited', 'The Parkers': 'accepted' });
  o.app = real;
});

test('invites: no booking detail leaves, nor shows to the other family by screen, REST or a connected app', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const SECRET = ['ADDR-9 Pine Rd', 'CONTACT-555-0100', 'ARRIVE-gate code', 'CONF-QX7K2P', 'https://manage.example/stay', 'CODES-4321', 'LEGCONF-ZZ9', 'https://manage.example/leg', 'LEGNOTES-terminal B', 'LEG-PRIVATE-NOTE', 'STAY-PRIVATE-NOTE'];
  let t = await lakeTrip(s);
  const add = async (kind: string, body: any) => { const r = await s.send('POST', `/api/trips/${t.id}/${kind}`, { ...body, revision: t.revision }); assert.ok(r.status < 300, JSON.stringify(r.body)); t = r.body; };
  await add('stay-groups', { label: 'Cabin nights', checkIn: '2027-07-10', checkOut: '2027-07-17' });
  await add('stays', { groupId: t.stayGroups[0].id, name: 'Pine Cabin', town: 'Bolton Landing', kind: 'rental', booking: 'booked', notes: SECRET[10], details: { address: SECRET[0], contact: SECRET[1], arrival: SECRET[2], confirmation: SECRET[3], manageUrl: SECRET[4], codes: SECRET[5] } });
  t = (await s.send('POST', `/api/trips/${t.id}/stay-groups/${t.stayGroups[0].id}/choose`, { optionId: t.stayGroups[0].options[0].id, revision: t.revision })).body;
  await add('legs', { mode: 'flight', from: 'BOS', to: 'ALB', departDate: '2027-07-10', departTime: '08:00', carrier: 'Cape Air', number: '123', booking: 'booked', notes: SECRET[9], details: { confirmation: SECRET[6], manageUrl: SECRET[7], notes: SECRET[8] } });
  wire.length = 0;
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: true, legs: true });
  await all([s, a]);
  const id = await accept(a);
  await all([a, s, a]);
  const leak = (x: unknown) => SECRET.find((v) => JSON.stringify(x).includes(v));
  assert.ok(wire.some((w) => w.msg.type === 'trip' && w.msg.trip.stays.length && w.msg.trip.legs.length), 'the stay and flight themselves are shared');
  assert.equal(leak(wire), undefined, 'in a message sent');
  const mcp = { 'X-Kinwall-Source': 'mcp' };
  const reads = [
    await a.send('GET', `/api/trips/${id}`), await a.send('GET', '/api/trips'), await a.send('GET', `/api/trips/${id}/village`), await a.send('GET', '/api/trips/links'),
    await a.send('GET', '/api/export'), await a.send('GET', '/api/notifications'), await a.send('GET', `/api/trips/${id}`, undefined, mcp), await a.send('GET', '/api/trips', undefined, mcp),
  ];
  for (const r of reads) assert.equal(leak(r.body), undefined, 'readable on the other family’s Kinwall');
  const tables = (a.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().results as any[]).map((r) => r.name);
  for (const table of tables) assert.equal(leak(a.db.prepare(`SELECT * FROM "${table}"`).all().results), undefined, `stored in ${table}`);
});

test('messages: unread counts only other families, per person here, never sent, and goes with the trip', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: false, legs: false });
  await all([s, a]);
  const copyId = await accept(a);
  await all([a, s]);
  // Two grown-ups at the Rivers, each with their own phone.
  const phone = async (name: string) => {
    const m = (await s.send('POST', '/api/members', { name, color: '#E8A33D', avatar: '🌻', grownUp: true })).body;
    const k = (await s.send('POST', '/api/keys', { name: `${name}'s phone`, scope: 'admin' })).body;
    assert.equal((await s.send('PATCH', `/api/keys/${k.id}`, { kind: 'grownup', owner: m.id })).status, 200);
    return async (path: string, method = 'GET', body?: any) => (await (await s.app.request(path, { method, headers: { Authorization: `Bearer ${k.key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }, s.env)).json()) as any;
  };
  const alex = await phone('Alex'), sam = await phone('Sam');
  await s.send('POST', `/api/trips/${t.id}/village/comments`, { body: 'Ours never count' });
  await a.send('POST', `/api/trips/${copyId}/village/comments`, { body: 'Boat at ten?' });
  await a.send('POST', `/api/trips/${copyId}/village/comments`, { body: 'Bring snacks' });
  wire.length = 0;
  await all([s, a]);
  const v = await alex(`/api/trips/${t.id}/village`);
  assert.deepEqual([v.unread, v.comments.length], [2, 3]);
  const newest = v.comments.at(-1).createdAt;
  assert.deepEqual(await alex(`/api/trips/${t.id}/village/read`, 'POST', { at: newest }), { ok: true });
  assert.equal((await alex(`/api/trips/${t.id}/village`)).unread, 0, 'Alex read them');
  assert.equal((await sam(`/api/trips/${t.id}/village`)).unread, 2, 'Sam hasn’t');
  assert.equal((await alex(`/api/trips/${t.id}/village/read`, 'POST', { at: '2000-01-01T00:00:00.000Z' })).ok, true);
  assert.equal((await alex(`/api/trips/${t.id}/village`)).unread, 0, 'an older mark never makes them unread again');
  // The other family's side counts our message, not its own.
  assert.equal((await a.send('GET', `/api/trips/${copyId}/village`)).body.unread, 1);
  // Reading sends nothing: no read receipts.
  await all([s, a]);
  assert.deepEqual(wire.filter((w) => w.to === a.origin).map((w) => w.msg.type), []);
  // The notice opens the trip with its messages.
  assert.ok(((await s.send('GET', '/api/notifications')).body as any[]).some((n) => n.url === `/#/trips?trip=${encodeURIComponent(t.id)}&messages=1`));
  // Stop sharing: the marks go with it.
  assert.ok(s.db.prepare('SELECT count(*) AS n FROM village_reads').first().n > 0);
  await s.send('DELETE', `/api/trips/${t.id}/village`);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM village_reads').first().n, 0);
});

test('worth a look on their trip: only what we can change, with their stays, stops and plan as context', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  let t = await lakeTrip(s); // 7/10–7/17, Boat tour 7/12 at 10:00
  const on = async (f: F, id: string, kind: string, body: any) => { const cur = (await f.send('GET', `/api/trips/${id}`)).body; const r = await f.send('POST', `/api/trips/${id}/${kind}`, { ...body, revision: cur.revision }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
  const stay = async (f: F, id: string, label: string, checkIn: string, checkOut: string) => {
    let x = await on(f, id, 'stay-groups', { label, checkIn, checkOut });
    const gid = x.stayGroups.find((y: any) => y.label === label).id;
    x = await on(f, id, 'stays', { groupId: gid, name: `${label} place`, kind: 'hotel' });
    const opt = x.stayGroups.find((y: any) => y.id === gid).options[0].id;
    assert.equal((await f.send('POST', `/api/trips/${id}/stay-groups/${gid}/choose`, { optionId: opt, revision: x.revision })).status, 200);
  };
  // The Rivers' own problems: no place for 7/14–7/17, and something after the trip.
  await stay(s, t.id, 'Cabin nights', '2027-07-10', '2027-07-14');
  t = await on(s, t.id, 'items', { kind: 'activity', title: 'Fireworks', date: '2027-07-20', time: '21:00' });
  assert.deepEqual(t.checks.map((c: any) => c.code).sort(), ['outside_trip', 'uncovered_nights'], 'theirs, on their own trip');
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: true, legs: false });
  await all([s, a]);
  const id = await accept(a);
  await all([a, s, a]);
  const checks = async () => ((await a.send('GET', `/api/trips/${id}`)).body.checks as any[]).map((c) => `${c.code}:${c.part}:${c.from}`);
  assert.deepEqual(await checks(), [], 'their problems are not ours, and no checks before we add anything');
  // Our own stay after theirs: their stay covers the first nights, ours the rest.
  await stay(a, id, 'Motel', '2027-07-14', '2027-07-17');
  assert.deepEqual(await checks(), [], 'every night covered');
  // Our flight home leaves during their boat tour.
  await on(a, id, 'legs', { mode: 'flight', from: 'ALB', to: 'BOS', departDate: '2027-07-12', departTime: '09:30', departTz: 'America/New_York', arriveDate: '2027-07-12', arriveTime: '11:00', arriveTz: 'America/New_York' });
  assert.deepEqual(await checks(), ['plan_clash:travel:2027-07-12']);
  // They stop sharing their stays: we can't tell which nights they cover, so nothing is said about nights.
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, stays: false, legs: false });
  await all([s, a, s, a]);
  assert.equal((await a.send('GET', `/api/trips/${id}`)).body.stayGroups.filter((x: any) => x.shared).length, 0);
  assert.deepEqual(await checks(), ['plan_clash:travel:2027-07-12'], 'no “no place to stay” for 7/10–7/14');
});

test('invites: several at once are all or nothing; the refusal names the family; a first share over the limit shares nothing', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers'), n = await family('The Nolans');
  const { g } = await crew(s, a, n);
  const t = await lakeTrip(s);
  const cancel = (f: F) => s.send('DELETE', `/api/trips/${t.id}/village/invites?family=${encodeURIComponent(f.origin)}`);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, families: [a.origin] });
  await cancel(a);
  for (let i = 0; i < 2; i++) { assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [a.origin] })).status, 200); await cancel(a); }
  const r = await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [n.origin, a.origin] });
  assert.equal(r.status, 429);
  assert.match(r.body.error, /The Parkers/, 'says which family');
  assert.deepEqual(await states(s, t.id), {}, 'The Nolans were not invited either');
  await all([s, a, n]);
  assert.deepEqual(await invites(n), []);
  assert.equal((await s.send('POST', `/api/trips/${t.id}/village/invites`, { families: [n.origin] })).status, 200, 'the refused try used up nothing');
  assert.deepEqual(await states(s, t.id), { 'The Nolans': 'invited' });
  // Over the hourly limit, a first share does nothing at all.
  const u = (await s.send('POST', '/api/trips', { title: 'Ski weekend', status: 'planning', startDate: '2027-02-05', endDate: '2027-02-07' })).body;
  s.db.prepare("UPDATE rate_limits SET count = 60 WHERE key = 'village-trip-invites'").run();
  const share = await s.send('PUT', `/api/trips/${u.id}/village`, { groupId: g.id });
  assert.equal(share.status, 429);
  assert.equal(s.db.prepare("SELECT count(*) n FROM village_events WHERE event_id = ?").bind(u.id).first().n, 0, 'not shared');
});

test('invites: right after accepting, the trip says its plan is on its way, also while the sharer is offline, until it arrives', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const t = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id });
  await all([s, a]);
  offline.add(s.origin);
  const id = await accept(a);
  let copy = (await a.send('GET', `/api/trips/${id}`)).body;
  assert.equal(copy.village.waiting, true, 'on its way');
  assert.equal(copy.items.length, 0);
  await all([a, s]);
  assert.equal((await a.send('GET', `/api/trips/${id}`)).body.village.waiting, true, 'still, while they are offline');
  offline.delete(s.origin);
  await all([a, s]);
  copy = (await a.send('GET', `/api/trips/${id}`)).body;
  assert.equal(copy.village.waiting, undefined, 'arrived');
  assert.equal(copy.status, 'planning');
  assert.ok(copy.items.some((i: any) => i.title === 'Boat tour'));
});

test('invites: an accepted trip whose yes was lost asks again when it is opened, and the plan comes', async (t) => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const trip = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${trip.id}/village`, { groupId: g.id });
  await all([s, a]);
  const id = await accept(a);
  a.db.prepare('DELETE FROM village_outbox').run(); // the yes never left (or was given up on)
  await all([a, s]);
  assert.equal((await a.send('GET', `/api/trips/${id}`)).body.village.waiting, true);
  await all([a, s]);
  assert.equal((await a.send('GET', `/api/trips/${id}`)).body.village.waiting, true, 'not asked again straight away');
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  t.after(() => mock.timers.reset());
  await a.send('GET', `/api/trips/${id}`); // opened later: asks again
  await all([a, s, a]);
  const copy = (await a.send('GET', `/api/trips/${id}`)).body;
  assert.equal(copy.village.waiting, undefined, 'the plan came');
  assert.ok(copy.items.some((i: any) => i.title === 'Boat tour'));
  assert.deepEqual(await states(s, trip.id), { 'The Parkers': 'accepted' });
});

test('invites: when the sharer has the yes but its plan was lost, asking again brings the plan, a few times an hour at most', async (t) => {
  const s = await family('The Rivers'), a = await family('The Parkers');
  const { g } = await crew(s, a);
  const trip = await lakeTrip(s);
  await s.send('PUT', `/api/trips/${trip.id}/village`, { groupId: g.id });
  await all([s, a]);
  const id = await accept(a);
  await all([a]); // the yes arrives
  s.db.prepare('DELETE FROM village_outbox').run(); // the plan never left
  assert.deepEqual(await states(s, trip.id), { 'The Parkers': 'accepted' });
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  t.after(() => mock.timers.reset());
  await a.send('GET', `/api/trips/${id}`);
  await all([a, s, a]);
  assert.ok((await a.send('GET', `/api/trips/${id}`)).body.items.some((i: any) => i.title === 'Boat tour'), 'the plan came');
});

test('families page: an invited family sees who is on the trip from what its Kinwall already has, and answers open the Families page', async () => {
  const s = await family('The Rivers'), a = await family('The Parkers'), b = await family('The Nolans'), c = await family('The Okafors');
  const { g } = await crew(s, a, b, c);
  const t = await lakeTrip(s);
  assert.equal((await s.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id, families: [a.origin, b.origin, c.origin] })).status, 200);
  await flushAll(s, a, b, c);
  const aCopy = await accept(a), bCopy = await accept(b);
  const [inv] = await invites(c);
  await c.send('POST', `/api/village/trip-invites/${inv.id}/decline`);
  await flushAll(a, b, c, s, a, b, s, a, b);
  const sent = wire.length;
  const mine = (await s.send('GET', `/api/trips/${t.id}/village`)).body;
  assert.equal(mine.onTrip, null, 'the sharer has its own list');
  assert.deepEqual(Object.fromEntries(mine.families.map((x: any) => [x.family.name, x.state])), { 'The Parkers': 'accepted', 'The Nolans': 'accepted', 'The Okafors': 'declined' });
  for (const [f, copy, other] of [[a, aCopy, 'The Nolans'], [b, bCopy, 'The Parkers']] as const) {
    const v = (await f.send('GET', `/api/trips/${copy}/village`)).body;
    assert.equal(v.families, null);
    assert.deepEqual(v.onTrip.map((x: any) => x.name), ['The Rivers', other], `${f.name}: the sharer, then the others on it; never who declined`);
  }
  assert.equal(wire.length, sent, 'reading the page sends nothing');
  const urls = ((await s.send('GET', '/api/notifications')).body as any[]).filter((n) => /accepted|declined/.test(n.title)).map((n) => n.url);
  assert.ok(urls.length >= 3 && urls.every((u: string) => u === `/#/trips?trip=${encodeURIComponent(t.id)}&part=families`), JSON.stringify(urls));
});
