// Occasions (docs/using/lists.md "Set aside for an occasion"): a pantry list with a rough date range.
// Dates, setting food aside and bringing leftovers back, Had one, who may do what, the receipt of
// what was just put away, the daily summary line and the last-day reminder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { countDown, occasionPhase } from '../src/pantry.ts';
import { runNotifications } from '../src/notify.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

test('occasion reminders respect household time and quiet hours for two grown-ups', async () => {
  const f = await setup();
  const alex = await f.ok('POST', '/api/members', { name: 'Alex', color: '#336699', grownUp: true });
  await f.ok('PATCH', '/api/settings', { timezone: 'America/New_York', quietFrom: '09:00', quietTo: '11:00' });
  for (const member of [alex, f.sam]) {
    const key = await f.ok('POST', '/api/keys', { name: member.name, scope: 'admin' });
    await f.ok('PATCH', `/api/keys/${key.id}`, { owner: member.id });
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
    await f.ok('POST', '/api/push/subscriptions', { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${member.id}`, keys: { p256dh: b64(raw), auth: b64(crypto.getRandomValues(new Uint8Array(16))) } }, deviceName: member.name, prefs: { eventReminders: false } }, key.key);
  }
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2031-01-01', endsOn: '2031-01-01' });
  await f.ok('POST', `/api/lists/${party.id}/items`, [{ title: 'Crackers' }]);
  const original = globalThis.fetch, sent: string[] = [];
  globalThis.fetch = (async (url: unknown) => { sent.push(String(url)); return new Response('', { status: 201 }); }) as typeof fetch;
  try {
    await runNotifications(f.env, new Date('2031-01-01T14:59:00Z'));
    assert.equal(sent.length, 0, 'before 10 AM household time');
    await runNotifications(f.env, new Date('2031-01-01T15:00:00Z'));
    assert.equal(sent.length, 0, '10 AM is still quiet hours');
    await runNotifications(f.env, new Date('2031-01-01T16:00:00Z'));
    assert.equal(sent.length, 2, 'one push for each grown-up after quiet hours');
    await runNotifications(f.env, new Date('2031-01-01T17:00:00Z'));
    assert.equal(sent.length, 2, 'no repeat');
  } finally { globalThis.fetch = original; }
});

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, body?: unknown, key = ADMIN_KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const ok = async (method: string, p: string, body?: unknown, key?: string) => {
    const res = await send(method, p, body, key);
    assert.ok(res.status < 300, `${method} ${p}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const sql = (q: string, ...binds: unknown[]) => env.DB.prepare(q).bind(...binds).run();
  await send('PATCH', '/api/settings', { timezone: 'UTC' });
  const sam = await ok('POST', '/api/members', { name: 'Sam', color: '#993366', grownUp: true });
  const leo = await ok('POST', '/api/members', { name: 'Leo', color: '#996633' });
  const device = async (name: string, kind: 'kid' | 'wall', owner?: string) => {
    const k = await ok('POST', '/api/keys', { name, scope: 'display' });
    await ok('PATCH', `/api/keys/${k.id}`, { kind, owner: owner ?? 'shared' });
    return k.key as string;
  };
  const kitchen = await ok('POST', '/api/lists', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  return { env, send, ok, sql, sam, leo, device, kitchen };
}

test('occasion dates: before, during (days to the last day) and after, in whole household days', () => {
  assert.equal(occasionPhase(null, null, '2026-12-24'), null);
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2026-12-20'), { phase: 'soon', daysLeft: 12 });
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2026-12-23'), { phase: 'on', daysLeft: 9 });
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2027-01-01'), { phase: 'on', daysLeft: 0 });
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2027-01-02'), { phase: 'over', daysLeft: -1 });
  assert.deepEqual(occasionPhase('2026-12-31', '2026-12-31', '2026-12-31'), { phase: 'on', daysLeft: 0 }, 'one day for one party');
  // Across a DST change and a leap day, still whole days.
  assert.equal(occasionPhase('2028-02-27', '2028-03-12', '2028-02-28')!.daysLeft, 13);
});

test('Had one counts down whole numbers and ticks the last one; anything else just ticks', () => {
  assert.deepEqual(countDown('2'), { quantity: '1' });
  assert.deepEqual(countDown(' 12 '), { quantity: '11' });
  assert.deepEqual(countDown('x3'), { quantity: 'x2' });
  assert.deepEqual(countDown('1'), { done: true });
  assert.deepEqual(countDown('x1'), { done: true });
  assert.deepEqual(countDown(null), { done: true });
  assert.deepEqual(countDown('1 lb'), { done: true });
  assert.deepEqual(countDown('2 boxes'), { done: true });
  assert.deepEqual(countDown('0'), { done: true });
});

test('an occasion is a pantry list with both dates; bad dates and other lists are refused', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', emoji: '🎄', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  assert.equal(party.startsOn, '2026-12-23');
  assert.equal(party.endsOn, '2027-01-01');
  assert.equal(f.kitchen.startsOn, null);
  assert.equal((await f.send('POST', '/api/lists', { name: 'X', kind: 'todo', purpose: 'pantry', startsOn: '2027-01-02', endsOn: '2027-01-01' })).status, 400, 'ends before it starts');
  assert.equal((await f.send('POST', '/api/lists', { name: 'X', kind: 'todo', purpose: 'pantry', startsOn: '2027-01-02' })).status, 400, 'both dates or neither');
  assert.equal((await f.send('POST', '/api/lists', { name: 'X', kind: 'todo', startsOn: '2027-01-01', endsOn: '2027-01-01' })).status, 400, 'pantry lists only');
  assert.equal((await f.send('POST', '/api/lists', { name: 'X', kind: 'todo', purpose: 'pantry', startsOn: '2027-02-30', endsOn: '2027-03-01' })).status, 400, 'a real date');
  const longer = await f.ok('PATCH', `/api/lists/${party.id}`, { endsOn: '2027-01-04' });
  assert.equal(longer.endsOn, '2027-01-04');
  assert.equal((await f.send('PATCH', `/api/lists/${party.id}`, { startsOn: '2027-01-05' })).status, 400, 'start after the end');
  const plain = await f.ok('PATCH', `/api/lists/${party.id}`, { startsOn: null, endsOn: null });
  assert.equal(plain.endsOn, null, 'a plain pantry list again');
  const todo = await f.ok('PATCH', `/api/lists/${longer.id}`, { startsOn: '2027-01-01', endsOn: '2027-01-02' });
  assert.equal((await f.ok('PATCH', `/api/lists/${todo.id}`, { purpose: null })).endsOn, null, 'no longer a pantry list: no dates');
});

test('setting food aside keeps everything on it, and the import adds a new row in the pantry', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  const [nog, cheese] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [
    { title: 'Eggnog', quantity: '2', dueDate: '2026-12-31', gotOn: '2026-12-19', category: 'Fridge', notes: 'The good one' },
    { title: 'Goat cheese', gotOn: '2026-12-19', category: 'Fridge' },
  ]);
  await f.sql("UPDATE list_items SET added_by = NULL, added_by_label = 'n8n' WHERE id = ?", nog.id); // the store sync's key
  const moved = await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [nog.id, cheese.id], toListId: party.id });
  const m = moved.find((i: any) => i.id === nog.id);
  assert.deepEqual(
    { listId: m.listId, quantity: m.quantity, dueDate: m.dueDate, gotOn: m.gotOn, category: m.category, notes: m.notes, addedBy: m.addedBy, fromListId: m.fromListId },
    { listId: party.id, quantity: '2', dueDate: '2026-12-31', gotOn: '2026-12-19', category: 'Fridge', notes: 'The good one', addedBy: { label: 'n8n' }, fromListId: f.kitchen.id },
  );
  // The next order brings eggnog again: Kitchen has no open eggnog now, so it's a new row there.
  const stocked = await f.ok('POST', '/api/pantry/stock', { listId: f.kitchen.id, items: [{ title: 'Eggnog', quantity: '1' }] });
  assert.equal(stocked.added.length, 1);
  assert.deepEqual(stocked.skipped, []);
  // Moving between two occasions keeps where it first came from; moving back to a pantry list clears it.
  const nye = await f.ok('POST', '/api/lists', { name: 'New Year’s Eve', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-31', endsOn: '2026-12-31' });
  assert.equal((await f.ok('POST', `/api/lists/${party.id}/items/move`, { itemIds: [cheese.id], toListId: nye.id }))[0].fromListId, f.kitchen.id);
  assert.equal((await f.ok('POST', `/api/lists/${nye.id}/items/move`, { itemIds: [cheese.id], toListId: f.kitchen.id }))[0].fromListId, null);
});

test('leftovers: gone ones are ticked, kept ones go back where they came from, then the occasion is archived', async () => {
  const f = await setup();
  const garage = await f.ok('POST', '/api/lists', { name: 'Garage freezer', kind: 'todo', purpose: 'pantry' });
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  const [nog, cheese] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Eggnog', dueDate: '2026-12-31' }, { title: 'Goat cheese', quantity: '1', dueDate: '2027-01-03' }]);
  const [skins] = await f.ok('POST', `/api/lists/${garage.id}/items`, [{ title: 'Potato skins', category: 'Freezer' }]);
  const [crackers] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Water crackers' }]);
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [nog.id, cheese.id, crackers.id], toListId: party.id });
  await f.ok('POST', `/api/lists/${garage.id}/items/move`, { itemIds: [skins.id], toListId: party.id });

  // Something not answered yet: nothing archived.
  const part = await f.ok('POST', `/api/lists/${party.id}/leftovers`, { gone: [nog.id], keep: [cheese.id] });
  assert.deepEqual(part, { gone: 1, kept: 1, archived: false });
  // A retry of the same answer changes nothing more.
  assert.deepEqual(await f.ok('POST', `/api/lists/${party.id}/leftovers`, { gone: [nog.id], keep: [cheese.id] }), { gone: 0, kept: 0, archived: false });
  const kitchen = await f.ok('GET', `/api/lists/${f.kitchen.id}`);
  const back = kitchen.items.find((i: any) => i.id === cheese.id);
  assert.equal(back.quantity, '1');
  assert.equal(back.dueDate, '2027-01-03');
  assert.equal(back.fromListId, null);
  const p = await f.ok('GET', `/api/lists/${party.id}`);
  assert.equal(p.items.find((i: any) => i.id === nog.id).done, true, 'gone = used up');

  // The garage freezer is gone by then: its food goes to the first pantry list.
  await f.ok('DELETE', `/api/lists/${garage.id}`);
  const rest = await f.ok('POST', `/api/lists/${party.id}/leftovers`, { gone: [], keep: [skins.id, crackers.id] });
  assert.deepEqual(rest, { gone: 0, kept: 2, archived: true });
  const after = await f.ok('GET', `/api/lists/${f.kitchen.id}`);
  assert.equal(after.items.find((i: any) => i.id === skins.id)?.category, 'Freezer');
  assert.ok(after.items.find((i: any) => i.id === crackers.id));
  assert.equal((await f.ok('GET', `/api/lists/${party.id}`)).list.archived, true);
  assert.equal((await f.send('POST', `/api/lists/${f.kitchen.id}/leftovers`, { gone: [], keep: [] })).status, 400, 'only an occasion has leftovers');
});

test('leftovers with no pantry list to go back to are refused, and nothing changes', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Camping trip', kind: 'todo', purpose: 'pantry', startsOn: '2027-07-01', endsOn: '2027-07-04' });
  const [marsh, nog] = await f.ok('POST', `/api/lists/${party.id}/items`, [{ title: 'Marshmallows' }, { title: 'Hot dogs' }]);
  await f.ok('DELETE', `/api/lists/${f.kitchen.id}`);
  const res = await f.send('POST', `/api/lists/${party.id}/leftovers`, { gone: [nog.id], keep: [marsh.id] });
  assert.equal(res.status, 409);
  const p = await f.ok('GET', `/api/lists/${party.id}`);
  assert.equal(p.list.archived, false);
  assert.equal(p.items.filter((i: any) => !i.done).length, 2, 'all or nothing');
});

test('Had one: two taps at once count once; the last one ticks it', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  const [nog] = await f.ok('POST', `/api/lists/${party.id}/items`, [{ title: 'Eggnog', quantity: '2' }]);
  const url = `/api/lists/${party.id}/items/${nog.id}/had-one`;
  const [a, b] = await Promise.all([f.ok('POST', url, { quantity: '2' }), f.ok('POST', url, { quantity: '2' })]);
  assert.deepEqual([a.quantity, b.quantity], ['1', '1'], 'both saw 2: one count');
  assert.ok(a.hadAt, 'the first taste stays recorded while food remains');
  const last = await f.ok('POST', url, { quantity: '1' });
  assert.equal(last.done, true);
  assert.equal(last.quantity, '1');
  assert.equal(last.hadAt, a.hadAt);
  assert.equal((await f.ok('POST', url, { quantity: '1' })).done, true, 'already gone: stays gone');
});

test("kids' devices: tick and Had one, but not Ask first items, the occasion's settings or its leftovers; a wall can", async () => {
  const f = await setup();
  const kid = await f.device("Leo's tablet", 'kid', f.leo.id);
  const wall = await f.device('Kitchen wall', 'wall');
  assert.equal((await f.send('POST', '/api/lists', { name: 'Leo’s party', kind: 'todo', purpose: 'pantry', startsOn: '2027-03-01', endsOn: '2027-03-01' }, kid)).status, 403);
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' }, wall);
  const [cheese, dough, skins] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Goat cheese' }, { title: 'Crescent dough', quantity: '2' }, { title: 'Potato skins', quantity: '2' }]);
  assert.equal((await f.send('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [cheese.id], toListId: party.id }, kid)).status, 403, 'setting aside is for grown-ups and the wall');
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [cheese.id, dough.id, skins.id], toListId: party.id }, wall);
  await f.ok('PATCH', `/api/lists/${party.id}/items/${dough.id}`, { memberId: f.sam.id }); // Ask Sam first
  // Ticking and Had one on everyone's food.
  assert.equal((await f.send('PATCH', `/api/lists/${party.id}/items/${cheese.id}`, { done: true }, kid)).status, 200);
  assert.equal((await f.send('POST', `/api/lists/${party.id}/items/${skins.id}/had-one`, { quantity: '2' }, kid)).status, 200);
  // Not what's saved for a grown-up.
  assert.equal((await f.send('PATCH', `/api/lists/${party.id}/items/${dough.id}`, { done: true }, kid)).status, 403);
  assert.equal((await f.send('POST', `/api/lists/${party.id}/items/${dough.id}/had-one`, { quantity: '2' }, kid)).status, 403);
  // A list assigned to the child must not override Ask first.
  await f.ok('PATCH', `/api/lists/${party.id}`, { memberIds: [f.leo.id] });
  assert.equal((await f.send('PATCH', `/api/lists/${party.id}/items/${dough.id}`, { done: true }, kid)).status, 403);
  assert.equal((await f.send('POST', `/api/lists/${party.id}/items/${dough.id}/had-one`, { quantity: '2' }, kid)).status, 403);
  // The occasion itself.
  assert.equal((await f.send('PATCH', `/api/lists/${party.id}`, { endsOn: '2027-01-05' }, kid)).status, 403);
  assert.equal((await f.send('POST', `/api/lists/${party.id}/items/move`, { itemIds: [skins.id], toListId: f.kitchen.id }, kid)).status, 403);
  assert.equal((await f.send('POST', `/api/lists/${party.id}/leftovers`, { gone: [], keep: [skins.id] }, kid)).status, 403);
  // The wall finishes leftovers like a grown-up.
  assert.equal((await f.send('POST', `/api/lists/${party.id}/leftovers`, { gone: [], keep: [skins.id] }, wall)).status, 200);
});

test('Just put away: what came in recently, one receipt per day and who added it', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(new Date());
  const [milk, nog] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Milk', gotOn: today }, { title: 'Eggnog', gotOn: today, quantity: '2' }]);
  await f.sql("UPDATE list_items SET added_by = NULL, added_by_label = 'n8n' WHERE id IN (?, ?)", milk.id, nog.id);
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Bananas', gotOn: today }, { title: 'Old rice', gotOn: '2020-01-01' }, { title: 'Salt' }]);
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [nog.id], toListId: party.id });
  const { receipts } = await f.ok('GET', '/api/pantry/recent?days=14');
  assert.equal(receipts.length, 2, 'the sync\'s and the grown-up\'s');
  const sync = receipts.find((r: any) => r.addedBy?.label === 'n8n');
  assert.deepEqual(sync.items.map((i: any) => [i.title, i.listName]).sort(), [['Eggnog', 'Holiday treats'], ['Milk', 'Kitchen']]);
  assert.equal(sync.gotOn, today);
  assert.equal((await f.send('GET', '/api/pantry/recent?days=999')).status, 400);
});

test('the last-day reminder: once, at 10:00 on the last day, to grown-ups only, while food is left; a longer range gets one more', async () => {
  const f = await setup();
  const subscribe = async (key: string, name: string, prefs: Record<string, boolean> = {}) => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const res = await f.send('POST', '/api/push/subscriptions', { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: b64u(raw), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) } }, deviceName: name, prefs: { eventReminders: false, outingReminders: false, upkeepReminders: false, schoolReminders: false, ...prefs } }, key);
    assert.equal(res.status, 201, JSON.stringify(res.body));
  };
  const phone = await f.ok('POST', '/api/keys', { name: "Sam's phone", scope: 'admin' });
  await f.ok('PATCH', `/api/keys/${phone.id}`, { owner: f.sam.id });
  await subscribe(phone.key, 'grownup');
  const other = await f.ok('POST', '/api/keys', { name: 'Other phone', scope: 'admin' });
  await subscribe(other.key, 'off', { occasionReminders: false });
  await subscribe(await f.device('Kitchen wall', 'wall'), 'wall');
  await subscribe(await f.device("Leo's tablet", 'kid', f.leo.id), 'leo');

  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', emoji: '🎄', startsOn: '2030-12-23', endsOn: '2031-01-01' });
  await f.ok('POST', `/api/lists/${party.id}/items`, [{ title: 'Eggnog' }, { title: 'Goat cheese' }, { title: 'Crackers' }]);
  const empty = await f.ok('POST', '/api/lists', { name: 'Nothing left', kind: 'todo', purpose: 'pantry', startsOn: '2030-12-31', endsOn: '2031-01-01' });
  const [gone] = await f.ok('POST', `/api/lists/${empty.id}/items`, [{ title: 'Chips' }]);
  await f.ok('PATCH', `/api/lists/${empty.id}/items/${gone.id}`, { done: true });

  const realFetch = globalThis.fetch;
  const sent: string[] = [];
  globalThis.fetch = (async (url: unknown) => { sent.push(String(url)); return new Response('', { status: 201 }); }) as typeof fetch;
  try {
    await runNotifications(f.env, new Date('2030-12-31T10:00:00Z')); // the day before
    assert.deepEqual(sent, []);
    await runNotifications(f.env, new Date('2031-01-01T09:55:00Z')); // the last day, too early
    assert.deepEqual(sent, []);
    await runNotifications(f.env, new Date('2031-01-01T10:00:00Z'));
    assert.deepEqual(sent, ['https://fcm.googleapis.com/fcm/send/grownup'], 'never a kid, a wall, or a device that turned it off');
    await runNotifications(f.env, new Date('2031-01-01T10:05:00Z'));
    await runNotifications(f.env, new Date('2031-01-01T15:00:00Z')); // a restart later in the day
    assert.equal(sent.length, 1, 'once');
    const feed = await f.env.DB.prepare("SELECT title, body, url FROM notifications WHERE title LIKE '%Last day%'").all<any>();
    assert.deepEqual(feed.results.map((r: any) => [r.title, r.url]), [['🎄 Last day for Holiday treats', `/#/lists/${party.id}`]]);
    assert.match(feed.results[0].body, /^3 things left/);
    // A few more days: one more reminder on the new last day, still only once.
    await f.ok('PATCH', `/api/lists/${party.id}`, { endsOn: '2031-01-03' });
    await runNotifications(f.env, new Date('2031-01-02T10:00:00Z'));
    assert.equal(sent.length, 1);
    await runNotifications(f.env, new Date('2031-01-03T11:00:00Z'));
    await runNotifications(f.env, new Date('2031-01-03T12:00:00Z'));
    assert.equal(sent.length, 2);
    // Back to a date already reminded: nothing again.
    await f.ok('PATCH', `/api/lists/${party.id}`, { endsOn: '2031-01-01' });
    await runNotifications(f.env, new Date('2031-01-01T13:00:00Z'));
    assert.equal(sent.length, 2);
    // Extending from that earlier date to a new date still earns one reminder.
    await f.ok('PATCH', `/api/lists/${party.id}`, { endsOn: '2031-01-02' });
    await runNotifications(f.env, new Date('2031-01-02T13:00:00Z'));
    await runNotifications(f.env, new Date('2031-01-02T14:00:00Z'));
    assert.equal(sent.length, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the daily summary names an occasion that is on, with what is left and its last day', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', emoji: '🎄', startsOn: '2030-12-23', endsOn: '2031-01-01' });
  await f.ok('POST', `/api/lists/${party.id}/items`, [{ title: 'Eggnog' }, { title: 'Goat cheese' }]);
  await f.ok('POST', '/api/lists', { name: 'Later', kind: 'todo', purpose: 'pantry', startsOn: '2031-02-01', endsOn: '2031-02-02' });
  await runNotifications(f.env, new Date('2030-12-30T07:30:00Z'));
  const row = await f.env.DB.prepare("SELECT body FROM notifications WHERE kind = 'summary'").first<{ body: string }>();
  assert.match(row!.body, /🎄 Holiday treats: 2 things left, last day Wed, Jan 1/);
  assert.doesNotMatch(row!.body, /Later/);
});


test('leftovers roll back a failure after ticking gone food, then retry without loss', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Game night', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2026-12-24' });
  const [gone, keep] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Chips' }, { title: 'Salsa' }]);
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [gone.id, keep.id], toListId: party.id });
  await f.sql("CREATE TRIGGER fail_leftovers BEFORE UPDATE OF list_id ON list_items BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.equal((await f.send('POST', `/api/lists/${party.id}/leftovers`, { gone: [gone.id], keep: [keep.id] })).status, 500);
  const unchanged = await f.ok('GET', `/api/lists/${party.id}`);
  assert.equal(unchanged.list.archived, false);
  assert.equal(unchanged.items.filter((i: any) => !i.done).length, 2);
  await f.sql('DROP TRIGGER fail_leftovers');
  assert.deepEqual(await f.ok('POST', `/api/lists/${party.id}/leftovers`, { gone: [gone.id], keep: [keep.id] }), { gone: 1, kept: 1, archived: true });
});

test('occasion dates, return list and first taste survive an export and import', async () => {
  const f = await setup();
  const party = await f.ok('POST', '/api/lists', { name: 'Holiday treats', kind: 'todo', purpose: 'pantry', startsOn: '2026-12-23', endsOn: '2027-01-01' });
  const [food] = await f.ok('POST', `/api/lists/${f.kitchen.id}/items`, [{ title: 'Eggnog', quantity: '2' }]);
  await f.ok('POST', `/api/lists/${f.kitchen.id}/items/move`, { itemIds: [food.id], toListId: party.id });
  const tasted = await f.ok('POST', `/api/lists/${party.id}/items/${food.id}/had-one`, { quantity: '2' });
  const exported = await f.ok('GET', '/api/export');
  const copy = await setup();
  await copy.ok('POST', '/api/import', exported);
  const restored = await copy.ok('GET', `/api/lists/${party.id}`);
  assert.equal(restored.list.endsOn, '2027-01-01');
  assert.equal(restored.items[0].fromListId, f.kitchen.id);
  assert.equal(restored.items[0].hadAt, tasted.hadAt);
});
