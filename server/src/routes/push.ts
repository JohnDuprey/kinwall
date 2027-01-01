import { PhoneKey, registration } from '../phone-seal.ts';
import { people } from '../pets.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import type { KinwallStatement } from '../db.ts';
import { deviceOwner, isConnectedApp, ownDevice, requestKey, resolveKey, sha256Hex } from '../auth.ts';
import { parseMemberIds, resolveMemberIds } from '../calendar-members.ts';
import { getVapidPublicKey } from '../webpush.ts';
import { nativeEndpoint, sendPush } from '../push-delivery.ts';
import { AndroidGatewayInput, androidPushStatus, verifyAndroidGateway } from '../android-push-gateway.ts';
import { fcmOrigin, validFcmToken } from '../fcm.ts';
import { nativePushStatus } from '../native-push.ts';
import { GatewayInput, gatewayAad, verifyGateway } from '../push-gateway.ts';
import type { Context } from 'hono';
import { decrypt, encrypt } from '../crypto.ts';
import { readFeatures } from './settings.ts';
import { DEFAULT_PUSH_PREFS, MED_LATE, MED_REFILL, openNote, pushToMembers, recordNotification } from '../notify.ts';
import { medicationFeedFilter } from './medications.ts';
import { NativePushStatusSchema, ErrorSchema, NotificationSchema, NotifyInputSchema, PushSubscriptionInputSchema, PushSubscriptionPatchSchema, PushSubscriptionSchema } from '../schemas.ts';
import { wordsFor } from '../i18n.ts';

export const pushRoutes = createRouter();

const MAX_SUBS_PER_KEY = 10;

type PushSubRow = {
  phone_key: string | null;
  id: string;
  api_key_id: string | null;
  oauth_grant_id: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_name: string;
  member_ids: string;
  prefs: string;
  created_at: string;
  last_success_at: string | null;
  gateway_credential: string | null;
  gateway_expires_at: number | null;
  gateway_fingerprint: string | null;
  gateway_server: string | null;
};

function toApi(row: PushSubRow) {
  let prefs = {};
  try {
    prefs = JSON.parse(row.prefs || '{}');
  } catch {
    // ignore malformed row
  }
  return {
    id: row.id,
    deviceName: row.device_name,
    encrypted: !nativeEndpoint(row.endpoint) || row.phone_key != null,
    memberIds: parseMemberIds(row.member_ids),
    prefs: { ...DEFAULT_PUSH_PREFS, ...prefs },
    createdAt: row.created_at,
    lastSuccessAt: row.last_success_at,
  };
}

// A key may only see/touch subscriptions it created, unless it's admin-scoped.
async function grantFor(c: Context<{ Bindings: Env }>): Promise<string | null> {
  const me = await requestKey(c);
  return me?.id && me.kind === 'oauth'
    ? (await c.env.DB.prepare('SELECT oauth_grant_id FROM api_keys WHERE id = ?').bind(me.id).first<{ oauth_grant_id: string | null }>())?.oauth_grant_id ?? null
    : null;
}
async function ownsOrAdmin(c: Context<{ Bindings: Env }>, row: PushSubRow): Promise<boolean> {
  const resolved = await resolveKey(c);
  return resolved?.scope === 'admin' || (!!resolved?.id && row.api_key_id === resolved.id) || (!!row.oauth_grant_id && row.oauth_grant_id === await grantFor(c));
}

// Check the current rows inside the same transaction as the transfer and upsert.
const phoneUpdate = `phone_key=CASE WHEN ? THEN excluded.phone_key ELSE phone_key END,
  auth=CASE WHEN endpoint=excluded.endpoint AND auth IS NOT ? THEN auth ELSE excluded.auth END,
  endpoint=excluded.endpoint,device_name=excluded.device_name,member_ids=excluded.member_ids,prefs=excluded.prefs`;

function phoneGatewayUpdate(preserve: boolean, ...columns: string[]) {
  return columns.map(column => preserve
    ? `${column}=CASE WHEN endpoint=excluded.endpoint THEN ${column} ELSE excluded.${column} END`
    : `${column}=excluded.${column}`).join(',');
}

async function savePhone(
  db: Env['DB'], id: string, endpoint: string,
  upsert: (guard: string, params: unknown[]) => KinwallStatement,
) {
  const params = [endpoint, id];
  const [, saved] = await db.batch<PushSubRow>([
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND id<>? AND phone_key IS NULL').bind(...params),
    upsert('NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint=? AND id<>?)', params),
  ]);
  return saved.results[0];
}

// Keep a working ciphertext stable for retries. A resumed app can repair its own token
// if the server no longer has the family key that encrypted it.
async function phoneAuth(env: Env, existing: PushSubRow | null, endpoint: string, token: string, id: string) {
  const previous = existing?.endpoint === endpoint ? existing.auth : null;
  if (previous?.startsWith('v1:') && await decrypt(env, previous, id).catch(() => null) === token) {
    return { auth: previous, unreadableAuth: null };
  }
  return { auth: await encrypt(env, token, id), unreadableAuth: previous };
}

pushRoutes.openapi(createRoute({
  method: 'put', path: '/api/push/native', tags: ['Push'], security: [{ Bearer: [] }],
  summary: 'Register this native iOS device for Apple push; preserves preferences and replaces rotated tokens',
  request: { body: { content: { 'application/json': { schema: z.object({ encryption: PhoneKey.nullable().optional(), token: z.string().regex(/^[0-9a-f]{16,400}$/i), deviceName: z.string().min(1).max(100).default('iPhone'), gateway: GatewayInput.nullable().optional() }).strict() } } } },
  responses: {
    200: { description: 'push reports native delivery readiness for this token; not confirmation of device delivery', content: { 'application/json': { schema: NativePushStatusSchema.extend({ subscription: PushSubscriptionSchema }) } } },
    400: { description: 'not a device key', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Different device', content: { 'application/json': { schema: ErrorSchema } } },
  },
}), async c => {
  const key = await requestKey(c);
  if (!key?.id) return c.json({ error: 'register from a device key' }, 400);
  const grant = await grantFor(c);
  const keyId = grant ? null : key.id;
  const body = c.req.valid('json');
  const token = body.token.toLowerCase();
  const gatewayExpiry = body.gateway ? await verifyGateway(c.env, body.gateway.credential, token, 'alert') : null;
  if (body.gateway && !gatewayExpiry) return c.json({ error: 'Push gateway registration could not be verified' }, 400);
  const endpoint = `apns:${await sha256Hex(token)}`;
  const existing = await c.env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint LIKE 'apns:%' AND (api_key_id = ? OR oauth_grant_id = ?) ORDER BY created_at DESC LIMIT 1").bind(keyId, grant).first<PushSubRow>();
  const id = existing?.id ?? `native:${await sha256Hex(grant ? `grant:${grant}` : `key:${keyId}`)}`;
  const announced = body.encryption;
  const phone = await registration(c.env, id, announced, existing?.phone_key);
  if (!phone) return c.json({ error: 'Invalid public key' }, 400);
  const keepGateway = body.gateway === undefined && existing?.endpoint === endpoint;
  const gatewayCredential = body.gateway ? await encrypt(c.env, body.gateway.credential, gatewayAad(id)) : keepGateway ? existing.gateway_credential : null;
  const gatewayExpiresAt = body.gateway ? gatewayExpiry : keepGateway ? existing.gateway_expires_at : null;
  const kid = await deviceOwner(c);
  const prefs = { ...DEFAULT_PUSH_PREFS, ...(existing ? JSON.parse(existing.prefs) : {}), eventReminders: false };
  const memberIds = JSON.stringify(kid ? [kid] : existing ? parseMemberIds(existing.member_ids) : []);
  const { auth, unreadableAuth } = await phoneAuth(c.env, existing, endpoint, token, id);
  // The app re-registers on every resume: when nothing changed, answer without writing (hosted
  // pays per row written and re-plans reminders after any write).
  if (unreadableAuth === null && announced !== null && existing && existing.phone_key === phone.value && existing.endpoint === endpoint && existing.device_name === body.deviceName && existing.prefs === JSON.stringify(prefs)
    && JSON.stringify(parseMemberIds(existing.member_ids)) === memberIds && await sameGateway(c.env, existing, body.gateway, gatewayExpiresAt)) {
    return c.json({ ...phone.reply, ...await nativePushStatus(c.env, token, 'alert'), subscription: toApi(existing) }, 200);
  }
  // A legacy token can move to a fresh sign-in without carrying over the previous preferences.
  const row = await savePhone(c.env.DB, id, endpoint, (guard, params) =>
    c.env.DB.prepare(`INSERT INTO push_subscriptions (id,phone_key,api_key_id,oauth_grant_id,endpoint,p256dh,auth,device_name,member_ids,prefs,created_at,gateway_credential,gateway_expires_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}
      ON CONFLICT(id) DO UPDATE SET ${phoneUpdate},${phoneGatewayUpdate(body.gateway === undefined, 'gateway_credential', 'gateway_expires_at')}
      RETURNING *`)
      .bind(id, phone.value, keyId, grant, endpoint, '', auth, body.deviceName,
        memberIds, JSON.stringify(prefs), existing?.created_at ?? new Date().toISOString(), gatewayCredential, gatewayExpiresAt,
        ...params, Number(announced !== undefined), unreadableAuth));
  if (!row) return c.json({ error: 'Different device' }, 403);
  return c.json({ ...phone.reply, ...await nativePushStatus(c.env, token, 'alert'), subscription: toApi(row) }, 200);
});

/** Whether a re-registration leaves the stored gateway as it is: none sent (kept), none sent to
 * clear an absent one, or the same credential and expiry (stored encrypted, so compared opened). */
async function sameGateway(env: Env, row: PushSubRow, sent: { credential: string } | null | undefined, expiresAt: number | null | undefined): Promise<boolean> {
  if (sent === undefined) return true;
  if (sent === null) return row.gateway_credential === null;
  if (!row.gateway_credential || row.gateway_expires_at !== expiresAt) return false;
  return (await decrypt(env, row.gateway_credential, gatewayAad(row.id)).catch(() => null)) === sent.credential;
}

pushRoutes.openapi(createRoute({
  method: 'put', path: '/api/push/android', tags: ['Push'], security: [{ Bearer: [] }],
  summary: 'Register this Android device for FCM; preserve preferences and replace rotated tokens',
  request: { body: { content: { 'application/json': { schema: z.object({ encryption: PhoneKey.nullable().optional(), token: z.string().max(4096).refine(validFcmToken, 'Expected an opaque FCM token'), deviceName: z.string().min(1).max(100).default('Android'), gateway: AndroidGatewayInput.nullable().optional() }).strict() } } } },
  responses: {
    200: { description: 'Full native alert capability, not confirmation of device delivery; event reminders remain local', content: { 'application/json': { schema: NativePushStatusSchema.extend({ gatewayAvailable: z.boolean(), gatewayServer: z.string().nullable().openapi({ description: "This server's canonical origin (PUBLIC_URL, else the saved public address), which the app enrolls with at the push gateway; null when neither is set." }), subscription: PushSubscriptionSchema }) } } },
    400: { description: 'not a device key', content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: 'Different device', content: { 'application/json': { schema: ErrorSchema } } },
  },
}), async c => {
  const key = await requestKey(c);
  if (!key?.id) return c.json({ error: 'register from a device key' }, 400);
  const grant = await grantFor(c);
  const keyId = grant ? null : key.id;
  const { token, deviceName, gateway, encryption } = c.req.valid('json');
  const gatewayExpiry = gateway ? await verifyAndroidGateway(c.env, gateway.credential, token) : null;
  if (gateway && !gatewayExpiry) return c.json({ error: 'Push gateway registration could not be verified' }, 400);
  const endpoint = `fcm:${await sha256Hex(token)}`;
  const existing = await c.env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint LIKE 'fcm:%' AND (api_key_id = ? OR oauth_grant_id = ?) ORDER BY created_at DESC LIMIT 1").bind(keyId, grant).first<PushSubRow>();
  const id = existing?.id ?? `android:${await sha256Hex(grant ? `grant:${grant}` : `key:${keyId}`)}`;
  const announced = encryption;
  const phone = await registration(c.env, id, announced, existing?.phone_key);
  if (!phone) return c.json({ error: 'Invalid public key' }, 400);
  const kid = await deviceOwner(c);
  const prefs = { ...DEFAULT_PUSH_PREFS, ...(existing ? JSON.parse(existing.prefs) : {}), eventReminders: false };
  const { auth, unreadableAuth } = await phoneAuth(c.env, existing, endpoint, token, id);
  const keepGateway = gateway === undefined && existing?.endpoint === endpoint;
  const gatewayCredential = gateway ? await encrypt(c.env, gateway.credential, gatewayAad(id)) : keepGateway ? existing.gateway_credential : null;
  const gatewayExpiresAt = gateway ? gatewayExpiry : keepGateway ? existing.gateway_expires_at : null;
  const gatewayFingerprint = gateway ? await sha256Hex(gateway.credential) : keepGateway ? existing.gateway_fingerprint : null;
  const gatewayServer = gateway ? await fcmOrigin(c.env) : keepGateway ? existing.gateway_server : null;
  // Token renewal preserves this device's choices.
  const row = await savePhone(c.env.DB, id, endpoint, (guard, params) =>
    c.env.DB.prepare(`INSERT INTO push_subscriptions (id,phone_key,api_key_id,oauth_grant_id,endpoint,p256dh,auth,device_name,member_ids,prefs,created_at,gateway_credential,gateway_expires_at,gateway_fingerprint,gateway_server)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}
      ON CONFLICT(id) DO UPDATE SET ${phoneUpdate},${phoneGatewayUpdate(gateway === undefined, 'gateway_credential', 'gateway_expires_at', 'gateway_fingerprint', 'gateway_server')}
      RETURNING *`)
      .bind(id, phone.value, keyId, grant, endpoint, '', auth, deviceName,
        JSON.stringify(kid ? [kid] : existing ? parseMemberIds(existing.member_ids) : []), JSON.stringify(prefs),
        existing?.created_at ?? new Date().toISOString(), gatewayCredential, gatewayExpiresAt, gatewayFingerprint, gatewayServer,
        ...params, Number(announced !== undefined), unreadableAuth));
  if (!row) return c.json({ error: 'Different device' }, 403);
  return c.json({ ...phone.reply, ...await androidPushStatus(c.env, token), subscription: toApi(row) }, 200);
});

pushRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/push/vapid-public-key',
    tags: ['Push'],
    summary: 'Public VAPID key, for pushManager.subscribe()',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ publicKey: z.string() }) } } } },
  }),
  async (c) => c.json({ publicKey: await getVapidPublicKey(c.env, c.env.DB) }, 200),
);

pushRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/push/subscriptions',
    tags: ['Push'],
    summary: 'List push subscriptions (admin: all; display: its own)',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(PushSubscriptionSchema) } } } },
  }),
  async (c) => {
    const resolved = await resolveKey(c);
    const { results } = await c.env.DB.prepare('SELECT * FROM push_subscriptions ORDER BY created_at').all<PushSubRow>();
    const grant = await grantFor(c);
    const rows = resolved?.scope === 'admin' ? results : results.filter((r) => (!!resolved?.id && r.api_key_id === resolved.id) || (!!grant && r.oauth_grant_id === grant));
    return c.json(rows.map(toApi), 200);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/push/subscriptions', middleware: [people('body:memberIds')] as const,
    tags: ['Push'],
    summary: 'Register (or update, by endpoint) this device for push notifications',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: PushSubscriptionInputSchema } } } },
    responses: {
      201: { description: 'created', content: { 'application/json': { schema: PushSubscriptionSchema } } },
      400: { description: 'not an https endpoint on a browser push service', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const body = c.req.valid('json');
    const resolved = await resolveKey(c);
    // A kid's own device follows only them (notify.ts loadSubs holds to that on every send).
    const kid = await deviceOwner(c);
    const memberIds = kid ? [kid] : await resolveMemberIds(c.env.DB, body.memberIds ?? []);
    const prefs = { ...DEFAULT_PUSH_PREFS, ...(body.prefs ?? {}) };
    // Keys are encrypted with the row id as AAD, so a re-subscribe (same endpoint) must reuse the
    // existing id - ON CONFLICT keeps the old id, not the fresh one in VALUES.
    const existing = await c.env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').bind(body.subscription.endpoint).first<{ id: string }>();
    const id = existing?.id ?? crypto.randomUUID();
    // At most MAX_SUBS_PER_KEY browsers per device key: a new one replaces that key's oldest. Only
    // this key's browser sign-ups count (the server's own admin key has no id, like the Kinwall
    // app's phones, so without the grant and endpoint checks it would evict those).
    if (!existing) {
      await c.env.DB.prepare(
        "DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE api_key_id IS ? AND oauth_grant_id IS NULL AND endpoint LIKE 'https:%' ORDER BY created_at DESC, id LIMIT -1 OFFSET ?)",
      ).bind(resolved?.id ?? null, MAX_SUBS_PER_KEY - 1).run();
    }
    const [p256dh, auth] = await Promise.all([encrypt(c.env, body.subscription.keys.p256dh, id), encrypt(c.env, body.subscription.keys.auth, id)]);
    await c.env.DB.prepare(
      'INSERT INTO push_subscriptions (id, api_key_id, endpoint, p256dh, auth, device_name, member_ids, prefs, created_at) VALUES (?,?,?,?,?,?,?,?,?) ' +
        'ON CONFLICT(endpoint) DO UPDATE SET api_key_id = excluded.api_key_id, p256dh = excluded.p256dh, auth = excluded.auth, ' +
        'device_name = excluded.device_name, member_ids = excluded.member_ids, prefs = excluded.prefs',
    )
      .bind(
        id,
        resolved?.id ?? null,
        body.subscription.endpoint,
        p256dh,
        auth,
        body.deviceName,
        JSON.stringify(memberIds),
        JSON.stringify(prefs),
        new Date().toISOString(),
      )
      .run();
    const row = await c.env.DB.prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?').bind(body.subscription.endpoint).first<PushSubRow>();
    return c.json(toApi(row!), 201);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/api/push/subscriptions/{id}', middleware: [people('body:memberIds')] as const,
    tags: ['Push'],
    summary: 'Update this device\'s notification preferences',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: PushSubscriptionPatchSchema } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: PushSubscriptionSchema } } },
      403: { description: 'forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const row = await c.env.DB.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(id).first<PushSubRow>();
    if (!row) return c.json({ error: 'not found' }, 404);
    if (!(await ownsOrAdmin(c, row))) return c.json({ error: 'forbidden' }, 403);

    const kid = await deviceOwner(c);
    const memberIds = kid ? [kid] : body.memberIds !== undefined ? await resolveMemberIds(c.env.DB, body.memberIds) : parseMemberIds(row.member_ids);
    const existingPrefs = { ...DEFAULT_PUSH_PREFS, ...JSON.parse(row.prefs || '{}') };
    const prefs = body.prefs !== undefined ? { ...existingPrefs, ...body.prefs } : existingPrefs;
    if (nativeEndpoint(row.endpoint)) prefs.eventReminders = false; // local scheduling owns event reminders
    const deviceName = body.deviceName ?? row.device_name;

    await c.env.DB.prepare('UPDATE push_subscriptions SET device_name = ?, member_ids = ?, prefs = ? WHERE id = ?')
      .bind(deviceName, JSON.stringify(memberIds), JSON.stringify(prefs), id)
      .run();
    const updated = await c.env.DB.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(id).first<PushSubRow>();
    return c.json(toApi(updated!), 200);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/push/subscriptions/{id}',
    tags: ['Push'],
    summary: 'Turn off push notifications for this device',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      403: { description: 'forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const row = await c.env.DB.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(id).first<PushSubRow>();
    if (!row) return c.json({ error: 'not found' }, 404);
    if (!(await ownsOrAdmin(c, row))) return c.json({ error: 'forbidden' }, 403);
    await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(id).run();
    return c.json({ ok: true }, 200);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/push/test/{id}',
    tags: ['Push'],
    summary: 'Send a test notification to this device',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      403: { description: 'forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const row = await c.env.DB.prepare('SELECT * FROM push_subscriptions WHERE id = ?').bind(id).first<PushSubRow>();
    if (!row) return c.json({ error: 'not found' }, 404);
    if (!(await ownsOrAdmin(c, row))) return c.json({ error: 'forbidden' }, 403);
    const { t } = await wordsFor(c); // the screen asking for the test is this device's
    const result = await sendPush(c.env, c.env.DB, row, { title: t('Notifications are on 🎉'), body: t('This device will get the reminders you picked in Settings.'), url: '/' });
    if (result.ok) await c.env.DB.prepare('UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?').bind(new Date().toISOString(), id).run();
    else if (result.gone) await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ? AND auth = ?').bind(id, row.auth).run();
    return c.json({ ok: result.ok }, 200);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/notify', middleware: [people('body:memberIds')] as const,
    tags: ['Push'],
    summary: 'Send a custom message to devices following the given members (or all devices)',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: NotifyInputSchema } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean(), sent: z.number() }) } } },
      403: { description: 'family messages are turned off (settings.features.messages)', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const body = c.req.valid('json');
    if (!(await readFeatures(c.env.DB)).messages) return c.json({ error: 'Family messages are turned off in Settings → General → Features' }, 403);
    // The MCP server calls this route in-process and tags itself; anything else is the REST API.
    const source = c.req.header('X-Kinwall-Source') === 'mcp' ? 'mcp' : 'api';
    await recordNotification(c.env.DB, { kind: 'message', title: body.title, body: body.body, url: body.url, memberIds: body.memberIds, source });
    const sent = await pushToMembers(c.env, body.memberIds, { title: body.title, body: body.body, url: body.url });
    return c.json({ ok: true, sent }, 200);
  },
);

// Who sees which feed rows, on top of medicationFeedFilter. Parents' devices and keys: everything
// but other people's privacy notes. A kid's own device (deviceOwner): rows for the whole family or
// for them, never the household "Today" summary (it lists grown-ups' plans too; their own comes by
// push) and never a parent-facing "hasn't been marked yet" medicine note, even about them. A wall
// screen (shared or legacy display): the family feed, minus those medicine notes and messages meant
// only for grown-ups. Privacy notes (kind 'privacy': a device now belongs to someone, their private
// journal changed) show only on that person's own devices (ownDevice): they're how that person
// finds out. Everyone else's record of them is Settings → Access → Security activity.
// The medicine notes' text is sealed (notify.ts openNote), so "hasn't been marked yet" is told apart
// after opening (hideLate), not in SQL.
const PRIVACY_MINE = " AND (kind != 'privacy' OR EXISTS (SELECT 1 FROM json_each(member_ids) WHERE value = ?))";
// Not your own change (a list update you made, a poll you asked): not from this device, nor from
// another of your own (notify.ts recordNotification `by`).
const NOT_MINE = ' AND (by_key IS NULL OR by_key != ?) AND (by_member IS NULL OR by_member != ?)';
// A note that a device now belongs to someone is security activity, for grown-ups: a kid's device
// leaves it out (it's the privacy note without a link, notify.ts recordDeviceOwner) but keeps the
// ones about its kid's own journal. A wall screen is nobody's, so it gets no privacy notes at all.
async function feedFilter(c: Parameters<typeof deviceOwner>[0]): Promise<{ sql: string; binds: string[]; hideLate: boolean }> {
  const key = await requestKey(c);
  const mine = (await ownDevice(c)) ?? '';
  const self = [key?.id ?? '', mine];
  if (key?.scope !== 'display') return { sql: `${PRIVACY_MINE}${NOT_MINE}`, binds: [mine, ...self], hideLate: false };
  const kid = await deviceOwner(c);
  // A helper's own device (family.ts): rows naming them or a kid they look after, never the family's,
  // and chore notes only about their own chores (a kid's chore is the kid's, as with pushes: notify.ts subMatch).
  const helper = kid ? await c.env.DB.prepare('SELECT looks_after FROM members WHERE id = ? AND helper = 1').bind(kid).first<{ looks_after: string }>() : null;
  if (kid && helper) return { sql: ` AND EXISTS (SELECT 1 FROM json_each(member_ids) WHERE value = ? OR (kind != 'chore' AND value IN (SELECT value FROM json_each(?)))) AND kind != 'summary' AND NOT (kind = 'privacy' AND url IS NULL)${PRIVACY_MINE}${NOT_MINE}`, binds: [kid, helper.looks_after, mine, ...self], hideLate: true };
  if (kid) return { sql: ` AND (json_array_length(member_ids) = 0 OR EXISTS (SELECT 1 FROM json_each(member_ids) WHERE value = ?)) AND kind != 'summary' AND NOT (kind = 'privacy' AND url IS NULL)${PRIVACY_MINE}${NOT_MINE}`, binds: [kid, mine, ...self], hideLate: true };
  const grownUpsOnly = "kind = 'message' AND json_array_length(member_ids) > 0 AND NOT EXISTS (SELECT 1 FROM json_each(member_ids) j JOIN members m ON m.id = j.value WHERE m.grown_up = 0)";
  return { sql: ` AND NOT (${grownUpsOnly})${PRIVACY_MINE}${NOT_MINE}`, binds: [mine, ...self], hideLate: true };
}

type NotificationRow = { id: string; at: string; kind: string; title: string; body: string | null; url: string | null; member_ids: string; source: string | null };

pushRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/notifications',
    tags: ['Push'],
    summary: 'The in-app notification feed, newest first: every reminder, summary, nudge, list update and message sent (kept 90 days)',
    security: [{ Bearer: [] }],
    request: {
      query: z.object({
        limit: z.coerce.number().int().min(1).max(200).optional().openapi({ description: 'Default 50.' }),
        before: z.string().optional().openapi({ description: 'ISO time: only notifications older than this (paging).' }),
      }),
    },
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(NotificationSchema) } } } },
  }),
  async (c) => {
    const { limit = 50, before } = c.req.valid('query');
    // Medicine rows only for parents, shared walls (no refill to-dos) and that person's own devices (routes/medications.ts).
    const meds = await medicationFeedFilter(c);
    const who = await feedFilter(c);
    const features = await readFeatures(c.env.DB);
    // A feature that's off takes its notes with it; village notes are only ever for parents' devices (village.ts),
    // never a connected app: they carry other families' event titles and comments.
    const gone = [!features.polls && 'poll', !features.outings && 'outing', (!features.village || (await requestKey(c))?.scope === 'display' || (await isConnectedApp(c))) && 'village'].filter((k): k is string => !!k);
    if (gone.length) { who.sql += ` AND kind NOT IN (${gone.map(() => '?').join(', ')})`; who.binds.push(...gone); }
    // A group waiting on the block question keeps its news out of the list; the question itself stays (village.ts).
    who.sql += " AND NOT (kind = 'village' AND village_group IN (SELECT group_id FROM village_group_blocks WHERE choice IS NULL) AND NOT EXISTS (SELECT 1 FROM village_group_blocks b WHERE b.group_id = notifications.village_group AND b.family = notifications.village_origin))";
    // Newest first by day, then by insertion order: a medicine note's stored `at` is only its day.
    // Rows hidden after opening (hideLate) are made up from the next batch, so a page stays full.
    // ponytail: `before` compares stored times, so paging can repeat a medicine note at a day's edge; cursor by rowid if that matters.
    const results: NotificationRow[] = [];
    for (let offset = 0; results.length < limit; offset += limit) {
      const batch = (await c.env.DB.prepare(`SELECT * FROM notifications WHERE at < ?${meds.sql}${who.sql} ORDER BY substr(at, 1, 10) DESC, rowid DESC LIMIT ? OFFSET ?`)
        .bind(before ?? '9999', ...meds.binds, ...who.binds, limit, offset)
        .all<NotificationRow>()).results;
      for (const r of batch) {
        const { late, refill, ...n } = await openNote(c.env, r);
        const med = n.kind === 'medication';
        if (med && who.hideLate && (late || n.title.endsWith(MED_LATE))) continue;
        if (med && meds.wall && (refill || n.title.startsWith(MED_REFILL))) continue;
        results.push(n);
      }
      if (batch.length < limit) break;
    }
    results.splice(limit);
    const rm = await remover(c);
    return c.json(
      results.map((r) => ({ id: r.id, at: r.at, kind: r.kind as z.infer<typeof NotificationSchema>['kind'], title: r.title, body: r.body, url: r.url, memberIds: parseMemberIds(r.member_ids), source: r.source, removable: mayRemove(rm, r.kind, parseMemberIds(r.member_ids), r.at) })),
      200,
    );
  },
);

// Clearing the feed is household-wide (there's one copy), so admin-only; displays keep their
// per-device read state. Privacy notes (kind 'privacy': whose device something is, who is a
// grown-up, private journal changes) are removed only by the person they're about, from a device
// that was already theirs before the note was written (ownDevice, and theirsSince), so another
// parent can't clear one before it's seen: not from their own device, and not by saying a device
// is that person's (any full-access device may: PUT /api/me/owner), which is what the note is
// about. Dismissing loses nothing: the same change is in Security activity
// (routes/security-events.ts), which can't be cleared.
const OWNER_SETTLED_MS = 60_000;
/** The time from which a privacy note may be removed with this request's key: a minute after the
 * sign-in became its owner's (a passkey's sessions and an app sign-in's keys go by the passkey and
 * the grant; without owner_since, since it was made). A claim and its note are written together,
 * whichever comes first, so the minute keeps every note about the claim itself out of reach. */
async function theirsSince(c: Parameters<typeof ownDevice>[0]): Promise<string> {
  const row = await c.env.DB.prepare(
    `SELECT coalesce(p.owner_since, p.created_at, g.owner_since, g.created_at, k.owner_since, k.created_at) AS since
       FROM api_keys k LEFT JOIN passkeys p ON p.id = k.passkey_id LEFT JOIN oauth_grants g ON g.id = k.oauth_grant_id WHERE k.id = ?`,
  ).bind((await requestKey(c))?.id ?? '').first<{ since: string }>();
  return row ? new Date(Date.parse(row.since) + OWNER_SETTLED_MS).toISOString() : '9999';
}
/** What this request's key may remove, worked out once (the feed can have many rows). */
type Remover = { admin: boolean; mine: string | null; since: string };
async function remover(c: Parameters<typeof ownDevice>[0]): Promise<Remover> {
  const mine = await ownDevice(c);
  return { admin: (await resolveKey(c))?.scope === 'admin', mine, since: mine ? await theirsSince(c) : '9999' };
}
/** The one rule for removing a note, shared by the feed's `removable` flag and DELETE /api/notifications/{id}. */
function mayRemove(r: Remover, kind: string, memberIds: string[], at: string): boolean {
  return kind === 'privacy' ? !!r.mine && memberIds.includes(r.mine) && at >= r.since : r.admin;
}

pushRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/notifications',
    tags: ['Push'],
    summary: "Clear the in-app notification feed (admin only); privacy notes only when they're about this device's owner and it was already theirs before the note",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.literal(true), deleted: z.number() }) } } }, 403: { description: 'not admin', content: { 'application/json': { schema: ErrorSchema } } } },
  }),
  async (c) => {
    const resolved = await resolveKey(c);
    if (resolved?.scope !== 'admin') return c.json({ error: 'Admin key required' }, 403);
    const r = await c.env.DB.prepare(`DELETE FROM notifications WHERE (kind != 'privacy' OR at >= ?)${PRIVACY_MINE}`).bind(await theirsSince(c), (await ownDevice(c)) ?? '').run();
    return c.json({ ok: true as const, deleted: r.meta?.changes ?? 0 }, 200);
  },
);

pushRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/notifications/{id}',
    tags: ['Push'],
    summary: "Remove one notification from the feed (admin only; a privacy note only from a device of the person it's about that was already theirs before the note)",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } }, 403: { description: 'not admin', content: { 'application/json': { schema: ErrorSchema } } }, 404: { description: 'no such notification', content: { 'application/json': { schema: ErrorSchema } } } },
  }),
  async (c) => {
    const rm = await remover(c);
    if (!rm.admin && !rm.mine) return c.json({ error: 'Admin key required' }, 403);
    const id = c.req.valid('param').id;
    const row = await c.env.DB.prepare('SELECT kind, member_ids, at FROM notifications WHERE id = ?').bind(id).first<{ kind: string; member_ids: string; at: string }>();
    if (!row) return c.json({ error: 'Not found' }, 404);
    if (!mayRemove(rm, row.kind, parseMemberIds(row.member_ids), row.at)) {
      return c.json({ error: row.kind === 'privacy' ? 'Only the person this note is about can remove it, from a device that was already theirs.' : 'Admin key required' }, 403);
    }
    await c.env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(id).run();
    return c.json({ ok: true as const }, 200);
  },
);
