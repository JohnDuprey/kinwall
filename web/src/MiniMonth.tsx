import { useEffect, useMemo, useState } from 'react'
import { addMonths, isSameMonth, startOfMonth } from 'date-fns'
import { useRovingGrid } from './a11y.tsx'
import { dateKey } from './date.ts'
import { formatDate, LONG_DAY, t } from './i18n.ts'
import { ChevronLeft, ChevronRight } from './icons.tsx'
import { monthGridDays } from './monthGrid.ts'

export default function MiniMonth({ selected, weekStart, onPick }: {
  selected: Date; weekStart: 0 | 1; onPick: (day: Date) => void
}) {
  const [month, setMonth] = useState(() => startOfMonth(selected))
  // Day paging, Today and notification links bring the selected month back into view.
  useEffect(() => { setMonth(startOfMonth(selected)) }, [selected])
  const title = formatDate(month, { month: 'long', ...(month.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
  return <aside className="mini-month" aria-label={t('Choose a day')}>
    <div className="mini-month-head">
      <h2 aria-live="polite">{title}</h2>
      <button type="button" className="icon-btn" aria-label={t('Previous month')} onClick={() => setMonth(m => addMonths(m, -1))}><ChevronLeft /></button>
      <button type="button" className="icon-btn" aria-label={t('Next month')} onClick={() => setMonth(m => addMonths(m, 1))}><ChevronRight /></button>
    </div>
    <MiniMonthDays key={`${dateKey(month)}:${weekStart}`} month={month} selected={selected} weekStart={weekStart} onPick={onPick} />
  </aside>
}

function MiniMonthDays({ month, selected, weekStart, onPick }: {
  month: Date; selected: Date; weekStart: 0 | 1; onPick: (day: Date) => void
}) {
  const days = useMemo(() => monthGridDays(month, weekStart), [month, weekStart])
  const selectedKey = dateKey(selected), todayKey = dateKey(new Date())
  const selectedIndex = days.findIndex(d => dateKey(d) === selectedKey)
  const roving = useRovingGrid(7, selectedIndex < 0 ? days.findIndex(d => isSameMonth(d, month)) : selectedIndex)
  return <div className="mini-month-grid" onKeyDown={roving.onKeyDown}>
    {days.slice(0, 7).map(d => <span key={dateKey(d)} className="mini-month-weekday" aria-hidden="true">{formatDate(d, { weekday: 'narrow' })}</span>)}
    {days.map((day, i) => {
      const key = dateKey(day)
      return <button key={key} type="button" data-roving tabIndex={roving.tabIndex(i)}
        className={`mini-month-day${isSameMonth(day, month) ? '' : ' dim'}`}
        aria-label={formatDate(day, { ...LONG_DAY, year: 'numeric' })} aria-pressed={key === selectedKey} aria-current={key === todayKey ? 'date' : undefined}
        onClick={() => onPick(day)}>
        <span className={`month-daynum${key === todayKey ? ' today' : ''}`}>{formatDate(day, { day: 'numeric' })}</span>
      </button>
    })}
  </div>
}
