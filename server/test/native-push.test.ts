import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApiKey } from '../src/auth.ts';
import { decrypt } from '../src/crypto.ts';
import { pushToMembers, ownSubs, runNotifications } from '../src/notify.ts';
import type { Env } from '../src/env.ts';
import type { ApnsRequest } from '../src/apns.ts';
import { sendNativeBackground } from '../src/native-push.ts';

const TOKEN = 'ab'.repeat(32);

test('routine background push contains only a refresh hint and uses background APNs headers', async () => {
  const { env, sent } = await fixture();
  env.PUBLIC_URL = 'https://family.example/';
  assert.deepEqual(await sendNativeBackground(env, TOKEN), { ok: true, gone: false });
  assert.equal(sent[0].headers['apns-push-type'], 'background');
  assert.equal(sent[0].headers['apns-priority'], '5');
  assert.equal(sent[0].headers['apns-topic'], 'family.kinwall.app');
  assert.equal(sent[0].headers['apns-collapse-id'], 'kinwall.routine.sync');
  assert.deepEqual(JSON.parse(sent[0].body), { aps: { 'content-available': 1 }, kinwall: { type: 'routine-sync', server: 'https://family.example' } });
});

test('native push: host provider enables registration and encrypted alert delivery without Apple keys', async () => {
  const { env, sent, register, request, db } = await fixture();
  env.APNS_KEY = undefined;
  const requests: import('../src/native-push.ts').NativePushRequest[] = [];
  env.NATIVE_PUSH_SEND = async r => { requests.push(r); return { ok: true, gone: false }; };
  const { push, subscription } = await register();
  assert.equal(push, true);
  const activity = await request('/api/live-activities/tokens', 'PUT', { token: TOKEN, kind: 'start' });
  assert.equal(activity.status, 200);
  assert.deepEqual(await activity.json(), { push: true, delivery: 'direct' });
  assert.equal(await pushToMembers(env, [], { title: 'Hello', body: 'Family message', url: '/#/lists' }), 1);
  assert.deepEqual(requests, [{ type: 'alert', token: TOKEN, payload: { title: 'Hello', body: 'Family message', url: '/#/lists' } }]);
  assert.equal(sent.length, 0, 'Apple transport is bypassed');
  env.NATIVE_PUSH_SEND = async () => { throw new Error('temporary gateway failure'); };
  assert.equal(await pushToMembers(env, [], { title: 'Hello', body: 'Retry later' }), 0);
  assert.ok(await db.prepare('SELECT id FROM push_subscriptions WHERE id=?').bind(subscription.id).first(), 'outages retain subscriptions');
});

async function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const key = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))));
  const sent: ApnsRequest[] = [];
  let status = 200;
  const env: Env = { DB: db, ADMIN_API_KEY: 'test-admin', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    APNS_KEY: `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----`, APNS_KEY_ID: crypto.randomUUID(), APNS_TEAM_ID: 'TESTTEAM', APNS_BUNDLE_ID: 'family.kinwall.app',
    APNS_SEND: async r => { sent.push(r); return { status, reason: status === 410 ? 'Unregistered' : undefined }; } };
  const app = createApp();
  const phone = await createApiKey(db, 'Phone', 'display');
  const other = await createApiKey(db, 'Other', 'display');
  const request = (path: string, method = 'GET', body?: unknown, bearer = phone.key) => app.request(path, { method,
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
  const register = async (token = TOKEN, bearer = phone.key) => {
    const res = await request('/api/push/native', 'PUT', { token, deviceName: 'Test iPhone' }, bearer);
    assert.equal(res.status, 200, await res.clone().text()); return await res.json() as any;
  };
  return { db, env, sent, phone, other, request, register, setStatus: (s: number) => { status = s; } };
}

test('native push: encrypted registration, stable preferences through rotation, own-device access, revoke cleanup', async () => {
  const { db, env, phone, other, request, register } = await fixture();
  const first = await register();
  assert.equal(first.push, true);
  assert.equal(first.delivery, 'direct');
  assert.equal(first.subscription.prefs.eventReminders, false, 'events already scheduled locally');
  assert.equal(first.subscription.prefs.medicationNames, false);
  const id = first.subscription.id;
  const row = await db.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(id).first<any>();
  assert.ok(!JSON.stringify(row).includes(TOKEN));
  assert.equal(await decrypt(env, row.auth, id), TOKEN);
  assert.equal((await request(`/api/push/subscriptions/${id}`, 'PATCH', { prefs: { listUpdates: true } }, other.key)).status, 403);
  assert.equal((await request(`/api/push/subscriptions/${id}`, 'PATCH', { prefs: { listUpdates: true } })).status, 200);
  const rotated = await register('cd'.repeat(32));
  assert.equal(rotated.subscription.id, id);
  assert.equal(rotated.subscription.prefs.listUpdates, true);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<any>()).n, 1);
  assert.equal((await request('/api/push/native', 'PUT', { token: 'bad' })).status, 400);
  assert.equal((await request('/api/push/native', 'PUT', { token: TOKEN }, 'test-admin')).status, 400);
  await request(`/api/keys/${phone.id}`, 'DELETE', undefined, 'test-admin');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<any>()).n, 0);
});

test('native push: APNs alert payload, expiry, safe route, token retirement, and unconfigured host', async () => {
  const { env, sent, register, db, setStatus } = await fixture();
  await register();
  assert.equal(await pushToMembers(env, [], { title: 'Hello', body: 'Family message', url: '/#/lists', tag: 'test' }), 1);
  assert.equal(sent[0].host, 'api.push.apple.com');
  assert.equal(sent[0].path, `/3/device/${TOKEN}`);
  assert.equal(sent[0].headers['apns-topic'], 'family.kinwall.app');
  assert.equal(sent[0].headers['apns-push-type'], 'alert');
  assert.equal(sent[0].headers['apns-expiration'], '0', 'do not deliver stale reminders after going offline');
  assert.deepEqual(JSON.parse(sent[0].body), { aps: { alert: { title: 'Hello', body: 'Family message' }, sound: 'default' }, body: { url: '/#/lists' } });
  env.APNS_KEY = undefined;
  assert.equal(await pushToMembers(env, [], { title: 'Hello', body: 'Offline' }), 0);
  assert.equal(sent.length, 1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<any>()).n, 1);
  env.APNS_KEY = 'unused: cached JWT'; setStatus(410);
  const logs: string[] = [], error = console.error;
  console.error = (...args: unknown[]) => { logs.push(args.join(' ')); };
  try { await pushToMembers(env, [], { title: 'Hello', body: 'Retire token', url: 'https://evil.invalid' }); }
  finally { console.error = error; }
  assert.ok(logs.some(l => l.includes('410') && l.includes('Unregistered')));
  assert.ok(logs.every(l => !l.includes(TOKEN) && !l.includes('Retire token') && !l.includes('PRIVATE KEY')));
  assert.equal(JSON.parse(sent[1].body).body.url, '/');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<any>()).n, 0);
});

test('native push: OAuth registration survives access-key rotation and expires with its grant', async () => {
  const { db, env, phone, request, register } = await fixture();
  await db.prepare("INSERT INTO oauth_clients (id,name,redirect_uris,created_at) VALUES ('app','Test app','[]',?)").bind(new Date().toISOString()).run();
  await db.prepare("INSERT INTO oauth_grants (id,client_id,scope,created_at,device_app) VALUES ('grant','app','display',?,1)").bind(new Date().toISOString()).run();
  await db.prepare("UPDATE api_keys SET kind='oauth', oauth_grant_id='grant' WHERE id=?").bind(phone.id).run();
  const first = await register();
  const next = await createApiKey(db, 'Refreshed phone', 'display');
  await db.prepare("UPDATE api_keys SET kind='oauth', oauth_grant_id='grant' WHERE id=?").bind(next.id).run();
  await db.prepare('DELETE FROM api_keys WHERE id=?').bind(phone.id).run();
  const list = await request('/api/push/subscriptions', 'GET', undefined, next.key);
  assert.equal((await list.json() as any[])[0].id, first.subscription.id);
  assert.equal((await register(TOKEN, next.key)).subscription.id, first.subscription.id);
  await db.prepare("UPDATE oauth_grants SET device_app=0 WHERE id='grant'").run();
  assert.equal((await request('/api/push/native', 'PUT', { token: TOKEN }, next.key)).status, 403, 'third-party OAuth apps cannot obtain push data');
  await db.prepare("UPDATE oauth_grants SET device_app=1 WHERE id='grant'").run();
  await db.prepare("UPDATE api_keys SET expires_at='2000-01-01T00:00:00Z' WHERE id=?").bind(next.id).run();
  await db.prepare("INSERT INTO oauth_refresh_tokens(hash,grant_id,expires_at) VALUES ('fake-refresh-hash','grant','2099-01-01T00:00:00Z')").run();
  assert.equal(await pushToMembers(env, [], { title: 'Test', body: 'Phone asleep past hourly refresh' }), 1);
  await db.prepare("UPDATE oauth_refresh_tokens SET expires_at='2000-01-01T00:00:00Z'").run();
  assert.equal(await pushToMembers(env, [], { title: 'Test', body: 'Expired grant' }), 0);
  assert.equal((await ownSubs(db, 'nonexistent')).length, 0);
  await db.prepare("DELETE FROM oauth_grants WHERE id='grant'").run();
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').first<any>()).n, 0);
});

test('native push: child targeting, generic medicine text, Time Sensitive alerts and no reminder for a taken dose', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-03-04T08:01:00Z') });
  t.after(() => t.mock.timers.reset());
  const { db, env, phone, request, register, sent } = await fixture();
  const admin = async (path: string, method: string, body: unknown) => {
    const res = await request(path, method, body, 'test-admin');
    assert.ok(res.ok, await res.clone().text()); return await res.json() as any;
  };
  await admin('/api/settings', 'PATCH', { timezone: 'UTC', medications: true });
  const sam = await admin('/api/members', 'POST', { name: 'Sam', color: '#FF8FA3' });
  const maya = await admin('/api/members', 'POST', { name: 'Maya', color: '#7ED9A6' });
  await db.prepare('UPDATE api_keys SET owner = ? WHERE id = ?').bind(sam.id, phone.id).run();
  const { subscription } = await register();
  await request(`/api/push/subscriptions/${subscription.id}`, 'PATCH', { memberIds: [maya.id], prefs: { eventReminders: true } });
  const mine = (await ownSubs(db, sam.id))[0];
  assert.equal(mine.member_ids, JSON.stringify([sam.id]));
  assert.equal(JSON.parse(mine.prefs).eventReminders, false);
  const med = await admin('/api/medications', 'POST', { memberId: sam.id, name: 'Sample medicine', dose: '1 tablet', times: ['08:00'] });
  await runNotifications(env, new Date('2030-03-04T08:01:00Z'));
  assert.equal(sent.length, 1);
  const first = JSON.parse(sent[0].body);
  assert.equal(first.aps.alert.body, 'Tap to mark it taken.');
  assert.equal(first.aps['interruption-level'], 'time-sensitive');
  assert.ok(!sent[0].body.includes('Sample medicine') && !sent[0].body.includes('1 tablet'));
  t.mock.timers.setTime(new Date('2030-03-05T08:00:00Z').getTime());
  await admin(`/api/medications/${med.id}/doses`, 'POST', { date: '2030-03-05', time: '08:00', action: 'taken' });
  await runNotifications(env, new Date('2030-03-05T08:01:00Z'));
  assert.equal(sent.length, 1, 'a marked dose does not produce a later scheduled push');
  await db.prepare("UPDATE api_keys SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(phone.id).run();
  assert.equal(await pushToMembers(env, [], { title: 'Test', body: 'Expired sign-in' }), 0);
});

// The app re-registers on every resume; an unchanged registration must not write (hosted pays per
// row and re-plans reminders after any write).
test('native push: re-registering an unchanged token writes nothing', async () => {
  const { env, request, register } = await fixture();
  const first = await register();
  const writes: string[] = [];
  const real = env.DB;
  env.DB = { prepare: (sql: string) => { if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) writes.push(sql); return real.prepare(sql); }, batch: (s: any) => real.batch(s) } as Env['DB'];
  const again = await register();
  assert.equal(writes.length, 0, writes.join('; '));
  assert.deepEqual(again.subscription, first.subscription);
  assert.equal(again.push, true);
  const renamed = await request('/api/push/native', 'PUT', { token: TOKEN, deviceName: 'Kitchen iPad' });
  assert.equal(renamed.status, 200);
  assert.ok(writes.some((sql) => sql.includes('push_subscriptions')), 'a change still saves');
  assert.equal(((await renamed.json()) as any).subscription.deviceName, 'Kitchen iPad');
});

test('phone announcements seal alerts, sync and activities independently and allow explicit withdrawal', async () => {
  const { request, db, env, sent, other } = await fixture();
  env.PUBLIC_URL = 'https://private.invalid';
  const pair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const encryption = {v:1,k:'AAAAAAAAAAA',auth:'A'.repeat(22),p256dh:Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64url')};
  const put = (key: unknown, bearer?: string) => request('/api/push/native','PUT',{token:TOKEN,encryption:key},bearer);
  assert.equal((await put(encryption)).status,200);
  assert.equal((await put(null,other.key)).status,403);
  encryption.k='BBBBBBBBBBA';
  assert.equal((await (await put(encryption)).json() as any).encryptionKeyId,encryption.k);
  assert.equal((await put(undefined)).status,200);
  assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM push_subscriptions').first()).includes(encryption.p256dh));
  await pushToMembers(env,[],{title:'private',body:'private'.repeat(1000),tag:'med:private',url:'/private'});
  await sendNativeBackground(env,TOKEN);
  const live = (key?:unknown)=>request('/api/live-activities/tokens','PUT',{kind:'start',token:TOKEN,encryption:key});
  await live();
  const {sendNativeLiveActivity}=await import('../src/native-push.ts');
  const start=()=>sendNativeLiveActivity(env,TOKEN,{event:'start',timestamp:100,alert:{title:'private',body:'private'},attributes:{activity:'private'}});
  await start();
  assert.equal((await live({...encryption,k:'CCCCCCCCCCA'})).status,200);
  await start();
  assert.deepEqual(sent.map(r=>r.headers['apns-push-type']),['alert','background','alert','liveactivity']);
  for(const r of sent) {
    assert.doesNotMatch(r.body,/private/);
    assert.ok(Buffer.byteLength(r.body)<=4096);
    const body=JSON.parse(r.body);
    assert.ok((body.sealed??body.aps['content-state'].sealed).c);
  }
  assert.equal((await put(null)).status,200);
  await pushToMembers(env,[],{title:'private',body:'private'});
  assert.match(sent.at(-1)!.body,/private/);
});

test('sealed medicine failures never log content and malformed stored keys fail closed', async (t) => {
  const {request,env,db,sent}=await fixture();
  const {announcement}=await import('./phone-key.ts');
  const put=(encryption:unknown)=>request('/api/push/native','PUT',{token:TOKEN,encryption});
  assert.equal((await put({...announcement,p256dh:'A'.repeat(87)})).status,400);
  assert.equal((await put(announcement)).status,200);
  const logs:unknown[]=[];
  t.mock.method(console,'error',(...args:unknown[])=>logs.push(args));
  const medicine={title:'private',body:'private dose',tag:'med:private',url:'/private'};
  env.APNS_SEND=async r=>{sent.push(r);return {status:400,reason:r.body+TOKEN+medicine.body};};
  await pushToMembers(env,[],medicine);
  assert.equal(sent.length,2);
  const sealed=JSON.parse(sent[0].body).sealed;
  assert.deepEqual(JSON.parse(sent[1].body).aps.alert,{title:'New notification',body:'Open Kinwall to read it.'});
  await db.prepare("UPDATE push_subscriptions SET phone_key='corrupt'").run();
  await pushToMembers(env,[],medicine);
  assert.equal(sent[2].body,sent[1].body);
  for(const secret of [sealed.c,sealed.k,TOKEN,announcement.auth,'private']) assert.ok(!JSON.stringify(logs).includes(secret));
  assert.doesNotMatch(JSON.stringify(sent),/private/);
});

test('a queued send cannot downgrade a removed phone to legacy delivery', async () => {
  const {env,db,sent,request}=await fixture();
  const {announcement}=await import('./phone-key.ts');
  await request('/api/push/native','PUT',{token:TOKEN,encryption:announcement});
  const old=await db.prepare('SELECT * FROM push_subscriptions').first<any>();
  await db.prepare('DELETE FROM push_subscriptions').run();
  const {sendPush}=await import('../src/push-delivery.ts');
  assert.equal((await sendPush(env,db,old,{title:'private',body:'private'})).ok,false);
  assert.equal(sent.length,0);
});

test('a concurrent older registration cannot erase a new announcement', async (t) => {
  const {db,request,register}=await fixture();
  const {announcement}=await import('./phone-key.ts');
  await register();
  const original=db.prepare.bind(db);
  let inserted=false;
  t.mock.method(db,'prepare',(sql:string)=>{
    if (!inserted && sql.startsWith('INSERT INTO push_subscriptions')) {
      inserted=true;
      // The newer registration committed after the old request read its snapshot.
      original("UPDATE push_subscriptions SET phone_key='concurrent',gateway_credential='concurrent-gateway'").run();
    }
    return original(sql);
  });
  const response=await request('/api/push/native','PUT',{token:TOKEN,deviceName:'Renamed'});
  assert.equal(response.status,200);
  assert.ok(inserted);
  assert.deepEqual({ ...await original('SELECT phone_key,gateway_credential FROM push_subscriptions').first<{ phone_key: string; gateway_credential: string }>() },
    { phone_key: 'concurrent', gateway_credential: 'concurrent-gateway' });
  assert.equal((await request('/api/push/native','PUT',{token:TOKEN,encryption:announcement})).status,200);
});

test('the same sign-in can withdraw after a token rotation or key loss', async () => {
  const { request, sent, other, env, db } = await fixture();
  const { announcement } = await import('./phone-key.ts');
  const alert = (token: string, encryption: unknown, bearer?: string) =>
    request('/api/push/native', 'PUT', { token, encryption }, bearer);
  const live = (token: string, encryption: unknown) =>
    request('/api/live-activities/tokens', 'PUT', { kind: 'start', token, encryption });
  const android = (token: string, encryption: unknown) =>
    request('/api/push/android', 'PUT', { token, encryption });
  for (const put of [alert, live, android]) {
    const initial = await put(TOKEN, null);
    assert.equal(initial.status, 200);
    assert.equal((await initial.json() as { encryptionKeyId: unknown }).encryptionKeyId, null);
    assert.equal((await put(TOKEN, announcement)).status, 200);
    const withdrawn = await put('cd'.repeat(32), null);
    assert.equal(withdrawn.status, 200);
    assert.equal((await withdrawn.json() as { encryptionKeyId: unknown }).encryptionKeyId, null);
  }
  assert.equal((await alert(TOKEN, announcement)).status, 200);
  const update = await request('/api/live-activities/tokens', 'PUT', {
    kind: 'update', activity: 'event:demo', token: 'ef'.repeat(32), encryption: announcement,
  });
  assert.equal(update.status, 200);
  const newUpdate = await request('/api/live-activities/tokens', 'PUT', {
    kind: 'update', activity: 'event:demo', token: '01'.repeat(32), encryption: null,
  });
  assert.equal(newUpdate.status, 200);
  assert.equal((await newUpdate.json() as { encryptionKeyId: unknown }).encryptionKeyId, null);
  assert.equal(await db.prepare('SELECT id FROM live_activity_tokens WHERE phone_key IS NOT NULL').first(), null);
  // An older app reinstalled with a fresh sign-in and provider token registers as legacy.
  assert.equal((await alert('cd'.repeat(32), undefined, other.key)).status, 200);
  await pushToMembers(env, [], { title: 'Family reminder', body: 'Dinner is ready' });
  assert.equal(sent.filter(r => r.body.includes('Dinner is ready')).length, 1);
  assert.equal(sent.filter(r => JSON.parse(r.body).sealed).length, 1);
});

test('an omitted Live Activity key reads the current device announcement in the write', async (t) => {
  const { db, request } = await fixture();
  const { announcement } = await import('./phone-key.ts');
  const put = (body: object) => request('/api/live-activities/tokens', 'PUT', body);
  assert.equal((await put({ kind: 'start', token: TOKEN, encryption: announcement })).status, 200);
  const original = db.prepare.bind(db);
  let interleaved = false;
  t.mock.method(db, 'prepare', (sql: string) => {
    if (!interleaved && sql.startsWith('INSERT INTO live_activity_tokens')) {
      interleaved = true;
      original('UPDATE live_activity_tokens SET phone_key=NULL').run();
    }
    return original(sql);
  });
  assert.equal((await put({ kind: 'update', token: 'cd'.repeat(32), activity: 'event:demo' })).status, 200);
  assert.ok(interleaved);
  assert.equal((await original('SELECT count(*) AS count FROM live_activity_tokens WHERE phone_key IS NOT NULL').first<{ count: number }>())?.count, 0);
});

test('older registration cannot take over a token newly announced by another sign-in', async (t) => {
  const { db, other, request, register } = await fixture();
  await register(TOKEN, other.key);
  const original = db.prepare.bind(db);
  let interleaved = false;
  t.mock.method(db, 'prepare', (sql: string) => {
    if (!interleaved && sql.startsWith('INSERT INTO push_subscriptions')) {
      interleaved = true;
      original("UPDATE push_subscriptions SET phone_key='announced' WHERE api_key_id=?").bind(other.id).run();
    }
    return original(sql);
  });
  assert.equal((await request('/api/push/native', 'PUT', { token: TOKEN })).status, 403);
  assert.ok(interleaved);
  assert.deepEqual({ ...await original('SELECT api_key_id,phone_key FROM push_subscriptions').first<{ api_key_id: string; phone_key: string }>() },
    { api_key_id: other.id, phone_key: 'announced' });
});

test('host generic fallback tells the adapter to omit the registered address', async () => {
  const { env, request } = await fixture();
  const { announcement } = await import('./phone-key.ts');
  const calls: import('../src/native-push.ts').NativePushRequest[] = [];
  env.NATIVE_PUSH_SEND = async request => {
    calls.push(request);
    return request.type === 'sealed-alert' ? { ok: false, gone: false, refused: true } : { ok: true, gone: false };
  };
  assert.equal((await request('/api/push/native', 'PUT', { token: TOKEN, encryption: announcement })).status, 200);
  assert.equal(await pushToMembers(env, [], { title: 'Private reminder', body: 'A private dose' }), 1);
  assert.deepEqual(calls[1], {
    type: 'alert', token: TOKEN, generic: true,
    payload: { title: 'New notification', body: 'Open Kinwall to read it.' },
  });
});

test('a different sign-in cannot claim an announced token, even with a valid key', async () => {
  const { request, phone, other, db } = await fixture();
  const { announcement } = await import('./phone-key.ts');
  for (const [path, body, freshToken, table] of [
    ['/api/push/native', { token: TOKEN }, 'cd'.repeat(32), 'push_subscriptions'],
    ['/api/push/android', { token: 'fake-fcm-original' }, 'fake-fcm-fresh', 'push_subscriptions'],
    ['/api/live-activities/tokens', { token: TOKEN, kind: 'start' }, 'ef'.repeat(32), 'live_activity_tokens'],
    ['/api/live-activities/tokens', { token: '01'.repeat(32), kind: 'update', activity: 'leaveBy:demo' }, '23'.repeat(32), 'live_activity_tokens'],
  ] as const) {
    const put = (encryption: unknown, bearer?: string, token: string = body.token) => request(path, 'PUT', { ...body, token, encryption }, bearer);
    assert.equal((await put(announcement)).status, 200);
    const read = () => db.prepare(`SELECT id,phone_key FROM ${table} WHERE phone_key IS NOT NULL ORDER BY id`).all();
    const before = await read();
    for (const key of [undefined, null, { ...announcement, k: 'BBBBBBBBBBA' }, announcement]) {
      assert.equal((await put(key, other.key)).status, 403, path);
      assert.deepEqual(await read(), before);
    }
    const recovered = await put(null, other.key, freshToken);
    assert.equal(recovered.status, 200, path);
    assert.equal((await recovered.json() as { encryptionKeyId: unknown }).encryptionKeyId, null);
    assert.deepEqual(await read(), before);
  }
  // Revoking the previous device releases its registrations for the new sign-in.
  assert.equal((await request(`/api/keys/${phone.id}`, 'DELETE', undefined, 'test-admin')).status, 200);
  const reused = await request('/api/push/native', 'PUT', { token: TOKEN, encryption: null }, other.key);
  assert.equal(reused.status, 200);
  assert.equal((await reused.json() as { encryptionKeyId: unknown }).encryptionKeyId, null);
});

test('same-token re-registration repairs unreadable alert tokens after a family key change', async () => {
  const { request, db, env } = await fixture();
  for (const [path, token] of [['/api/push/native', TOKEN], ['/api/push/android', 'fake-fcm-token']]) {
    const put = () => request(path, 'PUT', { token });
    assert.equal((await put()).status, 200);
    const prefix = path.endsWith('native') ? 'apns:%' : 'fcm:%';
    const read = () => db.prepare('SELECT id,auth FROM push_subscriptions WHERE endpoint LIKE ?').bind(prefix).first<{ id: string; auth: string }>();
    const before = (await read())!;
    env.ENCRYPTION_KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
    assert.equal((await put()).status, 200);
    const repaired = (await read())!;
    assert.equal(repaired.id, before.id);
    assert.equal(await decrypt(env, repaired.auth, repaired.id), token);
    assert.equal((await put()).status, 200);
    assert.deepEqual(await read(), repaired);
  }
});

test('a legacy activity token rotated during rollback can send, but its old token cannot', async () => {
  const { db, env, request, sent } = await fixture();
  const { seal } = await import('../src/crypto.ts');
  const { sendNativeLiveActivity } = await import('../src/native-push.ts');
  const rotated = 'cd'.repeat(32);
  assert.equal((await request('/api/live-activities/tokens', 'PUT', { token: TOKEN, kind: 'start' })).status, 200);
  const row = (await db.prepare('SELECT id FROM live_activity_tokens').first<{ id: string }>())!;
  const ciphertext = await seal(env, rotated, `live-activity-token:${row.id}`);
  await db.prepare('UPDATE live_activity_tokens SET token=? WHERE id=?').bind(ciphertext, row.id).run();
  const aps = { event: 'end', timestamp: 100, 'content-state': { title: 'Done', count: 0, done: true } };
  assert.equal((await sendNativeLiveActivity(env, TOKEN, aps, 5, row.id)).ok, false);
  assert.equal((await sendNativeLiveActivity(env, rotated, aps, 5, row.id)).ok, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].body), { aps });
});

test('subscription replies add only the encrypted flag for browsers and phones', async () => {
  const { request } = await fixture();
  const { announcement } = await import('./phone-key.ts');
  const path = '/api/push/subscriptions';
  const browser = await request(path, 'POST', {
    subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/demo', keys: { p256dh: 'fake-browser-key', auth: 'fake-browser-auth' } },
    deviceName: 'Demo browser',
  });
  assert.equal(browser.status, 201);
  const put = (encryption: unknown) => request('/api/push/native', 'PUT', { token: TOKEN, encryption });
  const list = async () => await (await request(path)).json() as { deviceName: string; encrypted: boolean }[];
  assert.equal((await put(null)).status, 200);
  assert.deepEqual(Object.fromEntries((await list()).map(s => [s.deviceName, s.encrypted])), { 'Demo browser': true, iPhone: false });
  assert.equal((await put(announcement)).status, 200);
  for (const sub of await list()) {
    assert.equal(sub.encrypted, true);
    assert.deepEqual(Object.keys(sub).sort(), ['createdAt', 'deviceName', 'encrypted', 'id', 'lastSuccessAt', 'memberIds', 'prefs']);
    for (const secret of [announcement.k, announcement.auth, announcement.p256dh, TOKEN, 'fake-browser-key', 'fake-browser-auth']) {
      assert.ok(!JSON.stringify(sub).includes(secret));
    }
  }
  assert.equal((await put(null)).status, 200);
  assert.equal((await list()).find(s => s.deviceName === 'iPhone')?.encrypted, false);
});

test('sealed Live Activities carry the card, never the alert, and clip long names by bytes', async () => {
  const { env, sent, request } = await fixture();
  const { announcement, openSealed } = await import('./phone-key.ts');
  const { sendNativeLiveActivity } = await import('../src/native-push.ts');
  const put = (encryption: unknown) => request('/api/live-activities/tokens', 'PUT', { kind: 'start', token: TOKEN, encryption });
  const long = '🎉é"'.repeat(200);
  const event = { activity: 'event:demo', eventId: 'demo', title: long, location: long };
  const card = { kind: 'event', name: long, eventId: 'demo', activity: 'event:demo' };
  const aps = { event: 'update', timestamp: 100, 'content-state': { title: long, detail: long, count: 0, done: false, event } };

  assert.equal((await put(announcement)).status, 200);
  assert.equal((await sendNativeLiveActivity(env, TOKEN, { ...aps, alert: { title: 'secret', body: 'secret' } }, 10, undefined, card)).ok, true);
  const sealed = JSON.parse(sent[0].body).aps['content-state'].sealed;
  assert.ok(sealed, 'fits the sealed limit');
  const opened = await openSealed(sealed.c);
  assert.ok(Buffer.byteLength(JSON.stringify(opened)) <= 2048);
  assert.equal(opened.aps.alert, undefined);
  assert.deepEqual([opened.aps.attributes.activity, opened.aps.attributes.eventId, opened.aps['content-state'].event.activity], ['event:demo', 'demo', 'event:demo']);
  for (const name of [opened.aps.attributes.name, opened.aps['content-state'].title, opened.aps['content-state'].detail,
    opened.aps['content-state'].event.title, opened.aps['content-state'].event.location]) {
    assert.ok(name.endsWith('…') && Buffer.byteLength(name) <= 200, name);
    assert.ok(long.startsWith(name.slice(0, -1)), 'cut between characters');
  }

  // A phone without a key gets exactly what it was sent before: no card on an update.
  assert.equal((await put(null)).status, 200);
  await sendNativeLiveActivity(env, TOKEN, aps, 10, undefined, card);
  assert.deepEqual(JSON.parse(sent[1].body), { aps });
});
