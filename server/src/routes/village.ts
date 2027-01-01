// The village (docs/using/village.md, village.ts): linking with other families and sharing events
// with groups of them. Everything here is for parents' devices: wall screens and kids' devices get
// 403 from auth.ts (not in DISPLAY_ALLOWED), connected apps too (CONNECTED_APP_DENIED). They see a
// shared event like any other on the calendar, never the answers or comments.
// redeem and inbox are the other families' servers calling (public in auth.ts; an invite code, or
// the village token we issued them, is the credential). Its feature switch (settings.features.village) starts
// off; off, every route here answers 404.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import type { Env, WaitCtx } from '../env.ts';
import { ErrorSchema } from '../schemas.ts';
import { readFeatures } from './settings.ts';
import { emit } from '../bus.ts';
import { actorOf, ownerBlock, requestKey } from '../auth.ts';
import { TripSchema } from '../travel-schemas.ts';
import { readTrip } from './travel.ts';
import { StayLinkReply } from '../stay-links.ts';
import { stayPricesAllowed, tripVisible } from '../trip-audience.ts';
import { people } from '../pets.ts';
import { SharedPlaceSchema } from '../village-trip-schemas.ts';
import { decidePlaces, MAX_PLACES, MAX_TRIP_PLACES, overallScore, ownHeads, ownRating, ownStars, placeTotal, raters, removePlace, savePlace, splitPlace, tripNights, tripPlaces, type PlacePart, type Rating } from '../village-places.ts';
import { acceptInvite, declineInvite, inviteFamilies, leaveTrip, ownParts, ownStamp, parts, sharedTrip, shareTrip, tripInvites, uninvite, unshareTrip, type AudienceRow, type InviteResult, type InviteRow, type TripShareRow } from '../village-trips.ts';
import { fetchRecipeImage } from '../outbound.ts';
import { checkRate, clientIp } from '../ratelimit.ts';
import { stored } from '../i18n.ts';
import {
  addToGroup, asSent, commentMessage, confirm, createGroup, createInvite, distribute, dropFromGroup, eventMessage, villageName, confirmedName, nameDraft, setVillageName, MAX_NAME, groupPending, INVITE_HOURS, join,
  publicKey, receive, receiveStayLink, redeem, relayedBy, resolveGroupBlock, wireId, removeGroupHere, rsvpMessage, selfUrl, unlink, type GroupRow, type LinkRow, type VillageEventRow,
} from '../village.ts';

export const villageRoutes = createRouter();
type Ctx = Context<{ Bindings: Env }>;

const execCtx = (c: Ctx): WaitCtx | undefined => { try { return c.executionCtx; } catch { return undefined; } }; // Node: none
const off = async (c: Ctx) => !(await readFeatures(c.env.DB)).village;
const OFF = { error: 'not found' } as const;
const err = (description: string) => ({ description, content: { 'application/json': { schema: ErrorSchema } } });
const json = <T extends z.ZodTypeAny>(schema: T, description = 'ok') => ({ description, content: { 'application/json': { schema } } });
const body = <T extends z.ZodTypeAny>(schema: T) => ({ body: { content: { 'application/json': { schema } } } });
const ok = json(z.object({ ok: z.literal(true) }));

const FamilySchema = z.object({ url: z.string(), name: z.string() });
const LinkSchema = z.object({ id: z.string(), url: z.string(), name: z.string(), status: z.enum(['confirm', 'waiting', 'linked', 'blocked']).openapi({ description: "'confirm': they used our invite and a parent here confirms; 'waiting': we used theirs and their parent confirms" }), createdAt: z.string() }).openapi('VillageLink');
const GroupSchema = z
  .object({
    id: z.string(), name: z.string(), color: z.string(), emoji: z.string().nullable(),
    mine: z.boolean().openapi({ description: 'We made it (its hub): we add and take out families' }),
    families: z.array(FamilySchema), linkIds: z.array(z.string()).openapi({ description: 'Ours only: the linked families in it' }),
    categoryId: z.string().nullable(), calendarId: z.string().nullable(),
  })
  .openapi('VillageGroup');
const VillageSchema = z
  .object({
    address: z.string().nullable().openapi({ description: "This family's address in the village (PUBLIC_URL); null: not set, so the village can't work" }),
    name: z.string().openapi({ description: 'The name other families see. Until a parent confirms one: the wall’s family name, as a suggestion only, never sent' }),
    nameConfirmed: z.boolean().openapi({ description: 'A parent confirmed the name (PUT /api/village/name). Inviting, joining and accepting wait for it' }),
    blocks: z.array(z.object({ groupId: z.string(), family: z.string(), name: z.string(), choice: z.literal('stay').nullable() })),
    links: z.array(LinkSchema), invites: z.array(z.object({ id: z.string(), expiresAt: z.string() })), groups: z.array(GroupSchema),
  })
  .openapi('Village');
const GroupInputSchema = z.object({ name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), emoji: z.string().trim().max(16).nullable().optional() }).openapi('VillageGroupInput');
// Read marks (migration 0212): kept on this server per person (per device when nobody owns it), never sent.
const ReadFields = {
  unread: z.number().int().openapi({ description: "Other families' messages newer than what this person (or this device, when nobody owns it) last read here. Never sent to other families" }),
  readAt: z.string().nullable().openapi({ description: 'Where this person last read up to; null: nothing read yet' }),
};
const EventVillageSchema = z
  .object({
    shared: z.object({
      id: z.string(), group: GroupSchema.pick({ id: true, name: true, color: true, emoji: true }),
      by: FamilySchema.nullable().openapi({ description: 'The family that shared it; null: us' }),
      via: FamilySchema.nullable().openapi({ description: "The group's maker that passed it on, when it isn't the maker's own event: only the maker says who shared it. Null otherwise" }),
    }).nullable(),
    rsvps: z.array(z.object({ family: FamilySchema, mine: z.boolean(), answer: z.enum(['yes', 'maybe', 'no']) })).openapi({ description: 'Answers for this occurrence (a repeating event is answered one occurrence at a time)' }),
    comments: z.array(z.object({ id: z.string(), family: FamilySchema, mine: z.boolean(), author: z.string().nullable(), body: z.string(), createdAt: z.string() })),
    canShare: z.boolean().openapi({ description: 'Not shared yet and ours to share: an event (one-time or repeating) on one of our Kinwall calendars' }),
    cancelled: z.boolean().openapi({ description: 'This occurrence was called off by the family that shared it' }),
    ...ReadFields,
  })
  .openapi('EventVillage');

const linkOut = (l: LinkRow) => ({ id: l.id, url: l.url, name: l.name, status: l.status, createdAt: l.created_at });
async function groupOut(c: Ctx, g: GroupRow) {
  const linkIds = g.hub ? [] : (await c.env.DB.prepare('SELECT link_id FROM village_group_links WHERE group_id = ?').bind(g.id).all<{ link_id: string }>()).results.map((r) => r.link_id);
  return { id: g.id, name: g.name, color: g.color, emoji: g.emoji, mine: !g.hub, families: JSON.parse(g.families) as { url: string; name: string }[], linkIds, categoryId: g.category_id, calendarId: g.calendar_id };
}
const loadLink = (c: Ctx, id: string) => c.env.DB.prepare('SELECT * FROM village_links WHERE id = ?').bind(id).first<LinkRow>();
const loadGroup = (c: Ctx, id: string) => c.env.DB.prepare('SELECT * FROM village_groups WHERE id = ?').bind(id).first<GroupRow>();
const TOO_MANY_COMMENTS = stored('error', 'That’s a lot of comments for one hour. Try again later.');
const NAME_FIRST = stored('error', 'First confirm the name other families see.');
const NAME_ERRORS = {
  blank: stored('error', 'Type the name other families will see.'),
  default: stored('error', 'Pick a name other families will know you by, not “Our Family”.'),
  invalid: stored('error', 'Use up to 80 letters, numbers, spaces and emoji.'),
  busy: stored('error', 'That’s a lot of name changes for one day. Try again tomorrow.'),
} as const;
const NO_ADDRESS = stored('error', 'This Kinwall needs its public address set before it can join a village (PUBLIC_URL).');

// ---- the other families' servers ----

const RedeemBody = z.object({ code: z.string(), url: z.string(), name: z.string(), replyCode: z.string().optional() }).openapi('VillageRedeem');
villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/redeem', tags: ['Village'], summary: "Another family's server uses one of our codes and gets a village token for us (no sign-in: the code is the credential)",
    request: body(RedeemBody),
    responses: { 200: json(z.object({ url: z.string(), name: z.string(), token: z.string().openapi({ description: "Bearer token with scope 'village:deliver': POST /api/village/inbox only" }), publicKey: z.string().openapi({ description: 'Our Ed25519 public key (raw, base64url): what we say in the village is signed with it' }) })), 400: err('not an invite'), 403: err('code used, expired, or not theirs'), 404: err('village off'), 409: err('already linked'), 429: err('too many tries') },
  }),
  async (c) => {
    if ((await off(c)) || !selfUrl(c.env)) return c.json(OFF, 404);
    const res = await redeem(c.env, c.req.valid('json'), clientIp(c));
    return c.json(res.body as never, res.status);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/inbox', tags: ['Village'], summary: "A message from a linked family's server, with the village token we issued it", security: [{ Bearer: [] }], request: body(z.object({ type: z.string() }).passthrough()), responses: { 200: json(z.union([z.object({ ok: z.literal(true) }), StayLinkReply, z.object({ result: z.null() })])), 400: err('not a village message'), 401: err('unknown or revoked token'), 403: err('not linked, not in that group, or not signed by the family it names'), 404: err('village off'), 429: err('too many messages'), 503: err('the sending family key is not available yet: send it again later') } }),
  async (c) => {
    if ((await off(c)) || !selfUrl(c.env)) return c.json(OFF, 404);
    const message = c.req.valid('json');
    const auth = c.req.header('Authorization') ?? null;
    if (message.type === 'trip.stay-link') {
      c.header('Cache-Control', 'no-store');
      return c.json(await receiveStayLink(c.env, message, auth) ?? { result: null }, 200);
    }
    const res = await receive(c.env, execCtx(c), message, auth);
    return res.status === 200 ? c.json({ ok: true as const }, 200) : c.json({ error: res.error! }, res.status);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/village/key', tags: ['Village'], summary: "Our public key (no sign-in), for other families' servers checking what we signed", responses: { 200: json(z.object({ url: z.string(), publicKey: z.string().openapi({ description: 'Ed25519, raw, base64url' }) })), 404: err('village off') } }),
  async (c) => {
    if ((await off(c)) || !selfUrl(c.env)) return c.json(OFF, 404);
    return c.json({ url: selfUrl(c.env)!, publicKey: await publicKey(c.env) }, 200);
  },
);

// ---- this family ----

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/village', tags: ['Village'], summary: 'The families in our village, open invites and our groups (parents)', security: [{ Bearer: [] }], responses: { 200: json(VillageSchema), 404: err('village off') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const db = c.env.DB;
    const [links, invites, groups] = await db.batch<unknown>([
      db.prepare('SELECT * FROM village_links ORDER BY status, name'),
      db.prepare('SELECT id, expires_at FROM village_codes WHERE link_id IS NULL AND expires_at > ? ORDER BY created_at').bind(new Date().toISOString()),
      db.prepare('SELECT * FROM village_groups ORDER BY name'),
    ]);
    return c.json({
      address: selfUrl(c.env),
      name: await nameDraft(c.env),
      nameConfirmed: !!(await confirmedName(c.env)),
      blocks: (await db.prepare('SELECT group_id AS groupId, family, name, choice FROM village_group_blocks').all<{ groupId: string; family: string; name: string; choice: 'stay' | null }>()).results,
      links: (links.results as LinkRow[]).map(linkOut),
      invites: (invites.results as { id: string; expires_at: string }[]).map((i) => ({ id: i.id, expiresAt: i.expires_at })),
      groups: await Promise.all((groups.results as GroupRow[]).map((g) => groupOut(c, g))),
    }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/village/name', tags: ['Village'], summary: `Confirm or change the name other families see (full-access parents): trimmed, up to ${MAX_NAME} characters, no control or text-direction characters, not blank and not the default family name in any language. It never changes the wall's family name. Linked families get it signed, and pass it on in the groups they run; at most 10 changes a day`,
    security: [{ Bearer: [] }], request: body(z.object({ name: z.string().max(200) })),
    responses: { 200: json(z.object({ name: z.string(), nameConfirmed: z.literal(true) })), 400: err('blank, the default name, too long or a character we refuse'), 403: err('not a full-access device'), 404: err('village off'), 429: err('too many changes today') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const res = await setVillageName(c.env, execCtx(c), c.req.valid('json').name);
    if (res !== 'ok') return c.json({ error: NAME_ERRORS[res] }, res === 'busy' ? 429 : 400);
    return c.json({ name: (await confirmedName(c.env))!, nameConfirmed: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/invites', tags: ['Village'], summary: `A new invite link for another family: a 100-bit code, single use, ${INVITE_HOURS} hours`, security: [{ Bearer: [] }], responses: { 201: json(z.object({ invite: z.string(), expiresAt: z.string() })), 400: err('no public address'), 404: err('village off'), 409: err('confirm the name other families see first (PUT /api/village/name)') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!selfUrl(c.env)) return c.json({ error: NO_ADDRESS }, 400);
    if (!(await confirmedName(c.env))) return c.json({ error: NAME_FIRST }, 409);
    return c.json(await createInvite(c.env), 201);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/village/invites/{id}', tags: ['Village'], summary: 'Cancel an invite', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }) }, responses: { 200: ok, 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const res = await c.env.DB.prepare('DELETE FROM village_codes WHERE id = ? AND link_id IS NULL').bind(c.req.valid('param').id).run();
    return res.meta.changes ? c.json({ ok: true as const }, 200) : c.json({ error: 'not found' }, 404);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/join', tags: ['Village'], summary: "Use another family's invite: their server gives us a token and gets our invite back; their parent then confirms",
    security: [{ Bearer: [] }], request: body(z.object({ invite: z.string().min(1).max(500) })),
    responses: { 201: json(LinkSchema), 400: err('not an invite, or no public address'), 404: err('village off'), 409: err('already linked, or the name other families see is not confirmed yet'), 502: err('their server refused it') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!selfUrl(c.env)) return c.json({ error: NO_ADDRESS }, 400);
    if (!(await confirmedName(c.env))) return c.json({ error: NAME_FIRST }, 409);
    const res = await join(c.env, c.req.valid('json').invite);
    return 'error' in res ? c.json({ error: res.error }, res.status) : c.json(linkOut(res.link), 201);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/links/{id}/accept', tags: ['Village'], summary: 'Confirm a family that used our invite: our server uses their invite back, and the link is active both ways', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }) }, responses: { 200: json(LinkSchema), 404: err('not found or not waiting for us'), 409: err('confirm the name other families see first (PUT /api/village/name)'), 502: err('their server refused it') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const link = await loadLink(c, c.req.valid('param').id);
    if (!link || link.status !== 'confirm') return c.json({ error: 'not found' }, 404);
    if (!(await confirmedName(c.env))) return c.json({ error: NAME_FIRST }, 409);
    const res = await confirm(c.env, link);
    if ('error' in res) return c.json({ error: res.error }, res.status);
    return c.json(linkOut({ ...link, status: 'linked' }), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/links/{id}/block', tags: ['Village'], summary: 'Remove a family and refuse them from now on', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }) }, responses: { 200: ok, 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const link = await loadLink(c, c.req.valid('param').id);
    if (!link) return c.json({ error: 'not found' }, 404);
    await unlink(c.env, execCtx(c), link, { tell: true, block: true });
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/village/links/{id}', tags: ['Village'], summary: "Remove a family from our village (or say no to one asking, or unblock one): their groups leave our calendar, they leave ours", security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }) }, responses: { 200: ok, 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const link = await loadLink(c, c.req.valid('param').id);
    if (!link) return c.json({ error: 'not found' }, 404);
    await unlink(c.env, execCtx(c), link, { tell: true });
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/groups', tags: ['Village'], summary: 'Make a group (we keep it: we add families, it lives on our server)', security: [{ Bearer: [] }], request: body(GroupInputSchema), responses: { 201: json(GroupSchema), 404: err('village off'), 400: err('no public address') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!selfUrl(c.env)) return c.json({ error: NO_ADDRESS }, 400);
    const { name, color, emoji } = c.req.valid('json');
    const g = await createGroup(c.env, { name, color, emoji: emoji || null });
    emit(c, 'calendar.changed', { id: g.calendar_id });
    return c.json(await groupOut(c, g), 201);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/village/groups/{id}', tags: ['Village'], summary: "End a group we made (every family's copy goes), or leave someone else's", security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }) }, responses: { 200: ok, 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const g = await loadGroup(c, c.req.valid('param').id);
    if (!g) return c.json({ error: 'not found' }, 404);
    await distribute(c.env, execCtx(c), g, { type: 'group.removed', groupId: g.id });
    await removeGroupHere(c.env, g);
    emit(c, 'calendar.changed', { id: g.calendar_id });
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/village/groups/{id}/families/{linkId}', tags: ['Village'], summary: 'Add a family from our village to a group we made', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string(), linkId: z.string() }) }, responses: { 200: json(GroupSchema), 400: err('not our group, or not linked'), 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const { id, linkId } = c.req.valid('param');
    const [g, link] = [await loadGroup(c, id), await loadLink(c, linkId)];
    if (!g || !link) return c.json({ error: 'not found' }, 404);
    if (g.hub) return c.json({ error: 'Only the family that made a group adds families to it.' }, 400);
    if (link.status !== 'linked') return c.json({ error: "That family isn't in your village yet." }, 400);
    await addToGroup(c.env, execCtx(c), g, link);
    return c.json(await groupOut(c, (await loadGroup(c, id))!), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/village/groups/{id}/families/{linkId}', tags: ['Village'], summary: 'Take a family out of a group we made', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string(), linkId: z.string() }) }, responses: { 200: json(GroupSchema), 400: err('not our group'), 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const { id, linkId } = c.req.valid('param');
    const [g, link] = [await loadGroup(c, id), await loadLink(c, linkId)];
    if (!g || !link) return c.json({ error: 'not found' }, 404);
    if (g.hub) return c.json({ error: 'Only the family that made a group adds families to it.' }, 400);
    await dropFromGroup(c.env, execCtx(c), g, link, true);
    return c.json(await groupOut(c, (await loadGroup(c, id))!), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/village/groups/{id}/block-choice', tags: ['Village'], summary: 'Choose to leave a third-party group or stay while hiding a blocked family', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string() }), ...body(z.object({ family: z.string(), choice: z.enum(['stay', 'leave']) })) }, responses: { 200: ok, 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const { family, choice } = c.req.valid('json');
    return await resolveGroupBlock(c.env, execCtx(c), c.req.valid('param').id, family, choice) ? c.json({ ok: true as const }, 200) : c.json(OFF, 404);
  },
);

// ---- an event's village side ----

type EventRow = { id: string; calendar_id: string; rrule: string | null; kind: string };
const loadEvent = (c: Ctx, id: string) => c.env.DB.prepare('SELECT e.id, e.calendar_id, e.rrule, k.kind FROM events e JOIN calendars k ON k.id = e.calendar_id WHERE e.id = ?').bind(id).first<EventRow>();
const sharedOf = (c: Ctx, eventId: string) => c.env.DB.prepare("SELECT * FROM village_events WHERE event_id = ? AND kind = 'event'").bind(eventId).first<VillageEventRow>();
const id = z.object({ id: z.string() });
// A repeating event is answered one occurrence at a time (its start, as GET /api/events gives it).
const Occurrence = z.string().max(40).optional().openapi({ description: "A repeating event's occurrence: its start, as in GET /api/events. Left out for a one-time event" });
const occurrenceOf = (ev: EventRow, given: string | undefined) => (ev.rrule ? given ?? '' : '');

async function eventVillage(c: Ctx, ev: EventRow, occurrence = '') {
  const ve = await sharedOf(c, ev.id);
  if (!ve) return { shared: null, rsvps: [], comments: [], canShare: ev.kind === 'local', cancelled: false, unread: 0, readAt: null };
  const g = (await loadGroup(c, ve.group_id))!;
  const families = JSON.parse(g.families) as { url: string; name: string }[];
  const quiet = await groupPending(c.env, g.id); // hidden while a parent answers the block question
  const [rsvps, comments, cancelled] = quiet ? [{ results: [] }, { results: [] }, { results: [] }] : await c.env.DB.batch<unknown>([
    c.env.DB.prepare('SELECT * FROM village_rsvps WHERE event_id = ? AND occurrence = ? ORDER BY name').bind(ve.id, occurrence),
    c.env.DB.prepare('SELECT * FROM village_comments WHERE event_id = ? ORDER BY created_at').bind(ve.id),
    c.env.DB.prepare('SELECT 1 FROM village_cancelled WHERE event_id = ? AND occurrence = ?').bind(ev.id, occurrence),
  ]);
  const ours = { url: selfUrl(c.env) ?? '', name: await villageName(c.env) };
  return {
    shared: { id: ve.id, group: { id: g.id, name: g.name, color: g.color, emoji: g.emoji }, by: ve.owner ? (families.find((f) => f.url === ve.owner) ?? { url: ve.owner, name: new URL(ve.owner).host }) : null, via: await relayedBy(c.env, g, ve.owner) },
    rsvps: (rsvps.results as { family: string; name: string; answer: 'yes' | 'maybe' | 'no' }[]).map((r) => ({ family: r.family ? { url: r.family, name: r.name } : ours, mine: !r.family, answer: r.answer })),
    comments: (comments.results as { id: string; family: string; family_name: string; author: string | null; body: string; created_at: string }[]).map((m) => ({ id: m.id, family: m.family ? { url: m.family, name: m.family_name } : ours, mine: !m.family, author: m.author, body: m.body, createdAt: m.created_at })),
    canShare: false,
    cancelled: cancelled.results.length > 0,
    ...(await readMark(c, ve.id, comments.results as { family: string; created_at: string }[])),
  };
}

/** Who reads here, for read marks: the person a device belongs to, else the device itself. */
async function reader(c: Ctx): Promise<string> {
  const k = await requestKey(c);
  return k?.owner ? `m:${k.owner}` : `k:${k?.id ?? k?.name ?? ''}`;
}
/** How many of the other families' messages are newer than this reader's mark (else everyone's start). */
async function readMark(c: Ctx, share: string, comments: { family: string; created_at: string }[]) {
  const row = await c.env.DB.prepare("SELECT at FROM village_reads WHERE event_id = ? AND reader IN (?, '*') ORDER BY reader = '*' LIMIT 1").bind(share, await reader(c)).first<{ at: string }>();
  const at = row?.at ?? null;
  return { unread: comments.filter((m) => m.family && (!at || m.created_at > at)).length, readAt: at };
}
/** Mark a shared thing's messages read up to `at` (the newest one shown), here only. */
async function markRead(c: Ctx, share: string, at: string) {
  await c.env.DB.prepare('INSERT INTO village_reads (event_id, reader, at) VALUES (?, ?, ?) ON CONFLICT(event_id, reader) DO UPDATE SET at = max(at, excluded.at)').bind(share, await reader(c), at).run();
}
const ReadBody = z.object({ at: z.string().min(1).max(40).openapi({ description: 'The newest message shown (its createdAt)' }) });

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/events/{id}/village', tags: ['Village'], summary: "An event's village side: the group it's shared with, each family's answer (to that occurrence) and the comments", security: [{ Bearer: [] }], request: { params: id, query: z.object({ occurrence: Occurrence }) }, responses: { 200: json(EventVillageSchema), 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || (ve?.owner && await groupPending(c.env, ve.group_id))) return c.json({ error: 'not found' }, 404);
    return c.json(await eventVillage(c, ev, occurrenceOf(ev, c.req.valid('query').occurrence)), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/events/{id}/village', tags: ['Village'], summary: 'Share one of our events (one-time or repeating) with a group: its title, time, repeat rule and place, never its notes or people',
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ groupId: z.string() })) },
    responses: { 200: json(EventVillageSchema), 400: err('cannot be shared'), 404: err('not found') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const g = await loadGroup(c, c.req.valid('json').groupId);
    if (!ev || !g) return c.json({ error: 'not found' }, 404);
    if (ev.kind !== 'local') return c.json({ error: 'Only events on your Kinwall calendars can be shared for now.' }, 400);
    if (await sharedOf(c, ev.id)) return c.json({ error: "It's already shared. Stop sharing it first." }, 400);
    const shareId = crypto.randomUUID();
    const ve: VillageEventRow = { id: shareId, share_id: shareId, group_id: g.id, owner: null, event_id: ev.id, updated_at: new Date().toISOString() };
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO village_events (id, share_id, group_id, owner, event_id, updated_at) VALUES (?,?,?,?,?,?)').bind(ve.id, ve.share_id, ve.group_id, null, ve.event_id, ve.updated_at),
      c.env.DB.prepare('UPDATE events SET category_id = ? WHERE id = ?').bind(g.category_id, ev.id), // the group's look here too
    ]);
    await distribute(c.env, execCtx(c), g, (await eventMessage(c.env, ve))!);
    emit(c, 'events.changed', { calendarId: ev.calendar_id });
    return c.json(await eventVillage(c, ev), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/events/{id}/village', tags: ['Village'], summary: 'Stop sharing one of our events: it leaves the other families’ calendars', security: [{ Bearer: [] }], request: { params: id }, responses: { 200: ok, 400: err('not ours'), 404: err('not shared') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ve = await sharedOf(c, c.req.valid('param').id);
    if (!ve) return c.json({ error: 'not found' }, 404);
    if (ve.owner) return c.json({ error: 'Only the family that shared it can stop sharing it.' }, 400);
    const g = (await loadGroup(c, ve.group_id))!;
    await c.env.DB.prepare('DELETE FROM village_events WHERE id = ?').bind(ve.id).run();
    await distribute(c.env, execCtx(c), g, { type: 'event.removed', groupId: g.id, family: await asSent(c.env, '', ''), eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(c.env) });
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/events/{id}/village/rsvp', tags: ['Village'], summary: "Our family's answer to a shared event, or one occurrence of a repeating one (one per family)",
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ answer: z.enum(['yes', 'maybe', 'no']), occurrence: Occurrence })) }, responses: { 200: json(EventVillageSchema), 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || !ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    const { answer, occurrence } = c.req.valid('json');
    const row = { event_id: ve.id, occurrence: occurrenceOf(ev, occurrence), family: '', name: await villageName(c.env), answer, updated_at: new Date().toISOString() };
    await c.env.DB.prepare('INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(event_id, occurrence, family) DO UPDATE SET answer = excluded.answer, name = excluded.name, updated_at = excluded.updated_at')
      .bind(row.event_id, row.occurrence, row.family, row.name, row.answer, row.updated_at).run();
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, await rsvpMessage(c.env, ve, row));
    return c.json(await eventVillage(c, ev, row.occurrence), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/events/{id}/village/cancelled', tags: ['Village'], summary: 'Call off (or bring back) one occurrence of a repeating event we shared, for every family in the group',
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ occurrence: z.string().min(1).max(40), cancelled: z.boolean() })) }, responses: { 200: json(EventVillageSchema), 400: err('not ours, or not repeating'), 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || !ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    if (ve.owner || !ev.rrule) return c.json({ error: 'Only the family that shared a repeating event can call off one of its days.' }, 400);
    const { occurrence, cancelled } = c.req.valid('json');
    await (cancelled
      ? c.env.DB.prepare('INSERT OR IGNORE INTO village_cancelled (event_id, occurrence) VALUES (?, ?)').bind(ev.id, occurrence)
      : c.env.DB.prepare('DELETE FROM village_cancelled WHERE event_id = ? AND occurrence = ?').bind(ev.id, occurrence)).run();
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, { type: 'occurrence.cancelled', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(c.env), family: await asSent(c.env, '', ''), occurrence, cancelled, at: new Date().toISOString() });
    emit(c, 'events.changed', { calendarId: ev.calendar_id });
    return c.json(await eventVillage(c, ev, occurrence), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/events/{id}/village/read', tags: ['Village'], summary: "Mark a shared event's messages read up to the newest one shown, for this person (or this device when nobody owns it). Kept here only, never sent to other families",
    security: [{ Bearer: [] }], request: { params: id, ...body(ReadBody) }, responses: { 200: ok, 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || !ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    await markRead(c, ve.id, c.req.valid('json').at);
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/events/{id}/village/comments', tags: ['Village'], summary: 'Comment on a shared event: every family in the group sees it, with your first name',
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ body: z.string().trim().min(1).max(2000) })) }, responses: { 201: json(EventVillageSchema), 404: err('not shared'), 429: err('too many comments') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ev = await loadEvent(c, c.req.valid('param').id);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || !ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    if (!(await checkRate(c.env.DB, 'village-comments', 60, 3600_000))) return c.json({ error: TOO_MANY_COMMENTS }, 429);
    const actor = (await actorOf(c)).memberId;
    const author = actor ? (await c.env.DB.prepare('SELECT name FROM members WHERE id = ?').bind(actor).first<{ name: string }>())?.name ?? null : null;
    const commentId = crypto.randomUUID();
    const row = { id: commentId, share_id: commentId, event_id: ve.id, family: '', family_name: await villageName(c.env), author, body: c.req.valid('json').body, created_at: new Date().toISOString() };
    await c.env.DB.prepare('INSERT INTO village_comments (id, share_id, event_id, family, family_name, author, body, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(row.id, row.share_id, row.event_id, row.family, row.family_name, row.author, row.body, row.created_at).run();
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, await commentMessage(c.env, ve, row));
    return c.json(await eventVillage(c, ev), 201);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/events/{id}/village/comments/{commentId}', tags: ['Village'], summary: 'Delete one of our comments, for every family', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string(), commentId: z.string() }) }, responses: { 200: json(EventVillageSchema), 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const { id: eventId, commentId } = c.req.valid('param');
    const ev = await loadEvent(c, eventId);
    const ve = ev && (await sharedOf(c, ev.id));
    if (!ev || !ve) return c.json({ error: 'not found' }, 404);
    const gone = await c.env.DB.prepare("DELETE FROM village_comments WHERE id = ? AND event_id = ? AND family = '' RETURNING share_id").bind(commentId, ve.id).first<{ share_id: string }>();
    if (!gone) return c.json({ error: 'not found' }, 404);
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, { type: 'comment.removed', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(c.env), family: await asSent(c.env, '', ''), commentId: gone.share_id });
    return c.json(await eventVillage(c, ev), 200);
  },
);

// ---- a trip's village side (village-trips.ts) ----
// Sharing and answering are for a parent's full-access device; walls and kids' devices see a shared
// trip in Trips like any other, never the answers or comments (auth.ts), connected apps none of it.

const TripVillageSchema = z
  .object({
    shared: EventVillageSchema.shape.shared,
    rsvps: z.array(z.object({ family: FamilySchema, mine: z.boolean(), answer: z.enum(['yes', 'maybe', 'no']) })).openapi({ description: 'Going, Maybe or Can’t go: one answer per family for the whole trip' }),
    comments: EventVillageSchema.shape.comments,
    families: z.array(z.object({ family: FamilySchema, state: z.enum(['invited', 'accepted', 'declined', 'left']), invitedAt: z.string().nullable() })).nullable()
      .openapi({ description: "On a trip we shared: each family we invited and its answer ('invited': not answered yet). Null on another family's trip" }),
    onTrip: z.array(FamilySchema).nullable()
      .openapi({ description: "On another family's trip: the families on it as this Kinwall already knows them (the family that shared it first, then the ones it listed as on it, not us). Null on a trip we shared" }),
    ...ReadFields,
  })
  .openapi('TripVillage');
const TripInviteSchema = z
  .object({
    id: z.string(), group: z.object({ id: z.string(), name: z.string(), color: z.string(), emoji: z.string().nullable() }),
    by: FamilySchema, via: FamilySchema.nullable(), invitedAt: z.string(),
    trip: z.object({ title: z.string(), startDate: z.string().nullable(), endDate: z.string().nullable(), dateNote: z.string().nullable(), location: z.string().nullable() }),
  })
  .openapi('VillageTripInvite', { description: 'An invitation to another family’s trip: only its name, dates and place, and who invited us. Nothing else is sent until we accept' });
const fullAccess = async (c: Ctx) => (await requestKey(c))?.scope === 'admin';
const PARENTS_ONLY = stored('error', 'A grown-up needs to do this from a full-access device.');
const tripRow = (c: Ctx, id: string) => c.env.DB.prepare('SELECT id, data FROM trips WHERE id = ?').bind(id).first<{ id: string; data: string }>();

async function tripTalk(c: Ctx, ve: TripShareRow) {
  const g = (await loadGroup(c, ve.group_id))!;
  const families = JSON.parse(g.families) as { url: string; name: string }[];
  const quiet = await groupPending(c.env, g.id); // hidden while a parent answers the block question
  const [rsvps, comments] = quiet ? [{ results: [] }, { results: [] }] : await c.env.DB.batch<unknown>([
    c.env.DB.prepare("SELECT * FROM village_rsvps WHERE event_id = ? AND occurrence = '' ORDER BY name").bind(ve.id),
    c.env.DB.prepare('SELECT * FROM village_comments WHERE event_id = ? ORDER BY created_at').bind(ve.id),
  ]);
  const ours = { url: selfUrl(c.env) ?? '', name: await villageName(c.env) };
  return {
    shared: { id: ve.id, group: { id: g.id, name: g.name, color: g.color, emoji: g.emoji }, by: ve.owner ? (families.find((f) => f.url === ve.owner) ?? { url: ve.owner, name: new URL(ve.owner).host }) : null, via: await relayedBy(c.env, g, ve.owner) },
    rsvps: (rsvps.results as { family: string; name: string; answer: 'yes' | 'maybe' | 'no' }[]).map((r) => ({ family: r.family ? { url: r.family, name: r.name } : ours, mine: !r.family, answer: r.answer })),
    comments: (comments.results as { id: string; family: string; family_name: string; author: string | null; body: string; created_at: string }[]).map((m) => ({ id: m.id, family: m.family ? { url: m.family, name: m.family_name } : ours, mine: !m.family, author: m.author, body: m.body, createdAt: m.created_at })),
    families: ve.owner ? null : (await c.env.DB.prepare('SELECT * FROM village_trip_audience WHERE share = ? ORDER BY family').bind(ve.id).all<AudienceRow>()).results
      .filter((r) => r.family !== ours.url).map((r) => ({ family: families.find((f) => f.url === r.family) ?? { url: r.family, name: new URL(r.family).host }, state: r.state, invitedAt: r.invited_at })),
    // Who's on their trip, from the list the family that shared it sent (village_events.audience): nothing new is asked for.
    onTrip: ve.owner ? [ve.owner, ...((JSON.parse(ve.audience ?? '[]') as { url: string }[]).map((a) => a.url))].filter((u, i, all) => u !== ours.url && all.indexOf(u) === i)
      .map((u) => families.find((f) => f.url === u) ?? { url: u, name: new URL(u).host }) : null,
    ...(await readMark(c, ve.id, comments.results as { family: string; created_at: string }[])),
  };
}
/** Why nobody was invited (village-trips.ts InviteResult). */
const noMoreInvites = (res: Exclude<InviteResult, 'ok'>) => 'full' in res
  ? stored('error', 'There’s no room to share more with your village right now, so nobody was invited. Stop sharing an event or trip first.')
  : res.family ? stored('error', 'You’ve invited {family} a few times this week, so nobody was invited. Try again in a few days.', { family: res.family })
  : stored('error', 'That’s a lot of invitations for one hour, so nobody was invited. Try again later.');
/** The shared trip a route names, when this request may see it. */
async function sharedTripOf(c: Ctx): Promise<TripShareRow | null> {
  const t = await readTrip(c as never, c.req.param('id')!, false);
  if (!t || !(await tripVisible(c as never, t))) return null;
  return sharedTrip(c.env, t.id);
}

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/trips/{id}/village', tags: ['Village'], summary: "A shared trip's answers and comments (parents)", security: [{ Bearer: [] }], request: { params: id }, responses: { 200: json(TripVillageSchema), 404: err('not shared') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ve = await sharedTripOf(c);
    return ve ? c.json(await tripTalk(c, ve), 200) : c.json({ error: 'not found' }, 404);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/trips/{id}/village', tags: ['Village'],
    summary: "Share one of our trips with a group (one group per trip), or change what's shared. Sent: its name, emoji, status, when, place, stops and dated day plan entries; with stays, each chosen stay's name, area and nights; with legs, each leg's kind, from and to, times, carrier and number. Never notes, links, prices, bookings, care, lists, people or away days",
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ groupId: z.string(), stays: z.boolean().optional(), legs: z.boolean().optional(),
      families: z.array(z.string()).max(200).optional().openapi({ description: "When sharing: the addresses of the group's families to invite (all of them when left out). Families not invited get nothing about the trip" }) })) },
    responses: { 200: json(TripSchema), 400: err('cannot be shared'), 403: err('not a full-access device'), 404: err('not found'), 429: err('invited too often') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const tripId = c.req.valid('param').id;
    const { groupId, stays, legs, families } = c.req.valid('json');
    const [row, g] = [await tripRow(c, tripId), await loadGroup(c, groupId)];
    if (!row || !g) return c.json({ error: 'not found' }, 404);
    const ve = await sharedTrip(c.env, tripId);
    if (ve?.owner) return c.json({ error: stored('error', 'Another family shared this trip. Only they can share it.') }, 400);
    if (ve && ve.group_id !== g.id) return c.json({ error: stored('error', 'This trip is shared with another group. Stop sharing it first.') }, 400);
    const audience = (JSON.parse(row.data) as { audience?: string }).audience ?? 'everyone';
    if (audience !== 'everyone') return c.json({ error: stored('error', 'Only a trip everyone in your family can see can be shared.') }, 400);
    const res = await shareTrip(c.env, execCtx(c), tripId, g, stays ?? !!ve?.share_stays, legs ?? !!ve?.share_legs, families);
    emit(c, 'trip.changed', { id: tripId });
    if (res !== 'ok') return c.json({ error: noMoreInvites(res) }, 429);
    return c.json((await readTrip(c as never, tripId))!, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/trips/{id}/village', tags: ['Village'], summary: "Stop sharing one of our trips: it leaves the other families' Trips (what they added to their own copy stays theirs), and their day plan entries leave ours", security: [{ Bearer: [] }], request: { params: id }, responses: { 200: ok, 400: err('not ours'), 403: err('not a full-access device'), 404: err('not shared') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTrip(c.env, c.req.valid('param').id);
    if (!ve) return c.json({ error: 'not found' }, 404);
    if (ve.owner) return c.json({ error: stored('error', 'Only the family that shared it can stop sharing it.') }, 400);
    await unshareTrip(c.env, execCtx(c), ve);
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/trips/{id}/village/rsvp', tags: ['Village'], summary: "Our family's answer to a shared trip: Going, Maybe or Can't go (one per family, for the whole trip)",
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ answer: z.enum(['yes', 'maybe', 'no']) })) }, responses: { 200: json(TripVillageSchema), 403: err('not a full-access device'), 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    const prev = (await c.env.DB.prepare("SELECT updated_at FROM village_rsvps WHERE event_id = ? AND occurrence = '' AND family = ''").bind(ve.id).first<{ updated_at: string }>())?.updated_at;
    const row = { event_id: ve.id, occurrence: '', family: '', name: await villageName(c.env), answer: c.req.valid('json').answer, updated_at: ownStamp(ve, prev) };
    await c.env.DB.prepare('INSERT INTO village_rsvps (event_id, occurrence, family, name, answer, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(event_id, occurrence, family) DO UPDATE SET answer = excluded.answer, name = excluded.name, updated_at = excluded.updated_at')
      .bind(row.event_id, row.occurrence, row.family, row.name, row.answer, row.updated_at).run();
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, await rsvpMessage(c.env, ve, row));
    return c.json(await tripTalk(c, ve), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/trips/{id}/village/read', tags: ['Village'], summary: "Mark a shared trip's messages read up to the newest one shown, for this person (or this device when nobody owns it). Kept here only, never sent to other families",
    security: [{ Bearer: [] }], request: { params: id, ...body(ReadBody) }, responses: { 200: ok, 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const ve = await sharedTripOf(c);
    if (!ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    await markRead(c, ve.id, c.req.valid('json').at);
    return c.json({ ok: true as const }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/trips/{id}/village/comments', tags: ['Village'], summary: 'Comment on a shared trip: every family in the group sees it, with your first name',
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ body: z.string().trim().min(1).max(2000) })) }, responses: { 201: json(TripVillageSchema), 403: err('not a full-access device'), 404: err('not shared'), 429: err('too many comments') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    if (!(await checkRate(c.env.DB, 'village-comments', 60, 3600_000))) return c.json({ error: TOO_MANY_COMMENTS }, 429);
    const actor = (await actorOf(c)).memberId;
    const author = actor ? (await c.env.DB.prepare('SELECT name FROM members WHERE id = ?').bind(actor).first<{ name: string }>())?.name ?? null : null;
    const commentId = crypto.randomUUID();
    const row = { id: commentId, share_id: commentId, event_id: ve.id, family: '', family_name: await villageName(c.env), author, body: c.req.valid('json').body, created_at: ownStamp(ve) };
    await c.env.DB.prepare('INSERT INTO village_comments (id, share_id, event_id, family, family_name, author, body, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(row.id, row.share_id, row.event_id, row.family, row.family_name, row.author, row.body, row.created_at).run();
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, await commentMessage(c.env, ve, row));
    return c.json(await tripTalk(c, ve), 201);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/trips/{id}/village/comments/{commentId}', tags: ['Village'], summary: 'Delete one of our comments on a shared trip, for every family', security: [{ Bearer: [] }], request: { params: z.object({ id: z.string(), commentId: z.string() }) }, responses: { 200: json(TripVillageSchema), 403: err('not a full-access device'), 404: err('not found') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve) return c.json({ error: 'not found' }, 404);
    const gone = await c.env.DB.prepare("DELETE FROM village_comments WHERE id = ? AND event_id = ? AND family = '' RETURNING share_id").bind(c.req.valid('param').commentId, ve.id).first<{ share_id: string }>();
    if (!gone) return c.json({ error: 'not found' }, 404);
    await distribute(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, { type: 'comment.removed', groupId: ve.group_id, eventId: wireId(ve), eventFamily: ve.owner ?? selfUrl(c.env), family: await asSent(c.env, '', ''), commentId: gone.share_id });
    return c.json(await tripTalk(c, ve), 200);
  },
);

// ---- picking a place together (village-places.ts) ----
// Every device in the family that sees the trip reads the suggestions and rates them (its own person, or
// whoever a wall asked); adding, changing and deciding are for a parent's full-access device. Amounts,
// the split and who hasn't said how many are coming go only where stay prices may (stayPricesAllowed).

const MineSchema = FamilySchema.extend({ mine: z.boolean() });
const PlaceInputSchema = SharedPlaceSchema.omit({ id: true }).strict().openapi('VillagePlaceInput', { description: 'What every family on the trip sees of a suggestion (the price: their grown-ups only). Notes and booking details have no place here' });
const PlacesSchema = z
  .object({
    canAdd: z.boolean().openapi({ description: 'This device may suggest places and change the ones we added' }),
    canManage: z.boolean().openapi({ description: 'This device may choose, close ratings, pick the split and take any place off: a parent of the family that shared the trip' }),
    closed: z.boolean(), chosen: z.string().nullable().openapi({ description: 'The place chosen for every family' }),
    raters: z.array(z.string()).openapi({ description: 'Who in our family may rate: the people going, or everyone until someone is picked' }),
    families: z.array(MineSchema).openapi({ description: 'The families on the trip, ours first' }),
    split: z.object({
      mode: z.enum(['family', 'person']), nights: z.number().int().nullable(), ways: z.number().int().openapi({ description: "Families on the trip that haven't answered Can't go, including the sharing family only when attending" }),
      people: z.number().int(), ours: z.number().int().nullable().openapi({ description: 'How many of us are counted; null when not attending or until we answered Going or Maybe and picked who' }), missing: z.array(MineSchema).openapi({ description: "Families that haven't said how many are coming" }),
    }).nullable().openapi({ description: 'Null on kids’ and wall devices, like every amount' }),
    places: z.array(z.object({
      id: z.string(), kind: SharedPlaceSchema.shape.kind.unwrap(), name: z.string(), town: z.string().nullable(), url: z.string().nullable(), image: z.string().nullable(), sleeps: z.number().nullable(), addedBy: MineSchema,
      overall: z.number().nullable().openapi({ description: 'The average of the family averages' }),
      ratings: z.array(z.object({ family: MineSchema, average: z.number().nullable(), rated: z.number().int(), of: z.number().int().nullable().openapi({ description: 'How many of them may rate; null until that family has said how many are coming' }) })),
      stars: z.array(z.object({ memberId: z.string(), stars: z.number().int() })).openapi({ description: 'Our own family’s, by person. Never sent' }),
      price: SharedPlaceSchema.shape.price.unwrap().optional(), total: z.number().int().nullable().optional().openapi({ description: 'For this trip, in the price’s minor units; null when the listed price can’t say' }),
      each: z.number().int().nullable().optional(), ours: z.number().int().nullable().optional().openapi({ description: 'One share, and what our family would pay' }),
    })),
  })
  .openapi('VillagePlaces');
const placeParams = z.object({ id: z.string(), placeId: z.string() });
const NOT_THEIR_PLACE = stored('error', 'Another family added this place. Only they can change it.');

async function placesOut(c: Ctx, ve: TripShareRow) {
  const db = c.env.DB, tripId = ve.event_id, me = selfUrl(c.env) ?? '';
  const [g, all, list, prices, full] = [(await loadGroup(c, ve.group_id))!, await parts(c.env, tripId), await tripPlaces(c.env, tripId), await stayPricesAllowed(c as never), await fullAccess(c)];
  const known = JSON.parse(g.families) as { url: string; name: string }[];
  const ours = { url: me, name: await villageName(c.env), mine: true };
  const family = (url: string) => !url || url === me ? ours : { ...(known.find((f) => f.url === url) ?? { url, name: new URL(url).host }), mine: false };
  const on = ve.owner ? [ve.owner, ...(ve.audience == null ? known.map((f) => f.url) : (JSON.parse(ve.audience) as { url: string }[]).map((a) => a.url))]
    : (await db.prepare("SELECT family FROM village_trip_audience WHERE share = ? AND state = 'accepted' ORDER BY family").bind(ve.id).all<{ family: string }>()).results.map((r) => r.family);
  const others = [...new Set(on)].filter((u) => u !== me);
  const who = await raters(c.env, tripId), stars = await ownStars(c.env, tripId, who);
  const part = <T,>(kind: string, from: string, shareId: string) => { const p = all.find((x) => x.kind === kind && x.family === from && x.share_id === shareId); return p ? (JSON.parse(p.signed!) as T) : null; };
  let split: z.infer<typeof PlacesSchema>['split'] = null;
  let attending = true;
  if (prices) {
    const said = new Map((await db.prepare("SELECT family, answer FROM village_rsvps WHERE event_id = ? AND occurrence = ''").bind(ve.id).all<{ family: string; answer: string }>()).results.map((r) => [r.family, r.answer]));
    // Every copy holds each family's answer, including the sharing family's.
    const paying = ['', ...others].filter((u) => said.get(u) !== 'no');
    attending = paying.includes('');
    const heads = new Map<string, number | null>();
    for (const u of paying) heads.set(u, u ? (part<{ count: number | null }>('heads', u, 'heads')?.count ?? null) : await ownHeads(c.env, ve));
    const d = JSON.parse((await tripRow(c, tripId))!.data) as { startDate?: string; endDate?: string };
    split = { mode: ve.place_split ?? 'family', nights: tripNights(d.startDate, d.endDate), ways: paying.length, people: [...heads.values()].reduce<number>((n, h) => n + (h ?? 0), 0), ours: heads.get('') ?? null,
      missing: paying.filter((u) => heads.get(u) === null && said.get(u) !== 'no').map(family) };
  }
  const places = list.map((p) => {
    const mine = stars.get(p.localId) ?? [];
    const ratings = ['', ...others].map((u) => {
      const r = u ? part<Rating>('rating', u, p.ref) ?? ownRating([], 0) : ownRating(mine, who.length);
      return { family: family(u), ...r, of: u && (part<{ count: number | null }>('heads', u, 'heads')?.count ?? null) === null ? null : r.of };
    });
    // A price per person adds up only once every family said how many; until then each family's own part is still known.
    const perPerson = split?.missing.length && p.price?.basis === 'person' ? p.price.amountMinor : null;
    const total = split && split.ways > 0 && p.price && perPerson === null ? placeTotal(p.price, split.nights, split.people) : null;
    const byHead = split?.mode === 'person' ? perPerson : null;
    return {
      id: p.localId, kind: p.kind, name: p.name, town: p.town, url: p.url, image: p.image, sleeps: p.sleeps, addedBy: family(p.family), overall: overallScore(ratings.map((r) => r.average)), ratings, stars: mine,
      ...(split ? { price: p.price, total, ...(total === null ? { each: byHead, ours: byHead !== null && split.ours !== null ? byHead * split.ours : null } : splitPlace(total, split.mode, split)), ...(!attending ? { ours: null } : {}) } : {}),
    };
  }).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { canAdd: full && prices, canManage: full && prices && !ve.owner, closed: !!ve.places_closed, chosen: list.find((p) => p.ref === ve.place_chosen)?.localId ?? null, raters: who, families: ['', ...others].map(family), split, places };
}
/** The shared trip a places route names, for this request; null: missing, or hidden while a parent decides about a block. */
async function placesTrip(c: Ctx): Promise<TripShareRow | null> {
  const ve = (await off(c)) ? null : await sharedTripOf(c);
  return ve && !(await groupPending(c.env, ve.group_id)) ? ve : null;
}
const placeOf = async (c: Ctx, ve: TripShareRow): Promise<PlacePart | undefined> => (await tripPlaces(c.env, ve.event_id)).find((p) => p.localId === c.req.param('placeId'));
const mayAdd = async (c: Ctx) => (await fullAccess(c)) && (await stayPricesAllowed(c as never));

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/trips/{id}/village/places', tags: ['Village'], summary: 'Places to stay the families on a shared trip suggest and rate, best rated first. No amount of any kind on kids’ and wall devices', security: [{ Bearer: [] }], request: { params: id }, responses: { 200: json(PlacesSchema), 404: err('not shared') } }),
  async (c) => {
    const ve = await placesTrip(c);
    return ve ? c.json(await placesOut(c, ve), 200) : c.json({ error: 'not found' }, 404);
  },
);
villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/trips/{id}/village/places', tags: ['Village'], summary: 'Suggest a place to every family on the trip', security: [{ Bearer: [] }], request: { params: id, ...body(PlaceInputSchema) }, responses: { 201: json(PlacesSchema), 400: err('too many'), 403: err('not a full-access device'), 404: err('not shared') } }),
  async (c) => {
    if (!(await mayAdd(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await placesTrip(c);
    if (!ve) return c.json({ error: 'not found' }, 404);
    const have = await tripPlaces(c.env, ve.event_id);
    if (have.filter((p) => !p.family).length >= MAX_PLACES) return c.json({ error: stored('error', 'Your family has already added {n} places, the most for one trip. Remove one first.', { n: String(MAX_PLACES) }) }, 400);
    if (have.length >= MAX_TRIP_PLACES) return c.json({ error: stored('error', 'This trip already has {n} places, the most it can have. Remove one first.', { n: String(MAX_TRIP_PLACES) }) }, 400);
    await savePlace(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, ve, { ...c.req.valid('json'), id: crypto.randomUUID() });
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await placesOut(c, ve), 201);
  },
);
villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/trips/{id}/village/places', tags: ['Village'], summary: 'On our own shared trip: choose a place for every family (null undoes it), close or open ratings, and pick how prices are split', security: [{ Bearer: [] }],
    request: { params: id, ...body(z.object({ chosen: z.string().nullable(), closed: z.boolean(), split: z.enum(['family', 'person']) }).partial().strict()) }, responses: { 200: json(PlacesSchema), 403: err('not our trip'), 404: err('not found') } }),
  async (c) => {
    if (!(await mayAdd(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await placesTrip(c);
    if (!ve) return c.json({ error: 'not found' }, 404);
    if (ve.owner) return c.json({ error: stored('error', 'Only the family that shared the trip decides this.') }, 403);
    const { chosen, ...set } = c.req.valid('json');
    const place = chosen ? (await tripPlaces(c.env, ve.event_id)).find((p) => p.localId === chosen) : null;
    if (chosen && !place) return c.json({ error: 'not found' }, 404);
    await decidePlaces(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, ve, { ...set, ...(chosen !== undefined && { chosen: place?.ref ?? null }) });
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await placesOut(c, ve), 200);
  },
);
villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/trips/{id}/village/places/{placeId}', tags: ['Village'], summary: 'Change a place we suggested, for every family', security: [{ Bearer: [] }], request: { params: placeParams, ...body(PlaceInputSchema) }, responses: { 200: json(PlacesSchema), 403: err('not ours'), 404: err('not found') } }),
  async (c) => {
    if (!(await mayAdd(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await placesTrip(c), place = ve && (await placeOf(c, ve));
    if (!ve || !place) return c.json({ error: 'not found' }, 404);
    if (place.family) return c.json({ error: NOT_THEIR_PLACE }, 403);
    await savePlace(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, ve, { ...c.req.valid('json'), id: place.id });
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await placesOut(c, ve), 200);
  },
);
villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/trips/{id}/village/places/{placeId}', tags: ['Village'], summary: 'Take a place we suggested off for every family; on our own trip, any family’s', security: [{ Bearer: [] }], request: { params: placeParams }, responses: { 200: json(PlacesSchema), 403: err('not ours'), 404: err('not found') } }),
  async (c) => {
    if (!(await mayAdd(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await placesTrip(c), place = ve && (await placeOf(c, ve));
    if (!ve || !place) return c.json({ error: 'not found' }, 404);
    if (place.family && ve.owner) return c.json({ error: NOT_THEIR_PLACE }, 403);
    await removePlace(c.env, execCtx(c), (await loadGroup(c, ve.group_id))!, ve, place);
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await placesOut(c, ve), 200);
  },
);
villageRoutes.openapi(
  createRoute({ method: 'put', path: '/api/trips/{id}/village/places/{placeId}/stars', middleware: [people('body:memberId')] as const, tags: ['Village'], summary: "One person's stars for a place, 1 to 5 (null clears them). A member's own device rates only for them; a shared wall for anyone going. Other families get only our average and how many rated", security: [{ Bearer: [] }],
    request: { params: placeParams, ...body(z.object({ memberId: z.string(), stars: z.number().int().min(1).max(5).nullable() })) }, responses: { 200: json(PlacesSchema), 403: err('not this person'), 404: err('not found'), 409: err('ratings are closed') } }),
  async (c) => {
    const ve = await placesTrip(c), place = ve && (await placeOf(c, ve));
    if (!ve || !place) return c.json({ error: 'not found' }, 404);
    const { memberId, stars } = c.req.valid('json');
    const blocked = await ownerBlock(c, memberId);
    if (blocked) return c.json({ error: blocked }, 403);
    if (!(await raters(c.env, ve.event_id)).includes(memberId)) return c.json({ error: stored('error', 'Only people going on this trip can rate its places.') }, 403);
    if (ve.places_closed) return c.json({ error: stored('error', 'Ratings are closed for this trip.') }, 409);
    await (stars
      ? c.env.DB.prepare('INSERT INTO trip_place_stars (trip_id, place_id, member_id, stars, updated_at) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET stars = excluded.stars, updated_at = excluded.updated_at').bind(ve.event_id, place.localId, memberId, stars, new Date().toISOString())
      : c.env.DB.prepare('DELETE FROM trip_place_stars WHERE trip_id = ? AND place_id = ? AND member_id = ?').bind(ve.event_id, place.localId, memberId)).run();
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await placesOut(c, ve), 200); // our average goes out after this (travel.ts: tripChanged)
  },
);
villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/trips/{id}/village/places/{placeId}/image', tags: ['Village'], summary: 'A suggested place’s picture, fetched by this server each time it’s shown (never on arrival) with the same checks as a listing picture (public https, JPEG/PNG/WebP/GIF, at most 8 MB); no copy is kept here', security: [{ Bearer: [] }], request: { params: placeParams }, responses: { 200: { description: 'Image bytes' }, 400: err('not a picture link we open'), 404: err('no picture'), 502: err('unavailable') } }),
  async (c) => {
    const ve = await placesTrip(c), place = ve && (await placeOf(c, ve));
    if (!ve || !place?.image) return c.json({ error: 'not found' }, 404);
    const res = await fetchRecipeImage({ ...c.env, ALLOW_PRIVATE_FEED_URLS: undefined }, place.image, 'stay picture');
    if ('error' in res) return c.json({ error: res.error }, res.status);
    c.header('Cache-Control', 'private, max-age=604800');
    return c.body(res.image, 200, { 'Content-Type': res.type, ...(res.etag ? { ETag: res.etag } : {}) });
  },
);

// ---- trip invitations (village-trips.ts) ----

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/trips/{id}/village/invites', tags: ['Village'], summary: 'Invite more families of the group to one of our shared trips, or invite one again after it declined or left (at most three times a week each)',
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ families: z.array(z.string()).min(1).max(200) })) },
    responses: { 200: json(TripVillageSchema), 400: err('not ours'), 403: err('not a full-access device'), 404: err('not shared'), 429: err('invited too often') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve || await groupPending(c.env, ve.group_id)) return c.json({ error: 'not found' }, 404);
    if (ve.owner) return c.json({ error: stored('error', 'Only the family that shared it can invite families.') }, 400);
    const res = await inviteFamilies(c.env, execCtx(c), ve, (await loadGroup(c, ve.group_id))!, c.req.valid('json').families);
    if (res !== 'ok') return c.json({ error: noMoreInvites(res) }, 429);
    return c.json(await tripTalk(c, ve), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'delete', path: '/api/trips/{id}/village/invites', tags: ['Village'], summary: 'Cancel an invitation to one of our shared trips, or take a family off it (what it added, answered and said goes for every family)',
    security: [{ Bearer: [] }], request: { params: id, query: z.object({ family: z.string() }) },
    responses: { 200: json(TripVillageSchema), 400: err('not ours'), 403: err('not a full-access device'), 404: err('not invited') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve) return c.json({ error: 'not found' }, 404);
    if (ve.owner) return c.json({ error: stored('error', 'Only the family that shared it can invite families.') }, 400);
    if (!(await uninvite(c.env, execCtx(c), ve, (await loadGroup(c, ve.group_id))!, c.req.valid('query').family))) return c.json({ error: 'not found' }, 404);
    emit(c, 'trip.changed', { id: ve.event_id });
    return c.json(await tripTalk(c, ve), 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/trips/{id}/village/leave', tags: ['Village'], summary: "Leave another family's trip: it goes from our Trips, and what we added to its day plan, our answer and comments go for every family. keep: our own travel, stays, lists and care stay as a private trip named “Trip”; otherwise they're deleted",
    security: [{ Bearer: [] }], request: { params: id, ...body(z.object({ keep: z.boolean() })) },
    responses: { 200: json(z.object({ ok: z.literal(true), tripId: z.string().nullable().openapi({ description: 'The private trip kept, if any' }) })), 400: err('ours'), 403: err('not a full-access device'), 404: err('not shared') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const ve = await sharedTripOf(c);
    if (!ve) return c.json({ error: 'not found' }, 404);
    if (!ve.owner) return c.json({ error: stored('error', 'You shared this trip. Stop sharing it instead.') }, 400);
    const keep = c.req.valid('json').keep && (await ownParts(c.env, ve.event_id));
    await leaveTrip(c.env, execCtx(c), ve, keep);
    emit(c, 'trip.changed', { id: ve.event_id });
    const kept = await c.env.DB.prepare('SELECT id FROM trips WHERE id = ?').bind(ve.event_id).first<{ id: string }>();
    return c.json({ ok: true as const, tripId: kept?.id ?? null }, 200);
  },
);

async function inviteOut(c: Ctx, r: InviteRow & { group: GroupRow }) {
  const families = JSON.parse(r.group.families) as { url: string; name: string }[];
  const by = families.find((f) => f.url === r.owner) ?? { url: r.owner, name: new URL(r.owner).host };
  const p = JSON.parse(r.preview);
  return { id: r.id, group: { id: r.group.id, name: r.group.name, color: r.group.color, emoji: r.group.emoji }, by, via: await relayedBy(c.env, r.group, r.owner), invitedAt: r.invited_at,
    trip: { title: p.title, startDate: p.startDate ?? null, endDate: p.endDate ?? null, dateNote: p.dateNote ?? null, location: p.location ?? null } };
}
const inviteOf = (c: Ctx) => c.env.DB.prepare('SELECT * FROM village_trip_invites WHERE id = ?').bind(c.req.param('id')).first<InviteRow>();

villageRoutes.openapi(
  createRoute({ method: 'get', path: '/api/village/trip-invites', tags: ['Village'], summary: 'Invitations to other families’ trips, waiting for an answer', security: [{ Bearer: [] }], responses: { 200: json(z.array(TripInviteSchema)), 404: err('village off') } }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    const out = [];
    for (const r of await tripInvites(c.env)) out.push(await inviteOut(c, r));
    return c.json(out, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/trip-invites/{id}/accept', tags: ['Village'], summary: 'Accept an invitation: the trip comes into our Trips and our answer is Going (change it to Maybe or Can’t go later)',
    security: [{ Bearer: [] }], request: { params: id }, responses: { 200: json(z.object({ tripId: z.string() })), 403: err('not a full-access device'), 404: err('no such invitation'), 429: err('village capacity') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const inv = await inviteOf(c);
    if (!inv || await groupPending(c.env, inv.group_id)) return c.json({ error: 'not found' }, 404);
    const tripId = await acceptInvite(c.env, execCtx(c), inv);
    if (!tripId) return c.json({ error: stored('error', 'There’s no room for more trips from this family. Leave one of their trips first.') }, 429);
    emit(c, 'trip.changed', { id: tripId });
    return c.json({ tripId }, 200);
  },
);

villageRoutes.openapi(
  createRoute({ method: 'post', path: '/api/village/trip-invites/{id}/decline', tags: ['Village'], summary: 'Decline an invitation: it goes, and the family that invited us is told',
    security: [{ Bearer: [] }], request: { params: id }, responses: { 200: ok, 403: err('not a full-access device'), 404: err('no such invitation') },
  }),
  async (c) => {
    if (await off(c)) return c.json(OFF, 404);
    if (!(await fullAccess(c))) return c.json({ error: PARENTS_ONLY }, 403);
    const inv = await inviteOf(c);
    if (!inv) return c.json({ error: 'not found' }, 404);
    await declineInvite(c.env, execCtx(c), inv);
    emit(c, 'trip.changed', {});
    return c.json({ ok: true as const }, 200);
  },
);
