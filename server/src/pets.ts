import { stored } from './i18n.ts';
import type { MiddlewareHandler } from 'hono';
import type { KinwallDb } from './db.ts';
import type { Env } from './env.ts';

export const PET_TYPES = ['dog', 'cat', 'fish', 'bird', 'smallAnimal', 'reptile', 'other'] as const;
export type MemberKind = 'person' | 'pet';
export const idsOf = (value: string | null | undefined): string[] => {
  try { const ids: unknown = JSON.parse(value ?? '[]'); return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === 'string'))] : []; } catch { return []; }
};

/** Reject rather than silently drop invalid subjects or actors. */
export async function validIds(db: KinwallDb, ids: string[], kind: MemberKind, grownUps = false): Promise<boolean> {
  const unique = [...new Set(ids)];
  if (!unique.length) return true;
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM members WHERE id IN (SELECT value FROM json_each(?)) AND kind = ?${grownUps ? ' AND grown_up = 1 AND helper = 0' : ''}`).bind(JSON.stringify(unique), kind).first<{ n: number }>();
  return row?.n === unique.length;
}

export async function petInputError(db: KinwallDb, input: { kind?: MemberKind; petType?: string | null; caregiverIds?: string[]; grownUp?: boolean; helper?: boolean; needsApproval?: boolean; seesFamily?: boolean; tempCheck?: { on: boolean }; transitionReminders?: { on: boolean } }, existing?: { kind?: string; pet_type?: string | null; caregiver_ids?: string }): Promise<string | null> {
  const kind = input.kind ?? existing?.kind ?? 'person';
  if (existing && kind !== existing.kind) return stored('error', 'A person cannot become a pet, or a pet become a person.');
  if (kind !== 'pet') return input.petType || input.caregiverIds?.length ? stored('error', 'Pet details belong to a pet.') : null;
  if (input.grownUp || input.helper || input.needsApproval || input.seesFamily || input.tempCheck?.on || input.transitionReminders?.on) return stored('error', 'Pets do not use people’s settings.');
  if (!(input.petType ?? existing?.pet_type)) return stored('error', 'Choose a pet type.');
  const caregivers = input.caregiverIds ?? idsOf(existing?.caregiver_ids);
  if (!caregivers.length) return stored('error', 'Choose at least one grown-up in your family to care for this pet.');
  if (!(await validIds(db, caregivers, 'person', true))) return stored('error', 'Only grown-ups in your family can care for a pet.');
  return null;
}

export const NOT_A_PERSON = stored('error', 'Choose a person in your family.');

/** Whether any of `ids` is a pet. Unknown IDs are left to each route's own checks. */
export async function petAmong(db: KinwallDb, ids: string[]): Promise<boolean> {
  const unique = [...new Set(ids.filter((id) => id && id !== 'shared'))];
  if (!unique.length) return false;
  return !!(await db.prepare("SELECT 1 FROM members WHERE kind = 'pet' AND id IN (SELECT value FROM json_each(?)) LIMIT 1").bind(JSON.stringify(unique)).first());
}

/** Where a route names a person who acts, plays, votes, receives, gets credit or owns a device:
 * a path or query parameter (`param:memberId`, `query:member`) or a dotted body path that walks
 * through arrays (`body:shares.memberId`). */
export type PersonAt = `param:${string}` | `query:${string}` | `body:${string}`;

const collect = (value: unknown, path: string[], out: string[]): void => {
  if (Array.isArray(value)) { for (const v of value) collect(v, path, out); return; }
  if (!path.length) { if (typeof value === 'string') out.push(value); return; }
  if (value && typeof value === 'object') collect((value as Record<string, unknown>)[path[0]], path.slice(1), out);
};

export const NOT_PETS = stored('error', 'Choose pets in your family.');

const memberCheck = (ok: (db: KinwallDb, ids: string[]) => Promise<boolean>, error: string) =>
  (...where: PersonAt[]): MiddlewareHandler<{ Bindings: Env }> => async (c, next) => {
    const ids: string[] = [];
    let body: unknown;
    for (const at of where) {
      const [from, path] = [at.slice(0, at.indexOf(':')), at.slice(at.indexOf(':') + 1)];
      if (from === 'param') collect(c.req.param(path), [], ids);
      else if (from === 'query') collect(c.req.queries(path) ?? [], [], ids);
      else {
        if (body === undefined) body = c.req.header('Content-Type')?.includes('application/json') ? await c.req.json().catch(() => null) : null;
        collect(body, path.split('.'), ids);
      }
    }
    if (!(await ok(c.env.DB, ids))) return c.json({ error }, 400);
    return next();
  };

/** Route middleware (createRoute's `middleware`): refuses a pet where the route needs a person.
 * Every route with such a field declares it; test/pet-routes.test.ts walks the API to keep it so. */
export const people = memberCheck(async (db, ids) => !(await petAmong(db, ids)), NOT_A_PERSON);

/** Route middleware: a task's `petIds` must all be pets in the family. */
export const petSubjects = memberCheck((db, ids) => validIds(db, ids, 'pet'), NOT_PETS);
