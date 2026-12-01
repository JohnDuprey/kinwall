// Setting up the holiday countdown (parent devices, from Rewards → Manage rewards): its name, first
// day and what each day gives. One calendar for every kid, so nobody gets something the others don't.
import { useEffect, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { Segmented, Switch } from './a11y.tsx'
import { PointsStepper } from './ChoreSuggest.tsx'
import { todayKeyInTz } from './date.ts'
import { defaultStart, starterDays, WRAP_STYLES, type CountdownDayInput, type StyleOrder, type WrapStyle } from './countdown.ts'
import { Present } from './GiftArt.tsx'
import { formatDate, msg, t, tm, tn } from './i18n.ts'

const WRAP_NAMES: Record<WrapStyle, string> = { stripes: msg('Stripes and dots'), snow: msg('Snowflakes'), stars: msg('Stars'), plaid: msg('Plaid') }

const dateOf = (start: string, i: number) => new Date(new Date(`${start}T12:00:00`).getTime() + i * 86_400_000)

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
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.getCountdown().then(c => {
      setTitle(c.title === 'Holiday Countdown' ? '' : c.title)
      setOn(!!c.start)
      if (c.start) setStart(c.start)
      setStyles(c.styles)
      setStyleOrder(c.styleOrder)
      if (c.days.length) setDays(c.days.map(d => ({ kind: d.kind, points: d.points, title: d.title ?? '', imageUrl: d.imageUrl ?? '' })))
      setLoaded(true)
    }).catch(() => toast(t("Couldn't load the countdown."), true))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setDay = (i: number, patch: Partial<CountdownDayInput>) => setDays(ds => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const valid = days.every(d => d.kind === 'points' || !!d.title?.trim()) && !!start
  const totalPoints = days.reduce((s, d) => s + (d.kind === 'points' ? d.points ?? 0 : 0), 0)
  const gifts = days.filter(d => d.kind === 'gift').length

  const save = async () => {
    setBusy(true)
    try {
      await api.saveCountdown({
        title: title.trim(), start: on ? start : null, styles, styleOrder,
        days: days.map(d => (d.kind === 'points' ? { kind: 'points', points: d.points ?? 0 } : { kind: 'gift', title: d.title?.trim() ?? '', imageUrl: d.imageUrl?.trim() || null })),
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
      <p className="field-hint">{tn(days.length, '{n} day', '{n} days')} · {tn(totalPoints, '{n} point in all', '{n} points in all')} · {tn(gifts, '{n} gift', '{n} gifts')}</p>
      <ol className="cd-edit-days">
        {days.map((d, i) => (
          <li key={i} className="cd-edit-day">
            <div className="cd-edit-head">
              <strong>{t('Day {n}', { n: i + 1 })}</strong>
              <span className="snap-meta">{formatDate(dateOf(start, i), { weekday: 'short', month: 'short', day: 'numeric' })}</span>
              <Segmented label={t('Day {n} gives', { n: i + 1 })} value={d.kind} onChange={kind => setDay(i, kind === 'points' ? { kind, points: d.points || 20 } : { kind, title: d.title ?? '' })}
                options={[{ key: 'points', label: t('Points') }, { key: 'gift', label: t('Gift') }]} />
            </div>
            {d.kind === 'points'
              ? <PointsStepper value={d.points ?? 0} min={0} max={500} step={5} onChange={points => setDay(i, { points })} label={t('Points on day {n}', { n: i + 1 })} />
              : <>
                  <input type="text" maxLength={120} value={d.title ?? ''} onChange={e => setDay(i, { title: e.target.value })} placeholder={t('What the gift is')} aria-label={t('Gift on day {n}', { n: i + 1 })} autoComplete="off" />
                  <input type="url" inputMode="url" maxLength={2000} value={d.imageUrl ?? ''} onChange={e => setDay(i, { imageUrl: e.target.value })} placeholder={t('Picture address (optional), https://…')} aria-label={t('Picture for day {n}', { n: i + 1 })} autoComplete="off" />
                </>}
          </li>
        ))}
      </ol>
      <div className="cd-edit-more">
        {days.length < 31 && <button className="btn btn-secondary" onClick={() => setDays(ds => [...ds, { kind: 'points', points: 20 }])}>{t('Add a day')}</button>}
        {days.length > 1 && <button className="link-btn" onClick={() => setDays(ds => ds.slice(0, -1))}>{t('Remove the last day')}</button>}
      </div>
    </Sheet>
  )
}
