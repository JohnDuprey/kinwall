// Who may see a trip at all (a trip's audience): a trip for grown-ups only or only some people, a
// surprise, reads as missing to everyone else (trips, polls, away days).
import type { Context } from 'hono';
import type { Env } from './env.ts';
import { requestKey, isConnectedApp } from './auth.ts';
import { FAMILY_GROWN_UP_SQL } from './family.ts';

type C = Context<{ Bindings: Env }>;
/** A grown-up's own device or full access; never a wall, a kid's device or a connected app. */
export async function grownUpViewer(c: C): Promise<boolean> {
  if (await isConnectedApp(c)) return false;
  const k = await requestKey(c);
  if (k?.scope === 'admin') return true;
  if (!k?.owner || k.owner === 'shared') return false;
  return !!(
    await c.env.DB.prepare(`SELECT 1 AS yes FROM members WHERE id = ? AND ${FAMILY_GROWN_UP_SQL}`)
      .bind(k.owner)
      .first<{ yes: number }>()
  )?.yes; // a helper is stored as a grown-up, but grown-ups-only trips are the family's (family.ts)
}
type Audience = { audience?: string; audienceMemberIds?: string[]; connectedApps?: boolean; memberIds?: string[] };
/** Full access sees every trip; walls only everyone trips, connected apps also ones that allow them; a member's own
 * device sees grown-ups-only trips if they're a grown-up, and only-some-people trips if picked. A helper's
 * own device (family.ts) sees only trips they're going on, unless it shows the whole family. */
async function canSee(c: C): Promise<((t: Audience) => boolean) & { everyTrip?: boolean }> {
  const open = (t: Audience) => !t.audience || t.audience === 'everyone';
  if (await isConnectedApp(c)) return (t) => open(t) || t.connectedApps === true;
  const k = await requestKey(c);
  if (k?.scope === 'admin') return () => true;
  if (!k?.owner || k.owner === 'shared') return open;
  const owner = k.owner, grownUp = await grownUpViewer(c);
  const helper = await c.env.DB.prepare('SELECT 1 AS yes FROM members WHERE id = ? AND helper = 1 AND sees_family = 0').bind(owner).first<{ yes: number }>();
  // everyTrip: even everyone trips can be hidden from it (hiddenTripIds reads them all).
  if (helper) return Object.assign((t: Audience) => !!t.memberIds?.includes(owner) && (open(t) || !!t.audienceMemberIds?.includes(owner)), { everyTrip: true });
  return (t) => open(t) || (t.audience === 'grownups' ? grownUp : !!t.audienceMemberIds?.includes(owner));
}
// Another family's trip shared with us in the village (village-trips.ts) isn't ours to hand to an assistant.
const villageCopies = async (c: C) => new Set((await c.env.DB.prepare("SELECT event_id FROM village_events WHERE kind = 'trip' AND owner IS NOT NULL").all<{ event_id: string }>()).results.map((r) => r.event_id));
const pendingCopies = async (c: C) => new Set((await c.env.DB.prepare("SELECT event_id FROM village_events WHERE kind = 'trip' AND owner IS NOT NULL AND group_id IN (SELECT group_id FROM village_group_blocks WHERE choice IS NULL)").all<{ event_id: string }>()).results.map((r) => r.event_id));
export async function tripVisible(c: C, t: Audience & { id?: string }): Promise<boolean> {
  if (t.id && (await pendingCopies(c)).has(t.id)) return false;
  if (t.id && (await isConnectedApp(c)) && (await villageCopies(c)).has(t.id)) return false;
  return (await canSee(c))(t);
}
/** Trip ids this request may not see at all. */
export async function hiddenTripIds(c: C): Promise<Set<string>> {
  const sees = await canSee(c);
  const rows = (await c.env.DB.prepare(`SELECT id, data FROM trips${sees.everyTrip ? '' : " WHERE json_extract(data,'$.audience') IN ('grownups','people')"}`).all<{ id: string; data: string }>()).results;
  const hidden = new Set(rows.filter((r) => !sees(JSON.parse(r.data))).map((r) => r.id));
  if (await isConnectedApp(c)) for (const id of await villageCopies(c)) hidden.add(id);
  for (const id of await pendingCopies(c)) hidden.add(id);
  return hidden;
}

/** Stay costs are for grown-ups, independently of booking-details settings: full access, a grown-up's
 * own device or key, and connected apps. Never a kid, a wall, or an everyday key that isn't a
 * grown-up's (it may well be a dashboard on a wall). */
export async function stayPricesAllowed(c: C): Promise<boolean> {
  const key = await requestKey(c);
  if (key?.deviceKind === 'kid' || key?.deviceKind === 'wall') return false;
  if (key?.scope === 'admin') return true; // full access, including a device without a person chosen
  if (key?.owner && key.owner !== 'shared') {
    // An app source header must not turn a child's credential into a grown-up's device.
    return !!(await c.env.DB.prepare(`SELECT 1 AS yes FROM members WHERE id=? AND ${FAMILY_GROWN_UP_SQL}`).bind(key.owner).first());
  }
  if (await isConnectedApp(c)) return true;
  return grownUpViewer(c);
}
