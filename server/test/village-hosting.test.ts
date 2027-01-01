// What a host of many families needs from the village (docs/using/village.md): a big group's news goes
// out in one wake, and a family that's deleted leaves the village first. Migrations end the same
// whichever way they're run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { runMigrations } from '../src/migrate.ts';
import { createKinwall } from '../src/entry.ts';
import { flushVillage, send as say } from '../src/village.ts';

const KEY = 'hosting_fake_admin';
const peers = new Map<string, any>();
const offline = new Set<string>();
let posts = 0;
const triedAt: string[] = []; // where each message was sent, answered or not
let onPost: (() => Promise<void>) | null = null;
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url), p = peers.get(u.origin);
  if (u.pathname === '/api/village/inbox') { posts++; triedAt.push(u.origin); await onPost?.(); }
  return !p || offline.has(u.origin) ? new Response('{}', { status: 503 }) : p.app.request(u.pathname, init, p.env);
}) as typeof fetch;

async function family(name: string) {
  const origin = `http://localhost:${24100 + peers.size}`;
  const db: any = openDb(':memory:'); applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: await r.json() as any };
  };
  const f = { origin, db, env, app, send }; peers.set(origin, f);
  await send('PATCH', '/api/settings', { features: { ...(await send('GET', '/api/settings')).body.features, village: true } });
  await send('PUT', '/api/village/name', { name });
  return f;
}
type F = Awaited<ReturnType<typeof family>>;
async function join(hub: F, f: F, groupId: string) {
  hub.db.prepare('DELETE FROM rate_limits').run(); // one address here for every family: past the limit on codes
  assert.equal((await f.send('POST', '/api/village/join', { invite: (await hub.send('POST', '/api/village/invites')).body.invite })).status, 201);
  const row = (await hub.send('GET', '/api/village')).body.links.find((l: any) => l.url === f.origin);
  assert.equal((await hub.send('POST', `/api/village/links/${row.id}/accept`)).status, 200);
  assert.ok((await hub.send('PUT', `/api/village/groups/${groupId}/families/${row.id}`)).status < 300);
}
const group = async (f: F) => (await f.send('POST', '/api/village/groups', { name: 'Lake week', color: '#336699', emoji: '🏕️' })).body.id as string;
async function shareEvent(f: F, groupId: string, title: string) {
  const cal = (await f.send('POST', '/api/calendars', { kind: 'local', name: 'Ours', color: '#336699' })).body;
  const ev = (await f.send('POST', '/api/events', { calendarId: cal.id, title, start: '2027-03-01T15:00:00.000Z', end: '2027-03-01T16:00:00.000Z', allDay: false })).body;
  assert.ok((await f.send('PUT', `/api/events/${ev.id}/village`, { groupId })).status < 300);
}
const titles = (f: F) => f.db.prepare('SELECT title FROM events ORDER BY title').all().results.map((r: any) => r.title);
const settle = async (...fs: F[]) => { for (let i = 0; i < 3; i++) for (const f of fs) { await flushVillage(f.env); await new Promise((r) => setTimeout(r, 5)); } };

test('news for a group of 20 families goes out in one wake; families that are offline are tried once', async () => {
  const hub = await family('The Rivers'), g = await group(hub), members: F[] = [];
  for (let i = 0; i < 20; i++) { members.push(await family(`Family ${i}`)); await join(hub, members[i], g); }
  await settle(hub, hub);
  for (const m of members) offline.add(m.origin);
  await shareEvent(hub, g, 'Lake day');
  await settle(hub);
  offline.clear();
  hub.db.prepare("UPDATE village_outbox SET next_at = '2000-01-01T00:00:00.000Z'").run();
  await flushVillage(hub.env); // one wake, as a host's timer gives a family nobody is using
  assert.equal(members.filter((m) => titles(m).includes('Lake day')).length, 20);
  for (const m of members) offline.add(m.origin);
  await shareEvent(hub, g, 'Beach day');
  await settle(hub);
  hub.db.prepare("UPDATE village_outbox SET next_at = '2000-01-01T00:00:00.000Z'").run();
  posts = 0;
  await flushVillage(hub.env);
  assert.ok(posts <= 8, `a wake doesn't go on through families that don't answer (${posts})`);
  offline.clear();
});

test('families that don’t answer hold up nobody else: the rest get all their news in the same wake, and each is tried once', async () => {
  const hub = await family('The Rivers'), g = await group(hub), members: F[] = [];
  for (let i = 0; i < 20; i++) { members.push(await family(`Family ${i}`)); await join(hub, members[i], g); }
  await settle(hub, hub);
  const down = members.slice(0, 3), up = members.slice(3), due = () => hub.db.prepare("UPDATE village_outbox SET next_at = '2000-01-01T00:00:00.000Z', attempts = 0").run();
  for (const m of members) offline.add(m.origin);
  for (const title of ['Lake day', 'Beach day', 'Kite day']) await shareEvent(hub, g, title);
  await settle(hub);
  for (const m of up) offline.delete(m.origin);
  due(); triedAt.length = 0;
  await flushVillage(hub.env);
  for (const m of up) assert.deepEqual(titles(m), ['Beach day', 'Kite day', 'Lake day']);
  for (const m of down) assert.equal(triedAt.filter((o) => o === m.origin).length, 1, 'tried once in a wake, though it has more waiting');
  // At most 8 families that don't answer in one wake (10 s each), and the others still get theirs in the end.
  for (const m of members) offline.add(m.origin);
  await shareEvent(hub, g, 'Picnic'); await settle(hub);
  for (const m of members.slice(12)) offline.delete(m.origin);
  let wakes = 0;
  while (wakes < 5 && members.slice(12).some((m) => !titles(m).includes('Picnic'))) {
    wakes++; due(); triedAt.length = 0; await flushVillage(hub.env);
    const silent = triedAt.filter((o) => offline.has(o));
    assert.ok(silent.length <= 8 && new Set(silent).size === silent.length, `families that didn't answer in one wake: ${silent.length}`);
  }
  assert.ok(wakes <= 3, `wakes: ${wakes}`);
  offline.clear();
});

test('news that comes in while a family is sending goes out in the same wake, however many times that happens', async () => {
  const hub = await family('The Lees'), a = await family('The Kims'), g = await group(hub); await join(hub, a, g); await settle(hub, a);
  const link = hub.db.prepare('SELECT id FROM village_links').first().id;
  let left = 12;
  const news = () => say(hub.env, undefined, link, { type: 'family.removed', groupId: g, commentId: String(left), family: { url: hub.origin, name: 'The Lees' } });
  onPost = async () => { if (left-- > 0) await news(); };
  posts = 0;
  await news(); await flushVillage(hub.env);
  onPost = null;
  assert.equal(posts, 13);
  assert.equal(hub.db.prepare('SELECT count(*) AS n FROM village_outbox').first().n, 0, 'nothing waits for the next timer');
});

test('a host is told when village news is next due, so a retry waits for its time and not for the next routine tick', async () => {
  const hub = await family('The Moores'), a = await family('The Diaz'), g = await group(hub); await join(hub, a, g); await settle(hub, a);
  const kinwall = createKinwall(hub.env), before = new Date(Date.now() + 5 * 60_000);
  const due = () => kinwall.nextReminderAt(new Date(), before);
  assert.equal(await due(), null, 'nothing waiting');
  offline.add(a.origin);
  await shareEvent(hub, g, 'Kite day'); await settle(hub);
  const at = await due();
  assert.ok(at && at > Date.now() + 30_000 && at < Date.now() + 61_000, String(at));
  hub.db.prepare("UPDATE village_outbox SET next_at = '2000-01-01T00:00:00.000Z'").run();
  offline.delete(a.origin);
  await kinwall.reminders();
  assert.ok(titles(a).includes('Kite day'));
  assert.equal(await due(), null);
});

test('a family that is deleted leaves the village first: what it shared goes, whoever made the group', async () => {
  const hub = await family('The Parkers'), a = await family('The Nolans'), b = await family('The Garcias');
  const g = await group(hub); await join(hub, a, g); await join(hub, b, g); await settle(hub, a, b);
  const own = await group(a), h2 = await family('The Lees'); await join(a, h2, own); await settle(a, h2);
  await shareEvent(a, g, 'Picnic'); await shareEvent(a, own, 'Book club'); await settle(a, hub, b, h2);
  assert.ok(titles(hub).includes('Picnic') && titles(b).includes('Picnic') && titles(h2).includes('Book club'));
  offline.add(h2.origin); // one that doesn't answer never holds up the deletion
  await createKinwall(a.env).leaveVillage();
  offline.delete(h2.origin);
  await settle(hub, b);
  assert.deepEqual([titles(hub), titles(b)], [[], []]);
  assert.deepEqual((await hub.send('GET', '/api/village')).body.links.map((l: any) => l.url), [b.origin]);
  assert.ok(titles(h2).includes('Book club'), 'a family that was offline keeps its copy until it removes the link');
});

test('migrations end with the same schema on Node and on Workers', async () => {
  const files = readdirSync('./migrations').filter((f) => f.endsWith('.sql')).sort();
  const node = openDb(':memory:'), workers = openDb(':memory:');
  applyMigrations(node, './migrations');
  await runMigrations(workers, files.map((name) => ({ name, sql: readFileSync(`./migrations/${name}`, 'utf8') })));
  const schema = (db: typeof node) => db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all<{ name: string; sql: string | null }>().results
    .map((r) => [r.name, r.sql?.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim()]);
  assert.deepEqual(schema(workers), schema(node));
});
