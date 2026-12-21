// Tomorrow's school lunch on the Board (server: school-lunch.ts): once school is out, a kid who's
// asked about lunch sees "🥪 Lunch tomorrow?" in Today at a glance (or the poll strip), and taps it
// to pick school lunch or packed. A kid's own device shows only their own; a wall shows each kid.
// Gone once that morning's cutoff passes, on a day off tomorrow, or with School or Meals off.
// "Hide for today" in the sheet takes it off this device's Board until the next day's question.
import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { Face } from './Face'
import { Segmented } from './a11y.tsx'
import { addDayKeys } from './library.ts'
import { todayKeyInTz } from './date.ts'
import { t } from './i18n.ts'
import type { SchoolLunch } from './types.ts'

const HIDDEN = 'kinwall.schoolLunchHidden' // the day whose question this device hid
const hiddenDay = () => { try { return localStorage.getItem(HIDDEN) } catch { return null } }

const clock = (tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())

export function useSchoolLunchSlot() {
  const { settings, members, meMemberId, parentDevice, refreshTick, toast } = useApp()
  const [lunch, setLunch] = useState<SchoolLunch | null>(null)
  const [open, setOpen] = useState(false)
  const [hidden, setHidden] = useState(hiddenDay)
  const tz = settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const tomorrow = addDayKeys(todayKeyInTz(tz), 1)
  const on = !!settings.features.school && !!settings.features.meals
  useEffect(() => {
    if (!on) return
    let canceled = false
    api.getSchoolLunch(tomorrow).then(l => { if (!canceled) setLunch(l) }).catch(() => { if (!canceled) setLunch(null) })
    return () => { canceled = true }
  }, [on, tomorrow, refreshTick])
  // A kid's own device: only them. Everyone else (a wall, a grown-up): every kid who's asked.
  const kidId = !parentDevice && meMemberId && members.find(m => m.id === meMemberId)?.grownUp === false ? meMemberId : null
  const now = clock(tz)
  const asked = ((on && hidden !== tomorrow && lunch?.kids) || []).filter(k => k.lunch === 'ask' && (k.day === 'school' || k.day === 'half') && !k.locked && now >= k.askFrom && (!kidId || k.memberId === kidId))
  const pick = async (memberId: string, choice: 'school' | 'packed') => {
    try { setLunch(await api.setSchoolLunch(memberId, tomorrow, choice)); toast(choice === 'packed' ? t('Saved: packed lunch tomorrow') : t('Saved: school lunch tomorrow')) } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) }
  }
  const hide = () => { try { localStorage.setItem(HIDDEN, tomorrow) } catch { /* private mode: hidden until a reload */ } setHidden(tomorrow); setOpen(false) }
  const sheets = open && asked.length > 0 && <Sheet title={t('Lunch tomorrow')} onClose={() => setOpen(false)} actions={<button type="button" className="btn btn-secondary" onClick={hide}>{t('Hide for today')}</button>}>
    {asked[0].menu.length > 0 && <p className="field-hint">{t('School lunch is {meal}.', { meal: asked[0].menu.join(', ') })}</p>}
    {asked.map(k => {
      const m = members.find(x => x.id === k.memberId)
      if (!m) return null
      return <div key={k.memberId} className="school-lunch-kid">
        <span id={`lunch-slot-${k.memberId}`} className="school-lunch-who"><Face m={m} /><strong>{m.name}</strong></span>
        <Segmented aria-labelledby={`lunch-slot-${k.memberId}`} label={t('Lunch tomorrow')} value={k.choice} onChange={choice => void pick(k.memberId, choice)} options={[{ key: 'school', label: t('School lunch') }, { key: 'packed', label: t('Packed') }]} />
      </div>
    })}
    <p className="field-hint">{t('No answer means school lunch.')}</p>
  </Sheet>
  if (!asked.length) return { item: null, sheets }
  const label = kidId ? t('Lunch tomorrow? School lunch or packed') : t('Lunch tomorrow? School lunch or packed for {names}', { names: new Intl.ListFormat(undefined, { type: 'conjunction' }).format(asked.map(k => members.find(m => m.id === k.memberId)?.name ?? '')) })
  const packed = asked.filter(k => k.choice === 'packed').length
  const meta = packed ? t('{n} packed', { n: packed }) : t('Tap to pick')
  const row = <button type="button" className="board-slot-row attn" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)}>
    <span aria-hidden="true">🥪</span><span className="board-slot-row-text">{t('Lunch tomorrow?')}</span><span className="board-slot-row-meta">{meta}</span>
  </button>
  return {
    sheets,
    item: {
      key: 'school-lunch',
      row, full: row,
      chip: <button type="button" className="board-slot-chip attn" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)}><span aria-hidden="true">🥪</span><span aria-hidden="true" className="board-slot-chip-text">{t('Lunch tomorrow?')}</span></button>,
    },
  }
}
