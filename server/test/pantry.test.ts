import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import similarFood from './fixtures/similar-food.json' with { type: 'json' };
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { foodMatches, expiryStatus, rankRecipes } from '../src/pantry.ts';
import { similarRecipes } from '../src/pantry-similar.ts';
import { todayIn } from '../src/routes/lists.ts';
import { runNotifications } from '../src/notify.ts';
import type { PantryItem } from '../src/pantry.ts';
import type { Env } from '../src/env.ts';

// Keep the shared relative-date fixtures stable when the suite crosses midnight.
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-24T12:00:00Z') });

function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: 'test-admin', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const request = (path: string, method = 'GET', body?: unknown, key = 'test-admin') => app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
  const json = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
    const res = await request(path, method, body); const data = await res.json();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(data)}`); return data;
  };
  return { env, request, json };
}
// The household's today (no timezone set: the host's), and n days from it.
const today = todayIn(null);
const inDays = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test('pantry: got-on dates round trip, stay independent of use-by, and clear explicitly', async () => {
  const { json, request } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${list.id}`;
  const [rice, milk] = await json(`${base}/items`, 'POST', [
    { title: 'Rice' }, { title: 'Milk', gotOn: inDays(-2), dueDate: inDays(2) },
  ]);
  assert.equal(rice.gotOn, null); // API callers do not get an invented purchase date.
  assert.equal(milk.gotOn, inDays(-2));
  assert.equal((await json(base)).items.find((i: any) => i.id === milk.id).gotOn, inDays(-2));
  assert.equal((await json('/api/pantry/expiring')).items.find((i: any) => i.id === milk.id).gotOn, inDays(-2));
  const changed = await json(`${base}/items/${milk.id}`, 'PATCH', { gotOn: inDays(-1) });
  assert.equal(changed.gotOn, inDays(-1));
  assert.equal(changed.dueDate, inDays(2));
  assert.equal((await json(`${base}/items/${milk.id}`, 'PATCH', { quantity: '1 gallon' })).gotOn, inDays(-1));
  assert.equal((await json(`${base}/items/${milk.id}`, 'PATCH', { gotOn: null })).gotOn, null);
  for (const gotOn of ['yesterday', '2026-02-30', '2026-13-01']) {
    assert.equal((await request(`${base}/items`, 'POST', { title: 'Eggs', gotOn })).status, 400);
    assert.equal((await request(`${base}/items/${milk.id}`, 'PATCH', { gotOn })).status, 400);
  }
});

test('pantry: MCP adds, edits and clears got-on dates', async () => {
  const { json, request } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  let id = 0;
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await request('/mcp', 'POST', { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    const data = await res.json() as any;
    assert.notEqual(data.result?.isError, true, JSON.stringify(data));
    return data.result.structuredContent;
  };
  await tool('add_list_items', { listId: list.id, items: [{ title: 'Milk', gotOn: inDays(-2) }, { title: 'Rice', gotOn: null }] });
  const milk = (await json(`/api/lists/${list.id}`)).items.find((i: any) => i.title === 'Milk');
  assert.equal(milk.gotOn, inDays(-2));
  await tool('update_list_item', { list: list.id, itemId: milk.id, gotOn: inDays(-1) });
  assert.equal((await json(`/api/lists/${list.id}`)).items.find((i: any) => i.id === milk.id).gotOn, inDays(-1));
  await tool('update_list_item', { list: list.id, itemId: milk.id, gotOn: null });
  assert.equal((await json(`/api/lists/${list.id}`)).items.find((i: any) => i.id === milk.id).gotOn, null);
});

test('pantry: names match when they are the same food', () => {
  assert.ok(foodMatches('Chicken breast', 'chicken breasts'));
  assert.ok(foodMatches('Chicken', 'Boneless chicken thighs')); // a cut of what you have
  assert.ok(foodMatches('Tomatoes', 'cherry tomatoes')); // a variety
  assert.ok(foodMatches('Spinach', 'Fresh baby spinach'));
  assert.ok(foodMatches('Greek yogurt', 'yogurt'));
  assert.ok(foodMatches('Ground beef', 'lean ground beef'));
  assert.ok(!foodMatches('Milk', 'coconut milk')); // a different food
  assert.ok(!foodMatches('Butter', 'peanut butter'));
  assert.ok(!foodMatches('Potatoes', 'sweet potatoes'));
  assert.ok(!foodMatches('Garlic', 'garlic powder'));
  assert.ok(!foodMatches('Rice', 'rice vinegar'));
  assert.ok(!foodMatches('', 'rice'));
  // Ambiguous colors name a different food: green beans aren't beans, brown sugar isn't sugar.
  assert.ok(!foodMatches('Beans', 'green beans'));
  assert.ok(!foodMatches('Sugar', 'brown sugar'));
  assert.ok(!foodMatches('Peppers', 'black pepper'));
  assert.ok(foodMatches('Peppers', 'red peppers'));
});

test('pantry: use-by status counts days in the household calendar', () => {
  assert.deepEqual(expiryStatus('2026-11-06', '2026-11-08'), { daysLeft: -2, status: 'expired' });
  assert.deepEqual(expiryStatus('2026-11-08', '2026-11-08'), { daysLeft: 0, status: 'today' });
  assert.deepEqual(expiryStatus('2026-11-11', '2026-11-08'), { daysLeft: 3, status: 'soon' });
  assert.deepEqual(expiryStatus('2026-11-12', '2026-11-08'), { daysLeft: 4, status: 'later' });
  assert.deepEqual(expiryStatus('2027-01-01', '2026-12-30'), { daysLeft: 2, status: 'soon' }); // across a year
  assert.equal(expiryStatus(null, '2026-11-08'), null);
  assert.equal(expiryStatus('soon-ish', '2026-11-08'), null); // not a date: no status rather than a wrong one
});

test('pantry: a pantry list keeps use-by dates, sorted soonest first, with expired items counted', async () => {
  const { json } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  // A to-do list underneath, so apps that know only todo, shopping and reusable keep working.
  assert.deepEqual([list.kind, list.purpose], ['todo', 'pantry']);
  assert.equal(list.sortBy, 'due'); // soonest use-by first
  assert.equal(list.groupBy, 'category'); // by where it's kept
  assert.equal(list.keepChecked, false); // used up moves to Done
  assert.equal(list.catalog, null);
  assert.equal(list.isDefault, false);
  await json(`/api/lists/${list.id}/items`, 'POST', [
    { title: 'Rice', category: 'Pantry' },
    { title: 'Yogurt', category: 'Fridge', dueDate: inDays(3) },
    { title: 'Spinach', category: 'Fridge', dueDate: inDays(-1), quantity: '1 bag' },
  ]);
  const detail = await json(`/api/lists/${list.id}`);
  assert.deepEqual(detail.items.map((i: any) => i.title), ['Spinach', 'Yogurt', 'Rice']);
  assert.equal(detail.list.overdueCount, 1);
  assert.equal(detail.items[0].category, 'Fridge'); // kept as given, nothing filled from the grocery catalog
  // Renaming keeps it a pantry list; purpose null makes it a plain to-do list, with a to-do's view.
  assert.equal((await json(`/api/lists/${list.id}`, 'PATCH', { name: 'Fridge' })).purpose, 'pantry');
  const plain = await json(`/api/lists/${list.id}`, 'PATCH', { purpose: null });
  assert.deepEqual([plain.kind, plain.purpose, plain.sortBy, plain.groupBy, plain.itemCount], ['todo', null, 'manual', 'none', 3]);
  const back = await json(`/api/lists/${list.id}`, 'PATCH', { purpose: 'pantry' });
  assert.deepEqual([back.purpose, back.sortBy, back.groupBy], ['pantry', 'due', 'category']);
  // Another kind is never a pantry list.
  const shopping = await json(`/api/lists/${list.id}`, 'PATCH', { kind: 'shopping' });
  assert.deepEqual([shopping.kind, shopping.purpose, shopping.sortBy], ['shopping', null, 'aisle']);
});

test('pantry: purpose pantry needs a to-do list', async () => {
  const { json, request } = fixture();
  assert.equal((await request('/api/lists', 'POST', { name: 'Kitchen', kind: 'shopping', purpose: 'pantry' })).status, 400);
  const chores = await json('/api/lists', 'POST', { name: 'Packing', kind: 'reusable' });
  assert.equal((await request(`/api/lists/${chores.id}`, 'PATCH', { purpose: 'pantry' })).status, 400);
  assert.equal((await json('/api/lists', 'POST', { name: 'Chores', kind: 'todo' })).purpose, null);
});

test('pantry: items move only between pantry lists, and pantry food stays off the Board', async () => {
  const { json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const garage = await json('/api/lists', 'POST', { name: 'Garage', kind: 'todo', purpose: 'pantry' });
  const chores = await json('/api/lists', 'POST', { name: 'Chores', kind: 'todo' });
  const [milk] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Milk', dueDate: today }]);
  await json(`/api/lists/${chores.id}/items`, 'POST', [{ title: 'Return library books', dueDate: today }]);
  assert.equal((await request(`/api/lists/${kitchen.id}/items/move`, 'POST', { itemIds: [milk.id], toListId: chores.id })).status, 400);
  await json(`/api/lists/${kitchen.id}/items/move`, 'POST', { itemIds: [milk.id], toListId: garage.id });
  // The Board lists to-dos that are due; milk to use today isn't one.
  const board = await json('/api/board');
  assert.ok(JSON.stringify(board).includes('Return library books'));
  assert.ok(!JSON.stringify(board).includes('"Milk"'));
});

test('pantry: only a shopping list can be a default, not a pantry', async () => {
  const { json, request } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  assert.equal((await request(`/api/lists/${list.id}`, 'PATCH', { isDefault: true })).status, 400);
});

test('pantry: expiring lists open pantry items due within the window, across pantry lists only', async () => {
  const { json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const garage = await json('/api/lists', 'POST', { name: 'Garage freezer', kind: 'todo', purpose: 'pantry' });
  const todo = await json('/api/lists', 'POST', { name: 'Chores', kind: 'todo' });
  const [, used] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [
    { title: 'Milk', category: 'Fridge', dueDate: inDays(2), quantity: '½ gal' },
    { title: 'Bread', dueDate: inDays(1) },
    { title: 'Flour', dueDate: inDays(90) },
    { title: 'Salt' },
    { title: 'Spinach', dueDate: inDays(-2) },
  ]);
  await json(`/api/lists/${kitchen.id}/items/${used.id}`, 'PATCH', { done: true }); // used up: not expiring any more
  await json(`/api/lists/${garage.id}/items`, 'POST', [{ title: 'Peas', category: 'Freezer', dueDate: inDays(5) }]);
  await json(`/api/lists/${todo.id}/items`, 'POST', [{ title: 'Return library books', dueDate: inDays(1) }]);

  const week = await json('/api/pantry/expiring');
  assert.equal(week.today, today);
  assert.equal(week.days, 7);
  assert.deepEqual(week.items.map((i: any) => i.title), ['Spinach', 'Milk', 'Peas']);
  assert.deepEqual(week.items[0], { id: week.items[0].id, listId: kitchen.id, listName: 'Kitchen', memberId: null, listMemberIds: [], occasion: false, title: 'Spinach', quantity: null, kept: null, useBy: inDays(-2), gotOn: null, daysLeft: -2, status: 'expired' });
  assert.deepEqual({ kept: week.items[1].kept, quantity: week.items[1].quantity, status: week.items[1].status }, { kept: 'Fridge', quantity: '½ gal', status: 'soon' });
  assert.equal(week.items[2].listName, 'Garage freezer');

  assert.deepEqual((await json('/api/pantry/expiring?days=0')).items.map((i: any) => i.title), ['Spinach']); // expired and today
  assert.deepEqual((await json(`/api/pantry/expiring?days=365&listId=${garage.id}`)).items.map((i: any) => i.title), ['Peas']);
  assert.equal((await request('/api/pantry/expiring?days=-1')).status, 400);
  assert.equal((await request('/api/pantry/expiring?days=1000')).status, 400);
  assert.equal((await request('/api/pantry/expiring?days=two')).status, 400);
  assert.equal((await request(`/api/pantry/expiring?listId=${todo.id}`)).status, 404); // not a pantry list
  assert.equal((await request('/api/pantry/expiring?listId=nope')).status, 404);
});

test('pantry: suggestions rank recipes by what expires soonest and say what they use', async () => {
  const { json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [
    { title: 'Chicken', category: 'Fridge', dueDate: inDays(1) },
    { title: 'Spinach', category: 'Fridge', dueDate: inDays(0) },
    { title: 'Yogurt', category: 'Fridge', dueDate: inDays(6) },
    { title: 'Mystery cheese', category: 'Fridge', dueDate: inDays(2) },
    { title: 'Rice', category: 'Pantry' },
    { title: 'Milk', category: 'Fridge', dueDate: inDays(30) },
  ]);
  const curry = await json('/api/recipes', 'POST', { name: 'Chicken spinach curry', ingredients: [{ name: 'Chicken thighs', quantity: 1, unit: 'lb' }, { name: 'Baby spinach' }, { name: 'Rice' }, { name: 'Coconut milk' }, { name: 'Salt' }] });
  const salad = await json('/api/recipes', 'POST', { name: 'Spinach salad', ingredients: [{ name: 'Spinach' }, { name: 'Walnuts' }] });
  await json('/api/recipes', 'POST', { name: 'Parfait', ingredients: [{ name: 'Greek yogurt' }, { name: 'Granola' }] });
  await json('/api/recipes', 'POST', { name: 'Toast', ingredients: [{ name: 'Bread' }] }); // nothing expiring
  const old = await json('/api/recipes', 'POST', { name: 'Old chicken dish', ingredients: [{ name: 'Chicken' }] });
  await json(`/api/recipes/${old.id}`, 'PATCH', { archived: true }); // archived: never suggested
  await json('/api/recipes', 'POST', { name: 'Chicken stock', kind: 'basic', makes: '2 quarts', ingredients: [{ name: 'Chicken' }] }); // a basic isn't a meal

  const res = await json('/api/pantry/suggestions');
  assert.equal(res.days, 7);
  assert.deepEqual(res.suggestions.map((s: any) => s.recipe.name), ['Chicken spinach curry', 'Spinach salad', 'Parfait']);
  const [first] = res.suggestions;
  assert.equal(first.recipe.id, curry.id);
  assert.deepEqual(first.uses.map((u: any) => [u.title, u.ingredient, u.status]), [['Spinach', 'Baby spinach', 'today'], ['Chicken', 'Chicken thighs', 'soon']]);
  assert.deepEqual(first.alsoHave.map((h: any) => [h.title, h.ingredient]), [['Rice', 'Rice']]);
  assert.deepEqual(first.missing, ['Coconut milk']); // salt is assumed; Milk isn't coconut milk
  assert.ok(first.score > res.suggestions[1].score);
  assert.deepEqual(res.suggestions[1].missing, ['Walnuts']);
  assert.equal(res.suggestions[1].recipe.id, salad.id);
  // Expiring things no suggested recipe uses: ideas for an assistant, or a reminder.
  assert.deepEqual(res.unmatched.map((i: any) => i.title), ['Mystery cheese']);
  assert.deepEqual(res.expiring.map((i: any) => i.title), ['Spinach', 'Chicken', 'Mystery cheese', 'Yogurt']);

  assert.deepEqual((await json('/api/pantry/suggestions?limit=1')).suggestions.map((s: any) => s.recipe.name), ['Chicken spinach curry']);
  // A short window: only what's due by tomorrow drives the ranking.
  const soon = await json('/api/pantry/suggestions?days=1');
  assert.deepEqual(soon.suggestions.map((s: any) => s.recipe.name), ['Chicken spinach curry', 'Spinach salad']);
  assert.equal((await request('/api/pantry/suggestions?limit=0')).status, 400);
  assert.equal((await request('/api/pantry/suggestions?limit=51')).status, 400);
});

test('pantry: suggestions are empty, not an error, with no pantry or no recipes', async () => {
  const { json } = fixture();
  assert.deepEqual(await json('/api/pantry/suggestions'), { today, days: 7, expiring: [], suggestions: [], unmatched: [] });
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Milk', dueDate: inDays(1) }]);
  const res = await json('/api/pantry/suggestions');
  assert.deepEqual(res.suggestions, []);
  assert.deepEqual(res.unmatched.map((i: any) => i.title), ['Milk']);
});

test('pantry: export and import keep a pantry list, its got-on and use-by dates and where things are kept', async () => {
  const source = fixture();
  const list = await source.json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry', restock: true });
  await source.json(`/api/lists/${list.id}/items`, 'POST', [{ title: 'Milk', category: 'Fridge', gotOn: inDays(-3), dueDate: inDays(2) }]);
  const file = await source.json('/api/export');
  // A file without keepChecked (an older client's) still gets the to-do default: used up moves to Done.
  for (const l of file.lists) delete l.keepChecked;
  const target = fixture();
  await target.json('/api/import', 'POST', file);
  const [imported] = (await target.json('/api/lists')).filter((l: any) => l.purpose === 'pantry');
  assert.deepEqual([imported.name, imported.sortBy, imported.groupBy, imported.keepChecked, imported.restock], ['Kitchen', 'due', 'category', false, true]);
  assert.deepEqual((await target.json('/api/pantry/expiring')).items.map((i: any) => [i.title, i.kept, i.useBy, i.gotOn]), [['Milk', 'Fridge', inDays(2), inDays(-3)]]);
});

test('pantry: staples never match, one item per ingredient, and meal-kit ingredients are never missing', async () => {
  const { json } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [
    { title: 'Peppers', dueDate: inDays(1) },
    { title: 'Chicken breast', dueDate: inDays(2) },
    { title: 'Chicken thighs', dueDate: inDays(1) },
  ]);
  // "Salt and pepper" is a staple: it doesn't use up the peppers, and isn't missing either.
  await json('/api/recipes', 'POST', { name: 'Roast chicken', ingredients: [{ name: 'Chicken' }, { name: 'Salt and pepper' }, { name: 'Black pepper' }] });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', { title: 'Fajita spice', dueDate: today });
  await json('/api/recipes/import', 'POST', { source: 'kit', externalId: 'k1', name: 'Kit fajitas', servings: 2, ingredients: [{ text: 'Peppers' }, { text: '1 packet Fajita spice', name: 'Fajita spice', pantry: false }, { text: 'Tortillas' }] });
  const res = await json('/api/pantry/suggestions');
  const roast = res.suggestions.find((s: any) => s.recipe.name === 'Roast chicken');
  assert.deepEqual(roast.uses.map((u: any) => u.title), ['Chicken thighs']); // the sooner of the two, counted once
  assert.deepEqual(roast.missing, []);
  const fajitas = res.suggestions.find((s: any) => s.recipe.name === 'Kit fajitas');
  assert.deepEqual(fajitas.uses.map((u: any) => u.title), ['Fajita spice', 'Peppers']);
  assert.deepEqual(fajitas.missing, ['Tortillas']); // the spice ships in the kit
});

test('pantry: an older app saving a pantry list as todo keeps it a pantry list; an archived one is refused by listId', async () => {
  const { json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  // Apps from before purpose send the kind they know, and never purpose.
  assert.equal((await json(`/api/lists/${kitchen.id}`, 'PATCH', { kind: 'todo', name: 'Fridge' })).purpose, 'pantry');
  await json(`/api/lists/${kitchen.id}`, 'PATCH', { archived: true });
  const refused = await request(`/api/pantry/expiring?listId=${kitchen.id}`);
  assert.equal(refused.status, 404);
  assert.match(((await refused.json()) as { error: string }).error, /archived/);
});

test('pantry: a pantry list doesn\'t sync with a to-do app, and becoming one ends its link', async () => {
  const { env, json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const refused = await request(`/api/tasks/links/${kitchen.id}`, 'PUT', { accountId: 'ta', remoteId: 'p1' });
  assert.equal(refused.status, 400);
  const errands = await json('/api/lists', 'POST', { name: 'Errands', kind: 'todo' });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO task_accounts (id, kind, name, config, created_at) VALUES ('ta', 'todoist', 'alex@example.com', 'sealed', '2026-01-01')"),
    env.DB.prepare("INSERT INTO task_links (list_id, account_id, app, remote_id, remote_name, created_at) VALUES (?, 'ta', 'todoist', 'p1', 'Errands', '2026-01-01')").bind(errands.id),
  ]);
  await json(`/api/lists/${errands.id}`, 'PATCH', { purpose: 'pantry' });
  assert.equal(await env.DB.prepare('SELECT 1 FROM task_links WHERE list_id = ?').bind(errands.id).first(), null);
});

test('pantry: food stays out of a member\'s day and the daily summary', async () => {
  const { env, json } = fixture();
  await json('/api/settings', 'PATCH', { timezone: 'UTC' });
  const day = new Date().toISOString().slice(0, 10); // in the household's (UTC) day
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#5ae' });
  // Items assigned to Maya before the list became a pantry (or by an assistant) keep their assignee.
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Spinach', dueDate: day, memberId: maya.id }, { title: 'Pack lunch', dueDate: day, memberId: maya.id }]);
  await json(`/api/lists/${kitchen.id}`, 'PATCH', { purpose: 'pantry' });
  const chores = await json('/api/lists', 'POST', { name: 'Chores', kind: 'todo' });
  await json(`/api/lists/${chores.id}/items`, 'POST', [{ title: 'Return library books', dueDate: day, memberId: maya.id }]);
  const mine = JSON.stringify(await json(`/api/snapshot?member=${maya.id}`));
  assert.ok(mine.includes('Return library books'));
  assert.ok(!mine.includes('Spinach') && !mine.includes('Pack lunch'));
  await runNotifications(env, new Date(`${day}T07:30:00Z`));
  await runNotifications(env, new Date(`${day}T08:00:00Z`));
  const summary = (await json('/api/notifications')).find((n: any) => n.kind === 'summary');
  assert.match(summary.body, /Return library books/);
  assert.doesNotMatch(summary.body, /Spinach/);
});

test('pantry: with restock on, used-up food goes on the grocery list once, and a mis-tap takes it back off', async () => {
  const { json, request } = fixture();
  const groceries = await json('/api/lists', 'POST', { name: 'Groceries', kind: 'shopping', catalog: 'groceries' });
  const market = await json('/api/lists', 'POST', { name: 'Market', kind: 'shopping', catalog: 'groceries' });
  await json(`/api/lists/${market.id}`, 'PATCH', { isDefault: true }); // the default wins over the first
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry', restock: true });
  assert.equal(kitchen.restock, true);
  // Where milk goes is remembered from an earlier trip.
  const [old] = await json(`/api/lists/${market.id}/items`, 'POST', [{ title: 'Milk', store: 'Neighborhood market', aisle: 'Dairy', category: 'Dairy' }]);
  await json(`/api/lists/${market.id}/items/${old.id}`, 'DELETE');
  const [milk, eggs] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'milk', dueDate: inDays(1) }, { title: 'Eggs' }]);
  await json(`/api/lists/${market.id}/items`, 'POST', [{ title: 'eggs' }]); // already on the list

  await json(`/api/lists/${kitchen.id}/items/${milk.id}`, 'PATCH', { done: true });
  await json(`/api/lists/${kitchen.id}/items/${eggs.id}`, 'PATCH', { done: true });
  let items = (await json(`/api/lists/${market.id}`)).items;
  assert.deepEqual(items.map((i: any) => i.title).sort(), ['eggs', 'milk']); // eggs not twice
  const added = items.find((i: any) => i.title === 'milk');
  assert.deepEqual([added.store, added.aisle, added.category, added.done], ['Neighborhood market', 'Dairy', 'Dairy', false]);
  assert.equal((await json(`/api/lists/${groceries.id}`)).items.length, 0);

  // A mis-tap: unticking takes it back off, and only the one it added.
  await json(`/api/lists/${kitchen.id}/items/${milk.id}`, 'PATCH', { done: false });
  await json(`/api/lists/${kitchen.id}/items/${eggs.id}`, 'PATCH', { done: false });
  items = (await json(`/api/lists/${market.id}`)).items;
  assert.deepEqual(items.map((i: any) => i.title), ['eggs']);

  // Once it's bought (ticked on the grocery list), unticking the pantry item leaves it alone.
  await json(`/api/lists/${kitchen.id}/items/${milk.id}`, 'PATCH', { done: true });
  const again = (await json(`/api/lists/${market.id}`)).items.find((i: any) => i.title === 'milk');
  await json(`/api/lists/${market.id}/items/${again.id}`, 'PATCH', { done: true });
  await json(`/api/lists/${kitchen.id}/items/${milk.id}`, 'PATCH', { done: false });
  assert.ok((await json(`/api/lists/${market.id}`)).items.some((i: any) => i.id === again.id));

  // Off (the default), and on a list that stops being a pantry, nothing is added.
  assert.equal((await json(`/api/lists/${kitchen.id}`, 'PATCH', { purpose: null })).restock, false);
  const plain = await json('/api/lists', 'POST', { name: 'Fridge', kind: 'todo', purpose: 'pantry' });
  assert.equal(plain.restock, false);
  const [jam] = await json(`/api/lists/${plain.id}/items`, 'POST', [{ title: 'Jam' }]);
  await json(`/api/lists/${plain.id}/items/${jam.id}`, 'PATCH', { done: true });
  assert.ok(!(await json(`/api/lists/${market.id}`)).items.some((i: any) => i.title === 'Jam'));
  // Restock only means something on a pantry list.
  assert.equal((await json('/api/lists', 'POST', { name: 'Chores', kind: 'todo', restock: true })).restock, false);
  assert.equal((await request('/api/lists', 'POST', { name: 'X', kind: 'todo', restock: 'yes' })).status, 400);
});

test('pantry: with restock on and no Groceries list, checking food off just checks it off', async () => {
  const { json } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry', restock: true });
  const [milk] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Milk' }]);
  assert.equal((await json(`/api/lists/${kitchen.id}/items/${milk.id}`, 'PATCH', { done: true })).done, true);
});

test('pantry: ranking accepts unsorted pantry items without changing their order', async () => {
  const { json } = fixture();
  const first = await json('/api/recipes', 'POST', { name: 'Roast chicken', ingredients: [{ name: 'Chicken' }] });
  const second = await json('/api/recipes', 'POST', { name: 'Chicken soup', ingredients: [{ name: 'Chicken' }] });
  const item = (id: string, daysLeft: number | null): PantryItem => ({ id, title: 'Chicken', listId: 'kitchen', listName: 'Kitchen', quantity: null, kept: null, gotOn: null, useBy: null, daysLeft, status: null });
  const pantry = [item('undated', null), item('later', 3), item('soonest', 0)];
  const suggestions = rankRecipes([first, second], pantry, pantry.slice(1), today);
  assert.equal(suggestions.length, 2);
  for (const suggestion of suggestions) assert.deepEqual(suggestion.uses.map(i => i.id), ['soonest']);
  assert.deepEqual(pantry.map(i => i.id), ['undated', 'later', 'soonest']);
});

test('pantry: stocking after a grocery trip adds bought food got today, skips what is already there and reuses a known shelf life', async () => {
  const { json, request } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const old = await json('/api/lists', 'POST', { name: 'Old pantry', kind: 'todo', purpose: 'pantry' });
  const [, cheese] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Bread' }, { title: 'Cheese', gotOn: inDays(-20), dueDate: inDays(-6) }]);
  await json(`/api/lists/${kitchen.id}/items/${cheese.id}`, 'PATCH', { done: true }); // used up, so it can come back
  // Milk lasted 10 days last time, on another pantry list, used up but not cleared; yogurt had no got-on date.
  const [milk] = await json(`/api/lists/${old.id}/items`, 'POST', [{ title: 'milk', gotOn: inDays(-30), dueDate: inDays(-20) }, { title: 'Yogurt', dueDate: inDays(3) }]);
  await json(`/api/lists/${old.id}/items/${milk.id}`, 'PATCH', { done: true });

  const res = await json('/api/pantry/stock', 'POST', { listId: kitchen.id, items: [
    { title: 'Milk', quantity: '1 gallon' }, { title: 'Yogurt' }, { title: 'bread' }, { title: 'Apples', quantity: '6' }, { title: 'Cheese' },
  ] });
  assert.deepEqual(res.skipped, ['bread']);
  const byTitle = Object.fromEntries(res.added.map((i: any) => [i.title, i]));
  assert.deepEqual(Object.keys(byTitle).sort(), ['Apples', 'Cheese', 'Milk', 'Yogurt']);
  for (const i of res.added) { assert.equal(i.gotOn, today); assert.equal(i.category, null); assert.equal(i.listId, kitchen.id) }
  assert.equal(byTitle.Milk.quantity, '1 gallon');
  assert.equal(byTitle.Milk.dueDate, inDays(10)); // 10 days, from today
  assert.equal(byTitle.Cheese.dueDate, inDays(14)); // its last stay on this list
  assert.equal(byTitle.Yogurt.dueDate, null); // no got-on date: no shelf life to reuse
  assert.equal(byTitle.Apples.dueDate, null); // never invented
  assert.equal((await json(`/api/lists/${kitchen.id}`)).items.filter((i: any) => i.title.toLowerCase() === 'bread').length, 1);

  // Only a pantry list, and an unarchived one.
  const groceries = await json('/api/lists', 'POST', { name: 'Groceries', kind: 'shopping' });
  assert.equal((await request('/api/pantry/stock', 'POST', { listId: groceries.id, items: [{ title: 'Eggs' }] })).status, 404);
  await json(`/api/lists/${old.id}`, 'PATCH', { archived: true });
  assert.equal((await request('/api/pantry/stock', 'POST', { listId: old.id, items: [{ title: 'Eggs' }] })).status, 404);
  assert.equal((await request('/api/pantry/stock', 'POST', { listId: kitchen.id, items: [] })).status, 400);
});

test('pantry: stocking a big grocery trip keeps every statement under the 100 bound parameters D1 allows', async () => {
  const { env, json } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const old = await json('/api/lists', 'POST', { name: 'Old pantry', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Food 0' }, { title: 'Food 1' }]);
  // Food 149 (past the first 90 names): 5 days long ago, 10 days on its latest stay.
  await json(`/api/lists/${old.id}/items`, 'POST', [{ title: 'Food 149', gotOn: inDays(-60), dueDate: inDays(-55) }, { title: 'Food 149', gotOn: inDays(-20), dueDate: inDays(-10) }]);
  // Cloudflare D1 refuses a statement with more than 100 bound parameters; node:sqlite doesn't.
  const prepare = env.DB.prepare.bind(env.DB);
  (env.DB as any).prepare = (sql: string) => {
    const s: any = prepare(sql); const bind = s.bind.bind(s);
    s.bind = (...params: unknown[]) => { assert.ok(params.length <= 100, `${params.length} bound parameters: ${sql.slice(0, 60)}`); return bind(...params); };
    return s;
  };
  const res = await json('/api/pantry/stock', 'POST', { listId: kitchen.id, items: Array.from({ length: 150 }, (_, n) => ({ title: `Food ${n}` })) });
  assert.deepEqual(res.skipped, ['Food 0', 'Food 1']);
  assert.equal(res.added.length, 148);
  const byTitle = Object.fromEntries(res.added.map((i: any) => [i.title, i]));
  assert.equal(byTitle['Food 149'].dueDate, inDays(10));
  assert.equal(byTitle['Food 2'].dueDate, null);
});

test("pantry: a wall screen and a kid's device read Use it up like the pantry lists themselves", async () => {
  const { env, json } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Spinach', dueDate: inDays(1) }]);
  await json('/api/recipes', 'POST', { name: 'Spinach salad', ingredients: [{ name: 'Spinach' }] });
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#339966' });
  const wall = await json('/api/keys', 'POST', { name: 'Kitchen wall', scope: 'display' });
  const kid = await json('/api/keys', 'POST', { name: "Maya's tablet", scope: 'display' });
  await json(`/api/keys/${kid.id}`, 'PATCH', { kind: 'kid', owner: maya.id });
  const app = createApp();
  for (const key of [wall.key, kid.key]) {
    const get = (p: string) => app.request(p, { headers: { Authorization: `Bearer ${key}` } }, env);
    const ideas = await get('/api/pantry/suggestions?days=7');
    assert.equal(ideas.status, 200);
    assert.deepEqual(((await ideas.json()) as any).suggestions.map((s: any) => s.recipe.name), ['Spinach salad']);
    assert.equal((await get('/api/pantry/expiring')).status, 200);
    // Reading only: putting food away stays with a parent's device.
    const stock = await app.request('/api/pantry/stock', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ listId: kitchen.id, items: [{ title: 'Milk' }] }) }, env);
    assert.equal(stock.status, 403);
  }
  assert.deepEqual((await json(`/api/lists/${kitchen.id}`)).items.map((i: any) => i.title), ['Spinach'], 'nothing was put away');
});

test('pantry meal claims are exclusive, follow a rescheduled meal, and release when changed or cooked elsewhere', async () => {
  const { json } = fixture();
  const pantry = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${pantry.id}`;
  const [food] = await json(`${base}/items`, 'POST', [{ title: 'Soup', dueDate: today }]);
  const plan = { date: today, slot: 'lunch', title: 'Soup', pantryItemIds: [food.id] };
  const [a, b] = await Promise.all([json('/api/meals', 'POST', plan), json('/api/meals', 'POST', plan)]);
  const winner = [a, b].find(m => m.pantryItems?.length);
  assert.ok(winner);
  assert.equal([a, b].filter(m => m.pantryItems?.length).length, 1);
  const path = `/api/meals/${winner.id}`;
  await json(path, 'PATCH', { date: inDays(3) });
  assert.equal((await json('/api/pantry/suggestions')).expiring[0].plannedFor, inDays(3));
  assert.equal((await json(base)).items[0].plannedFor, inDays(3));
  await json(path, 'PATCH', { title: 'Sandwiches', pantryItemIds: [food.id] });
  assert.equal((await json(base)).items[0].plannedFor ?? null, null);
  const later = await json('/api/meals', 'POST', plan);
  const cooked = await json(`/api/meals/${later.id}`, 'PATCH', { status: 'prepared' });
  assert.equal(cooked.pantryReview, undefined);
  assert.equal((await json(base)).items[0].done, false);
  assert.equal((await json(base)).items[0].plannedFor ?? null, null);
});

test('pantry review is opt-in, respects a new claim and skips food moved out and back', async () => {
  const { json, request } = fixture();
  const pantry = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const occasion = await json('/api/lists', 'POST', { name: 'Picnic', kind: 'todo', purpose: 'pantry', startsOn: today, endsOn: today });
  const base = `/api/lists/${pantry.id}`;
  const [soup, rolls, chips] = await json(`${base}/items`, 'POST', ['Soup','Rolls','Chips'].map(title => ({ title, dueDate: today })));
  const meal = await json('/api/meals', 'POST', { date: today, slot: 'lunch', title: 'Lunch', pantryItemIds: [soup.id, rolls.id, chips.id] });
  const cooked = await json(`/api/meals/${meal.id}`, 'PATCH', { status: 'prepared', reviewPantry: true });
  assert.equal(cooked.status, 'prepared');
  assert.equal(cooked.pantryReview.items.length, 3);
  assert.equal((await json(base)).items.some((i: any) => i.done || i.plannedFor), false);
  await json('/api/meals', 'POST', { date: today, slot: 'dinner', title: 'Rolls', pantryItemIds: [rolls.id] });
  await json(`${base}/items/move`, 'POST', { toListId: occasion.id, itemIds: [chips.id] });
  await json(`/api/lists/${occasion.id}/items/move`, 'POST', { toListId: pantry.id, itemIds: [chips.id] });
  for (const [food, status] of [[soup, 200], [rolls, 409], [chips, 409]] as const) {
    assert.equal((await request(`${base}/items/${food.id}`, 'PATCH', { pantryAction: { action: 'used', reviewId: cooked.pantryReview.id } })).status, status);
  }
  assert.deepEqual((await json(base)).items.filter((i: any) => i.done).map((i: any) => i.title), ['Soup']);
  await json(`/api/meals/${meal.id}`, 'PATCH', { status: 'planned' });
  assert.equal((await json(base)).items.find((i: any) => i.id === soup.id).done, true);
});

test('pantry actions restock used food, skip tossed food, and undo both', async () => {
  const { json } = fixture();
  const grocery = await json('/api/lists', 'POST', { name: 'Groceries', kind: 'shopping' });
  const pantry = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry', restock: true });
  const base = `/api/lists/${pantry.id}`;
  const [soup, milk] = await json(`${base}/items`, 'POST', [{ title: 'Soup', quantity: 'x3' }, { title: 'Milk' }]);
  const used = await json(`${base}/items/${soup.id}`, 'PATCH', { pantryAction: { action: 'used' } });
  const tossed = await json(`${base}/items/${milk.id}`, 'PATCH', { pantryAction: { action: 'tossed' } });
  assert.equal(used.done, true);
  assert.equal(used.quantity, 'x3');
  assert.equal(tossed.done, true);
  assert.deepEqual((await json(`/api/lists/${grocery.id}`)).items.map((i: any) => i.title), ['Soup']);
  for (const item of [used, tossed]) {
    assert.equal((await json(`${base}/items/${item.id}`, 'PATCH', { pantryAction: { action: 'undo', undoId: item.pantryUndoId } })).done, false);
  }
  assert.deepEqual((await json(`/api/lists/${grocery.id}`)).items, []);
});

test('pantry claims suppress suggestions and drop permanently on manual check-off, unlink or meal deletion', async () => {
  const { json } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${list.id}`;
  const [spinach, beans] = await json(`${base}/items`, 'POST', [{ title: 'Spinach', dueDate: today }, { title: 'Beans', dueDate: inDays(1) }]);
  const recipe = await json('/api/recipes', 'POST', { name: 'Spinach and beans', ingredients: [{ name: 'Spinach' }, { name: 'Beans' }] });
  const ideas = await json('/api/pantry/suggestions');
  const ids = ideas.suggestions[0].uses.map((i: any) => i.id);
  assert.deepEqual(ids, [spinach.id, beans.id]);
  const before = (await json(base)).list.itemsRev;
  const meal = await json('/api/meals', 'POST', { date: today, slot: 'dinner', recipeId: recipe.id, pantryItemIds: ids });
  const path = `/api/meals/${meal.id}`;
  assert.equal((await json('/api/pantry/suggestions')).suggestions.length, 0);
  assert.ok((await json(base)).list.itemsRev > before);
  await json(path, 'PATCH', { removePantryItemIds: [spinach.id] });
  assert.deepEqual((await json('/api/pantry/suggestions')).suggestions[0].uses.map((i: any) => i.id), [spinach.id]);
  const beanPath = `${base}/items/${beans.id}`;
  await json(beanPath, 'PATCH', { done: true });
  await json(beanPath, 'PATCH', { done: false });
  assert.equal((await json(path)).pantryItems, undefined);
  await json(path, 'PATCH', { pantryItemIds: ids });
  await json(beanPath, 'DELETE');
  assert.deepEqual((await json(path)).pantryItems.map((i: any) => i.id), [spinach.id]);
  await json(path, 'DELETE');
  assert.equal((await json(base)).items[0].plannedFor, undefined);
});

test('a kid assigned to cook can request review and change only the pantry items they can normally edit', async () => {
  const { json, request } = fixture();
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#665599' });
  const leo = await json('/api/members', 'POST', { name: 'Leo', color: '#665599' });
  const key = await json('/api/keys', 'POST', { name: 'Maya’s tablet', scope: 'display' });
  await json(`/api/keys/${key.id}`, 'PATCH', { kind: 'kid', owner: maya.id });
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${list.id}`;
  const [mine, other] = await json(`${base}/items`, 'POST', [{ title: 'Soup', memberId: maya.id }, { title: 'Rolls', memberId: leo.id }]);
  const plan = { title: 'Soup and rolls', date: today, slot: 'lunch', cookIds: [maya.id], pantryItemIds: [mine.id, other.id] };
  assert.equal((await request('/api/meals', 'POST', plan, key.key)).status, 403);
  const meal = await json('/api/meals', 'POST', plan);
  const mealPath = `/api/meals/${meal.id}`;
  assert.equal((await request(mealPath, 'PATCH', { removePantryItemIds: [other.id] }, key.key)).status, 403);
  const marked = await request(mealPath, 'PATCH', { status: 'prepared', reviewPantry: true }, key.key);
  assert.equal(marked.status, 200);
  const { pantryReview } = await marked.json() as any;
  const action = { pantryAction: { action: 'used', reviewId: pantryReview.id } };
  assert.equal((await request(`${base}/items/${other.id}`, 'PATCH', action, key.key)).status, 403);
  assert.equal((await request(`${base}/items/${other.id}`, 'PATCH', { pantryAction: { action: 'date', useBy: today } }, key.key)).status, 403);
  const sameFood = await Promise.all([1, 2].map(() => request(`${base}/items/${mine.id}`, 'PATCH', action, key.key)));
  assert.deepEqual(sameFood.map(r => r.status).sort(), [200, 409]);
  assert.equal((await json(base)).items.find((i: any) => i.id === mine.id).doneBy, maya.id);
});

test('switching Lists or Meals off hides claims, blocks new links and invalidates open reviews', async () => {
  const { json, request } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${list.id}`;
  const [stew, soup] = await json(`${base}/items`, 'POST', [{ title: 'Stew', dueDate: today }, { title: 'Soup', dueDate: today }]);
  const plan = { date: today, slot: 'lunch' };
  const claimed = await json('/api/meals', 'POST', { ...plan, title: 'Stew', pantryItemIds: [stew.id] });
  const meal = await json('/api/meals', 'POST', { ...plan, title: 'Soup', pantryItemIds: [soup.id] });
  const cooked = await json(`/api/meals/${meal.id}`, 'PATCH', { status: 'prepared', reviewPantry: true });
  const { features } = await json('/api/settings');
  for (const feature of ['lists', 'meals']) {
    await json('/api/settings', 'PATCH', { features: { ...features, [feature]: false } });
    assert.equal((await json(`/api/meals/${claimed.id}`)).pantryItems, undefined);
    assert.equal((await json(base)).items.some((i: any) => i.plannedFor), false);
    assert.equal((await json('/api/pantry/suggestions')).suggestions.length, 0);
    assert.equal((await json('/api/meals', 'POST', { ...plan, title: 'Soup', pantryItemIds: [soup.id] })).pantryItems, undefined);
    await json('/api/settings', 'PATCH', { features });
  }
  assert.equal((await json(`/api/meals/${claimed.id}`)).pantryItems[0].id, stew.id);
  assert.equal((await request(`${base}/items/${soup.id}`, 'PATCH', { pantryAction: { action: 'used', reviewId: cooked.pantryReview.id } })).status, 409);
  const dated = await json(`${base}/items/${soup.id}`, 'PATCH', { pantryAction: { action: 'date', useBy: inDays(4) } });
  assert.equal(dated.dueDate, inDays(4));
});

test('export and import keep active pantry links and omit a cooked meal’s review', async () => {
  const { json } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const [soup, toast] = await json(`/api/lists/${list.id}/items`, 'POST', [{ title: 'Soup' }, { title: 'Toast' }]);
  const meal = await json('/api/meals', 'POST', { date: today, slot: 'lunch', title: 'Soup', pantryItemIds: [soup.id] });
  const eaten = await json('/api/meals', 'POST', { date: today, slot: 'breakfast', title: 'Toast', pantryItemIds: [toast.id] });
  await json(`/api/meals/${eaten.id}`, 'PATCH', { status: 'prepared', reviewPantry: true });
  const backup = await json('/api/export');
  const other = fixture();
  await other.json('/api/import', 'POST', backup);
  const restored = await other.json(`/api/meals/${meal.id}`);
  assert.equal(restored.pantryItems[0].id, soup.id);
  const restoredCooked = await other.json(`/api/meals/${eaten.id}`);
  assert.equal(restoredCooked.pantryReview, undefined);
  assert.equal(restoredCooked.pantryItems, undefined);
});

test('Ready to cook uses its linked food while the pantry review only offers separate pantry rows', async () => {
  const { json } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const base = `/api/lists/${list.id}`;
  const [rolls] = await json(`${base}/items`, 'POST', [{ title: 'Dinner rolls' }]);
  const ready = await json('/api/meal-kits', 'POST', { kind: 'frozen', title: 'Tomato soup', receivedOn: today, quantity: 2 });
  const meal = await json('/api/meals', 'POST', { date: today, slot: 'lunch', readyId: ready.id, pantryItemIds: [rolls.id] });
  const path = `/api/meals/${meal.id}`;
  const cooked = await json(path, 'PATCH', { status: 'prepared', reviewPantry: true });
  assert.equal((await json('/api/meal-kits'))[0].left, 1);
  assert.deepEqual(cooked.pantryReview.items.map((i: any) => i.id), [rolls.id]);
  await json(`${base}/items/${rolls.id}`, 'PATCH', { pantryAction: { action: 'used', reviewId: cooked.pantryReview.id } });
  await json(path, 'PATCH', { status: 'planned' });
  assert.equal((await json('/api/meal-kits'))[0].left, 2);
  assert.equal((await json(base)).items[0].done, true);
});

test('pantry ideas match ingredients from saved kit recipes when no box is on hand', async () => {
  const { json } = fixture();
  const kitchen = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const [trout] = await json(`/api/lists/${kitchen.id}/items`, 'POST', [{ title: 'Steelhead trout', dueDate: today }]);
  const { recipeId } = await json('/api/recipes/import', 'POST', {
    source: 'kit', externalId: 'trout', name: 'Roasted trout', servings: 2,
    ingredients: [{ text: 'Steelhead trout', pantry: false }, { text: 'Dill', pantry: false }],
  });
  const suggestions = async () => (await json('/api/pantry/suggestions')).suggestions;
  const assertUsesTrout = async () => {
    const [suggested] = await suggestions();
    assert.equal(suggested?.recipe.id, recipeId);
    assert.deepEqual(suggested.uses.map((item: PantryItem) => item.id), [trout.id]);
    assert.deepEqual(suggested.missing, []);
  };
  await assertUsesTrout();
  await json('/api/meal-kits', 'POST', { kind: 'kit', recipeId, receivedOn: inDays(2), quantity: 1 });
  await assertUsesTrout();
  const box = await json('/api/meal-kits', 'POST', { kind: 'kit', recipeId, receivedOn: today, quantity: 1 });
  assert.deepEqual(await suggestions(), []);
  await json(`/api/meal-kits/${box.id}/done`, 'POST', { count: 1 });
  await assertUsesTrout();
});

test('pantry ideas suggest occasion food and can plan the recipe without claiming it', async () => {
  const { json } = fixture();
  const occasion = await json('/api/lists', 'POST', { name: 'Picnic', kind: 'todo', purpose: 'pantry', startsOn: today, endsOn: inDays(3) });
  const [cheese] = await json(`/api/lists/${occasion.id}/items`, 'POST', [{ title: 'Goat cheese', dueDate: today }]);
  const recipe = await json('/api/recipes', 'POST', { name: 'Goat cheese salad', ingredients: [{ name: 'Goat cheese' }] });
  const ideas = await json(`/api/pantry/suggestions?listId=${occasion.id}`);
  assert.deepEqual(ideas.suggestions.map((suggestion: any) => suggestion.recipe.id), [recipe.id]);
  const [suggested] = ideas.suggestions;
  assert.deepEqual(suggested.uses.map((item: PantryItem) => item.id), [cheese.id]);
  assert.deepEqual(ideas.unmatched, []);
  const plan = await json('/api/meals', 'POST', { date: today, slot: 'dinner', recipeId: recipe.id, pantryItemIds: [cheese.id] });
  assert.equal(plan.recipeId, recipe.id);
  assert.equal(plan.pantryItems, undefined);
});

test('pantry Ideas keep similar recipes separate from exact matches, even below the exact limit', async () => {
  const { json, request } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  const [carrots, trout, potatoes] = await json(`/api/lists/${list.id}/items`, 'POST', [
    { title: 'Maple-Roasted Carrots', dueDate: inDays(-1) },
    { title: 'Steelhead Trout', dueDate: today },
    { title: 'Truffle Mashed Potatoes', dueDate: inDays(2) },
  ]);
  const save = (name: string, foods: string[]) => json('/api/recipes', 'POST', { name, ingredients: foods.map(name => ({ name })) });
  const first = await save('Dill trout', ['Steelhead Trout']);
  const exact = await save('Trout and carrots', ['Steelhead trout', 'Carrots', 'Dill']);
  const side = await save('Carrot and potato hash', ['Potatoes', 'Carrot']);
  const fish = await save('Rainbow trout bake', ['Rainbow trout fillets']);
  const roast = await save('Roast chicken and potatoes', ['Russet Potato']);
  const archived = await save('Archived carrot soup', ['Carrots']);
  await json(`/api/recipes/${archived.id}`, 'PATCH', { archived: true });
  const { recipeId: kit } = await json('/api/recipes/import', 'POST', {
    source: 'kit', externalId: 'carrots', name: 'Boxed carrot soup', servings: 2,
    ingredients: [{ text: 'Carrots', pantry: false }, { text: 'Onion', pantry: false }],
  });
  await json('/api/meal-kits', 'POST', { kind: 'kit', recipeId: kit, receivedOn: today, quantity: 1 });
  const path = '/api/pantry/suggestions?limit=1';
  const ideas = await json(path);
  assert.deepEqual(ideas.suggestions.map((s: any) => s.recipe.id), [first.id]);
  assert.deepEqual(ideas.unmatched.map((i: PantryItem) => i.id), [carrots.id, potatoes.id]);
  assert.deepEqual(ideas.similar.map((s: any) => [s.recipe.id, s.item.id, s.ingredient]), [
    [side.id, carrots.id, 'Carrot'], [fish.id, trout.id, 'Rainbow trout fillets'], [roast.id, potatoes.id, 'Russet Potato'],
  ]);
  assert.equal(ideas.similar[0].item.status, 'expired');
  assert.ok(ideas.similar.every((s: any) => !('uses' in s) && !('missing' in s) && !('alsoHave' in s)));
  assert.ok((await json('/api/pantry/suggestions')).suggestions.some((s: any) => s.recipe.id === exact.id));

  const mcp = await request('/mcp', 'POST', {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'suggest_meals_from_pantry', arguments: { limit: 1 } },
  });
  const { result } = await mcp.json() as any;
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.similar, ideas.similar);
  assert.match(result.content[0].text, /Similar food:[\s\S]*Uses Carrot, like your Maple-Roasted Carrots \(expired\)/);

  const meal = await json('/api/meals', 'POST', { date: today, slot: 'dinner', recipeId: side.id });
  assert.equal(meal.recipeId, side.id);
  assert.equal(meal.pantryItems, undefined);
  assert.equal((await json(path)).similar[0].item.id, carrots.id);
  await json('/api/meals', 'POST', { date: today, slot: 'lunch', title: carrots.title, pantryItemIds: [carrots.id] });
  assert.equal((await json(path)).similar.some((s: any) => s.item.id === carrots.id), false);

  const { features } = await json('/api/settings');
  for (const feature of ['lists', 'meals']) {
    await json('/api/settings', 'PATCH', { features: { ...features, [feature]: false } });
    assert.equal((await json(path)).similar, undefined);
  }
});

test('pantry Ideas exercise a ten-item pantry against forty saved meal-kit dinners', async () => {
  const { json } = fixture();
  const expected: [string[], string[]][] = [
    [[], ['Balsamic Chicken with Asparagus', 'Lemon Pesto Pasta with Asparagus', 'Sheet Pan Flank Steak and Asparagus']],
    [[], ['Apricot Pork Tenderloin with Roasted Carrots', 'Creamy Dijon Chicken with Carrots', 'Ginger Beef Lettuce Cups', 'Italian Wedding Soup', 'Moroccan-Spiced Carrot and Lentil Stew']],
    [[], []],
    [[], []],
    [[], ['Chimichurri Steak with Crispy Potatoes', 'Greek Lemon Chicken and Potatoes', 'Honey Mustard Sausage with Red Potatoes', 'Rosemary Chicken with Smashed Potatoes', 'Sheet Pan Flank Steak and Asparagus']],
    [[], []],
    [[], []],
    [['Panko Trout with Dill Rice'], ['Brown Butter Trout with Couscous']],
    [[], []],
    [[], []],
  ];
  const recipeIds = new Map<string, string>();
  for (const { name, ingredients } of similarFood.recipes) {
    const { recipeId } = await json('/api/recipes/import', 'POST', {
      source: 'kit', externalId: name, name, kind: 'meal', servings: 2,
      ingredients: ingredients.map(text => ({ text, pantry: false })),
    });
    recipeIds.set(name, recipeId);
  }
  const lists = [];
  for (const { title, useByOffset } of similarFood.pantry) {
    const list = await json('/api/lists', 'POST', { name: title, kind: 'todo', purpose: 'pantry' });
    lists.push(list.id);
    await json(`/api/lists/${list.id}/items`, 'POST', [{ title, dueDate: inDays(useByOffset) }]);
  }
  for (const [index, listId] of lists.entries()) {
    const data = await json(`/api/pantry/suggestions?listId=${listId}`);
    const names = (rows: { recipe: { name: string } }[] = []) => rows.map(row => row.recipe.name);
    assert.deepEqual([names(data.suggestions), names(data.similar)], expected[index], similarFood.pantry[index].title);
  }
  const all = await json('/api/pantry/suggestions');
  assert.deepEqual(all.similar.map((s: any) => [s.recipe.name, s.item.title]), [
    ['Apricot Pork Tenderloin with Roasted Carrots', 'Maple-Roasted Carrots'],
    ['Balsamic Chicken with Asparagus', 'Lemony Herb-Roasted Asparagus'],
    ['Chimichurri Steak with Crispy Potatoes', 'Truffle Mashed Potatoes'],
    ['Brown Butter Trout with Couscous', 'Steelhead Trout'],
    ['Creamy Dijon Chicken with Carrots', 'Maple-Roasted Carrots'],
  ]);
  for (const name of expected[1][1]) {
    await json(`/api/recipes/${recipeIds.get(name)}`, 'PATCH', { archived: true });
  }
  const rest = await json(`/api/pantry/suggestions?listId=${lists[1]}`);
  assert.deepEqual(rest.similar.map((s: any) => s.recipe.name), ['Sesame Noodles with Peanut Sauce', 'Za’atar Chicken with Carrot Couscous']);
});

test('similar food matches whole singular and plural ingredient names', () => {
  for (const [singular, plural] of [
    ['Russet Potato', 'Russet Potatoes'], ['Yukon Gold Potato', 'Yukon Gold Potatoes'],
    ['Red Potato', 'Red Potatoes'], ['Baby Potato', 'Baby Potatoes'], ['Sweet Potato', 'Sweet Potatoes'],
    ['Baby Carrot', 'Baby Carrots'], ['Asparagus Spear', 'Asparagus Spears'],
    ['Broccoli Floret', 'Broccoli Florets'], ['Cauliflower Floret', 'Cauliflower Florets'],
    ['Steelhead Trout Fillet', 'Steelhead Trout Fillets'], ['Rainbow Trout Fillet', 'Rainbow Trout Fillets'],
  ]) {
    for (const [ingredient, title] of [[singular, plural], [plural, singular]]) {
      const recipe = { id: 'dinner', name: 'Dinner', ingredients: [{ name: ingredient }] };
      assert.equal(similarRecipes([recipe], [{ title, daysLeft: 0 }], new Set(), today)[0]?.ingredient, ingredient);
    }
  }
  const recipes = ['Potato Starch', 'Potato Chips', 'Carrot Cake'].map(name => ({ id: name, name, ingredients: [{ name }] }));
  const foods = ['Truffle Mashed Potatoes', 'Maple-Roasted Carrots'].map(title => ({ title, daysLeft: 0 }));
  assert.deepEqual(similarRecipes(recipes, foods, new Set(), today), []);
});

test('similar food assigns a shared recipe to the food with fewer ideas', () => {
  const dinners: [string, string[]][] = [
    ['A carrot dinner', ['Carrot']],
    ['B carrot and asparagus dinner', ['Carrot', 'Asparagus']],
    ['C carrot and asparagus dinner', ['Asparagus', 'Carrot']],
  ];
  const recipes = dinners.map(([name, ingredients]) => ({ id: name, name, ingredients: ingredients.map(name => ({ name })) }));
  const foods = [{ title: 'Maple-Roasted Carrots', daysLeft: -1 }, { title: 'Lemony Herb-Roasted Asparagus', daysLeft: 0 }];
  const expected = [
    ['A carrot dinner', 'Carrot'],
    ['B carrot and asparagus dinner', 'Asparagus'],
    ['C carrot and asparagus dinner', 'Carrot'],
  ];
  for (const candidates of [recipes, [...recipes].reverse()]) {
    assert.deepEqual(similarRecipes(candidates, foods, new Set(), today).map(row => [row.recipe.name, row.ingredient]), expected);
  }
});

test('similar food stays quiet for ambiguous products, staples and unsupported food names', async () => {
  const { json } = fixture();
  const list = await json('/api/lists', 'POST', { name: 'Kitchen', kind: 'todo', purpose: 'pantry' });
  await json(`/api/lists/${list.id}/items`, 'POST', [
    'Coconut milk', 'Peanut butter', 'Garlic powder', 'Green beans', 'Sweet potatoes', 'Dessert cups',
    'Mini potato combo', 'Heritage carrot pack', 'Breakfast potato toasts', 'Salmon board', 'Herb-Roasted Carrot & Potato Combo',
    'Herb roasted salt', 'Lemony olive oil', 'Gebratene Karotten', 'Zanahorias asadas', 'Carottes rôties',
  ].map(title => ({ title, dueDate: today })));
  for (const name of ['Milk', 'Butter', 'Garlic', 'Beans', 'Potatoes', 'Carrots', 'Salmon', 'Water', 'Salt', 'Olive oil', 'Karotten', 'Zanahorias', 'Carottes']) {
    await json('/api/recipes', 'POST', { name, ingredients: [{ name }] });
  }
  const data = await json('/api/pantry/suggestions');
  assert.deepEqual(data.suggestions, []);
  assert.equal(data.similar, undefined);
});
