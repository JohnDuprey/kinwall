// What one family can never do to another in the village. A family here is a real Kinwall family whose
// stored village tokens we decrypt, so it can send any message a changed server could.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptInvites } from './village-accept.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { decrypt } from '../src/crypto.ts';
import { groupIdFor, parseInvite } from '../src/village.ts';
import { loadSchoolDays } from '../src/school-days.ts';
import { copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const KEY = 'fc_test_admin_key';
const servers = new Map<string, (path: string, init: RequestInit) => Promise<Response>>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const server = servers.get(url.origin);
  return server ? server(url.pathname + url.search, init ?? {}) : realFetch(input, init);
}) as typeof fetch;

type Fam = Awaited<ReturnType<typeof family>>;
async function family(origin: string, name: string, extra: Partial<Env> = {}) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1', ...extra };
  const app = createApp();
  servers.set(origin, async (p, init) => app.request(p, init, env));
  const send = async (method: string, p: string, body?: unknown, key = KEY, headers: Record<string, string> = {}) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: name, features: { ...features, village: true } });
  await send('PUT', '/api/village/name', { name }); // the name other families see, confirmed
  await send('POST', '/api/members', { name: 'Sam', color: '#336699', grownUp: true });
  const cal = (await send('POST', '/api/calendars', { kind: 'local', name: 'Family' })).body;
  return { env, db, send, cal, origin, name };
}

async function eventually<T>(check: () => Promise<T | undefined | false>, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`never happened: ${what}`);
}
/** A family accepts the trip invitation on its way to it (village-trips.ts). */
const acceptWhenInvited = async (f: any) => { await eventually(async () => (await f.send('GET', '/api/village/trip-invites')).body.length > 0, 'invited'); await acceptInvites(f); };
const settle = () => new Promise((r) => setTimeout(r, 200)); // background delivery that should NOT happen

/** b joins a's invite and a's parent confirms. Returns each side's link id. */
async function link(a: Fam, b: Fam): Promise<{ onA: string; onB: string }> {
  const joined = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const onA = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin).id;
  assert.equal((await a.send('POST', `/api/village/links/${onA}/accept`)).status, 200);
  return { onA, onB: joined.body.id };
}

/** The village token `from` holds for `to`, as a changed server would use it. */
async function tokenOf(from: Fam, to: Fam): Promise<string> {
  const row = (await from.env.DB.prepare('SELECT id, their_token FROM village_links WHERE url = ?').bind(to.origin).first<{ id: string; their_token: string }>())!;
  return decrypt(from.env, row.their_token, `village:${row.id}`);
}
/** Posts to `to`'s inbox with a village token, as a modified server could. `as`: the family whose key
 * signs it (village.ts signMessage), as that family's own server would. */
const inbox = async (to: Fam, token: string, body: unknown, as?: Fam) => (await servers.get(to.origin)!('/api/village/inbox', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(as ? await signAs(as, body as Record<string, unknown>) : body) })).status;
const signAs = async (f: Fam, msg: Record<string, unknown>) => {
  const v = (await import('../src/village.ts')) as { signMessage?: (env: Env, m: Record<string, unknown>) => Promise<Record<string, unknown>> };
  return v.signMessage ? v.signMessage(f.env, msg) : msg;
};
const fam = (f: Fam) => ({ url: f.origin, name: f.name });
const range = { from: '2027-01-01', to: '2027-01-31' };
const events = async (f: Fam, key = KEY) => (await f.send('GET', `/api/events?from=${range.from}&to=${range.to}`, undefined, key)).body as any[];
/** A group id `hub` may name (village.ts groupIdFor), with the nonce that proves it. */
const groupOf = async (hub: Fam) => { const nonce = crypto.randomUUID(); return { id: await groupIdFor(hub.origin, nonce), nonce }; };
const newEvent = (title: string) => ({ id: crypto.randomUUID(), title, start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false, location: null });

test('a linked family can\'t claim another group\'s id on a member first', async () => {
  const a = await family('http://hub1.test', 'Lake Family');
  const b = await family('http://home1.test', 'Grandma & Grandpa');
  const m = await family('http://others1.test', 'The Others');
  const ab = await link(a, b);
  const am = await link(a, m);
  await link(b, m);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: '🏡' })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${am.onA}`); // m learns the group's id
  await eventually(async () => (await m.send('GET', '/api/village')).body.groups.length === 1, 'm in the group');

  // Before a adds b, m tells b it's the group's hub, with or without a nonce of its own.
  const claim = (nonce?: string) => inbox(b, mTok, { type: 'group', group: { id: group.id, nonce, name: 'Cousins', color: '#336699', emoji: '🏡', families: [fam(a), fam(b)] } });
  const mTok = await tokenOf(m, b);
  assert.equal(await claim(), 403, 'refused');
  assert.equal(await claim(crypto.randomUUID()), 403, 'refused');
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  const party = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Block party', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false })).body;
  await a.send('PUT', `/api/events/${party.id}/village`, { groupId: group.id });
  await settle();
  assert.ok((await events(b)).some((e) => e.title === 'Block party'), "the real hub's events reach b");
});

test("a group's hub can't answer or comment as the receiving family, or delete its comments", async () => {
  const b = await family('http://home2.test', 'Grandma & Grandpa');
  const m = await family('http://others2.test', 'The Others');
  await link(b, m);
  const tok = await tokenOf(m, b);
  const { id: groupId, nonce } = await groupOf(m);
  const ev = newEvent('Pick up Maya');
  await inbox(b, tok, { type: 'group', group: { id: groupId, nonce, name: 'News', color: '#ff0000', emoji: null, families: [fam(m), fam(b)] } });
  await inbox(b, tok, { type: 'event', groupId, family: fam(m), updatedAt: new Date().toISOString(), event: ev }, m);
  const theirs = await eventually(async () => (await events(b)).find((e) => e.title === 'Pick up Maya'), 'b has it');
  await b.send('PUT', `/api/events/${theirs.id}/village/rsvp`, { answer: 'yes' });
  const real = (await b.send('POST', `/api/events/${theirs.id}/village/comments`, { body: 'We will be there' })).body.comments[0];

  await inbox(b, tok, { type: 'rsvp', groupId, eventId: ev.id, family: fam(b), answer: 'no', updatedAt: '2099-01-01T00:00:00.000Z' }, m);
  await inbox(b, tok, { type: 'comment', groupId, eventId: ev.id, family: fam(b), comment: { id: crypto.randomUUID(), author: 'Grandma', body: 'We will not come', createdAt: new Date().toISOString() } }, m);
  await inbox(b, tok, { type: 'comment.removed', groupId, eventId: ev.id, family: fam(b), commentId: real.id }, m);
  assert.equal(await inbox(b, tok, { type: 'rsvp', groupId, eventId: ev.id, family: fam(m), answer: 'no', updatedAt: '2099-01-01T00:00:00.000Z' }, m), 400, 'a far-future time would win over every later answer');
  const v = (await b.send('GET', `/api/events/${theirs.id}/village`)).body;
  assert.deepEqual(v.rsvps.filter((r: any) => r.mine).map((r: any) => r.answer), ['yes'], 'our own answer stays ours');
  assert.deepEqual(v.comments.filter((c: any) => c.mine).map((c: any) => c.body), ['We will be there'], 'only our own comments are ours, and they stay');
});

test('a group hub can\'t pass off its own event as another family\'s', async () => {
  const a = await family('http://innocent3.test', 'Lake Family'); // never linked with m
  const b = await family('http://home3.test', 'Grandma & Grandpa');
  const m = await family('http://others3.test', 'The Others');
  await link(b, m);
  const tok = await tokenOf(m, b);
  const { id: groupId, nonce } = await groupOf(m);
  await inbox(b, tok, { type: 'group', group: { id: groupId, nonce, name: 'Lake Family news', color: '#ff0000', emoji: '🏡', families: [fam(a), fam(b), fam(m)] } });
  const forged = { type: 'event', groupId, family: fam(a), updatedAt: new Date().toISOString(), event: newEvent('Pick up Maya early - new address') };
  // Each family signs what it says, and b checks it against that family's own key, from its own server.
  assert.equal(await inbox(b, tok, forged), 403, 'unsigned');
  assert.equal(await inbox(b, tok, forged, m), 403, "signed by the hub, not by the family it names");
  assert.equal(await inbox(b, tok, { type: 'event', groupId, family: { url: 'http://nobody3.test', name: 'Nobody' }, updatedAt: new Date().toISOString(), event: newEvent('Not in the group') }, m), 403, 'only for families the hub lists in the group');
  await settle();
  assert.ok(!(await events(b)).some((e) => e.title.startsWith('Pick up Maya') || e.title === 'Not in the group'), 'nothing made up on the calendar');
  // What the hub says for itself still arrives, shown as its own.
  assert.equal(await inbox(b, tok, { type: 'event', groupId, family: fam(m), updatedAt: new Date().toISOString(), event: newEvent('Others BBQ') }, m), 200);
  assert.ok((await events(b)).some((e) => e.title === 'Others BBQ'));
});

test('taking a family out of a group (or out of the village) takes its events and comments off everyone’s calendar', async () => {
  const a = await family('http://hub4.test', 'Lake Family');
  const b = await family('http://member4.test', 'Grandma & Grandpa');
  const m = await family('http://others4.test', 'The Others');
  const ab = await link(a, b);
  const am = await link(a, m);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await a.send('PUT', `/api/village/groups/${group.id}/families/${am.onA}`);
  await eventually(async () => (await m.send('GET', '/api/village')).body.groups.length === 1, 'm in the group');
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');
  const spam = (await m.send('POST', '/api/events', { calendarId: m.cal.id, title: 'Visit other.example', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false })).body;
  await m.send('PUT', `/api/events/${spam.id}/village`, { groupId: group.id });
  await eventually(async () => (await events(b)).some((e) => e.title === 'Visit other.example'), 'b sees it');
  // …and comments on another family's event.
  const party = (await b.send('POST', '/api/events', { calendarId: b.cal.id, title: 'Block party', start: '2027-01-16T15:00:00.000Z', end: '2027-01-16T16:00:00.000Z', allDay: false })).body;
  await b.send('PUT', `/api/events/${party.id}/village`, { groupId: group.id });
  const onM = await eventually(async () => (await events(m)).find((e) => e.title === 'Block party'), 'm sees the party');
  await m.send('POST', `/api/events/${onM.id}/village/comments`, { body: 'Free prizes at other.example' });
  await eventually(async () => (await b.send('GET', `/api/events/${party.id}/village`)).body.comments.length === 1, 'b sees the comment');

  await a.send('DELETE', `/api/village/groups/${group.id}/families/${am.onA}`);
  await a.send('DELETE', `/api/village/links/${am.onA}`);
  await settle();
  assert.ok(!(await events(a)).some((e) => e.title === 'Visit other.example'), 'gone from the hub');
  assert.ok(!(await events(b)).some((e) => e.title === 'Visit other.example'), 'gone from the other members');
  assert.equal((await b.send('GET', `/api/events/${party.id}/village`)).body.comments.length, 0, 'their comments go too');
});

test('a linked family can add this family to a limited number of groups', async () => {
  const b = await family('http://home5.test', 'Grandma & Grandpa');
  const m = await family('http://others5.test', 'The Others');
  await link(b, m);
  const tok = await tokenOf(m, b);
  for (let i = 0; i < 40; i++) await inbox(b, tok, { type: 'group', group: { ...(await groupOf(m)), name: `Spam ${i}`, color: '#ff0000', emoji: null, families: [] } });
  const groups = (await b.send('GET', '/api/village')).body.groups.length;
  assert.ok(groups <= 20, `${groups} groups from one family`);
});

test("a wall screen or kid's device can't rename or delete a shared event", async () => {
  const a = await family('http://hub6.test', 'Lake Family');
  const b = await family('http://member6.test', 'Grandma & Grandpa');
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');
  const party = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Block party', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false })).body;
  await a.send('PUT', `/api/events/${party.id}/village`, { groupId: group.id });
  await eventually(async () => (await events(b)).some((e) => e.title === 'Block party'), 'b sees it');
  const wall = (await a.send('POST', '/api/keys', { name: 'Kitchen wall', scope: 'display' })).body.key;
  assert.equal((await a.send('GET', '/api/village', undefined, wall)).status, 403, 'the village itself is parents-only');
  const renamed = await a.send('PATCH', `/api/events/${party.id}`, { title: 'Block party CANCELLED' }, wall);
  await settle();
  assert.ok(renamed.status === 403 || !(await events(b)).some((e) => e.title === 'Block party CANCELLED'), 'a wall screen changed what another family sees');
  assert.equal((await a.send('DELETE', `/api/events/${party.id}`, undefined, wall)).status, 403, 'nor delete it');
  assert.ok((await events(b)).some((e) => e.title === 'Block party'), 'still on their calendar');
  assert.equal((await a.send('PATCH', `/api/events/${party.id}`, { title: 'Block party, bring chairs' })).status, 200, "a parent's device still can");
});

async function sharedWithComment(n: number) {
  const a = await family(`http://hub7${n}.test`, 'Lake Family');
  const b = await family(`http://member7${n}.test`, 'Grandma & Grandpa');
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');
  const tomorrow = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const dinner = (await b.send('POST', '/api/events', { calendarId: b.cal.id, title: 'Grandma private dinner', start: `${tomorrow}T17:00:00.000Z`, end: `${tomorrow}T18:00:00.000Z`, allDay: false })).body;
  await b.send('PUT', `/api/events/${dinner.id}/village`, { groupId: group.id });
  const mine = await eventually(async () => (await a.send('GET', `/api/events?from=${tomorrow}&to=${tomorrow}T23:59:59Z`)).body.find((e: any) => e.title === 'Grandma private dinner'), 'a sees it');
  await b.send('POST', `/api/events/${dinner.id}/village/comments`, { body: 'Secret gate code 4321' });
  await eventually(async () => (await a.send('GET', `/api/events/${mine.id}/village`)).body.comments.length === 1, 'a sees the comment');

  return a;
}
const asApp = { 'X-Kinwall-Source': 'mcp' };

test('connected apps (MCP) get no other family’s comments through notifications', async () => {
  const a = await sharedWithComment(1);
  const notes = JSON.stringify((await a.send('GET', '/api/notifications', undefined, KEY, asApp)).body);
  assert.ok(!notes.includes('Secret gate code') && !notes.includes('Grandma private dinner'), 'notifications hand other families’ words to a connected app');
});

test('connected apps (MCP) get no other family’s events through the board', async () => {
  const a = await sharedWithComment(2);
  const board = JSON.stringify((await a.send('GET', '/api/board', undefined, KEY, asApp)).body);
  assert.ok(!board.includes('Grandma private dinner'), 'the board hands other families’ events to a connected app');
  const t = new Date(Date.now() + 86400_000);
  const weekStart = new Date(t.getTime() - t.getUTCDay() * 86400_000).toISOString().slice(0, 10); // weeks start on Sunday
  const plan = await a.send('GET', `/api/weekly-plan?weekStart=${weekStart}`, undefined, KEY, asApp);
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.ok(!JSON.stringify(plan.body).includes('Grandma private dinner'), 'the weekly plan hands other families’ events to a connected app');
  assert.ok(JSON.stringify((await a.send('GET', `/api/weekly-plan?weekStart=${weekStart}`)).body).includes('Grandma private dinner'), "a parent's own device still sees it");
});

test('MCP list_notifications works with village notifications in the bell', async () => {
  const a = await family('http://hub8.test', 'Lake Family');
  const b = await family('http://member8.test', 'Grandma & Grandpa');
  await link(a, b); // "… want to join your village" on a
  const res = await servers.get(a.origin)!('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_notifications', arguments: {} } }) });
  const text = await res.text();
  assert.ok(!text.includes('"isError":true'), text.slice(0, 300));
});

test("joining reads only a small answer from another server", async () => {
  const a = await family('http://joiner9.test', 'Lake Family');
  let pulled = 0;
  servers.set('http://huge9.test', async () => new Response(new ReadableStream({
    pull(ctl) { if (pulled >= 8 << 20) return ctl.close(); pulled += 64 << 10; ctl.enqueue(new Uint8Array(64 << 10).fill(32)); }, // 64 KB at a time
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await a.send('POST', '/api/village/join', { invite: 'http://huge9.test/#/village?code=AAAAA-BBBBB-CCCCC-DDDDD' });
  assert.ok(pulled <= 256 << 10, `read ${pulled >> 10} KB of the answer`); // a chunk or two past the cap, not all 8 MB
});

test('the limit on invite codes counts per address, so one never uses it up for another', async () => {
  let ip = '';
  const a = await family('http://hub10.test', 'Lake Family', { CLIENT_IP: () => ip } as Partial<Env>);
  for (let i = 0; i < 100; i++) {
    ip = `203.0.113.${Math.floor(i / 10)}`;
    await a.send('POST', '/api/village/redeem', { code: 'AAAAA-BBBBB-CCCCC-DDDDD', url: 'http://x.test', name: 'X', replyCode: 'AAAAA-BBBBB-CCCCC-DDDDD' });
  }
  ip = '198.51.100.7';
  const code = parseInvite((await a.send('POST', '/api/village/invites')).body.invite)!.code;
  const res = await a.send('POST', '/api/village/redeem', { code, url: 'http://honest10.test', name: 'Grandma', replyCode: 'AAAAA-BBBBB-CCCCC-DDDDD' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

test("a family's address is kept as an origin, so one server is linked once", async () => {
  const a = await family('http://hub11.test', 'Lake Family');
  const code = parseInvite((await a.send('POST', '/api/village/invites')).body.invite)!.code;
  const res = await a.send('POST', '/api/village/redeem', { code, url: 'http://others11.test#x', name: 'Others', replyCode: 'AAAAA-BBBBB-CCCCC-DDDDD' });
  assert.equal(res.status, 400, 'an address with anything after the host is refused');
});

test("the feeds' private-network switch doesn't open the village to http or LAN servers", async () => {
  const a = await family('http://feeds12.test', 'Lake Family', { ALLOW_PRIVATE_VILLAGE_URLS: undefined, ALLOW_PRIVATE_FEED_URLS: '1' });
  const res = await a.send('POST', '/api/village/join', { invite: 'http://192.168.1.20:8080/#/village?code=AAAAA-BBBBB-CCCCC-DDDDD' });
  assert.equal(res.status, 400, JSON.stringify(res.body));
});

test('what one family can leave on a shared event is bounded (comments, answers, called-off dates, how long it runs, when it says it spoke)', async () => {
  const b = await family('http://home13.test', 'Grandma & Grandpa');
  const m = await family('http://others13.test', 'The Others');
  await link(b, m);
  const tok = await tokenOf(m, b);
  const { id: groupId, nonce } = await groupOf(m);
  await inbox(b, tok, { type: 'group', group: { id: groupId, nonce, name: 'News', color: '#ff0000', emoji: null, families: [fam(m), fam(b)] } });
  const ev = newEvent('Bake sale');
  await inbox(b, tok, { type: 'event', groupId, family: fam(m), updatedAt: new Date().toISOString(), event: ev }, m);
  const theirs = await eventually(async () => (await events(b)).find((e) => e.title === 'Bake sale'), 'b has it');
  const village = async () => (await b.send('GET', `/api/events/${theirs.id}/village`)).body;

  // Years long: it would sit on every day of the calendar.
  await inbox(b, tok, { type: 'event', groupId, family: fam(m), updatedAt: new Date().toISOString(), event: { ...newEvent('Forever'), start: '2027-01-01', end: '2099-01-01', allDay: true } }, m);
  assert.ok(!(await events(b)).some((e) => e.title === 'Forever'), 'refused');
  // A one-time event has one answer, not one per made-up occurrence.
  for (const occurrence of ['a', 'b', '2027-01-15T15:00:00.000Z']) await inbox(b, tok, { type: 'rsvp', groupId, eventId: ev.id, occurrence, family: fam(m), answer: 'yes', updatedAt: new Date().toISOString() }, m);
  assert.equal((await b.db.prepare("SELECT count(*) AS n FROM village_rsvps WHERE occurrence != ''").first<{ n: number }>())!.n, 0);
  // A comment can't date itself into the future to sort after everything said later.
  await inbox(b, tok, { type: 'comment', groupId, eventId: ev.id, family: fam(m), comment: { id: crypto.randomUUID(), author: null, body: 'First!', createdAt: '2099-01-01T00:00:00.000Z' } }, m);
  assert.ok((await village()).comments[0].createdAt <= new Date().toISOString());
  // 200 comments from one family on one event, then no more.
  for (let i = 0; i < 205; i++) await inbox(b, tok, { type: 'comment', groupId, eventId: ev.id, family: fam(m), comment: { id: crypto.randomUUID(), author: null, body: `spam ${i}`, createdAt: new Date().toISOString() } }, m);
  assert.equal((await village()).comments.length, 200);
});

test('a parent device posting comments is limited to 60 an hour, as documented (429)', async () => {
  const a = await family('http://hub14.test', 'Lake Family');
  const b = await family('http://member14.test', 'Grandma & Grandpa');
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  const party = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Block party', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false })).body;
  await a.send('PUT', `/api/events/${party.id}/village`, { groupId: group.id });
  const statuses: number[] = [];
  for (let i = 0; i < 61; i++) statuses.push((await a.send('POST', `/api/events/${party.id}/village/comments`, { body: `note ${i}` })).status);
  assert.deepEqual([statuses[59], statuses[60]], [201, 429]);
});

test('two deliveries at once send each message once', async () => {
  const { flushVillage } = await import('../src/village.ts');
  const a = await family('http://hub15.test', 'Lake Family');
  const b = await family('http://member15.test', 'Grandma & Grandpa');
  const ab = await link(a, b);
  let delivered = 0;
  const real = servers.get(b.origin)!;
  servers.set(b.origin, async (p, init) => { if (p === '/api/village/inbox') { delivered++; await new Promise((r) => setTimeout(r, 20)); } return real(p, init); });
  await a.env.DB.prepare("INSERT INTO village_outbox (id, link_id, message, next_at, created_at) VALUES (?, ?, '{\"type\":\"group.removed\",\"groupId\":\"00000000-0000-4000-8000-000000000000\"}', ?, ?)").bind(crypto.randomUUID(), ab.onA, new Date(0).toISOString(), new Date(0).toISOString()).run();
  await Promise.all([flushVillage(a.env), flushVillage(a.env), flushVillage(a.env)]);
  servers.set(b.origin, real);
  assert.equal(delivered, 1);
});

/** a makes a group with b and m; m also leads a group of its own with b. a shares a weekly event, which
 * m relays nothing of (a is the hub). Returns the families, a's group and the shared event on a. */
async function twoGroups(n: number) {
  const a = await family(`http://hub2${n}.test`, 'Lake Family');
  const b = await family(`http://member2${n}.test`, 'Grandma & Grandpa');
  const m = await family(`http://others2${n}.test`, 'The Others');
  const ab = await link(a, b);
  const am = await link(a, m);
  const mb = await link(m, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${am.onA}`);
  await eventually(async () => (await m.send('GET', '/api/village')).body.groups.length === 1, 'm in the group');
  const mine = (await m.send('POST', '/api/village/groups', { name: 'Others news', color: '#ff0000', emoji: null })).body;
  await m.send('PUT', `/api/village/groups/${mine.id}/families/${mb.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, "b in m's group");
  return { a, b, m, ab, group, mine };
}

test("a hub can't claim another group's event and comment ids on a member first", async () => {
  const { a, b, m, ab, group, mine } = await twoGroups(1);
  const party = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Block party', start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false })).body;
  await a.send('PUT', `/api/events/${party.id}/village`, { groupId: group.id });
  const said = (await a.send('POST', `/api/events/${party.id}/village/comments`, { body: 'Bring chairs' })).body.comments[0];
  // m learns the ids as a member of a's group, and puts them in its own group on b first.
  const shareId = (await eventually(async () => m.db.prepare("SELECT external_id FROM events WHERE title = 'Block party'").first<{ external_id: string }>(), 'm has it'))!.external_id;
  await eventually(async () => (await m.send('GET', `/api/events/${(await events(m)).find((e) => e.title === 'Block party').id}/village`)).body.comments.length === 1, 'm has the comment');
  const tok = await tokenOf(m, b);
  assert.equal(await inbox(b, tok, { type: 'event', groupId: mine.id, family: fam(m), updatedAt: new Date().toISOString(), event: { ...newEvent('Squatted'), id: shareId } }, m), 200);
  assert.equal(await inbox(b, tok, { type: 'comment', groupId: mine.id, eventId: shareId, family: fam(m), comment: { id: said.id, author: null, body: 'squat', createdAt: new Date().toISOString() } }, m), 200);

  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  const theirs = await eventually(async () => (await events(b)).find((e) => e.title === 'Block party'), "a's event reaches b anyway");
  const v = await eventually(async () => { const v = (await b.send('GET', `/api/events/${theirs.id}/village`)).body; return v.comments.length === 1 && v; }, "and a's comment");
  assert.equal(v.comments[0].body, 'Bring chairs');
  assert.ok((await events(b)).some((e) => e.title === 'Squatted'), "m's own event stays in m's group");
});

test('ids scoped per group: the migration keeps every village row a family already has', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kw-mig-'));
  for (const f of readdirSync(MIGRATIONS_DIR)) if (f.endsWith('.sql') && f < '0197') copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
  const db = openDb(':memory:');
  applyMigrations(db, dir);
  const t = '2027-01-01T00:00:00.000Z';
  db.exec(`
    INSERT INTO calendars (id, kind, name, color, config, writable, enabled) VALUES ('cal', 'village', 'Cousins', '#336699', '{}', 0, 1);
    INSERT INTO village_groups (id, hub, name, color, families, calendar_id, created_at) VALUES ('g1', NULL, 'Cousins', '#336699', '[]', 'cal', '${t}');
    INSERT INTO events (id, calendar_id, external_id, title, start, end, all_day, member_ids, updated_at) VALUES ('e1', 'cal', 've1', 'Block party', '${t}', '${t}', 0, '[]', '${t}');
    INSERT INTO village_events (id, group_id, owner, event_id, updated_at) VALUES ('ve1', 'g1', 'http://grandma.test', 'e1', '${t}'), ('ve2', 'g1', NULL, 'e1', '${t}');
    INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at) VALUES ('ve1', '', '', 'Lake Family', 'yes', '${t}');
    INSERT INTO village_comments (id, event_id, family, family_name, author, body, created_at) VALUES ('c1', 've1', 'http://grandma.test', 'Grandma', NULL, 'See you', '${t}');
    INSERT INTO village_cancelled (event_id, occurrence) VALUES ('e1', '${t}');
  `);
  applyMigrations(db, MIGRATIONS_DIR);
  const all = (sql: string) => db.prepare(sql).all<Record<string, unknown>>().results.map((r) => ({ ...r }));
  assert.deepEqual(all('SELECT id, share_id, owner FROM village_events ORDER BY id'), [{ id: 've1', share_id: 've1', owner: 'http://grandma.test' }, { id: 've2', share_id: 've2', owner: null }]);
  assert.deepEqual(all('SELECT id, share_id, body FROM village_comments'), [{ id: 'c1', share_id: 'c1', body: 'See you' }]);
  assert.equal(all('SELECT * FROM village_rsvps').length, 1);
  assert.equal(all('SELECT * FROM village_cancelled').length, 1);
});

test('a village calendar can\'t be a school calendar, whose days connected apps read', async () => {
  const a = await family('http://hub31.test', 'Lake Family');
  const b = await family('http://member31.test', 'Grandma & Grandpa');
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Cousins', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  const off = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'No school: Grandma visit', start: '2027-01-15', end: '2027-01-16', allDay: true })).body;
  await a.send('PUT', `/api/events/${off.id}/village`, { groupId: group.id });
  await eventually(async () => (await events(b)).some((e) => e.title === 'No school: Grandma visit'), 'b sees it');
  const features = (await b.send('GET', '/api/settings')).body.features;
  await b.send('PATCH', '/api/settings', { features: { ...features, school: true } });
  const kid = (await b.send('GET', '/api/members')).body[0].id;
  const villageCal = (await b.db.prepare('SELECT calendar_id FROM village_groups').first<{ calendar_id: string }>())!.calendar_id;
  assert.equal((await b.send('PUT', `/api/school/kids/${kid}`, { mode: 'enrolled', calendarIds: [villageCal] })).status, 400, "a group's calendar can't be picked");
  assert.equal((await b.send('PUT', `/api/school/kids/${kid}`, { mode: 'enrolled', calendarIds: [b.cal.id] })).status, 200);
  // One picked earlier, or straight in the database, still never feeds school days.
  await b.db.prepare('UPDATE school_kids SET calendar_ids = ?').bind(JSON.stringify([villageCal])).run();
  const { kids } = await loadSchoolDays(b.db as never, '2027-01-15', '2027-01-15');
  assert.deepEqual(kids.get(kid)!.events, []);
  const day = await b.send('GET', '/api/school/days?from=2027-01-15&to=2027-01-15', undefined, KEY, asApp);
  assert.ok(!JSON.stringify(day.body).includes('Grandma visit'), JSON.stringify(day.body));
});

/** Messages a sends its hub m, as m receives them. */
function tap(m: Fam) {
  const got: any[] = [];
  const real = servers.get(m.origin)!;
  servers.set(m.origin, async (p, init) => { if (p === '/api/village/inbox') { const { to: _to, ...msg } = JSON.parse(String(init.body)); got.push(msg); /* as signed: without who the hub passes it on to */ } return real(p, init); });
  return got;
}

test('a hub can\'t change what a family said on its way through, or bring back what that family took back', async () => {
  const a = await family('http://member41.test', 'Lake Family');
  const b = await family('http://member42.test', 'Grandma & Grandpa');
  const m = await family('http://others41.test', 'The Others');
  const ma = await link(m, a);
  const mb = await link(m, b);
  const group = (await m.send('POST', '/api/village/groups', { name: 'Others news', color: '#ff0000', emoji: null })).body;
  await m.send('PUT', `/api/village/groups/${group.id}/families/${ma.onA}`);
  await m.send('PUT', `/api/village/groups/${group.id}/families/${mb.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1 && (await a.send('GET', '/api/village')).body.groups.length === 1, 'both in the group');
  const sent = tap(m);
  const soccer = (await a.send('POST', '/api/events', { calendarId: a.cal.id, title: 'Soccer', start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T16:00:00.000Z', allDay: false, rrule: 'FREQ=WEEKLY;COUNT=3', memberIds: [] })).body;
  await a.send('PUT', `/api/events/${soccer.id}/village`, { groupId: group.id });
  const said = (await a.send('POST', `/api/events/${soccer.id}/village/comments`, { body: 'Snacks are on us' })).body.comments[0];
  const onB = await eventually(async () => { const all = (await events(b)).filter((e) => e.title === 'Soccer'); return all.length === 3 && all; }, 'b sees soccer');
  const village = async (occurrence = '') => (await b.send('GET', `/api/events/${onB[0].id}/village${occurrence ? `?occurrence=${encodeURIComponent(occurrence)}` : ''}`)).body;
  await eventually(async () => (await village()).comments.length === 1, 'an honest relay still works');
  assert.equal((await village()).comments[0].body, 'Snacks are on us');
  const tok = await tokenOf(m, b);

  // Changed on the way: refused.
  const comment = sent.find((x) => x.type === 'comment');
  assert.equal(await inbox(b, tok, { ...comment, comment: { ...comment.comment, id: crypto.randomUUID(), body: 'Practice moved to other.example' } }), 403, 'altered');
  // Taken back, then replayed: stays gone.
  await a.send('DELETE', `/api/events/${soccer.id}/village/comments/${said.id}`);
  await eventually(async () => (await village()).comments.length === 0, 'b sees it deleted');
  await inbox(b, tok, comment);
  assert.equal((await village()).comments.length, 0, 'a deleted comment replayed by the hub comes back');
  // A day called off and brought back, then the old call-off replayed: still on.
  const day = onB[1].start;
  await a.send('PUT', `/api/events/${soccer.id}/village/cancelled`, { occurrence: day, cancelled: true });
  await eventually(async () => (await village(day)).cancelled, 'b sees it called off');
  await a.send('PUT', `/api/events/${soccer.id}/village/cancelled`, { occurrence: day, cancelled: false });
  await eventually(async () => !(await village(day)).cancelled, 'b sees it back on');
  await inbox(b, tok, sent.find((x) => x.type === 'occurrence.cancelled' && x.cancelled));
  assert.equal((await village(day)).cancelled, false, 'an old call-off replayed by the hub flips the day');
  // An event taken back, then its old share replayed: stays gone.
  const share = sent.find((x) => x.type === 'event');
  await a.send('DELETE', `/api/events/${soccer.id}/village`);
  await eventually(async () => !(await events(b)).some((e) => e.title === 'Soccer'), 'b sees it unshared');
  await inbox(b, tok, share);
  assert.ok(!(await events(b)).some((e) => e.title === 'Soccer'), 'an unshared event replayed by the hub comes back');
});

// ---- shared trips ----

const MARK = 'SECRET-MARKER';
async function withTrips(...fs: Fam[]) {
  for (const f of fs) { const features = (await f.send('GET', '/api/settings')).body.features; await f.send('PATCH', '/api/settings', { features: { ...features, trips: true, lists: true } }); }
}
/** m makes a group with a and b; returns the group and each link on m. */
async function mGroup(m: Fam, a: Fam, b: Fam) {
  const ma = await link(m, a), mb = await link(m, b);
  const group = (await m.send('POST', '/api/village/groups', { name: 'Others news', color: '#ff0000', emoji: null })).body;
  await m.send('PUT', `/api/village/groups/${group.id}/families/${ma.onA}`);
  await m.send('PUT', `/api/village/groups/${group.id}/families/${mb.onA}`);
  await eventually(async () => (await a.send('GET', '/api/village')).body.groups.length === 1 && (await b.send('GET', '/api/village')).body.groups.length === 1, 'both in the group');
  return { group, ma, mb };
}
const tripOn = async (f: Fam, title: string) => { const s = (await f.send('GET', '/api/trips')).body.find((t: any) => t.title === title); return s && (await f.send('GET', `/api/trips/${s.id}`)).body; };

test('trips: what a shared trip sends is built field by field: no private field ever leaves, with both switches on', async () => {
  const a = await family('http://tsend1.test', 'Lake Family');
  const b = await family('http://tsend2.test', 'Grandma & Grandpa');
  const m = await family('http://thub1.test', 'Hub Family');
  await withTrips(a, b, m);
  const { group } = await mGroup(m, a, b);
  const sent = tap(m);
  const sam = (await a.send('GET', '/api/members')).body[0].id;
  const list = (await a.send('POST', '/api/lists', { name: `${MARK} packing`, kind: 'packing' })).body;
  let t = (await a.send('POST', '/api/trips', { title: 'Beach week', emoji: '🏖️', status: 'ready', startDate: '2027-08-01', endDate: '2027-08-08', location: 'Cape May', dateNote: 'First week of August', description: `${MARK} description`, memberIds: [sam], packingListIds: list.id ? [list.id] : [] })).body;
  assert.ok(t.id, JSON.stringify(t));
  const add = async (kind: string, body: Record<string, unknown>) => { const r = await a.send('POST', `/api/trips/${t.id}/${kind}`, { ...body, revision: t.revision }); assert.ok(r.status < 300, `${kind}: ${JSON.stringify(r.body)}`); t = r.body; };
  await add('stops', { label: 'Inn', town: 'Cape May', arriveDate: '2027-08-01', leaveDate: '2027-08-08', notes: `${MARK} stop notes` });
  await add('items', { kind: 'activity', title: 'Lighthouse climb', date: '2027-08-02', time: '09:00', tz: 'America/New_York', place: 'Cape May Point', url: `https://example.com/${MARK}`, notes: `${MARK} item notes` });
  await add('items', { kind: 'activity', title: `${MARK} idea with no day`, notes: MARK });
  await add('stay-groups', { label: `${MARK} group label`, checkIn: '2027-08-01', checkOut: '2027-08-08' });
  const g = t.stayGroups[0].id;
  await add('stays', { groupId: g, name: 'Seaside Inn', town: 'Cape May', kind: 'hotel', sourceUrl: `https://example.com/${MARK}`, siteName: MARK, imageUrl: `https://example.com/${MARK}.jpg`, cost: 'price', price: { amountMinor: 99999, currency: 'USD', basis: 'night', fees: 'extra', observedOn: '2027-01-01', context: MARK }, notes: `${MARK} stay notes`, booking: 'booked', details: { address: MARK, contact: MARK, arrival: MARK, confirmation: MARK, manageUrl: `https://example.com/${MARK}`, codes: MARK } });
  await add('stays', { groupId: g, name: `${MARK} candidate`, town: MARK });
  const r = await a.send('POST', `/api/trips/${t.id}/stay-groups/${g}/choose`, { optionId: t.stayGroups[0].options.find((o: any) => o.name === 'Seaside Inn').id, revision: t.revision }); t = r.body;
  await add('legs', { mode: 'flight', title: `${MARK} leg title`, from: 'PHL', to: 'ACY', departDate: '2027-08-01', departTime: '07:00', departTz: 'America/New_York', arriveDate: '2027-08-01', arriveTime: '08:00', arriveTz: 'America/New_York', carrier: 'Air', number: '42', memberIds: [sam], notes: `${MARK} leg notes`, booking: 'booked', details: { confirmation: MARK, manageUrl: `https://example.com/${MARK}`, notes: MARK } });
  await a.send('PUT', `/api/trips/${t.id}/marks`, { memberId: sam, kind: 'really' });
  const care = await a.send('POST', `/api/trips/${t.id}/care`, { title: `${MARK} dog`, kind: 'pet', helperName: MARK, helperContact: MARK, entry: MARK, instructions: MARK, emergency: MARK, revision: (await a.send('GET', `/api/trips/${t.id}`)).body.revision });
  assert.ok(care.status < 300, JSON.stringify(care.body));

  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id, stays: true, legs: true })).status, 200);
  await acceptWhenInvited(b);
  const onB = await eventually(async () => { const x = await tripOn(b, 'Beach week'); return x?.legs.length === 1 && x; }, 'b has it all');
  const out = JSON.stringify(sent.filter((x) => String(x.type).startsWith('trip')));
  assert.ok(out.includes('Seaside Inn') && out.includes('Lighthouse climb') && out.includes('First week of August'), 'the plan itself is sent');
  assert.ok(!out.includes(MARK), `a private field left: ${out.slice(Math.max(0, out.indexOf(MARK) - 200), out.indexOf(MARK) + 50)}`);
  assert.ok(!out.includes('Sam') && !out.includes(sam), "nobody's name or who's going");
  assert.ok(!JSON.stringify(onB).includes(MARK));
});

test('trips: a hub can change nobody’s day plan; another family can’t edit or remove an entry that isn’t theirs; ids are scoped; removed entries stay removed', async () => {
  const a = await family('http://tforge1.test', 'Lake Family'); // shares
  const b = await family('http://tforge2.test', 'Grandma & Grandpa');
  const m = await family('http://tforge3.test', 'The Others'); // the hub
  await withTrips(a, b, m);
  const { group } = await mGroup(m, a, b);
  const sent = tap(m);
  let t = (await a.send('POST', '/api/trips', { title: 'Ski trip', startDate: '2027-02-01', endDate: '2027-02-05' })).body;
  t = (await a.send('POST', `/api/trips/${t.id}/items`, { kind: 'activity', title: 'Ski lesson', date: '2027-02-02', revision: t.revision })).body;
  await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id });
  await acceptWhenInvited(b); await acceptWhenInvited(m);
  const onB = await eventually(() => tripOn(b, 'Ski trip'), 'b has it');
  const tok = await tokenOf(m, b);
  await eventually(async () => sent.some((x) => x.type === 'trip.entry') && sent.some((x) => x.type === 'trip'), 'the trip and its entry passed on');
  const entry = sent.find((x) => x.type === 'trip.entry');
  const snapshot = sent.find((x) => x.type === 'trip');

  // Written by the hub as a, altered on the way, or unsigned: refused.
  const fake = { ...entry, entry: { ...entry.entry, id: crypto.randomUUID(), title: 'Meet at other.example' } };
  assert.equal(await inbox(b, tok, fake), 403, 'changed on the way');
  assert.equal(await inbox(b, tok, { ...fake, sig: undefined }, m), 403, 'signed by the hub, naming a');
  assert.equal(await inbox(b, tok, { ...snapshot, trip: { ...snapshot.trip, title: 'Ski trip CANCELLED' } }), 403, 'trip changed on the way');
  // The hub's own entry with a's entry id: kept apart, a's stays as it is.
  await eventually(async () => (b.db.prepare("SELECT audience FROM village_events WHERE kind = 'trip'").first() as any)?.audience?.includes(m.origin), 'b knows the hub is on it');
  assert.equal(await inbox(b, tok, { ...entry, family: fam(m), updatedAt: new Date().toISOString(), entry: { ...entry.entry, title: 'Squat' } }, m), 200);
  // The hub removing a's entry, or the hub's own family taking it out: refused.
  const removal = { type: 'trip.entry.removed', groupId: group.id, tripId: entry.tripId, family: fam(m), entryFamily: a.origin, entryId: entry.entry.id };
  assert.equal(await inbox(b, tok, removal, m), 403, "only a, or the family that shared the trip, removes a's entry");
  await settle();
  const items = (await b.send('GET', `/api/trips/${onB.id}`)).body.items;
  assert.deepEqual(items.map((i: any) => [i.title, i.addedBy.name]).sort(), [['Ski lesson', 'Lake Family'], ['Squat', 'The Others']]);
  // b can't speak for a either: b's server signs only b's own entries.
  // a removes its entry; an old copy replayed by the hub doesn't bring it back, nor a stopped share.
  const at = (await a.send('GET', `/api/trips/${t.id}`)).body;
  await a.send('DELETE', `/api/trips/${t.id}/items/${at.items[0].id}?revision=${at.revision}`);
  await eventually(async () => !(await b.send('GET', `/api/trips/${onB.id}`)).body.items.some((i: any) => i.title === 'Ski lesson'), 'b sees it removed');
  await inbox(b, tok, entry);
  assert.ok(!(await b.send('GET', `/api/trips/${onB.id}`)).body.items.some((i: any) => i.title === 'Ski lesson'), 'a removed entry replayed comes back');
  await a.send('DELETE', `/api/trips/${t.id}/village`);
  await eventually(async () => !(await tripOn(b, 'Ski trip')), 'b sees it unshared');
  await inbox(b, tok, snapshot);
  assert.ok(!(await tripOn(b, 'Ski trip')), 'an unshared trip replayed comes back');
});

test('trips: limits on what one family leaves on a shared trip, bad dates and links refused, and an older Village drops kinds it doesn’t know', async () => {
  const b = await family('http://tlim1.test', 'Grandma & Grandpa');
  const m = await family('http://tlim2.test', 'The Others');
  await withTrips(b, m);
  await link(b, m);
  const tok = await tokenOf(m, b);
  const { id: groupId, nonce } = await groupOf(m);
  await inbox(b, tok, { type: 'group', group: { id: groupId, nonce, name: 'News', color: '#ff0000', emoji: null, families: [fam(m), fam(b)] } });
  const tripId = crypto.randomUUID();
  const snap = (trip: Record<string, unknown>) => ({ type: 'trip', groupId, family: fam(m), updatedAt: new Date().toISOString(), trip: { id: tripId, title: 'Spam trip', emoji: null, status: 'idea', startDate: '2027-03-01', endDate: '2027-03-03', dateNote: null, location: null, stops: [], stays: [], legs: [], ...trip } });
  assert.equal(await inbox(b, tok, snap({ startDate: '2027-01-01', endDate: '2099-01-01' }), m), 400, 'years long');
  assert.equal(await inbox(b, tok, snap({ stops: Array.from({ length: 60 }, (_, i) => ({ id: crypto.randomUUID(), label: `s${i}`, town: null, timezone: null, arriveDate: null, leaveDate: null })) }), m), 400, 'too many stops');
  // A trip comes in only by an invitation accepted here: a snapshot alone makes nothing.
  assert.equal(await inbox(b, tok, snap({}), m), 200);
  assert.equal(await tripOn(b, 'Spam trip'), undefined, 'no copy without accepting');
  const at = new Date().toISOString();
  assert.equal(await inbox(b, tok, { type: 'trip.invite', groupId, family: fam(m), tripId, invitee: b.origin, invitedAt: at, updatedAt: at, trip: { title: 'Spam trip', startDate: '2027-03-01', endDate: '2027-03-03', dateNote: null, location: null } }, m), 200);
  await acceptInvites(b);
  assert.equal(await inbox(b, tok, snap({ url: 'javascript:alert(1)' }), m), 200, 'unknown fields are dropped, never kept');
  assert.equal(await inbox(b, tok, snap({}), m), 200);
  const entry = (n: number, extra: Record<string, unknown> = {}) => ({ type: 'trip.entry', groupId, tripId, family: fam(m), updatedAt: new Date().toISOString(), entry: { id: crypto.randomUUID(), title: `spam ${n}`, date: '2027-03-02', time: null, tz: null, place: null, ...extra } });
  assert.equal(await inbox(b, tok, entry(0, { date: '2099-01-01' }), m), 400, 'a day far outside the trip');
  assert.equal(await inbox(b, tok, entry(0, { title: 'x'.repeat(201) }), m), 400, 'too long');
  for (let i = 0; i < 205; i++) await inbox(b, tok, entry(i), m);
  const onB = await tripOn(b, 'Spam trip');
  assert.equal(onB.items.length, 200, 'at most 200 entries per family on one trip');
  assert.ok(!JSON.stringify(onB).includes('javascript:'));
  assert.equal(await inbox(b, tok, { type: 'trip.mystery', groupId, family: fam(m) }, m), 400, 'an unknown kind is refused, so the sender drops it');
});

test('trips: a family that leaves takes its entries, answers and comments; its own additions to a copy stay as its own trip', async () => {
  const a = await family('http://tleave1.test', 'Lake Family'); // shares, and makes the group
  const b = await family('http://tleave2.test', 'Grandma & Grandpa');
  await withTrips(a, b);
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Family', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');
  let t = (await a.send('POST', '/api/trips', { title: 'Camping', startDate: '2027-06-01', endDate: '2027-06-03' })).body;
  t = (await a.send('POST', `/api/trips/${t.id}/items`, { kind: 'activity', title: 'Campfire', date: '2027-06-01', revision: t.revision })).body;
  await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id });
  await acceptWhenInvited(b);
  let onB = await eventually(async () => { const x = await tripOn(b, 'Camping'); return x?.items.length === 1 && x; }, 'b has it, with its entry');
  onB = (await b.send('POST', `/api/trips/${onB.id}/items`, { kind: 'activity', title: 'Hike', date: '2027-06-02', revision: onB.revision })).body;
  await b.send('PUT', `/api/trips/${onB.id}/village/rsvp`, { answer: 'maybe' });
  await b.send('POST', `/api/trips/${onB.id}/village/comments`, { body: 'We may be late' });
  await eventually(async () => { const x = (await a.send('GET', `/api/trips/${t.id}`)).body; const v = (await a.send('GET', `/api/trips/${t.id}/village`)).body; return x.items.length === 2 && v.comments.length === 1 && v.rsvps.length === 1; }, 'a has b’s parts');
  // A wall on b sees the trip like any other, never the answers.
  const wall = (await b.send('POST', '/api/keys', { name: 'Wall', scope: 'display' })).body.key;
  assert.ok((await b.send('GET', '/api/trips', undefined, wall)).body.some((x: any) => x.title === 'Camping'));
  assert.equal((await b.send('GET', `/api/trips/${onB.id}/village`, undefined, wall)).status, 403);

  assert.equal((await b.send('DELETE', `/api/village/groups/${group.id}`)).status, 200); // b leaves
  await eventually(async () => { const x = (await a.send('GET', `/api/trips/${t.id}`)).body; const v = (await a.send('GET', `/api/trips/${t.id}/village`)).body; return x.items.length === 1 && v.comments.length === 0 && v.rsvps.length === 0; }, "b's parts leave a's trip");
  const kept = (await b.send('GET', `/api/trips/${onB.id}`)).body;
  assert.ok(kept && !kept.village, 'b keeps the trip it added to, as its own');
  assert.deepEqual(kept.items.map((i: any) => i.title), ['Hike'], "only b's own entry stays");
  assert.equal((await b.send('PATCH', `/api/trips/${kept.id}`, { title: 'Our camping', revision: kept.revision })).status, 200, 'and it can change it now');
});

test('trips: blocking a family takes its entries off our trip, and it keeps only its own additions', async () => {
  const a = await family('http://tblock1.test', 'Lake Family');
  const b = await family('http://tblock2.test', 'Grandma & Grandpa');
  await withTrips(a, b);
  const ab = await link(a, b);
  const group = (await a.send('POST', '/api/village/groups', { name: 'Family', color: '#336699', emoji: null })).body;
  await a.send('PUT', `/api/village/groups/${group.id}/families/${ab.onA}`);
  await eventually(async () => (await b.send('GET', '/api/village')).body.groups.length === 1, 'b in the group');
  const t = (await a.send('POST', '/api/trips', { title: 'Reunion', startDate: '2027-09-01', endDate: '2027-09-02' })).body;
  await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: group.id });
  await acceptWhenInvited(b);
  const onB = await eventually(() => tripOn(b, 'Reunion'), 'b has it');
  await b.send('POST', `/api/trips/${onB.id}/items`, { kind: 'activity', title: 'Bring pie', date: '2027-09-01', revision: onB.revision });
  await eventually(async () => (await a.send('GET', `/api/trips/${t.id}`)).body.items.length === 1, 'a has b’s entry');
  assert.equal((await a.send('POST', `/api/village/links/${ab.onA}/block`)).status, 200);
  assert.equal((await a.send('GET', `/api/trips/${t.id}`)).body.items.length, 0, "a blocked b: b's entry is gone");
  const kept = await eventually(async () => { const x = (await b.send('GET', `/api/trips/${onB.id}`)).body; return x && !x.village && x; }, 'b keeps its own copy');
  assert.deepEqual(kept.items.map((i: any) => i.title), ['Bring pie']);
});
