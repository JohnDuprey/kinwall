import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { createApiKey } from '../src/auth.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';

const ADMIN = 'kw_fake_trip_next_admin';
async function fixture(encryptionKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') {
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '../migrations'));
  const env = { DB: db, ADMIN_API_KEY: ADMIN, ENCRYPTION_KEY: encryptionKey } as Env;
  const app = createApp();
  async function req(method: string, url: string, body?: unknown, key = ADMIN, extra: Record<string, string> = {}) {
    const res = await app.request(url, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: (text.startsWith('{') || text.startsWith('[')) ? JSON.parse(text) as any : null };
  }
  const features = (await req('GET', '/api/settings')).json.features;
  await req('PATCH', '/api/settings', { features: { ...features, trips: true } });
  const alex = (await req('POST', '/api/members', { name: 'Alex', color: '#336699', grownUp: true })).json;
  const maya = (await req('POST', '/api/members', { name: 'Maya', color: '#339966' })).json;
  const keys: Record<string, string> = {};
  for (const [label, kind, owner] of [['adult', 'grownup', alex.id], ['kid', 'kid', maya.id], ['wall', 'wall', 'shared']]) {
    const key = (await req('POST', '/api/keys', { name: label, scope: 'display' })).json;
    await req('PATCH', `/api/keys/${key.id}`, { kind, owner }); keys[label] = key.key;
  }
  keys.parent = (await req('POST', '/api/keys', { name: 'Alex phone', scope: 'admin' })).json.key;
  const parentRow = await db.prepare('SELECT id FROM api_keys WHERE name=?').bind('Alex phone').first<{id:string}>();
  await req('PATCH', `/api/keys/${parentRow!.id}`, { kind: 'grownup', owner: alex.id });
  keys.api = (await req('POST', '/api/keys', { name: 'Fake integration', scope: 'admin' })).json.key;
  const trip = (await req('POST', '/api/trips', { title: 'Family cabin break', startDate: '2027-07-10', endDate: '2027-07-14', memberIds: [alex.id, maya.id] })).json;
  return { db, req, trip, keys };
}

test('stay prices are omitted for kids and walls across reads and writes, while apps keep access', async () => {
  const f = await fixture();
  const features = (await f.req('GET', '/api/settings')).json.features;
  await f.req('PATCH', '/api/settings', { features: { ...features, polls: true } });
  let trip = (await f.req('POST', `/api/trips/${f.trip.id}/stay-groups`, { revision: f.trip.revision, label: 'Cabin' })).json;
  const group = trip.stayGroups[0].id;
  const price = { amountMinor: 987654, currency: 'USD', basis: 'night', fees: 'extra', observedOn: '2027-01-01', context: 'FAKE-PRICE-CONTEXT' };
  for (const name of ['Pine cabin', 'Lake cabin']) {
    const added = await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId: group, name, cost: 'price', price, sourceUrl: 'https://stays.example.test/cabin', imageUrl: 'https://stays.example.test/photo.jpg', siteName: 'Example stays' });
    assert.equal(added.status, 201, added.text); trip = added.json;
  }
  trip = (await f.req('POST', `/api/trips/${trip.id}/stay-groups/${group}/vote`, { revision: trip.revision })).json;
  for (const [key, extra, visible] of [[f.keys.parent, {}, true], [f.keys.adult, {}, true], [f.keys.kid, {}, false], [f.keys.wall, {}, false], [ADMIN, {}, true], [f.keys.api, {}, true], [f.keys.api, { 'X-Kinwall-Source': 'mcp' }, true], [f.keys.kid, { 'X-Kinwall-Source': 'mcp' }, false]] as [string, Record<string, string>, boolean][]) {
    const read = await f.req('GET', `/api/trips/${trip.id}`, undefined, key, extra);
    assert.equal(read.status, 200, read.text);
    const option = read.json.stayGroups[0].options[0];
    assert.equal('cost' in option, visible);
    assert.equal('price' in option, visible);
    assert.equal(option.sourceUrl, 'https://stays.example.test/cabin');
    assert.equal(option.imageUrl, 'https://stays.example.test/photo.jpg');
    assert.equal(option.siteName, 'Example stays');
    if (visible) assert.deepEqual(option.price, price);
    for (const url of ['/api/trips', '/api/trips/links', '/api/board', '/api/notifications', '/api/polls', `/api/polls/${trip.stayGroups[0].poll.id}`]) {
      const surface = await f.req('GET', url, undefined, key, extra);
      assert.equal(surface.status, 200, surface.text);
      assert.equal(surface.text.includes('FAKE-PRICE-CONTEXT'), false, url);
      assert.equal(surface.text.includes('987654'), false, url);
    }
    const backup = await f.req('GET', '/api/export', undefined, key, extra);
    if (backup.status === 200) {
      const saved = backup.json.trips.find((t: any) => t.id === trip.id).stayGroups[0].options[0];
      assert.equal('cost' in saved, visible); assert.equal('price' in saved, visible);
    } else assert.equal(backup.status, 403);
    if (!visible) assert.equal((await f.req('POST', '/api/import', {}, key, extra)).status, 403);
  }
  trip = (await f.req('PATCH', `/api/trips/${trip.id}`, { revision: trip.revision, detailsAudience: 'everyone', detailsOnWall: true })).json;
  for (const key of [f.keys.kid, f.keys.wall]) {
    const shared = (await f.req('GET', `/api/trips/${trip.id}`, undefined, key)).json;
    assert.equal(shared.canSeeDetails, true);
    assert.equal('cost' in shared.stayGroups[0].options[0], false, 'booking details settings cannot expose prices');
  }
  for (const [key, extra] of [[f.keys.parent, {}], [f.keys.api, {}], [f.keys.api, { 'X-Kinwall-Source': 'mcp' }]] as [string, Record<string, string>][]) {
    const poll = trip.stayGroups[0].poll;
    const vote = await f.req('PUT', `/api/polls/${poll.id}/vote`, { memberId: trip.memberIds[0], optionId: poll.options[0].id }, key, extra);
    assert.equal(vote.status, 200, vote.text);
    assert.equal(vote.text.includes('FAKE-PRICE-CONTEXT'), false);
  }
  for (const key of [f.keys.kid, f.keys.wall]) {
    const read = (await f.req('GET', `/api/trips/${trip.id}`, undefined, key)).json;
    const stay = read.stayGroups[0].options[0];
    const edit = await f.req('PATCH', `/api/trips/${trip.id}/stays/${stay.id}`, { revision: trip.revision, ...stay, cost: 'free', price: null }, key);
    assert.equal(edit.status, 403);
    const poll = read.stayGroups[0].poll;
    const vote = await f.req('PUT', `/api/polls/${poll.id}/vote`, { memberId: f.trip.memberIds[1], optionId: poll.options[0].id }, key);
    assert.equal(vote.status, 200, vote.text);
    const mark = await f.req('PUT', `/api/trips/${trip.id}/marks`, { memberId: f.trip.memberIds[1], kind: 'interested' }, key);
    assert.equal(mark.status, 200, mark.text);
    assert.equal('cost' in mark.json.stayGroups[0].options[0], false);
    assert.equal('price' in mark.json.stayGroups[0].options[0], false);
    trip = (await f.req('GET', `/api/trips/${trip.id}`)).json;
    assert.deepEqual(trip.stayGroups[0].options[0].price, price);
  }
  for (const [key, extra] of [[f.keys.parent, {}], [f.keys.api, {}], [f.keys.api, { 'X-Kinwall-Source': 'mcp' }]] as [string, Record<string, string>][]) {
    const saved = await f.req('PATCH', `/api/trips/${trip.id}/stays/${trip.stayGroups[0].options[0].id}`, { revision: trip.revision, notes: 'As typed: ask about the price' }, key, extra);
    assert.equal(saved.status, 200, saved.text); trip = saved.json;
    assert.deepEqual(trip.stayGroups[0].options[0].price, price);
  }
  const backup = (await f.req('GET', '/api/export')).json;
  for (const group of backup.trips[0].stayGroups) for (const stay of group.options) { delete stay.cost; delete stay.price; }
  const restored = await f.req('POST', '/api/import', backup);
  assert.equal(restored.status, 200, restored.text);
  const after = (await f.req('GET', `/api/trips/${trip.id}`)).json;
  assert.deepEqual(after.stayGroups[0].options[0].price, price, 'restoring omitted costs keeps the saved price');
});

test('shared full-access sessions read, add and edit prices; shared everyday sessions do not receive them', async () => {
  const f = await fixture();
  const full = await createApiKey(f.db, 'Shared full-access device', 'admin', { kind: 'session', owner: 'shared' });
  const everyday = await createApiKey(f.db, 'Shared everyday device', 'display', { kind: 'session', owner: 'shared' });
  let trip = (await f.req('POST', `/api/trips/${f.trip.id}/stay-groups`, { revision: f.trip.revision, label: 'Cabin' })).json;
  const groupId = trip.stayGroups[0].id;
  const price = { amountMinor: 24500, currency: 'USD', basis: 'night', fees: 'included', observedOn: '2027-01-01', context: 'As listed for the cabin' };
  trip = (await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name: 'Pine cabin', cost: 'price', price })).json;
  const read = await f.req('GET', `/api/trips/${trip.id}`, undefined, full.key);
  assert.equal(read.status, 200, read.text);
  assert.equal(read.json.can.addStays, true);
  assert.deepEqual(read.json.stayGroups[0].options[0].price, price);
  const added = await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name: 'Lake cabin', cost: 'price', price }, full.key);
  assert.equal(added.status, 201, added.text); trip = added.json;
  const stay = trip.stayGroups[0].options.find((s: any) => s.name === 'Lake cabin');
  assert.equal(stay.cost, 'price');
  assert.deepEqual(stay.price, price);
  const changed = { ...price, amountMinor: 28000 };
  const edited = await f.req('PATCH', `/api/trips/${trip.id}/stays/${stay.id}`, { revision: trip.revision, price: changed }, full.key);
  assert.equal(edited.status, 200, edited.text); trip = edited.json;
  const saved = (await f.req('GET', `/api/trips/${trip.id}`)).json.stayGroups[0].options.find((s: any) => s.id === stay.id);
  assert.deepEqual(saved.price, changed);
  const hidden = await f.req('GET', `/api/trips/${trip.id}`, undefined, everyday.key);
  assert.equal(hidden.status, 200, hidden.text);
  assert.equal(hidden.json.can.addStays, false);
  for (const option of hidden.json.stayGroups[0].options) {
    assert.equal('cost' in option, false);
    assert.equal('price' in option, false);
  }
  assert.equal((await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name: 'Other cabin', cost: 'price', price }, everyday.key)).status, 403);
});

test('credentials excluded from prices reject typed costs instead of silently dropping them', async () => {
  const f = await fixture();
  let trip = (await f.req('POST', `/api/trips/${f.trip.id}/stay-groups`, { revision: f.trip.revision, label: 'Cabin' })).json;
  const groupId = trip.stayGroups[0].id;
  const price = { amountMinor: 24500, currency: 'USD', basis: 'night', fees: 'included', observedOn: null, context: null };
  trip = (await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name: 'Pine cabin', cost: 'price', price })).json;
  const stay = trip.stayGroups[0].options[0];
  // Pairing refuses these combinations today; old or inconsistent credentials must still fail safely.
  for (const deviceKind of ['kid', 'wall'] as const) {
    const key = await createApiKey(f.db, `Legacy ${deviceKind} device`, 'admin', { kind: 'session', owner: 'shared', deviceKind });
    const add = await f.req('POST', `/api/trips/${trip.id}/stays`, { revision: trip.revision, groupId, name: 'Lake cabin', cost: 'price', price }, key.key);
    assert.equal(add.status, 403, add.text);
    const edit = await f.req('PATCH', `/api/trips/${trip.id}/stays/${stay.id}`, { revision: trip.revision, cost: 'free', price: null }, key.key);
    assert.equal(edit.status, 403, edit.text);
    const after = (await f.req('GET', `/api/trips/${trip.id}`)).json;
    assert.equal(after.stayGroups[0].options.length, 1);
    assert.deepEqual(after.stayGroups[0].options[0].price, price);
  }
});
