import { t, tn } from './i18n.ts'
import type { ChoreDateCount } from './types.ts'
import { asShown, showsFor, type Shown } from './family.ts'
export type ChoreCount = { total: number; remaining: number; pending: number; dismissed: number } // dismissed: missed days marked not done
type Countable = { ongoing?: boolean; optional?: boolean; memberId: string | null; completed: boolean; pending?: boolean; dismissed?: boolean; goalProgress?: { full: boolean } | null }
const visible = (memberId: string | null, selected: Shown, shared: boolean) => showsFor([memberId], asShown(selected), shared)
export function sumChoreCounts(rows: ChoreDateCount[], selected: Shown, shared: boolean): ChoreCount {
  return rows.filter(r => visible(r.memberId, selected, shared)).reduce((sum, r) => ({ total: sum.total + r.total, remaining: sum.remaining + r.remaining, pending: sum.pending + r.pending, dismissed: sum.dismissed + (r.dismissed ?? 0) }), { total: 0, remaining: 0, pending: 0, dismissed: 0 })
}
/** The selected day's live cards include optimistic/offline ticks, before a range refresh arrives. */
export function countChoreDay(rows: Countable[], selected: Shown, shared: boolean): ChoreCount {
  // Optional today (only required on school days): never in the total, done or not.
  const shown = rows.filter(r => !r.ongoing && !r.optional && visible(r.memberId, selected, shared) && (!r.goalProgress?.full || r.completed || r.pending))
  return { total: shown.length, remaining: shown.filter(r => !r.completed && !r.dismissed).length, pending: shown.filter(r => r.pending).length, dismissed: shown.filter(r => r.dismissed && !r.completed).length }
}
export function choreCountLabel(count: ChoreCount): string {
  if (!count.total) return t('No chores')
  if (!count.remaining) return count.dismissed === count.total ? t('All chores marked not done') : t('All chores done')
  const left = tn(count.remaining, '{n} chore left', '{n} chores left')
  return count.pending ? t('{left}; {pending}', { left, pending: tn(count.pending, '{n} waiting for OK', '{n} waiting for OK') }) : left
}
