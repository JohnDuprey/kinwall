import type { RoutineState } from './routineMode.ts'
import { t } from './i18n.ts'

/** Why saved Free time can't start now, or null when it can (or there's none). Mirrors the server's usableNow. */
export function freeTimeBlocker(s: RoutineState): string | null {
  const b = s.bonus
  if (!b?.bankedMinutes || b.usableNow) return null
  if (!s.enabled) return t('Routine mode is off, so there’s nothing to unlock.')
  if (s.remaining.length && !s.bonusBeforeChores) return t('Finish your chores first.')
  if (b.capRemaining !== null && Date.parse(b.latest) > Date.parse(s.checkedAt)) return t('That’s all the extra Free time for today.')
  return t('It’s too late for more Free time today.')
}
