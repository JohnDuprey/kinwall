import { PhoneKey, registration } from '../phone-seal.ts';
import { isConnectedApp } from '../auth.ts';
// The iPhone app registers its Live Activity push tokens here (kinwall-mobile), so the notify tick
// can start a leave-by / start-prep Live Activity while the app is closed and end it on time
// (notify.ts runLiveActivities, apns.ts). Tokens are kept per device: the key making the request,
// or for the app's own sign-in, its OAuth grant (whose access keys rotate hourly). Revoking either
// deletes them.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { requestKey, sha256Hex } from '../auth.ts';
import { encrypt, seal, unseal } from '../crypto.ts';
import { nativePushStatus } from '../native-push.ts';
import { GatewayInput, gatewayAad, verifyGateway } from '../push-gateway.ts';
import { ErrorSchema, NativePushStatusSchema } from '../schemas.ts';
import type { Env } from '../env.ts';
import type { Context } from 'hono';

export const liveActivitiesRoutes = createRouter();

const TokenSchema = z
  .object({
    kind: z.enum(['start', 'update']).openapi({ description: "'start': the app's push-to-start token (iOS 17.2+); 'update': one running activity's token" }),
    token: z.string().regex(/^[0-9a-f]{16,400}$/i).openapi({ description: 'The APNs token, hex. Never returned or logged' }),
    activity: z.string().min(1).max(300).optional().openapi({ description: "An update token's activity, as the app names it: 'leaveBy:<event id>@<start>'" }),
    endsAt: z.string().datetime({ offset: true }).optional().openapi({ description: "An update token's activity: when the server should end it" }),
    preferences: z.object({ events: z.boolean().default(false), leaveBy: z.boolean().default(true), medications: z.boolean().default(false), medicationNames: z.boolean().default(false), kidDoses: z.boolean().default(false), medicationPerPerson: z.boolean().optional() }).strict().optional().openapi({ description: 'Start token only: per-device capabilities and opt-ins. events enables scheduling of personally followed events; old registrations default off. kidDoses requires a parent device. medicationPerPerson opts into separate medicine activities on a phone with a Live Activity key.' }),
    encryption: PhoneKey.nullable().optional(),
    gateway: GatewayInput.nullable().optional(),
  })
  .strict()
  .openapi('LiveActivityToken');

// Bound storage to one push-to-start token and room for multiple running activities.
// iOS enforces its own, variable capacity.
const MAX_TOKENS_PER_DEVICE = 8;

const aad = (id: string) => `live-activity-token:${id}`;

/** The device a request speaks for: its key, or its OAuth grant. Null for ADMIN_API_KEY. */
async function device(c: Context<{ Bindings: Env }>): Promise<{ device: string; keyId: string | null; grantId: string | null } | null> {
  const me = await requestKey(c);
  if (!me?.id) return null;
  if (me.kind === 'oauth') {
    const grant = (await c.env.DB.prepare('SELECT oauth_grant_id FROM api_keys WHERE id = ?').bind(me.id).first<{ oauth_grant_id: string | null }>())?.oauth_grant_id;
    if (grant) return { device: `grant:${grant}`, keyId: null, grantId: grant };
  }
  return { device: `key:${me.id}`, keyId: me.id, grantId: null };
}

liveActivitiesRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/live-activities/tokens',
    tags: ['Push'],
    summary: "Register the iPhone app's Live Activity push token for this device (replaces the last one of that kind and activity; a device keeps its 8 newest)",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: TokenSchema } } } },
    responses: {
      200: { description: 'ok; `push` reports native delivery readiness for this token; not confirmation of device delivery', content: { 'application/json': { schema: NativePushStatusSchema } } },
      403: { description: 'token belongs to another sign-in, or activity preferences are forbidden', content: { 'application/json': { schema: ErrorSchema } } },
      400: { description: 'invalid, or not a device key', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const body = c.req.valid('json');
    if ((body.kind === 'update') !== !!body.activity) return c.json({ error: 'an update token needs its activity; a start token has none' }, 400);
    if (body.preferences && body.kind !== 'start') return c.json({ error: 'preferences belong to a start token' }, 400);
    if (body.preferences?.medications && await isConnectedApp(c)) return c.json({ error: 'Medicine activities are for the family’s own devices' }, 403);
    if (body.preferences?.kidDoses && (await requestKey(c))?.scope !== 'admin') return c.json({ error: 'Only parent devices can show kids’ medicine activities' }, 403);
    const d = await device(c);
    if (!d) return c.json({ error: 'register from a device key' }, 400);
    const token = body.token.toLowerCase();
    const kind = body.kind === 'start' ? 'liveactivity-start' : 'liveactivity-update';
    const gatewayExpiry = body.gateway ? await verifyGateway(c.env, body.gateway.credential, token, kind) : null;
    if (body.gateway && !gatewayExpiry) return c.json({ error: 'Push gateway registration could not be verified' }, 400);
    const existing = await c.env.DB.prepare('SELECT id,phone_key,gateway_token_hash,gateway_credential,gateway_expires_at FROM live_activity_tokens WHERE device=? AND kind=? AND activity=?')
      .bind(d.device, body.kind, body.activity ?? '').first<{ id: string; phone_key: string | null; gateway_token_hash: string | null; gateway_credential: string | null; gateway_expires_at: number | null }>();
    const activity = body.activity ?? '';
    // Concurrent first registrations must share the ID used to encrypt their token and credential.
    const id = existing?.id ?? `activity:${await sha256Hex(JSON.stringify([d.device, body.kind, activity]))}`;
    const fingerprint = await sha256Hex(token);
    const phone = await registration(c.env, d.device, body.encryption, existing?.phone_key);
    if (!phone) return c.json({ error: 'Invalid public key' }, 400);
    const keepGateway = body.gateway === undefined && existing?.gateway_token_hash === fingerprint;
    const gatewayCredential = body.gateway ? await encrypt(c.env, body.gateway.credential, gatewayAad(id)) : keepGateway ? existing.gateway_credential : null;
    const gatewayExpiresAt = body.gateway ? gatewayExpiry : keepGateway ? existing.gateway_expires_at : null;
    const ciphertext = await seal(c.env, token, aad(id));
    const db = c.env.DB;
    const announced = body.encryption !== undefined;
    const deviceKey = '(SELECT phone_key FROM live_activity_tokens WHERE device=? AND phone_key IS NOT NULL LIMIT 1)';
    const gatewayUpdate = ['gateway_credential', 'gateway_expires_at', 'gateway_token_hash'].map(column =>
      body.gateway === undefined
        ? `${column}=CASE WHEN id=excluded.id AND gateway_token_hash=excluded.phone_hash THEN ${column} ELSE excluded.${column} END`
        : `${column}=excluded.${column}`,
    ).join(',');
    const write = db.prepare(
      `INSERT INTO live_activity_tokens (id, phone_key, phone_hash, device, api_key_id, oauth_grant_id, kind, activity, token, ends_at, created_at,gateway_credential,gateway_expires_at,gateway_token_hash,preferences,state_hash)
        SELECT ?,CASE WHEN ? THEN ? ELSE ${deviceKey} END,?,?,?,?,?,?,?,?,?,?,?,?,?,?
        WHERE NOT EXISTS (
          SELECT 1 FROM live_activity_tokens WHERE phone_hash=? AND device<>? AND phone_key IS NOT NULL
        )
        ON CONFLICT(device, kind, activity) DO UPDATE SET phone_key=excluded.phone_key,phone_hash=excluded.phone_hash,id=excluded.id,
        token=excluded.token,ends_at=excluded.ends_at,created_at=excluded.created_at,${gatewayUpdate},
        generation=generation+CASE WHEN COALESCE(json_extract(preferences,'$.medications'),0)<>COALESCE(json_extract(excluded.preferences,'$.medications'),0)
          OR COALESCE(json_extract(preferences,'$.medicationNames'),0)<>COALESCE(json_extract(excluded.preferences,'$.medicationNames'),0)
          OR COALESCE(json_extract(preferences,'$.kidDoses'),0)<>COALESCE(json_extract(excluded.preferences,'$.kidDoses'),0) THEN 1 ELSE 0 END,
        preferences=excluded.preferences,state_hash=''
        RETURNING id`,
    ).bind(id, Number(announced), phone.value, d.device, fingerprint, d.device, d.keyId, d.grantId,
      body.kind, activity, ciphertext, body.endsAt ?? null, new Date().toISOString(), gatewayCredential,
      gatewayExpiresAt, gatewayCredential ? fingerprint : null, JSON.stringify(body.preferences ?? {}), '',
      fingerprint, d.device);
    // Only a successful upsert may change sibling tokens. The freshly sealed token is unique
    // to this write, so a refused registration cannot match a row from a different request.
    const saved = 'EXISTS (SELECT 1 FROM live_activity_tokens WHERE id=? AND token=?)';
    const cleanup = [];
    if (announced) cleanup.push(db.prepare(`UPDATE live_activity_tokens SET phone_key=? WHERE device=? AND id<>? AND ${saved}`)
      .bind(phone.value, d.device, id, id, ciphertext));
    if (body.kind === 'start' || body.encryption) {
      cleanup.push(db.prepare(`DELETE FROM live_activity_tokens WHERE phone_hash=? AND device<>? AND kind=? AND phone_key IS NULL AND ${saved}`)
        .bind(fingerprint, d.device, body.kind, id, ciphertext));
    }
    if (body.kind === 'start') {
      // Rows from before the fingerprint migration still need a token comparison.
      const { results: others } = await db.prepare("SELECT id,token FROM live_activity_tokens WHERE kind='start' AND device<>? AND phone_hash IS NULL AND phone_key IS NULL")
        .bind(d.device).all<{ id: string; token: string }>();
      for (const row of others) {
        if (await unseal(c.env, row.token, aad(row.id)).catch(() => '') === token) {
          cleanup.push(db.prepare(`DELETE FROM live_activity_tokens WHERE id=? AND token=? AND phone_hash IS NULL AND phone_key IS NULL AND ${saved}`)
            .bind(row.id, row.token, id, ciphertext));
        }
      }
    }
    cleanup.push(db.prepare(`DELETE FROM live_activity_tokens WHERE device=? AND id NOT IN (
      SELECT id FROM live_activity_tokens WHERE device=? ORDER BY created_at DESC, rowid DESC LIMIT ?
    ) AND ${saved}`).bind(d.device, d.device, MAX_TOKENS_PER_DEVICE, id, ciphertext));
    const [result] = await db.batch([write, ...cleanup]);
    if (!result.results.length) return c.json({ error: 'Different device' }, 403);
    return c.json({ ...phone.reply, ...await nativePushStatus(c.env, token, kind) }, 200);
  },
);

liveActivitiesRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/live-activities/tokens',
    tags: ['Push'],
    summary: "Forget this device's Live Activity token: an activity that ended, or (no activity) the push-to-start token",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: z.object({ activity: z.string().min(1).max(300).optional() }).strict() } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      400: { description: 'not a device key', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { activity } = c.req.valid('json');
    const d = await device(c);
    if (!d) return c.json({ error: 'register from a device key' }, 400);
    if (!activity) await c.env.DB.prepare("UPDATE live_activity_tokens SET preferences=json_set(preferences,'$.endRequested',json('true')) WHERE device=? AND kind='update' AND (activity LIKE 'medication:%' OR activity LIKE 'event:%')").bind(d.device).run();
    const remove = c.env.DB.prepare('DELETE FROM live_activity_tokens WHERE device = ? AND kind = ? AND activity = ?')
      .bind(d.device, activity ? 'update' : 'start', activity ?? '');
    if (activity?.startsWith('medication:')) {
      await c.env.DB.batch([remove, c.env.DB.prepare('DELETE FROM medicine_activity_starts WHERE device=? AND activity=?')
        .bind(d.device,activity)]);
    } else {
      await remove.run();
    }
    return c.json({ ok: true }, 200);
  },
);
