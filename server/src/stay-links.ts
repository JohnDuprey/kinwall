import { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Env } from './env.ts';
import { isConnectedApp, requestKey } from './auth.ts';
import { tripVisible } from './trip-audience.ts';
import { readFeatures } from './routes/settings.ts';
import { groupPending, onVillageGroupLink, selfUrl, stayLinkExchange, villageObject, wireId } from './village.ts';
import { onTrip, parts, sharedTrip, tripPayload, type TripShareRow } from './village-trips.ts';
import { readStayLink, STAY_ID, stayLinkUrl } from './stay-link-address.ts';
import { checkRate } from './ratelimit.ts';
import type { SharedTrip } from './village-trip-schemas.ts';

type C = Context<{ Bindings: Env }>;
const Id = z.string().regex(STAY_ID);
const Family = z.string().max(300);
const Target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('place'), id: Id, author: Family }),
  z.object({ kind: z.literal('stay'), id: Id, group: Id }),
]);
type Target = z.infer<typeof Target>;
const Trip = z.object({ share: Id, owner: Family, since: z.string().max(50).nullable() });
const Lookup = Trip.extend({ target: Target, present: z.boolean() });
const Check = z.object({ present: z.boolean(), planAt: z.string().max(50).optional() });
const Query = z.discriminatedUnion('action', [
  z.object({ action: z.literal('lookup'), code: Id }),
  z.object({ action: z.literal('check'), link: Lookup, creator: Family, since: z.string().max(50).nullable(), viewer: Family.optional() }),
]);
export const StayLinkRequest = z.object({
  type: z.literal('trip.stay-link'), groupId: Id, from: Family, toFamily: Family, nonce: Id,
  expires: z.number().int(), query: Query, sig: z.string().max(86),
}).strict();
export type StayLinkRequest = z.infer<typeof StayLinkRequest>;
export const StayLinkReply = z.object({
  type: z.literal('trip.stay-link.reply'), from: Family, toFamily: Family, nonce: Id,
  result: z.union([Lookup, Check]), sig: z.string().max(86),
}).strict();
export type StayLinkReply = z.infer<typeof StayLinkReply>;

export const StayDestination = z.object({ trip: z.string(), part: z.enum(['stays', 'places']), place: z.string().nullable(), removed: z.boolean() });
type Destination = z.infer<typeof StayDestination>;
type Link = { code: string; trip_id: string; kind: 'stay' | 'place'; local_id: string; share: string; group_id: string; target: string };
const tripRow = (env: Env, id: string) => env.DB.prepare('SELECT id, data FROM trips WHERE id = ?').bind(id).first<{ id: string; data: string }>();
const linkRow = (env: Env, code: string) => env.DB.prepare('SELECT * FROM trip_stay_links WHERE code = ?').bind(code).first<Link>();
const stayRow = (env: Env, trip: string, id: string) => env.DB.prepare('SELECT group_id FROM trip_stays WHERE trip_id = ? AND id = ?').bind(trip, id).first<{ group_id: string }>();
const canUse = async (c: C) => {
  const key = await requestKey(c);
  return !!key && !key.media && !(await isConnectedApp(c)) && !!(await readFeatures(c.env.DB)).trips;
};
async function sees(c: C, id: string) {
  const row = await tripRow(c.env, id);
  const visible = await tripVisible(c, row ? { ...JSON.parse(row.data), id: row.id } : {});
  return !!row && visible;
}

async function active(env: Env, ve: TripShareRow) {
  const features = await readFeatures(env.DB);
  if (!features.trips || !features.village || await groupPending(env, ve.group_id)) return false;
  const row = await tripRow(env, ve.event_id);
  return !!row && (JSON.parse(row.data).audience ?? 'everyone') === 'everyone' &&
    !!(ve.owner ? ve.updated_at && await onVillageGroupLink(env, ve.group_id, ve.owner) : true);
}

const mirrorStays = (ve: TripShareRow): SharedTrip['stays'] =>
  (ve.signed ? JSON.parse(ve.signed).trip?.stays : null) ?? [];

async function placeAt(env: Env, ve: TripShareRow, target: Target, planAt?: string): Promise<string | null> {
  const trip = ve.event_id;
  if (target.kind === 'place') {
    const family = target.author === selfUrl(env) ? '' : target.author;
    return (await parts(env, trip, { kind: 'place', family, shareId: target.id }))[0]?.local_id ?? null;
  }
  if (!ve.owner) {
    const plan = await tripPayload(env, ve);
    return plan?.stays.some(p => p.id === target.group && p.optionId === target.id) ? target.id : null;
  }
  // A plan received before stay links won't name its option. It can use the group mapping only
  // when the owner confirms that this exact plan version still describes the chosen option.
  if (!mirrorStays(ve).some(p => p.id === target.group && (p.optionId === target.id || (!p.optionId && planAt === ve.updated_at)))) return null;
  const group = (await parts(env, trip, { kind: 'stay', family: ve.owner, shareId: target.group }))[0]?.local_id;
  return group ? (await env.DB.prepare('SELECT id FROM trip_stays WHERE trip_id = ? AND group_id = ?').bind(trip, group).first<{ id: string }>())?.id ?? null : null;
}

async function targetFor(env: Env, ve: TripShareRow, kind: Link['kind'], id: string, stay: { group_id: string } | null): Promise<Target | null> {
  if (kind === 'place') {
    const p = (await parts(env, ve.event_id, { kind })).find(p => p.local_id === id);
    return p ? { kind, id: p.share_id, author: p.family || selfUrl(env)! } : null;
  }
  if (!stay) return null;
  if (!ve.owner) return { kind, id, group: stay.group_id };
  const p = (await parts(env, ve.event_id, { kind, family: ve.owner })).find(p => p.local_id === stay.group_id);
  if (!p) return null;
  const shared = mirrorStays(ve).find(s => s.id === p.share_id);
  return shared?.optionId ? { kind, id: shared.optionId, group: p.share_id } : null;
}

export async function makeStayLink(c: C, trip: string, kind: Link['kind'], id: string) {
  if (!(await canUse(c)) || !(await sees(c, trip))) return null;
  const env = c.env, me = selfUrl(env);
  const stay = kind === 'stay' ? await stayRow(env, trip, id) : null;
  const ve = await sharedTrip(env, trip);
  const candidate = me && ve && await active(env, ve) ? await targetFor(env, ve, kind, id, stay) : null;
  const target = candidate && ve && await placeAt(env, ve, candidate) === id ? candidate : null;
  if (kind === 'place' ? !target : !stay) return null;
  const share = target && ve ? ve.id : '', group = target && ve ? ve.group_id : '';
  const row = await env.DB.prepare(`INSERT INTO trip_stay_links (code, trip_id, kind, local_id, share, group_id, target)
    SELECT ?,id,?,?,?,?,? FROM trips WHERE id = ? ON CONFLICT(trip_id, kind, local_id, share, target) DO UPDATE SET code = code RETURNING code`)
    .bind(crypto.randomUUID(), kind, id, share, group, target ? JSON.stringify(target) : '', trip).first<{ code: string }>();
  return row ? { url: stayLinkUrl(me ?? new URL(c.req.url).origin, row.code, group), shared: !!share } : null;
}

const destination = (trip: string, kind: Link['kind'], place: string | null): Destination =>
  ({ trip, part: kind === 'stay' ? 'stays' : 'places', place, removed: place === null });
const about = (env: Env, ve: TripShareRow) => ({ share: wireId(ve), owner: ve.owner ?? selfUrl(env)!, since: ve.invited_at ?? null });
async function accepted(env: Env, ve: TripShareRow, family: string, since?: string | null) {
  if (family === selfUrl(env)) return !ve.owner && since == null;
  if (!(await onVillageGroupLink(env, ve.group_id, family)) || !(await onTrip(env, ve, family))) return false;
  if (ve.owner || since === undefined) return true;
  const row = await env.DB.prepare("SELECT invited_at FROM village_trip_audience WHERE share = ? AND family = ? AND state = 'accepted'").bind(ve.id, family).first<{ invited_at: string | null }>();
  return !!row && row.invited_at === since;
}

async function keptShare(env: Env, link: Link): Promise<TripShareRow | null> {
  const ve = await sharedTrip(env, link.trip_id);
  return ve && ve.id === link.share && ve.group_id === link.group_id && await active(env, ve) ? ve : null;
}

/** Called only after the inbox has checked the token, signature, and live membership in the group. */
export async function replyToStayLink(env: Env, m: StayLinkRequest) {
  const q = m.query;
  if (q.action === 'lookup') {
    const link = await linkRow(env, q.code);
    if (!link?.share || link.group_id !== m.groupId) return null;
    const ve = await keptShare(env, link);
    if (!ve || !(await accepted(env, ve, m.from))) return null;
    const target = Target.parse(JSON.parse(link.target));
    const info = { ...about(env, ve), target, present: !!(await placeAt(env, ve, target)) };
    // A guest's last roster can be stale. Ask the owner before disclosing even a link's routing IDs.
    if (!ve.owner) return info;
    const checked = await stayLinkExchange(env, m.groupId, ve.owner, {
      action: 'check', link: info, creator: m.toFamily, since: info.since, viewer: m.from,
    });
    if (!checked || !(await keptShare(env, link))) return null;
    return { ...info, present: info.present && checked.present };
  }
  if (q.link.owner !== selfUrl(env)) return null;
  const ve = await villageObject(env, m.groupId, q.link.share, q.link.owner) as TripShareRow | null;
  if (ve?.kind !== 'trip' || ve.owner || !(await active(env, ve)) ||
      !(await accepted(env, ve, m.from, q.since)) || !(await accepted(env, ve, q.creator, q.link.since)) ||
      (q.viewer && !(await accepted(env, ve, q.viewer)))) return null;
  const target = q.link.target;
  const present = !!(await placeAt(env, ve, target));
  if (!present || target.kind !== 'stay' || !ve.signed) return { present };
  const last = (JSON.parse(ve.signed) as SharedTrip).stays?.find(s => s.id === target.group);
  if (!last || last.optionId) return { present };
  const current = (await tripPayload(env, ve))?.stays.find(s => s.optionId === target.id);
  const matches = current && current.id === last.id && current.name === last.name && current.area === last.area &&
    current.checkIn === last.checkIn && current.checkOut === last.checkOut;
  return matches ? { present, planAt: ve.updated_at } : { present };
}

async function remoteDestination(c: C, source: string, code: string, group: string) {
  const env = c.env;
  // An invite alone never creates a village_events trip. Avoid any outbound work without a local copy in the group.
  const hasCopy = await env.DB.prepare("SELECT 1 FROM village_events WHERE kind = 'trip' AND group_id = ? LIMIT 1").bind(group).first();
  if (!hasCopy || !(await readFeatures(env.DB)).village || !(await onVillageGroupLink(env, group, source))) return null;
  const lookup = Lookup.safeParse(await stayLinkExchange(env, group, source, { action: 'lookup', code }));
  if (!lookup.success) return null;
  const link = lookup.data;
  const ve = await villageObject(env, group, link.share, link.owner) as TripShareRow | null;
  if (ve?.kind !== 'trip' || !(await sees(c, ve.event_id)) || !(await active(env, ve))) return null;
  let local = await placeAt(env, ve, link.target);
  let present: boolean;
  if (!ve.owner) {
    if (!(await accepted(env, ve, source, link.since))) return null;
    present = !!local;
  } else {
    const checked = await stayLinkExchange(env, group, ve.owner, { action: 'check', link, creator: source, since: ve.invited_at ?? null });
    if (!checked || !(await sees(c, ve.event_id)) || (await sharedTrip(env, ve.event_id))?.id !== ve.id) return null;
    present = checked.present;
    if (present && !local) {
      const proof = Check.parse(checked).planAt;
      if (proof) local = await placeAt(env, ve, link.target, proof);
    }
  }
  // A published place can be on its way to this copy. Treat it as unavailable until it arrives.
  if (present && link.present && !local) return null;
  return destination(ve.event_id, link.target.kind, present && link.present ? local : null);
}

async function localDestination(c: C, code: string, group: string | null) {
  const env = c.env;
  const link = await linkRow(env, code);
  const visible = await sees(c, link?.trip_id ?? '');
  if (!link || !visible || (link.group_id || null) !== group) return null;
  if (!link.share) return destination(link.trip_id, link.kind, await stayRow(env, link.trip_id, link.local_id) ? link.local_id : null);
  const ve = await keptShare(env, link);
  if (!ve) return null;
  return destination(link.trip_id, link.kind, await placeAt(env, ve, Target.parse(JSON.parse(link.target))));
}

// The same latency floor for misses within one route. Bound outbound reads so a slow peer cannot
// turn one rejection into a link-existence signal. Private local successes may finish after the floor.
export async function stayLinkWithin<T>(work: () => Promise<T | null>, budget: number, bounded = true): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>(done => { timer = setTimeout(() => done(null), budget); });
  try {
    const find = work();
    const result = bounded ? await Promise.race([find, deadline]) : await find;
    return result ?? await deadline;
  } finally { clearTimeout(timer); }
}

export async function openStayLink(c: C, input: string): Promise<Destination | null> {
  if (!(await canUse(c))) return null;
  const link = readStayLink(input);
  const env = c.env;
  const local = !link || link.origin === (selfUrl(env) ?? new URL(c.req.url).origin);
  return stayLinkWithin(async () => {
    if (!link) return null;
    if (local) return localDestination(c, link.code, link.group);
    if (!link.group || !(await checkRate(env.DB, 'stay-links-open', 120, 3600_000))) return null;
    return remoteDestination(c, link.origin, link.code, link.group);
  }, local ? 120 : 3500, !local);
}
