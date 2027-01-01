import { z } from 'zod';
import { bytesToBase64, seal, unseal, type EncryptionEnv } from './crypto.ts';
import { encryptPushPayload } from './webpush.ts';
import { fcmOrigin } from './fcm.ts';
import { sha256Hex } from './auth.ts';
import type { PushGatewayEnv } from './push-gateway.ts';

const encode = (bytes: Uint8Array) => bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const decode = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const binary = (n: number) =>
  z
    .string()
    .length(Math.ceil((n * 4) / 3))
    .regex(/^[\w-]+$/)
    .refine((s) => {
      try {
        return encode(decode(s)) === s;
      } catch {
        return false;
      }
    });
export const PhoneKey = z.object({ v: z.literal(1), k: binary(8), auth: binary(16), p256dh: binary(65) }).strict();
type Key = z.infer<typeof PhoneKey>;
export type Envelope = { v: 1; k: string; c: string };
export const generic = { title: 'New notification', body: 'Open Kinwall to read it.' };
const aad = (id: string) => 'phone-key:' + id;

export async function registration(env: EncryptionEnv, id: string, input: Key | null | undefined, previous?: string | null) {
  if (input === undefined) return { value: previous ?? null, reply: {} };
  if (!input) return { value: null, reply: { encryptionKeyId: null } };
  try {
    await crypto.subtle.importKey('raw', decode(input.p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch {
    return null;
  }
  const json = JSON.stringify(input);
  const same = previous && (await unseal(env, previous, aad(id)).catch(() => null)) === json;
  return { value: same ? previous : await seal(env, json, aad(id)), reply: { encryptionKeyId: input.k } };
}

export type Destination = { id: string; phone_key: string | null };
export async function alertDestination(env: PushGatewayEnv, token: string, prefix = 'apns') {
  return env.DB?.prepare('SELECT id,phone_key FROM push_subscriptions WHERE endpoint=?')
    .bind(prefix + ':' + (await sha256Hex(token)))
    .first<Destination>();
}

const length = (s: string) => new TextEncoder().encode(s).length;
function clip(s: string, limit: number) {
  if (s.length <= limit && length(s) <= limit) return s;
  let result = '',
    size = 3;
  for (const char of s) {
    size += length(char);
    if (size > limit) break;
    result += char;
  }
  return result + '…';
}

/** What an iPhone with a key gets sealed for a Live Activity. Apple keeps a card's attributes fixed
 * at their neutral values and the phone can't save them while drawing, so every start, update and end
 * carries them. The alert is left out: the phone never reads it. */
export function activityContent(aps: Record<string, unknown>, card?: Record<string, unknown>) {
  const { alert: _, ...rest } = aps;
  const attributes = aps.attributes ?? card;
  return { type: 'liveactivity', aps: { ...rest, ...(attributes ? { attributes } : {}) } };
}

type Names = Record<string, unknown>;
// Only what people read is cut; ids, which the phone matches cards by, never are.
function clipNames(aps: Names, limit: number): Names {
  const cut = (value: unknown, ...keys: string[]) => {
    if (!value || typeof value !== 'object') return value;
    const copy = { ...(value as Names) };
    for (const key of keys) if (typeof copy[key] === 'string') copy[key] = clip(copy[key], limit);
    return copy;
  };
  const state = cut(aps['content-state'], 'title', 'detail') as Names | undefined;
  return {
    ...aps,
    ...(aps.attributes ? { attributes: cut(aps.attributes, 'name') } : {}),
    ...(state ? { 'content-state': { ...state, ...(state.event ? { event: cut(state.event, 'title', 'location') } : {}) } } : {}),
  };
}

export async function envelope(
  env: PushGatewayEnv,
  destination: Destination,
  content: Record<string, unknown>,
): Promise<Envelope | null> {
  try {
    if (!destination.phone_key?.startsWith('enc:v1:')) return null;
    const key = PhoneKey.parse(JSON.parse(await unseal(env, destination.phone_key, aad(destination.id))));
    const at = Math.floor(Date.now() / 1000);
    const server = (await fcmOrigin(env)) ?? '';
    const message = { v: 1, id: crypto.randomUUID(), at, exp: at + 3600, server, ...content };
    const limits = content.type === 'liveactivity' ? [512, 1024, 2048] : [512, 1024, 2048, 2688];
    let json = JSON.stringify(message);
    // Escaped characters and a long origin can push even capped text over the limit.
    if (content.type === 'alert' && typeof content.body === 'string' && length(json) > 2688) {
      let body = content.body;
      while (length(body) > 3 && length(json) > 2688) {
        body = clip(body, Math.max(3, Math.floor(length(body) * 0.75)));
        json = JSON.stringify({ ...message, body });
      }
    }
    if (content.type === 'liveactivity')
      for (let limit = 200; length(json) > 2048 && limit >= 25; limit /= 2)
        json = JSON.stringify({ ...message, aps: clipNames(content.aps as Names, limit) });
    const bytes = length(json);
    const target = limits.find((n) => n >= bytes);
    if (!target) return null;
    json += ' '.repeat(target - bytes);
    return { v: 1, k: key.k, c: encode(await encryptPushPayload({ ...key, endpoint: '' }, json)) };
  } catch {
    return null;
  }
}

export function alertContent(payload: { title: string; body: string; tag?: string; url?: string; messageId?: string }) {
  const { title, body, url, tag, messageId } = payload;
  return {
    type: 'alert',
    title: clip(title, 384),
    body: clip(body, 1600),
    url: url && length(url) <= 384 ? url : '/',
    tag: tag && clip(tag, 192),
    ...(messageId ? { id: messageId } : {}),
  };
}

export function neutralActivity(aps: Record<string, unknown>, sealed: Envelope | null) {
  const { event, timestamp } = aps;
  return {
    event,
    timestamp,
    'stale-date': aps['stale-date'],
    'dismissal-date': aps['dismissal-date'],
    ...(event === 'start'
      ? {
          'attributes-type': 'KinwallActivityAttributes',
          attributes: { kind: 'sealed', name: 'Kinwall', activity: crypto.randomUUID() },
          alert: generic,
        }
      : {}),
    'content-state': { title: 'Kinwall', count: 0, done: event === 'end', ...(sealed ? { sealed } : {}) },
  };
}
