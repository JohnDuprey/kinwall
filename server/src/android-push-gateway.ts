// Android capabilities are issued only after the official app proves Keystore possession and
// Play Integrity to the fixed gateway. Self-hosted servers verify scoped metadata, never proofs
// or raw FCM destinations. Apple enrollment, credentials and send endpoints are separate.
import { alertContent, alertDestination, envelope, generic } from './phone-seal.ts';
import { z } from 'zod';
import { fcmOrigin, fcmPushStatus, sendFcmAlert, type FcmEnv } from './fcm.ts';
import { decrypt } from './crypto.ts';
import { sha256Hex } from './auth.ts';
import { gatewayAad, smallJson, type PushGatewayEnv } from './push-gateway.ts';
import type { NativeAlert, NativePushResult } from './native-push.ts';

type Env = FcmEnv & PushGatewayEnv;
export const AndroidGatewayInput = z.object({ credential: z.string().regex(/^android-v1\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.[a-f0-9]{64}$/) }).strict();
const BASE = 'https://push.kinwall.family/v1/android';
const call = (env: Env, path: string, credential: string, body?: unknown, method = 'POST', fixed = false) =>
  (env.PUSH_GATEWAY_FETCH ?? fetch)(BASE + path, { method, redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { ...(fixed ? { 'X-Kinwall-Generic': '1' } : {}), Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export async function verifyAndroidGateway(env: Env, credential: string, token: string): Promise<number | null> {
  if (!AndroidGatewayInput.safeParse({ credential }).success) return null;
  // Why a phone's credential was refused, for whoever runs the server: addresses and statuses only.
  const refuse = (why: string) => { console.warn(`Android push: a phone's gateway registration wasn't accepted: ${why}`); return null; };
  try {
    const server = await fcmOrigin(env);
    if (!server) return refuse('this server has no public url: set PUBLIC_URL or the public url under calendar providers');
    const response = await call(env, '/registration/verify', credential);
    if (response.status !== 200) return refuse(`the push gateway answered ${response.status}`);
    const metadata = z.object({ server: z.string(), kind: z.literal('android-alert'), tokenHash: z.string(), expiresAt: z.number().int() }).safeParse(await smallJson(response));
    if (!metadata.success) return refuse('the push gateway sent an unexpected answer');
    const m = metadata.data, now = Date.now();
    if (m.server !== server) return refuse(`it was issued for ${m.server} but this server is ${server}`);
    if (m.tokenHash !== await sha256Hex(token)) return refuse('it was issued for another notification token');
    return m.expiresAt > now && m.expiresAt <= now + 30 * 86400000 + 300000 ? m.expiresAt : refuse('it has expired or lasts too long');
  } catch { return refuse('the push gateway could not be reached'); }
}

type Stored = { id: string; gateway_credential: string | null; gateway_expires_at: number | null; gateway_server: string | null };
async function registrationFor(env: Env, token: string) {
  if (!env.DB) return null;
  const server = await fcmOrigin(env);
  if (!server) return null;
  const row = await env.DB.prepare('SELECT id,gateway_credential,gateway_expires_at,gateway_server FROM push_subscriptions WHERE endpoint=?').bind(`fcm:${await sha256Hex(token)}`).first<Stored>();
  if (!row?.gateway_credential?.startsWith('v1:') || !row.gateway_expires_at || row.gateway_expires_at <= Date.now() || row.gateway_server !== server) return null;
  try {
    const credential = await decrypt(env, row.gateway_credential, gatewayAad(row.id));
    return AndroidGatewayInput.safeParse({ credential }).success ? { id: row.id, credential, ciphertext: row.gateway_credential, expiresAt: row.gateway_expires_at } : null;
  } catch { return null; }
}

/** Protocol support is explicit so older direct-only servers never trigger mobile enrollment.
 * Readiness covers all native alerts, including medicine/daily chores; events stay local.
 * gatewayServer is the canonical origin the app enrolls with: the gateway binds a credential to it,
 * and a family often reaches its server on another address (a LAN IP, a different port). */
export async function androidPushStatus(env: Env, token: string): Promise<{ push: boolean; delivery: 'direct' | 'gateway' | 'unavailable'; gatewayAvailable: boolean; gatewayServer: string | null; gatewayExpiresAt?: number }> {
  const gatewayServer = await fcmOrigin(env), gatewayAvailable = !!gatewayServer;
  if ((await fcmPushStatus(env)).push) return { push: true, delivery: 'direct', gatewayAvailable, gatewayServer };
  const registration = await registrationFor(env, token);
  return registration ? { push: true, delivery: 'gateway', gatewayAvailable, gatewayServer, gatewayExpiresAt: registration.expiresAt }
    : { push: false, delivery: 'unavailable', gatewayAvailable, gatewayServer };
}

export async function sendAndroidAlert(env: Env, token: string, payload: NativeAlert, messageId?:string, expectedId?:string): Promise<NativePushResult> {
  // Never fail over after a direct send: an ambiguous provider timeout may already be accepted.
  const dest=await alertDestination(env,token,'fcm');
  if(expectedId && dest?.id!==expectedId) return {ok:false,gone:false};
  const fixed=dest?.phone_key!=null;
  const safeUrl=payload.url && /^\/(?!\/)/.test(payload.url) && !/[\\\u0000-\u001f]/.test(payload.url)?payload.url:'/';
  const sealed=dest?.phone_key?await envelope(env,dest,alertContent({...payload,url:safeUrl,messageId})):null;
  if(fixed) payload=generic;
  if ((await fcmPushStatus(env)).push) {
    const result=await sendFcmAlert(env, token, payload,sealed??undefined,fixed);
    return result.refused?sendFcmAlert(env,token,generic,undefined,true):result;
  }
  const registration = await registrationFor(env, token);
  if (!registration) return { ok: false, gone: false };
  const url = fixed ? '/' : safeUrl;
  try {
    const plain={type:'android-alert',payload:{...payload,url}};
    let response=await call(env,'/send',registration.credential,sealed?{type:'sealed-android-alert',sealed}:plain,'POST',fixed && !sealed);
    if(sealed && [400,403,413,422].includes(response.status)) response=await call(env,'/send',registration.credential,plain,'POST',true);
    if (response.status === 401 || response.status === 403) {
      await env.DB!.prepare('UPDATE push_subscriptions SET gateway_credential=NULL,gateway_expires_at=NULL,gateway_fingerprint=NULL,gateway_server=NULL WHERE id=? AND gateway_credential=?').bind(registration.id, registration.ciphertext).run();
    }
    const result = z.object({ ok: z.boolean(), gone: z.boolean() }).safeParse(await smallJson(response));
    return { ok: response.status === 200 && result.success && result.data.ok && !result.data.gone, gone: response.status === 410 && result.success && result.data.gone };
  } catch { return { ok: false, gone: false }; }
}

type Revocation = { fingerprint: string; subscription_id: string; credential: string; created_at: number; attempts: number; next_at: number };
/** Trigger-backed cleanup includes subscription, paired-key and grant deletion. At most five
 * concurrent requests per tick and three attempts per retired capability, within one day; local sign-out
 * never waits on the network. Active fingerprints cancel stale renewal/transfer cleanup. */
export async function revokeAndroidGateways(env: Env, now = Date.now()): Promise<void> {
  const db = env.DB;
  if (!db) return;
  await db.prepare('DELETE FROM android_push_revocations WHERE attempts>=3 OR created_at<=?').bind(now - 86400000).run();
  const { results } = await db.prepare('SELECT * FROM android_push_revocations WHERE next_at<=? ORDER BY created_at LIMIT 5').bind(now).all<Revocation>();
  await Promise.all(results.map(async row => {
    const discard = () => db.prepare('DELETE FROM android_push_revocations WHERE fingerprint=?').bind(row.fingerprint).run();
    if (await db.prepare('SELECT 1 FROM push_subscriptions WHERE gateway_fingerprint=? AND gateway_credential IS NOT NULL').bind(row.fingerprint).first()) { await discard(); return; }
    const claimed = await db.prepare('UPDATE android_push_revocations SET attempts=attempts+1,next_at=? WHERE fingerprint=? AND attempts=? RETURNING fingerprint').bind(now + 300000, row.fingerprint, row.attempts).first();
    if (!claimed) return;
    try {
      if (!row.credential.startsWith('v1:')) { await discard(); return; }
      const credential = await decrypt(env, row.credential, gatewayAad(row.subscription_id));
      if (!AndroidGatewayInput.safeParse({ credential }).success) { await discard(); return; }
      const response = await call(env, '/registration', credential, undefined, 'DELETE');
      if (response.status === 401 || response.status === 403 || (response.status === 200 && z.object({ revoked: z.literal(true) }).safeParse(await smallJson(response)).success)) await discard();
    } catch { /* Credentials, provider text and transport exceptions must never reach logs. */ }
    if (row.attempts + 1 >= 3) await discard();
  }));
}
