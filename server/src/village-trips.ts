// Workers-compatible. Shared trips in the village (docs/using/village.md, migration 0199). A shared
// trip is a village_events row of kind 'trip' whose event_id is the trip here: our own trip on the
// family that shared it, a copy (a real trips row, read-only where it came from them) everywhere else.
// Answers and comments are the events' own (village.ts apply), one answer per family ('' occurrence).
//
// What's sent is built field by field (tripPayload, entryPayload), never by copying a trip:
// - 'trip' (from the family that shared it): name, emoji, status, dates or the words for when, place,
//   stops (label, town, time zone, dates); with "Where we're staying", each chosen stay's name, area
//   and nights; with "Our travel times", each leg's kind, from and to, times, carrier and number.
// - 'trip.entry' (from any family in the group): one day plan entry, its title, day, time, time zone
//   and place. Each belongs to the family that added it and is signed by it.
// - 'trip.place', 'trip.rating', 'trip.heads', 'trip.places': picking a place together (village-places.ts).
// - 'trip.removed', 'trip.entry.removed': taken back. An entry is removed by its own family, or by the
//   family that shared the trip. What's removed stays removed when an old message is replayed.
// Never sent: descriptions, notes, links and prices (but a suggested place's), bookings and booking details, home and pet care,
// lists, away days, stay candidates and votes, interest marks, people, ideas with no day, and plan
// entries linked to meals, outings or events.
//
// Invitations (migration 0211). Sharing a trip invites families of the group, picked one by one; the rest
// get nothing about it. Until a family accepts, it gets only 'trip.invite': the name, dates and place,
// from the family that invited it. Everything else about the trip goes only to the families on it
// (village_trip_audience on the family that shared it; the copy's audience everywhere else), so each
// message names who the group's maker passes it on to (`to`, never signed: village.ts distributeWrites).
// - 'trip.invite' / 'trip.invite.removed' (the sharing family): an invitation to one family, its end.
// - 'trip.reply' / 'trip.reply.removed' (the invited family, for itself only): yes; no, or leaving.
// - 'trip.audience' (the sharing family, to the families on it): who's on it, each since its invitation.
//   What a family no longer listed added, answered and said goes from every copy, and only what a
//   family said since its invitation is taken, so an invitation again starts clean.
// Each family sends its own day plan entries, answer and comments to a family that joins the trip.
// Replayed or crossing messages: an invitation declined, left or canceled stays over (village_seen), a
// copy is made only by accepting here, and nothing about a trip lands on a family that isn't on it.
import { waitUntil, type Env, type WaitCtx } from './env.ts';
import { publish } from './bus.ts';
import { recordNotification } from './notify.ts';
import { checkRate, rateUsed } from './ratelimit.ts';
import { familyLang, words } from './i18n.ts';
import { ItemInputSchema, LegInputSchema, StayGroupInputSchema, StayInputSchema, StopInputSchema, TripInputSchema } from './travel-schemas.ts';
import { InvitePreviewSchema, SharedEntrySchema, SharedTripSchema, MAX_LEGS, MAX_STAYS, MAX_STOPS, type InvitePreview, type SharedEntry, type SharedTrip } from './village-trip-schemas.ts';
import { applyPlace, dropPlacesWrites, sendOwnPlaces, syncPlaces, type PlaceMsg } from './village-places.ts';
import { asSent, commentMessage, distribute, familyLabel, distributeWrites, flushVillage, relayedBy, rsvpMessage, selfUrl, villageName, villageObject, localShareId, wireId, type GroupRow, type VillageEventRow } from './village.ts';

export type TripShareRow = VillageEventRow & { kind: string; share_stays: number; share_legs: number; invited_at?: string | null; audience?: string | null; audience_at?: string | null; place_split?: 'family' | 'person'; place_chosen?: string | null; places_closed?: number; places_at?: string | null };
type OnIt = { url: string; since: string | null };
export type AudienceRow = { share: string; family: string; state: 'invited' | 'accepted' | 'declined' | 'left'; invited_at: string | null; at: string };
export type InviteRow = { id: string; group_id: string; owner: string; trip_id: string; invited_at: string; updated_at: string; preview: string; created_at: string };
// The last three (village-places.ts) have no row of their own: what's shown is in signed.
export type Part = { trip_id: string; kind: 'stop' | 'stay' | 'leg' | 'entry' | 'place' | 'rating' | 'heads'; family: string; share_id: string; local_id: string; updated_at: string; signed: string | null };
type Family = { url: string; name: string };

export const MAX_ENTRIES = 200; // one family's entries on one trip
const ENTRIES_PER_HOUR = 300; // new entries one family adds, over all trips
const MAX_TRIPS = 50; // trips one family can share into one group
const ENTRY_DAYS = 31; // how far an entry may be from the trip's dates
const INVITES_PER_WEEK = 3; // invitations (and invitations again) to one family for one trip: nobody is nagged
const INVITES_PER_HOUR = 60; // invitations we send, over all trips
const INVITES_IN_PER_DAY = 30; // invitations one family can send us, over all trips
const now = () => new Date().toISOString();
const DAY = 86400_000;

export const sharedTrip = (env: Env, tripId: string) => env.DB.prepare("SELECT * FROM village_events WHERE kind = 'trip' AND event_id = ? ORDER BY extra_share IS NOT NULL, rowid").bind(tripId).first<TripShareRow>();
/** When our own answer, comment or entry on a trip copy is dated: now, but never before the invitation
 * we accepted (the sharer dates that by its clock, and families on the trip refuse anything older), and
 * after `prev`, our last version of the same thing, so a change still wins while our clock is behind. */
export function ownStamp(ve: { owner: string | null; invited_at?: string | null }, prev?: string | null): string {
  let t = Date.now();
  if (ve.owner && ve.invited_at) t = Math.max(t, Date.parse(ve.invited_at));
  if (prev) t = Math.max(t, Date.parse(prev) + 1);
  return new Date(t).toISOString();
}
/** A trip's parts here: all, or of one kind ('plan': stops, stays and travel), one family's (or every
 * other family's), one entry. Filtered in SQL on the primary key (trip_id, kind, family, share_id), so
 * a busy trip isn't read whole for one entry. */
export async function parts(env: Env, tripId: string, of: { kind?: Part['kind'] | 'plan'; family?: string; others?: true; shareId?: string } = {}): Promise<Part[]> {
  const where = ['trip_parts.trip_id = ?'], args: string[] = [tripId];
  if (of.kind === 'plan') where.push("trip_parts.kind IN ('stop', 'stay', 'leg')");
  else if (of.kind) { where.push('trip_parts.kind = ?'); args.push(of.kind); }
  if (of.family !== undefined) { where.push('trip_parts.family = ?'); args.push(of.family); }
  else if (of.others) where.push("trip_parts.family <> ''");
  if (of.shareId) { where.push('trip_parts.share_id = ?'); args.push(of.shareId); }
  const { results } = await env.DB.prepare(`SELECT * FROM village_trip_parts AS trip_parts WHERE ${where.join(' AND ')}`).bind(...args).all<Part>();
  return results;
}
/** How many day plan entries a family has on a trip here (MAX_ENTRIES). */
const entryCount = async (env: Env, tripId: string, family: string) =>
  (await env.DB.prepare("SELECT count(*) AS n FROM village_trip_parts WHERE trip_id = ? AND kind = 'entry' AND family = ?").bind(tripId, family).first<{ n: number }>())?.n ?? 0;
const loadGroup = (env: Env, id: string) => env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(id).first<GroupRow>();
/** Only a trip everyone in the family can see is shared: checked when sharing, when building what
 * we send, and again just before delivery. */
export const everyoneSees = async (env: Env, tripId: string) =>
  ((await env.DB.prepare("SELECT coalesce(json_extract(data, '$.audience'), 'everyone') AS a FROM trips WHERE id = ?").bind(tripId).first<{ a: string }>())?.a ?? 'everyone') === 'everyone';
/** Stopping sharing one of our trips, as writes for the caller's batch (with the change that made it
 * private, so the two happen together): other families' entries leave it, the share goes (its unsent
 * messages are canceled by trigger), and each family is told to take its copy back. */
export async function unshareWrites(env: Env, ve: TripShareRow) {
  const db = env.DB;
  const group = await loadGroup(env, ve.group_id);
  const list = await parts(env, ve.event_id, { others: true });
  return [
    ...dropParts(env, ve.event_id, list),
    db.prepare('DELETE FROM village_trip_parts WHERE trip_id = ?').bind(ve.event_id),
    db.prepare('DELETE FROM trip_place_stars WHERE trip_id = ?').bind(ve.event_id),
    db.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id),
    ...(group ? await distributeWrites(env, group, await removedMessage(env, ve)) : []),
  ];
}
/** Taken back: to every family invited to it or on it. */
const removedMessage = async (env: Env, ve: TripShareRow) => ({ type: 'trip.removed', groupId: ve.group_id, family: await asSent(env, '', ''), tripId: wireId(ve), tripFamily: selfUrl(env), to: await tripRecipients(env, ve, ['invited', 'accepted']) });
const bump = (env: Env, tripId: string) => env.DB.prepare('UPDATE trips SET revision = revision + 1, updated_at = ? WHERE id = ?').bind(now(), tripId);
const rows = async (env: Env, table: string, tripId: string) => (await env.DB.prepare(`SELECT id, data FROM ${table} WHERE trip_id = ?`).bind(tripId).all<{ id: string; data: string }>()).results.map((r) => ({ ...JSON.parse(r.data), id: r.id }) as Record<string, any>);
const bySort = (a: Record<string, any>, b: Record<string, any>) => (a.sort ?? 0) - (b.sort ?? 0) || String(a.id).localeCompare(String(b.id));

// ---- what we send ----

/** Our trip as the group sees it, field by field. Null when it can't be sent (gone, or too much). */
export async function tripPayload(env: Env, ve: TripShareRow): Promise<SharedTrip | null> {
  const row = await env.DB.prepare('SELECT data FROM trips WHERE id = ?').bind(ve.event_id).first<{ data: string }>();
  if (!row) return null;
  const d = JSON.parse(row.data) as Record<string, any>;
  if ((d.audience ?? 'everyone') !== 'everyone') return null;
  const stops = (await rows(env, 'trip_stops', ve.event_id)).sort(bySort);
  const stays: SharedTrip['stays'] = [];
  if (ve.share_stays) {
    for (const g of (await rows(env, 'trip_stay_groups', ve.event_id)).sort(bySort)) {
      if (!g.chosenOptionId) continue; // only a chosen stay: never the candidates
      const stay = await env.DB.prepare('SELECT data FROM trip_stays WHERE id = ? AND trip_id = ?').bind(g.chosenOptionId, ve.event_id).first<{ data: string }>();
      if (!stay) continue;
      const s = JSON.parse(stay.data) as Record<string, any>;
      const stop = stops.find((x) => x.id === g.stopId);
      stays.push({ id: g.id, optionId: g.chosenOptionId, name: s.name, area: s.town ?? stop?.town ?? null, checkIn: g.checkIn ?? null, checkOut: g.checkOut ?? null });
    }
  }
  const legs = ve.share_legs
    ? (await rows(env, 'trip_legs', ve.event_id)).sort(bySort).map((l) => ({ id: l.id, mode: l.mode, from: l.from, to: l.to, departDate: l.departDate, departTime: l.departTime, departTz: l.departTz, arriveDate: l.arriveDate, arriveTime: l.arriveTime, arriveTz: l.arriveTz, carrier: l.carrier, number: l.number }))
    : [];
  const out = SharedTripSchema.safeParse({
    id: ve.share_id, title: d.title, emoji: d.emoji ?? null, status: d.status ?? 'idea', startDate: d.startDate ?? null, endDate: d.endDate ?? null, dateNote: d.dateNote ?? null, location: d.location ?? null,
    stops: stops.slice(0, MAX_STOPS).map((s) => ({ id: s.id, label: s.label, town: s.town, timezone: s.timezone, arriveDate: s.arriveDate, leaveDate: s.leaveDate })),
    stays: stays.slice(0, MAX_STAYS), legs: legs.slice(0, MAX_LEGS),
  });
  return out.success ? out.data : null;
}
async function tripMessage(env: Env, ve: TripShareRow) {
  const trip = await tripPayload(env, ve);
  return trip && { type: 'trip', groupId: ve.group_id, family: await asSent(env, '', ''), updatedAt: ve.updated_at, trip };
}
/** One of our day plan entries, field by field: a dated activity only. */
function entryPayload(item: Record<string, any>): SharedEntry | null {
  if (item.kind !== 'activity' || !item.date) return null;
  const out = SharedEntrySchema.safeParse({ id: item.id, title: item.title, date: item.date, time: item.time, tz: item.tz, place: item.place });
  return out.success ? out.data : null;
}
const entryMessage = async (env: Env, ve: TripShareRow, entry: SharedEntry, at: string) => ({ type: 'trip.entry', groupId: ve.group_id, tripId: wireId(ve), tripFamily: ve.owner ?? selfUrl(env), family: await asSent(env, '', ''), updatedAt: at, entry });
const entryRemoved = async (env: Env, ve: TripShareRow, entryFamily: string, entryId: string) => ({ type: 'trip.entry.removed', groupId: ve.group_id, tripId: wireId(ve), tripFamily: ve.owner ?? selfUrl(env), family: await asSent(env, '', ''), entryFamily: entryFamily || selfUrl(env)!, entryId });

/** After any change to a trip here (travel.ts): what the group should hear about it, sent. Our own trip's
 * header, stops, stays and travel when they changed; our own entries on any shared trip; entries of other
 * families the sharing family (us) took off. A deleted trip of ours stops being shared. */
export async function tripChanged(env: Env, ctx: WaitCtx | undefined, tripId: string): Promise<void> {
  const ve = await sharedTrip(env, tripId);
  if (!ve) return;
  const group = await loadGroup(env, ve.group_id);
  if (!group) return;
  if (!(await env.DB.prepare('SELECT 1 FROM trips WHERE id = ?').bind(tripId).first())) {
    const msg = !ve.owner && (await removedMessage(env, ve));
    await env.DB.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id).run();
    if (msg) await distribute(env, ctx, group, msg);
    return;
  }
  if (!ve.owner && !(await everyoneSees(env, tripId))) { await unshareTrip(env, ctx, ve); return; } // made private by a path that didn't stop sharing
  if (!ve.owner) {
    const trip = await tripPayload(env, ve);
    const sent = trip && JSON.stringify(trip);
    if (sent && sent !== ve.signed) { // ours: signed holds what we last sent (village.ts addToGroup signs it fresh)
      ve.updated_at = now();
      await env.DB.prepare('UPDATE village_events SET updated_at = ?, signed = ? WHERE id = ?').bind(ve.updated_at, sent, ve.id).run();
      await distribute(env, ctx, group, { type: 'trip', groupId: group.id, family: await asSent(env, '', ''), updatedAt: ve.updated_at, trip });
      // The families still deciding see the name, dates and place as they are now.
      for (const r of await audience(env, ve, ['invited'])) await distribute(env, ctx, group, await inviteMessage(env, ve, r.family, r.invited_at!));
    }
    if (ve.audience == null) await sendAudience(env, ctx, group, ve); // shared before invitations: who's on it, said once
  }
  const items = await rows(env, 'trip_items', tripId);
  const all = await parts(env, tripId, { kind: 'entry' });
  const theirs = new Set(all.filter((p) => p.family).map((p) => p.local_id));
  for (const p of all.filter((p) => p.family && !items.some((i) => i.id === p.local_id))) {
    // Only the family that shared the trip takes another family's entry off (travel.ts allows nothing else).
    await env.DB.batch([env.DB.prepare('DELETE FROM village_trip_parts WHERE trip_id = ? AND kind = ? AND family = ? AND share_id = ?').bind(tripId, 'entry', p.family, p.share_id), see(env, entryKey(env, ve, p.family, p.share_id), ve.group_id, p.family)]);
    if (!ve.owner) await distribute(env, ctx, group, await entryRemoved(env, ve, p.family, p.share_id));
  }
  const mine = new Map(all.filter((p) => !p.family).map((p) => [p.share_id, p]));
  for (const item of items) {
    if (theirs.has(item.id)) continue;
    const entry = entryPayload(item);
    if (!entry) continue;
    const last = mine.get(item.id);
    mine.delete(item.id);
    const sent = JSON.stringify(entry);
    if (last?.signed === sent) continue;
    const at = ownStamp(ve, last?.updated_at);
    await env.DB.prepare("INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at, signed) VALUES (?, 'entry', '', ?, ?, ?, ?) ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at, signed = excluded.signed")
      .bind(tripId, item.id, item.id, at, sent).run();
    await distribute(env, ctx, group, await entryMessage(env, ve, entry, at));
  }
  for (const p of mine.values()) { // deleted, or no longer a dated activity
    await env.DB.prepare("DELETE FROM village_trip_parts WHERE trip_id = ? AND kind = 'entry' AND family = '' AND share_id = ?").bind(tripId, p.share_id).run();
    await distribute(env, ctx, group, await entryRemoved(env, ve, '', p.share_id));
  }
  await syncPlaces(env, ctx, group, ve); // our ratings and headcount, when either changed
}

/** Share one of our trips with a group, or change its switches (PUT /api/trips/{id}/village). */
export async function shareTrip(env: Env, ctx: WaitCtx | undefined, tripId: string, group: GroupRow, stays: boolean, legs: boolean, families?: string[]): Promise<InviteResult> {
  const ve = await sharedTrip(env, tripId);
  const picked = families ?? groupFamilies(env, group);
  if (!ve) {
    // A new share invites the families picked (all of the group's, unless said otherwise), in the same
    // batch as the share itself: a server stopped midway leaves neither, or both.
    const refused = await inviteRefused(env, null, tripId, group, picked); // over the limit: not shared at all
    if (refused) return refused;
    const id = crypto.randomUUID(), at = now();
    const made: TripShareRow = { id, share_id: id, wire_id: null, group_id: group.id, owner: null, event_id: tripId, updated_at: at, signed: null, kind: 'trip', share_stays: stays ? 1 : 0, share_legs: legs ? 1 : 0, invited_at: null, audience: '[]', audience_at: at };
    const todo = (await previewOf(env, tripId)) ? await toInvite(env, null, group, picked) : [];
    const counted = await countInvites(env, group, tripId, todo);
    if (counted !== 'ok') return counted;
    // The trip as it is now counts as sent (nobody is on it yet), so tripChanged below doesn't send the
    // invitations again as changes.
    const trip = await tripPayload(env, made);
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO village_events (id, share_id, group_id, owner, event_id, updated_at, signed, kind, share_stays, share_legs, audience, audience_at) VALUES (?,?,?,NULL,?,?,?,'trip',?,?,'[]',?)")
          .bind(id, id, group.id, tripId, at, trip ? JSON.stringify(trip) : null, made.share_stays, made.share_legs, at),
        ...(await inviteWrites(env, made, group, todo)),
      ]);
    } catch (e) {
      await uncountInvites(env, tripId, todo); // nothing was sent
      // Shared by another request at the same moment (0215): that one invited them; only change the switches.
      if (String(e).includes('UNIQUE') && await sharedTrip(env, tripId)) return shareTrip(env, ctx, tripId, group, stays, legs, families);
      if (String(e).includes('village capacity')) return { full: true };
      throw e;
    }
    waitUntil(ctx, flushVillage(env));
  } else {
    await env.DB.prepare('UPDATE village_events SET share_stays = ?, share_legs = ? WHERE id = ?').bind(stays ? 1 : 0, legs ? 1 : 0, ve.id).run();
  }
  await tripChanged(env, ctx, tripId); // a switch turned off sends the trip without those parts: gone everywhere
  return 'ok';
}

/** Stop sharing one of our trips: it leaves every family's Trips, and other families' entries leave ours. */
export async function unshareTrip(env: Env, ctx: WaitCtx | undefined, ve: TripShareRow): Promise<void> {
  const group = await loadGroup(env, ve.group_id);
  const msg = await removedMessage(env, ve);
  await detach(env, ve);
  if (group) await distribute(env, ctx, group, msg);
}

// ---- taking it apart: unshared, a family left, a group ended ----

const tables = { stop: 'trip_stops', stay: 'trip_stay_groups', leg: 'trip_legs', entry: 'trip_items' } as const;
/** Removes parts that came from other families from a trip here (all of them, or one family's). */
function dropParts(env: Env, tripId: string, list: Part[]) {
  const db = env.DB;
  return list.flatMap((p) => [
    ...(p.kind === 'stay' ? [db.prepare('DELETE FROM trip_stays WHERE group_id = ? AND trip_id = ?').bind(p.local_id, tripId)] : []),
    ...(p.kind === 'stop' ? [db.prepare("UPDATE trip_stay_groups SET data = json_set(data, '$.stopId', NULL) WHERE trip_id = ? AND json_extract(data, '$.stopId') = ?").bind(tripId, p.local_id)] : []),
    ...(p.kind in tables ? [db.prepare(`DELETE FROM ${tables[p.kind as keyof typeof tables]} WHERE id = ? AND trip_id = ?`).bind(p.local_id, tripId)] : []),
    db.prepare('DELETE FROM village_trip_parts WHERE trip_id = ? AND kind = ? AND family = ? AND share_id = ?').bind(tripId, p.kind, p.family, p.share_id),
  ]);
}

/** Removes everything one family added to a trip here, in a few statements however much it added. */
function dropFamilyParts(env: Env, tripId: string, family: string) {
  const db = env.DB;
  const ids = (kind: Part['kind']) => `(SELECT local_id FROM village_trip_parts WHERE trip_id = ? AND kind = '${kind}' AND family = ?)`;
  return [
    ...dropPlacesWrites(env, tripId, family),
    db.prepare(`DELETE FROM trip_stays WHERE trip_id = ? AND group_id IN ${ids('stay')}`).bind(tripId, tripId, family),
    db.prepare(`UPDATE trip_stay_groups SET data = json_set(data, '$.stopId', NULL) WHERE trip_id = ? AND json_extract(data, '$.stopId') IN ${ids('stop')}`).bind(tripId, tripId, family),
    ...(Object.keys(tables) as (keyof typeof tables)[]).map((k) => db.prepare(`DELETE FROM ${tables[k]} WHERE trip_id = ? AND id IN ${ids(k)}`).bind(tripId, tripId, family)),
    db.prepare('DELETE FROM village_trip_parts WHERE trip_id = ? AND family = ?').bind(tripId, family),
  ];
}

/** A trip here stops being shared. Ours keeps only our own parts. A copy keeps what this family added
 * to it (its own entries, travel, stays, lists, care, people) as a trip of its own, with the shared
 * parts gone; a copy it added nothing to goes. Never deletes anything the family made itself. */
async function detach(env: Env, ve: TripShareRow): Promise<void> {
  const db = env.DB;
  const tripId = ve.event_id;
  const list = await parts(env, tripId, { others: true });
  if (list.length) await db.batch(dropParts(env, tripId, list));
  const finish = [db.prepare('DELETE FROM village_trip_parts WHERE trip_id = ?').bind(tripId), db.prepare('DELETE FROM trip_place_stars WHERE trip_id = ?').bind(tripId), db.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id), db.prepare('DELETE FROM notifications WHERE url = ?').bind(datesUrl(tripId)), bump(env, tripId)];
  if (!ve.owner) { await db.batch(finish); return; }
  const row = await db.prepare('SELECT data FROM trips WHERE id = ?').bind(tripId).first<{ data: string }>();
  if (!row) return;
  const d = JSON.parse(row.data) as Record<string, any>;
  const own = d.memberIds?.length || d.packingListIds?.length || d.marks?.length || (await db.prepare(
    'SELECT 1 WHERE EXISTS (SELECT 1 FROM trip_items WHERE trip_id = ?1) OR EXISTS (SELECT 1 FROM trip_stops WHERE trip_id = ?1) OR EXISTS (SELECT 1 FROM trip_stay_groups WHERE trip_id = ?1) OR EXISTS (SELECT 1 FROM trip_legs WHERE trip_id = ?1) OR EXISTS (SELECT 1 FROM trip_care WHERE trip_id = ?1) OR EXISTS (SELECT 1 FROM away_periods WHERE trip_id = ?1)',
  ).bind(tripId).first());
  if (!own) { await db.batch([...finish, db.prepare('DELETE FROM trips WHERE id = ?').bind(tripId)]); return; }
  // Scrub peer-authored headers before removing provenance, atomically with that removal.
  // Only surviving local entries choose the new dates; the sender's dates/status never become ours.
  const dates = (await rows(env, 'trip_items', tripId)).map((i) => i.date).filter((d): d is string => typeof d === 'string').sort();
  const { t } = words(await familyLang(db));
  await db.batch([
    db.prepare("UPDATE trips SET data = json_set(data, '$.title', ?, '$.emoji', NULL, '$.location', NULL, '$.dateNote', NULL, '$.status', 'idea', '$.startDate', ?, '$.endDate', ?) WHERE id = ?").bind(t('Trip'), dates[0] ?? null, dates.at(-1) ?? null, tripId),
    // The event we made of their trip is an ordinary one now, as after deleting a trip.
    db.prepare("DELETE FROM trip_publications WHERE trip_id = ? AND source_kind = 'span'").bind(tripId),
    ...finish,
  ]);
}

/** A family's parts of the trips in one group, gone (village.ts purgeFamily): its copies are detached,
 * its entries leave everyone else's. */
export async function purgeTrips(env: Env, groupId: string, url: string): Promise<void> {
  const { results } = await env.DB.prepare("SELECT * FROM village_events WHERE kind = 'trip' AND group_id = ?").bind(groupId).all<TripShareRow>();
  for (const ve of results) {
    if (ve.owner === url) { await detach(env, ve); continue; }
    await offTrip(env, ve, url);
    await env.DB.prepare('DELETE FROM village_trip_audience WHERE share = ? AND family = ?').bind(ve.id, url).run(); // out of the group: off our trips
  }
  await env.DB.prepare('DELETE FROM village_trip_invites WHERE group_id = ? AND owner = ?').bind(groupId, url).run(); // its invitations to us
}
/** Every trip shared in a group, detached here: we left it, or it ended (village.ts removeGroupHere). */
export async function leaveTrips(env: Env, groupId: string): Promise<void> {
  const { results } = await env.DB.prepare("SELECT * FROM village_events WHERE kind = 'trip' AND group_id = ?").bind(groupId).all<TripShareRow>();
  for (const ve of results) await detach(env, ve);
  await env.DB.prepare('DELETE FROM village_trip_invites WHERE group_id = ?').bind(groupId).run();
}
/** A family off one trip here: what it added, answered and said there goes, and it's no longer on it. */
async function offTrip(env: Env, ve: TripShareRow, url: string): Promise<void> {
  await env.DB.batch(await offTripWrites(env, ve, url));
}
/** offTrip's writes, to run in a caller's batch. */
async function offTripWrites(env: Env, ve: TripShareRow, url: string) {
  const db = env.DB;
  const still = ve.audience == null ? null : (JSON.parse(ve.audience) as OnIt[]).filter((a) => a.url !== url);
  if (still) ve.audience = JSON.stringify(still);
  return [
    ...dropFamilyParts(env, ve.event_id, url),
    db.prepare('DELETE FROM village_rsvps WHERE event_id = ? AND family = ?').bind(ve.id, url),
    db.prepare('DELETE FROM village_comments WHERE event_id = ? AND family = ?').bind(ve.id, url),
    db.prepare('UPDATE village_events SET audience = ? WHERE id = ? AND owner IS NOT NULL').bind(still && JSON.stringify(still), ve.id),
    bump(env, ve.event_id),
  ];
}

// ---- who's on a trip ----

const groupFamilies = (env: Env, group: GroupRow) => (JSON.parse(group.families) as Family[]).map((f) => f.url).filter((u) => u !== selfUrl(env));
const audience = async (env: Env, ve: TripShareRow, states: AudienceRow['state'][]) =>
  (await env.DB.prepare(`SELECT * FROM village_trip_audience WHERE share = ? AND state IN (${states.map(() => '?').join(',')}) ORDER BY family`).bind(ve.id, ...states).all<AudienceRow>()).results.filter((r) => r.family !== selfUrl(env));

/** Who a message about this trip goes to: the families on it (by the states asked, on our own trip), or
 * null for everyone in the group, on a copy of a trip shared before invitations. */
export async function tripRecipients(env: Env, ve: TripShareRow, states: AudienceRow['state'][] = ['accepted']): Promise<string[] | null> {
  if (!ve.owner) return (await audience(env, ve, states)).map((r) => r.family);
  const fresh = await env.DB.prepare('SELECT audience FROM village_events WHERE id = ?').bind(ve.id).first<{ audience: string | null }>();
  if (fresh?.audience == null) return null;
  const me = selfUrl(env);
  return [...new Set([ve.owner, ...(JSON.parse(fresh.audience) as OnIt[]).map((a) => a.url)])].filter((u) => u !== me);
}

/** Whether `family` is on this trip here, and (at) said this since its invitation. */
export async function onTrip(env: Env, ve: TripShareRow, family: string, at?: string): Promise<boolean> {
  if (family === ve.owner) return true;
  let since: string | null;
  if (!ve.owner) {
    const row = await env.DB.prepare("SELECT invited_at FROM village_trip_audience WHERE share = ? AND family = ? AND state = 'accepted'").bind(ve.id, family).first<{ invited_at: string | null }>();
    if (!row) return false;
    since = row.invited_at;
  } else {
    const fresh = (await env.DB.prepare('SELECT audience FROM village_events WHERE id = ?').bind(ve.id).first<{ audience: string | null }>())?.audience;
    if (fresh == null) return true; // shared before invitations: everyone in the group
    const a = (JSON.parse(fresh) as OnIt[]).find((x) => x.url === family);
    if (!a) return false;
    since = a.since;
  }
  // Their clock against the sharing family's: a family dates its own words no earlier than its
  // invitation (ownStamp), so a clock behind the sharer's doesn't drop them.
  return !at || !since || at >= since;
}

/** Our day plan entries, answer, comments, suggested places and ratings on a trip (and the trip, when it's ours), to families just on it. */
export async function sendOwnPieces(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow, to: string[] | null): Promise<void> {
  if (to && !to.length) return;
  const route = to ? { to } : {};
  if (!ve.owner) { const msg = await tripMessage(env, ve); if (msg) await distribute(env, ctx, group, { ...msg, ...route }); }
  for (const p of await parts(env, ve.event_id, { kind: 'entry', family: '' })) if (p.signed) await distribute(env, ctx, group, { ...(await entryMessage(env, ve, JSON.parse(p.signed), p.updated_at)), ...route });
  const [{ results: rsvps }, { results: comments }] = await env.DB.batch<any>([
    env.DB.prepare("SELECT * FROM village_rsvps WHERE event_id = ? AND family = ''").bind(ve.id),
    env.DB.prepare("SELECT * FROM village_comments WHERE event_id = ? AND family = '' ORDER BY created_at").bind(ve.id),
  ]);
  for (const r of rsvps) await distribute(env, ctx, group, { ...(await rsvpMessage(env, ve, r)), ...route });
  for (const c of comments) await distribute(env, ctx, group, { ...(await commentMessage(env, ve, c)), ...route });
  await sendOwnPlaces(env, ctx, group, ve, route);
}

/** The name, dates and place, as an invitation shows them. Null when they can't be sent. */
async function previewOf(env: Env, tripId: string): Promise<InvitePreview | null> {
  const d = JSON.parse((await env.DB.prepare('SELECT data FROM trips WHERE id = ?').bind(tripId).first<{ data: string }>())?.data ?? 'null') as Record<string, any> | null;
  const out = d && InvitePreviewSchema.safeParse({ title: d.title, startDate: d.startDate ?? null, endDate: d.endDate ?? null, dateNote: d.dateNote ?? null, location: d.location ?? null });
  return out?.success ? out.data : null;
}
async function inviteMessage(env: Env, ve: TripShareRow, invitee: string, invitedAt: string) {
  return { type: 'trip.invite', groupId: ve.group_id, family: await asSent(env, '', ''), tripId: wireId(ve), invitee, invitedAt, updatedAt: now(), trip: await previewOf(env, ve.event_id), to: [invitee] };
}

/** Who's on our trip, to every family on it: they drop what a family no longer on it added and said,
 * and send their own to a family just on it. */
async function sendAudience(env: Env, ctx: WaitCtx | undefined, group: GroupRow, ve: TripShareRow): Promise<void> {
  await env.DB.batch(await audienceWrites(env, group, ve, await audience(env, ve, ['accepted'])));
  waitUntil(ctx, flushVillage(env));
}
/** sendAudience's writes for the families on it (`on`), to run in a caller's batch. */
async function audienceWrites(env: Env, group: GroupRow, ve: TripShareRow, on: AudienceRow[]) {
  const families = on.map((r) => ({ url: r.family, since: r.invited_at }));
  const at = now();
  ve.audience = JSON.stringify(families); ve.audience_at = at;
  return [
    env.DB.prepare('UPDATE village_events SET audience = ?, audience_at = ? WHERE id = ?').bind(JSON.stringify(families), at, ve.id),
    ...(await distributeWrites(env, group, { type: 'trip.audience', groupId: group.id, family: await asSent(env, '', ''), tripId: wireId(ve), at, families, to: families.map((f) => f.url) })),
  ];
}

/** 'ok', or why nobody was invited: `family` is the one invited too often this week, null when we sent
 * too many invitations this hour. */
export type InviteResult = 'ok' | { busy: true; family: string | null } | { full: true };

/** The families of `urls` to invite now: in the group, and not already invited or on the trip. */
async function toInvite(env: Env, shareId: string | null, group: GroupRow, urls: string[]): Promise<string[]> {
  const members = new Set(groupFamilies(env, group));
  const out = [];
  for (const url of [...new Set(urls)].filter((u) => members.has(u))) {
    const row = shareId ? await env.DB.prepare('SELECT state FROM village_trip_audience WHERE share = ? AND family = ?').bind(shareId, url).first<{ state: string }>() : null;
    if (row?.state !== 'invited' && row?.state !== 'accepted') out.push(url);
  }
  return out;
}

/** The weekly limit on inviting one family to one trip: kept by the trip, so stopping and sharing it
 * again doesn't start it over. */
const inviteKeyOut = (tripId: string, url: string) => `village-trip-invite:${tripId}:${url}`;

/** Whether inviting `urls` would go over a limit, checked for all of them before any is sent. */
async function inviteRefused(env: Env, shareId: string | null, tripId: string, group: GroupRow, urls: string[]): Promise<InviteResult | null> {
  const todo = await toInvite(env, shareId, group, urls);
  if ((await rateUsed(env.DB, 'village-trip-invites', 3600_000)) + todo.length > INVITES_PER_HOUR) return { busy: true, family: null };
  for (const url of todo) if ((await rateUsed(env.DB, inviteKeyOut(tripId, url), 7 * DAY)) >= INVITES_PER_WEEK) return { busy: true, family: familyName(group, url) };
  return null;
}
const familyName = (group: GroupRow, url: string) => (JSON.parse(group.families) as Family[]).find((f) => f.url === url)?.name ?? url;

/** Invite families of the group to one of our trips, or invite one again after it said no or left. A
 * family already invited or on it is left as it is. At most three invitations a week to one family.
 * All or nothing: when one of them would go over a limit, nobody is invited. */
export async function inviteFamilies(env: Env, ctx: WaitCtx | undefined, ve: TripShareRow, group: GroupRow, urls: string[]): Promise<InviteResult> {
  const db = env.DB;
  if (!(await previewOf(env, ve.event_id))) return 'ok';
  const refused = await inviteRefused(env, ve.id, ve.event_id, group, urls);
  if (refused) return refused;
  const todo = await toInvite(env, ve.id, group, urls);
  const counted = await countInvites(env, group, ve.event_id, todo);
  if (counted !== 'ok') return counted;
  // One batch: each family is invited here and its invitation queued, or (stopped midway) none is.
  const writes = await inviteWrites(env, ve, group, todo);
  if (!writes.length) return 'ok';
  try { await db.batch(writes); } catch (e) {
    await uncountInvites(env, ve.event_id, todo); // nothing was sent
    if (String(e).includes('village capacity')) return { full: true };
    throw e;
  }
  waitUntil(ctx, flushVillage(env));
  return 'ok';
}

/** Counts these invitations against the limits, checked again as they're counted: another request may
 * have used the room since inviteRefused (hosted runs them at once). */
async function countInvites(env: Env, group: GroupRow, tripId: string, urls: string[]): Promise<InviteResult> {
  for (const [i, url] of urls.entries()) {
    const week = await checkRate(env.DB, inviteKeyOut(tripId, url), INVITES_PER_WEEK, 7 * DAY);
    const hour = await checkRate(env.DB, 'village-trip-invites', INVITES_PER_HOUR, 3600_000);
    if (!week || !hour) { await uncountInvites(env, tripId, urls.slice(0, i + 1)); return { busy: true, family: week ? null : familyName(group, url) }; }
  }
  return 'ok';
}
/** Takes back what countInvites counted for invitations that weren't sent after all. */
async function uncountInvites(env: Env, tripId: string, urls: string[]) {
  if (!urls.length) return;
  await env.DB.batch(urls.flatMap((url) => [inviteKeyOut(tripId, url), 'village-trip-invites'].map((key) =>
    env.DB.prepare('UPDATE rate_limits SET count = count - 1 WHERE key = ? AND count > 0').bind(key))));
}

/** The writes that invite these families: each one's row here and its invitation queued. */
async function inviteWrites(env: Env, ve: TripShareRow, group: GroupRow, urls: string[]) {
  const out = [];
  for (const url of urls) {
    const at = now();
    out.push(env.DB.prepare("INSERT INTO village_trip_audience (share, family, state, invited_at, at) VALUES (?, ?, 'invited', ?, ?) ON CONFLICT(share, family) DO UPDATE SET state = 'invited', invited_at = excluded.invited_at, at = excluded.at").bind(ve.id, url, at, at));
    out.push(...(await distributeWrites(env, group, await inviteMessage(env, ve, url, at))));
  }
  return out;
}

/** Cancel an invitation, or take a family off one of our trips (what it added and said goes for everyone),
 * or forget an answer of no. */
export async function uninvite(env: Env, ctx: WaitCtx | undefined, ve: TripShareRow, group: GroupRow, url: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT * FROM village_trip_audience WHERE share = ? AND family = ?').bind(ve.id, url).first<AudienceRow>();
  if (!row) return false;
  // One batch: off the list here, told, what it added gone, and the others told who's on it now.
  const writes = [env.DB.prepare('DELETE FROM village_trip_audience WHERE share = ? AND family = ?').bind(ve.id, url)];
  if (row.state === 'invited' || row.state === 'accepted') writes.push(...(await distributeWrites(env, group, { type: 'trip.invite.removed', groupId: group.id, family: await asSent(env, '', ''), tripId: wireId(ve), invitee: url, invitedAt: row.invited_at, to: [url] })));
  if (row.state === 'accepted') writes.push(...(await offTripWrites(env, ve, url)), ...(await audienceWrites(env, group, ve, (await audience(env, ve, ['accepted'])).filter((r) => r.family !== url))));
  await env.DB.batch(writes);
  waitUntil(ctx, flushVillage(env));
  return true;
}

/** The invitations waiting here, for a parent to accept or decline. */
export async function tripInvites(env: Env): Promise<(InviteRow & { group: GroupRow })[]> {
  const { results } = await env.DB.prepare('SELECT i.*, g.id AS gid FROM village_trip_invites i JOIN village_groups g ON g.id = i.group_id WHERE NOT EXISTS (SELECT 1 FROM village_group_blocks b WHERE b.group_id = i.group_id AND (b.choice IS NULL OR b.family = i.owner)) ORDER BY i.invited_at DESC').all<InviteRow>();
  const out = [];
  for (const r of results) out.push({ ...r, group: (await loadGroup(env, r.group_id))! });
  return out;
}
const inviteNote = (id: string) => `/#/trips?invite=${encodeURIComponent(id)}`;
const replyMessage = async (env: Env, group: string, owner: string, tripId: string, invitedAt: string | null, left: boolean | null) => ({
  type: left === null ? 'trip.reply' : 'trip.reply.removed', groupId: group, family: await asSent(env, '', ''), tripId, tripFamily: owner, invitedAt, ...(left === null ? {} : { left }), at: now(),
});

/** A parent accepts: the trip comes into our Trips (its name, dates and place until the rest arrives),
 * our answer is Going, and the family that invited us hears yes. Null when it can't be kept here. */
export async function acceptInvite(env: Env, ctx: WaitCtx | undefined, inv: InviteRow): Promise<string | null> {
  const db = env.DB;
  const group = await loadGroup(env, inv.group_id);
  if (!group) return null;
  const p = JSON.parse(inv.preview) as InvitePreview;
  const tripId = crypto.randomUUID(), veId = crypto.randomUUID(), at = now();
  const shareId = await localShareId(env, group.id, inv.trip_id);
  const copy: TripShareRow = { id: veId, share_id: shareId, wire_id: inv.trip_id, group_id: group.id, owner: inv.owner, event_id: tripId, updated_at: '', signed: null, kind: 'trip', share_stays: 0, share_legs: 0, invited_at: inv.invited_at, audience: '[]', audience_at: '' };
  const going = { event_id: veId, occurrence: '', family: '', name: await villageName(env), answer: 'yes' as const, updated_at: ownStamp(copy) };
  try {
    // One batch with the yes and our Going answer queued for the family that shared it: a server
    // stopped midway never leaves a copy they don't know about (askForPlan covers a yes that was lost).
    await db.batch([
      db.prepare('INSERT INTO trips (id, data, created_by, created_at, updated_at) VALUES (?,?,NULL,?,?)').bind(tripId, JSON.stringify({ ...TripInputSchema.parse({ title: p.title, startDate: p.startDate, endDate: p.endDate, dateNote: p.dateNote, location: p.location }), marks: [] }), at, at),
      db.prepare("INSERT INTO village_events (id, share_id, wire_id, group_id, owner, event_id, updated_at, signed, kind, invited_at, audience, audience_at) VALUES (?,?,?,?,?,?,'',NULL,'trip',?,'[]','')")
        .bind(veId, shareId, inv.trip_id, group.id, inv.owner, tripId, inv.invited_at),
      db.prepare('DELETE FROM village_trip_invites WHERE id = ?').bind(inv.id),
      db.prepare("INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at) VALUES (?, '', '', ?, 'yes', ?)").bind(veId, going.name, going.updated_at),
      db.prepare('DELETE FROM notifications WHERE url = ?').bind(inviteNote(inv.id)),
      ...(await distributeWrites(env, group, { ...(await replyMessage(env, group.id, inv.owner, inv.trip_id, inv.invited_at, null)), to: [inv.owner] })),
      ...(await distributeWrites(env, group, { ...(await rsvpMessage(env, copy, going)), to: [inv.owner] })),
    ]);
  } catch (e) { if (String(e).includes('village capacity')) return null; throw e; }
  await checkRate(db, askKey(veId), 1, ASK_AGAIN_MS); // the first ask again only after a while
  waitUntil(ctx, flushVillage(env));
  return tripId;
}

const ASK_AGAIN_MS = 10 * 60_000;
const askKey = (shareId: string) => `village-trip-ask:${shareId}`;
/** A copy we accepted whose plan hasn't come (the yes, or the plan, lost on the way): ask the family that
 * shared it again, at most every 10 minutes while someone has the trip open. A yes it already has is
 * answered with the plan again. */
export async function askForPlan(env: Env, ctx: WaitCtx | undefined, ve: TripShareRow): Promise<void> {
  if (!ve.owner || ve.updated_at || !ve.invited_at) return;
  if (!(await checkRate(env.DB, askKey(ve.id), 1, ASK_AGAIN_MS))) return;
  const group = await loadGroup(env, ve.group_id);
  if (group) await distribute(env, ctx, group, { ...(await replyMessage(env, group.id, ve.owner, wireId(ve), ve.invited_at, null)), to: [ve.owner] });
}

/** A parent declines: the invitation goes, and the family that invited us hears no. */
export async function declineInvite(env: Env, ctx: WaitCtx | undefined, inv: InviteRow): Promise<void> {
  const group = await loadGroup(env, inv.group_id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM village_trip_invites WHERE id = ?').bind(inv.id),
    env.DB.prepare('DELETE FROM notifications WHERE url = ?').bind(inviteNote(inv.id)),
    see(env, inviteKey(inv.group_id, inv.owner, inv.trip_id), inv.group_id, inv.owner, null, true, inv.invited_at),
  ]);
  if (group) await distribute(env, ctx, group, { ...(await replyMessage(env, group.id, inv.owner, inv.trip_id, inv.invited_at, false)), to: [inv.owner] });
}

/** Whether we added parts of our own to another family's trip: travel, stays, lists, care, people. */
export async function ownParts(env: Env, tripId: string): Promise<boolean> {
  const db = env.DB;
  const d = JSON.parse((await db.prepare('SELECT data FROM trips WHERE id = ?').bind(tripId).first<{ data: string }>())?.data ?? '{}') as Record<string, any>;
  if (d.memberIds?.length || d.packingListIds?.length) return true;
  const mine = (t: string) => `EXISTS (SELECT 1 FROM ${t} x WHERE x.trip_id = ?1 AND NOT EXISTS (SELECT 1 FROM village_trip_parts p WHERE p.trip_id = ?1 AND p.family <> '' AND p.local_id = x.id))`;
  return !!(await db.prepare(`SELECT 1 WHERE ${['trip_stops', 'trip_stay_groups', 'trip_legs', 'trip_care', 'away_periods'].map(mine).join(' OR ')}`).bind(tripId).first());
}

/** A parent leaves a trip another family shared: it goes from our Trips (what we added kept as a private
 * trip when asked), and every family on it drops what we added and said. A new invitation starts clean. */
export async function leaveTrip(env: Env, ctx: WaitCtx | undefined, ve: TripShareRow, keep: boolean): Promise<void> {
  const db = env.DB;
  const group = await loadGroup(env, ve.group_id);
  const to = await tripRecipients(env, ve);
  const msg = await replyMessage(env, ve.group_id, ve.owner!, wireId(ve), ve.invited_at ?? null, true);
  await see(env, inviteKey(ve.group_id, ve.owner!, wireId(ve)), ve.group_id, ve.owner!, null, true, ve.invited_at ?? now()).run();
  if (keep) await detach(env, ve);
  else await db.batch([
    db.prepare('DELETE FROM polls WHERE id IN (SELECT poll_id FROM trip_stay_polls WHERE trip_id = ?)').bind(ve.event_id),
    db.prepare('DELETE FROM village_trip_parts WHERE trip_id = ?').bind(ve.event_id),
    db.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id),
    db.prepare('DELETE FROM trips WHERE id = ?').bind(ve.event_id),
  ]);
  if (group) await distribute(env, ctx, group, { ...msg, ...(to ? { to } : {}) });
}

// ---- receiving ----

// A removed entry stays removed when replayed, also after leaving and rejoining (the key names the trip
// by its identity in the group; the older local key, tripentry:<row>, is still read).
const entryKey = (env: Env, ve: TripShareRow, family: string, id: string) => `tripentry2:${ve.group_id}:${ve.owner ?? selfUrl(env)}:${wireId(ve)}:${family}:${id}`;
const oldEntryKey = (ve: Pick<TripShareRow, 'id'>, family: string, id: string) => `tripentry:${ve.id}:${family}:${id}`;
// Charged to the link it arrived through (null: our own change); stored: it replaces something kept here,
// so it's never refused for room (migration 0208).
export const see = (env: Env, key: string, group: string, family: string, linkId: string | null = null, stored = true, at = now()) =>
  env.DB.prepare('INSERT INTO village_seen (key, at, group_id, family, link_id, stored) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET at = max(at, excluded.at)').bind(key, at, group, family, linkId, stored ? 1 : 0);
export const seen = async (env: Env, key: string) => !!(await env.DB.prepare('SELECT 1 FROM village_seen WHERE key = ?').bind(key).first());
// An invitation declined, left or canceled stays over when replayed: at is the newest one that ended.
const inviteKey = (group: string, owner: string, trip: string) => `tripinvite:${group}:${owner}:${trip}`;
const endedAt = async (env: Env, key: string) => (await env.DB.prepare('SELECT at FROM village_seen WHERE key = ?').bind(key).first<{ at: string }>())?.at ?? null;

type TripMsg =
  | { type: 'trip'; groupId: string; family: Family; updatedAt: string; trip: SharedTrip }
  | { type: 'trip.removed'; groupId: string; family: Family; tripId: string }
  | { type: 'trip.entry'; groupId: string; tripId: string; tripFamily?: string; family: Family; updatedAt: string; entry: SharedEntry }
  | { type: 'trip.entry.removed'; groupId: string; tripId: string; tripFamily?: string; family: Family; entryFamily: string; entryId: string }
  | { type: 'trip.invite'; groupId: string; family: Family; tripId: string; invitee: string; invitedAt: string; updatedAt: string; trip: InvitePreview }
  | { type: 'trip.invite.removed'; groupId: string; family: Family; tripId: string; invitee: string; invitedAt: string | null }
  | { type: 'trip.audience'; groupId: string; family: Family; tripId: string; at: string; families: OnIt[] }
  | { type: 'trip.reply'; groupId: string; family: Family; tripId: string; tripFamily: string; invitedAt: string; at: string }
  | { type: 'trip.reply.removed'; groupId: string; family: Family; tripId: string; tripFamily: string; invitedAt: string | null; left: boolean; at: string }
  | PlaceMsg;

const SHARER_SAYS = new Set(['trip', 'trip.removed', 'trip.invite', 'trip.invite.removed', 'trip.audience', 'trip.places']);

/** Keeps one piece of a shared trip here (village.ts receive has checked who signed it). False when it
 * changes nothing; 'refused' when it isn't that family's to say. */
export async function applyTrip(env: Env, ctx: WaitCtx | undefined, group: GroupRow, m: TripMsg, signed: string, linkId: string | null = null): Promise<boolean | 'refused'> {
  const db = env.DB;
  const family = m.family.url; // never ours: receive refuses those
  const me = selfUrl(env);
  const shareId = m.type === 'trip' ? m.trip.id : m.tripId;
  const owner = SHARER_SAYS.has(m.type) ? family : (m as { tripFamily?: string }).tripFamily;
  const ve = await villageObject(env, group.id, shareId, owner) as TripShareRow | null;
  if (ve && ve.kind !== 'trip') return false;
  const gone = `trip:${group.id}:${family}:${shareId}`; // unshared: an old share or invitation replayed doesn't bring it back
  switch (m.type) {
    case 'trip.removed': {
      await see(env, gone, group.id, family, linkId, !!ve).run();
      const inv = await db.prepare('DELETE FROM village_trip_invites WHERE group_id = ? AND owner = ? AND trip_id = ? RETURNING id').bind(group.id, family, shareId).first<{ id: string }>();
      if (inv) await db.prepare('DELETE FROM notifications WHERE url = ?').bind(inviteNote(inv.id)).run();
      if (ve) await detach(env, ve);
      return !!(ve || inv);
    }
    case 'trip':
      if (!ve) return false; // only a trip we accepted: a copy is made here, never by a message
      if (ve.owner !== family) return 'refused';
      if (await seen(env, gone)) return false;
      if (ve.updated_at >= m.updatedAt) return false;
      return takeTrip(env, m, signed, ve);
    case 'trip.invite': {
      if (m.invitee !== me) return false; // for another family: the group's maker only passes it on
      if (await seen(env, gone) || ve) return false; // over, or already on it
      const ended = await endedAt(env, inviteKey(group.id, family, shareId));
      if (ended && ended >= m.invitedAt) return false;
      const kept = await db.prepare('SELECT * FROM village_trip_invites WHERE group_id = ? AND owner = ? AND trip_id = ?').bind(group.id, family, shareId).first<InviteRow>();
      if (kept && (kept.invited_at > m.invitedAt || (kept.invited_at === m.invitedAt && kept.updated_at >= m.updatedAt))) return false;
      if (kept?.invited_at === m.invitedAt) { // the same invitation: its name, dates or place changed
        await db.prepare('UPDATE village_trip_invites SET preview = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(m.trip), m.updatedAt, kept.id).run();
        return true;
      }
      // The daily limit first: one refused there leaves no week-long row for its trip (at most 31 a day).
      if (!(await checkRate(db, `village-trip-invites-in:${family}`, INVITES_IN_PER_DAY, DAY)) || !(await checkRate(db, `village-trip-invite-in:${family}:${shareId}`, INVITES_PER_WEEK, 7 * DAY))) return false;
      const id = kept?.id ?? crypto.randomUUID();
      await db.prepare('INSERT INTO village_trip_invites (id, group_id, owner, trip_id, invited_at, updated_at, preview, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET invited_at = excluded.invited_at, updated_at = excluded.updated_at, preview = excluded.preview')
        .bind(id, group.id, family, shareId, m.invitedAt, m.updatedAt, JSON.stringify(m.trip), now()).run();
      const { t } = words(await familyLang(db));
      const via = await relayedBy(env, group, family);
      const vars = { emoji: group.emoji ?? '🏘️', family: await familyLabel(env, m.family, t), trip: m.trip.title, group: group.name, hub: via ? await familyLabel(env, via, t) : '' };
      await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: family, title: via ? t('{emoji} {family} invited you to “{trip}” in {group}, passed on by {hub}', vars) : t('{emoji} {family} invited you to “{trip}” in {group}', vars), url: inviteNote(id), source: 'system' });
      return true;
    }
    case 'trip.invite.removed': {
      if (m.invitee !== me) return false;
      if (m.invitedAt) await see(env, inviteKey(group.id, family, shareId), group.id, family, linkId, true, m.invitedAt).run();
      const inv = await db.prepare('DELETE FROM village_trip_invites WHERE group_id = ? AND owner = ? AND trip_id = ? AND invited_at <= ? RETURNING id').bind(group.id, family, shareId, m.invitedAt).first<{ id: string }>();
      if (inv) await db.prepare('DELETE FROM notifications WHERE url = ?').bind(inviteNote(inv.id)).run();
      // A removal naming no invitation (a trip shared before invitations) ends only a copy from then,
      // never a later invitation, so a replayed old one can't take a family off again.
      if (ve && (ve.invited_at == null || (m.invitedAt != null && ve.invited_at <= m.invitedAt))) {
        const title = (await db.prepare("SELECT json_extract(data, '$.title') AS t FROM trips WHERE id = ?").bind(ve.event_id).first<{ t: string }>())?.t ?? '';
        await detach(env, ve);
        const { t } = words(await familyLang(db));
        await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: family, title: t('{family} took your family off “{trip}”', { family: await familyLabel(env, m.family, t), trip: title }), url: '/#/trips', source: 'system' });
      }
      return !!(inv || ve);
    }
    case 'trip.audience': {
      if (!ve) return false;
      if (ve.owner !== family) return 'refused';
      if ((ve.audience_at ?? '') >= m.at) return false;
      const before = new Set(ve.audience == null ? [] : (JSON.parse(ve.audience) as OnIt[]).map((a) => a.url));
      const after = m.families.filter((f) => f.url !== family);
      await db.prepare('UPDATE village_events SET audience = ?, audience_at = ? WHERE id = ?').bind(JSON.stringify(after), m.at, ve.id).run();
      ve.audience = JSON.stringify(after); ve.audience_at = m.at;
      // Families no longer on it: what they added and said goes. Those just on it get ours.
      const { results: said } = await db.prepare("SELECT DISTINCT family FROM village_trip_parts WHERE trip_id = ? AND family NOT IN ('', ?) UNION SELECT family FROM village_rsvps WHERE event_id = ? AND family NOT IN ('', ?) UNION SELECT family FROM village_comments WHERE event_id = ? AND family NOT IN ('', ?)").bind(ve.event_id, family, ve.id, family, ve.id, family).all<{ family: string }>();
      for (const { family: f } of said) if (!after.some((a) => a.url === f)) await offTrip(env, ve, f);
      const fresh = after.map((a) => a.url).filter((u) => u !== me && !before.has(u));
      if (after.some((a) => a.url === me)) await sendOwnPieces(env, ctx, group, ve, fresh);
      return true;
    }
    case 'trip.reply': {
      if (!ve || ve.owner || m.tripFamily !== me) return false; // to the family that shared it only
      const res = await db.prepare("UPDATE village_trip_audience SET state = 'accepted', at = ? WHERE share = ? AND family = ? AND state = 'invited' AND invited_at = ?").bind(now(), ve.id, family, m.invitedAt).run();
      if (!res.meta.changes) {
        // Asked again (askForPlan): on it with this invitation, but our plan didn't reach it. Sent again,
        // a few times an hour at most. Otherwise canceled, or an old invitation.
        const on = await db.prepare("SELECT 1 FROM village_trip_audience WHERE share = ? AND family = ? AND state = 'accepted' AND invited_at = ?").bind(ve.id, family, m.invitedAt).first();
        if (!on || !(await checkRate(db, `village-trip-resend:${ve.id}:${family}`, 6, 3600_000))) return false;
        await sendOwnPieces(env, ctx, group, ve, [family]);
        await sendAudience(env, ctx, group, ve);
        return true;
      }
      await sendOwnPieces(env, ctx, group, ve, [family]);
      await sendAudience(env, ctx, group, ve);
      await replyNote(env, group, ve, m.family, 'accepted');
      return true;
    }
    case 'trip.reply.removed': {
      if (!ve) return false;
      if (!ve.owner) {
        if (m.tripFamily !== me) return false;
        const row = await db.prepare("SELECT state FROM village_trip_audience WHERE share = ? AND family = ? AND state IN ('invited', 'accepted') AND invited_at IS ?").bind(ve.id, family, m.invitedAt).first<{ state: string }>();
        if (!row) return false;
        const left = row.state === 'accepted';
        await db.prepare('UPDATE village_trip_audience SET state = ?, at = ? WHERE share = ? AND family = ?').bind(left ? 'left' : 'declined', now(), ve.id, family).run();
        if (left) { await offTrip(env, ve, family); await sendAudience(env, ctx, group, ve); }
        await replyNote(env, group, ve, m.family, left ? 'left' : 'declined');
        return true;
      }
      // Another family on a trip we're on left it: what it added and said goes here too. A leave from
      // before its current invitation (replayed) is refused, so what it said since stays.
      if (!(await onTrip(env, ve, family, m.at))) return false;
      await offTrip(env, ve, family);
      return true;
    }
  }
  if (!ve) return false;
  if (m.type !== 'trip.entry' && m.type !== 'trip.entry.removed') return applyPlace(env, ve, m, linkId);
  // Its own family takes an entry back; the family that shared the trip can take anyone's off.
  if (m.type === 'trip.entry.removed' && family !== m.entryFamily && family !== ve.owner) return 'refused';
  if (!(await onTrip(env, ve, family, m.type === 'trip.entry' ? m.updatedAt : undefined))) return false;
  if (m.type === 'trip.entry.removed') {
    const of = m.entryFamily === me ? '' : m.entryFamily;
    const list = await parts(env, ve.event_id, { kind: 'entry', family: of, shareId: m.entryId });
    await see(env, entryKey(env, ve, of, m.entryId), group.id, family, linkId, list.length > 0).run();
    if (list.length) await db.batch([...dropParts(env, ve.event_id, list), bump(env, ve.event_id)]);
    return true;
  }
  const e = m.entry;
  if (await seen(env, entryKey(env, ve, family, e.id)) || await seen(env, oldEntryKey(ve, family, e.id))) return false;
  const trip = JSON.parse((await db.prepare('SELECT data FROM trips WHERE id = ?').bind(ve.event_id).first<{ data: string }>())?.data ?? '{}') as Record<string, any>;
  const from = trip.startDate ?? trip.endDate, to = trip.endDate ?? trip.startDate;
  if (from && (Date.parse(e.date) < Date.parse(from) - ENTRY_DAYS * DAY || Date.parse(e.date) > Date.parse(to) + ENTRY_DAYS * DAY)) return false;
  const [p] = await parts(env, ve.event_id, { kind: 'entry', family, shareId: e.id });
  if (p && p.updated_at >= m.updatedAt) return false;
  if (!p) {
    if ((await entryCount(env, ve.event_id, family)) >= MAX_ENTRIES) return false;
    if (!(await checkRate(db, `village-trip-entries:${family}`, ENTRIES_PER_HOUR, 3600_000))) return false;
  }
  const id = p?.local_id ?? crypto.randomUUID();
  const marks = p ? (JSON.parse((await db.prepare('SELECT data FROM trip_items WHERE id = ?').bind(id).first<{ data: string }>())?.data ?? '{}').marks ?? []) : []; // our interest stays ours
  const data = { ...ItemInputSchema.parse({ kind: 'activity', title: e.title, date: e.date, time: e.time, tz: e.tz, place: e.place }), id, suggestedBy: null, marks };
  await db.batch([
    db.prepare('INSERT INTO trip_items (id, trip_id, data) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').bind(id, ve.event_id, JSON.stringify(data)),
    db.prepare("INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at, signed) VALUES (?, 'entry', ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at, signed = excluded.signed")
      .bind(ve.event_id, family, e.id, id, m.updatedAt, signed),
    bump(env, ve.event_id),
  ]);
  return true;
}

/** The family that shared a trip hears an invited family's answer. */
async function replyNote(env: Env, group: GroupRow, ve: TripShareRow, who: Family, said: 'accepted' | 'declined' | 'left'): Promise<void> {
  const db = env.DB;
  const title = (await db.prepare("SELECT json_extract(data, '$.title') AS t FROM trips WHERE id = ?").bind(ve.event_id).first<{ t: string }>())?.t ?? '';
  const { t } = words(await familyLang(db));
  const vars = { family: await familyLabel(env, who, t), trip: title };
  const title2 = said === 'accepted' ? t('{family} accepted “{trip}”', vars) : said === 'declined' ? t('{family} declined “{trip}”', vars) : t('{family} left “{trip}”', vars);
  await recordNotification(db, { kind: 'village', villageGroup: group.id, villageOrigin: who.url, title: title2, url: `/#/trips?trip=${encodeURIComponent(ve.event_id)}&part=families`, source: 'system' }); // opens the Families page
}

/** Another family's trip we accepted, kept up to date. */
async function takeTrip(env: Env, m: Extract<TripMsg, { type: 'trip' }>, signed: string, ve: TripShareRow): Promise<boolean> {
  const db = env.DB;
  const t = m.trip;
  const header = { title: t.title, emoji: t.emoji, status: t.status, startDate: t.startDate, endDate: t.endDate, dateNote: t.dateNote, location: t.location };
  const writes: ReturnType<typeof db.prepare>[] = [];
  const tripId = ve.event_id;
  const old = await db.prepare("SELECT json_extract(data, '$.startDate') AS s, json_extract(data, '$.endDate') AS e FROM trips WHERE id = ?").bind(tripId).first<{ s: string | null; e: string | null }>();
  // In place, so a change of ours saved meanwhile (who's going, our lists, put away) is never written over.
  writes.push(
    db.prepare("UPDATE trips SET data = json_set(data, '$.title', ?, '$.emoji', ?, '$.status', ?, '$.startDate', ?, '$.endDate', ?, '$.dateNote', ?, '$.location', ?) WHERE id = ?")
      .bind(header.title, header.emoji, header.status, header.startDate, header.endDate, header.dateNote, header.location, tripId),
    db.prepare('UPDATE village_events SET updated_at = ?, signed = ? WHERE id = ?').bind(m.updatedAt, signed, ve.id),
  );
  // Their stops, stays and travel: what's in the message, and nothing they've stopped sending.
  const have = await parts(env, tripId, { kind: 'plan', family: m.family.url });
  const keep = new Set<string>();
  const upsert = (kind: Part['kind'], shareId: string, table: string, data: (id: string) => Record<string, unknown>, extra?: (id: string) => ReturnType<typeof db.prepare>[]) => {
    const id = have.find((p) => p.kind === kind && p.share_id === shareId)?.local_id ?? crypto.randomUUID();
    keep.add(`${kind}:${shareId}`);
    writes.push(
      db.prepare(`INSERT INTO ${table} (id, trip_id, data) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`).bind(id, tripId, JSON.stringify({ ...data(id), id })),
      ...(extra?.(id) ?? []),
      db.prepare('INSERT INTO village_trip_parts (trip_id, kind, family, share_id, local_id, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at').bind(tripId, kind, m.family.url, shareId, id, m.updatedAt),
    );
  };
  t.stops.forEach((s, sort) => upsert('stop', s.id, 'trip_stops', () => StopInputSchema.parse({ label: s.label, town: s.town, timezone: s.timezone, arriveDate: s.arriveDate, leaveDate: s.leaveDate, sort })));
  t.stays.forEach((s, sort) => {
    const option = (groupId: string) => `${groupId.slice(0, 24)}${'0'.repeat(12)}`; // the one stay in that group: derived, so it stays the same
    upsert('stay', s.id, 'trip_stay_groups', (id) => ({ ...StayGroupInputSchema.parse({ label: s.name, checkIn: s.checkIn, checkOut: s.checkOut, sort }), pollId: null, chosenOptionId: option(id), chosenBy: null, chosenAt: null }), (id) => [
      db.prepare('INSERT INTO trip_stays (id, trip_id, group_id, data) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').bind(option(id), tripId, id, JSON.stringify({ ...StayInputSchema.parse({ groupId: id, name: s.name, town: s.area }), addedBy: null, bookedBy: null, id: option(id) })),
    ]);
  });
  t.legs.forEach((l, sort) => upsert('leg', l.id, 'trip_legs', () => LegInputSchema.parse({ mode: l.mode, from: l.from, to: l.to, departDate: l.departDate, departTime: l.departTime, departTz: l.departTz, arriveDate: l.arriveDate, arriveTime: l.arriveTime, arriveTz: l.arriveTz, carrier: l.carrier, number: l.number, sort })));
  await db.batch([
    db.prepare('INSERT INTO village_guard (id, ok) SELECT 1, CASE WHEN EXISTS (SELECT 1 FROM village_events WHERE id = ? AND updated_at < ?) THEN 1 ELSE 0 END').bind(ve.id, m.updatedAt),
    ...writes, ...dropParts(env, tripId, have.filter((p) => !keep.has(`${p.kind}:${p.share_id}`))), bump(env, tripId),
    db.prepare('DELETE FROM village_guard WHERE id = 1'),
  ]);
  if (ve.updated_at && old && (old.s !== t.startDate || old.e !== t.endDate)) await datesNote(env, ve, m.family, t.title);
  return true;
}

const datesUrl = (tripId: string) => `/#/trips?trip=${encodeURIComponent(tripId)}&dates=1`;
/** Their trip has new dates. As with our own trip, away days and calendar events keep theirs until a
 * grown-up changes them; nobody here saw the review before saving, so the bell says so. One per trip. */
async function datesNote(env: Env, ve: TripShareRow, by: Family, trip: string): Promise<void> {
  const db = env.DB;
  const tied = await db.prepare("SELECT EXISTS (SELECT 1 FROM away_periods WHERE trip_id = ?1) AS away, EXISTS (SELECT 1 FROM trip_publications WHERE trip_id = ?1 AND state = 'added') AS cal").bind(ve.event_id).first<{ away: number; cal: number }>();
  if (!tied?.away && !tied?.cal) return;
  const { t } = words(await familyLang(db));
  const url = datesUrl(ve.event_id);
  await db.prepare('DELETE FROM notifications WHERE url = ?').bind(url).run();
  await recordNotification(db, {
    kind: 'village', villageGroup: ve.group_id, villageOrigin: by.url, url, source: 'system',
    title: t('{family} changed the dates of “{trip}”', { family: await familyLabel(env, by, t), trip }),
    body: tied.away && tied.cal ? t('Your away days and calendar events kept the old dates. Check them.') : tied.away ? t('Your away days kept the old dates. Check them.') : t('Your calendar events kept the old dates. Check them.'),
  });
}

// ---- reading ----

/** What readTrip (travel.ts) shows about a trip's village side: who shared it, and whose each part is. */
export async function tripVillage(env: Env, tripId: string): Promise<null | {
  share: TripShareRow; group: GroupRow; by: Family | null; via: Family | null; parts: Part[]; ours: Family; familyOf: (url: string) => Family;
}> {
  const share = await sharedTrip(env, tripId);
  const group = share && (await loadGroup(env, share.group_id));
  if (!share || !group) return null;
  const families = JSON.parse(group.families) as Family[];
  const familyOf = (url: string) => families.find((f) => f.url === url) ?? { url, name: (() => { try { return new URL(url).host; } catch { return url; } })() };
  const ours = await asSent(env, '', '');
  return { share, group, by: share.owner ? familyOf(share.owner) : null, via: await relayedBy(env, group, share.owner), parts: await parts(env, tripId), ours, familyOf };
}
export const tripPublishChanged = (env: Env, ctx: WaitCtx | undefined, tripId: string) => publish(env, ctx, 'trip.changed', { id: tripId });
