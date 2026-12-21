import { openRoutine } from './pageNavigation.ts'
import { t, tn } from './i18n.ts'
import { routineHomeStatus } from './routineHome.ts'
import type { HomeRoutine } from './useHomeRoutine.ts'

/** `wall`: a wall screen, which names each kid and leads to their profile (it can't use the Free time page). */
export default function RoutineHomeIndicator({ rows, parent, wall = false, chip = false }: { rows: HomeRoutine[]; parent: boolean; wall?: boolean; chip?: boolean }) {
  const named = parent || wall // a grown-up's device or a wall screen shows everyone's, so it names each kid
  const now = Date.now()
  const links = rows.flatMap(row => {
    const status = routineHomeStatus(row.state, row.unavailable, now)
    if (!status) return []
    const left = row.state.remaining.length
    const label = status === 'locked' ? named ? tn(left, '{name}: one chore left before free time', '{name}: {n} chores left before free time', { name: row.name }) : tn(left, 'One chore left before free time', '{n} chores left before free time')
      : status === 'bedtime' ? named ? t('{name}: free time is finished for today', { name: row.name }) : t('Free time is finished for today')
      : status === 'unknown' ? named ? t('{name}: check free time', { name: row.name }) : t('Check free time')
      : named ? t('{name}: free time is available', { name: row.name }) : t('Free time is available')
    const icon = status === 'locked' ? '🔒' : status === 'bedtime' ? '🌙' : status === 'unknown' ? '◷' : '✓'
    return [<a key={row.id} className={chip ? 'board-slot-chip board-routine-chip' : 'board-slot-row'} {...wall ? { href: `#/profile/${encodeURIComponent(row.id)}` } : { onClick: openRoutine, href: `#/routine?child=${encodeURIComponent(row.id)}` }} aria-label={label}>
      <span aria-hidden="true">{icon}</span>
      {chip ? <>
        <span className="board-slot-chip-text board-slot-chip-short">{named ? t('{name}: free time', { name: row.name }) : t('Free time')}</span>
        <span className="board-slot-chip-text board-slot-chip-long">{label}</span>
      </> : <span className="board-slot-row-text">{label}</span>}
    </a>]
  })
  if (!links.length) return null
  return chip ? <>{links}</> : <div className="board-routine-indicators">{links}</div>
}
