// Home upkeep (routes/upkeep.ts, upkeep.ts, notify.ts runUpkeep): parents do everything; a kid's own
// device sees and marks its kid's jobs and its own history; a wall marks the jobs shown on it and
// has no history. Costs, serials, notes and files never reach either. Done moves the next due date;
// a kid's job becomes a chore whose tick logs it; supplies go on the shopping list once; the morning
// notes go out once each; webhooks carry no cost; the feature switch takes it all away.
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { runMigrations } from '../src/migrate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { runUpkeep } from '../src/notify.ts';
import { addDays } from '../src/upkeep-rules.ts';

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');
const ADMIN = 'kw_test_admin';

async function setup({ beforeProgress = false } = {}) {
  const db = openDb(':memory:');
  if (beforeProgress) await runMigrations(db, readdirSync(MIGRATIONS_DIR).filter(name => name.endsWith('.sql') && !name.startsWith('0192_')).map(name => ({ name, sql: readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8') })));
  else applyMigrations(db, MIGRATIONS_DIR);
  db.prepare("INSERT INTO settings (key, value) VALUES ('timezone', 'UTC')").run();
  const env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as unknown as Env;
  const app = createApp();
  const background: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => background.push(p), passThroughOnException() {}, props: {} };
  const raw = (p: string, init: RequestInit, key = ADMIN) => app.request(p, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers as Record<string, string>) } }, env, ctx as never);
  const req = async (p: string, method = 'GET', body?: unknown, key = ADMIN) => {
    const res = await raw(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }, key);
    return { status: res.status, json: (await res.json()) as any };
  };
  const flush = async () => { while (background.length) await Promise.all(background.splice(0)); };
  const sent: { url: string; body: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init: RequestInit = {}) => {
    sent.push({ url: String(url), body: typeof init.body === 'string' ? init.body : '' });
    return new Response('', { status: 201 });
  }) as typeof fetch;
  const restore = async () => { await flush(); globalThis.fetch = realFetch; };
  const events = () => sent.filter((s) => new URL(s.url).origin === 'https://hooks.example.com').map((s) => JSON.parse(s.body) as { type: string; data: any });
  const device = async (name: string, kind: 'kid' | 'wall', owner?: string) => {
    const k = (await req('/api/keys', 'POST', { name, scope: 'display' })).json;
    assert.equal((await req(`/api/keys/${k.id}`, 'PATCH', { kind, owner: owner ?? 'shared' })).status, 200);
    return k.key as string;
  };
  const alex = (await req('/api/members', 'POST', { name: 'Alex', color: '#336699', grownUp: true })).json;
  const leo = (await req('/api/members', 'POST', { name: 'Leo', color: '#996633' })).json;
  const maya = (await req('/api/members', 'POST', { name: 'Maya', color: '#339966' })).json;
  const today = new Date().toISOString().slice(0, 10);
  return { db, env, ctx: ctx as never, req, raw, flush, restore, events, alex, leo, maya, today, leoKey: await device("Leo's tablet", 'kid', leo.id), wallKey: await device('Kitchen wall', 'wall') };
}

test('upkeep: things and jobs, and what a wall or kid device sees of them', async () => {
  const t = await setup();
  try {
    const furnace = await t.req('/api/upkeep/things', 'POST', { name: 'Furnace', emoji: '🔥', areaId: 'ua-heating', room: 'Basement', brand: 'Acme', model: 'X1', serial: 'SN-123', priceCents: 450000, warrantyUntil: '2030-01-01', notes: 'Pilot on the left' });
    assert.equal(furnace.status, 201, JSON.stringify(furnace.json));
    const filter = await t.req('/api/upkeep/jobs', 'POST', { title: 'Change the furnace filter', thingId: furnace.json.id, every: 3, unit: 'month', startOn: t.today, usualCostCents: 2500, supplies: [{ name: 'Furnace filter 16x25x1' }], memberId: t.alex.id });
    assert.equal(filter.status, 201, JSON.stringify(filter.json));
    assert.deepEqual([filter.json.repeatKind, filter.json.nextDue, filter.json.status], ['after', t.today, 'due']);
    const smoke = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test the smoke alarms', every: 1, unit: 'month', startOn: addDays(t.today, 3), memberId: t.leo.id, chorePoints: 5 })).json;
    const hidden = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Check the safe', every: 1, unit: 'year', wallVisible: false })).json;

    assert.equal((await t.req('/api/upkeep/jobs', 'POST', { title: 'Gutters', repeatKind: 'on', onMonths: [] })).status, 400);
    assert.equal((await t.req('/api/upkeep/jobs', 'POST', { title: 'Oil', every: 6 })).status, 400, 'after needs a unit');
    assert.equal((await t.req('/api/upkeep/jobs', 'POST', { title: 'Mow', every: 1, unit: 'week', chorePoints: 5, memberId: t.alex.id })).status, 400, 'only a kid gets chores');

    const wallJobs = (await t.req('/api/upkeep/jobs', 'GET', undefined, t.wallKey)).json;
    assert.deepEqual(wallJobs.map((j: any) => j.title).sort(), ['Change the furnace filter', 'Test the smoke alarms'], 'the wall leaves out jobs not shown on it');
    const wallFilter = wallJobs.find((j: any) => j.id === filter.json.id);
    assert.deepEqual([wallFilter.usualCostCents, wallFilter.supplies, wallFilter.contactId], [null, [], null]);
    assert.deepEqual((await t.req('/api/upkeep/jobs', 'GET', undefined, t.leoKey)).json.map((j: any) => j.id), [smoke.id], "a kid's device: its kid's jobs");
    assert.equal((await t.req(`/api/upkeep/jobs/${hidden.id}`, 'GET', undefined, t.wallKey)).status, 404);

    const wallThing = (await t.req(`/api/upkeep/things/${furnace.json.id}`, 'GET', undefined, t.wallKey)).json;
    assert.deepEqual([wallThing.name, wallThing.room, wallThing.serial, wallThing.priceCents, wallThing.warrantyUntil, wallThing.notes, wallThing.brand], ['Furnace', 'Basement', null, null, null, null, null]);
    assert.equal((await t.req(`/api/upkeep/things/${furnace.json.id}`)).json.serial, 'SN-123');

    assert.equal((await t.req('/api/upkeep/things', 'POST', { name: 'Car' }, t.wallKey)).status, 403, 'walls only mark done');
    assert.equal((await t.req(`/api/upkeep/jobs/${smoke.id}`, 'PATCH', { title: 'x' }, t.leoKey)).status, 403);
    assert.equal((await t.req('/api/upkeep/log', 'GET', undefined, t.wallKey)).status, 403, 'a wall has no history');

    // Selling the furnace puts its jobs away; deleting it keeps them.
    assert.equal((await t.req(`/api/upkeep/things/${furnace.json.id}`, 'PATCH', { archived: true })).json.archived, true);
    assert.equal((await t.req(`/api/upkeep/jobs/${filter.json.id}`)).json.archived, true);
    assert.equal((await t.req(`/api/upkeep/things/${furnace.json.id}`, 'PATCH', { archived: false })).status, 200);
    assert.equal((await t.req(`/api/upkeep/things/${furnace.json.id}`, 'DELETE')).status, 200);
    const kept = (await t.req(`/api/upkeep/jobs/${filter.json.id}`)).json;
    assert.deepEqual([kept.thingId, kept.archived], [null, false]);
  } finally { await t.restore(); }
});

test('upkeep: Done moves the next due date, keeps history, and Undo puts it back', async () => {
  const t = await setup();
  try {
    assert.equal((await t.req('/api/webhooks', 'POST', { url: 'https://hooks.example.com/k', events: [] })).status, 201);
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Oil change', every: 6, unit: 'month', startOn: t.today })).json;
    const r = await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { costCents: 5400, reading: 48210, readingUnit: 'mi', notes: 'Synthetic' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.entry.costCents, r.json.entry.reading, r.json.entry.memberId, r.json.job.status], [5400, 48210, null, 'later']);
    assert.equal(r.json.job.lastDone.doneOn, t.today);
    assert.ok(r.json.job.nextDue > t.today);

    // A wall marks it done for someone, but costs and notes from it don't count.
    const wall = await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { memberId: t.leo.id, costCents: 100, notes: 'x' }, t.wallKey);
    assert.equal(wall.status, 200, JSON.stringify(wall.json));
    assert.deepEqual([wall.json.entry.memberId, wall.json.entry.costCents], [t.leo.id, null]);
    const stored = (await t.req('/api/upkeep/log')).json.find((e: any) => e.id === wall.json.entry.id);
    assert.deepEqual([stored.costCents, stored.notes], [null, null], 'not saved either');
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn: addDays(t.today, -30) }, t.wallKey)).status, 400, 'old days are for a parent');
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn: addDays(t.today, 1) })).status, 400);
    assert.equal((await t.req(`/api/upkeep/log/${wall.json.entry.id}`, 'DELETE', undefined, t.wallKey)).status, 200, 'Undo');

    await t.flush();
    const done = t.events().filter((e) => e.type === 'upkeep.done');
    assert.equal(done.length, 2);
    assert.deepEqual(Object.keys(done[0].data).sort(), ['doneOn', 'id', 'jobId', 'memberId', 'thingId', 'title'], 'no cost, reading or notes');

    // History: costs stay on a parent's device; a parent fixes a Done.
    const log = (await t.req(`/api/upkeep/log?job=${job.id}`)).json;
    assert.deepEqual(log.map((e: any) => e.costCents), [5400]);
    assert.equal((await t.req(`/api/upkeep/log/${log[0].id}`, 'PATCH', { costCents: 5900 })).json.costCents, 5900);
    assert.equal((await t.req(`/api/upkeep/log?q=synth`)).json.length, 1, 'search reads notes');
    assert.equal((await t.req(`/api/upkeep/log/${log[0].id}`, 'DELETE')).status, 200);
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`)).json.nextDue, t.today, 'back to due');

    // Delete the job: what was done stays.
    await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', {});
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`, 'DELETE')).status, 200);
    const left = (await t.req('/api/upkeep/log')).json;
    assert.deepEqual([left.length, left[0].jobId, left[0].title], [1, null, 'Oil change']);
  } finally { await t.restore(); }
});

test('upkeep: snooze and skip', async () => {
  const t = await setup();
  try {
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Rotate the tires', every: 6, unit: 'month', startOn: t.today })).json;
    const later = addDays(t.today, 5);
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}/snooze`, 'POST', { until: later })).json.nextDue, later);
    const skipped = (await t.req(`/api/upkeep/jobs/${job.id}/skip`, 'POST')).json;
    assert.deepEqual([skipped.skippedUntil, skipped.snoozedUntil], [t.today, null]);
    assert.ok(skipped.nextDue > addDays(t.today, 150));
    const once = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Fix the window', repeatKind: 'once', dueOn: t.today })).json;
    assert.equal((await t.req(`/api/upkeep/jobs/${once.id}/skip`, 'POST')).status, 400);
    const done = (await t.req(`/api/upkeep/jobs/${once.id}/done`, 'POST', {})).json;
    assert.deepEqual([done.job.nextDue, done.job.status], [null, 'done']);
  } finally { await t.restore(); }
});

test("upkeep: a kid's job becomes a chore; ticking it logs the job, and undoing takes it back", async () => {
  const t = await setup();
  try {
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test the smoke alarms', emoji: '🚨', every: 1, unit: 'month', startOn: t.today, memberId: t.leo.id, chorePoints: 5 })).json;
    const nine = new Date(`${t.today}T09:30:00Z`);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    const chores = (await t.req('/api/chores')).json.filter((c: any) => c.title === 'Test the smoke alarms');
    assert.equal(chores.length, 1, 'once');
    assert.deepEqual([chores[0].memberId, chores[0].points, chores[0].dueDate, chores[0].emoji], [t.leo.id, 5, t.today, '🚨']);
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId, chores[0].id);

    const tick = await t.req(`/api/chores/${chores[0].id}/complete`, 'POST', { date: t.today }, t.leoKey);
    assert.equal(tick.status, 200, JSON.stringify(tick.json));
    const after = (await t.req(`/api/upkeep/jobs/${job.id}`)).json;
    assert.deepEqual([after.lastDone.doneOn, after.lastDone.memberId, after.status], [t.today, t.leo.id, 'later']);
    assert.equal((await t.req('/api/upkeep/log', 'GET', undefined, t.leoKey)).json.length, 1, 'Leo sees his own history');

    assert.equal((await t.req(`/api/chores/${chores[0].id}/complete?date=${t.today}`, 'DELETE', undefined, t.leoKey)).status, 200);
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`)).json.lastDone, null);
  } finally { await t.restore(); }
});

test('away upkeep: defer a child chore before its claim, preserving supplies and household notices', async () => {
  const t = await setup();
  try {
    const list = (await t.req('/api/lists', 'POST', { name: 'Hardware store', kind: 'shopping', catalog: 'shopping' })).json;
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test the smoke alarms', every: 1, unit: 'month', startOn: '2026-11-17', memberId: t.leo.id, chorePoints: 5, supplies: [{ name: 'Batteries' }], suppliesListId: list.id })).json;
    assert.ok(job.id);
    const draft = { label: 'Family visit', tripId: null, people: [{ memberId: t.leo.id, startDate: '2026-11-17', endDate: '2026-11-18', leaveDayAway: true, returnDayAway: true }], handoffs: [], keepDue: [] };
    const preview = await t.req('/api/away/preview', 'POST', draft);
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.equal((await t.req('/api/away', 'POST', { ...draft, token: preview.json.token })).status, 201);
    await runUpkeep(t.env, t.env.DB, new Date('2026-11-17T09:30:00Z'), 'UTC', t.ctx);
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId, null);
    assert.equal((await t.env.DB.prepare("SELECT key FROM upkeep_sent WHERE key LIKE 'upkeep:chore:%'").all()).results.length, 0, 'deferral must not consume the handout claim');
    assert.equal((await t.req(`/api/lists/${list.id}`)).json.items.filter((i: any) => i.title === 'Batteries').length, 1, 'supplies continue');
    const notes = (await t.env.DB.prepare("SELECT member_ids FROM notifications WHERE kind = 'upkeep'").all<{ member_ids: string }>()).results;
    assert.ok(notes.length > 0, 'household upkeep awareness continues');
    assert.ok(notes.some(n => JSON.parse(n.member_ids).includes(t.alex.id)));
    assert.ok(notes.every(n => !JSON.parse(n.member_ids).includes(t.leo.id)), 'away child is not nudged about home upkeep');
    await runUpkeep(t.env, t.env.DB, new Date('2026-11-19T09:30:00Z'), 'UTC', t.ctx);
    await runUpkeep(t.env, t.env.DB, new Date('2026-11-19T09:31:00Z'), 'UTC', t.ctx);
    const chores = (await t.req('/api/chores')).json.filter((c: any) => c.title === 'Test the smoke alarms');
    assert.equal(chores.length, 1, 'return creates one chore, not duplicates or a backlog');
    assert.equal(chores[0].dueDate, '2026-11-19');
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}`)).json.nextDue, '2026-11-17', 'maintenance due date never moved');
  } finally { await t.restore(); }
});

test('upkeep: supplies go on the shopping list once, without doubling up', async () => {
  const t = await setup();
  try {
    const list = (await t.req('/api/lists', 'POST', { name: 'Hardware store', kind: 'shopping', catalog: 'shopping' })).json;
    await t.req(`/api/lists/${list.id}/items`, 'POST', { title: '9V batteries' });
    await t.req('/api/upkeep/jobs', 'POST', { title: 'Smoke alarm batteries', every: 1, unit: 'year', startOn: addDays(t.today, 5), suppliesDays: 7, suppliesListId: list.id, supplies: [{ name: '9V batteries' }, { name: 'Light bulbs' }] });
    await t.req('/api/upkeep/jobs', 'POST', { title: 'Far off', every: 1, unit: 'year', startOn: addDays(t.today, 60), suppliesListId: list.id, supplies: [{ name: 'Gutter guard' }] });
    const nine = new Date(`${t.today}T09:30:00Z`);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    const items = (await t.env.DB.prepare('SELECT title, notes FROM list_items WHERE list_id = ? ORDER BY sort').bind(list.id).all<{ title: string; notes: string | null }>()).results.map((r) => ({ ...r }));
    assert.deepEqual(items, [{ title: '9V batteries', notes: null }, { title: 'Light bulbs', notes: 'For Smoke alarm batteries' }]);
  } finally { await t.restore(); }
});

test('upkeep: morning notes go out once each, from 9 AM, to the right people', async () => {
  const t = await setup();
  try {
    assert.equal((await t.req('/api/webhooks', 'POST', { url: 'https://hooks.example.com/k', events: ['upkeep.due'] })).status, 201);
    await t.req('/api/upkeep/jobs', 'POST', { title: 'Flush the water heater', emoji: '🚿', every: 1, unit: 'year', startOn: addDays(t.today, 3), memberId: t.alex.id });
    await t.req('/api/upkeep/jobs', 'POST', { title: 'Clean the gutters', every: 6, unit: 'month', startOn: addDays(t.today, -20) });
    await t.req('/api/upkeep/things', 'POST', { name: 'Dishwasher', warrantyUntil: addDays(t.today, 10) });
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T08:30:00Z`), 'UTC');
    const feed = () => t.env.DB.prepare("SELECT title, member_ids FROM notifications WHERE kind = 'upkeep' ORDER BY title").all<{ title: string; member_ids: string }>();
    assert.equal((await feed()).results.length, 0, 'not before 9');
    const nine = new Date(`${t.today}T09:01:00Z`);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    await runUpkeep(t.env, t.env.DB, nine, 'UTC', t.ctx);
    const rows = (await feed()).results;
    assert.equal(rows.length, 3, rows.map((r) => r.title).join(' | '));
    assert.ok(rows.some((r) => r.title === '🔧 Clean the gutters is 20 days late'));
    assert.ok(rows.some((r) => r.title.startsWith('🚿 Flush the water heater is due ')));
    assert.ok(rows.some((r) => r.title.startsWith('🧾 The warranty on Dishwasher ends ')));
    await t.flush();
    assert.equal(t.events().filter((e) => e.type === 'upkeep.due').length, 2);
  } finally { await t.restore(); }
});

test('upkeep: files are for parents, and walls never get them', async () => {
  const t = await setup();
  try {
    const thing = (await t.req('/api/upkeep/things', 'POST', { name: 'Fridge' })).json;
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const up = await t.raw(`/api/upkeep/files?thing=${thing.id}`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('Receipt – May.png') } });
    assert.equal(up.status, 201);
    const file = (await up.json()) as any;
    assert.deepEqual([file.name, file.bytes], ['Receipt – May.png', 7]);
    assert.equal((await t.req(`/api/upkeep/things/${thing.id}`)).json.files.length, 1);
    const got = await t.raw(`/api/upkeep/files/${file.id}`, { method: 'GET' });
    assert.equal(got.status, 200);
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), png);
    assert.equal((await t.raw(`/api/upkeep/files/${file.id}`, { method: 'GET' }, t.wallKey)).status, 403);
    assert.equal((await t.raw(`/api/upkeep/files?thing=${thing.id}`, { method: 'POST', body: png, headers: { 'Content-Type': 'text/html' } })).status, 400);
    const token = (await t.req('/api/media-token')).json.token;
    const viaToken = await app_get(t, `/api/upkeep/files/${file.id}?key=${token}`);
    assert.equal(viaToken, 200, "a parent's media token opens it in an <img>");
    assert.equal((await t.req(`/api/upkeep/files/${file.id}`, 'DELETE')).status, 200);
    t.env.STORAGE_LIMIT_BYTES = '10'; // the host's limit counts photos and upkeep files together
    const post = () => t.raw(`/api/upkeep/files?thing=${thing.id}`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
    assert.equal((await post()).status, 201);
    const full = await post();
    assert.equal(full.status, 409);
    assert.equal(((await full.json()) as any).error, 'Storage is full — delete some photos or files first');
  } finally { await t.restore(); }
});
async function app_get(t: Awaited<ReturnType<typeof setup>>, p: string) {
  const res = await createApp().request(p, { method: 'GET' }, t.env);
  return res.status;
}

test('upkeep: Undo belongs to the creating device, not the credited person', async () => {
  const t = await setup();
  try {
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Filter', every: 1, unit: 'month', memberId: t.leo.id })).json;
    const parent = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { memberId: t.leo.id, costCents: 2500 })).json.entry;
    const file = await t.raw(`/api/upkeep/files?entry=${parent.id}`, { method: 'POST', body: new Uint8Array([1]), headers: { 'Content-Type': 'application/pdf' } });
    assert.equal(file.status, 201);
    for (const key of [t.wallKey, t.leoKey]) assert.equal((await t.req(`/api/upkeep/log/${parent.id}`, 'DELETE', undefined, key)).status, 403);
    assert.equal((await t.req('/api/upkeep/log')).json[0].files.length, 1);
    const wall = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { memberId: t.leo.id }, t.wallKey)).json.entry;
    assert.equal((await t.req(`/api/upkeep/log/${wall.id}`, 'DELETE', undefined, t.leoKey)).status, 403);
    assert.equal((await t.req(`/api/upkeep/log/${wall.id}`, 'DELETE', undefined, t.wallKey)).status, 200);
  } finally { await t.restore(); }
});

test('upkeep: Done completes the handed chore once and Undo removes its points', async () => {
  const t = await setup();
  try {
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
    const chore = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
    const done = await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', {}, t.leoKey);
    assert.equal(done.status, 200);
    assert.equal((await t.env.DB.prepare('SELECT points_awarded FROM chore_completions WHERE chore_id = ?').bind(chore).first<{ points_awarded: number }>())?.points_awarded, 5);
    await t.req(`/api/chores/${chore}/complete`, 'POST', { date: t.today }, t.leoKey);
    assert.equal((await t.req('/api/upkeep/log')).json.length, 1);
    assert.equal((await t.req(`/api/upkeep/log/${done.json.entry.id}`, 'DELETE', undefined, t.leoKey)).status, 200);
    assert.equal((await t.env.DB.prepare('SELECT count(*) AS n FROM chore_completions WHERE chore_id = ?').bind(chore).first<{ n: number }>())?.n, 0);
  } finally { await t.restore(); }
});

test('upkeep: Done respects approval and retains the requested completion day', async () => {
  const t = await setup();
  try {
    await t.req(`/api/members/${t.leo.id}`, 'PATCH', { needsApproval: true });
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
    const chore = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
    const doneOn = addDays(t.today, -1);
    const pending = await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn }, t.leoKey);
    assert.equal(pending.status, 200);
    assert.equal(pending.json.pending, true);
    assert.equal(pending.json.entry, null);
    assert.equal((await t.req('/api/upkeep/log')).json.length, 0);
    assert.equal((await t.req(`/api/chores/${chore}/approve`, 'POST', { date: t.today })).status, 200);
    const entry = (await t.req('/api/upkeep/log')).json[0];
    assert.equal(entry.doneOn, doneOn);
    await t.req(`/api/chores/${chore}/complete?date=${t.today}`, 'DELETE', undefined, t.leoKey);
    assert.equal((await t.req('/api/upkeep/log')).json.length, 0, 'chore Undo uses the chore occurrence, not the upkeep completion day');
  } finally { await t.restore(); }
});

test('upkeep: recurring calendar visits and snooze/skip survive Undo', async () => {
  const t = await setup();
  try {
    const calendar = (await t.req('/api/calendars', 'POST', { name: 'Home', kind: 'local' })).json;
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Service', every: 6, unit: 'month' })).json;
    const booked = (await t.req(`/api/upkeep/jobs/${job.id}/calendar`, 'POST', { calendarId: calendar.id })).json;
    for (const action of ['snooze', 'skip']) {
      const before = (await t.req(`/api/upkeep/jobs/${job.id}/${action}`, 'POST', action === 'snooze' ? { until: addDays(t.today, 7) } : undefined)).json;
      const done = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', {})).json;
      assert.equal(done.job.calendarEventId, null);
      await t.req(`/api/upkeep/log/${done.entry.id}`, 'DELETE');
      const restored = (await t.req(`/api/upkeep/jobs/${job.id}`)).json;
      assert.deepEqual([restored.nextDue, restored.snoozedUntil, restored.skippedUntil, restored.calendarEventId], [before.nextDue, before.snoozedUntil, before.skippedUntil, booked.calendarEventId]);
    }
    const done = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', {})).json;
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}/calendar`, 'POST', { date: done.job.nextDue, calendarId: calendar.id })).status, 200);
    assert.equal((await t.req(`/api/events/${booked.calendarEventId}`)).status, 200, 'the old visit stays on the calendar');
  } finally { await t.restore(); }
});

test('upkeep: rejection discards the pending day before a parent logs the work', async () => {
  const t = await setup();
  try {
    await t.req(`/api/members/${t.leo.id}`, 'PATCH', { needsApproval: true });
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
    const chore = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
    await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn: addDays(t.today, -1) }, t.leoKey);
    assert.equal((await t.req(`/api/chores/${chore}/reject`, 'POST', { date: t.today })).status, 200);
    const done = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { costCents: 2500 })).json;
    assert.deepEqual([done.entry.doneOn, done.entry.costCents], [t.today, 2500]);
  } finally { await t.restore(); }
});

test('upkeep: completion replays preserve pending details; changed details still save', async () => {
  const t = await setup();
  try {
    await t.req(`/api/members/${t.leo.id}`, 'PATCH', { needsApproval: true });
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test the smoke alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
    const choreId = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
    const doneOn = addDays(t.today, -1);
    const done = () => t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn }, t.leoKey);
    for (const r of await Promise.all([done(), done(), done()])) assert.equal(r.json.pending, true);
    const pending = t.db.prepare('SELECT * FROM upkeep_pending WHERE chore_id = ?').bind(choreId).first();
    assert.equal((await t.req(`/api/chores/${choreId}/complete`, 'POST', { date: t.today }, t.leoKey)).json.pending, true);
    assert.deepEqual(t.db.prepare('SELECT * FROM upkeep_pending WHERE chore_id = ?').bind(choreId).first(), pending, 'a plain retry preserves the actual upkeep day');
    assert.equal((await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { doneOn: t.today }, t.leoKey)).json.pending, true);
    const details = t.db.prepare('SELECT input FROM upkeep_pending WHERE chore_id = ?').bind(choreId).first<{ input: string }>()!;
    assert.equal(JSON.parse(details.input).doneOn, t.today, 'an explicit change still saves');
    assert.equal((await t.req(`/api/chores/${choreId}/approve`, 'POST', { date: t.today })).status, 200);
    const log = t.db.prepare('SELECT * FROM upkeep_log WHERE chore_id = ?').bind(choreId).all();
    assert.equal(log.results.length, 1);
    assert.deepEqual((await t.req(`/api/chores/${choreId}/complete`, 'POST', { date: t.today }, t.leoKey)).json, { ok: true, pending: false });
    assert.deepEqual(t.db.prepare('SELECT * FROM upkeep_log WHERE chore_id = ?').bind(choreId).all(), log);
  } finally { await t.restore(); }
});

test('upkeep: post-save failure recovers its log without overwriting edits or resurrecting deletion', async () => {
  const t = await setup();
  try {
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test smoke alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
    await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
    const id = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
    const tick = () => t.req(`/api/chores/${id}/complete`, 'POST', { date: t.today }, t.leoKey);
    const prepare = t.db.prepare.bind(t.db);
    t.db.prepare = sql => {
      if (sql.startsWith('SELECT upkeep_logged')) throw new Error('injected log failure');
      return prepare(sql);
    };
    assert.equal((await tick()).status, 500);
    t.db.prepare = prepare;
    assert.equal((await tick()).status, 200);
    prepare('UPDATE upkeep_log SET notes = ? WHERE chore_id = ?').bind('Checked by Alex', id).run();
    await tick();
    assert.equal(prepare('SELECT notes FROM upkeep_log WHERE chore_id = ?').bind(id).first<{ notes: string }>()!.notes, 'Checked by Alex');
    prepare('DELETE FROM upkeep_log WHERE chore_id = ?').bind(id).run();
    await tick();
    assert.equal(prepare('SELECT COUNT(*) AS n FROM upkeep_log WHERE chore_id = ?').bind(id).first<{ n: number }>()!.n, 0);
  } finally { await t.restore(); }
});

test('upkeep: restoring a thing preserves individually archived jobs and their backup', async () => {
  const t = await setup();
  try {
    const thing = (await t.req('/api/upkeep/things', 'POST', { name: 'Furnace' })).json;
    const make = async (title: string, archived: boolean) => (await t.req('/api/upkeep/jobs', 'POST', { title, every: 1, unit: 'year', thingId: thing.id, archived })).json;
    const retired = await make('Old filter', true), active = await make('New filter', false);
    await t.req(`/api/upkeep/things/${thing.id}`, 'PATCH', { archived: true });
    assert.equal((await t.req('/api/upkeep/jobs')).json.length, 0);
    const exported = (await t.req('/api/export')).json.upkeepJobs;
    assert.equal(exported.find((j: any) => j.id === active.id).archived, false, 'export saves the job state separately from its thing');
    await t.req(`/api/upkeep/things/${thing.id}`, 'PATCH', { archived: false });
    assert.equal((await t.req(`/api/upkeep/jobs/${retired.id}`)).json.archived, true);
    assert.equal((await t.req(`/api/upkeep/jobs/${active.id}`)).json.archived, false);
  } finally { await t.restore(); }
});

test('upkeep: Undo preserves changes and bookings made after completion', async () => {
  const t = await setup();
  try {
    const calendar = (await t.req('/api/calendars', 'POST', { name: 'Home', kind: 'local' })).json;
    const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Service', every: 6, unit: 'month' })).json;
    await t.req(`/api/upkeep/jobs/${job.id}/snooze`, 'POST', { until: addDays(t.today, 7) });
    const done = (await t.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', {})).json;
    const visit = (await t.req(`/api/upkeep/jobs/${job.id}/calendar`, 'POST', { calendarId: calendar.id })).json;
    const later = addDays(t.today, 30);
    await t.req(`/api/upkeep/jobs/${job.id}/snooze`, 'POST', { until: later });
    // A later edit must survive even when the clock reports the same millisecond.
    await t.env.DB.prepare('UPDATE upkeep_jobs SET updated_at = ? WHERE id = ?').bind(done.entry.createdAt, job.id).run();
    await t.req(`/api/upkeep/log/${done.entry.id}`, 'DELETE');
    const kept = (await t.req(`/api/upkeep/jobs/${job.id}`)).json;
    assert.deepEqual([kept.snoozedUntil, kept.calendarEventId], [later, visit.calendarEventId]);
  } finally { await t.restore(); }
});

test('upkeep: starter jobs still work after an area is deleted', async () => {
  const t = await setup();
  try {
    await t.req('/api/upkeep/areas/ua-heating', 'DELETE');
    const added = await t.req('/api/upkeep/starters', 'POST', { keys: ['hvac-filter', 'gutters'] });
    assert.equal(added.status, 201);
    assert.equal(added.json.length, 2);
    assert.equal(added.json.find((j: any) => j.libraryKey === 'hvac-filter').areaId, null);
    assert.equal((await t.req('/api/upkeep/starters', 'POST', { keys: ['hvac-filter', 'gutters'] })).json.length, 0);
  } finally { await t.restore(); }
});

test('upkeep: starters are offered once, in order', async () => {
  const t = await setup();
  try {
    const starters = (await t.req('/api/upkeep/starters')).json;
    assert.ok(starters.length >= 10);
    const added = await t.req('/api/upkeep/starters', 'POST', { keys: ['hvac-filter', 'gutters', 'nope'] });
    assert.equal(added.status, 201);
    assert.deepEqual(added.json.map((j: any) => j.libraryKey).sort(), ['gutters', 'hvac-filter']);
    const gutters = added.json.find((j: any) => j.libraryKey === 'gutters');
    assert.deepEqual([gutters.repeatKind, gutters.onMonths, gutters.onDay], ['on', [4, 10], 15]);
    assert.deepEqual(added.json.find((j: any) => j.libraryKey === 'hvac-filter').supplies, [{ name: 'Furnace filter' }]);
    assert.equal((await t.req('/api/upkeep/starters')).json.length, starters.length - 2);
    assert.equal((await t.req('/api/upkeep/starters', 'POST', { keys: ['gutters'] })).json.length, 0, 'not twice');
  } finally { await t.restore(); }
});

test('upkeep: turned off, every route answers 404 and nothing goes out', async () => {
  const t = await setup();
  try {
    await t.req('/api/upkeep/jobs', 'POST', { title: 'Clean the gutters', every: 6, unit: 'month', startOn: addDays(t.today, -20) });
    const features = (await t.req('/api/settings')).json.features;
    assert.equal(features.upkeep, true, 'on by default');
    assert.equal((await t.req('/api/settings', 'PATCH', { features: { ...features, upkeep: false } })).status, 200);
    assert.equal((await t.req('/api/upkeep/jobs')).status, 404);
    assert.equal((await t.req('/api/upkeep/things')).status, 404);
    const { runNotifications } = await import('../src/notify.ts');
    await runNotifications(t.env, new Date(`${t.today}T09:30:00Z`));
    assert.equal((await t.env.DB.prepare("SELECT count(*) AS n FROM notifications WHERE kind = 'upkeep'").first<{ n: number }>())!.n, 0);
  } finally { await t.restore(); }
});

test('upkeep: the export and the photo backup zip bring it all back', async () => {
  const a = await setup();
  let file: any, zip: Uint8Array;
  try {
    const thing = (await a.req('/api/upkeep/things', 'POST', { name: 'Fridge', areaId: 'ua-kitchen', serial: 'F-9' })).json;
    const job = (await a.req('/api/upkeep/jobs', 'POST', { title: 'Change the water filter', thingId: thing.id, every: 6, unit: 'month', startOn: a.today, memberId: a.alex.id, supplies: [{ name: 'Water filter' }] })).json;
    const done = (await a.req(`/api/upkeep/jobs/${job.id}/done`, 'POST', { costCents: 3999, notes: 'Model WF-2' })).json;
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
    assert.equal((await a.raw(`/api/upkeep/files?entry=${done.entry.id}`, { method: 'POST', body: png, headers: { 'Content-Type': 'image/png', 'X-File-Name': 'receipt.png' } })).status, 201);
    file = (await a.req('/api/export')).json;
    assert.deepEqual([file.upkeepThings.length, file.upkeepJobs.length, file.upkeepLog.length, file.upkeepAreas.length], [1, 1, 1, 7]);
    assert.equal('files' in file.upkeepLog[0], false, 'files stay in the zip');
    zip = new Uint8Array(await (await a.raw('/api/photos/export.zip', { method: 'GET' })).arrayBuffer());
  } finally { await a.restore(); }

  const b = await setup();
  try {
    const imported = await b.req('/api/import', 'POST', file);
    assert.equal(imported.status, 200, JSON.stringify(imported.json));
    assert.equal(imported.json.imported.upkeep, 3);
    const [job] = (await b.req('/api/upkeep/jobs')).json;
    assert.deepEqual([job.title, job.supplies, job.lastDone?.doneOn, job.memberId], ['Change the water filter', [{ name: 'Water filter' }], b.today, file.upkeepJobs[0].memberId], 'members come with the file');
    const back = await b.raw('/api/photos/import', { method: 'POST', body: zip! as Uint8Array<ArrayBuffer>, headers: { 'Content-Type': 'application/zip' } });
    assert.deepEqual(await back.json(), { imported: 0, skipped: 0, upkeepFiles: 1 });
    const [entry] = (await b.req('/api/upkeep/log')).json;
    assert.deepEqual([entry.costCents, entry.notes, entry.files.map((f: any) => f.name)], [3999, 'Model WF-2', ['receipt.png']]);
  } finally { await b.restore(); }
});

for (const origin of ['before migration', 'old SQL after migration', 'import'] as const) {
  test(`upkeep approval: pending completion from ${origin} logs upkeep and school once`, async () => {
    const t = await setup({ beforeProgress: origin === 'before migration' });
    try {
      const features = (await t.req('/api/settings')).json.features;
      await t.req('/api/settings', 'PATCH', { features: { ...features, school: true } });
      await t.req(`/api/school/kids/${t.leo.id}`, 'PUT', { mode: 'home' });
      const job = (await t.req('/api/upkeep/jobs', 'POST', { title: 'Test smoke alarms', every: 1, unit: 'month', memberId: t.leo.id, chorePoints: 5 })).json;
      await runUpkeep(t.env, t.env.DB, new Date(`${t.today}T09:30:00Z`), 'UTC', t.ctx);
      const choreId = (await t.req(`/api/upkeep/jobs/${job.id}`)).json.handedChoreId;
      assert.equal((await t.req(`/api/chores/${choreId}`, 'PATCH', { schoolSubjectId: 'ss-reading' })).status, 200);
      // Deliberately omit progress columns, exactly as an older writer does.
      t.db.prepare("INSERT INTO chore_completions (id, chore_id, date, member_id, completed_at, points_awarded, status) VALUES (?,?,?,?,?,0,'pending')")
        .bind(crypto.randomUUID(), choreId, t.today, t.leo.id, new Date().toISOString()).run();
      if (origin === 'before migration') applyMigrations(t.db, MIGRATIONS_DIR);
      if (origin === 'import') {
        const file = (await t.req('/api/export')).json;
        t.db.prepare('DELETE FROM chore_completions WHERE chore_id = ?').bind(choreId).run();
        assert.equal((await t.req('/api/import', 'POST', file)).status, 200);
      }
      const progress = () => t.db.prepare('SELECT upkeep_logged, school_logged FROM chore_completions WHERE chore_id = ?').bind(choreId).first<{ upkeep_logged: number; school_logged: number }>();
      assert.deepEqual({ ...progress() }, { upkeep_logged: 1, school_logged: 1 });
      const approve = () => t.req(`/api/chores/${choreId}/approve`, 'POST', { date: t.today });
      assert.equal((await approve()).status, 200);
      const counts = () => ['upkeep_log', 'school_logs'].map(table => t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE chore_id = ?`).bind(choreId).first<{ n: number }>()!.n);
      assert.deepEqual(counts(), [1, 1]);
      assert.equal((await approve()).status, 404);
      const replay = () => t.req(`/api/chores/${choreId}/complete`, 'POST', { date: t.today }, t.leoKey);
      assert.equal((await replay()).status, 200);
      assert.deepEqual(counts(), [1, 1]);
      t.db.prepare("UPDATE upkeep_log SET notes = 'Checked by Alex' WHERE chore_id = ?").bind(choreId).run();
      t.db.prepare('UPDATE school_logs SET minutes = 99 WHERE chore_id = ?').bind(choreId).run();
      await replay();
      assert.equal(t.db.prepare('SELECT notes FROM upkeep_log WHERE chore_id = ?').bind(choreId).first<{ notes: string }>()!.notes, 'Checked by Alex');
      assert.equal(t.db.prepare('SELECT minutes FROM school_logs WHERE chore_id = ?').bind(choreId).first<{ minutes: number }>()!.minutes, 99);
      for (const table of ['upkeep_log', 'school_logs']) t.db.prepare(`DELETE FROM ${table} WHERE chore_id = ?`).bind(choreId).run();
      await replay();
      assert.deepEqual(counts(), [0, 0]);
    } finally { await t.restore(); }
  });
}
