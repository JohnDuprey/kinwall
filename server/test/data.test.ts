import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { recordHostEvent } from '../src/entry.ts';
import { checkRate } from '../src/ratelimit.ts';
import { RECONNECT_MESSAGE, syncCalendar, syncDue } from '../src/sync.ts';
import { parseIcsEvents } from '../src/providers/ics.ts';
import type { Env } from '../src/env.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';

function makeApp(extra: Partial<Env> = {}) {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', ...extra };
  const app = createApp();
  const request = (p: string, init: RequestInit & { key?: string } = {}) =>
    app.request(p, { ...init, headers: { Authorization: `Bearer ${init.key ?? ADMIN_KEY}`, 'Content-Type': 'application/json' } }, env);
  const post = async (p: string, body: unknown) => (await request(p, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>;
  return Object.assign(request, { env, post });
}

test('export: seeded household has every section and no credentials', async () => {
  const request = makeApp();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')) as typeof fetch;
  try {
    const member = await request.post('/api/members', { name: 'Ada', color: '#ff0000' });
    await request.post('/api/categories', { name: 'School', color: '#00ff00' });
    const local = await request.post('/api/calendars', { kind: 'local', name: 'Family' });
    const ics = await request.post('/api/calendars', { kind: 'ics', name: 'Feed', url: 'https://calendar.example.com/private-token.ics' });
    await request.post('/api/events', { calendarId: local.id, title: 'Dentist', start: '2026-10-01T15:00:00.000Z', end: '2026-10-01T16:00:00.000Z', allDay: false, memberIds: [member.id], reminders: [15] });
    await request.env.DB.prepare("INSERT INTO events (id, calendar_id, title, start, end, member_ids, updated_at) VALUES ('synced', ?, 'From feed', '2026-10-02', '2026-10-03', '[]', '2026-01-01')").bind(ics.id).run();
    const chore = await request.post('/api/chores', { title: 'Dishes', memberId: member.id, points: 2 });
    await request.post(`/api/chores/${chore.id}/complete`, { date: '2026-09-25', memberId: member.id });
    const list = await request.post('/api/lists', { name: 'Groceries', kind: 'shopping' });
    await request.post(`/api/lists/${list.id}/items`, { title: 'Milk' });
    await request.post('/api/webhooks', { url: 'https://hooks.example.com/k', events: ['events.changed'], secret: 'whsec_do_not_leak' });
    await request.env.DB.prepare("INSERT INTO passkeys (id, credential_id, public_key, name, created_at) VALUES ('p1', 'cred', 'pubkey-bytes', 'Phone', '2026-01-01')").run();

    const res = await request('/api/export');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition')!, /^attachment; filename="kinwall-export-\d{4}-\d{2}-\d{2}\.json"$/);
    const text = await res.text();
    const body = JSON.parse(text);
    assert.deepEqual(Object.keys(body), [
      'version', 'exportedAt', 'settings', 'members', 'categories', 'contactCategories', 'contacts', 'calendars', 'events', 'eventMemberOverrides', 'eventCategoryOverrides',
      'eventTravelOverrides', 'eventSeriesMemberOverrides', 'eventSeriesCategoryOverrides', 'hiddenEvents', 'chores', 'choreLibrary', 'choreDismissals', 'choreCompletions', 'lists', 'notes', 'pointEntries', 'stickerPacks', 'checkIns', 'tempChecks', 'journalEntries', 'medications', 'medicationLog', 'scrapbook', 'rewards', 'rewardRedemptions', 'rewardMilestones', 'trackers', 'mealKits', 'recipes', 'recipeTags', 'recipeTypes', 'meals', 'restaurants', 'weeklyPlans', 'announcements', 'inboxItems', 'polls', 'outings', 'outingCategories', 'trips', 'awayPeriods', 'upkeepAreas', 'upkeepThings', 'upkeepJobs', 'upkeepLog', 'schoolSubjects', 'schoolKids', 'schoolLogs', 'schoolGrades', 'schoolReportCards', 'schoolDayMarks', 'mealShoppingSources', 'itemMemory', 'itemNames', 'libraryBooks', 'itemBarcodes', 'itemTags', 'storeAisles', 'passkeys', 'webhooks', 'taskLinks', 'petStarters', 'familyQuestions', 'countdownDays', 'countdownSettings',
    ]);
    assert.equal(body.members[0].name, 'Ada');
    assert.equal(body.calendars.length, 2);
    assert.deepEqual(body.events.map((e: any) => e.title), ['Dentist']); // synced events are re-fetched, not exported
    assert.deepEqual(body.events[0].reminders, [15]);
    assert.equal(body.choreCompletions[0].choreId, chore.id);
    assert.equal(body.lists[0].items[0].title, 'Milk');
    assert.deepEqual(body.passkeys, [{ name: 'Phone', createdAt: '2026-01-01' }]);
    assert.deepEqual(body.webhooks[0].events, ['events.changed']);
    for (const banned of ['config', 'secret', 'key_hash', 'v1:', 'pubkey-bytes', ADMIN_KEY]) assert.equal(text.includes(banned), false, banned);
    // ICS feed urls are the family's own and come along so feeds reconnect on import.
    assert.equal(body.calendars.find((c: any) => c.kind === 'ics').url, 'https://calendar.example.com/private-token.ics');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('export + host events are admin-only', async () => {
  const request = makeApp();
  const { key } = await request.post('/api/keys', { name: 'Wall', scope: 'display' });
  assert.equal((await request('/api/export', { key })).status, 403);
  assert.equal((await request('/api/host-events', { key })).status, 403);
});

test('host events: empty by default; recordHostEvent rows come back newest first, capped at 100', async () => {
  const request = makeApp();
  assert.deepEqual(await (await request('/api/host-events')).json(), []);
  await recordHostEvent(request.env.DB, 'Restored from backup', 'backup of 2026-09-24');
  await new Promise((r) => setTimeout(r, 2));
  await recordHostEvent(request.env.DB, 'Moved to a new server');
  const events = (await (await request('/api/host-events')).json()) as any[];
  assert.deepEqual(events.map((e) => [e.action, e.detail]), [['Moved to a new server', null], ['Restored from backup', 'backup of 2026-09-24']]);
  for (let i = 0; i < 120; i++) await recordHostEvent(request.env.DB, `a${i}`);
  assert.equal(((await (await request('/api/host-events')).json()) as any[]).length, 100);
});

test('/api/me: hostPortalUrl only when HOST_PORTAL_URL is set', async () => {
  const bare = await (await makeApp()('/api/me')).json() as any;
  assert.equal('hostPortalUrl' in bare, false);
  const hosted = await (await makeApp({ HOST_PORTAL_URL: 'https://host.example.com/family' })('/api/me')).json() as any;
  assert.equal(hosted.hostPortalUrl, 'https://host.example.com/family');
});

test('checkRate: allows max per window, then refuses; a new window starts over', async () => {
  const { env } = makeApp();
  for (let i = 0; i < 3; i++) assert.equal(await checkRate(env.DB, 'k', 3, 60_000), true);
  assert.equal(await checkRate(env.DB, 'k', 3, 60_000), false);
  assert.equal(await checkRate(env.DB, 'other', 3, 60_000), true);
  await env.DB.prepare("UPDATE rate_limits SET window_start = ? WHERE key = 'k'").bind(new Date(Date.now() - 61_000).toISOString()).run();
  assert.equal(await checkRate(env.DB, 'k', 3, 60_000), true);
});

test('checkRate: a week-long limit holds past a day and ends after the week; old windows are cleared', async (t) => {
  const { env } = makeApp();
  const HOUR = 3600_000, DAY = 24 * HOUR;
  const start = Date.parse('2026-12-01T00:00:00Z');
  mock.timers.enable({ apis: ['Date'], now: start });
  t.after(() => mock.timers.reset());
  assert.equal(await checkRate(env.DB, 'week', 2, 7 * DAY), true);
  assert.equal(await checkRate(env.DB, 'hour', 5, HOUR), true);
  assert.equal(await checkRate(env.DB, 'week', 2, 7 * DAY), true);
  mock.timers.setTime(start + 25 * HOUR);
  assert.equal(await checkRate(env.DB, 'other', 5, HOUR), true); // prunes on the way
  assert.equal(await checkRate(env.DB, 'week', 2, 7 * DAY), false, 'still the same week at hour 25');
  const keys = async () => (await env.DB.prepare('SELECT key FROM rate_limits ORDER BY key').all<{ key: string }>()).results.map(r => r.key);
  assert.deepEqual(await keys(), ['other', 'week'], 'the hour-long window is gone, the week-long one stays');
  mock.timers.setTime(start + 7 * DAY + HOUR);
  assert.equal(await checkRate(env.DB, 'week', 2, 7 * DAY), true, 'a new week starts over');
  mock.timers.setTime(start + 15 * DAY);
  await checkRate(env.DB, 'later', 5, HOUR);
  assert.deepEqual(await keys(), ['later'], 'every expired window is cleared');
});

async function seed(request: ReturnType<typeof makeApp>) {
  await request('/api/settings', { method: 'PATCH', body: JSON.stringify({ familyName: 'Lovelace', quietFrom: '22:00', quietTo: '06:30', weekStart: 1, defaultReminderMinutes: [10, 60] }) });
  const ada = await request.post('/api/members', { name: 'Ada', color: '#ff0000', avatar: 'A' });
  const bob = await request.post('/api/members', { name: 'Bob', color: '#0000ff' });
  const school = await request.post('/api/categories', { name: 'School', color: '#00ff00', emoji: '🏫', keywords: ['math'] });
  const cal = await request.post('/api/calendars', { kind: 'local', name: 'Family', color: '#123456', memberIds: [ada.id], categoryId: school.id });
  // Synced calendars: settings and per-event overrides travel in the export, credentials don't.
  const feed = await request.post('/api/calendars', { kind: 'ics', name: 'School feed', url: 'https://calendar.example.com/school.ics', color: '#654321', memberIds: [bob.id], categoryId: school.id });
  await request.env.DB.prepare("INSERT INTO accounts (id, kind, name, config, created_at) VALUES ('acc', 'google', 'Gmail', '', '2026-01-01')").run();
  const work = await request.post('/api/calendars', { kind: 'google', accountId: 'acc', remoteId: 'primary', name: 'Work', color: '#abcdef', memberIds: [ada.id] });
  await request.env.DB.batch([
    request.env.DB.prepare("INSERT INTO event_member_overrides (calendar_id, external_id, member_ids, updated_at) VALUES (?, 'x1', ?, '2026-01-01')").bind(feed.id, JSON.stringify([ada.id])),
    request.env.DB.prepare("INSERT INTO event_category_overrides (calendar_id, external_id, category_id, updated_at) VALUES (?, 'x2', ?, '2026-01-01')").bind(work.id, school.id),
    request.env.DB.prepare("INSERT INTO event_travel_overrides (calendar_id, external_id, travel_minutes, remind_before_leave, updated_at) VALUES (?, 'x3', 25, 1, '2026-01-01')").bind(work.id),
    request.env.DB.prepare("INSERT INTO event_series_member_overrides (calendar_id, series_id, member_ids, updated_at) VALUES (?, 's1', ?, '2026-01-01')").bind(work.id, JSON.stringify([bob.id])),
    request.env.DB.prepare("INSERT INTO event_series_category_overrides (calendar_id, series_id, category_id, updated_at) VALUES (?, 's2', ?, '2026-01-01')").bind(feed.id, school.id),
  ]);
  const dentist = await request.post('/api/events', { calendarId: cal.id, title: 'Dentist', start: '2026-10-01T15:00:00.000Z', end: '2026-10-01T16:00:00.000Z', allDay: false, memberIds: [ada.id, bob.id], reminders: [15], categoryId: school.id, travelMinutes: 20, remindBeforeLeave: true });
  await request.post('/api/events', { calendarId: cal.id, title: 'Swim', start: '2026-10-02', end: '2026-10-03', allDay: true, rrule: 'FREQ=WEEKLY', memberIds: [] });
  const dishes = await request.post('/api/chores', { title: 'Dishes', memberId: ada.id, points: 2, rrule: 'FREQ=DAILY', dueDate: '2026-09-25' });
  await request.post('/api/chores', { title: 'Bins', points: 1 });
  await request.post(`/api/chores/${dishes.id}/complete`, { date: '2026-09-25', memberId: ada.id });
  const list = await request.post('/api/lists', { name: 'Groceries', kind: 'shopping', memberIds: [bob.id], sortBy: 'alpha' });
  const [milk, bread] = await request.post(`/api/lists/${list.id}/items`, [{ title: 'Milk', store: 'Aldi', category: 'Dairy', aisle: 'Aisle 9', memberId: bob.id, priority: 'low', onSale: true }, { title: 'Bread', priority: 'urgent', steps: ['Slice', 'Wrap'] }]);
  await request(`/api/lists/${list.id}/items/${bread.id}/steps/${bread.steps[0].id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  await request(`/api/lists/${list.id}/groups`, { method: 'PUT', body: JSON.stringify({ groups: [{ kind: 'category', name: 'Dairy' }, { kind: 'store', name: 'Aldi' }] }) });
  await request('/api/lists/aisles', { method: 'PUT', body: JSON.stringify({ store: 'Aldi', aisles: ['Produce', 'Aisle 9', 'Frozen'] }) });
  await request('/api/lists/remembered/milk', { method: 'PUT', body: JSON.stringify({ tags: ['Breakfast', 'Staples'] }) });
  await request.post('/api/notes', { target: `event:${dentist.id}`, body: 'Bring the forms', memberId: ada.id });
  await request.post('/api/notes', { target: `list_item:${milk.id}`, body: 'Oat milk this time' });
  // A note on a synced event isn't exported (its target isn't in the file).
  await request.env.DB.prepare("INSERT INTO notes (id, target_type, target_id, member_id, body, created_at, updated_at) VALUES ('n-synced', 'event', 'e_remote', NULL, 'x', '2026-01-01', '2026-01-01')").run();
  // Points ledger + sticker book: a bonus, a purchase, and two stickers on Ada's page.
  await request.env.DB.prepare("INSERT INTO point_entries (id, member_id, amount, reason, ref, at) VALUES ('bonus', ?, 20, 'adjustment', NULL, '2026-09-01T00:00:00.000Z')").bind(ada.id).run();
  await request.post('/api/stickers/packs/sweets/buy', { memberId: ada.id });
  const cat = await request.post(`/api/stickers/scrapbook/${ada.id}`, { sticker: '🐱', x: 0.25, y: 0.75 });
  await request(`/api/stickers/scrapbook/${ada.id}/${cat.id}`, { method: 'PATCH', body: JSON.stringify({ scale: 1.5, rotation: 30 }) });
  await request.post(`/api/stickers/scrapbook/${ada.id}`, { sticker: '🍩' });
  // A to-do list synced with Todoist: the link and its item and step pairings travel; the account and its token never do.
  const weekend = await request.post('/api/lists', { name: 'Weekend', kind: 'todo' });
  const [rake] = await request.post(`/api/lists/${weekend.id}/items`, [{ title: 'Rake leaves', steps: ['Find the rake'] }]);
  await request.env.DB.batch([
    request.env.DB.prepare("INSERT INTO task_accounts (id, kind, name, config, created_at) VALUES ('ta', 'todoist', 'ada@example.com', 'sealed-todoist-token', '2026-01-01')"),
    request.env.DB.prepare("INSERT INTO task_links (list_id, account_id, app, remote_id, remote_name, created_at) VALUES (?, 'ta', 'todoist', 'p1', 'Weekend', '2026-01-01')").bind(weekend.id),
    request.env.DB.prepare("INSERT INTO task_link_items (list_id, item_id, remote_id, base) VALUES (?, ?, 't1', ?)").bind(weekend.id, rake.id, JSON.stringify({ title: 'Rake leaves', notes: null, due: null, done: false, priority: 'normal' })),
    request.env.DB.prepare("INSERT INTO task_link_items (list_id, item_id, remote_id, base, parent_id) VALUES (?, ?, 't2', ?, ?)").bind(weekend.id, rake.steps[0].id, JSON.stringify({ title: 'Find the rake', done: false, rank: 0 }), rake.id),
  ]);
  return { ada, cal, dishes, list };
}

const exported = async (request: ReturnType<typeof makeApp>) => {
  const { exportedAt, ...rest } = (await (await request('/api/export')).json()) as any;
  return rest;
};
const importFile = (request: ReturnType<typeof makeApp>, body: unknown, key?: string) => request('/api/import', { method: 'POST', body: JSON.stringify(body), key });

test('import: export -> fresh instance -> import -> export round-trips; a second import changes nothing', async () => {
  const source = makeApp();
  await seed(source);
  await source.post('/api/webhooks', { url: 'https://hooks.example.com/k', events: [], secret: 's' });
  await source.env.DB.prepare("INSERT INTO passkeys (id, credential_id, public_key, name, created_at) VALUES ('p1', 'cred', 'pk', 'Phone', '2026-01-01')").run();
  const file = (await (await source('/api/export')).json()) as any;
  assert.deepEqual([file.settings.familyName, file.settings.quietFrom, file.events[0].reminders, file.lists[0].groups.length], ['Lovelace', '22:00', [15], 2]);
  assert.deepEqual([file.calendars.length, file.eventMemberOverrides.length, file.eventCategoryOverrides.length], [3, 1, 1]);
  assert.deepEqual([file.events[0].travelMinutes, file.events[0].remindBeforeLeave], [20, true]);
  assert.deepEqual(file.eventTravelOverrides, [{ calendarId: file.calendars.find((c: any) => c.name === 'Work').id, externalId: 'x3', travelMinutes: 25, remindBeforeLeave: true }]);
  assert.deepEqual(file.eventSeriesMemberOverrides, [{ calendarId: file.calendars.find((c: any) => c.name === 'Work').id, seriesId: 's1', memberIds: [file.members.find((m: any) => m.name === 'Bob').id] }]);
  assert.deepEqual(file.eventSeriesCategoryOverrides.map((o: any) => o.seriesId), ['s2']);
  assert.equal(typeof file.choreCompletions[0].pointsAwarded, 'number');
  assert.deepEqual(file.notes.map((n: any) => [n.targetType, n.body, !!n.memberId]), [['event', 'Bring the forms', true], ['list_item', 'Oat milk this time', false]]);
  assert.deepEqual(file.pointEntries.map((e: any) => [e.amount, e.reason, e.ref]), [[20, 'adjustment', null], [-15, 'sticker_pack', 'sweets']]);
  assert.deepEqual(file.stickerPacks.map((p: any) => p.packId), ['sweets']);
  assert.deepEqual(file.scrapbook.map((st: any) => [st.sticker, st.x, st.y, st.scale, st.rotation, st.z]), [['🐱', 0.25, 0.75, 1.5, 30, 1], ['🍩', 0.5, 0.5, 1, 0, 2]]);
  const bread = file.lists[0].items.find((i: any) => i.title === 'Bread');
  assert.deepEqual([bread.priority, bread.steps.map((st: any) => [st.title, st.done]), bread.stepsDone], ['urgent', [['Slice', true], ['Wrap', false]], 1]);
  assert.deepEqual([file.lists[0].sortBy, file.lists[0].items.find((i: any) => i.title === 'Milk').priority], ['alpha', 'low']);
  // Aisles, the remembered place and the store's aisle order travel too.
  assert.deepEqual([file.lists[0].keepChecked, file.lists[0].items.find((i: any) => i.title === 'Milk').aisle, file.lists[0].items.find((i: any) => i.title === 'Milk').onSale], [true, 'Aisle 9', true]);
  assert.deepEqual(file.itemMemory.map((m: any) => [m.nameKey, m.store, m.category, m.aisle]), [['milk', 'Aldi', 'Dairy', 'Aisle 9']]);
  assert.deepEqual(file.storeAisles, [{ catalog: 'groceries', store: 'Aldi', aisles: ['Produce', 'Aisle 9', 'Frozen'] }]);
  assert.deepEqual(file.itemTags, [{ catalog: 'groceries', nameKey: 'milk', tag: 'Breakfast' }, { catalog: 'groceries', nameKey: 'milk', tag: 'Staples' }]);
  assert.deepEqual(file.taskLinks.map((l: any) => [l.app, l.remoteId, l.remoteName, l.items.length, 'accountId' in l]), [['todoist', 'p1', 'Weekend', 2, false]]);
  assert.equal(JSON.stringify(file).includes('sealed-todoist-token'), false);
  file.settings = { ...file.settings, lateCompletionCredit: 25, streakGraceDays: 3, leaderboardEnabled: true, personalBest: false, togetherGoal: { on: false, chores: 12, reward: 'Park day' } }; // non-defaults must survive too

  const target = makeApp();
  const res = await importFile(target, file);
  assert.equal(res.status, 200);
  const byName = (n: string) => file.calendars.find((c: any) => c.name === n);
  assert.deepEqual(await res.json(), {
    imported: { members: 2, categories: 1, contactCategories: 13, contacts: 0, calendars: 3, events: 2, eventMemberOverrides: 1, eventCategoryOverrides: 1, eventTravelOverrides: 1, eventSeriesMemberOverrides: 1, eventSeriesCategoryOverrides: 1, hiddenEvents: 0, chores: 2, choreCompletions: 1, choreLibrary: 0, lists: 2, listItems: 3, listItemSteps: 3, taskLinks: 1, notes: 2, pointEntries: 2, stickerPacks: 1, checkIns: 0, tempChecks: 0, journalEntries: 0, medications: 0, medicationLog: 0, scrapbook: 2, rewards: 0, rewardRedemptions: 0, trackers: 0, recipes: 0, meals: 0, restaurants: 0, weeklyPlans: 0, announcements: 0, inboxItems: 0, polls: 0, outings: 0, trips: 0, awayPeriods: 0, upkeep: 0, school: 8, mealShoppingSources: 0, itemMemory: 1, storeAisles: 1, itemNames: 2, itemBarcodes: 0, libraryBooks: 0, itemTags: 2 },
    needsReconnect: [{ id: byName('Work').id, kind: 'google', name: 'Work' }], // the ICS feed came back with its url
    skipped: { passkeys: 1, webhooks: 1, grownUp: [], familyQuestions: 0, countdownDays: 0, countdownSettings: 0, countdownKept: false, countdownNeedsStart: false },
  });
  const after = await exported(target);
  const { exportedAt, ...expected } = file;
  assert.deepEqual(after, { ...expected, passkeys: [], webhooks: [] });
  const ada = file.members.find((m: any) => m.name === 'Ada');
  assert.equal((await (await target('/api/members')).json() as any[]).find((m) => m.id === ada.id).balance, file.choreCompletions[0].pointsAwarded + 20 - 15); // balance is derived, so it round-trips too

  assert.equal((await importFile(target, file)).status, 200);
  assert.deepEqual(await exported(target), after);
});

test('import merges by id into a family that already has data', async () => {
  const source = makeApp();
  const { ada } = await seed(source);
  const file = (await (await source('/api/export')).json()) as any;
  const target = makeApp();
  const mine = await target.post('/api/members', { name: 'Zed', color: '#000000' });
  file.members[0].name = 'Ada L.';
  assert.equal((await importFile(target, file)).status, 200);
  const members = (await (await target('/api/members')).json()) as any[];
  assert.deepEqual(members.map((m) => m.id).sort(), [mine.id, ...file.members.map((m: any) => m.id)].sort());
  assert.equal(members.find((m) => m.id === ada.id).name, 'Ada L.');
});

test('import: a list from before sortBy imports as manual; a legacy "high" priority is kept', async () => {
  const source = makeApp();
  await seed(source);
  const file = (await (await source('/api/export')).json()) as any;
  delete file.lists[0].sortBy;
  file.lists[0].items.find((i: any) => i.title === 'Bread').priority = 'high';
  const target = makeApp();
  assert.equal((await importFile(target, file)).status, 200);
  const [l] = (await exported(target)).lists;
  assert.deepEqual([l.sortBy, l.items.find((i: any) => i.title === 'Bread').priority], ['manual', 'high']);
});

// A version-1 file from before the override sections existed.
const legacyFile = () => ({
  version: 1,
  exportedAt: '2026-09-25T00:00:00.000Z',
  settings: { familyName: 'X', timezone: null, someRemovedKey: 'ignored' },
  members: [{ id: 'm', name: 'Ada', color: '#ff0000', avatar: null, sort: 0 }],
  categories: [{ id: 'cat', name: 'School', emoji: null, color: '#00ff00', keywords: [], sort: 0, createdAt: '2026-01-01' }],
  calendars: [
    { id: 'loc', kind: 'local', name: 'Home', color: null, remoteId: null, memberIds: [], categoryId: null, enabled: true },
    { id: 'g', kind: 'google', name: 'Work', color: '#abcdef', remoteId: 'primary', memberIds: ['m'], categoryId: 'cat', enabled: true },
    { id: 'f', kind: 'ics', name: 'Feed', color: '#123123', remoteId: null, memberIds: [], categoryId: null, enabled: true },
  ],
  events: [
    { id: 'e1', calendarId: 'loc', title: 'Kept', start: '2026-10-01', end: '2026-10-02', allDay: true, location: null, description: null, rrule: null, memberIds: ['nobody'], categoryId: null, reminders: null },
    { id: 'e2', calendarId: 'g', title: 'Dropped', start: '2026-10-01', end: '2026-10-02', allDay: true, location: null, description: null, rrule: null, memberIds: [], categoryId: null, reminders: null },
  ],
  chores: [{ id: 'c1', title: 'Orphan', emoji: null, memberId: 'gone', points: 1, rrule: null, dueDate: null, dueTime: null, active: true, sort: 0 }],
  choreCompletions: [{ id: 'cc', choreId: 'missing-chore', date: '2026-09-25', memberId: null, completedAt: '2026-09-25T10:00:00.000Z' }],
  lists: [],
  passkeys: [],
  webhooks: [],
});

type CalRow = { account_id: string | null; config: string; last_error: string | null; last_synced_at: string | null; color: string; member_ids: string; category_id: string | null };
const calRow = (request: ReturnType<typeof makeApp>, id: string) => request.env.DB.prepare('SELECT * FROM calendars WHERE id = ?').bind(id).first<CalRow>();
const count = async (request: ReturnType<typeof makeApp>, sql: string) => (await request.env.DB.prepare(sql).first<{ n: number }>())!.n;
// Reconnecting kicks off a sync in the background; it stamps last_synced_at when done (ok or not).
async function synced(request: ReturnType<typeof makeApp>, id: string) {
  for (let i = 0; i < 200 && !(await calRow(request, id))!.last_synced_at; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok((await calRow(request, id))!.last_synced_at, 'sync ran after reconnect');
}

test('import: synced calendars come in as disconnected placeholders (file without override sections)', async () => {
  const request = makeApp();
  const res = await importFile(request, legacyFile());
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.deepEqual(body.needsReconnect, [{ id: 'f', kind: 'ics', name: 'Feed' }, { id: 'g', kind: 'google', name: 'Work' }]);
  assert.deepEqual([body.imported.calendars, body.imported.events, body.imported.eventMemberOverrides, body.imported.choreCompletions], [3, 1, 0, 0]);
  const ids = (await request.env.DB.prepare('SELECT id FROM events ORDER BY id').all<{ id: string }>()).results.map((r) => r.id);
  assert.deepEqual(ids, ['e1']); // synced events are re-fetched, not imported
  const g = (await calRow(request, 'g'))!;
  assert.deepEqual([g.account_id, g.config, g.last_error, g.color, g.member_ids, g.category_id], [null, '', RECONNECT_MESSAGE, '#abcdef', '["m"]', 'cat']);
  const api = ((await (await request('/api/calendars')).json()) as any[]).find((c) => c.id === 'g');
  assert.deepEqual([api.needsReconnect, api.writable, api.lastError], [true, false, RECONNECT_MESSAGE]);
  assert.equal((await request.env.DB.prepare("SELECT member_id FROM chores WHERE id = 'c1'").first<{ member_id: string | null }>())!.member_id, null); // unknown member -> unassigned
  assert.equal(((await (await request('/api/settings')).json()) as any).familyName, 'X');

  // Sync leaves placeholders alone: no provider call, no error rewrite, no last_synced_at churn.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => assert.fail('placeholder must not be fetched')) as typeof fetch;
  try {
    assert.deepEqual(await syncCalendar(request.env, 'g'), { ok: false, error: RECONNECT_MESSAGE });
    await syncDue(request.env);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual([(await calRow(request, 'g'))!.last_error, (await calRow(request, 'f'))!.last_synced_at], [RECONNECT_MESSAGE, null]);
});

test('reconnect: adding the same provider calendar from an account re-attaches the placeholder with its settings and overrides', async () => {
  const request = makeApp();
  const file = {
    ...legacyFile(),
    eventMemberOverrides: [{ calendarId: 'g', externalId: 'x1', memberIds: ['m'] }, { calendarId: 'not-in-file', externalId: 'x', memberIds: [] }],
    eventCategoryOverrides: [{ calendarId: 'g', externalId: 'x2', categoryId: 'cat' }],
  };
  const imported = (await (await importFile(request, file)).json()) as any;
  assert.deepEqual([imported.imported.eventMemberOverrides, imported.imported.eventCategoryOverrides], [1, 1]);
  await request.env.DB.prepare("INSERT INTO accounts (id, kind, name, config, created_at) VALUES ('acc', 'google', 'Gmail', '', '2026-01-01')").run();

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('nope', { status: 500 })) as typeof fetch;
  try {
    // The picker sends the remote calendar's own name/color; the placeholder's settings win.
    const res = await request('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'google', accountId: 'acc', remoteId: 'primary', name: 'primary@gmail', color: '#000000', memberIds: [] }) });
    assert.equal(res.status, 200);
    const cal = (await res.json()) as any;
    assert.deepEqual(
      [cal.id, cal.accountId, cal.name, cal.color, cal.memberIds, cal.categoryId, cal.lastError, cal.needsReconnect],
      ['g', 'acc', 'Work', '#abcdef', ['m'], 'cat', null, false],
    );
    await synced(request, 'g');
    assert.equal(await count(request, "SELECT COUNT(*) AS n FROM calendars WHERE kind = 'google'"), 1);
    assert.equal(await count(request, "SELECT COUNT(*) AS n FROM event_member_overrides WHERE calendar_id = 'g' AND external_id = 'x1'"), 1);
    assert.equal(await count(request, "SELECT COUNT(*) AS n FROM event_category_overrides WHERE calendar_id = 'g' AND category_id = 'cat'"), 1);
    // Only a disconnected row is re-attached: adding it again (or another remote calendar) creates a new one.
    assert.equal((await request('/api/calendars', { method: 'POST', body: JSON.stringify({ kind: 'google', accountId: 'acc', remoteId: 'primary', name: 'Again' }) })).status, 201);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('reconnect: an imported ICS calendar takes a feed URL by PATCH (checked like create) and its overrides apply', async () => {
  const request = makeApp();
  const start = new Date(Date.now() + 5 * 86400_000);
  start.setUTCHours(10, 0, 0, 0);
  const stamp = start.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); // 20261001T100000Z
  const feed = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:u1', `DTSTART:${stamp}`, `DTEND:${stamp.replace('T10', 'T11')}`, 'SUMMARY:Match', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const [{ externalId }] = await parseIcsEvents(feed, new Date(0), new Date(start.getTime() + 86400_000), 'UTC'); // what the old instance keyed it by
  await importFile(request, { ...legacyFile(), eventMemberOverrides: [{ calendarId: 'f', externalId, memberIds: ['m'] }] });

  const patch = (id: string, body: unknown) => request(`/api/calendars/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  assert.equal((await patch('f', { url: 'http://127.0.0.1/private.ics' })).status, 400);
  assert.equal((await patch('loc', { url: 'https://calendar.example.com/x.ics' })).status, 400);
  assert.equal((await calRow(request, 'f'))!.config, '');

  const realFetch = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (url: string) => {
    fetched.push(String(url));
    return new Response(feed);
  }) as typeof fetch;
  try {
    const res = await patch('f', { url: 'https://calendar.example.com/feed.ics' });
    assert.equal(res.status, 200);
    const cal = (await res.json()) as any;
    assert.deepEqual([cal.lastError, cal.needsReconnect, cal.color], [null, false, '#123123']);
    await synced(request, 'f');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(fetched, ['https://calendar.example.com/feed.ics']);
  assert.equal((await calRow(request, 'f'))!.last_error, null);
  const from = new Date(start.getTime() - 86400_000).toISOString();
  const to = new Date(start.getTime() + 86400_000).toISOString();
  const events = (await (await request(`/api/events?from=${from}&to=${to}&calendarId=f`)).json()) as any[];
  assert.deepEqual(events.map((e) => [e.title, e.memberIds]), [['Match', ['m']]]);
});

test('import rejects other versions, bad settings (before writing anything), oversize bodies and display keys', async () => {
  const request = makeApp();
  const empty = { version: 1, settings: {}, members: [], categories: [], calendars: [], events: [], chores: [], choreCompletions: [], lists: [], passkeys: [], webhooks: [] };
  const v2 = await importFile(request, { ...empty, version: 2 });
  assert.equal(v2.status, 400);
  assert.match(((await v2.json()) as any).error, /^version: unsupported export version/);
  assert.equal((await importFile(request, { nope: true })).status, 400);
  const badSettings = await importFile(request, { ...empty, settings: { accent: 'red' }, members: [{ id: 'm', name: 'M', color: '#fff', avatar: null, sort: 0 }] });
  assert.equal(badSettings.status, 400);
  assert.match(((await badSettings.json()) as any).error, /^settings\.accent/);
  assert.equal((await request.env.DB.prepare('SELECT COUNT(*) AS n FROM members').first<{ n: number }>())!.n, 0);
  assert.equal((await importFile(request, { ...empty, pad: 'x'.repeat(10 * 1024 * 1024) })).status, 413);
  const { key } = await request.post('/api/keys', { name: 'Wall', scope: 'display' });
  assert.equal((await importFile(request, empty, key)).status, 403);
});

test('import: a section bigger than one JSON chunk is split across statements and fully applied', async () => {
  const request = makeApp();
  const item = (i: number) => ({ id: `i${i}`, listId: 'l', title: `Item ${i} ${'x'.repeat(200)}`, notes: null, quantity: null, store: null, category: null, memberId: null, dueDate: null, done: false, doneAt: null, doneBy: null, sort: i, createdAt: '2026-01-01', updatedAt: '2026-01-01' });
  const list = { id: 'l', name: 'Big', emoji: null, color: null, kind: 'todo', memberIds: [], groupBy: 'none', sort: 0, archived: false, createdAt: '2026-01-01', itemCount: 0, openCount: 0, groups: [], items: Array.from({ length: 5000 }, (_, i) => item(i)) };
  const res = await importFile(request, { version: 1, settings: {}, members: [], categories: [], calendars: [], events: [], chores: [], choreCompletions: [], lists: [list], passkeys: [], webhooks: [] });
  assert.equal(res.status, 200);
  assert.equal((await request.env.DB.prepare('SELECT COUNT(*) AS n FROM list_items').first<{ n: number }>())!.n, 5000);
});

test('export + import: the family’s own questions and the holiday countdown’s days come back; an older file without them still imports', async () => {
  const source = makeApp();
  const maya = await source.post('/api/members', { name: 'Maya', color: '#8338ec' });
  const db = source.env.DB;
  await db.prepare("INSERT INTO family_questions (id, text, choices, status, suggested_by, asked_on, created_at) VALUES ('q1', 'What should we name the new fish?', '[]', 'approved', NULL, '2026-12-20', '2026-12-01T10:00:00.000Z'), ('q2', 'Which is the best pizza?', '[\"Cheese\",\"Pepperoni\"]', 'pending', ?, NULL, '2026-12-02T10:00:00.000Z')").bind(maya.id).run();
  await db.prepare("INSERT INTO countdown_days (day, kind, points, title, image_url, message) VALUES (1, 'points', 5, NULL, NULL, 'Happy December!'), (2, 'gift', 0, 'Puzzle', 'https://example.com/puzzle.png', NULL)").run();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('countdownTitle', 'Our countdown'), ('countdownStart', '2026-12-01'), ('countdownNeedsOk', '1'), ('countdownOpensAt', '07:30')").run();
  const file = (await (await source('/api/export')).json()) as any;
  assert.deepEqual(file.familyQuestions, [
    { id: 'q1', text: 'What should we name the new fish?', choices: [], status: 'approved', suggestedBy: null, askedOn: '2026-12-20', createdAt: '2026-12-01T10:00:00.000Z' },
    { id: 'q2', text: 'Which is the best pizza?', choices: ['Cheese', 'Pepperoni'], status: 'pending', suggestedBy: maya.id, askedOn: null, createdAt: '2026-12-02T10:00:00.000Z' },
  ]);
  assert.deepEqual(file.countdownDays, [
    { day: 1, kind: 'points', points: 5, title: null, imageUrl: null, message: 'Happy December!' },
    { day: 2, kind: 'gift', points: 0, title: 'Puzzle', imageUrl: 'https://example.com/puzzle.png', message: null },
  ]);

  assert.deepEqual(file.countdownSettings, { countdownTitle: 'Our countdown', countdownStart: '2026-12-01', countdownNeedsOk: '1', countdownOpensAt: '07:30' });

  const target = makeApp();
  assert.equal((await importFile(target, file)).status, 200);
  const after = await exported(target);
  assert.deepEqual([after.familyQuestions, after.countdownDays, after.countdownSettings], [file.familyQuestions, file.countdownDays, file.countdownSettings]);
  const countdown = (await (await target('/api/countdown')).json()) as any;
  assert.deepEqual([countdown.title, countdown.start, countdown.gate, countdown.days.length], ['Our countdown', '2026-12-01', { needsOk: true, afterChores: false, opensAt: '07:30' }, 2]);
  assert.equal((await importFile(target, file)).status, 200); // a second import changes nothing
  assert.deepEqual(await exported(target), after);

  // A picture address the countdown's setup would refuse comes in without it.
  const sneaky = makeApp();
  assert.equal((await importFile(sneaky, { ...file, countdownDays: [{ ...file.countdownDays[1], imageUrl: 'http://192.168.1.1/admin.png' }] })).status, 200);
  assert.equal((await exported(sneaky)).countdownDays[0].imageUrl, null);

  const older = { ...file };
  delete older.familyQuestions;
  delete older.countdownDays;
  delete older.countdownSettings;
  const fresh = makeApp();
  assert.equal((await importFile(fresh, older)).status, 200);
  assert.deepEqual([(await exported(fresh)).familyQuestions, (await exported(fresh)).countdownDays, (await exported(fresh)).countdownSettings], [[], [], {}]);
});

const countdownOf = async (request: ReturnType<typeof makeApp>) => (await (await request('/api/countdown')).json()) as any;
const putCountdown = (request: ReturnType<typeof makeApp>, days: number, extra: Record<string, unknown> = {}) =>
  request('/api/countdown', { method: 'PUT', body: JSON.stringify({ title: 'Old countdown', start: '2026-12-01', days: Array.from({ length: days }, () => ({ kind: 'points', points: 1 })), gate: { needsOk: false, afterChores: true, opensAt: '18:00' }, ...extra }) });

test('import: a file with a countdown replaces the countdown here as a whole; a file without one leaves it alone', async () => {
  const file = {
    ...(await exported(makeApp())),
    countdownDays: Array.from({ length: 12 }, (_, i) => ({ day: i + 1, kind: 'points', points: 2, title: null, imageUrl: null, message: null })),
    countdownSettings: { countdownTitle: 'Advent', countdownStart: '2026-12-13' },
  };
  const target = makeApp();
  assert.equal((await putCountdown(target, 24)).status, 200);
  assert.equal((await importFile(target, file)).status, 200);
  const now = await countdownOf(target);
  // Days 13 to 24 and the old gate (not in the file) are gone: the file's countdown, nothing else.
  assert.deepEqual([now.title, now.start, now.days.length, now.gate], ['Advent', '2026-12-13', 12, { needsOk: false, afterChores: false, opensAt: null }]);

  const kept = makeApp();
  assert.equal((await putCountdown(kept, 24)).status, 200);
  const before = await countdownOf(kept);
  const older = { ...file };
  delete (older as any).countdownDays;
  delete (older as any).countdownSettings;
  assert.equal((await importFile(kept, older)).status, 200);
  assert.equal((await importFile(kept, { ...file, countdownDays: [], countdownSettings: {} })).status, 200); // a newer file with no countdown
  assert.deepEqual(await countdownOf(kept), before);
});

test('import: questions, countdown days and countdown settings outside the usual limits are skipped, and the rest of the file still comes in', async () => {
  const base = await exported(makeApp());
  const q = (id: string, over: Record<string, unknown> = {}) => ({ id, text: 'What is your favorite dinosaur?', choices: [], status: 'approved', suggestedBy: null, askedOn: null, createdAt: '2026-12-01T10:00:00.000Z', ...over });
  const file = {
    ...base,
    familyQuestions: [
      q('ok', { choices: ['T. rex', 'Triceratops'], askedOn: '2026-12-20' }),
      q('long', { text: 'x'.repeat(121) }), q('short', { text: 'Hi' }), q('one-choice', { choices: ['Only'] }), q('five', { choices: ['a', 'b', 'c', 'd', 'e'] }),
      q('long-choice', { choices: ['y'.repeat(41), 'ok'] }), q('link', { text: 'Take the quiz at Maya.me/quiz' }), q('link-choice', { choices: ['example.com', 'No'] }),
      q('asked', { askedOn: '2026-13-01' }), q('created', { createdAt: 'yesterday' }), q('status', { status: 'maybe' }), { id: 'shape', text: 42 },
    ],
    countdownDays: [
      { day: 1, kind: 'points', points: 5, title: null, imageUrl: null, message: null },
      { day: 2, kind: 'gift', points: 0, title: null, imageUrl: null, message: null }, // a gift needs a name
      { day: 3, kind: 'points', points: 900, title: null, imageUrl: null, message: null },
      { day: 40, kind: 'points', points: 1, title: null, imageUrl: null, message: null },
      { day: 4, kind: 'points', points: 1, title: null, imageUrl: null, message: 'z'.repeat(201) },
    ],
    countdownSettings: { countdownTitle: 't'.repeat(61), countdownStart: '2026-02-30', countdownStyles: 'snow,glitter', countdownStyleOrder: 'sideways', countdownNeedsOk: 'yes', countdownAfterChores: '1', countdownOpensAt: '25:00', countdownColor: 'red' },
  };
  const target = makeApp();
  const res = await importFile(target, file);
  assert.equal(res.status, 200, await res.clone().text());
  // Counted in the result, so the import summary can say what was left out (an unknown key is just ignored).
  assert.deepEqual((await res.json() as any).skipped, { passkeys: 0, webhooks: 0, grownUp: [], familyQuestions: 11, countdownDays: 4, countdownSettings: 6, countdownKept: false, countdownNeedsStart: true });
  const after = await exported(target);
  assert.deepEqual(after.familyQuestions.map((x: any) => x.id), ['ok']);
  assert.deepEqual(after.countdownDays.map((d: any) => d.day), [1]);
  assert.deepEqual(after.countdownSettings, { countdownAfterChores: '1' });
  // A first day that isn't a real date never quietly turns a countdown off: with no countdown here the result says one is needed...
  for (const countdownStart of ['soon', '2026-13-45', '2026-02-30']) {
    const r = await importFile(makeApp(), { ...file, familyQuestions: [], countdownDays: [file.countdownDays[0]], countdownSettings: { countdownStart } });
    assert.equal(r.status, 200, countdownStart);
    assert.deepEqual([(await r.json() as any).skipped.countdownNeedsStart], [true], countdownStart);
  }
  // ...and a countdown already here is kept as it was.
  const running = makeApp();
  assert.equal((await putCountdown(running, 24)).status, 200);
  const r = await importFile(running, { ...file, familyQuestions: [], countdownDays: [file.countdownDays[0]], countdownSettings: { countdownStart: 'soon' } });
  assert.deepEqual([(await r.json() as any).skipped.countdownKept, (await countdownOf(running)).start, (await countdownOf(running)).days.length], [true, '2026-12-01', 24]);
  const good = makeApp();
  assert.equal((await importFile(good, { ...file, countdownSettings: { countdownTitle: 'Advent', countdownStart: '2026-12-01', countdownStyles: 'snow,stars', countdownStyleOrder: 'random', countdownNeedsOk: '1', countdownOpensAt: '07:30' } })).status, 200);
  assert.deepEqual((await exported(good)).countdownSettings, { countdownNeedsOk: '1', countdownOpensAt: '07:30', countdownStart: '2026-12-01', countdownStyleOrder: 'random', countdownStyles: 'snow,stars', countdownTitle: 'Advent' });
});

test('import: a countdown with a bad day never replaces one already here, and comes in renumbered when there is none', async () => {
  const base = await exported(makeApp());
  const day = (n: number, over: Record<string, unknown> = {}) => ({ day: n, kind: 'points', points: 1, title: null, imageUrl: null, message: null, ...over });
  const unnamedGift = day(1, { kind: 'gift', title: '   ' });

  // A single unnamed gift over a 24-day countdown: nothing deleted, the 24 days stay.
  const target = makeApp();
  assert.equal((await putCountdown(target, 24)).status, 200);
  const before = await countdownOf(target);
  let res = await importFile(target, { ...base, countdownDays: [unnamedGift], countdownSettings: { countdownTitle: 'New' } });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json() as any).skipped, { passkeys: 0, webhooks: 0, grownUp: [], familyQuestions: 0, countdownDays: 1, countdownSettings: 0, countdownKept: true, countdownNeedsStart: false });
  assert.deepEqual(await countdownOf(target), before);

  // Days 1 and 2 bad, 3 good, over a countdown: kept as it was.
  const file = { ...base, countdownDays: [unnamedGift, day(2, { points: 900 }), day(3, { kind: 'gift', title: '  Puzzle  ', message: '  Enjoy!  ' })], countdownSettings: { countdownTitle: '  Advent  ', countdownStart: '2026-12-13' } };
  res = await importFile(target, file);
  assert.deepEqual([(await res.json() as any).skipped.countdownKept, (await countdownOf(target)).days.length], [true, 24]);

  // The same file with no countdown here: day 3 comes in as day 1 (so it opens), trimmed.
  const fresh = makeApp();
  res = await importFile(fresh, file);
  assert.deepEqual((await res.json() as any).skipped, { passkeys: 0, webhooks: 0, grownUp: [], familyQuestions: 0, countdownDays: 2, countdownSettings: 0, countdownKept: false, countdownNeedsStart: false });
  const after = await exported(fresh);
  assert.deepEqual(after.countdownDays, [{ day: 1, kind: 'gift', points: 1, title: 'Puzzle', imageUrl: null, message: 'Enjoy!' }]);
  assert.deepEqual(after.countdownSettings, { countdownStart: '2026-12-13', countdownTitle: 'Advent' });

  // Every day bad and no countdown here: nothing is written.
  const empty = makeApp();
  res = await importFile(empty, { ...base, countdownDays: [unnamedGift], countdownSettings: { countdownTitle: 'New' } });
  assert.deepEqual([(await res.json() as any).skipped.countdownDays, (await exported(empty)).countdownDays, (await exported(empty)).countdownSettings], [1, [], {}]);
});

test('import: a question comes in trimmed, as the app would save it', async () => {
  const file = { ...(await exported(makeApp())), familyQuestions: [{ id: 'q', text: '  What is your favorite dinosaur?  ', choices: [' T. rex ', 'Triceratops  '], status: 'approved', suggestedBy: null, askedOn: null, createdAt: '2026-12-01T10:00:00.000Z' }] };
  const target = makeApp();
  assert.equal((await importFile(target, file)).status, 200);
  assert.deepEqual((await exported(target)).familyQuestions.map((q: any) => [q.text, q.choices]), [['What is your favorite dinosaur?', ['T. rex', 'Triceratops']]]);
});
