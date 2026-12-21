// Helpers (Member.helper): a nanny, a sitter or a housekeeper. Stored as grown-ups, but not part of
// the family: "everyone" (nobody picked) means the family, and a helper's own device shows only what
// names them or a kid they look after (Member.looksAfter). The server holds to the same rules
// (server/src/family.ts).
import { t } from './i18n.ts'

type Person = { id: string; kind?: 'person' | 'pet'; helper?: boolean; looksAfter?: string[] }

/** Human family participants: exclude helpers and pet subjects. */
export const familyOf = <T extends Person>(members: T[]): T[] => members.filter(m => !m.helper && m.kind !== 'pet')

/** Helpers go after the family (the wall's member row, pickers). */
export const helpersLast = <T extends Person>(members: T[]): T[] => [...members.filter(m => !m.helper), ...members.filter(m => m.helper)]

/** What "nobody picked" is called: "Family" once there's a helper (who isn't in it), else "Everyone". */
export const everyoneWord = (members: Person[]): string => members.some(m => m.helper) ? t('Family') : t('Everyone')

/** Whose things show with `id` picked: them, and on a helper's own device (`own`) the kids they look
 * after. Empty when nobody is picked (everything shows). */
export function shownIds(members: Person[], id: string | null, own: boolean): string[] {
  if (!id) return []
  const m = members.find(x => x.id === id)
  return own && m?.helper ? [id, ...(m.looksAfter ?? [])] : [id]
}

/** Who's picked: one person, the ids shownIds gives, or nobody (null or empty: everything shows). */
export type Shown = string | readonly string[] | null
export const asShown = (s: Shown): readonly string[] => s == null ? [] : typeof s === 'string' ? [s] : s

/** Whether something for `ids` (none: for everyone) shows for `shown` (shownIds). `shared`: things
 * for everyone show too; never on a helper's own device. */
export function showsFor(ids: readonly (string | null)[], shown: readonly string[], shared: boolean): boolean {
  const named = ids.filter((id): id is string => !!id) // an Anyone chore's null is no one
  return !shown.length || (named.length ? named.some(id => shown.includes(id)) : shared)
}
