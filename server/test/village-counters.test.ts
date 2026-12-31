// The Village limits read running counts (village_counts) instead of counting tables on every
// message. These tests count the tables the slow way and check the running counts match, through
// inserts, deletes, cascades, evictions, a rolled-back batch, and the backfill for rows that were
// already there when 0208 ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { flushVillage } from '../src/village.ts';
import { recountAfterRefusal, recountVillage } from '../src/village-counts.ts';

const KEY = 'village_fake_admin';
const peers = new Map<string, any>();
const offline = new Set<string>();
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url);
  if (!peers.has(u.origin) || offline.has(u.origin)) return new Response('{}', { status: 503 });
  const p = peers.get(u.origin);
  return p.app.request(u.pathname + u.search, init, p.env);
}) as typeof fetch;

// Every count the limits use, counted from the tables themselves.
const TRUTH = `
SELECT 'ev_total' s, count(*) n FROM village_events
UNION ALL SELECT 'ev_group:' || group_id, count(*) FROM village_events GROUP BY group_id
UNION ALL SELECT 'ev_origin:' || coalesce(owner, ''), count(*) FROM village_events GROUP BY coalesce(owner, '')
UNION ALL SELECT 'ev_trips:' || group_id || ':' || coalesce(owner, ''), count(*) FROM village_events WHERE kind = 'trip' GROUP BY group_id, coalesce(owner, '')
UNION ALL SELECT 'cm_total', count(*) FROM village_comments
UNION ALL SELECT 'cm_origin:' || family, count(*) FROM village_comments GROUP BY family
UNION ALL SELECT 'cm_group:' || v.group_id, count(*) FROM village_comments c JOIN village_events v ON v.id = c.event_id GROUP BY v.group_id
UNION ALL SELECT 'rs_total', count(*) FROM village_rsvps
UNION ALL SELECT 'rs_origin:' || family, count(*) FROM village_rsvps GROUP BY family
UNION ALL SELECT 'rs_group:' || v.group_id, count(*) FROM village_rsvps r JOIN village_events v ON v.id = r.event_id GROUP BY v.group_id
UNION ALL SELECT 'ca_total', count(*) FROM village_cancelled
UNION ALL SELECT 'ca_group:' || v.group_id, count(*) FROM village_cancelled c JOIN village_events v ON v.event_id = c.event_id AND v.kind = 'event' GROUP BY v.group_id
UNION ALL SELECT 'ca_origin:' || coalesce(v.owner, ''), count(*) FROM village_cancelled c JOIN village_events v ON v.event_id = c.event_id AND v.kind = 'event' GROUP BY coalesce(v.owner, '')
UNION ALL SELECT 'tp_total', count(*) FROM village_trip_parts
UNION ALL SELECT 'tp_origin:' || family, count(*) FROM village_trip_parts GROUP BY family
UNION ALL SELECT 'tp_group:' || v.group_id, count(*) FROM village_trip_parts p JOIN village_events v ON v.event_id = p.trip_id AND v.kind = 'trip' GROUP BY v.group_id
UNION ALL SELECT 'sn_total', count(*) FROM village_seen s WHERE s.link_id IS NULL OR s.link_id IN (SELECT id FROM village_links WHERE status = 'linked')
UNION ALL SELECT 'sn_link:' || link_id, count(*) FROM village_seen WHERE link_id IN (SELECT id FROM village_links WHERE status = 'linked') GROUP BY link_id
UNION ALL SELECT 'sn_link_origin:' || link_id || ':' || coalesce(family, ''), count(*) FROM village_seen WHERE link_id IN (SELECT id FROM village_links WHERE status = 'linked') GROUP BY link_id, coalesce(family, '')
UNION ALL SELECT 'sn_rows', count(*) FROM village_seen
UNION ALL SELECT 'keys', count(*) FROM village_keys
UNION ALL SELECT 'ob_total', count(*) FROM village_outbox
UNION ALL SELECT 'ob_total_bytes', coalesce(sum(length(CAST(message AS BLOB))), 0) FROM village_outbox
UNION ALL SELECT 'ob_link:' || link_id, count(*) FROM village_outbox GROUP BY link_id
UNION ALL SELECT 'ob_link_bytes:' || link_id, sum(length(CAST(message AS BLOB))) FROM village_outbox GROUP BY link_id
UNION ALL SELECT 'ob_lg:' || link_id || ':' || coalesce(group_id, ''), count(*) FROM village_outbox GROUP BY link_id, coalesce(group_id, '')
UNION ALL SELECT 'ob_group:' || group_id, count(*) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id
UNION ALL SELECT 'ob_group_bytes:' || group_id, sum(length(CAST(message AS BLOB))) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id
UNION ALL SELECT 'ti_total', count(*) FROM village_trip_invites
UNION ALL SELECT 'ti_origin:' || group_id || ':' || owner, count(*) FROM village_trip_invites GROUP BY group_id, owner
UNION ALL SELECT 'notes_total', count(*) FROM notifications WHERE kind = 'village'
UNION ALL SELECT 'notes_group:' || village_group, count(*) FROM notifications WHERE kind = 'village' AND village_group IS NOT NULL GROUP BY village_group
UNION ALL SELECT 'notes_origin:' || village_origin, count(*) FROM notifications WHERE kind = 'village' AND village_origin IS NOT NULL GROUP BY village_origin`;

function counts(db: any, sql: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of db.prepare(sql).all().results as { s: string; n: number }[]) if (r.n) out[r.s] = r.n;
  return out;
}
function same(db: any, when: string) {
  assert.deepEqual(counts(db, 'SELECT scope s, n FROM village_counts'), counts(db, TRUTH), when);
}

let seq = 0;
async function family() {
  const origin = `http://localhost:${19400 + ++seq}`;
  const db: any = openDb(':memory:');
  applyMigrations(db, './migrations');
  const env: any = { DB: db, ADMIN_API_KEY: KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', PUBLIC_URL: origin, ALLOW_PRIVATE_VILLAGE_URLS: '1' };
  const app = createApp();
  const send = async (method: string, path: string, body?: any) => {
    const r = await app.request(path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: r.status, body: (await r.json()) as any };
  };
  const features = (await send('GET', '/api/settings')).body.features;
  await send('PATCH', '/api/settings', { familyName: 'Our Family', features: { ...features, village: true, trips: true } });
  await send('PUT', '/api/village/name', { name: `Family at ${new URL(origin).host}` }); // the name other families see, confirmed
  const cal = (await send('POST', '/api/calendars', { kind: 'local', name: 'Family' })).body;
  const f = { origin, db, env, app, send, cal };
  peers.set(origin, f);
  return f;
}
async function link(a: any, b: any) {
  const j = await b.send('POST', '/api/village/join', { invite: (await a.send('POST', '/api/village/invites')).body.invite });
  const row = (await a.send('GET', '/api/village')).body.links.find((l: any) => l.url === b.origin);
  await a.send('POST', `/api/village/links/${row.id}/accept`);
  return { onA: row.id, onB: j.body.id };
}
const settle = () => new Promise((r) => setTimeout(r, 80));
const event = (title = 'Picnic') => ({ title, memberIds: [] as string[], start: '2027-01-15T15:00:00.000Z', end: '2027-01-15T16:00:00.000Z', allDay: false });

test('counts: running counts match the tables through sharing, comments, answers, trips and removal', async () => {
  const a = await family(), b = await family(), c = await family();
  const ab = await link(a, b);
  const ac = await link(a, c);
  const g = (await a.send('POST', '/api/village/groups', { name: 'Family', color: '#336699' })).body;
  await a.send('PUT', `/api/village/groups/${g.id}/families/${ab.onA}`);
  await a.send('PUT', `/api/village/groups/${g.id}/families/${ac.onA}`);
  await settle();
  const all = (when: string) => { for (const f of [a, b, c]) same(f.db, `${when} (${f.origin})`); };
  all('after the group');

  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const e = (await a.send('POST', '/api/events', { ...event(`Picnic ${i}`), calendarId: a.cal.id, ...(i === 0 ? { rrule: 'FREQ=WEEKLY;COUNT=4', tz: 'UTC' } : {}) })).body;
    ids.push(e.id);
    assert.equal((await a.send('PUT', `/api/events/${e.id}/village`, { groupId: g.id })).status, 200);
  }
  await a.send('PUT', `/api/events/${ids[0]}/village/cancelled`, { occurrence: '2027-01-22T15:00:00.000Z', cancelled: true });
  await settle();
  all('after sharing events');

  const onB = b.db.prepare('SELECT event_id FROM village_events WHERE owner = ? LIMIT 1').bind(a.origin).first().event_id;
  assert.equal((await b.send('POST', `/api/events/${onB}/village/comments`, { body: 'We can bring drinks' })).status, 201);
  assert.equal((await b.send('PUT', `/api/events/${onB}/village/rsvp`, { answer: 'yes' })).status, 200);
  await settle();
  all('after a comment and an answer');

  let t = (await a.send('POST', '/api/trips', { title: 'Lake week', status: 'planning', startDate: '2027-07-10', endDate: '2027-07-17' })).body;
  t = (await a.send('POST', `/api/trips/${t.id}/stops`, { label: 'Cabin', town: 'Bolton Landing', arriveDate: '2027-07-10', leaveDate: '2027-07-17', revision: t.revision })).body;
  t = (await a.send('POST', `/api/trips/${t.id}/items`, { kind: 'activity', title: 'Boat tour', date: '2027-07-12', time: '10:00', tz: 'America/New_York', revision: t.revision })).body;
  assert.equal((await a.send('PUT', `/api/trips/${t.id}/village`, { groupId: g.id })).status, 200);
  await settle();
  all('after sharing a trip');

  await a.send('DELETE', `/api/events/${ids[0]}`);
  await settle();
  all('after deleting an event');

  // The other families go offline: messages wait in the queue, and the oldest goes when it's full.
  offline.add(b.origin);
  offline.add(c.origin);
  a.db.prepare("UPDATE village_limits SET maximum = 3 WHERE name = 'outbox_link'").run();
  for (let i = 0; i < 6; i++) await a.send('POST', '/api/events', { ...event(`Queued ${i}`), calendarId: a.cal.id }).then((r) => a.send('PUT', `/api/events/${r.body.id}/village`, { groupId: g.id }));
  all('after the queue filled and made room');
  assert.equal(a.db.prepare('SELECT count(*) n FROM village_outbox WHERE link_id = ?').bind(ab.onA).first().n, 3);

  // Leaving the group removes its shared events with their comments, answers and queued messages.
  await b.send('DELETE', `/api/village/groups/${g.id}`);
  all('after a family left the group');
  await a.send('DELETE', `/api/village/links/${ac.onA}`);
  all('after removing a family');
  offline.clear();
  await flushVillage(a.env);
  await settle();
  all('after delivery');
  await a.send('DELETE', `/api/village/groups/${g.id}`);
  all('after removing the group');
});

test('counts: a refused batch leaves the counts as they were', async () => {
  const a = await family(), b = await family();
  const ab = await link(a, b);
  const g = (await a.send('POST', '/api/village/groups', { name: 'Family', color: '#336699' })).body;
  await a.send('PUT', `/api/village/groups/${g.id}/families/${ab.onA}`);
  await settle();
  const before = counts(a.db, 'SELECT scope s, n FROM village_counts');
  const now = new Date().toISOString();
  assert.throws(() => a.db.batch([
    a.db.prepare("INSERT INTO village_events (id, group_id, owner, event_id, updated_at, kind) VALUES ('x1', ?, 'http://localhost:1', 'e1', ?, 'event')").bind(g.id, now),
    a.db.prepare("INSERT INTO village_seen (key, at, link_id, family) VALUES ('k1', ?, ?, 'http://localhost:1')").bind(now, ab.onA),
    a.db.prepare("INSERT INTO village_outbox (id, link_id, message, next_at, created_at, group_id, mtype) VALUES ('o1', ?, '{}', ?, ?, ?, 'event')").bind(ab.onA, now, now, g.id),
    a.db.prepare("INSERT INTO village_events (id, group_id, owner, event_id, updated_at) VALUES ('x1', ?, NULL, 'e2', ?)").bind(g.id, now),
  ]));
  assert.deepEqual(counts(a.db, 'SELECT scope s, n FROM village_counts'), before);
  same(a.db, 'after the refused batch');
});

test('counts: rows already there when the counts arrived are counted', () => {
  // A server one step before the counts, with Village rows in every counted table.
  const dir = mkdtempSync(join(tmpdir(), 'village-0205-'));
  for (const f of readdirSync('./migrations')) if (f.endsWith('.sql') && f < '0208') symlinkSync(resolve('./migrations', f), join(dir, f));
  const db: any = openDb(':memory:');
  applyMigrations(db, dir);
  db.exec('PRAGMA foreign_keys = OFF');
  const now = new Date().toISOString();
  const run = (sql: string, ...v: any[]) => db.prepare(sql).bind(...v).run();
  run("INSERT INTO village_links (id, url, name, status, created_at) VALUES ('L1', 'http://b.test', 'Our Family', 'linked', ?), ('L2', 'http://c.test', 'Our Family', 'linked', ?)", now, now);
  run("INSERT INTO village_groups (id, name, color, created_at) VALUES ('G1', 'Family', '#336699', ?), ('G2', 'School', '#336699', ?)", now, now);
  run("INSERT INTO village_group_links (group_id, link_id) VALUES ('G1', 'L1'), ('G1', 'L2'), ('G2', 'L1'), ('G2', 'L2')");
  run("INSERT INTO village_events (id, group_id, owner, event_id, updated_at, kind) VALUES ('V1', 'G1', NULL, 'E1', ?, 'event'), ('V2', 'G1', 'http://b.test', 'E2', ?, 'event'), ('V3', 'G2', 'http://c.test', 'T1', ?, 'trip')", now, now, now);
  run("INSERT INTO village_comments (id, event_id, family, family_name, body, created_at) VALUES ('C1', 'V1', 'http://b.test', 'Our Family', 'Hi', ?), ('C2', 'V2', '', 'Our Family', 'Hi', ?)", now, now);
  run("INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at) VALUES ('V1', '', 'http://b.test', 'Our Family', 'yes', ?)", now);
  run("INSERT INTO village_cancelled (event_id, occurrence) VALUES ('E1', '2027-01-01'), ('E2', '2027-01-02')");
  run("INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at) VALUES ('T1', 'stop', 'http://c.test', 's1', 'l1', ?)", now);
  run("INSERT INTO village_seen (key, at, group_id, family) VALUES ('k1', ?, 'G1', 'http://b.test'), ('k2', ?, 'G2', 'http://c.test')", now, now);
  run("INSERT INTO village_keys (url, public_key, created_at) VALUES ('http://b.test', 'x', ?)", now);
  const msg = (m: any) => JSON.stringify(m);
  run('INSERT INTO village_outbox (id, link_id, message, next_at, created_at, delivery_key, group_id) VALUES (?, ?, ?, ?, ?, NULL, NULL), (?, ?, ?, ?, ?, NULL, ?), (?, ?, ?, ?, ?, NULL, NULL)',
    'O1', 'L1', msg({ type: 'event', groupId: 'G1', event: { id: 'S1' } }), now, now,
    'O2', 'L2', msg({ type: 'event.removed', groupId: 'G2', eventId: 'S2' }), now, now, 'G2',
    'O3', 'L1', msg({ type: 'family.removed' }), now, now);
  run("INSERT INTO notifications (id, at, kind, title, village_group, village_origin) VALUES ('N1', ?, 'village', 'New', 'G1', 'http://b.test'), ('N2', ?, 'reminder', 'Hi', NULL, NULL)", now, now);
  db.exec('PRAGMA foreign_keys = ON');

  applyMigrations(db, './migrations');
  same(db, 'after the backfill');
  const o = db.prepare("SELECT group_id g, mtype t, object_id o FROM village_outbox WHERE id IN ('O1','O2','O3') ORDER BY id").all().results;
  assert.deepEqual(o.map((r: any) => [r.g, r.t, r.o]), [['G1', 'event', 'S1'], ['G2', 'event.removed', 'S2'], [null, 'family.removed', null]]);
});

test('counts: the columns a count is keyed by cannot be changed', () => {
  const db: any = openDb(':memory:');
  applyMigrations(db, './migrations');
  db.prepare("INSERT INTO notifications (id, at, kind, title, village_group) VALUES ('N', ?, 'village', 'Picnic', 'G1')").bind(new Date().toISOString()).run();
  assert.throws(() => db.prepare("UPDATE notifications SET village_group = 'G2' WHERE id = 'N'").run(), /village counted scope/);
  db.prepare("UPDATE notifications SET title = 'Picnic at noon' WHERE id = 'N'").run(); // anything else still changes
  same(db, 'after the refused move');
});

test('counts: a recount puts back counts a direct edit moved, and runs at most once a day after a refusal', async () => {
  const db: any = openDb(':memory:');
  applyMigrations(db, './migrations');
  const env: any = { DB: db };
  // INSERT OR REPLACE skips delete triggers, so it counts a key twice; the app always upserts.
  for (let i = 0; i < 2; i++) db.prepare("INSERT OR REPLACE INTO village_keys (url, public_key, created_at) VALUES ('http://localhost:29992', 'fake', ?)").bind(new Date().toISOString()).run();
  db.prepare("INSERT INTO village_counts (scope, n) VALUES ('ob_total', 7) ON CONFLICT(scope) DO UPDATE SET n = 7").run();
  await recountVillage(env);
  same(db, 'after the recount');
  db.prepare("UPDATE village_counts SET n = 9 WHERE scope = 'keys'").run();
  await recountAfterRefusal(env);
  assert.equal(db.prepare("SELECT n FROM village_counts WHERE scope = 'keys'").first().n, 9, 'not again the same day');
  db.prepare("UPDATE settings SET value = '2000-01-01T00:00:00.000Z' WHERE key = 'village_recounted_at'").run();
  await recountAfterRefusal(env);
  same(db, 'a day later');
});
