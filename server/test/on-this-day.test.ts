// On this day (routes/on-this-day.ts): the family's own memories, photos, drawings and finished
// books from this date in earlier years, read with Newscast's rules (headlines only, family photos
// only, "Not featured" people left out), plus a grown-up's "Don't show this again".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { onThisDayDates } from '../src/routes/on-this-day.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const today = new Date().toISOString().slice(0, 10);
const yearsAgo = (n: number, shiftDays = 0) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - n);
  d.setUTCDate(d.getUTCDate() + shiftDays);
  return d.toISOString().slice(0, 10);
};

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, body?: unknown, key = ADMIN_KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const sql = (q: string, ...binds: unknown[]) => env.DB.prepare(q).bind(...binds).run();
  const device = async (name: string, kind: 'kid' | 'wall', owner?: string) => {
    const k = (await send('POST', '/api/keys', { name, scope: 'display' })).body;
    assert.equal((await send('PATCH', `/api/keys/${k.id}`, { kind, owner: owner ?? 'shared' })).status, 200);
    return k.key as string;
  };
  await send('PATCH', '/api/settings', { timezone: 'UTC' });
  const sam = (await send('POST', '/api/members', { name: 'Sam', color: '#993366', grownUp: true })).body;
  const maya = (await send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const leo = (await send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const photo = async (createdAt: string, family = 1, addedBy: string | null = null, drawing = 0) => {
    const id = crypto.randomUUID();
    await sql('INSERT INTO photos (id, mime, width, height, bytes, data, created_at, family, added_by, drawing) VALUES (?,?,?,?,?,?,?,?,?,?)', id, 'image/png', 10, 10, 3, new Uint8Array([1, 2, 3]), createdAt, family, addedBy, drawing);
    return id;
  };
  const entry = async (kind: 'memory' | 'reading', memberId: string | null, date: string, title: string, data: object, photoId: string | null = null) => {
    const id = crypto.randomUUID();
    await sql('INSERT INTO tracker_entries (id, kind, member_id, date, title, photo_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, kind, memberId, date, title, photoId, JSON.stringify(data), `${date}T12:00:00.000Z`, `${date}T12:00:00.000Z`);
    return id;
  };
  return { send, sql, photo, entry, sam, maya, leo, wallKey: await device('Kitchen wall', 'wall'), leoKey: await device("Leo's tablet", 'kid', leo.id) };
}

test('dates: the same day in each of the last ten years, and Feb 29 on Feb 28 in other years', () => {
  assert.deepEqual(onThisDayDates('2026-06-15').slice(0, 3), ['2025-06-15', '2024-06-15', '2023-06-15']);
  assert.equal(onThisDayDates('2026-06-15').length, 10);
  assert.ok(onThisDayDates('2026-02-28').includes('2024-02-29'));
  assert.ok(onThisDayDates('2026-02-28').includes('2025-02-28'));
  assert.ok(!onThisDayDates('2028-02-28').includes('2024-02-29'), 'a leap year has its own Feb 29');
  assert.deepEqual(onThisDayDates('2028-02-29').slice(0, 1), ['2024-02-29']);
});

test('memories, photos, drawings and books from this day in earlier years, newest first', async () => {
  const s = await setup();
  const own = await s.photo(`${yearsAgo(1)}T09:00:00.000Z`, 0); // the memory's own picture, not a family photo
  await s.entry('memory', s.sam.id, yearsAgo(1), 'First frost on the pumpkins', { text: 'Secret words', mood: '🙂' }, own);
  await s.photo(`${yearsAgo(2)}T10:00:00.000Z`, 1, s.maya.id);
  await s.photo(`${yearsAgo(2)}T11:00:00.000Z`, 1, s.maya.id);
  await s.photo(`${yearsAgo(2)}T11:30:00.000Z`, 1, s.maya.id, 1);
  await s.entry('reading', s.leo.id, yearsAgo(3), "Charlotte's Web", { status: 'finished', finishedOn: yearsAgo(3), rating: 5 });
  await s.entry('memory', s.sam.id, yearsAgo(1, -1), 'The day before', { text: 'x' });
  await s.entry('memory', s.sam.id, today, 'Today', { text: 'x' });

  const r = await s.send('GET', '/api/on-this-day');
  assert.equal(r.status, 200);
  assert.equal(r.body.today, today);
  const items = r.body.items as any[];
  assert.deepEqual(items.map((i) => [i.kind, i.yearsAgo]), [['memory', 1], ['photos', 2], ['drawings', 2], ['book', 3]]);
  const memory = items[0];
  assert.equal(memory.title, 'Sam added a memory');
  assert.equal(memory.detail, '“First frost on the pumpkins”');
  assert.deepEqual(memory.photos, [], "a memory's own photo stays in the memory");
  assert.ok(!JSON.stringify(r.body).includes('Secret words'), "a memory's words never show");
  assert.equal(items[1].title, 'Maya added 2 photos');
  assert.equal(items[1].photos.length, 2);
  assert.equal(items[3].title, "Leo finished Charlotte's Web");

  // Wall screens and kids' devices read it too.
  assert.equal((await s.send('GET', '/api/on-this-day', undefined, s.wallKey)).body.items.length, 4);
  assert.equal((await s.send('GET', '/api/on-this-day', undefined, s.leoKey)).body.items[3].title, "You finished Charlotte's Web");
});

test('people left out of Newscast and turned-off features stay out', async () => {
  const s = await setup();
  await s.entry('memory', s.maya.id, yearsAgo(1), 'Beach day', { text: 'x' });
  await s.entry('reading', s.leo.id, yearsAgo(1), 'Matilda', { status: 'finished', finishedOn: yearsAgo(1) });
  await s.send('PATCH', '/api/settings', { newscastNotFeatured: [s.maya.id] });
  assert.deepEqual((await s.send('GET', '/api/on-this-day')).body.items.map((i: any) => i.kind), ['book']);
  const { features } = (await s.send('GET', '/api/settings')).body;
  assert.equal((await s.send('PATCH', '/api/settings', { features: { ...features, trackersReading: false } })).status, 200);
  assert.deepEqual((await s.send('GET', '/api/on-this-day')).body.items, []);
});

test("a grown-up's Don't show this again hides one item for good; others can't", async () => {
  const s = await setup();
  const id = await s.entry('memory', s.sam.id, yearsAgo(1), 'Goodbye, old friend', { text: 'x' });
  await s.entry('memory', s.sam.id, yearsAgo(2), 'Snow day', { text: 'x' });
  assert.equal((await s.send('POST', '/api/on-this-day/hide', { key: `memory:${id}` }, s.wallKey)).status, 403);
  assert.equal((await s.send('POST', '/api/on-this-day/hide', { key: `memory:${id}` }, s.leoKey)).status, 403);
  assert.equal((await s.send('POST', '/api/on-this-day/hide', { key: 'nonsense' })).status, 400);
  assert.equal((await s.send('POST', '/api/on-this-day/hide', { key: `memory:${id}` })).status, 200);
  const r = await s.send('GET', '/api/on-this-day', undefined, s.wallKey);
  assert.deepEqual(r.body.items.map((i: any) => i.detail), ['“Snow day”']);
});

test("the Board's quote card can show it: GET /api/tidbits?sources=ours", async () => {
  const s = await setup();
  await s.entry('memory', s.leo.id, yearsAgo(1), 'Lost a tooth', { text: 'x' });
  const r = await s.send('GET', '/api/tidbits?sources=ours', undefined, s.leoKey);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.ours.map((i: any) => [i.title, i.detail]), [['You added a memory', '“Lost a tooth”']]);
  assert.equal((await s.send('GET', '/api/tidbits?sources=quotes')).body.ours, undefined, 'only when asked for');
});
