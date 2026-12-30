import type { RoutineState, RoutineStatus } from './routineMode.ts'
import { formatDate, t, tn } from './i18n.ts'
import { formatTime } from './timeFormat.ts'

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

/** Where a child stands with Free time, in a line (the Free time page and their profile). `clock`: a time of day. */
export function freeTimeHeadline(s: RoutineStatus, clock: (iso: string) => string): string {
  if (!s.enabled) return t('Routine mode is off')
  if (s.reason === 'bonus' && s.bonus?.until) return t('Bonus Free time until {time}', { time: clock(s.bonus.until) })
  if (s.reason === 'scheduled') return t('Free time is available')
  if (s.reason === 'bedtime') return t('Free time is finished for today')
  return s.locked ? tn(s.remaining.length, 'One thing left before free time', '{n} things left before free time') : t('Ready for free time!')
}

/** When today's Free time ends, under the status: the bonus time's end (`clock` formats an ISO time),
 * else the day's cutoff, stored as 24-hour "HH:MM" and shown in the family's time format. */
export function freeTimeEnds(state: Pick<RoutineStatus, 'cutoff' | 'effectiveCutoff' | 'bonus'>, clock: (iso: string) => string): string {
  return state.bonus?.until && state.bonus.grantedMinutesToday > 0
    ? t('Free time ends at {time}, including bonus time.', { time: clock(state.bonus.until) })
    : t('Free time ends at {time}, using your family’s timezone.', { time: formatTime(state.effectiveCutoff ?? state.cutoff) })
}

/** The Free time line on Chores, from the day's chores Free time needs (the server's freeTime flag)
 * and the routine's hours when known (routineHomeStatus). A chore waiting for an OK is still left,
 * and bonus time never makes the chores count as done. */
export function freeTimeProgress(chores: { completed: boolean; pending?: boolean }[], status: 'locked' | 'ready' | 'scheduled' | 'bedtime' | 'unknown' | null): { icon: string; text: string; done: number; total: number } {
  const total = chores.length, left = chores.filter(c => !c.completed).length, waiting = chores.filter(c => !c.completed && c.pending).length
  const count = tn(left, '{n} of {total} chores left', '{n} of {total} chores left', { total })
  const [icon, text] = status === 'bedtime' ? ['🌙', t('Free time is finished for today')]
    : status === 'scheduled' ? ['✓', t('Free time is available')]
    : !left ? ['✓', t('Ready for free time!')]
    : ['🔒', waiting ? t('{left}; {pending}', { left: count, pending: tn(waiting, '{n} waiting for OK', '{n} waiting for OK') }) : count]
  return { icon, text, done: total - left, total }
}
