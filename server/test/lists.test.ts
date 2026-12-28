import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const TEST_ENCRYPTION_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function makeEnv(): Env {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  return { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: TEST_ENCRYPTION_KEY };
}

function makeApp(env: Env, defaultKey = ADMIN_KEY) {
  const app = createApp();
  return (p: string, init: RequestInit = {}, key = defaultKey): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (!headers.has('Authorization') && !p.includes('key=')) headers.set('Authorization', `Bearer ${key}`);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return Promise.resolve(app.request(p, { ...init, headers }, env));
  };
}

async function json(res: Response): Promise<any> {
  return res.json();
}

test('lists: create/list, and computed itemCount/openCount', async () => {
  const env = makeEnv();
  const request = makeApp(env);

  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
  assert.equal(list.name, 'Groceries');
  assert.equal(list.kind, 'shopping');
  assert.equal(list.itemCount, 0);
  assert.equal(list.openCount, 0);
  assert.deepEqual(list.memberIds, []);
  assert.equal(list.archived, false);

  await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'Milk' }, { title: 'Eggs' }]) });
  const patched = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Bread' }) }));
  assert.equal(patched.length, 1);
  await request(`/api/lists/${list.id}/items/${patched[0].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });

  const all = await json(await request('/api/lists'));
  const found = all.find((l: any) => l.id === list.id);
  assert.equal(found.itemCount, 3);
  assert.equal(found.openCount, 2);
});

test('lists: overdueCount counts open items due before today, on the list, its detail and after an update', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Chores', kind: 'todo' }) }));
  assert.equal(list.overdueCount, 0);
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const added = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([
    { title: 'Late', dueDate: day(-3) }, { title: 'Also late', dueDate: day(-1) }, { title: 'Later', dueDate: day(5) }, { title: 'No date' },
  ]) }));
  await request(`/api/lists/${list.id}/items/${added[1].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  const all = await json(await request('/api/lists'));
  assert.equal(all.find((l: any) => l.id === list.id).overdueCount, 1, 'done items and future/undated ones do not count');
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.equal(detail.list.overdueCount, 1);
  const renamed = await json(await request(`/api/lists/${list.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'House' }) }));
  assert.equal(renamed.overdueCount, 1);
});

test('lists: shopping defaults to groupBy aisle, others to none; explicit groupBy wins; groceries never group by category', async () => {
  const env = makeEnv();
  const request = makeApp(env);

  const shopping = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Costco', kind: 'shopping' }) }));
  assert.equal(shopping.groupBy, 'aisle');
  // A grocery list grouped by category (from before departments) reads as aisle; a to-do list keeps it.
  const byCategory = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Old groceries', kind: 'shopping', groupBy: 'category' }) }));
  assert.equal(byCategory.groupBy, 'aisle');
  const todoByCategory = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Errands', kind: 'todo', groupBy: 'category' }) }));
  assert.equal(todoByCategory.groupBy, 'category');

  const todo = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Chores', kind: 'todo' }) }));
  assert.equal(todo.groupBy, 'none');

  const reusable = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Packing', kind: 'reusable' }) }));
  assert.equal(reusable.groupBy, 'none');

  const overridden = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Target', kind: 'shopping', groupBy: 'store' }) }));
  assert.equal(overridden.groupBy, 'store');
});

test('lists: item bulk add always returns an array, single or multiple', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));

  const single = await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk' }) });
  assert.equal(single.status, 201);
  const singleBody = await json(single);
  assert.ok(Array.isArray(singleBody));
  assert.equal(singleBody.length, 1);

  const multi = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'Eggs' }, { title: 'Bread' }]) }));
  assert.ok(Array.isArray(multi));
  assert.equal(multi.length, 2);
  // sort assigned in request order, continuing from the existing max.
  assert.equal(multi[0].sort, 1);
  assert.equal(multi[1].sort, 2);
});

test('lists: "remembers where things go" - omitted store/category fill from the most recent matching title; explicit null does not', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const a = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'List A', kind: 'shopping' }) }));
  const b = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'List B', kind: 'shopping', catalog: 'groceries' }) }));

  await request(`/api/lists/${a.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk', store: 'Costco', category: 'Dairy' }) });

  // Omitted store/category on a different list of the same type, same (trimmed/cased) title -> remembered.
  const remembered = await json(await request(`/api/lists/${b.id}/items`, { method: 'POST', body: JSON.stringify({ title: '  milk  ' }) }));
  assert.equal(remembered[0].store, 'Costco');
  assert.equal(remembered[0].category, 'Dairy');
  assert.equal(remembered[0].title, 'milk'); // trimmed

  // Explicit null means "none" - must not be filled from memory.
  const explicit = await json(await request(`/api/lists/${a.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk', store: null, category: null }) }));
  assert.equal(explicit[0].store, null);
  assert.equal(explicit[0].category, null);
});

test('lists: done/doneAt/doneBy set and cleared, updatedAt always bumped', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const member = await json(await request('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Sam', color: '#123456' }) }));
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
  const [item] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk' }) }));
  assert.equal(item.done, false);
  assert.equal(item.doneAt, null);

  await new Promise((r) => setTimeout(r, 2));
  const done = await json(await request(`/api/lists/${list.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: true, doneBy: member.id }) }));
  assert.equal(done.done, true);
  assert.ok(done.doneAt);
  assert.equal(done.doneBy, member.id);
  assert.notEqual(done.updatedAt, item.updatedAt);

  const undone = await json(await request(`/api/lists/${list.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: false }) }));
  assert.equal(undone.done, false);
  assert.equal(undone.doneAt, null);
  assert.equal(undone.doneBy, null);
});

test('lists: clear-completed deletes only done items; reset unchecks everything', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Packing', kind: 'reusable' }) }));
  const items = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'Socks' }, { title: 'Shirts' }, { title: 'Passport' }]) }));
  await request(`/api/lists/${list.id}/items/${items[0].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  await request(`/api/lists/${list.id}/items/${items[1].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });

  const cleared = await json(await request(`/api/lists/${list.id}/clear-completed`, { method: 'POST' }));
  assert.equal(cleared.deleted, 2);
  const afterClear = (await json(await request(`/api/lists/${list.id}`))).items;
  assert.equal(afterClear.length, 1);
  assert.equal(afterClear[0].title, 'Passport');

  await request(`/api/lists/${list.id}/items/${items[2].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  const reset = await json(await request(`/api/lists/${list.id}/reset`, { method: 'POST' }));
  assert.equal(reset.reset, 1);
  const afterReset = (await json(await request(`/api/lists/${list.id}`))).items;
  assert.equal(afterReset[0].done, false);
  assert.equal(afterReset[0].doneAt, null);
});

test('lists: reorder sets sort = index in the given order', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping', sortBy: 'manual' }) }));
  const items = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'A' }, { title: 'B' }, { title: 'C' }]) }));

  const res = await request(`/api/lists/${list.id}/reorder`, { method: 'POST', body: JSON.stringify({ itemIds: [items[2].id, items[0].id, items[1].id] }) });
  assert.equal(res.status, 200);
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.deepEqual(detail.items.map((i: any) => i.id), [items[2].id, items[0].id, items[1].id]);
  assert.deepEqual(detail.items.map((i: any) => i.sort), [0, 1, 2]);
});

test('lists: groups PUT replaces ordering, sort = index within kind', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));

  const groups = await json(
    await request(`/api/lists/${list.id}/groups`, {
      method: 'PUT',
      body: JSON.stringify({
        groups: [
          { kind: 'category', name: 'Produce' },
          { kind: 'store', name: 'Costco' },
          { kind: 'category', name: 'Dairy' },
          { kind: 'store', name: 'Target' },
        ],
      }),
    }),
  );
  assert.deepEqual(
    groups.map((g: any) => [g.kind, g.name, g.sort]),
    [
      ['category', 'Produce', 0],
      ['store', 'Costco', 0],
      ['category', 'Dairy', 1],
      ['store', 'Target', 1],
    ],
  );

  // A second PUT fully replaces the previous ordering.
  const replaced = await json(await request(`/api/lists/${list.id}/groups`, { method: 'PUT', body: JSON.stringify({ groups: [{ kind: 'category', name: 'Only' }] }) }));
  assert.equal(replaced.length, 1);
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.equal(detail.groups.length, 1);
  assert.equal(detail.groups[0].name, 'Only');
});

test('lists: 404 for unknown list and for an item that belongs to another list', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const a = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'A', kind: 'todo' }) }));
  const b = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'B', kind: 'todo' }) }));
  const [itemInA] = await json(await request(`/api/lists/${a.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Only in A' }) }));

  assert.equal((await request('/api/lists/nope')).status, 404);
  assert.equal((await request('/api/lists/nope', { method: 'PATCH', body: JSON.stringify({ name: 'x' }) })).status, 404);
  assert.equal((await request('/api/lists/nope', { method: 'DELETE' })).status, 404);
  assert.equal((await request(`/api/lists/${b.id}/items/${itemInA.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 404);
  assert.equal((await request(`/api/lists/${b.id}/items/${itemInA.id}`, { method: 'DELETE' })).status, 404);
  // Still reachable through its own list.
  assert.equal((await request(`/api/lists/${a.id}/items/${itemInA.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 200);
});

test('lists: a display key can use lists but still cannot create members', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const displayKey = await json(await request('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) }));
  const display = (p: string, init: RequestInit = {}) => request(p, init, displayKey.key);

  const created = await display('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) });
  assert.equal(created.status, 201);
  const list = await json(created);

  assert.equal((await display('/api/lists')).status, 200);
  assert.equal((await display(`/api/lists/${list.id}`)).status, 200);
  const itemsRes = await display(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk' }) });
  assert.equal(itemsRes.status, 201);
  const [item] = await json(itemsRes);
  assert.equal((await display(`/api/lists/${list.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 200);
  assert.equal((await display(`/api/lists/${list.id}/clear-completed`, { method: 'POST' })).status, 200);
  assert.equal((await display(`/api/lists/${list.id}/reset`, { method: 'POST' })).status, 200);
  assert.equal((await display(`/api/lists/${list.id}/reorder`, { method: 'POST', body: JSON.stringify({ itemIds: [] }) })).status, 200);
  assert.equal((await display(`/api/lists/${list.id}/groups`, { method: 'PUT', body: JSON.stringify({ groups: [] }) })).status, 200);

  // Still can't touch admin-only resources.
  assert.equal((await display('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Nope', color: '#000000' }) })).status, 403);
});

test('lists: deleting a list cascades its items and groups', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
  const [item] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk' }) }));
  await request(`/api/lists/${list.id}/groups`, { method: 'PUT', body: JSON.stringify({ groups: [{ kind: 'category', name: 'Dairy' }] }) });

  assert.equal((await request(`/api/lists/${list.id}`, { method: 'DELETE' })).status, 200);

  const itemRow = await env.DB.prepare('SELECT id FROM list_items WHERE id = ?').bind(item.id).first();
  assert.equal(itemRow, null);
  const groupRows = await env.DB.prepare('SELECT * FROM list_groups WHERE list_id = ?').bind(list.id).all();
  assert.equal((groupRows as any).results.length, 0);
});

test('lists: an unknown or invalid memberId is dropped, not stored', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping', memberIds: ['ghost'] }) }));
  assert.deepEqual(list.memberIds, []);

  const [item] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Milk', memberId: 'ghost' }) }));
  assert.equal(item.memberId, null);
});

test('lists: items link to an event (validated on write, never cascaded); event items + linkedItemCount', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const cal = await json(await request('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Home' }) }));
  const ev = await json(await request('/api/events', { method: 'POST', body: JSON.stringify({ calendarId: cal.id, title: 'Soccer', start: '2030-01-01T16:00:00Z', end: '2030-01-01T17:00:00Z', allDay: false }) }));
  const todo = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'To do', kind: 'todo' }) }));
  const shop = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Shop', kind: 'shopping' }) }));

  const bad = await request(`/api/lists/${todo.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'x', eventId: 'nope' }) });
  assert.equal(bad.status, 400);
  assert.equal((await json(bad)).error, 'event not found');

  const [cleats] = await json(await request(`/api/lists/${todo.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Cleats', eventId: ev.id }) }));
  assert.equal(cleats.eventId, ev.id);
  const [water] = await json(await request(`/api/lists/${shop.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Water' }) }));
  assert.equal(water.eventId, null);
  assert.equal((await request(`/api/lists/${shop.id}/items/${water.id}`, { method: 'PATCH', body: JSON.stringify({ eventId: 'nope' }) })).status, 400);
  assert.equal((await json(await request(`/api/lists/${shop.id}/items/${water.id}`, { method: 'PATCH', body: JSON.stringify({ eventId: ev.id, done: true }) }))).eventId, ev.id);

  const items = await json(await request(`/api/events/${ev.id}/items`));
  assert.deepEqual(items.map((i: any) => [i.title, i.listName, i.done]), [['Cleats', 'To do', false], ['Water', 'Shop', true]]);
  const [inst] = await json(await request('/api/events?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z'));
  assert.equal(inst.linkedItemCount, 1, 'open items only');

  // A display key can read them; unlinking with null works; deleting the event leaves the item.
  const displayKey = await json(await request('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) }));
  assert.equal((await request(`/api/events/${ev.id}/items`, {}, displayKey.key)).status, 200);
  assert.equal((await json(await request(`/api/lists/${shop.id}/items/${water.id}`, { method: 'PATCH', body: JSON.stringify({ eventId: null }) }))).eventId, null);
  await request(`/api/events/${ev.id}`, { method: 'DELETE' });
  const detail = await json(await request(`/api/lists/${todo.id}`));
  assert.equal(detail.items[0].eventId, ev.id);
});

test('lists: important open items sort first (server-side), manual order kept within each priority', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'To do', kind: 'todo' }) }));
  const [a, b, c, d] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'A' }, { title: 'B' }, { title: 'C', priority: 'high' }, { title: 'D' }]) }));
  assert.equal(a.priority, 'normal');
  assert.equal(c.priority, 'high');
  const titles = async () => (await json(await request(`/api/lists/${list.id}`))).items.map((i: any) => i.title);
  assert.deepEqual(await titles(), ['C', 'A', 'B', 'D']);

  const patched = await json(await request(`/api/lists/${list.id}/items/${d.id}`, { method: 'PATCH', body: JSON.stringify({ priority: 'high' }) }));
  assert.equal(patched.priority, 'high');
  assert.deepEqual(await titles(), ['C', 'D', 'A', 'B']);
  await request(`/api/lists/${list.id}/reorder`, { method: 'POST', body: JSON.stringify({ itemIds: [b.id, d.id, a.id, c.id] }) });
  assert.deepEqual(await titles(), ['D', 'C', 'B', 'A']);

  // A done important item no longer jumps the queue.
  await request(`/api/lists/${list.id}/items/${d.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  assert.deepEqual(await titles(), ['C', 'B', 'D', 'A']);
  assert.equal((await request(`/api/lists/${list.id}/items/${a.id}`, { method: 'PATCH', body: JSON.stringify({ priority: 'critical' }) })).status, 400);
});

test('lists: sortBy orders items - manual/priority (priority, overdue first), added, due (undated last), alpha (case-insensitive)', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Chores', kind: 'todo' }) }));
  assert.equal(list.sortBy, 'manual');
  await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([
    { title: 'fig' },
    { title: 'banana', dueDate: '2999-01-02' },
    { title: 'Apple', priority: 'low' },
    { title: 'cherry', priority: 'urgent', dueDate: '2999-01-05' },
    { title: 'date', dueDate: '2000-01-01' }, // overdue
    { title: 'Elder', priority: 'high' }, // the legacy value, still valid
  ]) });
  const order = async (sortBy: string) => {
    const patched = await json(await request(`/api/lists/${list.id}`, { method: 'PATCH', body: JSON.stringify({ sortBy }) }));
    assert.equal(patched.sortBy, sortBy);
    return (await json(await request(`/api/lists/${list.id}`))).items.map((i: any) => i.title);
  };
  assert.deepEqual(await order('manual'), ['cherry', 'Elder', 'date', 'fig', 'banana', 'Apple']);
  assert.deepEqual(await order('priority'), ['cherry', 'Elder', 'date', 'banana', 'fig', 'Apple']);
  assert.deepEqual(await order('added'), ['Elder', 'date', 'cherry', 'Apple', 'banana', 'fig']); // same instant: last added first
  assert.deepEqual(await order('due'), ['date', 'banana', 'cherry', 'fig', 'Apple', 'Elder']);
  assert.deepEqual(await order('alpha'), ['Apple', 'banana', 'cherry', 'date', 'Elder', 'fig']);
  assert.equal((await request(`/api/lists/${list.id}`, { method: 'PATCH', body: JSON.stringify({ sortBy: 'random' }) })).status, 400);

  // Overdue only boosts open items: once done, "date" falls back to its manual place.
  const date = (await json(await request(`/api/lists/${list.id}`))).items.find((i: any) => i.title === 'date');
  await request(`/api/lists/${list.id}/items/${date.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  assert.deepEqual(await order('manual'), ['cherry', 'Elder', 'fig', 'banana', 'date', 'Apple']);
});

test('lists: steps - inline on items, CRUD, reorder; last step completes the item, unticking re-opens it', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Living room reset', kind: 'reusable' }) }));
  const [item, plain] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'Tidy', steps: ['Toys', ' Cushions '] }, { title: 'Vacuum' }]) }));
  assert.deepEqual(item.steps.map((st: any) => [st.title, st.done, st.sort]), [['Toys', false, 0], ['Cushions', false, 1]]);
  assert.deepEqual([item.stepsDone, item.stepsTotal, plain.stepsTotal, plain.steps], [0, 2, 0, []]);
  const base = `/api/lists/${list.id}/items/${item.id}/steps`;

  let res = await request(base, { method: 'POST', body: JSON.stringify({ title: 'Blanket' }) });
  assert.equal(res.status, 200);
  let got = await json(res);
  const [toys, cushions, blanket] = got.steps;
  assert.deepEqual([blanket.title, blanket.sort, got.stepsTotal], ['Blanket', 2, 3]);
  assert.equal((await request(base, { method: 'POST', body: JSON.stringify({ title: '  ' }) })).status, 400);

  got = await json(await request(`${base}/reorder`, { method: 'POST', body: JSON.stringify({ stepIds: [blanket.id, toys.id, cushions.id] }) }));
  assert.deepEqual(got.steps.map((st: any) => st.title), ['Blanket', 'Toys', 'Cushions']);
  got = await json(await request(`${base}/${toys.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Put toys away' }) }));
  assert.equal(got.steps[1].title, 'Put toys away');
  // GET carries steps too, in order.
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.deepEqual(detail.items.find((i: any) => i.id === item.id).steps.map((st: any) => st.title), ['Blanket', 'Put toys away', 'Cushions']);

  // Ticking steps: the last open one completes the item.
  got = await json(await request(`${base}/${toys.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) }));
  assert.deepEqual([got.done, got.stepsDone], [false, 1]);
  await request(`${base}/${blanket.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  got = await json(await request(`${base}/${cushions.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) }));
  assert.deepEqual([got.done, got.stepsDone, typeof got.doneAt], [true, 3, 'string']);

  // Unticking a step of a done item re-opens it; adding a step does too.
  got = await json(await request(`${base}/${cushions.id}`, { method: 'PATCH', body: JSON.stringify({ done: false }) }));
  assert.deepEqual([got.done, got.doneAt, got.stepsDone], [false, null, 2]);
  // Deleting the only open step leaves every remaining step done: the item is done.
  got = await json(await request(`${base}/${cushions.id}`, { method: 'DELETE' }));
  assert.deepEqual([got.done, got.stepsTotal], [true, 2]);
  got = await json(await request(base, { method: 'POST', body: JSON.stringify({ title: 'Lamp' }) }));
  assert.deepEqual([got.done, got.stepsDone, got.stepsTotal], [false, 2, 3]);

  // Ticking the item ticks every step; unticking it unticks them.
  got = await json(await request(`/api/lists/${list.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) }));
  assert.deepEqual([got.done, got.stepsDone, got.steps.every((st: any) => st.done)], [true, 3, true]);
  got = await json(await request(`/api/lists/${list.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ done: false }) }));
  assert.equal(got.stepsDone, 0);

  // 404s: unknown step, a step addressed through another item or list.
  assert.equal((await request(`${base}/nope`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 404);
  assert.equal((await request(`/api/lists/${list.id}/items/${plain.id}/steps/${toys.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 404);
  assert.equal((await request(`/api/lists/${list.id}/items/${plain.id}/steps/${toys.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await request(`/api/lists/other/items/${item.id}/steps`, { method: 'POST', body: JSON.stringify({ title: 'x' }) })).status, 404);

  // Deleting the item cascades its steps.
  await request(`/api/lists/${list.id}/items/${item.id}`, { method: 'DELETE' });
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM list_item_steps').first<{ n: number }>())!.n, 0);
});

test('lists: reset on a reusable list unticks steps too (done items and part-done ones)', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Bedtime', kind: 'reusable' }) }));
  const [bath, teeth] = await json(await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ title: 'Bath', steps: ['Run', 'Wash'] }, { title: 'Teeth', steps: ['Brush', 'Floss'] }]) }));
  await request(`/api/lists/${list.id}/items/${bath.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  await request(`/api/lists/${list.id}/items/${teeth.id}/steps/${teeth.steps[0].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  const reset = await json(await request(`/api/lists/${list.id}/reset`, { method: 'POST' }));
  assert.equal(reset.reset, 1);
  const items = (await json(await request(`/api/lists/${list.id}`))).items;
  assert.deepEqual(items.map((i: any) => [i.done, i.stepsDone]), [[false, 0], [false, 0]]);
});

test('lists: a display key can work steps', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const displayKey = await json(await request('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) }));
  const display = (p: string, init: RequestInit = {}) => request(p, init, displayKey.key);
  const list = await json(await display('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Chores', kind: 'todo' }) }));
  const [item] = await json(await display(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Room', steps: ['Bed'] }) }));
  const base = `/api/lists/${list.id}/items/${item.id}/steps`;
  const added = await display(base, { method: 'POST', body: JSON.stringify({ title: 'Floor' }) });
  assert.equal(added.status, 200);
  const floor = (await json(added)).steps[1];
  assert.equal((await display(`${base}/reorder`, { method: 'POST', body: JSON.stringify({ stepIds: [floor.id, item.steps[0].id] }) })).status, 200);
  assert.equal((await display(`${base}/${floor.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })).status, 200);
  assert.equal((await display(`${base}/${floor.id}`, { method: 'DELETE' })).status, 200);
});

test('lists: a client-made item id makes a replayed add idempotent; the same id on another list is a conflict', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
  const other = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Hardware', kind: 'shopping' }) }));
  const id = '5b0c1a52-6a7e-4c1e-9f55-2f1f4b1f3d11';

  const first = await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ id, title: 'Milk' }) });
  assert.equal(first.status, 201);
  assert.equal((await json(first))[0].id, id);
  // Ticked on another device before the replay lands: the replay must not reset or duplicate it.
  await request(`/api/lists/${list.id}/items/${id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  const again = await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ id, title: 'Milk' }, { title: 'Eggs' }]) });
  assert.equal(again.status, 201);
  const out = await json(again);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, id);
  assert.equal(out[0].done, true);
  assert.equal(out[1].title, 'Eggs');
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.equal(detail.items.filter((i: any) => i.title === 'Milk').length, 1);

  assert.equal((await request(`/api/lists/${other.id}/items`, { method: 'POST', body: JSON.stringify({ id, title: 'Milk' }) })).status, 409);
  assert.equal((await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ id: 'not-a-uuid', title: 'Milk' }) })).status, 400);
  const dup = '7c2d2b63-7b8f-4d2f-8a66-3a2a5c2a4e22';
  assert.equal((await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify([{ id: dup, title: 'A' }, { id: dup, title: 'B' }]) })).status, 400);
});

test('lists: PUT /api/lists/order saves the family order; new lists go last', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const make = async (name: string, kind = 'todo') => (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name, kind }) }))).id as string;
  const a = await make('Chores'), b = await make('Groceries', 'shopping'), c = await make('Packing', 'reusable');
  const names = async (q = '') => (await json(await request(`/api/lists${q}`))).map((l: any) => l.name);
  assert.deepEqual(await names(), ['Chores', 'Groceries', 'Packing']);

  const rev0 = (await json(await request('/api/rev'))).rev;
  const res = await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [c, a, b] }) });
  assert.equal(res.status, 200);
  assert.deepEqual(await names(), ['Packing', 'Chores', 'Groceries']);
  assert.ok((await json(await request('/api/rev'))).rev > rev0, 'emits a list change');

  await make('Hardware', 'shopping');
  assert.deepEqual(await names(), ['Packing', 'Chores', 'Groceries', 'Hardware']);
});

test('lists: order keeps lists left out (archived, other sections) in place after the given ones', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const make = async (name: string) => (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name, kind: 'todo' }) }))).id as string;
  const a = await make('A'), b = await make('B'), c = await make('C'), d = await make('D');
  await request(`/api/lists/${b}`, { method: 'PATCH', body: JSON.stringify({ archived: true }) });
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [d, a] }) })).status, 200);
  assert.deepEqual((await json(await request('/api/lists?archived=true'))).map((l: any) => l.name), ['D', 'A', 'B', 'C']);
  // An archived list can be placed too.
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [b, c] }) })).status, 200);
  assert.deepEqual((await json(await request('/api/lists?archived=true'))).map((l: any) => l.name), ['B', 'C', 'D', 'A']);
});

test('lists: order rejects unknown or repeated ids and changes nothing', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const a = (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'A', kind: 'todo' }) }))).id;
  const b = (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'B', kind: 'todo' }) }))).id;
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [b, 'nope'] }) })).status, 400);
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [b, b] }) })).status, 400);
  assert.deepEqual((await json(await request('/api/lists'))).map((l: any) => l.id), [a, b]);
});

test('lists: order is for parent devices - a display key may not set it, no key may not', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const a = (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'A', kind: 'todo' }) }))).id;
  const b = (await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'B', kind: 'todo' }) }))).id;
  const displayKey = await json(await request('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) }));
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [b, a] }) }, displayKey.key)).status, 403);
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [b, a] }) })).status, 200);
  assert.equal((await request('/api/lists/order', { method: 'PUT', body: JSON.stringify({ ids: [a, b] }) }, 'fc_wrong')).status, 401);
  assert.deepEqual((await json(await request('/api/lists'))).map((l: any) => l.id), [b, a]);
});

test('lists: itemsRev goes up when a list\'s items or steps change, and only that list\'s', async () => {
  const env = makeEnv();
  const request = makeApp(env);
  const a = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'A', kind: 'todo' }) }));
  const b = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'B', kind: 'todo' }) }));
  const revs = async () => Object.fromEntries((await json(await request('/api/lists'))).map((l: any) => [l.name, l.itemsRev]));
  let last = await revs();
  assert.equal(typeof last.A, 'number');
  const bumped = async (what: string) => {
    const now = await revs();
    assert.ok(now.A > last.A, `${what} bumps A`);
    assert.equal(now.B, last.B, `${what} leaves B`);
    last = now;
  };
  const [item] = await json(await request(`/api/lists/${a.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Tidy' }) }));
  await bumped('add');
  await request(`/api/lists/${a.id}/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ title: 'Tidy up' }) });
  await bumped('edit');
  const withStep = await json(await request(`/api/lists/${a.id}/items/${item.id}/steps`, { method: 'POST', body: JSON.stringify({ title: 'Toys' }) }));
  await bumped('add step');
  await request(`/api/lists/${a.id}/items/${item.id}/steps/${withStep.steps[0].id}`, { method: 'DELETE' });
  await bumped('delete step');
  await request(`/api/lists/${a.id}/items/${item.id}`, { method: 'DELETE' });
  await bumped('delete');
  const detail = await json(await request(`/api/lists/${a.id}`));
  assert.equal(detail.list.itemsRev, last.A);
});

test('lists: concurrent retries return one original item and its original steps', async () => {
  const env = makeEnv();
  const db = env.DB;
  let readers = 0;
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  env.DB = new Proxy(db, { get(target, prop) {
    if (prop !== 'prepare') { const value = Reflect.get(target, prop, target); return typeof value === 'function' ? value.bind(target) : value; }
    return (sql: string) => {
      const stmt = target.prepare(sql);
      if (!sql.startsWith('SELECT id, list_id FROM list_items WHERE id IN')) return stmt;
      return { bind(...args: unknown[]) {
        const bound = stmt.bind(...args);
        return { async all() {
          const result = await bound.all();
          if (++readers === 3) release();
          await barrier;
          return result;
        } };
      } };
    };
  } });
  const request = makeApp(env);
  const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Our Family groceries', kind: 'shopping' }) }));
  const id = crypto.randomUUID();
  const add = (title: string) => request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ id, title, steps: ['Check pantry'] }) });
  const responses = await Promise.all([add('Milk'), add('Eggs'), add('Bread')]);
  assert.deepEqual(responses.map(r => r.status), [201, 201, 201]);
  const answers = await Promise.all(responses.map(json));
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  const detail = await json(await request(`/api/lists/${list.id}`));
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0].steps.length, 1);
});

test('lists: the same client UUID is isolated between households', async () => {
  const id = crypto.randomUUID();
  for (const title of ['Milk', 'Eggs']) {
    const request = makeApp(makeEnv());
    const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
    const response = await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ id, title }) });
    assert.equal(response.status, 201);
    assert.equal((await json(response))[0].title, title);
  }
});


test('lists: a replay whose item disappears returns a conflict, never null', async () => {
  for (const move of [false, true]) {
    const env = makeEnv();
    const request = makeApp(env);
    const list = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) }));
    const other = await json(await request('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Weekend', kind: 'todo' }) }));
    const id = crypto.randomUUID();
    const input = { id, title: 'Milk' };
    await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify(input) });
    const db = env.DB;
    env.DB = new Proxy(db, { get(target, prop) {
      if (prop === 'prepare') return (sql: string) => {
        if (sql === 'SELECT * FROM list_items WHERE id = ? AND list_id = ?') {
          if (move) target.prepare('UPDATE list_items SET list_id = ? WHERE id = ?').bind(other.id, id).run();
          else target.prepare('DELETE FROM list_items WHERE id = ?').bind(id).run();
        }
        return target.prepare(sql);
      };
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    const response = await request(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify(input) });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'item no longer on this list' });
  }
});
