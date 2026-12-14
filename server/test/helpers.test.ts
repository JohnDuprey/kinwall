// Helpers (members.helper, migration 0174; family.ts): a nanny, sitter or housekeeper. Stored as a
// grown-up, never in "everyone" or grown-ups-only things, never full access. Their own devices show
// what names them and the kids they look after (members.looks_after), never untagged family things.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';
import { loadSubs, subMatch } from '../src/notify.ts';
import type { Env } from '../src/env.ts';

const ADMIN = 'kw_fake_helpers_admin';

async function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: ADMIN, PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const req = async (method: string, path: string, body?: unknown, key = ADMIN, headers: Record<string, string> = {}) => {
    const res = await app.request(path, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const ok = async (method: string, path: string, body?: unknown, key = ADMIN) => {
    const r = await req(method, path, body, key);
    assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };
  const alex = await ok('POST', '/api/members', { name: 'Alex', color: '#123456', grownUp: true });
  const maya = await ok('POST', '/api/members', { name: 'Maya', color: '#123456' });
  const leo = await ok('POST', '/api/members', { name: 'Leo', color: '#123456' });
  const pat = await ok('POST', '/api/members', { name: 'Pat', color: '#123456', helper: true, looksAfter: [leo.id] });
  const patKey = (await createApiKey(db, 'Pat phone', 'display', { owner: pat.id, deviceKind: 'grownup' })).key;
  return { db, env, req, ok, alex, maya, leo, pat, patKey };
}

test('helpers: a helper is a grown-up who needs no OK and whose devices show only them', async () => {
  const f = await fixture();
  assert.equal(f.pat.helper, true);
  assert.equal(f.pat.grownUp, true);
  assert.equal(f.pat.needsApproval, false);
  assert.equal(f.pat.seesFamily, false);
  assert.deepEqual(f.pat.looksAfter, [f.leo.id]);
  assert.equal(f.alex.helper, false);
  assert.deepEqual(f.alex.looksAfter, []);
  // Only kids in the family can be looked after: a grown-up, a helper or a stranger id is dropped.
  const other = await f.ok('PATCH', `/api/members/${f.pat.id}`, { looksAfter: [f.maya.id, f.alex.id, f.pat.id, 'nobody', f.maya.id] });
  assert.deepEqual(other.looksAfter, [f.maya.id]);
  // Turning helper off keeps a grown-up; a helper marked as a kid isn't a helper anymore.
  const off = await f.ok('PATCH', `/api/members/${f.pat.id}`, { helper: false });
  assert.equal(off.helper, false);
  assert.equal(off.grownUp, true);
  const on = await f.ok('PATCH', `/api/members/${f.leo.id}`, { helper: true });
  assert.equal(on.grownUp, true);
  const kid = await f.ok('PATCH', `/api/members/${f.leo.id}`, { grownUp: false });
  assert.equal(kid.helper, false);
  // A connected app can't change who is a helper or whom they look after.
  const mcp = { 'X-Kinwall-Source': 'mcp' };
  assert.equal((await f.req('PATCH', `/api/members/${f.maya.id}`, { helper: true }, ADMIN, mcp)).status, 403);
});

test('helpers: deleting a kid takes them off every helper\'s list', async () => {
  const f = await fixture();
  await f.ok('DELETE', `/api/members/${f.leo.id}`);
  const pat = (await f.ok('GET', '/api/members')).find((m: any) => m.id === f.pat.id);
  assert.deepEqual(pat.looksAfter, []);
});

test('helpers: never full access', async () => {
  const f = await fixture();
  const laptop = await createApiKey(f.db, 'Laptop', 'admin');
  const refused = await f.req('PATCH', `/api/keys/${laptop.id}`, { kind: 'grownup', owner: f.pat.id });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /family/);
  // An everyday device is fine, and locked to them.
  const me = await f.ok('GET', '/api/me', undefined, f.patKey);
  assert.equal(me.locked, true);
  // Someone who signs in with full access can't be made a helper.
  await createApiKey(f.db, 'Alex laptop', 'admin', { owner: f.alex.id });
  assert.equal((await f.req('PATCH', `/api/members/${f.alex.id}`, { helper: true })).status, 400);
});

test("helpers: a helper's phone feed has their things and their kids', not the family's", async () => {
  const f = await fixture();
  for (const [title, memberIds] of [['Family dinner', []], ['Pat: pickup moved', [f.pat.id]], ['Leo swim', [f.leo.id]], ['Maya piano', [f.maya.id]], ['Leo and Alex', [f.leo.id, f.alex.id]]] as const) {
    await f.ok('POST', '/api/notify', { title, body: 'x', memberIds });
  }
  const titles = (await f.ok('GET', '/api/notifications', undefined, f.patKey)).map((n: any) => n.title).sort();
  assert.deepEqual(titles, ['Leo and Alex', 'Leo swim', 'Pat: pickup moved']);
  // A kid's new chore is the kid's: like its push, it stays out of the helper's feed. Their own shows.
  await f.ok('POST', '/api/chores', { title: 'Tidy toys', memberId: f.leo.id, points: 1 });
  await f.ok('POST', '/api/chores', { title: 'Laundry', memberId: f.pat.id, points: 1 });
  await new Promise((r) => setTimeout(r, 50));
  const chores = (await f.ok('GET', '/api/notifications', undefined, f.patKey)).filter((n: any) => n.kind === 'chore').map((n: any) => n.body);
  assert.deepEqual(chores, ['Laundry']);
});

test('helpers: pushes reach a helper for them and their kids, never for everyone; chore nags only for their own', async () => {
  const f = await fixture();
  await f.db.prepare("INSERT INTO push_subscriptions (id, api_key_id, endpoint, p256dh, auth, device_name, member_ids, prefs, created_at) SELECT 's1', id, 'https://push.example/s1', 'p', 'a', 'd', '[]', '{}', '2026-01-01' FROM api_keys WHERE owner = ?").bind(f.pat.id).run();
  const [sub] = await loadSubs(f.db as never);
  assert.ok(subMatch(sub, [f.pat.id]));
  assert.ok(subMatch(sub, [f.leo.id, f.alex.id]));
  assert.ok(!subMatch(sub, []), 'not everyone');
  assert.ok(!subMatch(sub, [f.maya.id]));
  assert.ok(!subMatch(sub, [f.leo.id], true), "Leo's chores are Leo's to do");
  assert.ok(subMatch(sub, [f.pat.id], true));
});

test('helpers: chore counts on a helper\'s device are theirs and their kids\', not Anyone\'s', async () => {
  const f = await fixture();
  const day = '2099-01-05';
  for (const [title, memberId] of [['Laundry', f.pat.id], ['Leo room', f.leo.id], ['Maya room', f.maya.id], ['Dishes', null]] as const) {
    await f.ok('POST', '/api/chores', { title, memberId, dueDate: day, points: 1 });
  }
  const counts = await f.ok('GET', `/api/chores/counts?from=${day}&to=${day}`, undefined, f.patKey);
  assert.deepEqual(counts.map((c: any) => c.memberId).sort(), [f.leo.id, f.pat.id].sort());
});

test('helpers: "everyone" and "the grown-ups" mean the family', async () => {
  const f = await fixture();
  // The leaderboard and Ask for orders leave helpers out.
  const board = await f.ok('GET', '/api/leaderboard');
  assert.ok(!board.some((r: any) => r.memberId === f.pat.id), 'no helper on the leaderboard');
  const place = await f.ok('POST', '/api/restaurants', { name: 'Corner Slice' });
  const meal = await f.ok('POST', '/api/meals', { date: '2099-10-09', slot: 'dinner', mealKind: 'dining_out', restaurantId: place.id });
  await f.ok('PUT', `/api/meals/${meal.id}/orders/${f.alex.id}`, { items: [{ name: 'Cheese slice' }] });
  await f.ok('POST', `/api/meals/${meal.id}/ask-orders`);
  const [note] = await f.ok('GET', '/api/notifications');
  assert.deepEqual(note.memberIds.sort(), [f.maya.id, f.leo.id].sort(), 'everyone who has not ordered, but not the helper');
  // Polls: a helper can't vote.
  const poll = await f.ok('POST', '/api/polls', { question: 'Pizza?', options: [{ label: 'Yes' }, { label: 'No' }] });
  assert.equal((await f.req('PUT', `/api/polls/${poll.id}/vote`, { memberId: f.pat.id, optionId: poll.options[0].id })).status, 400);
  // Grown-ups-only trips and adults contacts stay off a helper's device.
  await f.ok('PATCH', '/api/settings', { features: { ...(await f.ok('GET', '/api/settings')).features, trips: true } });
  await f.ok('POST', '/api/trips', { title: 'Surprise', audience: 'grownups', memberIds: [f.alex.id] });
  assert.equal((await f.ok('GET', '/api/trips', undefined, f.patKey)).length, 0);
  await f.ok('POST', '/api/contacts', { kind: 'person', name: 'Lawyer', visibility: 'adults' });
  await f.ok('POST', '/api/contacts', { kind: 'person', name: 'Pediatrician', visibility: 'household' });
  assert.deepEqual((await f.ok('GET', '/api/contacts', undefined, f.patKey)).map((c: any) => c.name), ['Pediatrician']);
});

test('helpers: a helper can do the school run', async () => {
  const f = await fixture();
  const res = await f.req('PUT', `/api/school/days/${f.leo.id}`, { toSchoolBy: f.pat.id, toSchoolTime: '07:40', fromSchoolBy: f.pat.id, fromSchoolTime: '15:00' });
  assert.notEqual(res.status, 400, JSON.stringify(res.json));
});

test("helpers: a calendar for every family member doesn't take in a helper added later", async () => {
  const f = await fixture();
  const cal = await f.ok('POST', '/api/calendars', { kind: 'local', name: 'Family', color: '#123456', memberIds: [f.alex.id, f.maya.id, f.leo.id] });
  await f.ok('POST', '/api/members', { name: 'Robin', color: '#123456', helper: true });
  const after = (await f.ok('GET', '/api/calendars')).find((c: any) => c.id === cal.id);
  assert.deepEqual(after.memberIds, [f.alex.id, f.maya.id, f.leo.id]);
});

test('helpers: export and import keep helpers; an older file imports everyone as family', async () => {
  const f = await fixture();
  const file = await f.ok('GET', '/api/export');
  const pat = file.members.find((m: any) => m.id === f.pat.id);
  assert.equal(pat.helper, true);
  assert.deepEqual(pat.looksAfter, [f.leo.id]);
  await f.ok('POST', '/api/import', { ...file, members: file.members.map((m: any) => m.id === f.pat.id ? { ...m, helper: undefined, looksAfter: undefined } : m) });
  const back = (await f.ok('GET', '/api/members')).find((m: any) => m.id === f.pat.id);
  assert.equal(back.helper, false);
  await f.ok('POST', '/api/import', file);
  assert.equal((await f.ok('GET', '/api/members')).find((m: any) => m.id === f.pat.id).helper, true);
});

test('helpers: MCP adds a helper with their kids and shows it; changing it is a parent\'s, on their own device', async () => {
  const f = await fixture();
  const tool = async (name: string, args: Record<string, unknown>, headers: Record<string, string> = {}) => {
    const r = await f.req('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ADMIN, { Accept: 'application/json, text/event-stream', ...headers });
    return r.json.result;
  };
  const added = await tool('add_member', { name: 'Robin', color: '#123456', helper: true, looksAfter: ['Maya'] });
  assert.ok(!added.isError, JSON.stringify(added));
  assert.equal(added.structuredContent.member.helper, true);
  assert.deepEqual(added.structuredContent.member.looksAfter, [f.maya.id]);
  const household = await tool('get_household', {});
  const robin = household.structuredContent.members.find((m: any) => m.name === 'Robin');
  assert.equal(robin.helper, true);
  // Through a connected app (Claude's MCP), who is a helper can't change.
  const changed = await f.req('PATCH', `/api/members/${robin.id}`, { helper: false }, ADMIN, { 'X-Kinwall-Source': 'mcp' });
  assert.equal(changed.status, 403);
});

test("helpers: a helper's phone shows trips they're going on, not the family's other trips", async () => {
  const f = await fixture();
  await f.ok('PATCH', '/api/settings', { features: { ...(await f.ok('GET', '/api/settings')).features, trips: true } });
  await f.ok('POST', '/api/trips', { title: 'Grandma', memberIds: [f.alex.id, f.maya.id] });
  await f.ok('POST', '/api/trips', { title: 'Camp drop-off', memberIds: [f.pat.id, f.leo.id] });
  assert.deepEqual((await f.ok('GET', '/api/trips', undefined, f.patKey)).map((t: any) => t.title), ['Camp drop-off']);
  // Showing the whole family, it sees the family's trips too (never grown-ups-only ones).
  await f.ok('PATCH', `/api/members/${f.pat.id}`, { seesFamily: true });
  assert.deepEqual((await f.ok('GET', '/api/trips', undefined, f.patKey)).map((t: any) => t.title).sort(), ['Camp drop-off', 'Grandma']);
});
