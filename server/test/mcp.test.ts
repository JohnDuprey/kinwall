import { testLibraryJson } from './openlibrary-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { zipStream, type ZipFile } from '../src/zip.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

const ADMIN_KEY = 'fc_test_admin_key';
const TEST_ENCRYPTION_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

function makeEnv(): Env {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  return { DB: db as unknown as D1Database, OPEN_LIBRARY_JSON: testLibraryJson(), ADMIN_API_KEY: ADMIN_KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: TEST_ENCRYPTION_KEY };
}

function makeApp(env: Env) {
  const app = createApp();
  const rest = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${ADMIN_KEY}`);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    return app.request(path, { ...init, headers }, env);
  };
  let nextId = 1;
  const mcp = async (method: string, params: unknown, key = ADMIN_KEY) => {
    const headers = new Headers({
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    });
    if (key) headers.set('Authorization', `Bearer ${key}`);
    const res = await app.request(
      '/mcp',
      { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }) },
      env,
    );
    return res;
  };
  return { rest, mcp };
}

test('mcp: 401 without a key, with WWW-Authenticate: Bearer', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const res = await mcp('tools/list', {}, '');
  assert.equal(res.status, 401);
  assert.match(res.headers.get('WWW-Authenticate') ?? '', /^Bearer resource_metadata="http[^"]+\/\.well-known\/oauth-protected-resource"$/);
});

test('mcp: recipe tag suggestions are read-only and work with recipe read access', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const tag = await (await rest('/api/recipe-tags', { method: 'POST', body: JSON.stringify({ name: 'Chicken' }) })).json() as any;
  const recipe = await (await rest('/api/recipes', { method: 'POST', body: JSON.stringify({ name: 'Chicken bowl', ingredients: [{ name: 'Chicken', quantity: 1, unit: null, preparation: null, qualifier: null, category: null, sort: 0 }] }) })).json() as any;
  const display = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'Kitchen', scope: 'display' }) })).json() as any;
  for (const key of [ADMIN_KEY, display.key]) {
    const result = await (await mcp('tools/call', { name: 'suggest_recipe_tags', arguments: { id: recipe.id } }, key)).json() as any;
    assert.notEqual(result.result.isError, true);
    assert.deepEqual(result.result.structuredContent.suggestions.map((s: any) => s.tag.id), [tag.id]);
    assert.equal(result.result.structuredContent.suggestions[0].reason, 'In the name, description or page details');
  }
  const unchanged = await (await rest(`/api/recipes/${recipe.id}`)).json() as any;
  assert.deepEqual(unchanged.tags, []);
  const missing = await (await mcp('tools/call', { name: 'suggest_recipe_tags', arguments: { id: crypto.randomUUID() } })).json() as any;
  assert.equal(missing.result.isError, true);
});

test('mcp: tag my recipes prompt starts with family tags and asks before saving', async () => {
  const { mcp } = makeApp(makeEnv());
  const prompts = await (await mcp('prompts/list', {})).json() as any;
  assert.ok(prompts.result.prompts.some((p: any) => p.name === 'tag_my_recipes'));
  const prompt = await (await mcp('prompts/get', { name: 'tag_my_recipes' })).json() as any;
  const text = prompt.result.messages[0].content.text;
  for (const name of ['list_recipe_tags', 'list_recipes', 'suggest_recipe_tags', 'update_recipe', 'tagIds']) assert.ok(text.includes(name));
  assert.match(text, /Ask.*before saving/);
  assert.match(text, /existing tags first/);
});

test('mcp: GET (a standalone SSE stream) answers 405 instead of a stream that never closes', async () => {
  const env = makeEnv();
  const res = await createApp().request('/mcp', { headers: { Authorization: `Bearer ${ADMIN_KEY}`, Accept: 'text/event-stream' } }, env);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('Allow'), 'POST, DELETE');
});

test('mcp: initialize handshake', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const res = await mcp('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0' },
  });
  assert.equal(res.status, 200);
  const body = await res.json() as any;
  assert.equal(body.result.serverInfo.name, 'kinwall');
});

test('mcp: tools/list returns the tools', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const res = await mcp('tools/list', {});
  const body = await res.json() as any;
  const names = body.result.tools.map((t: any) => t.name).sort();
  assert.deepEqual(names, [
    'add_list_items',
    'add_member',
    'add_note',
    'add_outing_to_calendar',
    'add_to_inbox',
    'add_to_library',
    'add_tracker_entry',
    'apply_meal_projection',
    'apply_weekly_plan',
    'approve_chore',
    'approve_chore_suggestion',
    'approve_reward',
    'ask_for_orders',
    'assign_chore_from_library',
    'award_points',
    'close_poll',
    'complete_chore',
    'create_announcement',
    'create_chore',
    'create_contact',
    'create_contact_category',
    'create_event',
    'create_list',
    'create_meal',
    'create_outing',
    'create_poll',
    'create_recipe',
    'create_recipe_type',
    'create_restaurant',
    'create_reward',
    'create_reward_milestone',
    'create_upkeep_job',
    'create_upkeep_thing',
    'decline_reward',
    'delete_announcement',
    'delete_chore',
    'delete_color_scheme',
    'delete_contact',
    'delete_contact_category',
    'delete_event',
    'delete_list',
    'delete_list_item',
    'delete_list_step',
    'delete_meal',
    'delete_note',
    'delete_outing',
    'delete_point_award',
    'delete_recipe',
    'delete_reward',
    'delete_tracker_entry',
    'delete_upkeep_job',
    'favorite_recipe',
    'get_activity_data',
    'get_board',
    'get_chore_counts',
    'get_contact',
    'get_countdown',
    'get_event',
    'get_event_follow',
    'get_event_items',
    'get_expiring_food',
    'get_free_time',
    'get_household',
    'get_leaderboard',
    'get_list',
    'get_meal_projection',
    'get_medication_refill',
    'get_member_profile',
    'get_outing',
    'get_pet_care',
    'get_points',
    'get_recent_pantry',
    'get_recipe',
    'get_restaurant',
    'get_school_day',
    'get_school_grades',
    'get_school_lunch',
    'get_school_summary',
    'get_snapshot',
    'get_upkeep_job',
    'get_weekly_plan',
    'grant_free_time',
    'import_contacts',
    'import_outing',
    'import_recipe',
    'import_recipe_from_url',
    'import_restaurant',
    'list_activity_actions',
    'list_announcements',
    'list_categories',
    'list_chore_library',
    'list_chore_suggestions',
    'list_chores',
    'list_color_schemes',
    'list_contact_categories',
    'list_contacts',
    'list_events',
    'list_inbox',
    'list_library',
    'list_lists',
    'list_meals',
    'list_newscast',
    'get_on_this_day',
    'give_kudos',
    'get_together_goal',
    'get_our_week',
    'get_question_of_the_day',
    'list_notes',
    'list_notifications',
    'list_outing_categories',
    'list_outings',
    'list_pending_approvals',
    'list_polls',
    'add_ready_item',
    'list_meal_kits',
    'mark_meal_kit_done',
    'list_recipe_tags',
    'list_recipe_types',
    'suggest_recipe_tags',
    'list_recipes',
    'list_remembered_items',
    'list_restaurants',
    'list_reward_milestones',
    'list_reward_requests',
    'list_rewards',
    'list_tracker_entries',
    'list_upkeep_history',
    'list_upkeep_jobs',
    'list_upkeep_things',
    'log_school',
    'log_upkeep_done',
    'mark_milestone_given',
    'mark_outing_interest',
    'mark_reward_given',
    'merge_contacts',
    'move_list_items',
    'preview_contact_import',
    'rate_recipe',
    'redeem_reward',
    'refresh_library_book_details',
    'reject_chore',
    'reject_chore_suggestion',
    'request_medication_refill',
    'reset_activity_time',
    'revoke_free_time',
    'run_activity_action',
    'save_color_scheme',
    'save_weekly_plan_draft',
    'search_books',
    'send_notification',
    'send_recipe',
    'set_chore_dismissed',
    'set_color_scheme',
    'set_countdown',
    'set_event_category',
    'set_event_follow',
    'set_list_item_done',
    'set_meal_order',
    'set_medication_pharmacy',
    'set_medication_refill_contact',
    'set_night_screen',
    'set_school_lunch',
    'set_step_done',
    'set_store_aisle_order',
    'suggest_meals_from_pantry',
    'suggest_outings',
    'uncomplete_chore',
    'update_announcement',
    'update_category',
    'update_chore',
    'update_contact',
    'update_contact_category',
    'update_event',
    'update_library_book',
    'update_list',
    'update_list_item',
    'update_meal',
    'update_member',
    'update_note',
    'update_outing',
    'update_recipe',
    'update_remembered_item',
    'update_restaurant',
    'update_reward',
    'update_reward_milestone',
    'update_tracker_entry',
    'update_upkeep_job',
    'update_upkeep_thing',
    'use_free_time',
    'vote_poll',
  ].concat([
    'list_trips', 'get_trip', 'create_trip', 'update_trip', 'delete_trip', 'mark_trip_interest',
    'save_trip_stop', 'save_trip_stay_group', 'save_trip_stay', 'save_trip_leg', 'save_trip_activity',
    'delete_trip_part', 'start_trip_stay_vote', 'choose_trip_stay', 'publish_trip_calendar',
    'preview_trip_dates', 'preview_trip_stay', 'list_away_periods', 'get_away_period',
    'preview_away_period', 'save_away_period', 'end_away_period',
  ]).sort());
});

test('mcp: list_events and complete_chore round-trip against the sqlite adapter', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);

  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC' }) }); // list_events dates are household days
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) })).json() as any;
  const cal = await (await rest('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Home' }) })).json() as any;
  await rest('/api/events', {
    method: 'POST',
    body: JSON.stringify({ calendarId: cal.id, title: 'Soccer', start: '2026-05-01T17:00:00.000Z', end: '2026-05-01T18:00:00.000Z', allDay: false, memberIds: [member.id] }),
  });
  const chore = await (await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Make bed', memberId: member.id, dueDate: '2026-05-01' }) })).json() as any;

  const listRes = await mcp('tools/call', { name: 'list_events', arguments: { from: '2026-05-01', to: '2026-05-02' } });
  const listBody = await listRes.json() as any;
  assert.equal(listBody.result.isError, undefined);
  assert.equal(listBody.result.structuredContent.events.length, 1);
  assert.equal(listBody.result.structuredContent.events[0].title, 'Soccer');

  const completeRes = await mcp('tools/call', { name: 'complete_chore', arguments: { choreId: chore.id, date: '2026-05-01', member: 'max' } });
  const completeBody = await completeRes.json() as any;
  assert.equal(completeBody.result.isError, undefined);

  const day = await (await rest('/api/chores/day?date=2026-05-01')).json() as any;
  assert.equal(day[0].completed, true);
  assert.equal(day[0].completedBy, member.id);
});

test('mcp: member name resolution - exact, ambiguous, and not found', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Emma', color: '#111111' }) });
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Emmanuel', color: '#222222' }) });

  const chore = await (await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Dishes' }) })).json() as any;

  const ambiguous = await mcp('tools/call', { name: 'complete_chore', arguments: { choreId: chore.id, date: '2026-05-01', member: 'em' } });
  const ambiguousBody = await ambiguous.json() as any;
  assert.equal(ambiguousBody.result.isError, true);
  assert.match(ambiguousBody.result.content[0].text, /multiple members/);

  const notFound = await mcp('tools/call', { name: 'complete_chore', arguments: { choreId: chore.id, date: '2026-05-01', member: 'nobody' } });
  const notFoundBody = await notFound.json() as any;
  assert.equal(notFoundBody.result.isError, true);
  assert.match(notFoundBody.result.content[0].text, /No member found/);

  const exact = await mcp('tools/call', { name: 'complete_chore', arguments: { choreId: chore.id, date: '2026-05-01', member: 'Emma' } });
  const exactBody = await exact.json() as any;
  assert.equal(exactBody.result.isError, undefined);
});

test('mcp: add_list_items resolves a list by name and a member by name, and returns the created items', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) })).json() as any;
  const list = await (await rest('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) })).json() as any;

  const res = await mcp('tools/call', {
    name: 'add_list_items',
    arguments: { listName: 'groceries', items: ['Milk', { title: 'Eggs', quantity: '1 dozen', member: 'max' }] },
  });
  const body = await res.json() as any;
  assert.equal(body.result.isError, undefined);
  const items = body.result.structuredContent.items;
  assert.equal(items.length, 2);
  assert.equal(items[0].listId, list.id);
  assert.equal(items[1].memberId, member.id);
});

test('mcp: create_list makes a list that add_list_items can then use by name', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) })).json() as any;

  const created = await (await mcp('tools/call', { name: 'create_list', arguments: { name: 'Costco run', kind: 'shopping', emoji: '🛒', members: ['max'] } })).json() as any;
  assert.equal(created.result.isError, undefined);
  assert.equal(created.result.structuredContent.list.kind, 'shopping');
  assert.deepEqual(created.result.structuredContent.list.memberIds, [member.id]);

  const added = await (await mcp('tools/call', { name: 'add_list_items', arguments: { listName: 'costco run', items: ['Milk'] } })).json() as any;
  assert.equal(added.result.structuredContent.items.length, 1);

  const bad = await (await mcp('tools/call', { name: 'create_list', arguments: { name: 'X', members: ['nobody'] } })).json() as any;
  assert.equal(bad.result.isError, true);
});

test('mcp: a pantry list, what expires soonest, and recipes that use it up', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return new Intl.DateTimeFormat('en-CA').format(d); };

  const created = await call('create_list', { name: 'Kitchen', kind: 'pantry', emoji: '🥫', restock: true });
  assert.equal(created.structuredContent.list.restock, true);
  assert.equal(created.isError, undefined);
  assert.deepEqual([created.structuredContent.list.kind, created.structuredContent.list.purpose], ['todo', 'pantry']);
  assert.match(created.content[0].text, /Created pantry list/);
  // Naming todo on a change makes it a plain to-do list.
  assert.equal((await call('update_list', { list: 'Kitchen', kind: 'todo' })).structuredContent.list.purpose, null);
  await call('update_list', { list: 'Kitchen', kind: 'pantry' });
  await call('add_list_items', { listName: 'kitchen', items: [{ title: 'Spinach', dueDate: day(-1), category: 'Fridge' }, { title: 'Chicken', dueDate: day(2), quantity: '1 lb' }, { title: 'Yogurt', dueDate: day(20) }] });
  await rest('/api/recipes', { method: 'POST', body: JSON.stringify({ name: 'Chicken and spinach', ingredients: [{ name: 'Chicken breast' }, { name: 'Spinach' }, { name: 'Garlic' }] }) });

  const expiring = await call('get_expiring_food', {});
  assert.equal(expiring.isError, undefined);
  assert.deepEqual(expiring.structuredContent.items.map((i: any) => i.title), ['Spinach', 'Chicken']);
  assert.match(expiring.content[0].text, /Spinach: expired .*, Fridge; Chicken \(1 lb\): use by/);
  assert.deepEqual((await call('get_expiring_food', { days: 30, list: 'Kitchen' })).structuredContent.items.map((i: any) => i.title), ['Spinach', 'Chicken', 'Yogurt']);
  assert.equal((await call('get_expiring_food', { list: 'Nowhere' })).isError, true);

  const ideas = await call('suggest_meals_from_pantry', { days: 3 });
  assert.equal(ideas.isError, undefined);
  assert.deepEqual(ideas.structuredContent.suggestions.map((s: any) => s.recipe.name), ['Chicken and spinach']);
  assert.match(ideas.content[0].text, /1\. Chicken and spinach: uses Spinach, Chicken; needs Garlic/);
  assert.match((await call('suggest_meals_from_pantry', { days: 0, limit: 1 })).content[0].text, /Chicken and spinach/);

  // The prompt asks the assistant to start from the suggestions and to ask before changing anything.
  const prompts = await (await mcp('prompts/list', {})).json() as any;
  assert.ok(prompts.result.prompts.some((p: any) => p.name === 'use_it_up'));
  const prompt = await (await mcp('prompts/get', { name: 'use_it_up', arguments: { days: '3' } })).json() as any;
  assert.match(prompt.result.messages[0].content.text, /suggest_meals_from_pantry with days 3/);
});

test('mcp: a display key calling an admin-only action gets isError, not a thrown error', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const displayKey = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) })).json() as any;

  // add_member -> POST /api/members, which is admin-only (not in the display allow-list).
  const res = await mcp('tools/call', { name: 'add_member', arguments: { name: 'Nope', color: '#000000' } }, displayKey.key);
  const body = await res.json() as any;
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /display key cannot access/);
});

test('mcp: send_notification resolves member names and wraps POST /api/notify', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Ava', color: '#e57' }) })).json() as any;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 201 })) as typeof fetch;
  let res: Response;
  try {
    res = await mcp('tools/call', { name: 'send_notification', arguments: { title: 'Hi', body: 'There', members: ['Ava'] } });
  } finally {
    globalThis.fetch = realFetch;
  }
  const body = await res.json() as any;
  assert.equal(body.result.isError, undefined);
  assert.match(body.result.content[0].text, /Sent to 0 device/); // no subscriptions registered - still a valid, non-erroring call

  // ...and it lands in the in-app feed, tagged as coming from MCP, readable via list_notifications.
  const feed = await (await mcp('tools/call', { name: 'list_notifications', arguments: {} })).json() as any;
  assert.equal(feed.result.isError, undefined);
  const [n] = feed.result.structuredContent.notifications;
  assert.equal(n.kind, 'message');
  assert.equal(n.source, 'mcp');
  assert.deepEqual(n.memberIds, [member.id]);
});

test('mcp: array arguments sent as JSON text are accepted, and still advertised as arrays', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const cal = await (await rest('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Fam' }) })).json() as any;
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) });

  const res = await (await mcp('tools/call', {
    name: 'create_event',
    arguments: { calendarId: cal.id, title: 't', start: '2030-01-01T10:00:00Z', end: '2030-01-01T11:00:00Z', reminders: '[15]', members: '["max"]' },
  })).json() as any;
  assert.equal(res.result.isError, undefined, JSON.stringify(res));
  assert.deepEqual(res.result.structuredContent.event.reminders, [15]);
  assert.equal(res.result.structuredContent.event.memberIds.length, 1);

  const list = await (await mcp('tools/list', {})).json() as any;
  const schema = list.result.tools.find((t: any) => t.name === 'create_event').inputSchema;
  assert.equal(schema.properties.reminders.type === 'array' || schema.properties.reminders.anyOf?.some((s: any) => s.type === 'array'), true, JSON.stringify(schema.properties.reminders));
  assert.equal(schema.properties.members.type, 'array', JSON.stringify(schema.properties.members));
});

test('mcp: update_list switches kind; update_list_item assigns by member name and unassigns with null', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const june = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'June', color: '#ff0000' }) })).json() as any;
  const list = await (await rest('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Living room reset', kind: 'todo' }) })).json() as any;
  const [item] = await (await rest(`/api/lists/${list.id}/items`, { method: 'POST', body: JSON.stringify({ title: 'Socks' }) })).json() as any[];

  const upd = await (await mcp('tools/call', { name: 'update_list', arguments: { list: 'living room reset', kind: 'reusable' } })).json() as any;
  assert.equal(upd.result.structuredContent.list.kind, 'reusable');

  const a = await (await mcp('tools/call', { name: 'update_list_item', arguments: { list: list.id, itemId: item.id, member: 'june' } })).json() as any;
  assert.equal(a.result.structuredContent.item.memberId, june.id);
  const b = await (await mcp('tools/call', { name: 'update_list_item', arguments: { list: list.id, itemId: item.id, member: null } })).json() as any;
  assert.equal(b.result.structuredContent.item.memberId, null);
});

test('mcp: get_event returns a single event by id', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const cal = await (await rest('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Home' }) })).json() as any;
  const created = await (await rest('/api/events', {
    method: 'POST',
    body: JSON.stringify({ calendarId: cal.id, title: 'Dentist', start: '2026-06-01T15:00:00.000Z', end: '2026-06-01T16:00:00.000Z', allDay: false }),
  })).json() as any;

  const res = await (await mcp('tools/call', { name: 'get_event', arguments: { id: created.id } })).json() as any;
  assert.equal(res.result.isError, undefined);
  assert.equal(res.result.structuredContent.event.title, 'Dentist');

  const missing = await (await mcp('tools/call', { name: 'get_event', arguments: { id: 'nope' } })).json() as any;
  assert.equal(missing.result.isError, true);
});

test('mcp: update_chore resolves member by name, unassigns with null, and edits recurrence', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const june = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'June', color: '#ff0000' }) })).json() as any;
  const chore = await (await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Dishes', dueDate: '2026-05-01' }) })).json() as any;

  const a = await (await mcp('tools/call', { name: 'update_chore', arguments: { choreId: chore.id, member: 'june', points: 5, rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231' } })).json() as any;
  assert.equal(a.result.isError, undefined, JSON.stringify(a));
  assert.equal(a.result.structuredContent.chore.memberId, june.id);
  assert.equal(a.result.structuredContent.chore.points, 5);
  assert.equal(a.result.structuredContent.chore.rrule, 'FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231');

  const b = await (await mcp('tools/call', { name: 'update_chore', arguments: { choreId: chore.id, member: null } })).json() as any;
  assert.equal(b.result.structuredContent.chore.memberId, null);
});

test('mcp: update_member resolves by name and edits fields', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) })).json() as any;

  const res = await (await mcp('tools/call', { name: 'update_member', arguments: { member: 'max', name: 'Maxwell', color: '#00ff00', avatar: '🐶' } })).json() as any;
  assert.equal(res.result.isError, undefined, JSON.stringify(res));
  assert.equal(res.result.structuredContent.member.id, member.id);
  assert.equal(res.result.structuredContent.member.name, 'Maxwell');
  assert.equal(res.result.structuredContent.member.color, '#00ff00');

  const missing = await (await mcp('tools/call', { name: 'update_member', arguments: { member: 'nobody', name: 'x' } })).json() as any;
  assert.equal(missing.result.isError, true);
});

test('mcp: update_category resolves by name and edits keywords', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const category = await (await rest('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'School', color: '#3366ff' }) })).json() as any;

  const res = await (await mcp('tools/call', { name: 'update_category', arguments: { category: 'school', color: '#ff3366', keywords: ['homework', 'class'] } })).json() as any;
  assert.equal(res.result.isError, undefined, JSON.stringify(res));
  assert.equal(res.result.structuredContent.category.id, category.id);
  assert.equal(res.result.structuredContent.category.color, '#ff3366');
  assert.deepEqual(res.result.structuredContent.category.keywords, ['homework', 'class']);

  // Arrays sent as JSON text are accepted here too (same jsonList() convention as create_event).
  const viaText = await (await mcp('tools/call', { name: 'update_category', arguments: { category: 'school', keywords: '["test"]' } })).json() as any;
  assert.deepEqual(viaText.result.structuredContent.category.keywords, ['test']);
});

// DISPLAY_ALLOWED (auth.ts) permits a display key to PATCH /api/chores/:id, /api/members/:id and
// /api/categories/:id directly (the wall iPad edits its own member/category tiles in place) - MCP
// tools call those same REST routes with the caller's own Authorization header, so they inherit
// that access rather than re-deciding scope. This asserts the new tools stay consistent with that,
// rather than accidentally being more permissive or more restrictive than the REST API itself.
test('mcp: update_chore/update_member/update_category match their REST routes\' display-scope access', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const displayKey = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) })).json() as any;
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) })).json() as any;
  const category = await (await rest('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'School', color: '#3366ff' }) })).json() as any;
  const chore = await (await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Dishes', dueDate: '2026-05-01' }) })).json() as any;

  // Chores are ticked off on devices; editing them is for parents.
  const choreRes = await (await mcp('tools/call', { name: 'update_chore', arguments: { choreId: chore.id, points: 3 } }, displayKey.key)).json() as any;
  assert.equal(choreRes.result.isError, true, JSON.stringify(choreRes));

  // Members are admin-only for displays: the wall can't rename people or change their colors.
  const memberRes = await (await mcp('tools/call', { name: 'update_member', arguments: { member: member.id, color: '#00ff00' } }, displayKey.key)).json() as any;
  assert.equal(memberRes.result.isError, true, JSON.stringify(memberRes));

  const categoryRes = await (await mcp('tools/call', { name: 'update_category', arguments: { category: category.id, color: '#00ff00' } }, displayKey.key)).json() as any;
  assert.equal(categoryRes.result.isError, true, JSON.stringify(categoryRes));

  // add_member (POST /api/members) is admin-only too - a display never changes members, chores
  // or categories, and never creates members.
  const addRes = await (await mcp('tools/call', { name: 'add_member', arguments: { name: 'Nope', color: '#000000' } }, displayKey.key)).json() as any;
  assert.equal(addRes.result.isError, true);

  // Trackers: a display key logs books, but health is refused by the route (and left out of lists).
  const book = await (await mcp('tools/call', { name: 'add_tracker_entry', arguments: { kind: 'reading', title: 'Dog Man' } }, displayKey.key)).json() as any;
  assert.notEqual(book.result.isError, true);
  const visit = await (await mcp('tools/call', { name: 'add_tracker_entry', arguments: { kind: 'health', data: { type: 'dentist' } } }, displayKey.key)).json() as any;
  assert.equal(visit.result.isError, true);
  assert.match(visit.result.content[0].text, /never on a wall display/);
  const health = await (await mcp('tools/call', { name: 'list_tracker_entries', arguments: { kind: 'health' } }, displayKey.key)).json() as any;
  assert.equal(health.result.isError, true);
});

test('mcp: every tool declares permission hints, and the server advertises its icon', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const tools = (await (await mcp('tools/list', {})).json() as any).result.tools as any[];
  for (const t of tools) assert.equal(typeof t.annotations?.readOnlyHint, 'boolean', `${t.name} has no hints`);
  const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
  assert.equal(byName.list_events.readOnlyHint, true);
  assert.equal(byName.list_notifications.readOnlyHint, true);
  assert.equal(byName.create_list.readOnlyHint, false);
  assert.equal(byName.delete_event.destructiveHint, true);
  for (const t of tools.filter((x) => x.name.startsWith('delete_'))) assert.equal(t.annotations.destructiveHint, true, t.name);
  for (const name of ['suggest_recipe_tags', 'list_recipe_tags', 'list_recipes', 'get_recipe', 'list_meals', 'get_meal_projection']) {
    assert.equal(byName[name].readOnlyHint, true, name);
    assert.equal(byName[name].idempotentHint, true, name);
    assert.equal(byName[name].openWorldHint, false, name);
  }
  for (const name of ['create_recipe', 'update_recipe', 'create_meal', 'update_meal', 'apply_meal_projection']) {
    assert.equal(byName[name].readOnlyHint, false, name);
    assert.equal(byName[name].idempotentHint, !name.startsWith('create_'), name);
    assert.equal(byName[name].openWorldHint, false, name);
  }

  const init = await (await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).json() as any;
  assert.match(init.result.serverInfo.icons[0].src, /\/icon-512\.png$/);
  assert.equal(init.result.serverInfo.title, 'Kinwall');
});

test('mcp: output schemas allow fields added later, so clients holding an old copy keep working', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const tools = (await (await mcp('tools/list', {})).json() as any).result.tools as any[];
  const strict = tools.filter((t) => JSON.stringify(t.outputSchema).includes('"additionalProperties":false')).map((t) => t.name);
  assert.deepEqual(strict, []);
});

test('mcp: every tool declares an output schema, and real results pass it', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const tools = (await (await mcp('tools/list', {})).json() as any).result.tools as any[];
  for (const t of tools) assert.equal(t.outputSchema?.type, 'object', `${t.name} has no output schema`);

  // A small but realistic household, then every tool once. In UTC, so "today" below is the household's
  // today whatever the machine's time zone (late evening in the Americas is tomorrow in UTC).
  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC' }) });
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Ava', color: '#ff0000', avatar: '🦄' }) });
  await rest('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'School', emoji: '🏫', color: '#3366ff', keywords: ['school'] }) });
  const cal = await (await rest('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Home' }) })).json() as any;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const body = await (await mcp('tools/call', { name, arguments: args })).json() as any;
    assert.equal(body.error, undefined, `${name}: ${JSON.stringify(body.error)}`);
    assert.notEqual(body.result.isError, true, `${name}: ${JSON.stringify(body.result.content)}`);
    return body.result.structuredContent;
  };
  const today = new Date().toISOString().slice(0, 10);
  const ev = (await call('create_event', { calendarId: cal.id, title: 'School play', start: `${today}T18:00:00Z`, end: `${today}T19:00:00Z`, members: ['ava'], reminders: [30] })).event;
  await call('get_household');
  const week = await call('get_weekly_plan');
  const weekDraft = await call('save_weekly_plan_draft', { weekStart: week.weekStart, revision: week.revision, draft: { dinners: [], prep: [] } });
  await call('apply_weekly_plan', { weekStart: week.weekStart, revision: weekDraft.revision, sourceVersion: weekDraft.sourceVersion, requestId: crypto.randomUUID(), draft: weekDraft.draft });
  await call('list_events', { from: today });
  await call('get_event', { id: ev.id });
  await call('update_event', { id: ev.id, title: 'School play!' });
  await call('set_event_category', { id: ev.id, category: 'school' });
  await call('list_categories');
  await call('update_category', { category: 'school', color: '#3366ff' });
  const chore = (await call('create_chore', { title: 'Feed cat', emoji: '🐱', member: 'ava', rrule: 'FREQ=DAILY', points: 2 })).chore;
  await call('update_chore', { choreId: chore.id, points: 3 });
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Ben', color: '#0000ff' }) });
  const shared = (await call('create_chore', { title: 'Tidy up', members: ['ava', 'ben'], dueDate: today })).chore;
  assert.ok(shared.groupId);
  assert.equal((await call('update_chore', { choreId: shared.id, members: ['ben'] })).chore.groupId, null);
  await call('complete_chore', { choreId: chore.id, date: today });
  await call('list_chores', { date: today });
  const avaId = ((await (await rest('/api/members')).json()) as any[]).find((m) => m.name.toLowerCase() === 'ava').id;
  const suggestion = async (title: string) => ((await (await rest('/api/chore-suggestions', { method: 'POST', body: JSON.stringify({ memberId: avaId, title, points: 5, timerMinutes: 20 }) })).json()) as any).id;
  const [piano, pool] = [await suggestion('Piano practice'), await suggestion('Clean the pool')];
  assert.equal((await call('list_chore_suggestions', { member: 'ava' })).suggestions.length, 2);
  assert.deepEqual(Object.values((({ pointsGiven, note, status }) => ({ pointsGiven, note, status }))((await call('approve_chore_suggestion', { id: piano, points: 4, note: 'Love the initiative!' })).suggestion)), [4, 'Love the initiative!', 'approved']);
  assert.equal((await call('reject_chore_suggestion', { id: pool, note: 'Not this summer' })).suggestion.status, 'declined');
  const libItem = await rest('/api/chore-library', { method: 'POST', body: JSON.stringify({ title: 'Wash the car', emoji: '🚗', points: 10, everyN: 1, everyUnit: 'month' }) });
  assert.equal((await call('list_chore_library')).library[0].title, 'Wash the car');
  const handed = (await call('assign_chore_from_library', { libraryId: ((await libItem.json()) as any).id, member: 'ava' })).chore;
  assert.deepEqual([handed.title, handed.dueDate, handed.points, handed.rrule], ['Wash the car', today, 10, null]);
  const again = (await call('assign_chore_from_library', { libraryId: handed.libraryId, members: ['ava', avaId] })).chore;
  assert.deepEqual([again.memberId, again.groupId], [avaId, null]); // the same person twice is one copy
  await call('uncomplete_chore', { choreId: chore.id, date: today });
  await call('get_leaderboard', { period: 'week' });
  await call('complete_chore', { choreId: chore.id, date: today });
  const points = await call('get_points', { member: 'ava' });
  assert.deepEqual([points.balance, points.earnedTotal, points.spentTotal, points.entries], [3, 3, 0, []]);
  const bonus = await call('award_points', { member: 'ava', points: 5, note: 'Helped carry groceries' });
  assert.deepEqual([bonus.award.points, bonus.award.note, bonus.balance], [5, 'Helped carry groceries', 8]);
  assert.equal((await call('delete_point_award', { id: bonus.award.id })).balance, 3);
  const profile = await call('get_member_profile', { member: 'ava', period: 'all' });
  assert.deepEqual([profile.member, profile.stats.choresDone, profile.stats.badges[0].earned], [points.member, 1, true]);
  await call('add_member', { name: 'Bo', color: '#00aa00', avatar: '🦖' });
  await call('update_member', { member: 'Bo', color: '#00bb00' });
  assert.equal((await call('update_member', { member: 'Bo', birthday: '--07-04' })).member.birthday, '--07-04');
  // Who is a grown-up is for a parent's own device, never a connected app (it decides who reads a journal).
  const refused = ((await (await mcp('tools/call', { name: 'update_member', arguments: { member: 'Bo', grownUp: true } })).json()) as any).result;
  assert.deepEqual([refused.isError, /grown-up/.test(refused.content[0].text)], [true, true]);
  const same = (await call('update_member', { member: 'Bo', grownUp: false, needsApproval: true })).member;
  assert.deepEqual([same.grownUp, same.needsApproval], [false, true]);
  assert.equal((await call('add_member', { name: 'Cy', color: '#0000aa', grownUp: true })).member.grownUp, true);
  const snap = await call('get_snapshot', { member: 'ava' });
  assert.match(snap.greeting, /Ava/);
  assert.equal((await call('get_snapshot', { member: 'ava', range: 'week' })).tomorrow, null);
  assert.match((await call('get_board', {})).board.today, /^\d{4}-\d{2}-\d{2}$/);
  await call('get_board', { days: 3 });
  // Color schemes: pick a built-in by the name people see, save one of the family's own, delete it.
  assert.equal((await call('set_color_scheme', { scheme: 'Meadow' })).settings.colorScheme, 'field');
  const palette = { light: { bg: '#FFF8EE', card: '#FFFFFF', text: '#2B2118', accent: '#1F7A8C' }, dark: { bg: '#10181B', card: '#18242A', text: '#EAF2F4', accent: '#1F7A8C' } };
  const saved = await call('save_color_scheme', { name: 'Beach house', emoji: '🏖️', ...palette, use: true });
  assert.match(saved.scheme.id, /^custom-/);
  assert.equal(saved.settings.colorScheme, saved.scheme.id);
  const listed = await call('list_color_schemes');
  assert.equal(listed.current, saved.scheme.id);
  assert.ok(listed.schemes.some((x: any) => x.name === 'Peach' && x.id === 'meadow'));
  assert.ok(listed.schemes.some((x: any) => x.name === 'Peacock' && x.id === 'peacock'));
  assert.equal((await call('delete_color_scheme', { scheme: 'beach house' })).settings.colorScheme, 'peacock');
  const list = (await call('create_list', { name: 'Groceries', kind: 'shopping', emoji: '🛒' })).list;
  const [item] = (await call('add_list_items', { listName: 'groceries', items: [{ title: 'Milk', store: 'Costco', category: 'Dairy', quantity: '2', eventId: ev.id }] })).items;
  assert.equal(item.eventId, ev.id);
  await call('update_list_item', { list: list.id, itemId: item.id, member: 'ava', eventId: ev.id });
  const linked = (await call('get_event_items', { id: ev.id })).items;
  assert.deepEqual(linked.map((i: any) => [i.title, i.listName]), [['Milk', 'Groceries']]);
  await call('set_list_item_done', { listId: list.id, itemId: item.id, done: true });
  const [chore2] = (await call('add_list_items', { listName: 'groceries', items: [{ title: 'Tidy', priority: 'high', steps: ['Toys', 'Cushions'] }] })).items;
  assert.deepEqual([chore2.priority, chore2.stepsTotal, chore2.steps.map((st: any) => st.title)], ['high', 2, ['Toys', 'Cushions']]);
  await call('update_list_item', { list: list.id, itemId: chore2.id, priority: 'normal' });
  await call('set_step_done', { list: 'groceries', itemId: chore2.id, stepId: chore2.steps[0].id, done: true });
  const finished = (await call('set_step_done', { list: list.id, itemId: chore2.id, stepId: chore2.steps[1].id, done: true })).item;
  assert.equal(finished.done, true, 'last step completes the item');
  await call('update_list', { list: 'groceries', emoji: '🥛' });
  assert.equal((await call('update_list', { list: 'groceries', sortBy: 'alpha' })).list.sortBy, 'alpha');
  const [urgent] = (await call('add_list_items', { listName: 'groceries', items: [{ title: 'Zucchini', priority: 'urgent' }] })).items;
  assert.equal(urgent.priority, 'urgent');
  await call('update_list_item', { list: list.id, itemId: urgent.id, priority: 'low' });
  await call('get_list', { list: 'groceries' });
  await call('create_list', { name: 'Pantry', kind: 'pantry' });
  await call('add_list_items', { listName: 'pantry', items: [{ title: 'Milk', dueDate: today }] });
  await call('get_expiring_food');
  await call('suggest_meals_from_pantry');
  const party = (await call('create_list', { name: 'Holiday treats', kind: 'pantry', startsOn: today, endsOn: today })).list;
  assert.equal(party.endsOn, today);
  assert.equal((await call('update_list', { list: 'Holiday treats', endsOn: '2099-01-01' })).list.endsOn, '2099-01-01');
  await call('add_list_items', { listName: 'pantry', items: [{ title: 'Eggnog', gotOn: today }] });
  assert.ok((await call('get_recent_pantry', { days: 3 })).receipts[0].items.some((i: any) => i.title === 'Eggnog'));
  await call('list_lists');
  await call('send_notification', { title: 'Hi', body: 'Dinner' });
  await call('set_night_screen', { on: true });
  await call('list_notifications');
  assert.ok(Array.isArray((await call('list_newscast', { days: 3 })).items));
  assert.ok(Array.isArray((await call('get_on_this_day', {})).items));
  assert.ok('goal' in (await call('get_together_goal', {})));
  assert.ok((await call('get_our_week', {})).from);
  assert.ok((await call('get_question_of_the_day', {})).question.text);
  const poll = (await call('create_poll', { question: 'Which movie tonight?', ideas: ['Moana', 'Cars'] })).poll;
  assert.equal((await call('vote_poll', { member: 'ava', option: 'cars' })).poll.options[1].votes.length, 1);
  assert.equal((await call('list_polls', { status: 'open' })).polls[0].id, poll.id);
  assert.equal((await call('close_poll', {})).poll.winnerOptionId, poll.options[1].id);
  // Outings
  assert.ok((await call('list_outing_categories')).categories.some((c: any) => c.name === 'Fairs & festivals'));
  const fest = (await call('create_outing', { title: 'Maple Grove Fall Fest', startsOn: today, startTime: '10:00', priceCents: 0, audience: ['family'], category: 'fairs & festivals', members: ['ava'] })).outing;
  assert.deepEqual([fest.categoryId, fest.memberIds.length, fest.source], ['oc-fairs', 1, 'mcp']);
  assert.equal((await call('mark_outing_interest', { outing: 'fall fest', member: 'ava', level: 'really' })).outing.interest[0].level, 'really');
  assert.equal((await call('list_outings', { for: ['ava'], free: true, really_only: true, interested_by: ['any'] })).outings.length, 1);
  assert.equal((await call('update_outing', { outing: fest.id, priceNote: 'Rides extra' })).outing.priceNote, 'Rides extra');
  assert.ok((await call('add_outing_to_calendar', { outing: 'Maple Grove Fall Fest', calendarId: cal.id })).outing.calendarEventId);
  assert.equal((await call('get_outing', { outing: fest.id })).outing.title, 'Maple Grove Fall Fest');
  assert.ok(Array.isArray((await call('suggest_outings', { for: ['ava'], when: 'this_weekend' })).ideas));
  const flyer = `Pumpkin carving\n${today}, 2pm\n$5 a pumpkin\nAges 6-12`;
  const check = await call('import_outing', { text: flyer });
  assert.deepEqual([check.review, check.preview.outing.priceCents, check.preview.outing.ageMin], [true, 500, 6]);
  assert.equal((await call('import_outing', { text: flyer, preview: false })).summary, 'Added Pumpkin carving to Outings');
  assert.equal((await call('delete_outing', { outing: fest.id })).outing.archived, true);
  assert.equal((await call('delete_outing', { outing: fest.id, hard: true })).ok, true);
  const van = (await call('create_upkeep_thing', { name: 'Blue van', area: 'cars & bikes', model: 'Odyssey' })).thing;
  assert.equal((await call('update_upkeep_thing', { thing: 'blue van', room: 'Driveway' })).thing.room, 'Driveway');
  assert.ok((await call('list_upkeep_things')).areas.some((a: any) => a.name === 'Cars & bikes'));
  const oil = (await call('create_upkeep_job', { title: 'Oil change', thing: van.id, every: 6, unit: 'month', startOn: today, member: 'ava' })).job;
  assert.deepEqual([oil.status, oil.thingId], ['due', van.id]);
  assert.equal((await call('list_upkeep_jobs', { status: ['due'] })).jobs.length, 1);
  assert.equal((await call('update_upkeep_job', { job: 'oil', headsUpDays: 14 })).job.headsUpDays, 14);
  const logged = await call('log_upkeep_done', { job: 'Oil change', cost: 54.5, reading: 48210, notes: 'Synthetic' });
  assert.deepEqual([logged.entry.costCents, logged.entry.reading, logged.job.status], [5450, 48210, 'later']);
  assert.equal((await call('list_upkeep_history', { thing: 'blue van' })).entries.length, 1);
  assert.equal((await call('get_upkeep_job', { job: oil.id })).job.lastDone.doneOn, today);
  assert.equal((await call('delete_upkeep_job', { job: oil.id })).job.archived, true);
  assert.equal((await call('delete_upkeep_job', { job: oil.id, hard: true })).ok, true);
  // School: off by default, so the tools refuse until it's on; then a log for a kid shows in the summary.
  assert.equal((await mcp('tools/call', { name: 'get_school_summary', arguments: {} }).then((r) => r.json()) as any).result.isError, true);
  const features = ((await (await rest('/api/settings')).json()) as any).features;
  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ features: { ...features, school: true } }) });
  await rest(`/api/school/kids/${avaId}`, { method: 'PUT', body: JSON.stringify({ mode: 'home' }) });
  assert.equal((await call('log_school', { kids: ['ava'], subject: 'math', minutes: 45, date: today })).logs[0].pending, false);
  const school = await call('get_school_summary', { from: today, to: today, kid: 'Ava' });
  await rest('/api/school/grades', { method: 'PUT', body: JSON.stringify({ memberId: avaId, year: 2026, term: 1, subjectId: 'ss-math', grade: 'A-' }) });
  assert.deepEqual((await call('get_school_grades', { kid: 'ava', year: 2026 })).grades.map((g: any) => g.grade), ['A-']);
  const test = (await call('create_chore', { title: 'Spelling test', member: 'ava', dueDate: today, subject: 'reading', schoolKind: 'test' })).chore;
  assert.deepEqual([test.schoolSubjectId, test.schoolKind, test.points], ['ss-reading', 'test', 0]);
  assert.deepEqual(school.rows.map((r: any) => [r.subjectId, r.minutes]), [['ss-math', 45]]);
  // School lunch: a kid who goes to a school picks a packed lunch, which the read shows.
  await rest(`/api/school/kids/${avaId}`, { method: 'PUT', body: JSON.stringify({ mode: 'enrolled' }) });
  assert.equal((await call('set_school_lunch', { kid: 'ava', choice: 'packed', date: '2030-01-08' })).kids[0].choice, 'packed');
  assert.equal((await call('get_school_lunch', { date: '2030-01-08' })).kids[0].choice, 'packed');
  const note = (await call('add_note', { target: `event:${ev.id}`, body: 'Bring flowers', member: 'ava' })).note;
  assert.equal(note.body, 'Bring flowers');
  await call('add_note', { target: `list_item:${item.id}`, body: 'Oat, please' });
  assert.equal((await call('update_note', { noteId: note.id, body: 'Bring roses' })).note.body, 'Bring roses');
  assert.deepEqual((await call('list_notes', { target: `event:${ev.id}` })).notes.map((n: any) => n.body), ['Bring roses']);
  const book = (await call('add_tracker_entry', { kind: 'reading', member: 'ava', title: 'Matilda', data: { totalPages: 240 } })).entry;
  assert.equal((await call('update_tracker_entry', { entryId: book.id, data: { pagesRead: 60, rating: 4 } })).entry.data.pagesRead, 60);
  const audio = (await call('add_tracker_entry', { kind: 'reading', member: 'ava', title: 'Holes', data: { format: 'audiobook', totalMinutes: 460 } })).entry;
  const { log, bookId, ...listened } = (await call('update_tracker_entry', { entryId: audio.id, data: { minutesListened: 90 } })).entry.data;
  assert.deepEqual(listened, { format: 'audiobook', status: 'reading', totalMinutes: 460, minutesListened: 90 });
  assert.ok(bookId, 'an audiobook joins the library too (shelve.ts)');
  assert.deepEqual(log.map((d: any) => d.amount), [90], "today's listening is logged");
  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ aiHealthAccess: true }) }); // health over MCP is off until a parent allows it
  await call('add_tracker_entry', { kind: 'health', member: 'ava', title: 'Checkup', data: { type: 'checkup', weight: { value: 50, unit: 'lb' } } });
  assert.deepEqual((await call('list_tracker_entries', { member: 'ava' })).entries.map((e: any) => e.kind).sort(), ['health', 'reading', 'reading']);
  await call('delete_event', { id: ev.id });
});

test('mcp: save_color_scheme refuses a scheme that fails contrast, and names the pair', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const body = await (await mcp('tools/call', { name: 'save_color_scheme', arguments: {
    name: 'Murky', light: { bg: '#FFFFFF', card: '#FFFFFF', text: '#BBBBBB', accent: '#1F7A8C' }, dark: { bg: '#111111', card: '#1A1A1A', text: '#EEEEEE', accent: '#1F7A8C' },
  } })).json() as any;
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /Murky \(light mode\): Text on background is/);
});

test('mcp: meal planning recipes, weekly retrieval, assignment, and reviewed shopping application', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const body = await (await mcp('tools/call', { name, arguments: args })).json() as any;
    assert.equal(body.error, undefined, `${name}: ${JSON.stringify(body.error)}`);
    assert.notEqual(body.result.isError, true, `${name}: ${JSON.stringify(body.result.content)}`);
    return body.result.structuredContent;
  };
  const member = (await call('add_member', { name: 'Ava', color: '#ff0000' })).member;
  const list = (await call('create_list', { name: 'Groceries', kind: 'shopping' })).list;
  const existing = (await call('add_list_items', { listId: list.id, items: [{ title: 'Rice', quantity: '1 bag' }] })).items[0];
  const recipe = (await call('create_recipe', {
    name: 'Rice bowl', defaultServings: 2, sourceUrl: 'https://example.com/rice',
    ingredients: JSON.stringify([{ name: 'Rice', quantity: 1, unit: 'cup', category: 'Grains' }, { name: 'Salt', qualifier: 'to taste' }]),
  })).recipe;
  assert.equal((await call('get_recipe', { id: recipe.id })).recipe.sourceUrl, 'https://example.com/rice');
  const imported = await call('import_recipe', { source: 'kit', externalId: 'k1', name: 'Kit curry', servings: 2, ingredients: JSON.stringify([{ text: '1.5 tablespoon Curry Paste', pantry: false }, 'Salt']), steps: ['Simmer.'], plan: { date: '2026-09-22', slot: 'dinner' } });
  assert.equal(imported.created, true); assert.equal(imported.planned, true);
  assert.equal((await call('import_recipe', { source: 'kit', externalId: 'k1', name: 'Kit curry', ingredients: [] })).recipeId, imported.recipeId);
  await call('delete_meal', { mealId: imported.mealId }); await call('delete_recipe', { recipe: imported.recipeId });
  assert.deepEqual((await call('list_recipes', { search: 'RICE', category: 'grains' })).recipes.map((r: any) => r.id), [recipe.id]);
  assert.deepEqual((await call('list_recipes', { category: 'Dairy' })).recipes, []);
  assert.deepEqual((await call('favorite_recipe', { recipeId: recipe.id, memberId: 'ava' })).recipe.favoritedBy, [member.id]);
  assert.deepEqual((await call('list_recipes', { favoriteOf: 'AVA' })).recipes.map((r: any) => r.id), [recipe.id]);
  assert.deepEqual((await call('favorite_recipe', { recipeId: recipe.id, memberId: 'Ava', favorite: false })).recipe.favoritedBy, []);
  assert.deepEqual((await call('list_recipes', { favoriteOf: 'Ava' })).recipes, []);
  const leo = (await call('add_member', { name: 'Leo', color: '#00aa00' })).member;
  assert.deepEqual((await call('send_recipe', { recipeId: recipe.id, memberId: 'ava', to: ['LEO'], note: 'Tonight?' })).to, [leo.id]);
  const meal = (await call('create_meal', { date: '2026-09-21', slot: 'dinner', recipeId: recipe.id, servings: 4, member: 'aV' })).meal;
  assert.equal(meal.assigneeMemberId, member.id);
  assert.equal(meal.calendarEventId, null);
  const lastDay = (await call('create_meal', { date: '2026-09-27', slot: 'lunch', mealKind: 'dining_out' })).meal;
  await call('create_meal', { date: '2026-09-28', slot: 'dinner', title: 'Leftovers', mealKind: 'freeform' });
  assert.deepEqual((await call('list_meals', { from: '2026-09-21' })).meals.map((m: any) => m.id), [meal.id, lastDay.id]);
  assert.deepEqual((await call('list_meals', { from: '2026-09-27', to: '2026-09-27' })).meals.map((m: any) => m.id), [lastDay.id]);
  await call('update_recipe', { id: recipe.id, ingredients: [{ name: 'Rice', quantity: 2, unit: 'cup' }, { name: 'Salt', qualifier: 'to taste' }] });
  assert.equal((await call('update_meal', { id: meal.id, notes: 'Batch cook' })).meal.recipeSnapshot.ingredients[0].quantity, 1);
  assert.equal((await call('update_meal', { id: meal.id, refreshRecipe: true, member: null })).meal.assigneeMemberId, null);
  assert.equal((await call('update_meal', { id: meal.id, member: member.id })).meal.assigneeMemberId, member.id);

  const range = { from: '2026-09-21', to: '2026-09-27' };
  assert.equal((await call('get_meal_projection', range)).listId, null);
  const preview = await call('get_meal_projection', { ...range, listName: 'gROC' });
  assert.equal(preview.listId, list.id);
  const rice = preview.items.find((i: any) => i.name === 'Rice');
  const salt = preview.items.find((i: any) => i.name === 'Salt');
  assert.equal(rice.quantity, 4);
  assert.equal(rice.sources[0].mealId, meal.id);
  assert.equal(rice.sources[0].date, meal.date);
  assert.equal(rice.matches[0].id, existing.id);
  assert.equal(salt.scalable, false);
  const applied = await call('apply_meal_projection', { ...range, listName: 'GROCERIES', omitKeys: JSON.stringify([salt.key]), includeNotes: true });
  assert.equal(applied.added, 1);
  assert.equal(applied.itemIds.length, 1);
  assert.equal(applied.projection.items.find((i: any) => i.name === 'Rice').applied, true);
  assert.equal(applied.projection.items.find((i: any) => i.name === 'Salt').applied, false);
  const items = (await call('get_list', { list: list.id })).items;
  assert.equal(items.length, 2);
  assert.equal(items.find((i: any) => i.id === existing.id).quantity, '1 bag');
  const added = items.find((i: any) => i.id === applied.itemIds[0]);
  assert.equal(added.quantity, '4 cup');
  assert.match(added.notes, /2026-09-21.*dinner.*Rice bowl/);
  assert.equal((await call('apply_meal_projection', { ...range, listId: list.id, omitKeys: [salt.key], includeNotes: true })).added, 0);
  assert.equal((await call('apply_meal_projection', { from: '2026-09-20', to: '2026-09-28', listId: list.id, omitKeys: [salt.key] })).added, 0);
  await call('update_meal', { id: meal.id, servings: 6 });
  assert.equal((await call('get_meal_projection', { ...range, listId: list.id })).items.find((i: any) => i.name === 'Rice').changedSinceApplied, true);
  assert.equal((await call('apply_meal_projection', { ...range, listId: list.id, omitKeys: [salt.key] })).added, 0);
  const remainder = await call('apply_meal_projection', { ...range, listId: list.id, includeNotes: false });
  assert.equal(remainder.added, 1);
  assert.equal((await call('get_list', { list: list.id })).items.find((i: any) => i.id === remainder.itemIds[0]).notes, null);
  const other = (await call('create_list', { name: 'Weekend groceries', kind: 'shopping' })).list;
  assert.equal((await call('apply_meal_projection', { ...range, listId: other.id })).added, 2, 'claims are per list');
  assert.equal((await call('update_recipe', { id: recipe.id, archived: true })).recipe.archived, true);
  assert.deepEqual((await call('list_recipes')).recipes, []);
  assert.equal((await call('list_recipes', { archived: true })).recipes[0].id, recipe.id);
  assert.equal((await call('get_recipe', { id: recipe.id })).recipe.archived, true);
  assert.equal((await call('list_meals', range)).meals[0].recipeSnapshot.name, 'Rice bowl');
  assert.equal((await call('update_recipe', { id: recipe.id, archived: false })).recipe.archived, false);
  assert.deepEqual(await (await rest('/api/events?from=2026-09-20&to=2026-09-29')).json(), []);
});

test('mcp: meal kit imports, reads and parent-only Done use the REST contract', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const call = async (name: string, args: Record<string, unknown> = {}, key = ADMIN_KEY) => {
    const body = await (await mcp('tools/call', { name, arguments: args }, key)).json() as any;
    assert.equal(body.error, undefined);
    return body.result;
  };
  const input = { source: 'box-service', externalId: 'tacos', name: 'Tacos', ingredients: [], kit: { receivedOn: '2026-11-20', quantity: 2 } };
  const imported = await call('import_recipe', input);
  assert.notEqual(imported.isError, true);
  await call('import_recipe', input);
  const kits = (await call('list_meal_kits')).structuredContent.kits;
  assert.equal(kits.length, 1);
  assert.deepEqual([kits[0].provider, kits[0].cookBy, kits[0].left], ['box-service', '2026-11-27', 2]);
  const recipe = (await call('get_recipe', { id: imported.structuredContent.recipeId })).structuredContent.recipe;
  assert.equal(recipe.kits[0].id, kits[0].id);
  const wall = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'Wall', scope: 'display' }) })).json() as any;
  assert.notEqual((await call('list_meal_kits', {}, wall.key)).isError, true);
  assert.equal((await call('mark_meal_kit_done', { id: kits[0].id }, wall.key)).isError, true);
  assert.notEqual((await call('mark_meal_kit_done', { id: kits[0].id, count: 1 })).isError, true);
  assert.equal((await call('list_meal_kits')).structuredContent.kits[0].left, 1);
  const leftover = { kind: 'prepped', title: 'Leftover lasagna', receivedOn: '2026-11-20', quantity: 2 };
  assert.equal((await call('add_ready_item', leftover, wall.key)).isError, true);
  const added = await call('add_ready_item', leftover);
  assert.notEqual(added.isError, true);
  assert.equal(added.structuredContent.kind, 'prepped');
  assert.equal(added.structuredContent.cookBy, '2026-11-24');
  const kitWithServings = await call('add_ready_item', { kind: 'kit', title: 'Soup kit', receivedOn: '2026-11-20', quantity: 2, servings: 2 });
  assert.notEqual(kitWithServings.isError, true);
  assert.equal(kitWithServings.structuredContent.servings, 2);

  const planned = await call('create_meal', { readyId: added.structuredContent.id, date: '2026-11-24', slot: 'dinner', prepOn: '2026-11-23' });
  assert.equal(planned.structuredContent.meal.prepOn, '2026-11-23');
});

test('mcp: meal planning preserves route authorization and returns resolution/validation errors', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const call = async (name: string, args: Record<string, unknown>, key = ADMIN_KEY) => {
    const body = await (await mcp('tools/call', { name, arguments: args }, key)).json() as any;
    assert.equal(body.error, undefined, JSON.stringify(body.error));
    return body.result;
  };
  const fail = async (name: string, args: Record<string, unknown>, pattern: RegExp, key = ADMIN_KEY) => {
    const result = await call(name, args, key);
    assert.equal(result.isError, true, `${name}: ${JSON.stringify(result)}`);
    assert.match(result.content[0].text, pattern);
  };
  const emma = (await call('add_member', { name: 'Emma', color: '#111111' })).structuredContent.member;
  await call('add_member', { name: 'Emmanuel', color: '#222222' });
  const mealInput = { date: '2026-09-21', slot: 'dinner', title: 'Pasta' };
  await fail('create_meal', { ...mealInput, member: 'Em' }, /multiple members/);
  await fail('create_meal', { ...mealInput, member: 'Nobody' }, /No member found/);
  const meal = (await call('create_meal', { ...mealInput, member: 'EMMA' })).structuredContent.meal;
  await fail('update_meal', { id: meal.id, member: 'Nobody' }, /No member found/);
  const recipe = (await call('create_recipe', { name: 'Pasta' })).structuredContent.recipe;
  const list = (await call('create_list', { name: 'Groceries', kind: 'shopping' })).structuredContent.list;
  await call('create_list', { name: 'Groceries weekend', kind: 'shopping' });
  await call('create_list', { name: 'Tasks', kind: 'todo' });
  const range = { from: '2026-09-21', to: '2026-09-27' };
  for (const name of ['get_meal_projection', 'apply_meal_projection']) {
    await fail(name, { ...range, listName: 'groc' }, /multiple lists/);
    await fail(name, { ...range, listName: 'Missing' }, /No list found/);
    await fail(name, { ...range, listName: 'Tasks' }, /active Groceries list not found/);
  }
  await fail('apply_meal_projection', range, /listId or listName is required/);
  await fail('get_recipe', { id: 'missing' }, /recipe not found/);
  await fail('list_meals', { from: '2026-09-28', to: '2026-09-21' }, /range must be ordered/);
  await fail('create_meal', { ...mealInput, date: '2026-02-30' }, /real YYYY-MM-DD date/);
  const display = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'Emma device', scope: 'display' }) })).json() as any;
  for (const [name, args] of [
    ['create_recipe', { name: 'Denied' }], ['update_recipe', { id: recipe.id, archived: true }],
    ['create_meal', mealInput], ['get_meal_projection', { ...range, listId: list.id }], ['apply_meal_projection', { ...range, listName: 'Groceries' }],
  ] as const) await fail(name, args, /display key cannot access/, display.key);
  await fail('update_meal', { id: meal.id, notes: 'Denied' }, /A parent changes the meal plan/, display.key);
  assert.equal((await rest(`/api/keys/${display.id}`, { method: 'PATCH', body: JSON.stringify({ owner: emma.id }) })).status, 200);
  const updated = await call('update_meal', { id: meal.id, notes: 'Ready', status: 'prepared' }, display.key);
  assert.notEqual(updated.isError, true, JSON.stringify(updated));
  assert.equal(updated.structuredContent.meal.notes, 'Ready');
  await fail('update_meal', { id: meal.id, member: null }, /A parent changes the meal plan/, display.key);
  await fail('update_meal', { id: meal.id, title: 'Denied' }, /A parent changes the meal plan/, display.key);
  for (const [name, args] of [
    ['list_recipes', {}], ['get_recipe', { id: recipe.id }], ['list_meals', range],
  ] as const) assert.notEqual((await call(name, args, display.key)).isError, true, name);
  assert.equal((await call('get_recipe', { id: recipe.id })).structuredContent.recipe.archived, false);
  assert.equal((await call('get_list', { list: list.id })).structuredContent.items.length, 0);
});

test('mcp: restaurant binder tools find places by name and keep menu items', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Max', color: '#ff0000' }) });
  const call = async (name: string, args: unknown) => {
    const body = await (await mcp('tools/call', { name, arguments: args })).json() as any;
    assert.equal(body.result.isError, undefined, JSON.stringify(body));
    return body.result.structuredContent;
  };
  const { restaurant } = await call('create_restaurant', { name: 'Golden Bowl', cuisine: 'Chinese', menu: JSON.stringify([{ section: 'Noodles', name: 'Lo mein', priceCents: 1095 }]) });
  const got = (await call('get_restaurant', { restaurant: 'golden bowl' })).restaurant;
  assert.equal(got.id, restaurant.id);
  const { restaurant: edited } = await call('update_restaurant', { restaurant: 'Golden Bowl', menu: [{ ...got.menu[0], favorite: true }, { name: 'Egg rolls', priceCents: 450 }] });
  assert.equal(edited.menu[0].id, got.menu[0].id);
  assert.equal(edited.menu[0].favorite, true);
  assert.equal((await call('list_restaurants', { search: 'egg' })).restaurants.length, 1);
  const { meal } = await call('create_meal', { date: '2099-10-09', slot: 'dinner', mealKind: 'dining_out', restaurantId: restaurant.id, orderType: 'delivery' });
  assert.equal(meal.title, 'Golden Bowl');
  const ordered = (await call('set_meal_order', { mealId: meal.id, member: 'max', items: JSON.stringify([{ menuItemId: got.menu[0].id, name: 'Lo mein', qty: 2 }]), note: 'Extra sauce' })).meal;
  assert.deepEqual(ordered.orders[0].items, [{ menuItemId: got.menu[0].id, name: 'Lo mein', qty: 2, note: null }]);
  assert.equal((await call('ask_for_orders', { mealId: meal.id })).ok, true);
  assert.equal((await call('create_poll', { question: 'Dinner out?', ideas: ['Home'], restaurants: ['golden bowl'] })).poll.options[1].restaurantId, restaurant.id);
  await call('close_poll', { poll: 'Dinner out?' });
  // From a menu photo: the existing place gets only the new item.
  const imported = await call('import_restaurant', { name: 'GOLDEN BOWL', cuisine: 'Thai', menu: JSON.stringify([{ section: 'Noodles', name: 'lo mein', price: '$9' }, { name: 'Wonton soup', price: 6 }]) });
  assert.equal(imported.summary, 'Added 1 item to Golden Bowl (1 already there)');
  assert.equal(imported.restaurant.cuisine, 'Chinese');
});

test('mcp: meal planning tools use REST permissions, snapshots, and idempotent projection application', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const call = async (name: string, args: unknown) => {
    const body = await (await mcp('tools/call', { name, arguments: args })).json() as any;
    assert.equal(body.result.isError, undefined, JSON.stringify(body));
    return body.result.structuredContent;
  };
  const { recipe } = await call('create_recipe', { name: 'Soup', defaultServings: 2, ingredients: [{ name: 'Carrots', quantity: 3 }] });
  assert.equal((await call('get_recipe', { id: recipe.id })).recipe.name, 'Soup');
  assert.equal((await call('list_recipes', { search: 'soup' })).recipes.length, 1);
  const { meal } = await call('create_meal', { date: '2026-10-05', slot: 'dinner', recipeId: recipe.id, servings: 4 });
  await call('update_recipe', { id: recipe.id, defaultServings: 8 });
  assert.equal((await call('update_meal', { id: meal.id, notes: 'Cook early' })).meal.recipeSnapshot.defaultServings, 2);
  const range = { from: '2026-10-05', to: '2026-10-11' };
  assert.equal((await call('list_meals', range)).meals.length, 1);
  const list = await (await rest('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Groceries', kind: 'shopping' }) })).json() as any;
  assert.equal((await call('get_meal_projection', { ...range, listId: list.id })).items[0].quantity, 6);
  assert.equal((await call('apply_meal_projection', { ...range, listId: list.id })).added, 1);
  assert.equal((await call('apply_meal_projection', { ...range, listId: list.id })).added, 0);
});

// Delete tools: each is a thin wrapper on the REST DELETE, so a display key gets exactly the REST
// route's answer (lists, items, steps and notes are allowed; the rest need full access).
async function deleteSetup() {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const displayKey = (await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'wall', scope: 'display' }) })).json() as any).key as string;
  const call = async (name: string, args: Record<string, unknown>, key = ADMIN_KEY) => ((await (await mcp('tools/call', { name, arguments: args }, key)).json()) as any).result;
  const ok = async (name: string, args: Record<string, unknown>, key = ADMIN_KEY) => {
    const r = await call(name, args, key);
    assert.notEqual(r.isError, true, `${name}: ${JSON.stringify(r.content)}`);
    return r.structuredContent;
  };
  return { rest, call, ok, displayKey };
}

test('mcp: delete_list removes a list by exact name only; display keys may not (as REST)', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  await ok('create_list', { name: 'Fish tacos' });
  await ok('create_list', { name: 'Old chores' });
  const partial = await call('delete_list', { list: 'tacos' });
  assert.equal(partial.isError, true);
  assert.match(partial.content[0].text, /exact name/);
  assert.equal((await call('delete_list', { list: 'OLD CHORES' }, displayKey)).isError, true);
  assert.match((await call('delete_list', { list: 'OLD CHORES' })).content[0].text, /Deleted list "Old chores"/);
  await ok('delete_list', { list: 'fish tacos' });
  assert.deepEqual((await ok('list_lists', {})).lists, []);
});

test('mcp: delete_list_item removes an item; display keys may', async () => {
  const { ok, displayKey } = await deleteSetup();
  await ok('create_list', { name: 'Routine' });
  const [a, b] = (await ok('add_list_items', { listName: 'routine', items: ['Brush teeth', 'Pajamas'] })).items;
  await ok('delete_list_item', { list: 'routine', itemId: a.id });
  await ok('delete_list_item', { list: 'routine', itemId: b.id }, displayKey);
  assert.deepEqual((await ok('get_list', { list: 'routine' })).items, []);
});

test('mcp: delete_list_step removes a step and returns the item; display keys may', async () => {
  const { ok, displayKey } = await deleteSetup();
  await ok('create_list', { name: 'Routine' });
  const [item] = (await ok('add_list_items', { listName: 'routine', items: [{ title: 'Bedtime', steps: ['Bath', 'Book', 'Lights'] }] })).items;
  await ok('set_step_done', { list: 'routine', itemId: item.id, stepId: item.steps[0].id, done: true });
  await ok('set_step_done', { list: 'routine', itemId: item.id, stepId: item.steps[1].id, done: true });
  const after = (await ok('delete_list_step', { list: 'routine', itemId: item.id, stepId: item.steps[2].id }, displayKey)).item;
  assert.deepEqual([after.stepsTotal, after.done], [2, true], 'remaining steps all done completes the item');
});

test('mcp: delete_note removes a note; display keys may', async () => {
  const { ok, displayKey } = await deleteSetup();
  await ok('create_list', { name: 'Todo' });
  const [item] = (await ok('add_list_items', { listName: 'todo', items: ['Call grandma'] })).items;
  const n1 = (await ok('add_note', { target: `list_item:${item.id}`, body: 'Sunday' })).note;
  const n2 = (await ok('add_note', { target: `list_item:${item.id}`, body: 'After lunch' })).note;
  await ok('delete_note', { noteId: n1.id });
  await ok('delete_note', { noteId: n2.id }, displayKey);
  assert.deepEqual((await ok('list_notes', { target: `list_item:${item.id}` })).notes, []);
});

test('mcp: delete_chore needs full access and removes the chore from the list', async () => {
  const { rest, call, ok, displayKey } = await deleteSetup();
  const chore = (await ok('create_chore', { title: 'Dishes', dueDate: '2026-05-01' })).chore;
  await ok('complete_chore', { choreId: chore.id, date: '2026-05-01' });
  assert.equal((await call('delete_chore', { choreId: chore.id }, displayKey)).isError, true);
  await ok('delete_chore', { choreId: chore.id });
  assert.deepEqual(await (await rest('/api/chores')).json(), []);
});

test('mcp: delete_tracker_entry needs full access', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  const book = (await ok('add_tracker_entry', { kind: 'reading', title: 'Matilda' })).entry;
  assert.equal((await call('delete_tracker_entry', { entryId: book.id }, displayKey)).isError, true);
  await ok('delete_tracker_entry', { entryId: book.id });
  assert.deepEqual((await ok('list_tracker_entries', {})).entries, []);
});

test('mcp: delete_meal needs full access', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  const meal = (await ok('create_meal', { date: '2026-09-28', slot: 'dinner', title: 'Leftovers', mealKind: 'freeform' })).meal;
  assert.equal((await call('delete_meal', { mealId: meal.id }, displayKey)).isError, true);
  await ok('delete_meal', { mealId: meal.id });
  assert.deepEqual((await ok('list_meals', { from: '2026-09-28' })).meals, []);
});

test('mcp: delete_recipe needs full access and an id or exact name', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  const recipe = (await ok('create_recipe', { name: 'Fish tacos', ingredients: [{ name: 'Fish' }] })).recipe;
  assert.equal((await call('delete_recipe', { recipe: 'tacos' })).isError, true);
  assert.equal((await call('delete_recipe', { recipe: recipe.id }, displayKey)).isError, true);
  await ok('delete_recipe', { recipe: 'FISH TACOS' });
  assert.deepEqual((await ok('list_recipes', { archived: true })).recipes, []);
});

test('mcp: award_points needs full access', async () => {
  const { rest, call, ok, displayKey } = await deleteSetup();
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Ava', color: '#ff0000' }) });
  assert.equal((await call('award_points', { member: 'Ava', points: 5 }, displayKey)).isError, true);
  assert.equal((await ok('award_points', { member: 'Ava', points: 5 })).balance, 5);
});

test('mcp: Free time tools give, end and use bonus Free time; giving needs full access', async () => {
  const { rest, call, ok, displayKey } = await deleteSetup();
  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ timezone: 'UTC' }) });
  const maya = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Maya', color: '#557799' }) })).json() as any;
  await rest(`/api/routine-mode/${maya.id}`, { method: 'PUT', body: JSON.stringify({ enabled: true, start: '00:00', cutoff: '23:59' }) });
  await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Read', memberId: maya.id, rrule: 'FREQ=DAILY' }) });
  assert.equal((await ok('get_free_time', { member: 'maya' })).locked, true);
  assert.equal((await call('grant_free_time', { member: 'maya', minutes: 30 }, displayKey)).isError, true);
  const given = await ok('grant_free_time', { member: 'maya', minutes: 30 });
  assert.deepEqual([given.locked, given.reason, given.bonus.grants.length], [false, 'bonus', 1]);
  const ended = await ok('revoke_free_time', { member: 'maya', grantId: given.bonus.grants[0].id });
  assert.equal(ended.locked, true);
  const reward = (await ok('create_reward', { title: 'Screen time', cost: 1, freeMinutes: 15 })).reward;
  assert.deepEqual([reward.kind, reward.freeMinutes, reward.needsApproval], ['freeTime', 15, false]);
  assert.equal((await call('use_free_time', { member: 'maya' })).isError, true, 'nothing saved yet');
});

test('mcp: delete_reward needs full access', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  const reward = (await ok('create_reward', { title: 'Movie night', cost: 100 })).reward;
  assert.equal((await call('delete_reward', { reward: 'movie night' }, displayKey)).isError, true);
  await ok('delete_reward', { reward: reward.id });
  assert.deepEqual((await ok('list_rewards', { archived: true })).rewards, []);
});

test('mcp: booleans sent as text ("true"/"false") are accepted, and still advertised as booleans', async () => {
  const { ok } = await deleteSetup();
  const chore = (await ok('create_chore', { title: 'Feed cat', dueDate: '2026-05-01', needsApproval: 'true', approveTimedPlay: 'false' })).chore;
  assert.equal(chore.needsApproval, true);
  assert.equal((await ok('update_chore', { choreId: chore.id, needsApproval: 'false' })).chore.needsApproval, false);
  assert.equal((await ok('update_chore', { choreId: chore.id, title: 'true' })).chore.title, 'true', 'string arguments are left alone');

  const { mcp } = makeApp(makeEnv());
  const tools = ((await (await mcp('tools/list', {})).json()) as any).result.tools;
  const props = tools.find((t: any) => t.name === 'update_chore').inputSchema.properties;
  assert.deepEqual(props.needsApproval.type, ['boolean', 'null'], JSON.stringify(props.needsApproval));
  assert.equal(props.approveTimedPlay.type, 'boolean');
});

test('mcp: create_event and update_event take busy (Show as free or busy)', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const cal = await (await rest('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'local', name: 'Fam' }) })).json() as any;
  const made = await (await mcp('tools/call', { name: 'create_event', arguments: { calendarId: cal.id, title: 'Delivery window', start: '2030-01-01T13:00:00Z', end: '2030-01-02T01:00:00Z', busy: false } })).json() as any;
  assert.equal(made.result.isError, undefined, JSON.stringify(made));
  assert.equal(made.result.structuredContent.event.busy, false);
  const upd = await (await mcp('tools/call', { name: 'update_event', arguments: { id: made.result.structuredContent.event.id, busy: true } })).json() as any;
  assert.equal(upd.result.structuredContent.event.busy, true);
  const plain = await (await mcp('tools/call', { name: 'create_event', arguments: { calendarId: cal.id, title: 'Soccer', start: '2030-01-01T15:00:00Z', end: '2030-01-01T16:00:00Z' } })).json() as any;
  assert.equal(plain.result.structuredContent.event.busy, true, 'busy by default');
});

test('mcp: the default list per type: update_list sets it, list_lists shows it, add_list_items uses it when no list is named', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  await rest('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Market', kind: 'shopping', catalog: 'groceries' }) });
  const costco = await (await rest('/api/lists', { method: 'POST', body: JSON.stringify({ name: 'Costco', kind: 'shopping', catalog: 'groceries' }) })).json() as any;

  assert.equal((await call('add_list_items', { items: ['Bananas'] })).structuredContent.items?.length ?? 0, 1, 'no default yet: the first Groceries list');
  const set = await call('update_list', { list: 'Costco', isDefault: true });
  assert.equal(set.structuredContent.list.isDefault, true);
  assert.match((await call('list_lists', {})).content[0].text, /Costco \(default Groceries\)/);
  await call('add_list_items', { items: ['Milk'] });
  const detail = await (await rest(`/api/lists/${costco.id}`)).json() as any;
  assert.deepEqual(detail.items.map((i: any) => i.title), ['Milk'], 'no list named: the default Groceries list');
});

test('mcp: search_books looks a book up (Open Library, through the server)', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ docs: [{ title: 'Holes', author_name: ['Louis Sachar'], number_of_pages_median: 233, cover_i: 7 }] })) as typeof fetch;
  try {
    const res = (await (await mcp('tools/call', { name: 'search_books', arguments: { q: 'holes' } })).json() as any).result;
    assert.deepEqual(res.structuredContent.books[0], { title: 'Holes', author: 'Louis Sachar', pages: 233, coverId: 7, coverUrl: 'https://covers.openlibrary.org/b/id/7-M.jpg' });
    assert.match(res.content[0].text, /Holes by Louis Sachar/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('mcp: the library: add_to_library by title or ISBN, list_library searches and shows readers', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  const added = await call('add_to_library', { title: 'Holes', author: 'Louis Sachar' });
  assert.equal(added.structuredContent.book.title, 'Holes');
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ docs: [{ title: 'Matilda', author_name: ['Roald Dahl'] }] })) as typeof fetch;
  try { assert.equal((await call('add_to_library', { isbn: '9780142410370' })).structuredContent.book.author, 'Roald Dahl'); }
  finally { globalThis.fetch = realFetch; }
  const listed = await call('list_library', { q: 'dahl' });
  assert.deepEqual(listed.structuredContent.books.map((b: any) => b.title), ['Matilda']);
  assert.match((await call('list_library', {})).content[0].text, /2 books/);
  assert.match((await call('add_to_library', { title: 'Holes', isbn: '9780142410370' })).content[0].text, /already/i);
});

test('mcp: audiobooks are their own library items: add_to_library and update_library_book take format, list_library filters by it', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  await call('add_to_library', { title: 'Holes', author: 'Louis Sachar' });
  const audio = await call('add_to_library', { title: 'Wonder', format: 'audiobook' });
  assert.equal(audio.structuredContent.book.format, 'audiobook');
  const listed = await call('list_library', { format: 'audiobook' });
  assert.deepEqual(listed.structuredContent.books.map((b: any) => [b.title, b.format]), [['Wonder', 'audiobook']]);
  assert.match(listed.content[0].text, /Wonder \(audiobook\)/);
  assert.equal((await call('update_library_book', { book: 'Wonder', format: 'book' })).structuredContent.book.format, 'book');
});

test('mcp: update_library_book lends a book out (by title), moves it and brings it back; list_library finds loans', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  await call('add_to_library', { title: 'Holes', location: 'Living room shelf' });
  const lent = await call('update_library_book', { book: 'holes', lentTo: 'Grandma' });
  assert.equal(lent.structuredContent.book.lentTo, 'Grandma');
  assert.match(lent.content[0].text, /lent to Grandma/i);
  assert.deepEqual((await call('list_library', { lent: true })).structuredContent.books.map((b: any) => b.title), ['Holes']);
  const back = await call('update_library_book', { book: 'Holes', lentTo: null, location: "Maya's room" });
  assert.deepEqual([back.structuredContent.book.lentTo, back.structuredContent.book.location], [null, "Maya's room"]);
  assert.equal((await call('update_library_book', { book: 'Nope' })).isError, true);
});

test('mcp: refresh_library_book_details looks a book up on Open Library by title', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const call = async (name: string, args: Record<string, unknown>) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  await call('add_to_library', { title: 'Holes', author: 'Louis Sachar' });
  await new Promise((r) => setTimeout(r, 20)); // its background lookup (offline in tests) is done
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('search.json')) return Response.json({ docs: [{ key: '/works/OL5W', title: 'Holes', author_name: ['Louis Sachar'], first_publish_year: 1998 }] });
    return Response.json({ description: 'Stanley Yelnats digs holes.' });
  }) as typeof fetch;
  try {
    const r = await call('refresh_library_book_details', { book: 'holes' });
    assert.deepEqual([r.structuredContent.book.year, r.structuredContent.book.description, r.structuredContent.book.workKey], [1998, 'Stanley Yelnats digs holes.', '/works/OL5W']);
    assert.equal((await call('refresh_library_book_details', { book: 'Nope' })).isError, true);
  } finally { globalThis.fetch = realFetch; }
});

test('mcp: activity actions are listed, queued for a person by name, and their saved data read', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const files: ZipFile[] = Object.entries({
    'kinwall-plugin.json': JSON.stringify({
      id: 'spelling', name: 'Spelling practice', version: '1.2.0',
      actions: { addList: { description: 'Add a spelling list.', input: { properties: { title: { type: 'string' }, words: { type: 'array', items: { type: 'string' } }, testDate: { type: 'string' } }, required: ['title', 'words'] } } },
    }),
    'index.html': '<h1>Spelling</h1>',
  }).map(([name, text]) => ({ name, data: new TextEncoder().encode(text), modified: new Date() }));
  const pkg = new Uint8Array(await new Response(zipStream(async () => files.shift() ?? null)).arrayBuffer());
  assert.equal((await rest('/api/plugins', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: pkg })).status, 201);
  const maya = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Maya', color: '#7ED9A6' }) })).json() as any;
  const call = async (name: string, args: Record<string, unknown>, key = ADMIN_KEY) => (await (await mcp('tools/call', { name, arguments: args }, key)).json() as any).result;

  const listed = await call('list_activity_actions', {});
  assert.deepEqual(listed.structuredContent.activities.map((a: any) => [a.name, Object.keys(a.actions)]), [['Spelling practice', ['addList']]]);

  const input = { title: 'Adding -ing', words: ['swimming', 'giving'], testDate: '2026-10-09' };
  const run = await call('run_activity_action', { activity: 'spelling practice', member: 'maya', action: 'addList', input });
  assert.notEqual(run.isError, true, JSON.stringify(run));
  assert.match(run.content[0].text, /applies the next time maya opens Spelling practice/);
  assert.deepEqual(run.structuredContent.item.input, input);
  assert.equal(run.structuredContent.item.member, maya.id);
  const pending = await (await rest(`/api/plugins/spelling/actions/pending?member=${maya.id}`)).json() as any[];
  assert.equal(pending.length, 1);

  // The route's checks come back as readable errors.
  const bad = await call('run_activity_action', { activity: 'spelling', member: 'Maya', action: 'addList', input: { words: ['x'] } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /title is required/);
  assert.match((await call('run_activity_action', { activity: 'chess', action: 'addList' })).content[0].text, /No installed activity matching "chess"/);
  // Wall screens and kids' devices can't queue.
  const display = await (await rest('/api/keys', { method: 'POST', body: JSON.stringify({ name: 'Wall', scope: 'display' }) })).json() as any;
  assert.equal((await call('run_activity_action', { activity: 'spelling', member: 'Maya', action: 'addList', input }, display.key)).isError, true);

  await rest('/api/plugins/spelling/data', { method: 'PUT', body: JSON.stringify({ member: maya.id, key: 'list-1', value: { title: 'Adding -ing' } }) });
  assert.deepEqual((await call('get_activity_data', { activity: 'spelling', member: 'Maya' })).structuredContent.data, { 'list-1': { title: 'Adding -ing' } });
  assert.deepEqual((await call('get_activity_data', { activity: 'spelling' })).structuredContent.data, {});

  // reset_activity_time: clears today's counted play for one person; full access only.
  const chore = await (await rest('/api/chores', { method: 'POST', body: JSON.stringify({ title: 'Spelling', rrule: 'FREQ=DAILY', memberId: maya.id, pluginId: 'spelling', pluginMinutes: 5 }) })).json() as any;
  await rest('/api/plugins/spelling/playtime', { method: 'POST', body: JSON.stringify({ member: maya.id, seconds: 60 }) });
  assert.equal((await call('reset_activity_time', { activity: 'spelling', member: 'Maya' }, display.key)).isError, true);
  const reset = await call('reset_activity_time', { activity: 'Spelling practice', member: 'maya' });
  assert.notEqual(reset.isError, true, JSON.stringify(reset));
  assert.match(reset.content[0].text, /Reset maya's Spelling practice time for \d{4}-\d{2}-\d{2}/);
  assert.deepEqual(reset.structuredContent.chores.map((c: any) => [c.choreId, c.doneSeconds]), [[chore.id, 0]]);
  assert.equal((await call('reset_activity_time', { activity: 'spelling', member: 'Maya', date: 'soon' })).isError, true);
});

test('mcp: reward milestones round-trip with schemas, parent access and feature switches', async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const member = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Maya', color: '#123456' }) })).json() as any;
  const invoke = async (name: string, args: unknown) => (await (await mcp('tools/call', { name, arguments: args })).json() as any).result;
  const created = await invoke('create_reward_milestone', { title: 'Movie night', reward: 'Pick the family movie', metric: 'points', target: 5, memberIds: [member.id] });
  assert.equal(created.isError, undefined, JSON.stringify(created));
  const id = created.structuredContent.milestone.id;
  assert.equal((await invoke('list_reward_milestones', { member: 'missing' })).isError, true);
  const listed = await invoke('list_reward_milestones', { member: 'Maya' });
  assert.equal(listed.structuredContent.milestones[0].members[0].progress, 0);
  await rest('/api/points/awards', { method: 'POST', body: JSON.stringify({ memberId: member.id, points: 5 }) });
  assert.equal((await invoke('mark_milestone_given', { milestoneId: id, member: 'Maya' })).structuredContent.ok, true);
  assert.equal((await invoke('update_reward_milestone', { milestoneId: id, active: false })).structuredContent.ok, true);
  await rest('/api/settings', { method: 'PATCH', body: JSON.stringify({ rewardsEnabled: false }) });
  assert.equal((await invoke('list_reward_milestones', {})).isError, true);
});

test('mcp: ongoing categories, order, repeat-safe ticks and history undo', async () => {
  const { mcp } = makeApp(makeEnv());
  const call = async (name: string, args: unknown) => {
    const body = await (await mcp('tools/call', { name, arguments: args })).json() as any;
    assert.equal(body.result.isError, undefined, JSON.stringify(body.result));
    return body.result.structuredContent;
  };
  const date = new Date().toISOString().slice(0, 10);
  const { chore } = await call('create_chore', { title: 'Wash clothes', dueDate: date, ongoing: true, category: 'Household', sort: 2 });
  assert.deepEqual([chore.ongoing, chore.category, chore.sort], [true, 'Household', 2]);
  assert.equal((await call('update_chore', { choreId: chore.id, category: 'Kitchen' })).chore.category, 'Kitchen');
  const first = await call('complete_chore', { choreId: chore.id, date, operationId: 'one' });
  assert.ok(first.completionId);
  assert.equal((await call('complete_chore', { choreId: chore.id, date, operationId: 'one' })).completionId, first.completionId);
  await call('uncomplete_chore', { choreId: first.completionId, date });
});

test('mcp: add_to_inbox jots a thought down as said and list_inbox reads it back; display keys may not (as REST)', async () => {
  const { call, ok, displayKey } = await deleteSetup();
  const added = await ok('add_to_inbox', { text: 'Permission slip for Friday' });
  assert.equal(added.item.text, 'Permission slip for Friday');
  assert.equal(added.item.status, 'open');
  assert.deepEqual((await ok('list_inbox', {})).items.map((i: any) => i.text), ['Permission slip for Friday']);
  assert.equal((await call('add_to_inbox', { text: 'x' }, displayKey)).isError, true);
  assert.equal((await call('list_inbox', {}, displayKey)).isError, true);
});

test('mcp: get_school_day tells how each kid gets to school and home, on half days and days off, and only their own kid on a kid\'s device', async () => {
  const { rest, mcp } = makeApp(makeEnv());
  const json = async (path: string, method = 'GET', body?: unknown) => (await rest(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json() as any;
  const raw = async (args: Record<string, unknown>, key = ADMIN_KEY) => (await (await mcp('tools/call', { name: 'get_school_day', arguments: args }, key)).json() as any).result;
  const call = async (args: Record<string, unknown>, key = ADMIN_KEY) => {
    const r = await raw(args, key);
    assert.notEqual(r.isError, true, JSON.stringify(r.content));
    return { ...r.structuredContent, text: r.content[0].text as string };
  };
  await json('/api/settings', 'PATCH', { timezone: 'UTC' });
  const alex = await json('/api/members', 'POST', { name: 'Alex', color: '#336699', grownUp: true });
  const maya = await json('/api/members', 'POST', { name: 'Maya', color: '#339966' });
  const leo = await json('/api/members', 'POST', { name: 'Leo', color: '#996633' });
  // School is off by default: the tool refuses, like the other school tools.
  assert.equal((await raw({ date: '2030-01-07' })).isError, true);
  const features = (await json('/api/settings')).features;
  await json('/api/settings', 'PATCH', { features: { ...features, school: true } });
  await json(`/api/school/kids/${maya.id}`, 'PUT', { mode: 'enrolled', dayStart: '08:00', dayEnd: '15:00', halfDayEnd: '12:00', toSchoolBy: 'bus', toSchoolTime: '07:35', fromSchoolBy: alex.id, fromSchoolTime: '15:05', halfFromSchoolTime: '12:10', lunch: 'ask' });
  await json(`/api/school/kids/${leo.id}`, 'PUT', { mode: 'enrolled', toSchoolBy: alex.id, toSchoolTime: '07:50', fromSchoolBy: 'bus', fromSchoolTime: '15:20' });

  // Monday 2030-01-07, a school day: the bus there and Alex home for Maya; Alex there and the bus home for Leo.
  const mon = await call({ date: '2030-01-07' });
  const m = mon.kids.find((k: any) => k.memberId === maya.id), l = mon.kids.find((k: any) => k.memberId === leo.id);
  assert.deepEqual([m.day, m.start, m.end, m.toSchool, m.home, m.lunch, m.away], ['school', '08:00', '15:00', { by: 'bus', name: null, time: '07:35' }, { by: alex.id, name: 'Alex', time: '15:05' }, { setting: 'ask', choice: 'school' }, false]);
  assert.deepEqual([l.toSchool, l.home], [{ by: alex.id, name: 'Alex', time: '07:50' }, { by: 'bus', name: null, time: '15:20' }]);
  assert.match(mon.text, /Maya: school day, 08:00 to 15:00\. To school: the bus at 07:35\. Home: Alex picks up at 15:05\./);

  // A half day a grown-up marked: out at the half-day end, home at the half-day pickup.
  await json(`/api/school/days/${maya.id}/2030-01-08`, 'PUT', { kind: 'half' });
  const half = (await call({ kid: 'maya', date: '2030-01-08' })).kids;
  assert.equal(half.length, 1);
  assert.deepEqual([half[0].day, half[0].marked, half[0].end, half[0].home], ['half', true, '12:00', { by: alex.id, name: 'Alex', time: '12:10' }]);

  // No school: no hours, no rides.
  await json(`/api/school/days/${maya.id}/2030-01-09`, 'PUT', { kind: 'off' });
  const off = await call({ kid: 'Maya', date: '2030-01-09' });
  assert.deepEqual([off.kids[0].day, off.kids[0].start, off.kids[0].toSchool, off.kids[0].home], ['off', null, null, null]);
  assert.match(off.text, /Maya: no school \(a grown-up marked it\)\./);

  // Away: Leo is away that day.
  const draft = { label: 'Grandma visit', tripId: null, people: [{ memberId: leo.id, startDate: '2030-01-07', endDate: '2030-01-07', leaveDayAway: true, returnDayAway: true }], handoffs: [], keepDue: [] };
  const preview = await json('/api/away/preview', 'POST', draft);
  assert.equal((await rest('/api/away', { method: 'POST', body: JSON.stringify({ ...draft, token: preview.token }) })).status, 201);
  assert.equal((await call({ kid: 'leo', date: '2030-01-07' })).kids[0].away, true);

  // Leo's own device sees only Leo, and can't ask about Maya.
  const k = await json('/api/keys', 'POST', { name: "Leo's tablet", scope: 'display' });
  await json(`/api/keys/${k.id}`, 'PATCH', { kind: 'kid', owner: leo.id });
  assert.deepEqual((await call({ date: '2030-01-07' }, k.key)).kids.map((x: any) => x.memberId), [leo.id]);
  assert.equal((await raw({ kid: 'maya', date: '2030-01-07' }, k.key)).isError, true);
});

test("mcp: a pet's points and profile say pets don't earn points, not \"0 points\"", async () => {
  const env = makeEnv();
  const { rest, mcp } = makeApp(env);
  const alex = await (await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Alex', color: '#111111', grownUp: true }) })).json() as any;
  await rest('/api/members', { method: 'POST', body: JSON.stringify({ name: 'Mochi', color: '#d79954', kind: 'pet', petType: 'cat', caregiverIds: [alex.id] }) });
  for (const name of ['get_points', 'get_member_profile']) {
    const body = await (await mcp('tools/call', { name, arguments: { member: 'Mochi' } })).json() as any;
    assert.equal(body.result.isError, true, name);
    assert.match(body.result.content[0].text, /Mochi is a pet\. Pets don't earn points/, name);
  }
  const person = await (await mcp('tools/call', { name: 'get_points', arguments: { member: 'Alex' } })).json() as any;
  assert.equal(person.result.isError, undefined);
});

test('mcp: list_notifications reads every kind in the feed, an Upkeep note too', async () => {
  const env = makeEnv();
  const { mcp } = makeApp(env);
  const { recordNotification } = await import('../src/notify.ts');
  await recordNotification(env.DB as never, { kind: 'upkeep', title: 'Change the furnace filter', source: 'system' });
  const body = await (await mcp('tools/call', { name: 'list_notifications', arguments: {} })).json() as any;
  assert.equal(body.result?.isError, undefined, JSON.stringify(body).slice(0, 300));
  assert.equal(body.result.structuredContent.notifications[0].kind, 'upkeep');
});
