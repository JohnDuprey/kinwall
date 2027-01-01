// Workers-compatible. The village (docs/using/village.md, migration 0195): families linked with each
// other to share events with groups of them. Every family is its own server, hosted or self-hosted
// alike, and servers talk to each other directly: no Kinwall service sits between them.
//
// - Finding each other: an invite carries the inviting family's address (PUBLIC_URL's origin); the
//   family using it sends its own. That address is all either side needs.
// - Linking, both ways: a parent makes an invite code (100 bits, single use, 24 hours). The other
//   family's server redeems it (POST /api/village/redeem, rate-limited) and gets a token for us,
//   handing us its own one-time invite back. Our parent then confirms, and our server redeems that
//   invite back, getting its token for them. A link is active only once both sides hold a token
//   the other issued, each after its own parent acted.
// - Tokens: random bearer secrets in village_tokens (never api_keys), hashed, one per link, scope
//   'village:deliver': they open POST /api/village/inbox and nothing else in the household.
//   Removing or blocking the family deletes it, which revokes it at once.
// - Groups live on the server of the family that made them (the hub). Members send shares, answers
//   and comments to the hub, which keeps them and passes them on to every other member; members
//   take group news only from the hub. So a group's families need only be linked with its maker.
// - Delivery: through village_outbox, retried with backoff from the background tick, so a family
//   whose server is down catches up. Every message is safe to receive twice (upserts by the sharing family's id, scoped to its group; an
//   event or answer older than the one kept is ignored).
//
// - Signatures: each family signs what it says (shares, answers, comments, called-off dates) with its
//   own Ed25519 key (village_keys, migration 0198). Families learn each other's public key when they
//   link, or ask a family's own server for it (GET /api/village/key, at its address), so a hub passes
//   messages on unchanged and can't forge or change them; anything unsigned or badly signed is refused.
//   What a family took back (an event, a comment) or changed later (a called-off date) stays that way
//   when an old message is replayed (village_seen).
//
// What's sent is only what's shared: an event's title, time, repeat rule (with the time zone it
// repeats in) and place (never its notes,
// people or anything else), each family's answer, and comments; for a shared trip, what village-trips.ts
// lists. Never members, kids, calendars or health data.
import { replyToStayLink, stayLinkWithin, StayLinkReply, StayLinkRequest } from './stay-links.ts';
import { encodeVillageInviteName, okName } from './village-invite-link.ts';
export { MAX_NAME, okName } from './village-invite-link.ts';
import { z } from '@hono/zod-openapi';
import type { Env, WaitCtx } from './env.ts';
import { hostTimezone, waitUntil } from './env.ts';
import { recountAfterRefusal } from './village-counts.ts';
import { decrypt, encrypt } from './crypto.ts';
import { isPublicHttpsUrl, outboundFetch, readCapped } from './outbound.ts';
import { publish } from './bus.ts';
import { recordNotification } from './notify.ts';
import { checkRate, rateUsed } from './ratelimit.ts';
import { familyLang, stored, words } from './i18n.ts';
import { sha256Hex } from './auth.ts';
import { isValidRrule } from './recurrence.ts';
import { DEFAULTS } from './routes/settings.ts';
import { TripMessageSchemas } from './village-trip-schemas.ts';
import { placeDeliverable } from './village-places.ts';
import { applyTrip, everyoneSees, leaveTrips, onTrip, purgeTrips, sendOwnPieces, tripRecipients, type TripShareRow } from './village-trips.ts';

// status: 'confirm' (they redeemed our invite; our parent confirms), 'waiting' (we redeemed theirs;
// their parent confirms and redeems our invite back), 'linked', 'blocked' (refused from now on).
export type LinkRow = { id: string; url: string; name: string; status: 'confirm' | 'waiting' | 'linked' | 'blocked'; their_token: string | null; reply_code: string | null; created_at: string };
export type GroupRow = { id: string; hub: string | null; name: string; color: string; emoji: string | null; families: string; category_id: string | null; calendar_id: string | null; created_at: string; nonce?: string | null };
type Family = { url: string; name: string };

const TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 16 * 1024; // a redeem answer is an address, a name and a token
export const INVITE_HOURS = 24; // a parent's invite
const REPLY_DAYS = 7;
const MAX_GROUPS_PER_FAMILY = 20; // groups one linked family can add us to
// What one family can leave on one shared event, so a hostile one can't fill the database (or every
// member's bell): comments, answers (one per occurrence), called-off dates; and how long an event runs.
const MAX_COMMENTS = 200;
const MAX_ANSWERS = 1000;
const MAX_CANCELLED = 1000;
const MAX_EVENT_DAYS = 366; // the invite back waits this long for the other parent to confirm
export const TOKEN_SCOPE = 'village:deliver';
const now = () => new Date().toISOString();

/** This family's address in the village: PUBLIC_URL's origin, or null when it isn't set. */
export function selfUrl(env: Env): string | null {
  try { return env.PUBLIC_URL ? new URL(env.PUBLIC_URL).origin : null; } catch { return null; }
}

/** Where another family's server may be: an origin (nothing after the host, so one server has one
 * address), public https; or any http(s) origin when a self-hoster links Kinwalls on their own network
 * (ALLOW_PRIVATE_VILLAGE_URLS=1, its own switch: tokens then cross that network unencrypted over http). */
export const isPeerUrl = (env: Env, url: string) => {
  try { if (new URL(url).origin !== url) return false; } catch { return false; }
  return privatePeers(env) ? /^https?:\/\//.test(url) : isPublicHttpsUrl(url);
};
const privatePeers = (env: Env) => env.ALLOW_PRIVATE_VILLAGE_URLS === '1';

// ---- the name other families see ----

// The wall's starting family name in every language Kinwall speaks: what every new Kinwall is called.
const DEFAULT_NAMES = new Set(['our family', 'unsere familie', 'nuestra familia', 'notre famille']);
/** Why a name can't be the one other families see (blank, the default one, or one we refuse), or null. */
export function nameProblem(name: string): 'blank' | 'default' | 'invalid' | null {
  const n = name.trim();
  if (!n) return 'blank';
  if (DEFAULT_NAMES.has(n.toLowerCase().replace(/\s+/g, ' '))) return 'default';
  return okName(n) ? null : 'invalid';
}

/** The name a parent confirmed for the village, or null before one has. Never the wall's family name. */
export const confirmedName = async (env: Env) => (await env.DB.prepare("SELECT value FROM settings WHERE key = 'villageName'").first<{ value: string }>())?.value || null;
/** The name other families see: the confirmed one, or our address until there is one, so links made
 * before there was a name keep working without the wall's family name ever leaving. */
export async function villageName(env: Env): Promise<string> {
  return (await confirmedName(env)) ?? (selfUrl(env) ? new URL(selfUrl(env)!).host : 'Kinwall');
}
/** A family's name for our own notes, with its web address when another family we know (or we) go by
 * the same name, as the web app shows it (villageNames.ts). Names compare ignoring case and spaces. */
export async function familyLabel(env: Env, f: { url: string; name: string }, t: (s: string, v: Record<string, string>) => string): Promise<string> {
  const key = (n: string) => n.toLocaleLowerCase().replace(/\s+/g, '');
  const links = (await env.DB.prepare('SELECT url, name FROM village_links').all<{ url: string; name: string }>()).results;
  const groups = (await env.DB.prepare('SELECT families FROM village_groups').all<{ families: string }>()).results.flatMap((g) => JSON.parse(g.families) as { url: string; name: string }[]);
  const self = selfUrl(env), known = [...links, ...groups, ...(self ? [{ url: self, name: await villageName(env) }] : [])];
  if (!known.some((o) => o.url !== f.url && key(o.name) === key(f.name))) return f.name;
  let address = f.url; try { address = new URL(f.url).host; } catch { /* kept as sent */ }
  return t('{family} ({address})', { family: f.name, address });
}
/** What the name field starts with: the confirmed name, or the wall's family name until one is. */
export async function nameDraft(env: Env): Promise<string> {
  return (await confirmedName(env)) ?? ((await env.DB.prepare("SELECT value FROM settings WHERE key = 'familyName'").first<{ value: string }>())?.value || DEFAULTS.familyName);
}

/** A parent confirms (or changes) the name: saved here, then sent, signed, to every linked family, who
 * pass it on in the groups they run. At most 10 changes a day. */
export async function setVillageName(env: Env, ctx: WaitCtx | undefined, raw: string): Promise<'ok' | 'blank' | 'default' | 'invalid' | 'busy'> {
  const problem = nameProblem(raw);
  if (problem) return problem;
  const name = raw.trim();
  if (name === (await confirmedName(env))) return 'ok';
  if (!(await checkRate(env.DB, 'village-name-set', 10, 86400_000))) return 'busy';
  const at = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('villageName', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(name),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('villageNameAt', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(at),
  ]);
  if (!selfUrl(env)) return 'ok';
  // Our own line in each group: the groups we run send their roster again, the others' just change here.
  const { results: groups } = await env.DB.prepare('SELECT * FROM village_groups').all<GroupRow>();
  for (const g of groups) {
    if (!g.hub) await announceGroup(env, ctx, g);
    else await env.DB.prepare('UPDATE village_groups SET families = ? WHERE id = ?').bind(JSON.stringify((JSON.parse(g.families) as Family[]).map((f) => (f.url === selfUrl(env) ? { url: f.url, name } : f))), g.id).run();
  }
  const message = await signMessage(env, { type: 'family.name', family: { url: selfUrl(env)!, name }, at });
  const { results } = await env.DB.prepare("SELECT id FROM village_links WHERE status = 'linked'").all<{ id: string }>();
  for (const { id } of results) await (await queueWrite(env, id, message)).run();
  waitUntil(ctx, flushVillage(env));
  return 'ok';
}

// ---- codes and tokens ----

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32: no 0/O, 1/I
/** 20 characters, 5 bits each: 100 bits, "ABCDE-FGHJK-LMNPQ-RSTUV". */
function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(20))].map((b) => CODE_CHARS[b % 32]).join('').replace(/(.{5})(?=.)/g, '$1-');
}

/** A code stored by its hash: a parent's invite (no link), or an invite back for one link. */
async function saveCode(env: Env, code: string, linkId: string | null, ms: number): Promise<void> {
  await env.DB.prepare('INSERT INTO village_codes (id, code_hash, link_id, expires_at, created_at) VALUES (?,?,?,?,?)')
    .bind(crypto.randomUUID(), await sha256Hex(code), linkId, new Date(Date.now() + ms).toISOString(), now()).run();
}

/** Prepare credentials before claiming an invite: an encryption/key failure cannot consume it. */
async function newToken() {
  const token = 'kwv_' + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { token, hash: await sha256Hex(token) };
}

/** The link a request's token was issued to, or null (no token, unknown, revoked). */
async function linkOfToken(env: Env, auth: string | null): Promise<LinkRow | null> {
  const token = auth?.match(/^Bearer (kwv_[0-9a-f]{64})$/)?.[1];
  if (!token) return null;
  return env.DB.prepare('SELECT l.* FROM village_tokens t JOIN village_links l ON l.id = t.link_id WHERE t.hash = ? AND t.scope = ?').bind(await sha256Hex(token), TOKEN_SCOPE).first<LinkRow>();
}

/** POSTs JSON to another family's server, with our token for it when we have one. */
async function post(env: Env, url: string, path: string, body: Record<string, unknown>, token?: string, timeout = TIMEOUT_MS): Promise<Response> {
  return outboundFetch(env, privatePeers(env))(url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  });
}
const tokenFor = (env: Env, link: Pick<LinkRow, 'id' | 'their_token'>) => (link.their_token ? decrypt(env, link.their_token, `village:${link.id}`) : Promise.resolve(null));

// ---- signatures ----

const ED25519 = { name: 'Ed25519' } as const;
// What a family signs for itself; group news (who's in it, leaving) is the hub's, by its token.
const SIGNED = new Set(['family.name', 'event', 'event.removed', 'rsvp', 'comment', 'comment.removed', 'occurrence.cancelled', 'trip', 'trip.removed', 'trip.entry', 'trip.entry.removed', 'trip.invite', 'trip.invite.removed', 'trip.audience', 'trip.reply', 'trip.reply.removed', 'trip.place', 'trip.place.removed', 'trip.rating', 'trip.heads', 'trip.places']);
// Messages whose object belongs to the family that sent them (the rest name it: eventFamily, tripFamily).
const OWN_OBJECT = /^(event|trip|trip\.invite|trip\.audience|trip\.places)(\.removed)?$/;
/** The family whose event or trip a message is about. */
const objectOwner = (m: Record<string, any>): string | undefined => (OWN_OBJECT.test(m.type) ? m.family?.url : m.eventFamily ?? m.tripFamily);
const MAX_SIGNED_BYTES = 16 * 1024; // a signed message is kept and passed on as sent: never more than one needs
const MAX_TRIP_BYTES = 64 * 1024; // a shared trip: up to 50 stops, 30 stays and 50 legs (village-trip-schemas.ts)
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const isKey = (k: unknown): k is string => typeof k === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k); // 32 bytes

/** What a signature covers: the message without its sig, keys sorted at every level. */
function signedBytes(msg: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const canonical = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
    return JSON.stringify(v);
  };
  return new TextEncoder().encode('kinwall-village-v1\n' + canonical({ ...msg, sig: undefined }));
}

/** Our key pair, made the first time it's needed; the private key is kept encrypted with the family key. */
async function ownKey(env: Env): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  const read = () => env.DB.prepare("SELECT public_key, private_key FROM village_keys WHERE url = ''").first<{ public_key: string; private_key: string }>();
  let row = await read();
  if (!row) {
    const pair = (await crypto.subtle.generateKey(ED25519, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = b64u((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    const priv = await encrypt(env, b64u((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer), 'village-key');
    await env.DB.prepare("INSERT OR IGNORE INTO village_keys (url, public_key, private_key, created_at) VALUES ('', ?, ?, ?)").bind(pub, priv, now()).run();
    row = (await read())!; // two at once: the first one kept wins
  }
  return { publicKey: row.public_key, privateKey: await crypto.subtle.importKey('pkcs8', unb64u(await decrypt(env, row.private_key, 'village-key')), ED25519, false, ['sign']) };
}

/** GET /api/village/key: our public key, for families checking what we signed. */
export const publicKey = async (env: Env) => (await ownKey(env)).publicKey;

/** One of our own messages, signed. */
export async function signMessage<T extends Record<string, unknown>>(env: Env, msg: T): Promise<T & { sig: string }> {
  return { ...msg, sig: b64u(await crypto.subtle.sign(ED25519, (await ownKey(env)).privateKey, signedBytes(msg))) };
}

/** A family's key, as its own server gave it to us: when we linked (redeemAt), or asked at its address. */
// ponytail: a key asked of a family we aren't linked with is kept for good; a family that starts over
// with a new key needs its old one forgotten here (ask again when a check fails) if that ever matters.
const saveKey = (env: Env, url: string, key: string, replace: boolean) =>
  env.DB.prepare(`INSERT INTO village_keys (url, public_key, created_at) VALUES (?,?,?) ON CONFLICT(url) DO ${replace ? 'UPDATE SET public_key = excluded.public_key, created_at = excluded.created_at' : 'NOTHING'}`).bind(url, key, now()).run();

const KEY_MISS_MS = 10 * 60_000; // a family's key we couldn't get: not asked again for this long
const KEY_LOOKUPS_PER_HOUR = 60; // keys asked of families we don't have one for, for what one linked family passes on
const KEY_LOOKUPS_PER_HOUR_ALL = 600; // and in all (the misses kept stay under this)
/** Whether `family` signed this message (passed on by link `via`): true, false, or 'later' when its server can't be asked now. */
async function signedBy(env: Env, msg: Record<string, unknown>, family: string, via: string): Promise<boolean | 'later'> {
  if (typeof msg.sig !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(msg.sig)) return false;
  let key = (await env.DB.prepare('SELECT public_key FROM village_keys WHERE url = ?').bind(family).first<{ public_key: string }>())?.public_key;
  if (!key) {
    if (!isPeerUrl(env, family) || family === selfUrl(env)) return false;
    // A lookup that failed is remembered for a while, and lookups are limited for each family that passes
    // messages on and in all, so made-up family addresses in one roster can't make us ask the same host,
    // or many hosts, again and again, nor use up the lookups for families in other groups.
    const missKey = `village-key-miss:${family}`;
    if ((await rateUsed(env.DB, missKey, KEY_MISS_MS)) > 0) return 'later';
    if (!(await checkRate(env.DB, `village-key-lookups:${via}`, KEY_LOOKUPS_PER_HOUR, 3600_000))) return 'later';
    if (!(await checkRate(env.DB, 'village-key-lookups', KEY_LOOKUPS_PER_HOUR_ALL, 3600_000))) return 'later';
    const missed = async () => { await checkRate(env.DB, missKey, 1, KEY_MISS_MS); return 'later' as const; };
    try {
      const res = await outboundFetch(env, privatePeers(env))(family + '/api/village/key', { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
      const bytes = await readCapped(res, 4096);
      const out = res.ok && bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as { url?: string; publicKey?: string }) : null;
      if (!out || out.url !== family || !isKey(out.publicKey)) return missed();
      key = out.publicKey;
      await saveKey(env, family, key, false);
    } catch { return missed(); }
  }
  try {
    return await crypto.subtle.verify(ED25519, await crypto.subtle.importKey('raw', unb64u(key), ED25519, false, ['verify']), unb64u(msg.sig), signedBytes(msg));
  } catch { return false; }
}

// ---- delivery ----

/** Queues a message for a linked family and starts delivering in the background. */
export async function send(env: Env, ctx: WaitCtx | undefined, linkId: string, message: Record<string, unknown>): Promise<void> {
  await (await queueWrite(env, linkId, message)).run();
  waitUntil(ctx, flushVillage(env));
}

/** The queue write for one message to one link, to run in a caller's batch (then flushVillage). */
export async function queueWrite(env: Env, linkId: string, message: Record<string, unknown>) {
  // Ours goes out signed; another family's, as they signed it (kept as it arrived). `to` (who the group's
  // maker passes it on to) is never part of what's signed.
  if (SIGNED.has(message.type as string) && !message.sig && (message.family as Family | undefined)?.url === selfUrl(env)) {
    const { to, ...said } = message;
    message = { ...(await signMessage(env, said)), ...(to ? { to } : {}) };
  }
  const at = now();
  const key = deliveryKey(message);
  const m = message as Record<string, any>;
  // Indexed columns for the cancels and limits (migration 0208): the type, the object it's about, and
  // that object's author ('' ours).
  const objectId = m.event?.id ?? m.trip?.id ?? m.eventId ?? m.tripId ?? null;
  const author = objectOwner(m) ?? null;
  const objectFamily = author == null ? null : author === selfUrl(env) ? '' : author;
  return env.DB.prepare(`INSERT INTO village_outbox (id, link_id, message, next_at, created_at, delivery_key, group_id, version, mtype, object_id, object_family)
    SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM village_links WHERE id = ? AND status = 'linked'
    ON CONFLICT(link_id, delivery_key) DO UPDATE SET id = excluded.id, message = excluded.message, version = excluded.version,
      mtype = excluded.mtype, object_id = excluded.object_id, object_family = excluded.object_family,
      attempts = 0, next_at = excluded.next_at, created_at = excluded.created_at
    WHERE excluded.mtype LIKE '%.removed' OR (village_outbox.mtype NOT LIKE '%.removed' AND excluded.version >= village_outbox.version)`)
    .bind(crypto.randomUUID(), JSON.stringify(message), at, at, key, m.groupId ?? m.group?.id ?? null, m.updatedAt ?? m.at ?? at, m.type, objectId, objectFamily, linkId);
}

// One flush at a time per family database: two at once sent a message twice, and a group twice at once
// raced its own insert on the other side. Each call queues behind the one running.
const MAX_WAKE = 128;
const MAX_SILENT = 8; // families that don't answer (10 s each) in one wake
const flushing = new WeakMap<object, { promise: Promise<void>; again: boolean }>();
export function flushVillage(env: Env): Promise<void> {
  const active = flushing.get(env.DB);
  if (active) { active.again = true; return active.promise; }
  const state = { promise: Promise.resolve(), again: false };
  state.promise = (async () => {
    // One coalesced follow-up request, never a promise per queued message. A wake goes on while there's
    // news, up to about MAX_WAKE messages and MAX_SILENT families that don't answer: what's left then
    // waits for the next one. A family that doesn't answer is left out of the rest of the wake.
    const silent = new Set<string>();
    try {
      for (let work = 0, notices = true; work < MAX_WAKE;) {
        state.again = false;
        if (notices) await flushRevocations(env); // once a wake, and again when something new came in
        const { more, cost } = await flushOnce(env, silent);
        if (!state.again && !more) break;
        work += Math.max(1, cost);
        notices = state.again;
      }
    } finally { flushing.delete(env.DB); } // in the same step as the check above, so no request falls between
  })();
  flushing.set(env.DB, state);
  return state.promise;
}

const WAKE_GAP_MS = 60_000;
/** When a host should wake to send what's waiting (a retry, or what a wake left over), if that's before
 * `before`: at most once a minute, like the self-hosted server's timer. */
export async function nextVillageAt(env: Env, now: Date, before: Date): Promise<number | null> {
  const [out, gone] = await Promise.all([
    env.DB.prepare("SELECT o.next_at AS at FROM village_outbox o JOIN village_links l ON l.id = o.link_id AND l.status = 'linked' ORDER BY o.next_at LIMIT 1").first<{ at: string }>(),
    env.DB.prepare('SELECT min(next_at) AS at FROM village_revocations').first<{ at: string | null }>(),
  ]);
  const due = [out?.at, gone?.at].filter((x) => x != null).map((x) => Date.parse(x));
  if (!due.length) return null;
  const at = Math.max(Math.min(...due), now.getTime() + WAKE_GAP_MS);
  return at < before.getTime() ? at : null;
}

const isRemoval = (m: Record<string, any>) => String(m.type).endsWith('.removed');
function deliveryKey(m: Record<string, any>): string {
  const type = String(m.type).replace(/\.removed$/, '');
  const object = m.event?.id ?? m.trip?.id ?? m.eventId ?? m.tripId ?? m.group?.id ?? m.groupId ?? '';
  const subject = type === 'event' || type === 'trip' ? '' : m.eventFamily ?? m.tripFamily ?? '';
  const author = type === 'trip.entry' ? m.entryFamily ?? m.family?.url ?? '' : type === 'trip.place' ? m.placeFamily ?? m.family?.url ?? '' : m.family?.url ?? '';
  // An invitation is one family's (its end replaces it in the queue); an answer, one invitation's; and a
  // message for some families only doesn't replace one for others.
  const extra = [...(m.invitee ? [m.invitee] : []), ...(type === 'trip.reply' ? [m.invitedAt ?? ''] : []), ...(type === 'trip.rating' ? [m.placeFamily] : []), ...(m.to ? [m.to] : [])];
  return JSON.stringify([type, m.groupId ?? '', object, subject, author, m.comment?.id ?? m.commentId ?? m.entry?.id ?? m.entryId ?? m.place?.id ?? m.placeId ?? '', m.occurrence ?? '', ...extra]);
}

/** Recheck after credential decryption, immediately before starting the network request. */
async function deliverable(env: Env, linkId: string, m: Record<string, any>): Promise<boolean> {
  if (!(await env.DB.prepare("SELECT 1 FROM village_links WHERE id = ? AND status = 'linked'").bind(linkId).first())) return false;
  if (isRemoval(m) || (m.type === 'family.name' && !m.groupId)) return true; // our own name, to a linked family
  const id = m.groupId ?? m.group?.id;
  const group = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(id).first<GroupRow>();
  if (!group || await groupPending(env, group.id)) return false;
  if (group.hub ? group.hub !== linkId : !(await env.DB.prepare('SELECT 1 FROM village_group_links WHERE group_id = ? AND link_id = ?').bind(id, linkId).first())) return false;
  if (m.type === 'group') return JSON.stringify(m.group.families) === group.families;
  if (m.type === 'family.name') return true; // a family's name, passed on in a group it's in
  const object = m.event?.id ?? m.trip?.id ?? m.eventId ?? m.tripId;
  const ve = await villageObject(env, id, object, objectOwner(m)) as TripShareRow | null;
  // Another family's, passed on by us as the group's maker: a trip we aren't on isn't here.
  if (!ve) return !!m.family?.url && m.family.url !== selfUrl(env);
  const ours = m.family?.url === selfUrl(env);
  if (ours && m.type === 'trip.invite') return !!(await env.DB.prepare("SELECT 1 FROM village_trip_audience WHERE share = ? AND family = ? AND state = 'invited' AND invited_at = ?").bind(ve.id, m.invitee, m.invitedAt).first());
  if (ours && m.type === 'trip.audience') return ve.audience_at === m.at;
  if (ours && m.type === 'trip.reply') return ve.invited_at === m.invitedAt;
  if (ve.kind === 'trip' && !ve.owner && !(await everyoneSees(env, ve.event_id))) return false; // made private since
  if ((m.type === 'event' || m.type === 'trip') && new Date(m.updatedAt).toISOString() !== ve.updated_at) return false;
  if (m.type === 'trip' && !ve.owner && ((!ve.share_stays && m.trip.stays?.length) || (!ve.share_legs && m.trip.legs?.length))) return false;
  const family = m.family?.url === selfUrl(env) ? '' : m.family?.url;
  if (m.type === 'comment') return !!(await env.DB.prepare('SELECT 1 FROM village_comments WHERE event_id = ? AND family = ? AND share_id = ?').bind(ve.id, family, m.comment.id).first());
  if (m.type === 'rsvp') return !!(await env.DB.prepare('SELECT 1 FROM village_rsvps WHERE event_id = ? AND family = ? AND occurrence = ? AND updated_at = ?').bind(ve.id, family, m.occurrence ?? '', new Date(m.updatedAt).toISOString()).first());
  if (m.type === 'trip.entry') return !!(await env.DB.prepare("SELECT 1 FROM village_trip_parts WHERE trip_id = ? AND kind = 'entry' AND family = ? AND share_id = ? AND updated_at = ?").bind(ve.event_id, family, m.entry.id, new Date(m.updatedAt).toISOString()).first());
  if (/^trip\.(place|rating|heads|places)$/.test(m.type)) return placeDeliverable(env, ve, group, linkId, m, family);
  if (m.type === 'occurrence.cancelled') {
    const cancelled = !!(await env.DB.prepare('SELECT 1 FROM village_cancelled WHERE event_id = ? AND occurrence = ?').bind(ve.event_id, m.occurrence).first());
    if (cancelled !== m.cancelled) return false;
  }
  return true;
}

/** At most 32 messages, at most 4 per peer, none for the `silent`: an offline peer cannot monopolize a
 * tick. The least recently served peers go first, and within a peer its groups take turns. Index probes only
 * (migration 0208): never a read of the whole queue. */
type OutRow = { id: string; link_id: string; group_id: string | null; message: string; attempts: number; url: string; their_token: string | null };
async function dueRows(env: Env, silent: ReadonlySet<string>): Promise<OutRow[]> {
  const at = now();
  await env.DB.prepare("DELETE FROM village_delivery_turns WHERE NOT EXISTS (SELECT 1 FROM village_counts WHERE scope = 'ob_lg:' || village_delivery_turns.link_id || ':' || village_delivery_turns.group_id AND n > 0)").run();
  const { results: links } = await env.DB.prepare(`SELECT l.id, l.url, l.their_token, coalesce((SELECT max(at) FROM village_delivery_turns t WHERE t.link_id = l.id), '') AS turn
    FROM village_links l WHERE l.status = 'linked' AND l.id NOT IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM village_outbox o WHERE o.link_id = l.id AND o.next_at <= ?) ORDER BY turn, l.id LIMIT ?`)
    .bind(JSON.stringify([...silent]), at, MAX_SILENT - silent.size).all<{ id: string; url: string; their_token: string | null }>();
  const out: OutRow[] = [];
  for (const l of links) {
    const prefix = `ob_lg:${l.id}:`;
    const { results: groups } = await env.DB.prepare(`SELECT substr(c.scope, ?) AS g FROM village_counts c LEFT JOIN village_delivery_turns t ON t.link_id = ? AND t.group_id = substr(c.scope, ?)
      WHERE c.scope >= ? AND c.scope < ? AND c.n > 0 ORDER BY coalesce(t.at, ''), c.scope`).bind(prefix.length + 1, l.id, prefix.length + 1, prefix, `ob_lg:${l.id};`).all<{ g: string }>();
    const lists: OutRow[][] = [];
    for (const { g } of groups) {
      if (lists.length >= 4) break;
      const { results } = await env.DB.prepare(`SELECT id, link_id, group_id, message, attempts FROM village_outbox INDEXED BY idx_village_outbox_link_group WHERE link_id = ? AND ${g ? 'group_id = ?' : 'group_id IS NULL'} AND next_at <= ? ORDER BY created_at, rowid LIMIT 4`)
        .bind(...(g ? [l.id, g, at] : [l.id, at])).all<Omit<OutRow, 'url' | 'their_token'>>();
      if (results.length) lists.push(results.map((r) => ({ ...r, url: l.url, their_token: l.their_token })));
    }
    for (let i = 0, taken = 0; i < 4 && taken < 4; i++) for (const list of lists) if (list[i] && taken < 4) { out.push(list[i]); taken++; }
  }
  return out;
}

/** Sends what's due, but nothing more to a family once it's `silent` (it didn't answer; added here). `more`
 * when there was some: a big group's news then goes on in the same wake. One that doesn't answer costs as
 * much as a family's whole turn of 4. */
async function flushOnce(env: Env, silent: Set<string>): Promise<{ more: boolean; cost: number }> {
  const before = silent.size, results = await dueRows(env, silent);
  for (const row of results) {
    if (silent.has(row.link_id)) continue;
    let status = 0;
    const message = JSON.parse(row.message);
    const token = await tokenFor(env, { id: row.link_id, their_token: row.their_token });
    if (!token || !(await env.DB.prepare('SELECT 1 FROM village_outbox WHERE id = ?').bind(row.id).first()) || !(await deliverable(env, row.link_id, message))) {
      await env.DB.prepare('DELETE FROM village_outbox WHERE id = ?').bind(row.id).run();
      continue;
    }
    try {
      const res = await post(env, row.url, '/api/village/inbox', message, token);
      status = res.status;
      await res.body?.cancel();
    } catch { /* unreachable: retried */ }
    await env.DB.prepare('INSERT INTO village_delivery_turns (link_id, group_id, at) SELECT id, ?, ? FROM village_links WHERE id = ? ON CONFLICT(link_id, group_id) DO UPDATE SET at = excluded.at').bind(row.group_id ?? '', now(), row.link_id).run();
    const answered = (status >= 200 && status < 300) || status === 400 || status === 401 || status === 403;
    if (!answered) silent.add(row.link_id);
    if (answered || row.attempts >= 30) {
      await env.DB.prepare('DELETE FROM village_outbox WHERE id = ?').bind(row.id).run();
      continue;
    }
    const next = new Date(Date.now() + Math.min(60_000 * 2 ** row.attempts, 6 * 3600_000)).toISOString();
    await env.DB.prepare('UPDATE village_outbox SET attempts = attempts + 1, next_at = ? WHERE id = ?').bind(next, row.id).run();
  }
  return { more: results.length > 0, cost: results.length + 3 * (silent.size - before) };
}

async function flushRevocations(env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM village_revocations WHERE expires_at <= ?').bind(now()).run();
  const { results } = await env.DB.prepare('SELECT * FROM village_revocations WHERE next_at <= ? ORDER BY next_at LIMIT 8').bind(now()).all<{ id: string; secret: string; attempts: number }>();
  for (const row of results) {
    let status = 0;
    try {
      const { url, token } = JSON.parse(await decrypt(env, row.secret, `village-revoke:${row.id}`));
      const res = await post(env, url, '/api/village/inbox', { type: 'link.removed' }, token);
      status = res.status;
      await res.body?.cancel();
    } catch { /* keep only until expires_at */ }
    if ((status >= 200 && status < 300) || status === 401 || status === 403 || status === 400) await env.DB.prepare('DELETE FROM village_revocations WHERE id = ?').bind(row.id).run();
    else await env.DB.prepare('UPDATE village_revocations SET attempts = attempts + 1, next_at = ? WHERE id = ?').bind(new Date(Date.now() + Math.min(60_000 * 2 ** row.attempts, 6 * 3600_000)).toISOString(), row.id).run();
  }
}

/** Sends a group's news on: to the hub, or from the hub to every member but `except`. */
export async function distribute(env: Env, ctx: WaitCtx | undefined, group: GroupRow, message: Record<string, unknown>, except?: string): Promise<void> {
  const writes = await distributeWrites(env, group, message, except);
  for (const w of writes) await w.run();
  if (writes.length) waitUntil(ctx, flushVillage(env));
}
/** distribute's queue writes, to run in a caller's batch. */
// A trip goes only to the families on it (village-trips.ts): `to` names them. Given, or worked out here
// for a message about a trip; null (everyone in the group) for events and trips shared before invitations.
export async function distributeWrites(env: Env, group: GroupRow, message: Record<string, unknown>, except?: string) {
  if (!isRemoval(message) && await groupPending(env, group.id)) return [];
  const { to: asked, ...said } = message as Record<string, unknown> & { to?: string[] };
  const to = asked ?? await tripRoute(env, group, said);
  if (to && !to.length) return [];
  if (group.hub) return [await queueWrite(env, group.hub, to ? { ...said, to } : said)];
  const { results } = await env.DB.prepare("SELECT l.id, l.url FROM village_group_links g JOIN village_links l ON l.id = g.link_id WHERE g.group_id = ? AND l.status = 'linked'").bind(group.id).all<{ id: string; url: string }>();
  return Promise.all(results.filter(({ id, url }) => id !== except && (!to || to.includes(url))).map(({ id }) => queueWrite(env, id, said)));
}
async function tripRoute(env: Env, group: GroupRow, m: Record<string, any>): Promise<string[] | null> {
  if (!/^(trip|rsvp|comment)/.test(m.type)) return null;
  const ve = await villageObject(env, group.id, m.trip?.id ?? m.tripId ?? m.eventId, objectOwner(m)) as TripShareRow | null;
  return ve?.kind === 'trip' ? tripRecipients(env, ve) : null;
}

// ---- linking ----

/** A new invite: "https://ours.example/#/village?code=ABCDE-FGHJK-LMNPQ-RSTUV", and when it runs out. */
export async function createInvite(env: Env): Promise<{ invite: string; expiresAt: string }> {
  const code = newCode();
  await saveCode(env, code, null, INVITE_HOURS * 3600_000);
  const invite = selfUrl(env) + '/#/village?code=' + code;
  // Keep the code first for older Kinwalls, which look for the first code-shaped text.
  const name = await confirmedName(env);
  const named = name && okName(name) ? invite + '&name=' + encodeVillageInviteName(name) : invite;
  return { invite: named.length <= 500 ? named : invite, expiresAt: new Date(Date.now() + INVITE_HOURS * 3600_000).toISOString() };
}

/** An invite as pasted: the inviting family's address and the code. */
export function parseInvite(text: string): { url: string; code: string } | null {
  const code = text.toUpperCase().match(/[A-Z0-9]{5}(-[A-Z0-9]{5}){3}/)?.[0];
  try { return code ? { url: new URL(text.trim()).origin, code } : null; } catch { return null; }
}

const RedeemSchema = z.object({
  code: z.string().max(30),
  url: z.string().max(300),
  name: z.string().trim().refine(okName),
  replyCode: z.string().max(30).optional().openapi({ description: "With a parent's invite: the redeeming family's one-time invite back, used when our parent confirms" }),
});
const USED = stored('error', 'That invite has run out or was already used. Ask for a new one.');
const NO_ANSWER = stored('error', "Their Kinwall didn't answer. Try again later.");
const ALREADY = stored('error', "You're already in each other's village.");
const CANCELLED = stored('error', 'That family was blocked or removed while their Kinwall answered, so the link was not made.');

/** A late answer after a block or removal: its token is never saved as a link, only used for the
 * same bounded, encrypted removal notice unlink sends, so their Kinwall stops waiting on us. */
async function revokeLate(env: Env, id: string, url: string, token: string): Promise<void> {
  const secret = await encrypt(env, JSON.stringify({ url, token }), `village-revoke:${id}`);
  await env.DB.prepare('INSERT OR REPLACE INTO village_revocations (id, secret, next_at, expires_at) VALUES (?,?,?,?)').bind(id, secret, now(), new Date(Date.now() + 7 * 86400_000).toISOString()).run();
}

/** POST /api/village/redeem: another family's server uses one of our codes and gets a token for us.
 * A parent's invite starts a link our parent confirms; an invite back finishes one we started. */
export async function redeem(env: Env, body: unknown, ip: string | null): Promise<{ status: 200 | 400 | 403 | 409 | 429; body: Record<string, unknown> }> {
  // Guessing: 10 tries an hour from one address. A code is 100 bits and lives a day, so that's plenty;
  // a limit for all addresses together would let anyone block every family's linking.
  if (!(await checkRate(env.DB, `village-redeem:${ip ?? '?'}`, 10, 3600_000))) return { status: 429, body: { error: 'Too many tries. Try again in an hour.' } };
  const input = RedeemSchema.safeParse(body);
  if (!input.success || !isPeerUrl(env, input.data.url) || input.data.url === selfUrl(env)) return { status: 400, body: { error: "That isn't a village invite." } };
  const { code, url, name, replyCode } = input.data;
  const row = await env.DB.prepare('SELECT id, link_id FROM village_codes WHERE code_hash = ? AND expires_at > ?').bind(await sha256Hex(code.toUpperCase()), now()).first<{ id: string; link_id: string | null }>();
  if (!row) return { status: 403, body: { error: USED } };
  const existing = await env.DB.prepare('SELECT * FROM village_links WHERE url = ?').bind(url).first<LinkRow>();
  if (row.link_id && (!existing || existing.id !== row.link_id || existing.status !== 'waiting')) return { status: 403, body: { error: USED } };
  if (!row.link_id && existing) return existing.status === 'blocked' ? { status: 403, body: { error: USED } } : { status: 409, body: { error: ALREADY } }; // a blocked family isn't told
  if (!row.link_id && !replyCode) return { status: 400, body: { error: "That isn't a village invite." } };
  const id = existing?.id ?? crypto.randomUUID();
  const sealedReply = row.link_id ? null : await encrypt(env, replyCode!, `village-reply:${url}`);
  const credential = await newToken();
  const answer = { url: selfUrl(env), name: await villageName(env), token: credential.token, publicKey: await publicKey(env) };
  // DB.batch is atomic on D1 and on SQLite. A failed assertion rolls back the entire claim,
  // including the code deletion, link write and token. A racing claim must see the missing code.
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO village_guard (id, ok) SELECT 1, CASE WHEN EXISTS (
        SELECT 1 FROM village_codes c WHERE c.id = ? AND c.expires_at > ? AND
        (c.link_id IS NULL AND NOT EXISTS (SELECT 1 FROM village_links WHERE url = ?)
          OR c.link_id = ? AND EXISTS (SELECT 1 FROM village_links WHERE id = ? AND url = ? AND status = 'waiting'))
        ) THEN 1 ELSE 0 END`).bind(row.id, now(), url, id, id, url),
      row.link_id
        ? env.DB.prepare("UPDATE village_links SET status = 'linked', name = ? WHERE id = ? AND status = 'waiting'").bind(name, id)
        : env.DB.prepare("INSERT INTO village_links (id, url, name, status, reply_code, created_at) VALUES (?,?,?,'confirm',?,?)").bind(id, url, name, sealedReply, now()),
      env.DB.prepare('INSERT INTO village_tokens (id, hash, link_id, scope, created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(), credential.hash, id, TOKEN_SCOPE, now()),
      env.DB.prepare('DELETE FROM village_codes WHERE id = ?').bind(row.id),
      env.DB.prepare('DELETE FROM village_guard WHERE id = 1'),
    ]);
  } catch (e) {
    if (String(e).includes('ok = 1')) return { status: 403, body: { error: USED } };
    throw e;
  }
  const { t } = words(await familyLang(env.DB));
  const who = await familyLabel(env, { url, name }, t);
  await recordNotification(env.DB, { kind: 'village', villageOrigin: url, title: row.link_id ? t('🏘️ {family} confirmed: you’re in each other’s village', { family: who }) : t('🏘️ {family} want to join your village', { family: who }), url: '/#/settings?tab=family&section=village', source: 'system' });
  return { status: 200, body: answer };
}

type Redeemed = { url?: string; name?: string; token?: string; publicKey?: string; error?: string };
async function redeemAt(env: Env, url: string, body: Record<string, unknown>): Promise<Redeemed & { ok: boolean }> {
  try {
    const res = await post(env, url, '/api/village/redeem', body);
    const bytes = await readCapped(res, MAX_ANSWER_BYTES); // never more than an answer needs into memory
    const out = (bytes ? (() => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return {}; } })() : {}) as Redeemed;
    const ok = res.ok && out.url === url && typeof out.name === 'string' && okName(out.name.trim()) && /^kwv_[0-9a-f]{64}$/.test(out.token ?? '');
    return { ...out, name: typeof out.name === 'string' ? out.name.trim() : out.name, ok };
  } catch {
    return { ok: false };
  }
}

/** We use another family's invite: their server gives us a token, and gets our invite back for when
 * their parent confirms. The link waits until then. */
export async function join(env: Env, text: string): Promise<{ ok: true; link: LinkRow } | { error: string; status: 400 | 409 | 502 }> {
  const invite = parseInvite(text);
  if (!invite || !isPeerUrl(env, invite.url)) return { error: "That isn't a village invite. Paste the whole link the other family sent.", status: 400 };
  if (invite.url === selfUrl(env)) return { error: "That's your own invite. Send it to the other family.", status: 400 };
  if (await env.DB.prepare('SELECT 1 FROM village_links WHERE url = ?').bind(invite.url).first()) return { error: ALREADY, status: 409 };
  const id = crypto.randomUUID();
  const reply = newCode();
  await env.DB.prepare("INSERT INTO village_links (id, url, name, status, created_at) VALUES (?,?,?,'waiting',?)").bind(id, invite.url, new URL(invite.url).host, now()).run();
  await saveCode(env, reply, id, REPLY_DAYS * 86400_000);
  const res = await redeemAt(env, invite.url, { code: invite.code, url: selfUrl(env), name: await villageName(env), replyCode: reply });
  if (!res.ok) {
    await env.DB.prepare("DELETE FROM village_links WHERE id = ? AND status = 'waiting'").bind(id).run(); // don't remove a concurrent block
    return { error: res.error ?? NO_ANSWER, status: 502 };
  }
  const link: LinkRow = { id, url: invite.url, name: res.name!.slice(0, 80), status: 'waiting', their_token: await encrypt(env, res.token!, `village:${id}`), reply_code: null, created_at: now() };
  const saved = await env.DB.prepare("UPDATE village_links SET name = ?, their_token = ? WHERE id = ? AND status IN ('waiting', 'linked')").bind(link.name, link.their_token, id).run();
  if (!saved.meta.changes) { await revokeLate(env, id, invite.url, res.token!); return { error: CANCELLED, status: 502 }; }
  if (isKey(res.publicKey)) await env.DB.prepare("INSERT INTO village_keys (url, public_key, created_at) SELECT url, ?, ? FROM village_links WHERE id = ? AND status IN ('waiting', 'linked') ON CONFLICT(url) DO UPDATE SET public_key = excluded.public_key, created_at = excluded.created_at").bind(res.publicKey, now(), id).run();
  return { ok: true, link };
}

/** Our parent confirms a family that used our invite: our server redeems their invite back. */
export async function confirm(env: Env, link: LinkRow): Promise<{ ok: true } | { error: string; status: 502 }> {
  const reply = await decrypt(env, link.reply_code!, `village-reply:${link.url}`);
  const res = await redeemAt(env, link.url, { code: reply, url: selfUrl(env), name: await villageName(env) });
  if (!res.ok) return { error: res.error ?? NO_ANSWER, status: 502 };
  const saved = await env.DB.prepare("UPDATE village_links SET status = 'linked', reply_code = NULL, their_token = ? WHERE id = ? AND status = 'confirm' AND reply_code = ?").bind(await encrypt(env, res.token!, `village:${link.id}`), link.id, link.reply_code).run();
  if (!saved.meta.changes) { await revokeLate(env, link.id, link.url, res.token!); return { error: CANCELLED, status: 502 }; }
  if (isKey(res.publicKey)) await env.DB.prepare("INSERT INTO village_keys (url, public_key, created_at) SELECT url, ?, ? FROM village_links WHERE id = ? AND status = 'linked' ON CONFLICT(url) DO UPDATE SET public_key = excluded.public_key, created_at = excluded.created_at").bind(res.publicKey, now(), link.id).run();
  return { ok: true };
}

/** Ends a link here: the token we issued them goes (revoked at once), their groups go (with their
 * calendars), they leave ours. Tells them first when we can, best effort: a server that's down just
 * finds its token refused. `block` keeps the row, refused from now on. */
export async function unlink(env: Env, ctx: WaitCtx | undefined, link: LinkRow, opts: { tell: boolean; block?: boolean }): Promise<void> {
  const token = opts.tell ? await tokenFor(env, link) : null;
  // Prepare the sealed notice first, then revoke and queue atomically, before any network wait.
  const revocation = token ? await encrypt(env, JSON.stringify({ url: link.url, token }), `village-revoke:${link.id}`) : null;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM village_tokens WHERE link_id = ?').bind(link.id),
    env.DB.prepare('DELETE FROM village_codes WHERE link_id = ?').bind(link.id),
    env.DB.prepare("UPDATE village_links SET status = 'blocked', their_token = NULL, reply_code = NULL WHERE id = ?").bind(link.id),
    ...(revocation ? [env.DB.prepare('INSERT OR REPLACE INTO village_revocations (id, secret, next_at, expires_at) VALUES (?,?,?,?)').bind(link.id, revocation, now(), new Date(Date.now() + 7 * 86400_000).toISOString())] : []),
  ]);
  if (opts.block) {
    const { results: others } = await env.DB.prepare('SELECT * FROM village_groups WHERE hub IS NOT NULL AND hub <> ?').bind(link.id).all<GroupRow>();
    for (const g of others) if ((JSON.parse(g.families) as Family[]).some((f) => f.url === link.url)) await hideBlockedFamily(env, g, link.url, link.name);
  }
  const { results: theirs } = await env.DB.prepare('SELECT * FROM village_groups WHERE hub = ?').bind(link.id).all<GroupRow>();
  for (const g of theirs) await removeGroupHere(env, g);
  const { results: ours } = await env.DB.prepare('SELECT g.* FROM village_groups g JOIN village_group_links l ON l.group_id = g.id WHERE l.link_id = ?').bind(link.id).all<GroupRow>();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM village_group_links WHERE link_id = ?').bind(link.id),
    env.DB.prepare('DELETE FROM village_outbox WHERE link_id = ?').bind(link.id),
    env.DB.prepare('DELETE FROM village_tokens WHERE link_id = ?').bind(link.id),
    env.DB.prepare('DELETE FROM village_codes WHERE link_id = ?').bind(link.id),
    env.DB.prepare('DELETE FROM village_keys WHERE url = ?').bind(link.url), // linking again learns it afresh
    opts.block
      ? env.DB.prepare("UPDATE village_links SET status = 'blocked', their_token = NULL, reply_code = NULL WHERE id = ?").bind(link.id)
      : env.DB.prepare('DELETE FROM village_links WHERE id = ?').bind(link.id),
  ]);
  if (link.status === 'blocked' && !opts.block) {
    // Unblocked: they're welcome again in groups another family runs (what was removed comes back as they
    // share it again), and a group that only waited on them sends what we held back.
    const { results: waited } = await env.DB.prepare('SELECT g.* FROM village_groups g JOIN village_group_blocks b ON b.group_id = g.id WHERE b.family = ? AND b.choice IS NULL').bind(link.url).all<GroupRow>();
    await env.DB.prepare('DELETE FROM village_group_blocks WHERE family = ?').bind(link.url).run();
    for (const g of waited) await sendHeldBack(env, ctx, g);
  }
  for (const g of ours) {
    await purgeFamily(env, g.id, link.url);
    await distribute(env, ctx, g, { type: 'family.removed', groupId: g.id, family: { url: link.url, name: link.name } });
    await announceGroup(env, ctx, g);
  }
  waitUntil(ctx, flushVillage(env));
  publish(env, ctx, 'events.changed', {});
}

/** Before a host deletes this family for good: every linked family is told to remove us, so what we
 * shared leaves their Kinwalls too. Best effort and once: nothing is left here to try again later.
 * ponytail: all at once (at most 200 links), each given TIMEOUT_MS. */
export async function leaveVillage(env: Env): Promise<void> {
  const { results } = await env.DB.prepare("SELECT * FROM village_links WHERE status = 'linked'").all<LinkRow>();
  await Promise.allSettled(results.map(async (link) => {
    const token = await tokenFor(env, link);
    if (token) await (await post(env, link.url, '/api/village/inbox', { type: 'link.removed' }, token)).body?.cancel();
  }));
}

// ---- groups ----

/** A group's own category (its look and filter) and read-only calendar here. */
async function placeGroup(env: Env, g: { id: string; name: string; color: string; emoji: string | null }): Promise<{ category_id: string; calendar_id: string; writes: ReturnType<Env['DB']['prepare']>[] }> {
  const category_id = crypto.randomUUID();
  const calendar_id = crypto.randomUUID();
  const sort = (await env.DB.prepare('SELECT coalesce(max(sort), -1) + 1 AS n FROM categories').first<{ n: number }>())?.n ?? 0;
  const writes = [
    env.DB.prepare("INSERT INTO categories (id, name, emoji, color, keywords, sort, created_at) VALUES (?,?,?,?,'[]',?,?)").bind(category_id, g.name, g.emoji, g.color, sort, now()),
    env.DB.prepare("INSERT INTO calendars (id, kind, name, color, category_id, config, writable, enabled, display_edit) VALUES (?, 'village', ?, ?, ?, '{}', 0, 1, 0)").bind(calendar_id, g.name, g.color, category_id),
  ];
  return { category_id, calendar_id, writes };
}

/** Leaves a group here: its calendar, generated category and category references go. */
export async function removeGroupHere(env: Env, g: GroupRow): Promise<void> {
  await leaveTrips(env, g.id); // its trips: ours keep only our parts, copies only what we added (village-trips.ts)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM calendars WHERE id = ?').bind(g.calendar_id),
    env.DB.prepare('DELETE FROM village_groups WHERE id = ?').bind(g.id),
    env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(g.category_id),
    env.DB.prepare('UPDATE events SET category_id = NULL WHERE category_id = ?').bind(g.category_id),
    env.DB.prepare('UPDATE calendars SET category_id = NULL WHERE category_id = ?').bind(g.category_id),
    env.DB.prepare('DELETE FROM event_category_overrides WHERE category_id = ?').bind(g.category_id),
    env.DB.prepare('DELETE FROM event_series_category_overrides WHERE category_id = ?').bind(g.category_id),
  ]);
}

/** A group's id: a UUID made from its hub's address and a random nonce the hub sends with it. A member
 * accepts a new group only when the id matches the address of the family that sent it, so nobody can
 * claim another hub's group id first on a member's server (takeGroup). */
export async function groupIdFor(hubUrl: string, nonce: string): Promise<string> {
  const h = await sha256Hex(`village-group:${hubUrl}:${nonce}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function createGroup(env: Env, input: { name: string; color: string; emoji: string | null }): Promise<GroupRow> {
  const nonce = crypto.randomUUID();
  const id = await groupIdFor(selfUrl(env)!, nonce);
  const placed = await placeGroup(env, { id, ...input });
  const g: GroupRow = { id, hub: null, ...input, families: JSON.stringify([{ url: selfUrl(env), name: await villageName(env) }]), ...placed, created_at: now(), nonce };
  await env.DB.batch([...placed.writes, env.DB.prepare('INSERT INTO village_groups (id, hub, name, color, emoji, families, category_id, calendar_id, created_at, nonce) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(g.id, g.hub, g.name, g.color, g.emoji, g.families, g.category_id, g.calendar_id, g.created_at, nonce)]);
  return g;
}

/** On the hub: who's in a group now, saved and sent to every member. */
export async function announceGroup(env: Env, ctx: WaitCtx | undefined, g: GroupRow): Promise<void> {
  const { results } = await env.DB.prepare("SELECT l.url, l.name FROM village_group_links g JOIN village_links l ON l.id = g.link_id WHERE g.group_id = ? AND l.status = 'linked' ORDER BY l.name").bind(g.id).all<Family>();
  const families = [{ url: selfUrl(env)!, name: await villageName(env) }, ...results];
  await env.DB.prepare('UPDATE village_groups SET families = ? WHERE id = ?').bind(JSON.stringify(families), g.id).run();
  await distribute(env, ctx, g, { type: 'group', group: { id: g.id, nonce: g.nonce ?? undefined, name: g.name, color: g.color, emoji: g.emoji, families } });
}

/** On the hub: a family joins a group, and gets what's been shared in it so far. */
export async function addToGroup(env: Env, ctx: WaitCtx | undefined, g: GroupRow, link: LinkRow): Promise<void> {
  const added = await env.DB.prepare("INSERT OR IGNORE INTO village_group_links (group_id, link_id) SELECT ?, id FROM village_links WHERE id = ? AND status = 'linked' AND EXISTS (SELECT 1 FROM village_groups WHERE id = ? AND hub IS NULL)").bind(g.id, link.id, g.id).run();
  if (!added.meta.changes) return;
  await announceGroup(env, ctx, g);
  await replayGroup(env, ctx, g, link.url, (msg) => send(env, ctx, link.id, msg));
}

/** Everything shared in a group as it stands now, passed to `out`: ours signed fresh, the others' as they
 * signed them (rows from before signatures can't be passed on). Never `to`'s own pieces back. */
async function replayGroup(env: Env, ctx: WaitCtx | undefined, g: GroupRow, to: string, out: (msg: Record<string, unknown>) => Promise<void>, heldBack = false): Promise<void> {
  // First the names the families in it gave themselves, as they signed them, after the roster in its queue.
  const others = JSON.stringify((JSON.parse(g.families) as Family[]).map((f) => f.url).filter((u) => u !== to));
  const { results: names } = await env.DB.prepare('SELECT signed FROM village_names WHERE url IN (SELECT value FROM json_each(?))').bind(others).all<{ signed: string }>();
  for (const n of names) await out({ ...(JSON.parse(n.signed) as Record<string, unknown>), groupId: g.id });
  const { results: shared } = await env.DB.prepare('SELECT * FROM village_events WHERE group_id = ? ORDER BY updated_at').bind(g.id).all<VillageEventRow>();
  const replay = async (ours: boolean, make: () => Promise<Record<string, unknown> | null>, signed: string | null | undefined) => {
    const msg = ours ? await make() : signed ? (JSON.parse(signed) as Record<string, unknown>) : null;
    if (msg) await out(msg);
  };
  for (const ve of shared) {
    if (ve.owner === to) continue;
    // A trip is never shared by joining a group (only by an invitation, village-trips.ts). Held back: what
    // we shared and said on it, to the families on it.
    if ((ve as TripShareRow).kind === 'trip') { if (heldBack) await sendOwnPieces(env, ctx, g, ve as TripShareRow, await tripRecipients(env, ve as TripShareRow)); continue; }
    await replay(!ve.owner, () => eventMessage(env, ve), ve.signed);
    const [{ results: rsvps }, { results: comments }, { results: cancelled }] = await env.DB.batch<RsvpRow | CommentRow | { occurrence: string; signed: string | null }>([
      env.DB.prepare('SELECT * FROM village_rsvps WHERE event_id = ?').bind(ve.id),
      env.DB.prepare('SELECT * FROM village_comments WHERE event_id = ? ORDER BY created_at').bind(ve.id),
      env.DB.prepare('SELECT occurrence, signed FROM village_cancelled WHERE event_id = ?').bind(ve.event_id),
    ]);
    // Not their own answers and comments back: they keep those, and refuse being told what they said.
    for (const r of rsvps as RsvpRow[]) if (r.family !== to) await replay(!r.family, () => rsvpMessage(env, ve, r), r.signed);
    for (const cm of comments as CommentRow[]) if (cm.family !== to) await replay(!cm.family, () => commentMessage(env, ve, cm), cm.signed);
    for (const c of cancelled as { occurrence: string; signed: string | null }[]) {
      await replay(!ve.owner, async () => ({ type: 'occurrence.cancelled', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(env), family: await asSent(env, '', ''), occurrence: c.occurrence, cancelled: true, at: now() }), c.signed);
    }
  }
}

/** On the hub: a family leaves a group (or is taken out of it), and what it shared and said goes with it. */
export async function dropFromGroup(env: Env, ctx: WaitCtx | undefined, g: GroupRow, link: LinkRow, tell: boolean): Promise<void> {
  await env.DB.prepare('DELETE FROM village_group_links WHERE group_id = ? AND link_id = ?').bind(g.id, link.id).run();
  if (tell) await send(env, ctx, link.id, { type: 'group.removed', groupId: g.id });
  await purgeFamily(env, g.id, link.url);
  await distribute(env, ctx, g, { type: 'family.removed', groupId: g.id, family: { url: link.url, name: link.name } });
  await announceGroup(env, ctx, g);
}

/** A family's events (our copies), answers and comments in one group, gone: on the hub when it leaves,
 * on members when the hub says so (family.removed). Nobody else can remove them. */
async function purgeFamily(env: Env, groupId: string, url: string): Promise<void> {
  const db = env.DB;
  const inGroup = 'SELECT id FROM village_events WHERE group_id = ?';
  await purgeTrips(env, groupId, url); // its copies kept as their own trips on their side; here, its parts go
  await db.batch([
    db.prepare(`DELETE FROM events WHERE id IN (SELECT event_id FROM village_events WHERE group_id = ? AND owner = ?)`).bind(groupId, url),
    db.prepare('DELETE FROM village_events WHERE group_id = ? AND owner = ?').bind(groupId, url),
    db.prepare(`DELETE FROM village_comments WHERE family = ? AND event_id IN (${inGroup})`).bind(url, groupId),
    db.prepare(`DELETE FROM village_rsvps WHERE family = ? AND event_id IN (${inGroup})`).bind(url, groupId),
    db.prepare('DELETE FROM notifications WHERE village_origin = ? AND village_group = ?').bind(url, groupId),
    db.prepare("DELETE FROM village_outbox WHERE group_id = ? AND json_extract(message, '$.family.url') = ? AND mtype NOT LIKE '%.removed'").bind(groupId, url),
  ]);
}

// ---- shared events ----

// id: our row's; share_id: the id the sharing family gave it, the same everywhere (migration 0197), unique
// only in its group, so no family can claim another group's ids here first. Ours: share_id = id.
export const wireId = (ve: Pick<VillageEventRow, 'share_id' | 'wire_id'>) => ve.wire_id ?? ve.share_id;
export async function villageObject(env: Env, group: string, id: string, owner?: string): Promise<VillageEventRow | null> {
  const author = owner === selfUrl(env) ? null : owner;
  const { results } = await env.DB.prepare('SELECT * FROM village_events WHERE group_id = ? AND coalesce(wire_id, share_id) = ? AND (? = 1 OR owner IS ?) LIMIT 2')
    .bind(group, id, owner === undefined ? 1 : 0, author ?? null).all<VillageEventRow>();
  return results.length === 1 ? results[0] : null; // legacy unqualified children cannot target an ambiguous id
}
export async function localShareId(env: Env, group: string, id: string): Promise<string> {
  return await env.DB.prepare('SELECT 1 FROM village_events WHERE group_id = ? AND share_id = ?').bind(group, id).first() ? crypto.randomUUID() : id;
}

export type VillageEventRow = { id: string; share_id: string; wire_id?: string | null; group_id: string; owner: string | null; event_id: string; updated_at: string; signed?: string | null; kind?: string };
type RsvpRow = { event_id: string; occurrence: string; family: string; name: string; answer: 'yes' | 'maybe' | 'no'; updated_at: string; signed?: string | null };
type CommentRow = { id: string; share_id: string; event_id: string; family: string; family_name: string; author: string | null; body: string; created_at: string; signed?: string | null };

/** "Our" (family '') as the others see it: our address and name. */
async function asSent(env: Env, family: string, name: string): Promise<Family> {
  return family ? { url: family, name } : { url: selfUrl(env)!, name: await villageName(env) };
}

/** The message that shares (or updates) an event: only its title, time, repeat rule and place. */
export async function eventMessage(env: Env, ve: VillageEventRow): Promise<Record<string, unknown> | null> {
  const ev = await env.DB.prepare('SELECT title, start, end, all_day, location, rrule, tz FROM events WHERE id = ?').bind(ve.event_id).first<{ title: string; start: string; end: string; all_day: number; location: string | null; rrule: string | null; tz: string | null }>();
  if (!ev) return null;
  const owner = ve.owner ? (JSON.parse((await env.DB.prepare('SELECT families FROM village_groups WHERE id = ?').bind(ve.group_id).first<{ families: string }>())?.families ?? '[]') as Family[]).find((f) => f.url === ve.owner) : null;
  return { type: 'event', groupId: ve.group_id, family: await asSent(env, ve.owner ?? '', ve.owner ? (owner?.name ?? new URL(ve.owner).host) : ''), updatedAt: ve.updated_at, event: { id: ve.share_id, title: ev.title, start: ev.start, end: ev.end, allDay: !!ev.all_day, location: ev.location, rrule: ev.rrule, tz: ev.rrule ? ev.tz || (await familyTz(env)) : null } };
}
const rsvpMessage = async (env: Env, ve: VillageEventRow, r: RsvpRow) => ({ type: 'rsvp', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(env), occurrence: r.occurrence, family: await asSent(env, r.family, r.name), answer: r.answer, updatedAt: r.updated_at });
const commentMessage = async (env: Env, ve: VillageEventRow, cm: CommentRow) => ({ type: 'comment', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(env), family: await asSent(env, cm.family, cm.family_name), comment: { id: cm.share_id, author: cm.author, body: cm.body, createdAt: cm.created_at } });

// ---- receiving ----

const isTimeZone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
/** The time zone this family's repeating events repeat in: theirs, as Settings has it. */
const familyTz = async (env: Env) => (await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value || hostTimezone();

const FamilySchema = z.object({ url: z.string().max(300), name: z.string().trim().refine(okName) });
const ISO = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const EventTime = z.union([ISO, z.iso.date()]);
const ROUTE = z.array(z.string().max(300)).max(200).optional(); // on a shared trip: who the group's maker passes it on to (not signed)
const MessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('link.removed') }),
  // A family's own name, signed by it; groupId when a group's maker passes it on (not signed: which group).
  z.object({ type: z.literal('family.name'), groupId: z.string().uuid().optional(), family: FamilySchema, at: ISO }),
  z.object({ type: z.literal('group'), group: z.object({ id: z.string().uuid(), nonce: z.string().max(64).optional(), name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), emoji: z.string().max(16).nullable(), families: z.array(FamilySchema).max(200) }) }),
  z.object({ type: z.literal('group.removed'), groupId: z.string().uuid() }),
  z.object({ type: z.literal('family.removed'), groupId: z.string().uuid(), family: FamilySchema }), // the hub took a family out: its events, answers and comments go
  z.object({ type: z.literal('event'), groupId: z.string().uuid(), family: FamilySchema, updatedAt: ISO, event: z.object({ id: z.string().uuid(), title: z.string().trim().min(1).max(200), start: EventTime, end: EventTime, allDay: z.boolean(), location: z.string().max(500).nullable(), rrule: z.string().max(500).nullable().default(null), tz: z.string().max(64).nullable().default(null).refine((tz) => !tz || isTimeZone(tz)) }) }),
  z.object({ type: z.literal('event.removed'), groupId: z.string().uuid(), family: FamilySchema, eventId: z.string().uuid() }),
  z.object({ type: z.literal('rsvp'), groupId: z.string().uuid(), eventId: z.string().uuid(), eventFamily: z.string().max(300).optional(), occurrence: z.string().max(40).default(''), family: FamilySchema, answer: z.enum(['yes', 'maybe', 'no']), updatedAt: ISO, to: ROUTE }),
  z.object({ type: z.literal('comment'), groupId: z.string().uuid(), eventId: z.string().uuid(), eventFamily: z.string().max(300).optional(), family: FamilySchema, comment: z.object({ id: z.string().uuid(), author: z.string().max(80).nullable(), body: z.string().trim().min(1).max(2000), createdAt: ISO }), to: ROUTE }),
  z.object({ type: z.literal('comment.removed'), groupId: z.string().uuid(), eventId: z.string().uuid(), eventFamily: z.string().max(300).optional(), family: FamilySchema, commentId: z.string().uuid(), to: ROUTE }),
  z.object({ type: z.literal('occurrence.cancelled'), groupId: z.string().uuid(), eventId: z.string().uuid(), eventFamily: z.string().max(300).optional(), family: FamilySchema, occurrence: ISO, cancelled: z.boolean(), at: ISO }),
  ...TripMessageSchemas, // shared trips (village-trips.ts). An older Kinwall answers 400 to these, and the sender drops them
]);
type Message = z.infer<typeof MessageSchema>;

/** POST /api/village/inbox: a signed message from a linked family's server. */
export async function receive(env: Env, ctx: WaitCtx | undefined, body: unknown, auth: string | null): Promise<{ status: 200 | 400 | 401 | 403 | 429 | 503; error?: string }> {
  const link = await linkOfToken(env, auth);
  if (!link) return { status: 401, error: 'unknown or revoked token' };
  if (!(await checkRate(env.DB, `village:${link.id}`, 600, 3600_000))) return { status: 429, error: 'too many messages' };
  const parsed = MessageSchema.safeParse(body);
  if (!parsed.success) return { status: 400, error: 'not a village message' };
  const m = parsed.data;
  if (m.type === 'link.removed') { await unlink(env, ctx, link, { tell: false }); return { status: 200 }; }
  if (link.status !== 'linked') return { status: 403, error: 'not linked' };
  if (m.type === 'group') return (await takeGroup(env, ctx, link, m.group)) ? { status: 200 } : { status: 403, error: 'not your group' };
  if (m.type === 'family.name') return takeName(env, ctx, link, body as Record<string, unknown>, m);
  const group = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(m.groupId).first<GroupRow>();
  if (!group) return { status: 403, error: 'not in that group' };
  const hub = group.hub === null;
  if (hub ? !(await env.DB.prepare('SELECT 1 FROM village_group_links WHERE group_id = ? AND link_id = ?').bind(group.id, link.id).first()) : group.hub !== link.id) return { status: 403, error: 'not in that group' };
  if (m.type === 'group.removed') {
    if (hub) await dropFromGroup(env, ctx, group, link, false); // they left
    else await removeGroupHere(env, group); // the hub took us out, or ended the group
    publish(env, ctx, 'events.changed', {});
    return { status: 200 };
  }
  if (m.type === 'family.removed') {
    if (hub || m.family.url === selfUrl(env)) return { status: 403, error: 'only the hub takes a family out' };
    await purgeFamily(env, group.id, m.family.url);
    publish(env, ctx, 'events.changed', { calendarId: group.calendar_id });
    return { status: 200 };
  }
  // A member speaks only for itself, to the hub. Members take from the hub only what the families it
  // lists in the group signed (never about ourselves: what we said and answered is ours to change), and
  // show what the hub passes on as passed on by it (apply's notification, GET /api/events/{id}/village 'via').
  if (hub ? m.family.url !== link.url : m.family.url === selfUrl(env) || !(JSON.parse(group.families) as Family[]).some((f) => f.url === m.family.url)) return { status: 403, error: 'not theirs to say' };
  // While a parent hasn't answered the block question, the group's news is refused, but taking
  // something back still lands: it only deletes, and it's checked like any other message below.
  const removal = isRemoval(m);
  if (await originHidden(env, group.id, m.family.url) || (!removal && await groupPending(env, group.id))) return { status: 403, error: 'family hidden' };
  // `to` is who the group's maker passes it on to, not part of what the family said: taken off here.
  const { to: _route, ...said0 } = body as Record<string, unknown> & { to?: unknown };
  const route = (m as { to?: string[] }).to; // as checked: an array, and only on the types that carry one
  const plain = said0 as Record<string, unknown>;
  const raw = JSON.stringify(plain);
  if (new TextEncoder().encode(raw).byteLength > (m.type === 'trip' ? MAX_TRIP_BYTES : MAX_SIGNED_BYTES)) return { status: 400, error: 'too big' };
  const signed = await signedBy(env, plain, m.family.url, link.id);
  if (signed === 'later') return { status: 503, error: "can't check the signature yet" }; // their server is down: sent again later
  if (!signed) return { status: 403, error: 'not signed by that family' };
  const current = await linkOfToken(env, auth);
  const currentGroup = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(group.id).first<GroupRow>();
  if (!current || current.status !== 'linked' || !currentGroup || (hub
    ? !(await env.DB.prepare('SELECT 1 FROM village_group_links WHERE group_id = ? AND link_id = ?').bind(group.id, current.id).first())
    : currentGroup.hub !== current.id || !(JSON.parse(currentGroup.families) as Family[]).some((f) => f.url === m.family.url))) return { status: 403, error: 'membership changed' };
  // A time far ahead would win over every later answer or edit (an invitation's date: over everything said on the trip).
  const said1 = m as { updatedAt?: string; at?: string; invitedAt?: string | null; families?: { since?: string | null }[] };
  const times = [said1.updatedAt ?? said1.at, said1.invitedAt, ...(m.type === 'trip.audience' && Array.isArray(said1.families) ? said1.families.map((f) => f.since) : [])];
  if (times.some((t) => typeof t === 'string' && Date.parse(t) > Date.now() + 86400_000)) return { status: 400, error: 'that time is in the future' };
  if (await originHidden(env, group.id, m.family.url) || (!removal && await groupPending(env, group.id))) return { status: 403, error: 'family hidden' };
  // Only after the signature check (no work for a forged message). A removal isn't refused here: one of
  // a stored object always lands, and one of an unknown object is refused by the marker limit itself.
  if (!removal && await replayCapacity(env, current.id, m.family.url)) { await recountAfterRefusal(env); return { status: 429, error: 'village capacity' }; }
  const said = hub ? { ...m, family: { url: link.url, name: link.name } } : m;
  let ok: boolean | 'refused';
  try { ok = said.type.startsWith('trip') ? await applyTrip(env, ctx, group, said as Parameters<typeof applyTrip>[3], raw, current.id) : await apply(env, group, said as Parameters<typeof apply>[2], raw, current.id); }
  catch (e) { if (String(e).includes('ok = 1')) return { status: 200 }; if (String(e).includes('village membership changed')) return { status: 403, error: 'membership changed' }; if (String(e).includes('village capacity')) { await recountAfterRefusal(env); return { status: 429, error: 'village capacity' }; } throw e; }
  if (ok === 'refused') return { status: 403, error: 'not theirs to say' };
  if (ok && said.type.startsWith('trip')) publish(env, ctx, 'trip.changed', {});
  // Passed on unchanged, as they signed it: to the families it names (a trip we may not be on), or as before.
  // A member ignores `to`: only the group's maker passes messages on.
  if (hub && (ok || (route?.length && await passOnUnheld(env, group, said, link.id, route)))) await distribute(env, ctx, group, { ...(JSON.parse(raw) as Record<string, unknown>), ...(route ? { to: route } : {}) }, link.id);
  if (ok) publish(env, ctx, 'events.changed', { calendarId: group.calendar_id });
  return { status: 200 };
}

const PASS_ON_PER_HOUR = 300; // trip messages the group's maker passes on without being on the trip, per sending family

/** As the group's maker, whether to pass on a message we didn't apply: only one about a trip (an answer,
 * comment or trip message naming a family of the group as the trip's owner, about no event of ours),
 * within its sender's own budget, and never into a queue it would make drop anything. */
async function passOnUnheld(env: Env, group: GroupRow, m: Record<string, any>, linkId: string, route: string[]): Promise<boolean> {
  if (!/^(trip|rsvp|comment)/.test(m.type)) return false;
  const owner = objectOwner(m);
  if (!owner || !(JSON.parse(group.families) as Family[]).some((f) => f.url === owner)) return false;
  // An event is in every family's calendar, ours too: what we refused about one isn't passed on.
  if ((await villageObject(env, group.id, m.trip?.id ?? m.tripId ?? m.eventId, owner) as { kind?: string } | null)?.kind === 'event') return false;
  if (!(await checkRate(env.DB, `village-pass-on:${linkId}`, PASS_ON_PER_HOUR, 3600_000))) return false;
  // Every queue scope it counts toward (each family's queue, the group's and the total, in messages and
  // in bytes) stays under half its limit, so these never make the queue push out other content.
  const full = await env.DB.prepare(`WITH links AS (SELECT id FROM village_links WHERE status = 'linked' AND url IN (SELECT value FROM json_each(?1))),
    scopes(scope, lim) AS (SELECT 'ob_link:' || id, 'outbox_link' FROM links UNION ALL SELECT 'ob_link_bytes:' || id, 'outbox_bytes_link' FROM links
      UNION ALL VALUES ('ob_group:' || ?2, 'outbox_group'), ('ob_group_bytes:' || ?2, 'outbox_bytes_group'), ('ob_total', 'outbox_total'), ('ob_total_bytes', 'outbox_bytes_total'))
    SELECT count(*) AS n FROM scopes s JOIN village_limits v ON v.name = s.lim LEFT JOIN village_counts c ON c.scope = s.scope WHERE coalesce(c.n, 0) >= v.maximum / 2.0`)
    .bind(JSON.stringify(route), group.id).first<{ n: number }>();
  return !full?.n;
}

/** Replay markers never expire. They're charged to the link a message arrived through (migration 0208):
 * a full link, family-on-that-link or total refuses new signed content. Primary-key reads only. */
async function replayCapacity(env: Env, linkId: string, family: string): Promise<boolean> {
  const n = (scope: string) => `coalesce((SELECT n FROM village_counts WHERE scope = '${scope}' || ?), 0)`;
  const lim = (name: string) => `(SELECT maximum FROM village_limits WHERE name = '${name}')`;
  // seen_rows: every marker kept, whatever its link (0209). At it no new shares come in either, so no new
  // stored objects whose removal markers are never refused.
  const row = await env.DB.prepare(`SELECT ${n('sn_rows')} >= ${lim('seen_rows')} OR ${n('sn_total')} >= ${lim('seen_total')} OR ${n('sn_link:')} >= ${lim('seen_link')} OR ${n('sn_link_origin:')} >= ${lim('seen_link_origin')} AS full`)
    .bind('', '', linkId, `${linkId}:${family}`).first<{ full: number }>();
  return !!row?.full;
}

export const groupPending = async (env: Env, groupId: string) => !!(await env.DB.prepare('SELECT 1 FROM village_group_blocks WHERE group_id = ? AND choice IS NULL').bind(groupId).first());
const originHidden = async (env: Env, groupId: string, url: string) => !!(await env.DB.prepare("SELECT 1 FROM village_links WHERE url = ? AND status = 'blocked' UNION ALL SELECT 1 FROM village_group_blocks WHERE group_id = ? AND family = ? LIMIT 1").bind(url, groupId, url).first());

async function hideBlockedFamily(env: Env, g: GroupRow, url: string, name: string): Promise<void> {
  const existed = await env.DB.prepare('SELECT 1 FROM village_group_blocks WHERE group_id = ? AND family = ?').bind(g.id, url).first();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO village_group_blocks (group_id, family, name) VALUES (?,?,?)').bind(g.id, url, name),
    env.DB.prepare("DELETE FROM village_outbox WHERE group_id = ? AND mtype NOT LIKE '%.removed' AND (json_extract(message, '$.family.url') = ? OR EXISTS (SELECT 1 FROM village_group_blocks WHERE group_id = ? AND choice IS NULL))").bind(g.id, url, g.id),
  ]);
  await purgeFamily(env, g.id, url);
  if (!existed) {
    const { t } = words(await familyLang(env.DB));
    await recordNotification(env.DB, { kind: 'village', villageGroup: g.id, villageOrigin: url, title: t('A blocked family is in a group'), body: g.name, url: '/#/settings?tab=family&section=village', source: 'system' });
  }
}
async function hideBlockedRoster(env: Env, g: GroupRow): Promise<void> {
  for (const f of JSON.parse(g.families) as Family[]) {
    if (await env.DB.prepare("SELECT 1 FROM village_links WHERE url = ? AND status = 'blocked'").bind(f.url).first()) await hideBlockedFamily(env, g, f.url, f.name);
  }
}

/** Once a group no longer waits on a block question: what we shared, answered and said there, as it stands. */
async function sendHeldBack(env: Env, ctx: WaitCtx | undefined, g: GroupRow): Promise<void> {
  const me = selfUrl(env);
  const hub = await env.DB.prepare("SELECT url FROM village_links WHERE id = ? AND status = 'linked'").bind(g.hub).first<{ url: string }>();
  if (hub && !(await groupPending(env, g.id))) await replayGroup(env, ctx, g, hub.url, async (msg) => { if ((msg.family as Family | undefined)?.url === me) await send(env, ctx, g.hub!, msg); }, true);
}

/** A parent's explicit choice for one third-party group. No default, and no automatic restore. */
export async function resolveGroupBlock(env: Env, ctx: WaitCtx | undefined, groupId: string, family: string, choice: 'stay' | 'leave'): Promise<boolean> {
  const g = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(groupId).first<GroupRow>();
  if (!g || !g.hub || !(await env.DB.prepare('SELECT 1 FROM village_group_blocks WHERE group_id = ? AND family = ?').bind(groupId, family).first())) return false;
  if (choice === 'leave') {
    await distribute(env, ctx, g, { type: 'group.removed', groupId });
    await removeGroupHere(env, g);
  } else {
    await env.DB.prepare("UPDATE village_group_blocks SET choice = 'stay' WHERE group_id = ? AND family = ?").bind(groupId, family).run();
    // What we shared, answered and said there was held back while the parent decided (queued before the
    // block, or made while waiting): send it now as it stands, so anything taken back since stays back.
    await sendHeldBack(env, ctx, g);
  }
  publish(env, ctx, 'events.changed', {});
  publish(env, ctx, 'trip.changed', {});
  return true;
}

/** A group's details from its hub: made here the first time, kept up to date after. */
async function takeGroup(env: Env, ctx: WaitCtx | undefined, link: LinkRow, g: Extract<Message, { type: 'group' }>['group']): Promise<boolean> {
  const existing = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(g.id).first<GroupRow>();
  if (existing && existing.hub !== link.id) return false; // only its hub changes a group
  if (!existing && (!g.nonce || g.id !== (await groupIdFor(link.url, g.nonce)))) return false; // and only its hub can name it
  // Each group is a category, a calendar and a note here: one family can't add us to endless ones.
  if (!existing && ((await env.DB.prepare('SELECT count(*) AS n FROM village_groups WHERE hub = ?').bind(link.id).first<{ n: number }>())?.n ?? 0) >= MAX_GROUPS_PER_FAMILY) return false;
  if (!(await env.DB.prepare("SELECT 1 FROM village_links WHERE id = ? AND status = 'linked'").bind(link.id).first())) return false;
  const families = JSON.stringify(await keptNames(env, link, g.families, existing));
  if (existing) {
    await env.DB.batch([
      env.DB.prepare('UPDATE village_groups SET name = ?, color = ?, emoji = ?, families = ? WHERE id = ?').bind(g.name, g.color, g.emoji, families, g.id),
      env.DB.prepare('UPDATE calendars SET name = ?, color = ? WHERE id = ?').bind(g.name, g.color, existing.calendar_id),
    ]);
    await hideBlockedRoster(env, { ...existing, families });
    return true;
  }
  if ((await count(env.DB, 'SELECT count(*) AS n FROM village_groups')) >= (await count(env.DB, "SELECT maximum AS n FROM village_limits WHERE name='groups'"))) return false;
  const placed = await placeGroup(env, g);
  await env.DB.batch([...placed.writes, env.DB.prepare('INSERT INTO village_groups (id, hub, name, color, emoji, families, category_id, calendar_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(g.id, link.id, g.name, g.color, g.emoji, families, placed.category_id, placed.calendar_id, now())]);
  await hideBlockedRoster(env, { hub: link.id, ...g, families, ...placed, created_at: now() });
  const { t } = words(await familyLang(env.DB));
  await recordNotification(env.DB, { kind: 'village', villageGroup: g.id, villageOrigin: link.url, title: t('🏘️ {family} added you to {group}', { family: await familyLabel(env, link, t), group: `${g.emoji ?? ''} ${g.name}`.trim() }), url: '/#/settings?tab=family&section=village', source: 'system' });
  publish(env, ctx, 'calendar.changed', { id: placed.calendar_id });
  return true;
}

/** A group's roster as we keep it: only a family changes its own name. The name it signed wins, then
 * the one we linked with, then the one we had; the maker's word counts only for a family new to us. */
async function keptNames(env: Env, link: LinkRow, families: Family[], existing: GroupRow | null): Promise<Family[]> {
  const urls = JSON.stringify(families.map((f) => f.url));
  const { results } = await env.DB.prepare(`SELECT url, name FROM village_names WHERE url IN (SELECT value FROM json_each(?))
    UNION ALL SELECT url, name FROM village_links WHERE status = 'linked' AND url IN (SELECT value FROM json_each(?)) AND url NOT IN (SELECT url FROM village_names)`).bind(urls, urls).all<Family>();
  const own = new Map(results.map((r) => [r.url, r.name]));
  const before = new Map((existing ? (JSON.parse(existing.families) as Family[]) : []).map((f) => [f.url, f.name]));
  const me = selfUrl(env);
  const mine = await villageName(env);
  return families.map((f) => ({ url: f.url, name: f.url === me ? mine : own.get(f.url) ?? (f.url === link.url ? link.name : before.get(f.url) ?? f.name) }));
}

/** A family's new name: from itself, or passed on by the maker of a group it's in. Signed by that family,
 * newer than the one we kept (an old one sent again changes nothing), at most 10 a day, never from a
 * family we blocked or hid. Shown everywhere from then on, and passed on in the groups we run. */
async function takeName(env: Env, ctx: WaitCtx | undefined, link: LinkRow, body: Record<string, unknown>, m: Extract<Message, { type: 'family.name' }>): Promise<{ status: 200 | 400 | 403 | 429 | 503; error?: string }> {
  const db = env.DB;
  const url = m.family.url;
  if (url === selfUrl(env)) return { status: 403, error: 'not theirs to say' };
  if (url !== link.url) {
    const group = m.groupId ? await db.prepare('SELECT families FROM village_groups WHERE id = ? AND hub = ?').bind(m.groupId, link.id).first<{ families: string }>() : null;
    if (!group || !(JSON.parse(group.families) as Family[]).some((f) => f.url === url)) return { status: 403, error: 'not theirs to say' };
  }
  if (await db.prepare("SELECT 1 FROM village_links WHERE url = ? AND status = 'blocked' UNION ALL SELECT 1 FROM village_group_blocks WHERE family = ? LIMIT 1").bind(url, url).first()) return { status: 403, error: 'family hidden' };
  const own = { ...body, groupId: undefined }; // what the family signed: which group passed it on isn't part of it
  const raw = JSON.stringify(own);
  if (raw.length > 4096) return { status: 400, error: 'too big' };
  if (Date.parse(m.at) > Date.now() + 86400_000) return { status: 400, error: 'that time is in the future' };
  const last = await db.prepare('SELECT at FROM village_names WHERE url = ?').bind(url).first<{ at: string }>();
  if (last && last.at >= m.at) return { status: 200 }; // we have this one, or a newer one
  const signed = await signedBy(env, own, url, link.id);
  if (signed === 'later') return { status: 503, error: "can't check the signature yet" };
  if (!signed) return { status: 403, error: 'not signed by that family' };
  if (!(await checkRate(db, `village-name:${url}`, 10, 86400_000))) return { status: 429, error: 'too many name changes' };
  const name = m.family.name;
  const { results: groups } = await db.prepare("SELECT * FROM village_groups WHERE EXISTS (SELECT 1 FROM json_each(families) WHERE json_extract(value, '$.url') = ?)").bind(url).all<GroupRow>();
  const newest = '(SELECT at FROM village_names WHERE url = ?) = ?'; // a newer one that won meanwhile stays
  await db.batch([
    db.prepare('INSERT INTO village_names (url, name, at, signed) VALUES (?,?,?,?) ON CONFLICT(url) DO UPDATE SET name = excluded.name, at = excluded.at, signed = excluded.signed WHERE excluded.at > village_names.at').bind(url, name, m.at, raw),
    db.prepare(`UPDATE village_links SET name = ? WHERE url = ? AND ${newest}`).bind(name, url, url, m.at),
    db.prepare(`UPDATE village_group_blocks SET name = ? WHERE family = ? AND ${newest}`).bind(name, url, url, m.at),
    db.prepare(`UPDATE village_rsvps SET name = ? WHERE family = ? AND ${newest}`).bind(name, url, url, m.at),
    db.prepare(`UPDATE village_comments SET family_name = ? WHERE family = ? AND ${newest}`).bind(name, url, url, m.at),
    ...groups.map((g) => db.prepare(`UPDATE village_groups SET families = ? WHERE id = ? AND families = ? AND ${newest}`)
      .bind(JSON.stringify((JSON.parse(g.families) as Family[]).map((f) => (f.url === url ? { url, name } : f))), g.id, g.families, url, m.at)),
  ]);
  const theirs = (await db.prepare('SELECT id FROM village_links WHERE url = ?').bind(url).first<{ id: string }>())?.id;
  for (const g of groups) if (!g.hub) await distribute(env, ctx, g, { ...own, groupId: g.id }, theirs);
  publish(env, ctx, 'events.changed', {});
  publish(env, ctx, 'trip.changed', {});
  return { status: 200 };
}

/** Keeps one piece of a group's news here. False when it changes nothing (old, or not theirs). */
export async function apply(env: Env, group: GroupRow, m: Exclude<Message, { type: 'link.removed' | 'family.name' | 'group' | 'group.removed' | 'family.removed' | 'trip' | `trip.${string}` }>, signed: string, linkId: string | null = null): Promise<boolean> {
  const db = env.DB;
  const seen = (key: string) => db.prepare('SELECT at FROM village_seen WHERE key = ?').bind(key).first<{ at: string }>();
  // A marker is charged to the link it arrived through; one that replaces a stored object (stored) is
  // never refused for room (migration 0208).
  const see = (key: string, at = now(), stored = false) => db.prepare('INSERT INTO village_seen (key, at, group_id, family, link_id, stored) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at').bind(key, at, group.id, m.family.url, linkId, stored ? 1 : 0);
  const me = selfUrl(env);
  const family = m.family.url === me ? '' : m.family.url; // ours: only from our own routes (receive refuses it)
  if (m.type === 'event' || m.type === 'event.removed') {
    if (!family) return false; // our own events are ours already
    const id = m.type === 'event' ? m.event.id : m.eventId;
    const ve = await villageObject(env, group.id, id, family);
    if (ve && (ve.owner !== family || (ve.kind ?? 'event') !== 'event')) return false; // a trip's id isn't an event's
    const gone = `event:${group.id}:${family}:${id}`; // taken back: an old share replayed doesn't bring it back
    if (m.type === 'event.removed') {
      if (!ve) { await see(gone).run(); return false; }
      await db.batch([db.prepare('DELETE FROM events WHERE id = ?').bind(ve.event_id), db.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id), see(gone, now(), true)]);
      return true;
    }
    if (await seen(gone)) return false;
    const e = m.event;
    if (e.rrule && !isValidRrule(e.rrule)) return false;
    const span = Date.parse(e.end) - Date.parse(e.start);
    if (span < 0 || span > MAX_EVENT_DAYS * 86400_000) return false; // backwards, or on every day for years
    if (ve) {
      if (ve.updated_at >= m.updatedAt) return false;
      await db.batch([
        db.prepare('INSERT INTO village_guard (id, ok) SELECT 1, CASE WHEN EXISTS (SELECT 1 FROM village_events WHERE id = ? AND updated_at < ?) THEN 1 ELSE 0 END').bind(ve.id, m.updatedAt),
        db.prepare('UPDATE events SET title = ?, start = ?, end = ?, all_day = ?, location = ?, rrule = ?, tz = ?, updated_at = ? WHERE id = ?').bind(e.title, e.start, e.end, e.allDay ? 1 : 0, e.location, e.rrule, e.tz, now(), ve.event_id),
        db.prepare('UPDATE village_events SET updated_at = ?, signed = ? WHERE id = ?').bind(m.updatedAt, signed, ve.id),
        db.prepare('DELETE FROM village_guard WHERE id = 1'),
      ]);
      return true;
    }
    const eventId = crypto.randomUUID();
    const shareId = await localShareId(env, group.id, e.id);
    await db.batch([
      db.prepare("INSERT INTO events (id, calendar_id, external_id, title, start, end, all_day, location, rrule, tz, member_ids, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'[]',?)").bind(eventId, group.calendar_id, shareId, e.title, e.start, e.end, e.allDay ? 1 : 0, e.location, e.rrule, e.tz, now()),
      db.prepare('INSERT INTO village_events (id, share_id, wire_id, group_id, owner, event_id, updated_at, signed) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(), shareId, e.id, group.id, family, eventId, m.updatedAt, signed),
      // The group's look wins over keyword matches; the family can still pick another category for it.
      db.prepare('INSERT OR IGNORE INTO event_category_overrides (calendar_id, external_id, category_id, updated_at) VALUES (?,?,?,?)').bind(group.calendar_id, shareId, group.category_id, now()),
    ]);
    const { t } = words(await familyLang(db));
    const via = await relayedBy(env, group, family);
    const vars = { emoji: group.emoji ?? '🏘️', family: await familyLabel(env, m.family, t), event: e.title, group: group.name, hub: via ? await familyLabel(env, via, t) : '' };
    await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: m.family.url, title: via ? t('{emoji} {family} shared “{event}” with {group}, passed on by {hub}', vars) : t('{emoji} {family} shared “{event}” with {group}', vars), url: `/#/calendar?event=${encodeURIComponent(eventId)}&at=${encodeURIComponent(e.start)}`, source: 'system' });
    return true;
  }
  const ve = await villageObject(env, group.id, m.eventId, m.eventFamily);
  if (!ve) return false;
  const isTrip = ve.kind === 'trip'; // answers and comments on a shared trip: one answer for the whole trip
  // On a trip, only from a family on it, and only what it said since its invitation (village-trips.ts).
  if (isTrip && m.type !== 'comment.removed' && !(await onTrip(env, ve as TripShareRow, family, m.type === 'comment' ? m.comment.createdAt : 'updatedAt' in m ? m.updatedAt : undefined))) return false;
  if (m.type === 'occurrence.cancelled') {
    if (!family || ve.owner !== family || isTrip) return false; // only the family that shared it calls one off
    if (m.cancelled && (await count(db, 'SELECT count(*) AS n FROM village_cancelled WHERE event_id = ?', ve.event_id)) >= MAX_CANCELLED) return false;
    // Only a later change wins: an old one replayed doesn't flip it. Keyed by the event's identity in
    // the group, so it still holds after leaving and rejoining; the older local key is still read.
    const day = `cancel2:${group.id}:${family}:${wireId(ve)}:${m.occurrence}`;
    const last = [await seen(day), await seen(`cancel:${ve.event_id}:${m.occurrence}`)].filter((r) => r).map((r) => r!.at).sort().at(-1);
    if (last && last >= m.at) return false;
    await see(day, m.at).run(); // a date marker, not a removal: counted against the link's room
    const res = m.cancelled
      ? await db.prepare('INSERT OR IGNORE INTO village_cancelled (event_id, occurrence, signed) VALUES (?, ?, ?)').bind(ve.event_id, m.occurrence, signed).run()
      : await db.prepare('DELETE FROM village_cancelled WHERE event_id = ? AND occurrence = ?').bind(ve.event_id, m.occurrence).run();
    if (res.meta.changes && m.cancelled) {
      const [ev, tz] = await Promise.all([db.prepare('SELECT title FROM events WHERE id = ?').bind(ve.event_id).first<{ title: string }>(), db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>()]);
      const { t, locale } = words(await familyLang(db));
      const date = new Date(m.occurrence).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz?.value || hostTimezone() });
      await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: m.family.url, title: t('🚫 {family} called off “{event}” on {date}', { family: await familyLabel(env, m.family, t), event: ev?.title ?? '', date }), url: `/#/calendar?event=${encodeURIComponent(ve.event_id)}&at=${encodeURIComponent(m.occurrence)}`, source: 'system' });
    }
    return res.meta.changes > 0;
  }
  if (m.type === 'rsvp') {
    // A one-time event has one answer (occurrence ''); a repeating one, one per occurrence start.
    const rrule = isTrip ? null : (await db.prepare('SELECT rrule FROM events WHERE id = ?').bind(ve.event_id).first<{ rrule: string | null }>())?.rrule;
    if (rrule ? Number.isNaN(Date.parse(m.occurrence)) : m.occurrence !== '') return false;
    if ((await count(db, 'SELECT count(*) AS n FROM village_rsvps WHERE event_id = ? AND family = ?', ve.id, family)) >= MAX_ANSWERS) return false;
    const res = await db.prepare(
      'INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at, signed) VALUES (?,?,?,coalesce((SELECT name FROM village_names WHERE url = ?), ?),?,?,?) ON CONFLICT(event_id, occurrence, family) DO UPDATE SET name = excluded.name, answer = excluded.answer, updated_at = excluded.updated_at, signed = excluded.signed WHERE excluded.updated_at > village_rsvps.updated_at',
    ).bind(ve.id, m.occurrence, family, family, m.family.name, m.answer, m.updatedAt, signed).run();
    return res.meta.changes > 0;
  }
  // Deleted comments stay deleted when replayed, also after leaving and rejoining the group (the key names
  // the event by its identity in the group; the older local key is still read).
  const commentKey = (id: string) => `comment2:${group.id}:${ve.owner ?? me}:${wireId(ve)}:${family}:${id}`;
  if (m.type === 'comment') {
    if (await seen(commentKey(m.comment.id)) || await seen(`comment:${ve.id}:${family}:${m.comment.id}`)) return false;
    if ((await count(db, 'SELECT count(*) AS n FROM village_comments WHERE event_id = ? AND family = ?', ve.id, family)) >= MAX_COMMENTS) return false;
    const c = { ...m.comment, createdAt: m.comment.createdAt > now() ? now() : m.comment.createdAt }; // never sorted ahead of what's said later
    const res = await db.prepare('INSERT OR IGNORE INTO village_comments (id, share_id, event_id, family, family_name, author, body, created_at, signed) VALUES (?,?,?,?,coalesce((SELECT name FROM village_names WHERE url = ?), ?),?,?,?,?)').bind(crypto.randomUUID(), c.id, ve.id, family, family, m.family.name, c.author, c.body, c.createdAt, signed).run();
    if (res.meta.changes && family) {
      const title = isTrip
        ? ((await db.prepare("SELECT json_extract(data, '$.title') AS title FROM trips WHERE id = ?").bind(ve.event_id).first<{ title: string }>())?.title ?? '')
        : ((await db.prepare('SELECT title FROM events WHERE id = ?').bind(ve.event_id).first<{ title: string }>())?.title ?? '');
      const { t } = words(await familyLang(db));
      await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: m.family.url, title: t('💬 {family} on “{event}”', { family: await familyLabel(env, m.family, t), event: title }), body: c.body.slice(0, 200), url: isTrip ? `/#/trips?trip=${encodeURIComponent(ve.event_id)}&messages=1` : `/#/calendar?event=${encodeURIComponent(ve.event_id)}&messages=1`, source: 'system' });
    }
    return res.meta.changes > 0;
  }
  const stored = !!(await db.prepare('SELECT 1 FROM village_comments WHERE share_id = ? AND event_id = ? AND family = ?').bind(m.commentId, ve.id, family).first());
  await db.batch([see(commentKey(m.commentId), now(), stored), db.prepare('DELETE FROM village_comments WHERE share_id = ? AND event_id = ? AND family = ?').bind(m.commentId, ve.id, family)]);
  return stored;
}

const count = async (db: Env['DB'], sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;

/** The hub that passed on an event another family shared, when that isn't the hub's own: it can only
 * say who shared it, so it's shown too. Null for the hub's own events and in our own groups. */
export async function relayedBy(env: Env, group: Pick<GroupRow, 'hub'>, owner: string | null): Promise<Family | null> {
  if (!group.hub || !owner) return null;
  const hub = await env.DB.prepare('SELECT url, name FROM village_links WHERE id = ?').bind(group.hub).first<Family>();
  return hub && hub.url !== owner ? hub : null;
}

/** A change to one of our own shared events (PATCH/DELETE /api/events/{id}): the groups hear it. */
export async function ownEventChanged(env: Env, ctx: WaitCtx | undefined, eventId: string, deleted: boolean): Promise<void> {
  const { results } = await env.DB.prepare("SELECT ve.*, g.hub FROM village_events ve JOIN village_groups g ON g.id = ve.group_id WHERE ve.event_id = ? AND ve.owner IS NULL AND ve.kind = 'event'").bind(eventId).all<VillageEventRow & { hub: string | null }>();
  for (const ve of results) {
    const group = (await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(ve.group_id).first<GroupRow>())!;
    if (deleted) {
      await env.DB.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id).run();
      await distribute(env, ctx, group, { type: 'event.removed', groupId: group.id, family: await asSent(env, '', ''), eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(env) });
      continue;
    }
    const updated = { ...ve, updated_at: now() };
    await env.DB.prepare('UPDATE village_events SET updated_at = ? WHERE id = ?').bind(updated.updated_at, ve.id).run();
    const msg = await eventMessage(env, updated);
    if (msg) await distribute(env, ctx, group, msg);
  }
}

export { rsvpMessage, commentMessage, asSent };

// Stay links use request/reply on the same inbox and credentials. The hub can relay without a
// copy of the trip. Both relay legs use current links, and the final reply must come from its signer.
export async function onVillageGroupLink(env: Env, groupId: string, family: string) {
  if (!isPeerUrl(env, family) || await originHidden(env, groupId, family) || await groupPending(env, groupId)) return null;
  const group = await env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(groupId).first<GroupRow>();
  if (!group || !(JSON.parse(group.families) as Family[]).some(f => f.url === family)) return null;
  return group.hub
    ? env.DB.prepare("SELECT * FROM village_links WHERE id = ? AND status = 'linked'").bind(group.hub).first<LinkRow>()
    : env.DB.prepare("SELECT l.* FROM village_links l JOIN village_group_links g ON g.link_id = l.id WHERE g.group_id = ? AND l.url = ? AND l.status = 'linked'").bind(groupId, family).first<LinkRow>();
}

async function askStayPeer(env: Env, via: LinkRow, m: StayLinkRequest) {
  const token = await tokenFor(env, via);
  if (!token) return null;
  try {
    const res = await post(env, via.url, '/api/village/inbox', m, token, 2500);
    const bytes = await readCapped(res, 4096);
    if (!res.ok || !bytes) return null;
    const parsed = StayLinkReply.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    const r = parsed.data;
    return r && r.nonce === m.nonce && r.from === m.toFamily && r.toFamily === m.from &&
      await signedBy(env, r, r.from, via.id) === true ? r : null;
  } catch { return null; }
}

export async function stayLinkExchange(env: Env, groupId: string, toFamily: string, query: StayLinkRequest['query']) {
  const from = selfUrl(env);
  const via = from && await onVillageGroupLink(env, groupId, toFamily);
  if (!from || !via) return null;
  const message = await signMessage(env, { type: 'trip.stay-link' as const, groupId, from, toFamily, nonce: crypto.randomUUID(), expires: Date.now() + 30_000, query });
  return (await askStayPeer(env, via, message))?.result ?? null;
}

export async function receiveStayLink(env: Env, body: unknown, auth: string | null) {
  const link = await linkOfToken(env, auth);
  if (!link || link.status !== 'linked' || !(await checkRate(env.DB, `village-stay-link:${link.id}`, 240, 3600_000))) return null;
  const { data: m } = StayLinkRequest.safeParse(body);
  const me = selfUrl(env), now = Date.now();
  if (!m || !me || m.from === me || m.from === m.toFamily || m.expires < now || m.expires > now + 60_000) return null;
  // The request must come directly from its signer, or via the hub for that signer.
  const via = await onVillageGroupLink(env, m.groupId, m.from);
  if (via?.id !== link.id || await signedBy(env, m, m.from, link.id) !== true ||
      (await onVillageGroupLink(env, m.groupId, m.from))?.id !== link.id) return null;
  return stayLinkWithin(async () => {
    if (m.toFamily !== me) {
      const group = await env.DB.prepare('SELECT hub FROM village_groups WHERE id = ?').bind(m.groupId).first<{ hub: string | null }>();
      if (group?.hub !== null) return null;
      const next = await onVillageGroupLink(env, m.groupId, m.toFamily);
      return next ? askStayPeer(env, next, m) : null;
    }
    const result = await replyToStayLink(env, m);
    return result && signMessage(env, { type: 'trip.stay-link.reply' as const, from: me, toFamily: m.from, nonce: m.nonce, result });
  }, 2000);
}
