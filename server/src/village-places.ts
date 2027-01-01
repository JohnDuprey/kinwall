// Workers-compatible. Picking a place to stay together on a shared trip (docs/using/village.md,
// migration 0216): every family on the trip suggests places and rates them, and the family that shared
// the trip chooses. Ratings never choose.
//
// What's sent, each signed by the family it's about and dated like a day plan entry (village-trips.ts):
// - 'trip.place': one suggestion, only SharedPlaceSchema's fields. 'trip.place.removed': its end, by its
//   own family or the family that shared the trip; it stays gone when an old message is replayed.
// - 'trip.rating': our family's average for one place and how many rated, of how many only while our
//   headcount is out ('trip.heads'); else 'of' repeats 'rated'. Never a person or one person's stars
//   (trip_place_stars stays here).
// - 'trip.heads': how many of us are coming, once we answered Going or Maybe; null takes it back.
// - 'trip.places' (the sharing family): the split, the chosen place, ratings closed.
// Never sent: notes, booking or its details, who added a place, who rated, who's coming.
// They're kept as village_trip_parts, so leaving, taking off, blocking and unsharing remove them.
import type { Env, WaitCtx } from './env.ts';
import { fetchRecipeImage } from './outbound.ts';
import { checkRate } from './ratelimit.ts';
import type { SharedPlace } from './village-trip-schemas.ts';
import { asSent, distribute, selfUrl, wireId, type GroupRow } from './village.ts';
import { onTrip, ownStamp, parts, see, seen, type Part, type TripShareRow } from './village-trips.ts';

export const MAX_PLACES = 20; // one family's suggestions on one trip
export const MAX_TRIP_PLACES = 100; // every family's
const MAX_RATINGS = 2 * MAX_TRIP_PLACES; // one family's ratings kept on one trip
const PLACES_PER_HOUR = 60; // new suggestions taken from one family, over all trips
const RATINGS_PER_HOUR = 300;
export const MAX_PLACE_IMAGE_BYTES = 1536 * 1024; // a hosted family's database keeps at most 2 MB in one value
const MAX_PLACE_IMAGES = 200; // kept in all; the oldest go first and are fetched again when looked at
export const MAX_PLACE_IMAGES_BYTES = 20 * 1024 * 1024; // and at most this together
const IMAGE_RETRY_MS = 86400_000; // a picture that couldn't be had is asked for again after this

type Family = { url: string; name: string };
type About = { groupId: string; tripId: string; family: Family };
export type PlaceMsg =
  | About & { type: 'trip.place'; tripFamily: string; updatedAt: string; place: SharedPlace }
  | About & { type: 'trip.place.removed'; tripFamily: string; placeFamily: string; placeId: string }
  | About & { type: 'trip.rating'; tripFamily: string; updatedAt: string; placeFamily: string; placeId: string } & Rating
  | About & { type: 'trip.heads'; tripFamily: string; updatedAt: string; count: number | null }
  | About & { type: 'trip.places'; at: string; split: Split; chosen: { family: string; id: string } | null; closed: boolean };
export type Split = 'family' | 'person';
export type Rating = { average: number | null; rated: number; of: number };
export type PlacePart = SharedPlace & { family: string; localId: string; ref: string };

// ---- score and split ----

const tenth = (n: number) => Math.round(n * 10) / 10;
const mean = (ns: number[]) => (ns.length ? tenth(ns.reduce((a, b) => a + b, 0) / ns.length) : null);
/** The average of the family averages: every family counts the same, one with no rating is left out. */
export const overallScore = (averages: (number | null)[]) => mean(averages.filter((a): a is number => a !== null));

/** What a place costs for this trip, in minor units; null when the listed price can't say (no dates for
 * a nightly or weekly price, nobody counted yet for a price per person, or not known what it's for). */
export function placeTotal(price: NonNullable<SharedPlace['price']>, nights: number | null, people: number): number | null {
  const times = price.basis === 'stay' ? 1 : price.basis === 'night' ? nights : price.basis === 'week' ? nights && nights / 7 : price.basis === 'person' ? people : null;
  return times ? Math.round(price.amountMinor * times) : null;
}
/** One share (a family's, or a person's) and what our family pays. */
export function splitPlace(total: number, mode: Split, n: { ways: number; people: number; ours: number | null }): { each: number | null; ours: number | null } {
  if (mode === 'family') { const each = n.ways ? Math.round(total / n.ways) : null; return { each, ours: each }; }
  if (!n.people) return { each: null, ours: null };
  return { each: Math.round(total / n.people), ours: n.ours === null ? null : Math.round((total * n.ours) / n.people) };
}
/** Nights between the trip's dates; null without both, or on a day trip. */
export function tripNights(from: string | null | undefined, to: string | null | undefined): number | null {
  const n = from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86400_000) : 0;
  return n > 0 ? n : null;
}

// ---- what's here ----

/** A place's name in the trip: whose it is ('' ours) and the id its family gave it. */
const refOf = (env: Env, family: string, id: string) => `${family === selfUrl(env) ? '' : family}|${id}`;
export async function tripPlaces(env: Env, tripId: string): Promise<PlacePart[]> {
  return (await parts(env, tripId, { kind: 'place' })).map((p) => ({ ...(JSON.parse(p.signed!) as SharedPlace), family: p.family, localId: p.local_id, ref: `${p.family}|${p.share_id}` }));
}
/** Who of us may rate: the people going, as in a stay vote; until anyone is picked, everyone in the
 * family. Never a pet or a helper. */
export async function raters(env: Env, tripId: string): Promise<string[]> {
  const d = JSON.parse((await env.DB.prepare('SELECT data FROM trips WHERE id = ?').bind(tripId).first<{ data: string }>())?.data ?? '{}') as { memberIds?: string[] };
  const { results } = await env.DB.prepare("SELECT id FROM members WHERE helper = 0 AND kind <> 'pet' ORDER BY sort, created_at").all<{ id: string }>();
  const all = results.map((r) => r.id), going = all.filter((id) => d.memberIds?.includes(id));
  return going.length ? going : all;
}
/** Our people's stars, by place (local id), only of those who may rate now. */
export async function ownStars(env: Env, tripId: string, who: string[]): Promise<Map<string, { memberId: string; stars: number }[]>> {
  const { results } = await env.DB.prepare('SELECT place_id, member_id, stars FROM trip_place_stars WHERE trip_id = ?').bind(tripId).all<{ place_id: string; member_id: string; stars: number }>();
  const out = new Map<string, { memberId: string; stars: number }[]>();
  for (const id of who) for (const r of results) if (r.member_id === id) out.set(r.place_id, [...(out.get(r.place_id) ?? []), { memberId: id, stars: r.stars }]);
  return out;
}
export const ownRating = (stars: { stars: number }[] | undefined, of: number): Rating => stars?.length ? { average: mean(stars.map((s) => s.stars)), rated: stars.length, of } : { average: null, rated: 0, of: 0 };
/** How many of us are coming, as the others may know it: only once we answered Going or Maybe. */
export async function ownHeads(env: Env, ve: TripShareRow): Promise<number | null> {
  const said = await env.DB.prepare("SELECT 1 FROM village_rsvps WHERE event_id = ? AND family = '' AND occurrence = '' AND answer IN ('yes', 'maybe')").bind(ve.id).first();
  if (!said) return null;
  const n = (await env.DB.prepare("SELECT count(*) AS n FROM members WHERE id IN (SELECT value FROM trips, json_each(trips.data, '$.memberIds') WHERE trips.id = ?)").bind(ve.event_id).first<{ n: number }>())?.n;
  return n ? Math.min(n, 100) : null;
}

// One fetch at a time for each picture: several devices open a trip at once.
const fetching = new WeakMap<object, Map<string, Promise<PlaceImage>>>();
type PlaceImage = { type: string; data: Uint8Array<ArrayBuffer> } | { error: string; status: 400 | 502 };
/** A suggestion's picture: from its site the first time someone looks, then the copy kept here. */
export async function placeImage(env: Env, tripId: string, p: PlacePart): Promise<PlaceImage> {
  const url = p.image!, gone = { error: 'stay picture unavailable', status: 502 } as const;
  const kept = await env.DB.prepare('SELECT type, data, at FROM village_place_images WHERE trip_id = ? AND place_id = ? AND url = ?').bind(tripId, p.localId, url).first<{ type: string; data: ArrayBuffer | Uint8Array<ArrayBuffer>; at: string }>();
  if (kept?.data.byteLength) return { type: kept.type, data: new Uint8Array(kept.data) };
  if (kept && Date.parse(kept.at) > Date.now() - IMAGE_RETRY_MS) return gone;
  const running = fetching.get(env.DB) ?? new Map<string, Promise<PlaceImage>>();
  fetching.set(env.DB, running);
  const key = JSON.stringify([tripId, p.localId, url]);
  const work = running.get(key) ?? (async (): Promise<PlaceImage> => {
    const res = await fetchRecipeImage({ ...env, ALLOW_PRIVATE_FEED_URLS: undefined }, url, 'stay picture', MAX_PLACE_IMAGE_BYTES);
    const got = 'error' in res ? { type: '', data: new Uint8Array(0) } : { type: res.type, data: res.image };
    await env.DB.batch([ // only while the place is still here with this picture
      env.DB.prepare(`INSERT INTO village_place_images (trip_id, place_id, url, type, data, at) SELECT trip_id, local_id, ?, ?, ?, ? FROM village_trip_parts WHERE trip_id = ? AND kind = 'place' AND local_id = ? AND json_extract(signed, '$.image') = ?
        ON CONFLICT(trip_id, place_id) DO UPDATE SET url = excluded.url, type = excluded.type, data = excluded.data, at = excluded.at`).bind(url, got.type, got.data, new Date().toISOString(), tripId, p.localId, url),
      env.DB.prepare(`DELETE FROM village_place_images WHERE rowid IN (SELECT id FROM (SELECT rowid AS id, count(*) OVER newest AS n, sum(length(data)) OVER newest AS bytes
        FROM village_place_images WINDOW newest AS (ORDER BY at DESC, rowid DESC ROWS UNBOUNDED PRECEDING)) WHERE n > ? OR bytes > ?)`).bind(MAX_PLACE_IMAGES, MAX_PLACE_IMAGES_BYTES),
    ]);
    return 'error' in res ? res : got;
  })().finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

// ---- what we send ----

const about = async (env: Env, ve: TripShareRow) => ({ groupId: ve.group_id, tripId: wireId(ve), family: await asSent(env, '', '') });
const aboutTrip = async (env: Env, ve: TripShareRow) => ({ ...(await about(env, ve)), tripFamily: ve.owner ?? selfUrl(env)! });
const ratingMessage = async (env: Env, ve: TripShareRow, p: Pick<Part, 'share_id' | 'updated_at' | 'signed'>) => {
  const [family, placeId] = splitRef(p.share_id);
  return { type: 'trip.rating', ...(await aboutTrip(env, ve)), updatedAt: p.updated_at, placeFamily: family || selfUrl(env)!, placeId, ...(JSON.parse(p.signed!) as Rating) };
};
const splitRef = (ref: string) => { const at = ref.lastIndexOf('|'); return [ref.slice(0, at), ref.slice(at + 1)] as const; };
const headsMessage = async (env: Env, ve: TripShareRow, p: Pick<Part, 'updated_at' | 'signed'>) => ({ type: 'trip.heads', ...(await aboutTrip(env, ve)), updatedAt: p.updated_at, ...(JSON.parse(p.signed!) as { count: number | null }) });
async function decidedMessage(env: Env, ve: TripShareRow) {
  const [family, id] = ve.place_chosen ? splitRef(ve.place_chosen) : [];
  return { type: 'trip.places', ...(await about(env, ve)), at: ve.places_at!, split: ve.place_split ?? 'family', chosen: id ? { family: family || selfUrl(env)!, id } : null, closed: !!ve.places_closed };
}
/** Keeps a part when it's newer than what's here. */
const keep = (env: Env, tripId: string, kind: Part['kind'], family: string, shareId: string, localId: string, at: string, value: unknown) =>
  env.DB.prepare('INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at, signed) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at, signed = excluded.signed WHERE excluded.updated_at > village_trip_parts.updated_at')
    .bind(tripId, kind, family, shareId, localId, at, JSON.stringify(value));

/** After any change to a shared trip here (village-trips.ts tripChanged: stars, who's going, our
 * answer): our rating of each place and our headcount, sent when they aren't what we last said. */
export async function syncPlaces(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow): Promise<void> {
  const tripId = ve.event_id;
  const last = new Map((await parts(env, tripId, { family: '' })).map((p) => [`${p.kind}:${p.share_id}`, p]));
  const say = async (kind: 'rating' | 'heads', shareId: string, value: unknown, silent: boolean, message: typeof ratingMessage | typeof headsMessage) => {
    const prev = last.get(`${kind}:${shareId}`), signed = JSON.stringify(value);
    if (prev ? prev.signed === signed : silent) return; // said already, or nothing to say yet
    const p = { share_id: shareId, updated_at: ownStamp(ve, prev?.updated_at), signed };
    await keep(env, tripId, kind, '', shareId, shareId, p.updated_at, value).run();
    await distribute(env, ctx, group, await message(env, ve, p));
  };
  const places = await tripPlaces(env, tripId), count = await ownHeads(env, ve);
  if (places.length) {
    const who = await raters(env, tripId), stars = await ownStars(env, tripId, who);
    for (const p of places) { const mine = stars.get(p.localId), r = ownRating(mine, count === null ? mine?.length ?? 0 : who.length); await say('rating', p.ref, r, !r.rated, ratingMessage); }
  }
  await say('heads', 'heads', { count }, count === null, headsMessage);
}

/** Our suggestions, ratings, headcount and (our trip) what we decided, to families just on it. */
export async function sendOwnPlaces(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow, route: { to?: string[] }): Promise<void> {
  if (!ve.owner && ve.places_at) await distribute(env, ctx, group, { ...(await decidedMessage(env, ve)), ...route });
  const ours = await parts(env, ve.event_id, { family: '' });
  for (const p of ours) {
    if (p.kind === 'place') await distribute(env, ctx, group, { type: 'trip.place', ...(await aboutTrip(env, ve)), updatedAt: p.updated_at, place: JSON.parse(p.signed!), ...route });
    if (p.kind === 'rating') await distribute(env, ctx, group, { ...(await ratingMessage(env, ve, p)), ...route });
    if (p.kind === 'heads') await distribute(env, ctx, group, { ...(await headsMessage(env, ve, p)), ...route });
  }
}

/** A suggestion of ours, new or changed. */
export async function savePlace(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow, place: SharedPlace): Promise<void> {
  const [prev] = await parts(env, ve.event_id, { kind: 'place', family: '', shareId: place.id });
  const at = ownStamp(ve, prev?.updated_at);
  await keep(env, ve.event_id, 'place', '', place.id, place.id, at, place).run();
  await distribute(env, ctx, group, { type: 'trip.place', ...(await aboutTrip(env, ve)), updatedAt: at, place });
}
/** Takes a suggestion off for every family: one of ours, or anyone's on our trip (the caller checks). */
export async function removePlace(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow, p: PlacePart): Promise<void> {
  await env.DB.batch([...dropPlace(env, ve.event_id, p.family, p.id), see(env, placeKey(env, ve, p.family, p.id), ve.group_id, p.family)]);
  await distribute(env, ctx, group, { type: 'trip.place.removed', ...(await aboutTrip(env, ve)), placeFamily: p.family || selfUrl(env)!, placeId: p.id });
}
/** What we decided on our trip: the split, the chosen place (its ref), ratings closed. */
export async function decidePlaces(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow, set: { split?: Split; chosen?: string | null; closed?: boolean }): Promise<void> {
  if (set.split) ve.place_split = set.split;
  if (set.chosen !== undefined) ve.place_chosen = set.chosen;
  if (set.closed !== undefined) ve.places_closed = set.closed ? 1 : 0;
  ve.places_at = ownStamp(ve, ve.places_at);
  await env.DB.prepare('UPDATE village_events SET place_split = ?, place_chosen = ?, places_closed = ?, places_at = ? WHERE id = ?').bind(ve.place_split ?? 'family', ve.place_chosen ?? null, ve.places_closed ?? 0, ve.places_at, ve.id).run();
  await distribute(env, ctx, group, await decidedMessage(env, ve));
}

/** Just before a message goes out (village.ts deliverable): still what's here, and (on our own trip in
 * a group we made, where the link is the family itself) to a family still on it. */
export async function placeDeliverable(env: Env, ve: TripShareRow, group: GroupRow, linkId: string, m: Record<string, any>, family: string): Promise<boolean> {
  if (!group.hub && !ve.owner) {
    const url = (await env.DB.prepare('SELECT url FROM village_links WHERE id = ?').bind(linkId).first<{ url: string }>())?.url;
    if (!url || !(await onTrip(env, ve, url))) return false;
  }
  if (m.type === 'trip.places') return ve.places_at === new Date(m.at).toISOString();
  const kind = m.type.slice('trip.'.length) as Part['kind'];
  const shareId = kind === 'place' ? m.place.id : kind === 'rating' ? refOf(env, m.placeFamily, m.placeId) : 'heads';
  const [p] = await parts(env, ve.event_id, { kind, family, shareId });
  return p?.updated_at === new Date(m.updatedAt).toISOString();
}

// ---- taking it apart ----

// A suggestion taken off stays off when replayed, also after leaving and coming back.
const placeKey = (env: Env, ve: TripShareRow, family: string, id: string) => `tripplace:${ve.group_id}:${ve.owner ?? selfUrl(env)}:${wireId(ve)}:${family}:${id}`;
/** One suggestion, with every family's rating of it and our stars. */
function dropPlace(env: Env, tripId: string, family: string, id: string) {
  return [
    env.DB.prepare("DELETE FROM trip_place_stars WHERE trip_id = ?1 AND place_id IN (SELECT local_id FROM village_trip_parts WHERE trip_id = ?1 AND kind = 'place' AND family = ?2 AND share_id = ?3)").bind(tripId, family, id),
    env.DB.prepare("DELETE FROM village_trip_parts WHERE trip_id = ? AND kind = 'rating' AND share_id = ?").bind(tripId, `${family}|${id}`),
    env.DB.prepare("DELETE FROM village_trip_parts WHERE trip_id = ? AND kind = 'place' AND family = ? AND share_id = ?").bind(tripId, family, id),
  ];
}
/** What hangs on one family's suggestions (ratings by anyone, our stars), before its own parts go. */
export function dropPlacesWrites(env: Env, tripId: string, family: string) {
  return [
    env.DB.prepare("DELETE FROM trip_place_stars WHERE trip_id = ?1 AND place_id IN (SELECT local_id FROM village_trip_parts WHERE trip_id = ?1 AND kind = 'place' AND family = ?2)").bind(tripId, family),
    env.DB.prepare("DELETE FROM village_trip_parts WHERE trip_id = ?1 AND kind = 'rating' AND substr(share_id, 1, length(?2) + 1) = ?2 || '|'").bind(tripId, family),
  ];
}

// ---- receiving ----

/** Another family's word on the places of a trip here (village-trips.ts applyTrip: signed, and a trip we have). */
export async function applyPlace(env: Env, ve: TripShareRow, m: PlaceMsg, linkId: string | null): Promise<boolean | 'refused'> {
  const db = env.DB, family = m.family.url, tripId = ve.event_id;
  if (m.type === 'trip.places') {
    if (ve.owner !== family) return 'refused';
    const res = await db.prepare("UPDATE village_events SET place_split = ?, place_chosen = ?, places_closed = ?, places_at = ? WHERE id = ? AND coalesce(places_at, '') < ?")
      .bind(m.split, m.chosen && refOf(env, m.chosen.family, m.chosen.id), m.closed ? 1 : 0, m.at, ve.id, m.at).run();
    return res.meta.changes > 0;
  }
  if (m.type === 'trip.place.removed') {
    if (family !== m.placeFamily && family !== ve.owner) return 'refused';
    if (!(await onTrip(env, ve, family))) return false;
    const of = m.placeFamily === selfUrl(env) ? '' : m.placeFamily;
    const had = (await parts(env, tripId, { kind: 'place', family: of, shareId: m.placeId })).length > 0;
    await see(env, placeKey(env, ve, of, m.placeId), ve.group_id, family, linkId, had).run();
    await db.batch(dropPlace(env, tripId, of, m.placeId));
    return true;
  }
  if (!(await onTrip(env, ve, family, m.updatedAt))) return false;
  const count = async (kind: Part['kind'], of?: string) => (await db.prepare(`SELECT count(*) AS n FROM village_trip_parts WHERE trip_id = ? AND kind = ? AND family = coalesce(?, family)`).bind(tripId, kind, of ?? null).first<{ n: number }>())?.n ?? 0;
  if (m.type === 'trip.heads') return (await keep(env, tripId, 'heads', family, 'heads', 'heads', m.updatedAt, { count: m.count }).run()).meta.changes > 0;
  if (m.type === 'trip.rating') {
    // Kept even when its place isn't here yet: the two come from different families, in any order.
    const ref = refOf(env, m.placeFamily, m.placeId);
    if (await seen(env, placeKey(env, ve, splitRef(ref)[0], m.placeId))) return false;
    if (!(await parts(env, tripId, { kind: 'rating', family, shareId: ref })).length && ((await count('rating', family)) >= MAX_RATINGS || !(await checkRate(db, `village-trip-ratings:${family}`, RATINGS_PER_HOUR, 3600_000)))) return false;
    return (await keep(env, tripId, 'rating', family, ref, ref, m.updatedAt, { average: m.average === null ? null : tenth(m.average), rated: m.rated, of: m.of }).run()).meta.changes > 0;
  }
  if (await seen(env, placeKey(env, ve, family, m.place.id))) return false;
  const [prev] = await parts(env, tripId, { kind: 'place', family, shareId: m.place.id });
  if (!prev && ((await count('place', family)) >= MAX_PLACES || (await count('place')) >= MAX_TRIP_PLACES || !(await checkRate(db, `village-trip-places:${family}`, PLACES_PER_HOUR, 3600_000)))) return false;
  return (await keep(env, tripId, 'place', family, m.place.id, prev?.local_id ?? crypto.randomUUID(), m.updatedAt, m.place).run()).meta.changes > 0;
}
