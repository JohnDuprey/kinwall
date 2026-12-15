// Setting up the holiday countdown (parent devices, from the Rewards overview or Manage rewards): what
// each day gives, as a grid of days (tap one to change it), then its name, first day and papers. One
// calendar for every kid, so nobody gets something the others don't.
import { useEffect, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { Segmented, Switch } from './a11y.tsx'
import { PointsStepper } from './ChoreSuggest.tsx'
import { dateKey, todayKeyInTz } from './date.ts'
import { defaultStart, starterDays, WRAP_STYLES, type CountdownDayInput, type CountdownGate, type StyleOrder, type WrapStyle } from './countdown.ts'
import { Present } from './GiftArt.tsx'
import { formatDate, msg, t, tm, tn } from './i18n.ts'

const WRAP_NAMES: Record<WrapStyle, string> = { stripes: msg('Stripes and dots'), snow: msg('Snowflakes'), stars: msg('Stars'), plaid: msg('Plaid') }

const dateOf = (start: string, i: number) => new Date(new Date(`${start}T12:00:00`).getTime() + i * 86_400_000)

const QUICK_POINTS = [10, 20, 50, 100]

export default function CountdownEditSheet({ onClose }: { onClose: () => void }) {
  const { settings, toast } = useApp()
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [loaded, setLoaded] = useState(false)
  const [title, setTitle] = useState('')
  const [on, setOn] = useState(false)
  const [start, setStart] = useState(defaultStart(today))
  const [days, setDays] = useState<CountdownDayInput[]>(starterDays)
  const [styles, setStyles] = useState<WrapStyle[]>(['stripes'])
  const [styleOrder, setStyleOrder] = useState<StyleOrder>('rotate')
  const [gate, setGate] = useState<CountdownGate>({ needsOk: false, afterChores: false, opensAt: null })
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<number | null>(null) // the day being changed, by index

  useEffect(() => {
    api.getCountdown().then(c => {
      setTitle(c.title === 'Holiday Countdown' ? '' : c.title)
      setOn(!!c.start)
      if (c.start) setStart(c.start)
      setStyles(c.styles)
      setStyleOrder(c.styleOrder)
      setGate(c.gate)
      if (c.days.length) setDays(c.days.map(d => ({ kind: d.kind, points: d.points, title: d.title ?? '', imageUrl: d.imageUrl ?? '', message: d.message ?? '' })))
      setLoaded(true)
    }).catch(() => toast(t("Couldn't load the countdown."), true))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setDay = (i: number, patch: Partial<CountdownDayInput>) => setDays(ds => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const valid = days.every(d => d.kind === 'points' || !!d.title?.trim()) && !!start
  const totalPoints = days.reduce((s, d) => s + (d.points ?? 0), 0) // gift days can give points too
  const gifts = days.filter(d => d.kind === 'gift').length

  const save = async () => {
    setBusy(true)
    try {
      await api.saveCountdown({
        title: title.trim(), start: on ? start : null, styles, styleOrder, gate,
        days: days.map(d => ({ ...(d.kind === 'points' ? { kind: 'points' as const, points: d.points ?? 0 } : { kind: 'gift' as const, title: d.title?.trim() ?? '', imageUrl: d.imageUrl?.trim() || null, points: d.points ?? 0 }), message: d.message?.trim() || null })),
      })
      toast(t('Saved: {title}', { title: title.trim() || t('Holiday Countdown') }))
      onClose()
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't save the countdown."), true) } finally { setBusy(false) }
  }

  return (
    <Sheet title={t('Holiday countdown')} onClose={onClose} dirty="auto"
      actions={<button className="btn btn-primary" onClick={save} disabled={!loaded || !valid || busy}>{t('Save')}</button>}>
      <Switch checked={on} onChange={setOn} label={t('Countdown on')} hint={t('Kids open one present a day on their snapshot or profile. Missed days wait for them, and every kid gets the same thing each day.')} />
      <div className="field">
        <label id="cd-days-label">{t('Days')}</label>
        <p className="field-hint">{tn(days.length, '{n} day', '{n} days')} · {tn(totalPoints, '{n} point in all', '{n} points in all')} · {tn(gifts, '{n} gift', '{n} gifts')}</p>
        <ol className="cd-tiles" aria-labelledby="cd-days-label">
          {days.map((d, i) => {
            const date = dateOf(start, i), key = dateKey(date), unnamed = d.kind === 'gift' && !d.title?.trim()
            return (
              <li key={i}>
                <button type="button" className={`cd-tile ${d.kind} ${key === today ? 'today' : ''} ${unnamed ? 'unnamed' : ''}`} onClick={() => setEditing(i)}
                  aria-label={`${t('Day {n}', { n: i + 1 })}, ${formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}: ${d.kind === 'points' ? tn(d.points ?? 0, '{n} point', '{n} points') : d.points ? t('{gift} and {points}', { gift: d.title?.trim() || t('a gift without a name yet'), points: tn(d.points, '{n} point', '{n} points') }) : d.title?.trim() || t('a gift without a name yet')}${d.message?.trim() ? `, ${t('with a message')}` : ''}`}>
                  <span className="cd-tile-date" aria-hidden="true">{formatDate(date, { weekday: 'short' })} {date.getDate()}</span>
                  <span className="cd-tile-value" aria-hidden="true">{d.kind === 'points' ? <>⭐ {d.points ?? 0}</> : <>🎁 {d.title?.trim() || t('Name it')}</>}</span>
                  {d.kind === 'gift' && !!d.points && <span className="cd-tile-extra" aria-hidden="true">{t('+{n} points', { n: d.points })}</span>}
                  {d.message?.trim() && <span className="cd-tile-note" aria-hidden="true">💬</span>}
                </button>
              </li>
            )
          })}
        </ol>
        <div className="cd-edit-more">
          {days.length < 31 && <button className="btn btn-secondary" onClick={() => setDays(ds => [...ds, { kind: 'points', points: 20 }])}>{t('Add a day')}</button>}
          {days.length > 1 && <button className="link-btn" onClick={() => setDays(ds => ds.slice(0, -1))}>{t('Remove the last day')}</button>}
        </div>
      </div>
      <div className="field">
        <label id="cd-gate-label">{t('Before opening')}</label>
        <div role="group" aria-labelledby="cd-gate-label" className="cd-gate">
          <Switch checked={gate.needsOk} onChange={needsOk => setGate(g => ({ ...g, needsOk }))} label={t("A grown-up says OK")}
            hint={t('Kids tap Ask a grown-up; you get a notification and say OK from Rewards. One OK covers that kid for the day.')} />
          <Switch checked={gate.afterChores} onChange={afterChores => setGate(g => ({ ...g, afterChores }))} label={t("Today's chores are done")}
            hint={t('Ticked chores waiting for your OK count as done.')} />
          <Switch checked={gate.opensAt !== null} onChange={on => setGate(g => ({ ...g, opensAt: on ? g.opensAt ?? '15:30' : null }))} label={t('After a time of day')} />
          {gate.opensAt !== null && (
            <div className="field cd-gate-time">
              <label htmlFor="cd-opens-at">{t('Opens at')}</label>
              <input id="cd-opens-at" type="time" value={gate.opensAt} onChange={e => e.target.value && setGate(g => ({ ...g, opensAt: e.target.value }))} />
            </div>
          )}
        </div>
        <p className="field-hint">{gate.needsOk || gate.afterChores || gate.opensAt ? t('The present stays wrapped, with a note saying what it needs, until all of these are met.') : t('With all of these off, kids can open their present any time.')}</p>
      </div>
      <div className="field">
        <label htmlFor="cd-title">{t('Name')}</label>
        <input id="cd-title" type="text" maxLength={60} value={title} onChange={e => setTitle(e.target.value)} placeholder={t('Holiday Countdown')} autoComplete="off" />
      </div>
      <div className="field">
        <label htmlFor="cd-start">{t('First day')}</label>
        <input id="cd-start" type="date" value={start} onChange={e => e.target.value && setStart(e.target.value)} />
      </div>
      <div className="field">
        <label id="cd-wrap-label">{t('Wrapping paper')}</label>
        <div className="cd-wrap-row" role="group" aria-labelledby="cd-wrap-label">
          {WRAP_STYLES.map(w => {
            const pressed = styles.includes(w)
            return (
              <button key={w} type="button" className="cd-wrap-pick" aria-pressed={pressed} disabled={pressed && styles.length === 1}
                onClick={() => setStyles(ss => (pressed ? ss.filter(x => x !== w) : WRAP_STYLES.filter(x => x === w || ss.includes(x))))}>
                <span className="cd-gift cd-taps-0 cd-still"><Present wrap={w} /></span>
                <span>{tm(WRAP_NAMES[w])}</span>
              </button>
            )
          })}
        </div>
        {styles.length > 1 && <Segmented label={t('Order')} value={styleOrder} onChange={setStyleOrder} options={[{ key: 'rotate', label: t('Take turns') }, { key: 'random', label: t('Mix them up') }]} />}
        <p className="field-hint">{styles.length > 1 ? t('Every kid gets the same paper on the same day.') : t('Pick more than one to change it up from day to day.')}</p>
      </div>
      {editing !== null && days[editing] && (
        <DaySheet n={editing + 1} date={dateOf(start, editing)} day={days[editing]} onChange={patch => setDay(editing, patch)} onClose={() => setEditing(null)} />
      )}
    </Sheet>
  )
}

/** One day of the countdown: points (a quick pick or any amount) or a gift, and an optional message. */
function DaySheet({ n, date, day: d, onChange, onClose }: { n: number; date: Date; day: CountdownDayInput; onChange: (patch: Partial<CountdownDayInput>) => void; onClose: () => void }) {
  return (
    <Sheet variant="dialog" title={t('Day {n}: {date}', { n, date: formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' }) })} onClose={onClose}
      actions={<button className="btn btn-primary" onClick={onClose} disabled={d.kind === 'gift' && !d.title?.trim()}>{t('Done')}</button>}>
      <div className="field">
        <label id="cd-day-kind">{t('This day gives')}</label>
        <Segmented label={t('This day gives')} value={d.kind} onChange={kind => onChange(kind === 'points' ? { kind, points: d.points || 20 } : { kind, title: d.title ?? '', points: 0 })}
          options={[{ key: 'points', label: t('Points') }, { key: 'gift', label: t('Gift') }]} />
      </div>
      {d.kind === 'points'
        ? <div className="field">
            <label id="cd-day-points">{t('Points')}</label>
            <div className="chip-row" role="group" aria-labelledby="cd-day-points">
              {QUICK_POINTS.map(p => <button key={p} type="button" className={`chip ${d.points === p ? 'active' : ''}`} aria-pressed={d.points === p} onClick={() => onChange({ points: p })}>{p}</button>)}
            </div>
            <PointsStepper value={d.points ?? 0} min={0} max={500} step={5} onChange={points => onChange({ points })} label={t('Points on day {n}', { n })} />
          </div>
        : <>
            <div className="field">
              <label htmlFor="cd-day-gift">{t('What the gift is')}</label>
              <textarea id="cd-day-gift" className="cd-day-text" rows={1} maxLength={120} value={d.title ?? ''} onChange={e => onChange({ title: e.target.value.replace(/\n/g, ' ') })} autoComplete="off" autoFocus={!d.title} />
            </div>
            <div className="field">
              <label htmlFor="cd-day-pic">{t('Picture address (optional)')}</label>
              <input id="cd-day-pic" type="url" inputMode="url" maxLength={2000} value={d.imageUrl ?? ''} onChange={e => onChange({ imageUrl: e.target.value })} autoComplete="off" />
              <p className="field-hint">{t('A link to a photo on the web. Kids see it only once they open the day.')}</p>
            </div>
            <div className="field">
              <label id="cd-day-extra">{t('Points with the gift (optional)')}</label>
              <div className="chip-row" role="group" aria-labelledby="cd-day-extra">
                {[0, ...QUICK_POINTS].map(p => <button key={p} type="button" className={`chip ${(d.points ?? 0) === p ? 'active' : ''}`} aria-pressed={(d.points ?? 0) === p} onClick={() => onChange({ points: p })}>{p === 0 ? t('None') : p}</button>)}
              </div>
              <PointsStepper value={d.points ?? 0} min={0} max={500} step={5} onChange={points => onChange({ points })} label={t('Points with the gift on day {n}', { n })} />
            </div>
          </>}
      <div className="field">
        <label htmlFor="cd-day-msg">{t('Message (optional)')}</label>
        <textarea id="cd-day-msg" className="cd-day-text" rows={2} maxLength={200} value={d.message ?? ''} onChange={e => onChange({ message: e.target.value })} placeholder={t('Thanks for helping with dinner!')} autoComplete="off" />
        <p className="field-hint">{t('Shown under the points or the gift when they open it.')}</p>
      </div>
    </Sheet>
  )
}
