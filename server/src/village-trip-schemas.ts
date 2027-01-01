// Workers-compatible. What a shared trip's messages may carry (village-trips.ts), checked at the
// boundary: every field from another family's server is listed here with its length and form, and
// unknown fields are not materialized. Signed raw envelopes are retained for relay verification,
// including unknown fields within the byte cap. No locally generated message carries a booking, a note or
// a person; a link and a price only in a place to stay a family suggested to the others (SharedPlaceSchema).
import { z } from '@hono/zod-openapi';
import { PublicTravelUrlSchema, TravelDateSchema, TravelTimeSchema, TravelZoneSchema } from './travel-schemas.ts';

export const MAX_STOPS = 50;
export const MAX_STAYS = 30;
export const MAX_LEGS = 50;
export const MAX_TRIP_DAYS = 366;

const FamilySchema = z.object({ url: z.string().max(300), name: z.string().trim().min(1).max(80) });
const ISO = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const id = z.string().uuid();
const short = z.string().trim().min(1).max(200).nullable().default(null);
const day = TravelDateSchema.nullable().default(null);
const time = TravelTimeSchema.nullable().default(null);
const zone = TravelZoneSchema.nullable().default(null);
const days = (from: string | null, to: string | null) => !from || !to || (to >= from && Date.parse(to) - Date.parse(from) <= MAX_TRIP_DAYS * 86400_000);

export const SharedStopSchema = z.object({ id, label: z.string().trim().min(1).max(200), town: short, timezone: zone, arriveDate: day, leaveDate: day });
// "Where we're staying": the chosen stay's name, its area and the nights.
export const SharedStaySchema = z.object({ id, optionId: id.optional(), name: z.string().trim().min(1).max(200), area: short, checkIn: day, checkOut: day }).refine((s) => days(s.checkIn, s.checkOut));
// "Our travel times": the kind, from and to, the times, and the carrier and number.
export const SharedLegSchema = z.object({
  id, mode: z.enum(['flight', 'drive', 'train', 'bus', 'ferry', 'rental', 'other']), from: short, to: short,
  departDate: day, departTime: time, departTz: zone, arriveDate: day, arriveTime: time, arriveTz: zone, carrier: short, number: z.string().trim().min(1).max(40).nullable().default(null),
});
export const SharedTripSchema = z.object({
  id, title: z.string().trim().min(1).max(200), emoji: z.string().max(16).nullable().default(null), status: z.enum(['idea', 'planning', 'ready']),
  startDate: day, endDate: day, dateNote: short, location: short,
  stops: z.array(SharedStopSchema).max(MAX_STOPS).default([]), stays: z.array(SharedStaySchema).max(MAX_STAYS).default([]), legs: z.array(SharedLegSchema).max(MAX_LEGS).default([]),
}).refine((t) => days(t.startDate, t.endDate), 'a trip runs at most a year');
// A day plan entry: its title, day, time, time zone and place. Nothing else.
// A day within a few years of now: one nobody plans for is refused at the door (and checked against
// the trip's own dates on arrival, village-trips.ts).
const nearDay = TravelDateSchema.refine((d) => Math.abs(Date.parse(d) - Date.now()) <= 5 * 366 * 86400_000, 'too far from today');
export const SharedEntrySchema = z.object({ id, title: z.string().trim().min(1).max(200), date: nearDay, time, tz: zone, place: short });

// An invitation shows only this: the trip's name, its dates (or the words for when) and its place.
export const InvitePreviewSchema = z.object({ title: z.string().trim().min(1).max(200), startDate: day, endDate: day, dateNote: short, location: short }).refine((t) => days(t.startDate, t.endDate));
// A place to stay a family suggested to the others (village-places.ts): what the add sheet says they
// see. Links are public https only and are never opened on arrival.
export const SharedPlaceSchema = z.object({
  id, kind: z.enum(['hotel', 'rental', 'family', 'camping', 'other']).default('other'), name: z.string().trim().min(1).max(200), town: short,
  url: PublicTravelUrlSchema.nullable().default(null), image: PublicTravelUrlSchema.nullable().default(null), sleeps: z.number().int().min(1).max(1000).nullable().default(null),
  price: z.object({
    amountMinor: z.number().int().nonnegative().max(100_000_000_000), currency: z.string().regex(/^[A-Z]{3}$/),
    basis: z.enum(['night', 'stay', 'week', 'person']).nullable().default(null), fees: z.enum(['included', 'extra', 'unknown']).default('unknown'),
  }).nullable().default(null),
});
const url = z.string().max(300);
// Who a member asks the group's maker to pass a trip message on to (village-trips.ts): not signed, and
// taken off before it's passed on, so the families it reaches check the signature on what was said.
const to = z.array(url).max(200).optional();

export const TripMessageSchemas = [
  z.object({ type: z.literal('trip'), groupId: id, family: FamilySchema, updatedAt: ISO, trip: SharedTripSchema, to }),
  z.object({ type: z.literal('trip.removed'), groupId: id, family: FamilySchema, tripId: id, to }),
  z.object({ type: z.literal('trip.entry'), groupId: id, tripId: id, tripFamily: z.string().max(300).optional(), family: FamilySchema, updatedAt: ISO, entry: SharedEntrySchema, to }),
  // family: who says so (the entry's own family, or the family that shared the trip); entryFamily: whose entry.
  z.object({ type: z.literal('trip.entry.removed'), groupId: id, tripId: id, tripFamily: z.string().max(300).optional(), family: FamilySchema, entryFamily: z.string().max(300), entryId: id, to }),
  // From the family that shared the trip: an invitation to one family (sent again with a newer updatedAt
  // when the name, dates or place change), and its end (canceled, or taken off the trip).
  z.object({ type: z.literal('trip.invite'), groupId: id, family: FamilySchema, tripId: id, invitee: url, invitedAt: ISO, updatedAt: ISO, trip: InvitePreviewSchema, to }),
  z.object({ type: z.literal('trip.invite.removed'), groupId: id, family: FamilySchema, tripId: id, invitee: url, invitedAt: ISO.nullable(), to }),
  // From the family that shared the trip, to the families on it: who's on it now (accepted), each since
  // their invitation. What a family no longer listed added and said goes.
  z.object({ type: z.literal('trip.audience'), groupId: id, family: FamilySchema, tripId: id, at: ISO, families: z.array(z.object({ url, since: ISO.nullable() })).max(200), to }),
  // From an invited family, for itself only: yes, or no (declined before, or left after, accepting).
  z.object({ type: z.literal('trip.reply'), groupId: id, family: FamilySchema, tripId: id, tripFamily: url, invitedAt: ISO, at: ISO, to }),
  z.object({ type: z.literal('trip.reply.removed'), groupId: id, family: FamilySchema, tripId: id, tripFamily: url, invitedAt: ISO.nullable(), left: z.boolean(), at: ISO, to }),
  // Picking a place together (village-places.ts). A suggestion, from the family that made it, and its end
  // (by that family, or by the family that shared the trip).
  z.object({ type: z.literal('trip.place'), groupId: id, tripId: id, tripFamily: url, family: FamilySchema, updatedAt: ISO, place: SharedPlaceSchema, to }),
  z.object({ type: z.literal('trip.place.removed'), groupId: id, tripId: id, tripFamily: url, family: FamilySchema, placeFamily: url, placeId: id, to }),
  // A family's own rating of one: its average and how many of how many rated. Never whose.
  z.object({ type: z.literal('trip.rating'), groupId: id, tripId: id, tripFamily: url, family: FamilySchema, updatedAt: ISO, placeFamily: url, placeId: id,
    average: z.number().min(1).max(5).nullable(), rated: z.number().int().min(0).max(100), of: z.number().int().min(0).max(100), to })
    .refine((r) => (r.average === null) === (r.rated === 0) && r.rated <= r.of),
  // How many of a family are coming: a number, or null once it's taken back.
  z.object({ type: z.literal('trip.heads'), groupId: id, tripId: id, tripFamily: url, family: FamilySchema, updatedAt: ISO, count: z.number().int().min(1).max(100).nullable(), to }),
  // From the family that shared the trip: how a price is split, the place chosen, ratings closed.
  z.object({ type: z.literal('trip.places'), groupId: id, tripId: id, family: FamilySchema, at: ISO, split: z.enum(['family', 'person']), chosen: z.object({ family: url, id }).nullable(), closed: z.boolean(), to }),
] as const;
export type SharedPlace = z.infer<typeof SharedPlaceSchema>;
export type SharedTrip = z.infer<typeof SharedTripSchema>;
export type SharedEntry = z.infer<typeof SharedEntrySchema>;
export type InvitePreview = z.infer<typeof InvitePreviewSchema>;
