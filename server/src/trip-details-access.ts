// Who gets a trip's booking details (trip_private, encrypted: a place to stay's address, contact,
// arrival notes, confirmation, manage link and door codes; a leg's confirmation, manage link and
// notes). Every read and write of them asks detailsAccess, so the rule lives in one place:
// - the family's own devices: as the trip's detailsAudience / detailsOnWall allow (familyMaySee);
// - connected apps (MCP whatever key, an app's OAuth token): only with full access, and only as far
//   as the family's appTripDetails setting allows ('off' by default: nothing, as before it existed);
// - anything else, including a trip that isn't this family's own: nothing.
// It never widens who sees a trip: the caller has already checked tripVisible (a surprise trip
// reads as missing to an app unless "Connected apps can see it" is on for it).
import { stored } from './i18n.ts';

export const APP_TRIP_DETAILS = ['off', 'write', 'read'] as const;
export type AppTripDetails = (typeof APP_TRIP_DETAILS)[number];
export const appTripDetailsSetting = (raw: string | null | undefined): AppTripDetails =>
  raw === 'write' || raw === 'read' ? raw : 'off';

/** family: the values, written whole (the app's own editor). app-write: which fields are filled in,
 * never a value; app-read: the values except NEVER_TO_APPS. Both apps merge field by field. */
export type DetailsAccess = 'family' | 'app-read' | 'app-write' | 'none';
export type DetailsViewer = { connectedApp: boolean; fullAccess: boolean; familyMaySee: boolean; appSetting: AppTripDetails };
/** Whose trip: 'own' only for one read from this family's own data (readTrip). */
export type TripOwner = 'own' | 'other';

/** The one check. Refuses unless told the trip is this family's own: a caller that can't say so
 * (a trip that came from anywhere else) leaves `whose` out and gets 'none'. */
export function detailsAccess(viewer: DetailsViewer, whose: TripOwner = 'other'): DetailsAccess {
  if (whose !== 'own') return 'none';
  if (!viewer.connectedApp) return viewer.familyMaySee ? 'family' : 'none';
  if (!viewer.fullAccess) return 'none';
  return viewer.appSetting === 'read' ? 'app-read' : viewer.appSetting === 'write' ? 'app-write' : 'none';
}

/** Saved for an app but never returned to one, in any mode: door codes and arrival notes. */
export const NEVER_TO_APPS = ['codes', 'arrival'] as const;
type Details = Record<string, unknown>;
const filled = (v: unknown) => v !== null && v !== undefined && v !== '';

/** What a viewer gets of one stay's or leg's saved details: the values (or null) and, for an app,
 * the names of the fields that are filled in. */
export function projectDetails(saved: Details | null, access: DetailsAccess): { details: Details | null; detailsFilled?: string[] } {
  const app = access === 'app-read' || access === 'app-write';
  const detailsFilled = app ? Object.keys(saved ?? {}).filter((k) => filled(saved![k])) : undefined;
  if (!saved || access === 'none' || access === 'app-write') return { details: null, ...(app ? { detailsFilled } : {}) };
  if (access === 'family') return { details: saved };
  const shown = { ...saved };
  for (const k of NEVER_TO_APPS) if (k in shown) shown[k] = null;
  return { details: shown, detailsFilled };
}

/** An app's write, merged over what's saved: a field left out keeps its value. A field that already
 * has a value is changed or cleared only with replace; the 409 names fields, never values (a write-only
 * app must not learn whether its guess matched). `sent` null clears every field. */
export function mergeAppDetails(saved: Details | null, sent: Details | null, replace: boolean): { merged: Details | null } | { conflict: string } {
  const old = saved ?? {};
  const changes = sent ?? Object.fromEntries(Object.keys(old).map((k) => [k, null]));
  const taken = Object.keys(changes).filter((k) => changes[k] !== undefined && filled(old[k]));
  if (taken.length && !replace)
    return { conflict: stored('error', 'These booking details already have a value: {fields}. Send replaceDetails: true to change or clear them.', { fields: taken.join(', ') }) };
  const merged: Details = { ...old };
  for (const [k, v] of Object.entries(changes)) if (v !== undefined) merged[k] = v;
  return { merged: Object.values(merged).some(filled) ? merged : null };
}
