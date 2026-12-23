// Together goal and personal best (server routes/together.ts): the words around the numbers. The goal
// only ever talks about the family ("7 more to go"); a personal best only compares a person with
// themselves, and never says they did worse.
import type { Together } from './types.ts'
import { t, tn } from './i18n.ts'

type Goal = NonNullable<Together['goal']>

/** "7 more chores to go" or "We did it!" */
export function goalLine(g: Goal): string {
  return g.met ? t('We did it!') : tn(g.chores - g.done, '{n} more chore to go', '{n} more chores to go')
}

/** How full the bar is, 0 to 100. */
export const goalPercent = (g: Goal) => Math.min(100, Math.round((g.done / Math.max(1, g.chores)) * 100))

/** "New best!" once this week beats an earlier best, else their best week; nothing before there is one. */
export function bestLine(b: { thisWeek: number; best: number }): string | null {
  if (b.best === 0) return null
  return b.thisWeek > b.best ? t('New best!') : t('Best week: {n}', { n: b.best })
}
