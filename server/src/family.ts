// Helpers (members.helper, migration 0174): someone who helps the family (a nanny, a sitter, a
// housekeeper) but isn't part of it. They're stored as grown-ups, so kid features skip them; these
// say who "everyone" and "the grown-ups" are wherever that's resolved: the family, not helpers.
// A helper still gets whatever names them, and on their own devices what names a kid they look
// after (members.looks_after).

import type { KinwallDb } from './db.ts';
import { parseMemberIds } from './calendar-members.ts';

/** On members (or an alias's columns): a person in the family, excluding pet subjects. */
export const FAMILY_SQL = ["helper=0", "kind='person'"].join(" AND ");
/** On members: a grown-up in the family (a parent), never a helper. */
export const FAMILY_GROWN_UP_SQL = "grown_up = 1 AND helper = 0 AND kind = 'person'";

/** The kids a helper can look after, from `ids`: kids in the family, deduped, in the order given. */
export async function lookAfterIds(db: KinwallDb, ids: string[]): Promise<string[]> {
  const kids = new Set((await db.prepare(`SELECT id FROM members WHERE grown_up = 0 AND kind = \'person\' AND ${FAMILY_SQL}`).all<{ id: string }>()).results.map((r) => r.id));
  return [...new Set(ids)].filter((id) => kids.has(id));
}

/** The helpers who look after any of `kidIds`. */
export async function helpersFor(db: KinwallDb, kidIds: string[]): Promise<string[]> {
  if (!kidIds.length) return [];
  return (await db.prepare('SELECT id FROM members WHERE helper = 1 AND EXISTS (SELECT 1 FROM json_each(looks_after) WHERE value IN (SELECT value FROM json_each(?)))').bind(JSON.stringify(kidIds)).all<{ id: string }>()).results.map((r) => r.id);
}
