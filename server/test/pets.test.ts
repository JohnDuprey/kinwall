import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { validOwner } from '../src/auth.ts';
import { runNotifications } from '../src/notify.ts';
import type { Env } from '../src/env.ts';

async function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: 'kw_fake_pets_admin', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { Authorization: 'Bearer kw_fake_pets_admin', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    return { status: res.status, json: await res.json() as any };
  };
  const ok = async (method: string, path: string, body?: unknown) => {
    const r = await req(method, path, body);
    assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };
  const alex = await ok('POST', '/api/members', { name: 'Alex', color: '#123456', grownUp: true });
  const maya = await ok('POST', '/api/members', { name: 'Maya', color: '#654321' });
  const pet = await ok('POST', '/api/members', { name: 'Mochi', color: '#d79954', avatar: '🐈', kind: 'pet', petType: 'cat', caregiverIds: [alex.id] });
  return { db, env, app, req, ok, alex, maya, pet };
}

test('pets: identity is separate from human roles and cannot be converted', async () => {
  const f = await fixture();
  assert.equal(f.alex.kind, 'person');
  assert.equal(f.pet.kind, 'pet');
  assert.equal(f.pet.petType, 'cat');
  assert.deepEqual(f.pet.caregiverIds, [f.alex.id]);
  assert.equal((await f.req('PATCH', `/api/members/${f.pet.id}`, { kind: 'person' })).status, 400);
  assert.equal((await f.req('PATCH', `/api/members/${f.maya.id}`, { kind: 'pet', petType: 'dog', caregiverIds: [f.alex.id] })).status, 400);
  assert.equal((await f.req('PATCH', `/api/members/${f.pet.id}`, { grownUp: true })).status, 400);
  assert.equal((await f.req('POST', '/api/members', { name: 'Pet', color: '#123456', kind: 'pet', petType: 'dog', caregiverIds: [f.maya.id] })).status, 400);
  // Every caregiver must be a grown-up, so a kid among them is named as the problem, not "at least one".
  const withKid = await f.req('POST', '/api/members', { name: 'Pet', color: '#123456', kind: 'pet', petType: 'dog', caregiverIds: [f.alex.id, f.maya.id] });
  assert.equal(withKid.status, 400);
  assert.equal(withKid.json.error, 'Only grown-ups in your family can care for a pet.');
  assert.equal((await f.req('POST', '/api/members', { name: 'Pet', color: '#123456', kind: 'pet', petType: 'dog', caregiverIds: [] })).json.error, 'Choose at least one grown-up in your family to care for this pet.');
  for (const scope of ['display', 'admin', 'app'] as const) assert.equal(await validOwner(f.db, f.pet.id, scope), null);
});

test('pets: cannot earn points, redeem rewards, vote, own chores or get Free time', async () => {
  const f = await fixture();
  for (const [path, body] of [
    ['/api/points/awards', { memberId: f.pet.id, points: 5 }],
    ['/api/chores', { title: 'Pet as actor', memberId: f.pet.id, points: 1 }],
    [`/api/routine-mode/${f.pet.id}`, { enabled: true }],
  ] as const) assert.ok((await f.req(path.includes('routine-mode') ? 'PUT' : 'POST', path, body)).status >= 400, path);
  assert.equal((await f.ok('GET', '/api/leaderboard')).some((m: any) => m.memberId === f.pet.id), false);
  const chore = await f.ok('POST', '/api/chores', { title: 'Feed the cats', points: 3, dueDate: '2026-12-21' });
  assert.ok((await f.req('POST', `/api/chores/${chore.id}/complete`, { date: '2026-12-21', memberId: f.pet.id })).status >= 400);
});

test('pets: one care chore covers two pets with one human completion', async () => {
  const f = await fixture();
  const other = await f.ok('POST', '/api/members', { name: 'Pippin', color: '#b388eb', kind: 'pet', petType: 'cat', caregiverIds: [f.alex.id] });
  const chore = await f.ok('POST', '/api/chores', { title: 'Feed the cats', memberId: f.maya.id, petIds: [f.pet.id, other.id], dueDate: '2026-12-21', points: 3 });
  assert.deepEqual(chore.petIds, [f.pet.id, other.id]);
  assert.ok((await f.req('PATCH', `/api/chores/${chore.id}`, { petIds: [f.maya.id] })).status >= 400);
  await f.ok('POST', `/api/chores/${chore.id}/complete`, { date: '2026-12-21', memberId: f.maya.id });
  const day = await f.ok('GET', '/api/chores/day?date=2026-12-21');
  const care = day.find((c: any) => c.id === chore.id);
  assert.deepEqual(care.petIds, [f.pet.id, other.id]);
  assert.equal(care.completedBy, f.maya.id);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM chore_completions WHERE chore_id = ?').bind(chore.id).first<{n:number}>())?.n, 1);
});

test('pets: medicines keep encrypted data and reject wake schedules', async () => {
  const f = await fixture();
  await f.ok('PATCH', '/api/settings', { medications: true });
  const med = await f.ok('POST', '/api/medications', { memberId: f.pet.id, name: 'Vet medicine', dose: 'As prescribed', times: ['08:00', '20:00'] });
  assert.equal(med.memberId, f.pet.id);
  assert.ok((await f.req('PATCH', `/api/medications/${med.id}`, { times: [{ wake: true, latest: '12:00' }] })).status >= 400);
  const raw = await f.db.prepare('SELECT data FROM medications WHERE id = ?').bind(med.id).first<{ data: string }>();
  assert.ok(!raw?.data.includes('Vet medicine'));
});


test('pets: care views share chore and upkeep identity without exposing medical records', async () => {
  const f = await fixture();
  const other = await f.ok('POST', '/api/members', { name: 'Pippin', color: '#123456', kind: 'pet', petType: 'cat', caregiverIds: [f.alex.id] });
  const petIds = [f.pet.id, other.id];
  const chore = await f.ok('POST', '/api/chores', { title: 'Feed the cats', memberId: f.maya.id, petIds, dueDate: '2026-12-21', points: 3 });
  await f.ok('POST', `/api/chores/${chore.id}/complete`, { date: '2026-12-21', memberId: f.maya.id });
  const job = await f.ok('POST', '/api/upkeep/jobs', { title: 'Clean the cat area', petIds, memberId: f.alex.id, repeatKind: 'after', every: 1, unit: 'week', startOn: '2026-12-21' });
  assert.deepEqual(job.petIds, petIds);
  await f.ok('POST', `/api/upkeep/jobs/${job.id}/done`, { doneOn: '2026-12-21', memberId: f.alex.id });
  for (const id of petIds) {
    const care = await f.ok('GET', `/api/pets/${id}/care?date=2026-12-21`);
    assert.equal(care.chores.filter((c: any) => c.id === chore.id).length, 1);
    assert.equal(care.chores[0].completedBy, f.maya.id);
    assert.equal(care.history.filter((h: any) => h.title === job.title).length, 1);
    assert.equal('medications' in care, false);
    assert.equal('notes' in care.history[0], false);
  }
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM upkeep_log WHERE job_id = ?').bind(job.id).first<{ n: number }>())?.n, 1);
});

test('pets: editable starters are opt-in and idempotent per pet', async () => {
  const f = await fixture();
  assert.equal((await f.ok('GET', '/api/chores')).length, 0);
  const suggestions = await f.ok('GET', `/api/pets/${f.pet.id}/starters`);
  const tasks = [{ ...suggestions[0], title: 'Breakfast for Mochi', dueTime: '07:30', memberId: f.maya.id, points: 2 }];
  assert.equal((await f.ok('POST', `/api/pets/${f.pet.id}/starters`, { tasks })).added, 1);
  assert.equal((await f.ok('POST', `/api/pets/${f.pet.id}/starters`, { tasks })).added, 0);
  const chores = await f.ok('GET', '/api/chores');
  assert.equal(chores.length, 1);
  assert.equal(chores[0].title, 'Breakfast for Mochi');
  assert.deepEqual(chores[0].petIds, [f.pet.id]);
  assert.equal(chores[0].memberId, f.maya.id);
});

test('pets: exports preserve kind, caregivers and multiple subjects; imports reject pet actors and conversion', async () => {
  const f = await fixture();
  const chore = await f.ok('POST', '/api/chores', { title: 'Care', memberId: f.maya.id, petIds: [f.pet.id], dueDate: '2026-12-21' });
  const backup = await f.ok('GET', '/api/export');
  assert.equal(backup.members.find((m: any) => m.id === f.pet.id).kind, 'pet');
  assert.deepEqual(backup.chores.find((c: any) => c.id === chore.id).petIds, [f.pet.id]);
  await f.ok('POST', '/api/import', backup);
  const invalid = structuredClone(backup);
  invalid.chores[0].memberId = f.pet.id;
  assert.equal((await f.req('POST', '/api/import', invalid)).status, 400);
  const conversion = structuredClone(backup);
  conversion.members.find((m: any) => m.id === f.pet.id).kind = 'person';
  assert.equal((await f.req('POST', '/api/import', conversion)).status, 400);
  assert.equal((await f.req('DELETE', `/api/members/${f.alex.id}`)).status, 400);
  assert.equal((await f.req('PATCH', `/api/members/${f.alex.id}`, { grownUp: false })).status, 400);
});

test('pets: never order at a restaurant or play activities', async () => {
  const f = await fixture();
  const meal = await f.ok('POST', '/api/meals', { date: '2099-10-09', slot: 'dinner', mealKind: 'dining_out', title: 'Pizza place' });
  assert.equal((await f.req('PUT', `/api/meals/${meal.id}/orders/${f.maya.id}`, { items: [{ name: 'Cheese slice' }] })).status, 200);
  const order = await f.req('PUT', `/api/meals/${meal.id}/orders/${f.pet.id}`, { items: [{ name: 'Kibble' }] });
  assert.equal(order.status, 400);
  assert.equal(order.json.error, 'Choose a person in your family.');
  for (const [method, path, body] of [
    ['POST', '/api/plugins/any/playtime', { member: f.pet.id, seconds: 60 }],
    ['PUT', '/api/plugins/any/data', { member: f.pet.id, key: 'level', value: 3 }],
  ] as const) {
    const r = await f.req(method, path, body);
    assert.equal(r.status, 400, path);
    assert.equal(r.json.error, 'Choose a person in your family.');
  }
});

test('pets: changing a shared chore moves its pets to every linked copy', async () => {
  const f = await fixture();
  const leo = await f.ok('POST', '/api/members', { name: 'Leo', color: '#abcdef' });
  const chore = await f.ok('POST', '/api/chores', { title: 'Brush the cat', memberIds: [f.maya.id, leo.id], dueDate: '2026-12-21' });
  await f.ok('PATCH', `/api/chores/${chore.id}`, { petIds: [f.pet.id] });
  const copies = (await f.ok('GET', '/api/chores')).filter((c: any) => c.groupId && c.groupId === chore.groupId);
  assert.equal(copies.length, 2);
  for (const copy of copies) assert.deepEqual(copy.petIds, [f.pet.id]);
});

test('pets: a reward drop is announced to kids, not pets', async () => {
  const f = await fixture();
  const reward = await f.ok('POST', '/api/rewards', { title: 'Art kit', cost: 40, needsApproval: false, dropsAt: new Date(Date.now() + 60_000).toISOString() });
  await f.ok('PATCH', `/api/rewards/${reward.id}`, { dropsAt: new Date(Date.now() + 1000).toISOString() });
  const log = console.log; console.log = () => {};
  try { await runNotifications(f.env, new Date(Date.now() + 5000)); } finally { console.log = log; }
  const row = await f.db.prepare("SELECT member_ids FROM notifications WHERE title LIKE '%New in the shop%'").first<{ member_ids: string }>();
  assert.deepEqual(JSON.parse(row!.member_ids), [f.maya.id]);
});

test('pets: a vet visit can be a pet’s health record, a reading log cannot', async () => {
  const f = await fixture();
  assert.equal((await f.req('POST', '/api/trackers', { kind: 'health', memberId: f.pet.id, title: 'Vet checkup', data: { type: 'checkup' } })).status, 201);
  const book = await f.req('POST', '/api/trackers', { kind: 'reading', memberId: f.pet.id, title: 'Holes', data: {} });
  assert.equal(book.status, 400);
  assert.equal(book.json.error, 'Choose a person in your family.');
});

test('pets: an import refuses a pet as the one who gave a medicine dose', async () => {
  const f = await fixture();
  await f.ok('PATCH', '/api/settings', { medications: true });
  const med = await f.ok('POST', '/api/medications', { memberId: f.pet.id, name: 'Ear drops', dose: '2 drops', times: ['08:00'] });
  const backup = await f.ok('GET', '/api/export');
  const dose = (by: string) => ({ medicationId: med.id, date: '2026-12-21', time: '08:00', status: 'taken', at: '2026-12-21T13:05:00.000Z', by, snoozedUntil: null });
  assert.equal((await f.req('POST', '/api/import', { ...backup, medicationLog: [dose('Alex')] })).status, 200);
  for (const log of [[dose('Mochi')], [dose(f.pet.id)], [{ ...dose('Alex'), first: { status: 'taken', by: 'Mochi' }, editedAt: '2026-12-21T13:10:00.000Z', editedBy: 'Alex' }]]) {
    const r = await f.req('POST', '/api/import', { ...backup, medicationLog: log });
    assert.equal(r.status, 400, JSON.stringify(log));
    assert.equal(r.json.error, 'Pets cannot act as people in an import.');
  }
});

test('pets: a pet’s birthday is in the newscast and its welcome on the wall', async () => {
  const f = await fixture();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: (await f.ok('GET', '/api/settings')).timezone || undefined });
  await f.ok('PATCH', `/api/members/${f.pet.id}`, { birthday: `${Number(today.slice(0, 4)) - 3}${today.slice(4)}`, birthdayMessage: 'Extra treats today!' });
  const features = (await f.ok('GET', '/api/settings')).features;
  await f.ok('PATCH', '/api/settings', { features: { ...features, newscast: true } });
  const news = JSON.stringify(await f.ok('GET', '/api/newscast'));
  assert.ok(news.includes(`birthday:${f.pet.id}:${today}`), news.slice(0, 300));
  const wall = await f.ok('POST', '/api/keys', { name: 'Wall', scope: 'display' });
  const res = await f.app.request(`/api/members/${f.pet.id}/birthday-welcome`, { method: 'POST', headers: { Authorization: `Bearer ${wall.key}` } }, f.env);
  assert.deepEqual(await res.json(), { show: true, date: today, message: 'Extra treats today!' });
});

test('pets: a shopping item can be for a pet', async () => {
  const f = await fixture();
  const list = await f.ok('POST', '/api/lists', { name: 'Groceries', kind: 'shopping' });
  const [item] = [await f.ok('POST', `/api/lists/${list.id}/items`, { title: 'Cat food', forMemberIds: [f.pet.id, f.maya.id] })].flat();
  assert.deepEqual(item.forMemberIds, [f.pet.id, f.maya.id]);
  const changed = await f.ok('PATCH', `/api/lists/${list.id}/items/${item.id}`, { forMemberIds: [f.pet.id] });
  assert.deepEqual(changed.forMemberIds, [f.pet.id]);
});
