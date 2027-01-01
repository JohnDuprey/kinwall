// The village (routes/village.ts, village.ts): two families, each its own server, link with an
// invite and both parents' yes, share an event with a group, answer and comment, and leave. Their
// servers talk through a stubbed fetch that hands each request to the other family's app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptInvites } from './village-accept.ts';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { decrypt } from '../src/crypto.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const KEY = 'fc_test_admin_key';
const servers = new Map<string, (path: string, init: RequestInit) => Promise<Response>>();
const realFetch = globalThis.fetch;
const tokensSent: string[] = []; // the village tokens servers present to each other
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const auth = new Headers(init?.headers).get('Authorization');
  if (auth) tokensSent.push(auth.slice('Bearer '.length));
  const server = servers.get(url.origin);
  return server ? server(url.pathname + url.search, init ?? {}) : realFetch(input, init);
}) as typeof fetch;

async function family(origin: string, name: string) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  servers.set(origin, async (p, init) => app.request(p, init, env));
  const send = async (method: string, p: string, body?: unknown, key = KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const features = (await send('GET', '/api/settings')).body.features;
  assert.equal(features.village, false, 'starts off');
  assert.equal((await send('GET', '/api/village')).status, 404);
  assert.equal((await send('PATCH', '/api/settings', { familyName: name, features: { ...features, village: true } })).status, 200);
  await send('PUT', '/api/village/name', { name }); // the name other families see, confirmed
  await send('POST', '/api/members', { name: 'Sam', color: '#336699', grownUp: true });
  const cal = (await send('POST', '/api/calendars', { kind: 'local', name: 'Family' })).body;
  return { env, db, send, cal, origin };
}

/** Background delivery: waits until `check` holds. */
async function eventually<T>(check: () => Promise<T | undefined | false>, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`never happened: ${what}`);
}

const week = { from: '2027-01-01', to: '2027-01-31' };
const events = async (f: Awaited<ReturnType<typeof family>>, key = KEY) => (await f.send('GET', `/api/events?from=${week.from}&to=${week.to}`, undefined, key)).body as any[];

test('village: link two families, share an event with a group, answer, comment, leave', async () => {
  const a = await family('http://a.test', 'Lake Family');
  const b = await family('http://b.test', 'The Neighbors');

  // An invite code (100 bits, single use, a day), redeemed by the other family's server; our parent
  // then confirms, which uses their invite back. Only then is the link active, both ways.
  const codeLikeName = 'Alex & Sam ABCDE-FGHJK-LMNPQ-RSTUV';
  await a.send('PUT', '/api/village/name', { name: codeLikeName });
  const invite = (await a.send('POST', '/api/village/invites')).body;
  const fragment = new URL(invite.invite).hash;
  const params = new URLSearchParams(fragment.split('?')[1]);
  assert.match(fragment, /^#\/village\?code=[A-Z2-9]{5}(-[A-Z2-9]{5}){3}&name=/);
  assert.equal(Buffer.from(params.get('name')!, 'base64url').toString(), codeLikeName);
  assert.equal(invite.invite.toUpperCase().match(/[A-Z0-9]{5}(-[A-Z0-9]{5}){3}/)?.[0], params.get('code'), 'an older Kinwall finds the real code first');
  assert.equal((await a.send('GET', '/api/village', undefined, '')).status, 401);
  assert.equal((await a.send('POST', '/api/village/join', { invite: invite.invite }, '')).status, 401);
  await a.send('PUT', '/api/village/name', { name: 'Lake Family' });
  assert.ok(Math.abs(Date.parse(invite.expiresAt) - Date.now() - 24 * 3600_000) < 60_000);
  const joined = await b.send('POST', '/api/village/join', { invite: invite.invite });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  assert.equal(joined.body.status, 'waiting');
  assert.equal(joined.body.name, 'Lake Family');
  const asked = (await a.send('GET', '/api/village')).body.links;
  assert.deepEqual(asked.map((l: any) => [l.name, l.url, l.status]), [['The Neighbors', 'http://b.test', 'confirm']]);
  assert.equal((await a.send('GET', '/api/village')).body.invites.length, 0, 'single use');
  assert.equal((await a.send('GET', '/api/notifications')).body[0].title, '🏘️ The Neighbors want to join your village');
  assert.equal((await b.send('POST', '/api/village/join', { invite: invite.invite })).status, 409);
  const c = await family('http://c.test', 'Third Family');
  assert.equal((await c.send('POST', '/api/village/join', { invite: invite.invite })).status, 502, 'a used invite is refused');
  assert.equal((await a.send('POST', `/api/village/links/${asked[0].id}/accept`)).status, 200);
  assert.equal((await b.send('GET', '/api/village')).body.links[0].status, 'linked');
  assert.equal((await a.send('GET', '/api/village')).body.links[0].status, 'linked');
  assert.equal((await b.send('GET', '/api/notifications')).body[0].title, '🏘️ Lake Family confirmed: you’re in each other’s village');

  // A group: its own category and read-only calendar on both sides.
  const scouts = (await a.send('POST', '/api/village/groups', { name: 'Scouts', color: '#3FB67B', emoji: '🍀' })).body;
  assert.equal((await a.send('PUT', `/api/village/groups/${scouts.id}/families/${asked[0].id}`)).body.families.length, 2);
  const bGroup = await eventually(async () => (await b.send('GET', '/api/village')).body.groups[0], 'b in the group');
  assert.deepEqual([bGroup.name, bGroup.emoji, bGroup.color, bGroup.mine, bGroup.families.map((f: any) => f.name)], ['Scouts', '🍀', '#3FB67B', false, ['Lake Family', 'The Neighbors']]);
  const bCal = (await b.send('GET', '/api/calendars')).body.find((x: any) => x.id === bGroup.calendarId);
  assert.deepEqual([bCal.kind, bCal.name, bCal.writable, bCal.categoryId], ['village', 'Scouts', false, bGroup.categoryId]);
  assert.equal((await b.send('GET', '/api/categories')).body.find((x: any) => x.id === bGroup.categoryId).emoji, '🍀');

  // Sharing sends the title, time and place: never the notes or who's going.
  const sam = (await a.send('GET', '/api/members')).body[0];
  const campout = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Campout', start: '2027-01-15T22:00:00.000Z', end: '2027-01-16T16:00:00.000Z', allDay: false, location: 'Pine Lake', description: "Maya's inhaler", memberIds: [sam.id] })).body;
  assert.ok(campout.id, JSON.stringify(campout));
  const shared = await a.send('PUT', `/api/events/${campout.id}/village`, { groupId: scouts.id });
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  assert.equal(shared.body.shared.by, null);
  const theirs = await eventually(async () => (await events(b)).find((e) => e.title === 'Campout'), 'b sees it');
  assert.deepEqual([theirs.calendarId, theirs.categoryId, theirs.location, theirs.description ?? null, theirs.memberIds, theirs.readOnly], [bGroup.calendarId, bGroup.categoryId, 'Pine Lake', null, [], true]);
  assert.equal((await events(a)).find((e) => e.id === campout.id).categoryId, scouts.categoryId, 'the group look at home too');
  assert.match((await b.send('GET', '/api/notifications')).body[0].title, /🍀 Lake Family shared “Campout” with Scouts/);
  // The other family can't change it, only tag their own people.
  assert.equal((await b.send('PATCH', `/api/events/${theirs.id}`, { title: 'Mine now' })).status, 400);
  assert.equal((await b.send('DELETE', `/api/events/${theirs.id}`)).status, 400);

  // Answers and comments go both ways, one answer per family.
  assert.equal((await b.send('PUT', `/api/events/${theirs.id}/village/rsvp`, { answer: 'yes' })).status, 200);
  assert.equal((await b.send('POST', `/api/events/${theirs.id}/village/comments`, { body: "Can we bring s'mores?" })).status, 201);
  const seen = await eventually(async () => { const v = (await a.send('GET', `/api/events/${campout.id}/village`)).body; return v.comments.length === 1 && v; }, 'a sees answer and comment');
  assert.deepEqual(seen.rsvps.map((r: any) => [r.family.name, r.answer, r.mine]), [['The Neighbors', 'yes', false]]);
  assert.deepEqual(seen.comments.map((m: any) => [m.family.name, m.author, m.body]), [['The Neighbors', null, "Can we bring s'mores?"]]);
  await a.send('PUT', `/api/events/${campout.id}/village/rsvp`, { answer: 'maybe' });
  await a.send('POST', `/api/events/${campout.id}/village/comments`, { body: 'Yes please!' });
  const bView = await eventually(async () => { const v = (await b.send('GET', `/api/events/${theirs.id}/village`)).body; return v.comments.length === 2 && v.rsvps.length === 2 && v; }, 'b sees ours');
  assert.deepEqual(bView.rsvps.map((r: any) => [r.family.name, r.answer]).sort(), [['Lake Family', 'maybe'], ['The Neighbors', 'yes']]);
  assert.equal(bView.shared.by.name, 'Lake Family');

  // Editing the event at home updates it everywhere.
  await a.send('PATCH', `/api/events/${campout.id}`, { title: 'Winter campout' });
  await eventually(async () => (await events(b)).some((e) => e.title === 'Winter campout'), 'b sees the edit');

  // Wall screens and kids' devices see the event, never the answers or comments.
  const wall = (await b.send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' })).body.key;
  assert.ok((await events(b, wall)).some((e) => e.id === theirs.id));
  assert.equal((await b.send('GET', `/api/events/${theirs.id}/village`, undefined, wall)).status, 403);
  assert.equal((await b.send('GET', '/api/village', undefined, wall)).status, 403);
  assert.ok(!(await b.send('GET', '/api/notifications', undefined, wall)).body.some((n: any) => n.kind === 'village'));

  // Nor do connected apps (MCP): other families' events and talk aren't this family's to hand over.
  const mcp = (p: string) => servers.get('http://b.test')!(p, { headers: { Authorization: `Bearer ${KEY}`, 'X-Kinwall-Source': 'mcp' } });
  assert.ok(!((await (await mcp(`/api/events?from=${week.from}&to=${week.to}`)).json()) as any[]).some((e) => e.id === theirs.id));
  assert.equal((await mcp(`/api/events/${theirs.id}`)).status, 404);
  assert.equal((await mcp(`/api/events/${theirs.id}/village`)).status, 403);

  // A repeating event: one row, expanded on their calendar too; answered one occurrence at a time.
  const meeting = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Scouts meeting', start: '2027-01-05T00:30:00.000Z', end: '2027-01-05T01:30:00.000Z', allDay: false, rrule: 'FREQ=WEEKLY;COUNT=3', memberIds: [] })).body;
  assert.equal((await a.send('PUT', `/api/events/${meeting.id}/village`, { groupId: scouts.id })).status, 200);
  const meetings = await eventually(async () => { const m = (await events(b)).filter((e) => e.title === 'Scouts meeting'); return m.length === 3 && m; }, 'b sees every meeting');
  assert.deepEqual(meetings.map((e) => e.start), ['2027-01-05T00:30:00.000Z', '2027-01-12T00:30:00.000Z', '2027-01-19T00:30:00.000Z']);
  assert.equal((await b.send('PUT', `/api/events/${meetings[1].id}/village/rsvp`, { answer: 'no', occurrence: meetings[1].start })).status, 200);
  const second = await eventually(async () => { const v = (await a.send('GET', `/api/events/${meeting.id}/village?occurrence=${encodeURIComponent(meetings[1].start)}`)).body; return v.rsvps.length === 1 && v; }, 'a sees the answer for that week');
  assert.deepEqual(second.rsvps.map((r: any) => [r.family.name, r.answer]), [['The Neighbors', 'no']]);
  assert.equal((await a.send('GET', `/api/events/${meeting.id}/village?occurrence=${encodeURIComponent(meetings[0].start)}`)).body.rsvps.length, 0, 'other weeks unanswered');

  // Calling off one meeting marks just that one, on every calendar, until it's brought back.
  const third = encodeURIComponent(meetings[2].start);
  assert.equal((await b.send('PUT', `/api/events/${meetings[2].id}/village/cancelled`, { occurrence: meetings[2].start, cancelled: true })).status, 400, 'only the family that shared it');
  const called = await a.send('PUT', `/api/events/${meeting.id}/village/cancelled`, { occurrence: meetings[2].start, cancelled: true });
  assert.equal(called.body.cancelled, true);
  const marked = (f: typeof a) => events(f).then((all) => all.filter((e) => e.title === 'Scouts meeting').map((e) => !!e.cancelled));
  assert.deepEqual(await marked(a), [false, false, true]);
  await eventually(async () => JSON.stringify(await marked(b)) === '[false,false,true]', 'b sees it called off');
  assert.equal((await b.send('GET', `/api/events/${meetings[2].id}/village?occurrence=${third}`)).body.cancelled, true);
  assert.match((await b.send('GET', '/api/notifications')).body[0].title, /^🚫 Lake Family called off “Scouts meeting” on /);
  await a.send('PUT', `/api/events/${meeting.id}/village/cancelled`, { occurrence: meetings[2].start, cancelled: false });
  await eventually(async () => JSON.stringify(await marked(b)) === '[false,false,false]', 'b sees it back on');

  // Leaving takes the group's calendar away; the hub hears it.
  assert.equal((await b.send('DELETE', `/api/village/groups/${bGroup.id}`)).status, 200);
  assert.ok(!(await events(b)).some((e) => e.title === 'Winter campout'));
  await eventually(async () => (await a.send('GET', '/api/village')).body.groups[0].families.length === 1, 'a sees them leave');
});

test('village: tokens open the inbox only; unknown and revoked tokens are refused; removing and blocking end a link on both sides', async () => {
  const a = await family('http://d.test', 'Lake Family');
  const b = await family('http://e.test', 'The Neighbors');
  const inbox = (token: string) => servers.get('http://d.test')!('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'link.removed' }) });
  assert.equal((await a.send('POST', '/api/village/inbox', { type: 'link.removed' })).status, 401, 'an admin key is not a village token');
  assert.equal((await inbox('kwv_' + '0'.repeat(64))).status, 401, 'unknown token');
  assert.equal((await a.send('POST', '/api/village/redeem', { code: 'AAAAA-BBBBB-CCCCC-DDDDD', url: 'http://e.test', name: 'X', replyCode: 'x' })).status, 403, 'no such code');

  const invite = (await a.send('POST', '/api/village/invites')).body.invite;
  await b.send('POST', '/api/village/join', { invite });
  const link = (await a.send('GET', '/api/village')).body.links[0];
  // Their token is kept encrypted, and opens nothing until our parent confirms.
  const stored = (await b.env.DB.prepare('SELECT id, their_token FROM village_links').first<{ id: string; their_token: string }>())!;
  assert.ok(!stored.their_token.includes('kwv_'), 'stored encrypted');
  const bToken = await decrypt(b.env, stored.their_token, `village:${stored.id}`);
  assert.equal((await servers.get('http://d.test')!('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${bToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'group.removed', groupId: crypto.randomUUID() }) })).status, 403, 'not active yet');
  await a.send('POST', `/api/village/links/${link.id}/accept`);
  // A village token is good for the inbox and nothing else in the family.
  tokensSent.push(bToken);
  for (const tok of tokensSent.filter((t) => t.startsWith('kwv_'))) {
    for (const p of ['/api/members', '/api/village', '/api/events?from=2027-01-01&to=2027-01-02']) {
      assert.equal((await servers.get('http://d.test')!(p, { headers: { Authorization: `Bearer ${tok}` } })).status, 401, p);
      assert.equal((await servers.get('http://e.test')!(p, { headers: { Authorization: `Bearer ${tok}` } })).status, 401, p);
    }
  }

  // Removing tells the other side, which removes it too, and revokes both tokens.
  assert.equal((await a.send('DELETE', `/api/village/links/${link.id}`)).status, 200);
  await eventually(async () => (await b.send('GET', '/api/village')).body.links.length === 0, 'gone on both sides');
  for (const tok of tokensSent.filter((t) => t.startsWith('kwv_'))) assert.equal((await inbox(tok)).status, 401, 'revoked');

  // Blocked while waiting for our confirm: their token is revoked, and a new invite from us is refused.
  const again = (await a.send('POST', '/api/village/invites')).body.invite;
  await b.send('POST', '/api/village/join', { invite: again });
  const asking = (await a.send('GET', '/api/village')).body.links[0];
  assert.equal((await a.send('POST', `/api/village/links/${asking.id}/block`)).status, 200);
  assert.equal((await a.send('GET', '/api/village')).body.links[0].status, 'blocked');
  const waiting = (await b.send('GET', '/api/village')).body.links[0];
  assert.equal(waiting.status, 'waiting', 'we hold no token for them before confirming, so they just never hear back');
  assert.equal((await b.send('DELETE', `/api/village/links/${waiting.id}`)).status, 200);
  const third = (await a.send('POST', '/api/village/invites')).body.invite;
  assert.equal((await b.send('POST', '/api/village/join', { invite: third })).status, 502);
});

test('village: a shared series repeats in the sharing family\'s time zone, across a daylight saving change the other family has on another date', async () => {
  // New York moves its clocks on March 14, 2027; Paris on March 28. A weekly 5 PM in New York is
  // 22:00 UTC before the 14th and 21:00 UTC after, wherever it's read.
  const a = await family('http://ny.test', 'Lake Family');
  const b = await family('http://paris.test', 'Grandma & Grandpa');
  await a.send('PATCH', '/api/settings', { timezone: 'America/New_York' });
  await b.send('PATCH', '/api/settings', { timezone: 'Europe/Paris' });
  await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite });
  const link = (await a.send('GET', '/api/village')).body.links[0];
  await a.send('POST', `/api/village/links/${link.id}/accept`);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Sunday dinner', color: '#E8A33D', emoji: '🍝' })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${link.id}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');

  const dinner = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Sunday dinner', start: '2027-03-07T22:00:00.000Z', end: '2027-03-08T00:00:00.000Z', allDay: false, rrule: 'FREQ=WEEKLY;COUNT=4', memberIds: [] })).body;
  assert.equal((await a.send('PUT', `/api/events/${dinner.id}/village`, { groupId: group.id })).status, 200);
  const starts = async (f: typeof a) => (await f.send('GET', '/api/events?from=2027-03-01&to=2027-04-05')).body.filter((e: any) => e.title === 'Sunday dinner').map((e: any) => e.start);
  const expected = ['2027-03-07T22:00:00.000Z', '2027-03-14T21:00:00.000Z', '2027-03-21T21:00:00.000Z', '2027-03-28T21:00:00.000Z'];
  assert.deepEqual(await starts(a), expected);
  await eventually(async () => (await starts(b)).length === 4, 'b sees the series');
  assert.deepEqual(await starts(b), expected, 'expanded in New York time, not Paris');

  // So answers and called-off dates line up, even in the weeks the two clocks disagree.
  const theirs = (await b.send('GET', '/api/events?from=2027-03-14&to=2027-03-15')).body.find((e: any) => e.title === 'Sunday dinner');
  await b.send('PUT', `/api/events/${theirs.id}/village/rsvp`, { answer: 'yes', occurrence: theirs.start });
  await eventually(async () => (await a.send('GET', `/api/events/${dinner.id}/village?occurrence=${encodeURIComponent(expected[1])}`)).body.rsvps.length === 1, 'a sees the answer for March 14');
  await a.send('PUT', `/api/events/${dinner.id}/village/cancelled`, { occurrence: expected[2], cancelled: true });
  await eventually(async () => (await b.send('GET', '/api/events?from=2027-03-01&to=2027-04-05')).body.some((e: any) => e.cancelled && e.start === expected[2]), 'b sees March 21 called off');
});

// ---- shared trips (village-trips.ts) ----

type Fam = Awaited<ReturnType<typeof family>>;
/** b joins a's invite and a's parent confirms: each side's link id. */
async function linkUp(a: Fam, b: Fam): Promise<{ onA: string; onB: string }> {
  const joined = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const onA = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin).id;
  assert.equal((await a.send('POST', `/api/village/links/${onA}/accept`)).status, 200);
  return { onA, onB: joined.body.id };
}
async function tripsOn(f: Fam) {
  const features = (await f.send('GET', '/api/settings')).body.features;
  await f.send('PATCH', '/api/settings', { features: { ...features, trips: true } });
}
/** A trip with a stop, a dated plan entry, a chosen stay and a flight, as the sharing family plans it. */
async function lakeTrip(f: Fam) {
  let t = (await f.send('POST', '/api/trips', { title: 'Lake week', emoji: '🛶', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17', location: 'Lake George' })).body;
  t = (await f.send('POST', `/api/trips/${t.id}/stops`, { label: 'Cabin', town: 'Bolton Landing', arriveDate: '2027-07-10', leaveDate: '2027-07-17', revision: t.revision })).body;
  t = (await f.send('POST', `/api/trips/${t.id}/items`, { kind: 'activity', title: 'Boat tour', date: '2027-07-12', time: '10:00', tz: 'America/New_York', place: 'Steel Pier', revision: t.revision })).body;
  t = (await f.send('POST', `/api/trips/${t.id}/stay-groups`, { label: 'Where we sleep', checkIn: '2027-07-10', checkOut: '2027-07-17', revision: t.revision })).body;
  const group = t.stayGroups[0].id;
  t = (await f.send('POST', `/api/trips/${t.id}/stays`, { groupId: group, name: 'Pine Cabin', town: 'Bolton Landing', revision: t.revision })).body;
  t = (await f.send('POST', `/api/trips/${t.id}/stay-groups/${group}/choose`, { optionId: t.stayGroups[0].options[0].id, revision: t.revision })).body;
  t = (await f.send('POST', `/api/trips/${t.id}/legs`, { mode: 'flight', from: 'BOS', to: 'ALB', departDate: '2027-07-10', departTime: '08:00', departTz: 'America/New_York', carrier: 'Cape Air', number: '123', revision: t.revision })).body;
  return t;
}
const tripsOf = async (f: Fam, key = KEY, headers?: Record<string, string>) => {
  const res = await (servers.get(f.origin)!)('/api/trips', { headers: { Authorization: `Bearer ${key}`, ...headers } });
  return (await res.json()) as any[];
};
const tripOf = async (f: Fam, title: string) => { const s = (await tripsOf(f)).find((t) => t.title === title); return s && (await f.send('GET', `/api/trips/${s.id}`)).body; };

test('village trips: a family shares a trip with a group another family made; everyone adds to the day plan, answers and talks it over', async () => {
  const a = await family('http://ta.test', 'Lake Family'); // makes the group: the hub
  const b = await family('http://tb.test', 'Grandma & Grandpa'); // shares the trip
  const c = await family('http://tc.test', 'The Cousins');
  for (const f of [a, b, c]) await tripsOn(f);
  const ab = await linkUp(a, b), ac = await linkUp(a, c);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Family', color: '#336699', emoji: '🏡' })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ac.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1 && (await c.send('GET', '/api/village')).body.groups.length === 1, 'both in the group');

  const t = await lakeTrip(b);
  assert.equal(t.village, null, 'nothing is shared until a parent shares it');
  const wall = (await b.send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' })).body.key;
  assert.equal((await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id }, wall)).status, 403, "a wall can't share a trip");
  const shared = await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id });
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  assert.deepEqual([shared.body.village.group.id, shared.body.village.stays, shared.body.village.legs], [group.id, false, false], 'both switches start off');

  // c is invited first: only the name, dates and place, and who invited it, until a parent accepts.
  const inv = await eventually(async () => (await c.send('GET', '/api/village/trip-invites')).body[0], 'c is invited');
  assert.deepEqual([inv.by.name, inv.via?.name, inv.trip], ['Grandma & Grandpa', 'Lake Family', { title: 'Lake week', startDate: '2027-07-10', endDate: '2027-07-17', dateNote: null, location: 'Lake George' }]);
  assert.equal(await tripOf(c, 'Lake week'), undefined, 'not in Trips before accepting');
  assert.match((await c.send('GET', '/api/notifications')).body.map((n: any) => n.title).join('\n'), /Grandma & Grandpa invited you to “Lake week” in Family, passed on by Lake Family/);
  await eventually(async () => (await a.send('GET', '/api/village/trip-invites')).body.length === 1, 'a is invited');
  await acceptInvites(a, c);
  // c sees it in Trips, shared by b and passed on by a, with only the parts that are sent.
  const onC = await eventually(async () => { const x = await tripOf(c, 'Lake week'); return x?.stops?.length && x.items.length ? x : undefined; }, 'c sees the trip');
  assert.deepEqual([onC.village.by.name, onC.village.via?.name], ['Grandma & Grandpa', 'Lake Family']);
  assert.deepEqual([onC.emoji, onC.status, onC.startDate, onC.endDate, onC.location], ['🛶', 'planning', '2027-07-10', '2027-07-17', 'Lake George']);
  assert.deepEqual(onC.stops.map((s: any) => [s.label, s.town]), [['Cabin', 'Bolton Landing']]);
  assert.equal(onC.stayGroups.length + onC.legs.length, 0, "where they stay and their travel stay theirs until they switch them on");
  assert.deepEqual(onC.items.map((i: any) => [i.title, i.date, i.time, i.place, i.addedBy?.name]), [['Boat tour', '2027-07-12', '10:00', 'Steel Pier', 'Grandma & Grandpa']]);

  // They can't change the trip itself.
  assert.equal((await c.send('PATCH', `/api/trips/${onC.id}`, { title: 'Mine now', revision: onC.revision })).status, 403);
  assert.equal((await c.send('PATCH', `/api/trips/${onC.id}/stops/${onC.stops[0].id}`, { label: 'X', revision: onC.revision })).status, 403);
  assert.equal((await c.send('PATCH', `/api/trips/${onC.id}/items/${onC.items[0].id}`, { title: 'X', revision: onC.revision })).status, 403);
  assert.equal((await c.send('DELETE', `/api/trips/${onC.id}/items/${onC.items[0].id}?revision=${onC.revision}`)).status, 403);

  // c adds to the day plan: b's trip and a's copy get it, marked as c's.
  const added = await c.send('POST', `/api/trips/${onC.id}/items`, { kind: 'activity', title: 'Picnic at the beach', date: '2027-07-13', time: '12:00', tz: 'America/New_York', place: 'Million Dollar Beach', revision: onC.revision });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const onB = await eventually(async () => { const x = (await b.send('GET', `/api/trips/${t.id}`)).body; return x.items.length === 2 && x; }, 'b gets the picnic');
  const picnic = onB.items.find((i: any) => i.title === 'Picnic at the beach');
  assert.deepEqual([picnic.addedBy.name, picnic.addedBy.mine, picnic.date, picnic.time], ['The Cousins', false, '2027-07-13', '12:00']);
  await eventually(async () => (await tripOf(a, 'Lake week'))?.items.length === 2, 'a gets it too');
  // b's own entry, and the picnic as c sees it: c's own.
  const cNow = (await c.send('GET', `/api/trips/${onC.id}`)).body;
  assert.deepEqual(cNow.items.map((i: any) => [i.title, i.addedBy?.mine]).sort(), [['Boat tour', false], ['Picnic at the beach', true]]);
  // b can't edit c's entry, but can take it off its own trip.
  assert.equal((await b.send('PATCH', `/api/trips/${t.id}/items/${picnic.id}`, { title: 'X', revision: onB.revision })).status, 403);
  // c edits its own: everyone sees it.
  const mine = cNow.items.find((i: any) => i.addedBy?.mine);
  assert.equal((await c.send('PATCH', `/api/trips/${onC.id}/items/${mine.id}`, { time: '12:30', revision: cNow.revision })).status, 200);
  await eventually(async () => (await b.send('GET', `/api/trips/${t.id}`)).body.items.some((i: any) => i.time === '12:30'), 'b sees the new time');

  // Answers and comments: one per family for the whole trip.
  assert.equal((await c.send('PUT', `/api/trips/${onC.id}/village/rsvp`, { answer: 'yes' })).status, 200);
  assert.equal((await c.send('POST', `/api/trips/${onC.id}/village/comments`, { body: 'We will bring the kayak' })).status, 201);
  // Accepting answered Going for both.
  const talk = await eventually(async () => { const v = (await b.send('GET', `/api/trips/${t.id}/village`)).body; return v.comments.length === 1 && v.rsvps.length === 2 && v; }, 'b hears c');
  assert.deepEqual(talk.rsvps.map((r: any) => [r.family.name, r.answer]).sort(), [['Lake Family', 'yes'], ['The Cousins', 'yes']]);
  assert.equal(talk.comments[0].body, 'We will bring the kayak');
  assert.deepEqual(talk.families.map((f: any) => [f.family.name, f.state]).sort(), [['Lake Family', 'accepted'], ['The Cousins', 'accepted']]);
  assert.equal((await c.send('GET', `/api/trips/${onC.id}/village`, undefined, (await c.send('POST', '/api/keys', { name: 'Wall', scope: 'display' })).body.key)).status, 403, 'walls never see answers or comments');

  // Switches: where they stay, then travel; off again takes back what was sent.
  let v = await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id, stays: true, legs: true });
  assert.equal(v.status, 200);
  const both = await eventually(async () => { const x = await tripOf(c, 'Lake week'); return x.stayGroups.length === 1 && x.legs.length === 1 && x; }, 'c sees the stay and the flight');
  assert.deepEqual([both.stayGroups[0].options[0].name, both.stayGroups[0].options[0].town, both.stayGroups[0].checkIn, both.stayGroups[0].checkOut], ['Pine Cabin', 'Bolton Landing', '2027-07-10', '2027-07-17']);
  assert.deepEqual([both.legs[0].mode, both.legs[0].from, both.legs[0].to, both.legs[0].departTime, both.legs[0].carrier, both.legs[0].number], ['flight', 'BOS', 'ALB', '08:00', 'Cape Air', '123']);
  v = await b.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id, stays: false, legs: false });
  await eventually(async () => { const x = await tripOf(c, 'Lake week'); return x.stayGroups.length === 0 && x.legs.length === 0; }, 'turned off: gone from c');

  // b changes the trip: c sees it. b takes c's entry off its trip: gone everywhere.
  const bt = (await b.send('GET', `/api/trips/${t.id}`)).body;
  await b.send('PATCH', `/api/trips/${t.id}`, { title: 'Lake week at the cabin', revision: bt.revision });
  await eventually(() => tripOf(c, 'Lake week at the cabin'), 'c sees the new name');
  const bt2 = (await b.send('GET', `/api/trips/${t.id}`)).body;
  assert.equal((await b.send('DELETE', `/api/trips/${t.id}/items/${bt2.items.find((i: any) => !i.addedBy?.mine).id}?revision=${bt2.revision}`)).status, 200);
  await eventually(async () => (await tripOf(c, 'Lake week at the cabin')).items.length === 1, 'the picnic is gone from c');

  // Connected apps never read other families' trips, nor their entries on ours.
  const mcp = { 'X-Kinwall-Source': 'mcp' };
  assert.ok(!(await tripsOf(c, KEY, mcp)).some((x) => x.title.startsWith('Lake week')), "c's assistant doesn't see b's trip");
  await c.send('POST', `/api/trips/${onC.id}/items`, { kind: 'activity', title: 'Fishing', date: '2027-07-14', revision: (await c.send('GET', `/api/trips/${onC.id}`)).body.revision });
  await eventually(async () => (await b.send('GET', `/api/trips/${t.id}`)).body.items.some((i: any) => i.title === 'Fishing'), 'b gets fishing');
  const viaApp = await (servers.get(b.origin)!)(`/api/trips/${t.id}`, { headers: { Authorization: `Bearer ${KEY}`, ...mcp } });
  assert.ok(!JSON.stringify(await viaApp.json()).includes('Fishing'), "b's assistant doesn't see c's entry");
  assert.equal((await (servers.get(b.origin)!)(`/api/trips/${t.id}/village`, { headers: { Authorization: `Bearer ${KEY}`, ...mcp } })).status, 403);
  const bNow = (await b.send('GET', `/api/trips/${t.id}`)).body;
  const fishing = bNow.items.find((i: any) => i.title === 'Fishing');
  assert.equal((await (servers.get(b.origin)!)(`/api/trips/${t.id}/items/${fishing.id}?revision=${bNow.revision}`, { method: 'DELETE', headers: { Authorization: `Bearer ${KEY}`, ...mcp } })).status, 403, "b's assistant can't take c's entry off");
  // Wrapped and backups count and keep only the family's own trips.
  const exported = JSON.stringify((await c.send('GET', '/api/export')).body);
  assert.ok(!exported.includes('Boat tour') && !exported.includes('Lake week'), 'a backup holds only our own trips');

  // c adds its own flight: private, never sent.
  const cc = (await c.send('GET', `/api/trips/${onC.id}`)).body;
  assert.equal((await c.send('POST', `/api/trips/${onC.id}/legs`, { mode: 'drive', from: 'Albany', to: 'Bolton', revision: cc.revision })).status, 201);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await b.send('GET', `/api/trips/${t.id}`)).body.legs.length, 1, "c's travel stays c's");
  // c's backup keeps what c added to the copy, and nothing b shared; restoring it brings those back.
  const backup = (await c.send('GET', '/api/export')).body;
  const inBackup = JSON.stringify(backup);
  for (const theirs of ['Lake week', 'Boat tour', 'Bolton Landing', 'Pine Cabin', 'Cape Air']) assert.ok(!inBackup.includes(theirs), `${theirs} stays out of c's backup`);
  const copy = backup.trips.find((x: any) => x.id === onC.id);
  assert.deepEqual([copy?.legs.map((l: any) => l.from), copy?.items.map((i: any) => i.title), copy?.stops.length, copy?.stayGroups.length], [['Albany'], ['Fishing'], 0, 0]);
  const d = await family('http://td.test', 'Lake Family');
  assert.equal((await d.send('POST', '/api/import', backup)).status, 200);
  const restored = (await d.send('GET', `/api/trips/${onC.id}`)).body;
  assert.deepEqual([restored.legs.map((l: any) => l.from), restored.items.map((i: any) => i.title)], [['Albany'], ['Fishing']], 'restored with its own parts');

  // b stops sharing: a's copy goes; c keeps its own flight and entries as a trip of its own.
  assert.equal((await b.send('DELETE', `/api/trips/${t.id}/village`)).status, 200);
  await eventually(async () => !(await tripsOf(a)).some((x) => x.title.startsWith('Lake week')), "gone from a, which added nothing");
  const kept = await eventually(async () => { const x = (await c.send('GET', `/api/trips/${onC.id}`)).body; return x && !x.village && x; }, 'c keeps its own copy');
  assert.deepEqual([kept.stops.length, kept.legs.map((l: any) => l.from), kept.items.map((i: any) => i.title)], [0, ['Albany'], ['Fishing']], "only c's own parts stay");
  assert.ok(!(await b.send('GET', `/api/trips/${t.id}`)).body.items.some((i: any) => i.title === 'Fishing'), "c's entries leave b's trip");
});

test('village: turning it on still requires a parent and never creates a link', async () => {
  const f = await family('http://receiving.test', 'Alex & Sam');
  const features = (await f.send('GET', '/api/settings')).body.features;
  await f.send('PATCH', '/api/settings', { features: { ...features, village: false } });
  const wall = (await f.send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' })).body.key;
  assert.ok(wall);
  assert.equal((await f.send('GET', '/api/village')).status, 404);
  assert.equal((await f.send('PATCH', '/api/settings', { features }, wall)).status, 403);
  assert.equal((await f.send('GET', '/api/settings')).body.features.village, false);
  assert.equal((await f.send('PATCH', '/api/settings', { features })).status, 200);
  assert.deepEqual((await f.send('GET', '/api/village')).body.links, []);
  assert.equal((await f.send('GET', '/api/village', undefined, wall)).status, 403);
});
