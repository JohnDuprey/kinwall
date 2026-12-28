// Booked travel on the calendar (docs/using/trips.md, On our calendar): the pieces the trip's
// calendar page and the "Add these to the calendar?" sheet share. Nothing goes on a calendar
// without a tap; the server decides who may add (the same rule as the calendar page).
import { useEffect, useState, type ReactNode } from 'react'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { CheckRow } from './a11y.tsx'
import Sheet from './Sheet.tsx'
import PickField from './PickField.tsx'
import { intlLocale, t, tn } from './i18n.ts'
import { bookedForCalendar, calendarAsk, calendarAskOpen, tripToday, type CalendarCandidate } from './trips.ts'
import { errText, Labeled, useTripWho } from './tripShared.tsx'
import type { TripApi } from './Trips.tsx'
import type { CalendarLink, Trip, TripCan } from './trip-types.ts'
import type { CalendarEntry } from './types.ts'

/** Calendars this device can add events to, and the one picked (the default one first). */
export function useWritableCalendars() {
  const [calendars, setCalendars] = useState<CalendarEntry[] | null>(null)
  const [calendarId, setCalendarId] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let canceled = false
    api.getCalendars().then(cals => {
      if (canceled) return
      const writable = cals.filter(c => c.writable && c.enabled && c.canEditEvents !== false)
      setCalendars(writable); setCalendarId((writable.find(c => c.default) ?? writable[0])?.id ?? '')
    }).catch(e => { if (!canceled) { setCalendars([]); setError(errText(e, t('Could not load calendars.'))) } })
    return () => { canceled = true }
  }, [])
  return { calendars, calendarId, setCalendarId, error }
}

/** A thing's calendar state in words: on it, not sure it was added (never offered again, so it
 * can't go on twice), or why it didn't go on. */
export function CalendarState({ link }: { link: CalendarLink | null }) {
  if (link?.state === 'added') return <span className="chip chip-static">{t('✓ On the calendar')}</span>
  if (link?.state === 'failed') return <span className="field-error">{link.error || t('Couldn’t add this one.')}</span>
  if (link?.state === 'pending') return <>
    <span className="chip chip-static">{t('⏳ Not sure it was added')}</span>
    <span className="field-hint">{link.error || t('Check the calendar before adding it again.')} {t('Kinwall won’t add it again by itself, so it can’t end up there twice.')}</span>
  </>
  return null
}

/** One tickable row: on the calendar or pending can't be ticked; `disabledWhy` says what's missing. */
export function CalendarCheck({ label, link, checked, onToggle, disabledWhy }: { label: ReactNode; link: CalendarLink | null; checked: boolean; onToggle: () => void; disabledWhy?: string | null }) {
  return <li className="trip-cal-row">
    <CheckRow checked={link?.state === 'added' || checked} onChange={onToggle} label={label} disabled={!!disabledWhy || link?.state === 'added' || link?.state === 'pending'} />
    <CalendarState link={link} />
    {disabledWhy && <span className="field-hint">{disabledWhy}</span>}
  </li>
}

export const notEveryoneNote = () => t('🔒 Not everyone sees this trip, but events on a calendar are seen by everyone who sees that calendar.')

// "Not now" is kept on this device: a trip has no field for it, and asking again on another
// device is only a question, never an event added.
const NOT_NOW = 'kinwall.tripCalendarNotNow'
function setAside(): Record<string, string[]> {
  try { const v = JSON.parse(localStorage.getItem(NOT_NOW) ?? '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
const setAsideFor = (tripId: string) => new Set(setAside()[tripId] ?? [])
function putAside(tripId: string, keys: string[]) {
  const all = setAside()
  all[tripId] = [...new Set([...(all[tripId] ?? []), ...keys])]
  try { localStorage.setItem(NOT_NOW, JSON.stringify(all)) } catch { /* private mode: it asks again next time */ }
}

const ready = (c: CalendarCandidate) => !c.gap && (!c.link || c.link.state === 'failed')

/** "Add these to the calendar?": the things in `keys`, those ready ticked. Closing it any way but
 * adding is Not now. After a partial failure it stays open, says which didn't go on, and trying
 * again sends only those (the server skips what's already there). */
function CalendarAskSheet({ t_: { trip, save, busy }, keys, booked, onClose, onFix }: { t_: TripApi; keys: string[]; booked: boolean; onClose: (added: boolean) => void; onFix: (c: CalendarCandidate) => void }) {
  const { toast } = useApp()
  const cals = useWritableCalendars()
  const all = bookedForCalendar(trip)
  const items = keys.map(k => all.find(c => c.key === k)).filter((c): c is CalendarCandidate => !!c)
  const [picked, setPicked] = useState(() => new Set(items.filter(ready).map(c => c.key)))
  const [missed, setMissed] = useState<string[]>([])
  const none = !!cals.calendars && !cals.calendars.length
  useEffect(() => { if (booked && none) onClose(false) }, [booked, none]) // eslint-disable-line react-hooks/exhaustive-deps -- onClose changes each render
  if (!cals.calendars || (booked && none) || !items.length) return null
  const toggle = (k: string) => setPicked(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const fix = items.length === 1 && items[0].gap && !items.some(ready) ? items[0] : null
  const add = async () => {
    const sent = [...picked]
    let next = null as Trip | null
    const ids = (kind: string) => sent.filter(k => k.startsWith(`${kind}:`)).map(k => k.slice(kind.length + 1))
    const ok = await save(async rev => (next = await api.publishTrip(trip.id, rev, { calendarId: cals.calendarId, span: false, legs: ids('leg'), stays: ids('stay'), items: [] })))
    if (!ok || !next) return // a changed trip is read again; the booking itself was saved before this
    const left = bookedForCalendar(next).filter(c => sent.includes(c.key) && c.link?.state !== 'added')
    if (!left.length) { toast(t('Added to the calendar')); onClose(true); return }
    // Failed ones can be tried again; one that's not sure says so on its own row and isn't offered.
    const failed = left.filter(c => c.link?.state !== 'pending')
    setMissed(failed.map(c => c.title))
    setPicked(new Set(failed.map(c => c.key)))
  }
  const primary = fix ? <button className="btn btn-primary" disabled={busy} onClick={() => onFix(fix)}>{fix.kind === 'leg' ? t('Add the time') : t('Add the dates')}</button>
    : <button className="btn btn-primary" disabled={busy || !picked.size || !cals.calendarId} onClick={() => void add()}>{tn(picked.size, 'Add {n} event', 'Add {n} events')}</button>
  return <Sheet title={tn(items.length, 'Add this to the calendar?', 'Add these to the calendar?')} onClose={() => onClose(false)} dismissable={!busy} actions={<>
    <button className="btn btn-secondary" disabled={busy} onClick={() => onClose(false)}>{t('Not now')}</button>
    {primary}
  </>}>
    {booked && !fix && <p className="field-hint">{t('Marked as booked. Pick what to add.')}</p>}
    <ul className="trip-cal-list">{items.map(c => <CalendarCheck key={c.key} checked={picked.has(c.key)} onToggle={() => toggle(c.key)} link={c.link} disabledWhy={c.gap}
      label={<><strong><span aria-hidden="true">{c.emoji} </span>{c.title}</strong>{c.when && <span className="trip-cal-when">{c.when}</span>}</>} />)}</ul>
    {missed.length > 0 && <p className="field-error" role="alert">{t('{names} didn’t go on. Tap Add to try again; only what’s missing is added.', { names: new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(missed) })}</p>}
    {cals.error && <p className="field-error" role="alert">{cals.error}</p>}
    {!fix && (none ? <p className="field-hint">{t('Add a calendar that takes new events in Settings → Calendars first.')}</p>
      : <Labeled label={t('Calendar')}>{id => <PickField id={id} label={t('Calendar')} value={cals.calendarId ? [cals.calendarId] : []} onChange={v => cals.setCalendarId(v[0] ?? '')}
        options={cals.calendars!.map(c => ({ value: c.id, label: c.name }))} />}</Labeled>)}
    {!fix && trip.audience !== 'everyone' && <p className="field-hint">{notEveryoneNote()}</p>}
  </Sheet>
}

/** Asking to add booked travel to the calendar, for a page that shows legs or stays. Only where
 * this device can add to the calendar today (never a kid's device), and not for a trip that's
 * called off, put away or over. */
export function useCalendarAsk(t_: TripApi, can: TripCan, onFix: (c: CalendarCandidate) => void) {
  const who = useTripWho()
  const { trip } = t_
  const [asking, setAsking] = useState<{ keys: string[]; booked: boolean } | null>(null)
  const allowed = can.edit && !who.kidId && calendarAskOpen(trip, tripToday(trip, who.today))
  const byKey = new Map(bookedForCalendar(trip).map(c => [c.key, c]))
  return {
    allowed,
    /** Right after a save turned `key` to Booked; `next` is the trip the save returned. */
    booked(next: Trip, key: string) {
      if (!allowed) return
      const keys = calendarAsk(next, key, setAsideFor(next.id)).map(c => c.key)
      if (keys.length) setAsking({ keys, booked: true })
    },
    /** A booked thing's calendar line: on it, not sure, what's missing, or a button to add it. */
    status(key: string): ReactNode {
      const c = byKey.get(key)
      if (!c) return null
      if (c.link && c.link.state !== 'failed') return <div className="trip-cal-status"><CalendarState link={c.link} /></div>
      if (!allowed) return null
      return <div className="trip-cal-status">
        <CalendarState link={c.link} />
        {c.gap ? <><span className="field-hint">{c.gap}</span><button type="button" className="btn btn-secondary trip-fit" onClick={() => onFix(c)}>{c.kind === 'leg' ? t('Add the time') : t('Add the dates')}</button></>
          : <button type="button" className="btn btn-secondary trip-fit" aria-haspopup="dialog" onClick={() => setAsking({ keys: [key], booked: false })}>{t('📅 Add to calendar')}</button>}
      </div>
    },
    sheet: asking && <CalendarAskSheet t_={t_} keys={asking.keys} booked={asking.booked} onFix={c => { setAsking(null); onFix(c) }}
      onClose={added => { if (!added) putAside(trip.id, asking.keys); setAsking(null) }} />,
  }
}
