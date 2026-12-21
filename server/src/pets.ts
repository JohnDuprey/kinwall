import { stored } from './i18n.ts';
import type { KinwallDb } from './db.ts';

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
  if (!caregivers.length || !(await validIds(db, caregivers, 'person', true))) return stored('error', 'Choose at least one grown-up in your family to care for this pet.');
  return null;
}
