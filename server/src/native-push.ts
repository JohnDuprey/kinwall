import { activityContent, alertContent, alertDestination, envelope, generic, neutralActivity, type Envelope } from './phone-seal.ts';
import { decrypt, unseal } from './crypto.ts';
import { sha256Hex } from './auth.ts';
import { apnsConfigured, sendAlert, sendBackground, sendLiveActivity, type ApnsEnv } from './apns.ts';
import { storedPublicUrl } from './providers/config.ts';
import { gatewayForToken, sendGateway, type GatewayKind, type PushGatewayEnv } from './push-gateway.ts';

export type NativeAlert = { title: string; body: string; url?: string; tag?: string };
/** `undeliverable`: nothing was sent and retrying can't help: the token has no usable push gateway
 * credential (its enrollment failed or it expired). The device must register again.
 * `uncertain`: the transport may have accepted the push even though no confirmation came back. */
export type NativePushResult = { ok: boolean; gone: boolean; undeliverable?: true; refused?: true; uncertain?: true };
export type NativePushRequest =
  | { type: 'sealed-alert' | 'sealed-background'; token: string; sealed: Envelope }
  | { type: 'sealed-liveactivity'; token: string; aps: Record<string, unknown>; priority: 5 | 10 }
  | { type: 'background'; token: string }
  | { type: 'alert'; token: string; payload: NativeAlert; generic?: true }
  | { type: 'liveactivity'; token: string; aps: Record<string, unknown>; priority: 5 | 10 };

export type NativePushEnv = ApnsEnv &
  PushGatewayEnv & {
    PUBLIC_URL?: string;
    /** Trusted host adapter, above Apple signing. A gateway adapter must resolve a scoped device
     * registration before sending; this hook does not itself authorize tokens or enable a gateway.
     * `ok` means provider acceptance; `gone` must mean a retired destination, never an outage. */
    NATIVE_PUSH_SEND?: (request: NativePushRequest) => Promise<NativePushResult>;
  };

/** Delivery capability, not a device-delivery health check. */
export async function nativePushConfigured(env: NativePushEnv): Promise<boolean> {
  if (env.NATIVE_PUSH_SEND || apnsConfigured(env)) return true;
  if (!env.DB) return false;
  const now = Date.now();
  return !!(await env.DB.prepare(
    "SELECT 1 FROM push_subscriptions WHERE endpoint LIKE 'apns:%' AND gateway_credential LIKE 'v1:%' AND gateway_expires_at>? UNION ALL SELECT 1 FROM live_activity_tokens WHERE gateway_credential LIKE 'v1:%' AND gateway_expires_at>? LIMIT 1",
  )
    .bind(now, now)
    .first());
}

export async function nativePushStatus(
  env: NativePushEnv,
  token: string,
  kind: GatewayKind,
): Promise<{
  push: boolean;
  delivery: 'direct' | 'gateway' | 'unavailable';
  gatewayExpiresAt?: number;
}> {
  if (env.NATIVE_PUSH_SEND || apnsConfigured(env)) return { push: true, delivery: 'direct' };
  const gateway = await gatewayForToken(env, token, kind);
  return gateway ? { push: true, delivery: 'gateway', gatewayExpiresAt: gateway.expiresAt } : { push: false, delivery: 'unavailable' };
}

export const nativePushReady = async (env: NativePushEnv, token: string, kind: GatewayKind): Promise<boolean> =>
  (await nativePushStatus(env, token, kind)).push;

async function deliver(env: NativePushEnv, request: NativePushRequest, fixed = false): Promise<NativePushResult> {
  if (env.NATIVE_PUSH_SEND)
    return env.NATIVE_PUSH_SEND(fixed && request.type === 'alert' ? { ...request, generic: true } : request);
  if (!apnsConfigured(env)) return sendGateway(env, request, fixed);
  switch (request.type) {
    case 'alert':
      return sendAlert(fixed ? { ...env, PUBLIC_URL: undefined } : env, request.token, request.payload);
    case 'sealed-alert':
      return sendAlert(env, request.token, generic, request.sealed);
    case 'background':
    case 'sealed-background': {
      const publicUrl = env.PUBLIC_URL || (env.DB ? await storedPublicUrl(env.DB) : undefined);
      return sendBackground({ ...env, PUBLIC_URL: publicUrl }, request.token, 'sealed' in request ? request.sealed : undefined);
    }
    default:
      return sendLiveActivity(env, request.token, request.aps, request.priority);
  }
}

const failed = { ok: false, gone: false };
async function protectedPush(env: NativePushEnv, token: string, type: 'sealed-alert' | 'sealed-background', sealed: Envelope | null) {
  if (sealed) {
    const result = await deliver(env, { type, token, sealed });
    if (!result.refused) return result;
  }
  return deliver(env, { type: 'alert', token, payload: generic }, true);
}

export async function sendNativeAlert(
  env: NativePushEnv,
  token: string,
  payload: NativeAlert,
  messageId?: string,
  expectedId?: string,
): Promise<NativePushResult> {
  const url = payload.url && /^\/(?!\/)/.test(payload.url) && !/[\\\u0000-\u001f]/.test(payload.url) ? payload.url : '/';
  try {
    const dest = await alertDestination(env, token);
    if (expectedId && dest?.id !== expectedId) return failed;
    if (dest?.phone_key != null)
      return await protectedPush(env, token, 'sealed-alert', await envelope(env, dest, alertContent({ ...payload, url, messageId })));
    return await deliver(env, { type: 'alert', token, payload: { ...payload, url } });
  } catch {
    return failed;
  }
}

export async function sendNativeLiveActivity(
  env: NativePushEnv,
  token: string,
  aps: Record<string, unknown>,
  priority: 5 | 10 = 10,
  rowId?: string,
  /** The card's attributes, for an update or end: sealed for a phone with a key, sent to no one else. */
  card?: Record<string, unknown>,
  requireSealing = false,
): Promise<NativePushResult> {
  try {
    // Pre-upgrade tokens have no fingerprint. Scheduled sends always supply their row ID.
    const dest = await env.DB?.prepare(
      `SELECT l.device AS id,l.token,l.phone_hash,
      (SELECT phone_key FROM live_activity_tokens WHERE device=l.device AND phone_key IS NOT NULL LIMIT 1) AS phone_key,
      p.id AS sub,p.auth,p.phone_key AS alert_key FROM live_activity_tokens l
      LEFT JOIN push_subscriptions p ON p.endpoint LIKE 'apns:%' AND (p.api_key_id=l.api_key_id OR p.oauth_grant_id=l.oauth_grant_id)
      WHERE l.${rowId ? 'id' : 'phone_hash'}=?`,
    )
      .bind(rowId ?? (await sha256Hex(token)))
      .first<{
        id: string;
        token: string;
        phone_hash: string | null;
        phone_key: string | null;
        sub: string;
        auth: string;
        alert_key: string | null;
      }>();
    if (rowId) {
      if (!dest) return failed;
      // A pre-sealing server can rotate a legacy token without updating its fingerprint.
      // Use the stored token for legacy rows, including when a queued send has the old hash.
      if (dest.phone_key != null && dest.phone_hash) {
        if (dest.phone_hash !== await sha256Hex(token)) return failed;
      } else if (token !== await unseal(env, dest.token, `live-activity-token:${rowId}`)) return failed;
    }
    if (dest?.phone_key != null) {
      const sealed = await envelope(env, dest, activityContent(aps, card));
      if (sealed) {
        const result = await deliver(env, { type: 'sealed-liveactivity', token, priority, aps: neutralActivity(aps, sealed) });
        if (!result.refused) return result;
      }
      if (requireSealing) return failed;
      aps = neutralActivity(aps, null);
    } else if (requireSealing) {
      return failed;
    } else if (dest?.alert_key != null && aps.event === 'start') {
      // The ordinary medicine reminder already goes to this phone's alert token.
      if ((aps.attributes as { kind?: string })?.kind === 'medication') return { ok: true, gone: false };
      const alert = aps.alert as Partial<NativeAlert> | undefined;
      const alertToken = await decrypt(env, dest.auth, dest.sub);
      const sealed = await envelope(
        env,
        { id: dest.sub, phone_key: dest.alert_key },
        alertContent({ title: alert?.title ?? generic.title, body: alert?.body ?? generic.body }),
      );
      const result = await protectedPush(env, alertToken, 'sealed-alert', sealed);
      // An outage may have already delivered the alert. Only a definitively unreachable
      // alert destination falls back to a neutral message on the ActivityKit token.
      if (!result.gone && !result.undeliverable) return result;
      aps = neutralActivity(aps, null);
    }
    return await deliver(env, { type: 'liveactivity', token, aps, priority });
  } catch {
    return { ...failed, uncertain: true };
  }
}

export async function sendNativeBackground(env: NativePushEnv, token: string, expectedId?: string): Promise<NativePushResult> {
  try {
    const dest = await alertDestination(env, token);
    if (expectedId && dest?.id !== expectedId) return failed;
    if (dest?.phone_key != null)
      return await protectedPush(env, token, 'sealed-background', await envelope(env, dest, { type: 'routine-sync' }));
    return await deliver(env, { type: 'background', token });
  } catch {
    return failed;
  }
}
