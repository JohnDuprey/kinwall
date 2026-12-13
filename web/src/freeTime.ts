import type { RoutineState } from './routineMode.ts'
import { formatDate, t } from './i18n.ts'

/** Why saved Free time can't start now, or null when it can (or there's none). Mirrors the server's usableNow. */
export function freeTimeBlocker(s: RoutineState): string | null {
  const b = s.bonus
  if (!b?.bankedMinutes || b.usableNow) return null
  if (!s.enabled) return t('Routine mode is off, so there’s nothing to unlock.')
  if (s.remaining.length && !s.bonusBeforeChores) return t('Finish your chores first.')
  const next = b.nextMinutes ?? 0, from = !s.locked && b.until ? Date.parse(b.until) : Date.parse(s.checkedAt), latest = Date.parse(b.latest)
  if (from >= latest) return t('It’s too late for more Free time today.')
  if (b.capRemaining !== null && next > b.capRemaining) return t('That’s all the extra Free time for today.')
  return t('There isn’t time left today for all {n} minutes. Free time rewards end at {time}.', { n: next, time: formatDate(new Date(latest), { hour: 'numeric', minute: '2-digit' }, s.timezone) })
}
