import type { ReactNode } from 'react'
import { formatDate, t } from './i18n.ts'
import { freeTimeHeadline } from './freeTime.ts'
import type { RoutineStatus } from './routineMode.ts'

/** A child's Free time right now: where they stand, the chores still in the way and when it ends.
 *  The Free time page's card and the child's profile; `action` goes under the chores. */
export default function FreeTimeStatus({ state, action, heading = 'h2' }: { state: RoutineStatus; action?: ReactNode; heading?: 'h2' | 'h4' }) {
  const clock = (iso: string) => formatDate(new Date(iso), { hour: 'numeric', minute: '2-digit' }, state.timezone)
  const Heading = heading
  return <>
    <div className="routine-symbol" aria-hidden="true">{!state.enabled ? '○' : state.locked ? '🔒' : '✓'}</div>
    <Heading>{freeTimeHeadline(state, clock)}</Heading>
    <p>{t('{done} of {total} chores approved', { done: state.total - state.remaining.length, total: state.total })}</p>
    <progress aria-label={t('Approved chores')} max={Math.max(1, state.total)} value={state.total - state.remaining.length} />
    {state.allowedWebsitesOnly && <p>{t('Allowed websites are available during routine mode.')}</p>}
    <ul className="routine-list">{state.remaining.map(c => <li key={c.id}><span>{c.title}</span><span className="chip-static">{c.pending ? t('Waiting for a grown-up') : t('To do')}</span></li>)}</ul>
    {action}
    {state.reason === 'scheduled' && <p>{t('Routine mode starts at {time}.', { time: state.effectiveStart ?? state.start ?? '00:00' })}</p>}
    <p className="settings-row-sub">{state.bonus?.until && state.bonus.grantedMinutesToday > 0
      ? t('Free time ends at {time}, including bonus time.', { time: clock(state.bonus.until) })
      : t('Free time ends at {time}, using your family’s timezone.', { time: state.effectiveCutoff ?? state.cutoff })}</p>
  </>
}
