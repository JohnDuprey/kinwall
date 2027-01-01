import { useEffect, useState, type ReactNode } from 'react'
import { format } from 'date-fns'
import { announce } from './a11y.tsx'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { todayKeyInTz } from './date.ts'
import { hashPath, hashQuery, withHashParam } from './hashQuery.ts'
import { healthHref } from './healthNavigation.ts'
import { PlusIcon } from './icons.tsx'
import { t, tm } from './i18n.ts'
import { MedicineList } from './MedicationSettings.tsx'
import { tellAppHere } from './native.ts'
import { AddButton, EmptyState, useFabAdd } from './PageHeading.tsx'
import Sheet from './Sheet.tsx'
import { formatTime } from './timeFormat.ts'
import { Avatar, EntrySheet, TrackerPersonSwitcher, type VisitPrefill } from './Trackers.tsx'
import { errMsg, eventHref, HEALTH_TYPES, niceDate, useWho } from './trackerEntries.ts'
import { forPerson, HEALTH_PERSON_KEY, personIn, startPerson } from './trackerPerson.ts'
import type { EventInstance, HealthData, TrackerEntry, TrackerInput } from './types.ts'
import { looksMedical, visitFromEvent } from './visit-from-event.ts'

export default function HealthPage() {
  const { settings, members, selectedMemberId, refreshTick, toast } = useApp()
  const tz = settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = todayKeyInTz(tz)
  const [entries, setEntries] = useState<TrackerEntry[] | null>(null)
  const [editing, setEditing] = useState<TrackerEntry | 'new' | null>(null)
  const [fromCal, setFromCal] = useState(false)
  const [prefill, setPrefill] = useState<VisitPrefill | null>(null)
  // Health remembers its own filter and never changes the header's calendar filter.
  const [pick, setPick] = useState<string | null>(() => {
    let saved: string | null = null
    try { saved = localStorage.getItem(HEALTH_PERSON_KEY) } catch { /* storage blocked: everyone */ }
    return startPerson(selectedMemberId, saved)
  })
  const memberId = personIn(pick, members.map(m => m.id))
  const pickPerson = (id: string | null) => {
    setPick(id)
    try { localStorage.setItem(HEALTH_PERSON_KEY, id ?? '') } catch { /* storage blocked: this visit only */ }
  }
  const load = () => api.getTrackers('health').then(setEntries).catch(e => { setEntries([]); toast(errMsg(e, t("Couldn't load trackers.")), true) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [refreshTick])
  useEffect(() => {
    if (!entries) return
    const openVisit = () => {
      if (hashPath(location.hash) !== healthHref()) return
      const id = hashQuery(location.hash).get('visit')
      if (!id) return
      history.replaceState(history.state, '', withHashParam(location.hash, 'visit', null))
      const visit = entries.find(e => e.id === id)
      if (visit) setEditing(visit)
      tellAppHere()
    }
    openVisit()
    window.addEventListener('hashchange', openVisit)
    return () => window.removeEventListener('hashchange', openVisit)
  }, [entries])

  const save = async (e: TrackerEntry, body: TrackerInput, message?: string) => {
    setEntries(list => list && list.map(x => x.id === e.id ? { ...x, ...body, data: { ...x.data, ...body.data } as HealthData } : x))
    try { await api.updateTracker(e.id, body); if (message) announce(message); load() } catch (err) { toast(errMsg(err, t('Could not save')), true); load() }
  }
  const fab = useFabAdd()
  const add = { label: t('Add a health visit'), onClick: () => setEditing('new') }
  const linked = new Set((entries ?? []).map(e => (e.data as HealthData).eventId).filter((id): id is string => !!id))
  return (
    <div className="content trackers">
      <div className="trackers-head">
        <h2 className="page-title">{t('Health')}</h2>
        {!fab && <span className="trackers-add"><AddButton add={add} fab={false} /></span>}
      </div>
      <div className="trackers-body scroll-y">
        {entries === null ? <div className="state-card">{t('Loading…')}</div>
          : <HealthVisits entries={forPerson(entries, memberId)} today={today} onEdit={setEditing} onSave={save} onFromCalendar={() => setFromCal(true)}
            meds={settings.medications} memberId={memberId} onAdd={add.onClick}
            switcher={<TrackerPersonSwitcher label={t('Whose health')} title={t('Whose health?')} value={memberId} pick={pickPerson} />} />}
      </div>
      {fab && <AddButton add={add} fab />}
      {editing && <EntrySheet key={editing === 'new' ? 'new' : editing.id} kind="health" entry={editing === 'new' ? null : editing} date={editing === 'new' ? today : undefined}
        admin kid={null} photos={[]} memberId={memberId} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
      {fromCal && <PickEventSheet linked={linked} tz={tz}
        onClose={() => setFromCal(false)} onPick={ev => { setFromCal(false); setPrefill({ draft: visitFromEvent(ev, tz), eventId: ev.id }) }} />}
      {prefill && <EntrySheet kind="health" entry={null} admin kid={null} photos={[]} memberId={null} prefill={prefill}
        onClose={() => setPrefill(null)} onSaved={() => { setPrefill(null); load() }} />}
    </div>
  )
}

// ---------- Health ----------
function measureText(d: HealthData) {
  return [d.height && `${d.height.value} ${d.height.unit}`, d.weight && `${d.weight.value} ${d.weight.unit}`, d.temperature && `${d.temperature.value} °${d.temperature.unit}`].filter(Boolean).join(' · ')
}

// Health visits and, when medication reminders are on, each person's medicines (parent devices only).
function HealthVisits({ entries, today, onEdit, onSave, onFromCalendar, meds, memberId, switcher, onAdd }: { entries: TrackerEntry[]; today: string; onEdit: (e: TrackerEntry) => void; onSave: (e: TrackerEntry, body: TrackerInput, msg?: string) => void; onFromCalendar: () => void; meds: boolean; memberId: string | null; switcher: ReactNode; onAdd: () => void }) {
  const who = useWho()
  const { toast, settings } = useApp()
  const upcoming = entries.filter(e => e.date >= today).sort((a, b) => a.date.localeCompare(b.date))
  const past = entries.filter(e => e.date < today)
  const addToCalendar = async (e: TrackerEntry) => {
    try { onSave(e, { data: { eventId: (await addVisitToCalendar(e, who(e), settings.defaultEventMinutes ?? 60)).id } }, t('Added to the calendar')) } catch (err) { toast(errMsg(err, t('Could not add it to the calendar')), true) }
  }
  const row = (e: TrackerEntry) => {
    const d = e.data as HealthData
    const ty = HEALTH_TYPES.find(x => x.key === d.type) ?? HEALTH_TYPES[5]
    const m = who(e)
    const measures = measureText(d)
    const future = e.date >= today
    return (
      <li key={e.id} className="trk-visit">
        <button className="trk-visit-main" onClick={() => onEdit(e)}>
          <span className="trk-visit-emoji" aria-hidden="true">{ty.emoji}</span>
          <span className="trk-memory-body">
            <span className="trk-book-title">{e.title || tm(ty.label)}</span>
            <span className="trk-sub">{niceDate(e.date)}{d.time ? ` · ${formatTime(d.time)}` : ''}{d.provider ? ` · ${d.provider}` : ''}</span>
            {measures && <span className="trk-tag">{measures}</span>}
            {d.followUp && <span className="trk-sub">{t('Follow-up {day}', { day: niceDate(d.followUp) })}</span>}
          </span>
          <Avatar m={m} />
          <span className="sr-only">{t('{name}, {type}. Edit', { name: m.name, type: tm(ty.label) })}</span>
        </button>
        {d.eventId
          ? <a className="btn btn-secondary trk-small-btn" href={eventHref(d.eventId, e.date)}>{t('📅 Open on the calendar')}</a>
          : future && <button className="btn btn-secondary trk-small-btn" onClick={() => addToCalendar(e)}>{t('📅 Add to calendar')}</button>}
      </li>
    )
  }
  return (
    <div className="trk-journal">
      {switcher}
      <p className="trk-privacy">{t('🔒 Health stays on phones and computers, never on the wall screen.')}</p>
      <button className="btn btn-secondary trk-small-btn" style={{ alignSelf: 'flex-start' }} onClick={onFromCalendar}>{t('📅 Add from the calendar')}</button>
      {meds && <MedicineList memberId={memberId} />}
      {entries.length === 0 && <EmptyState emoji="🩺" actions={<button type="button" className="btn btn-secondary" onClick={onAdd}><PlusIcon /> {t('Add a health visit')}</button>}>{t('No visits yet. Log a checkup or a dentist visit.')}</EmptyState>}
      {upcoming.length > 0 && <section aria-label={t('Upcoming')}><h3 className="trk-heading">{t('Upcoming')}</h3><ul className="trk-visits">{upcoming.map(row)}</ul></section>}
      {past.length > 0 && <section aria-label={t('Past visits')}><h3 className="trk-heading">{t('Past visits')}</h3><ul className="trk-visits">{past.map(row)}</ul></section>}
    </div>
  )
}

/** A normal calendar event for a future visit: its type and who, never the reason, notes or measurements (the calendar is on the wall). */
async function addVisitToCalendar(e: TrackerEntry, m: { id: string | null; name: string }, minutes: number) {
  const d = e.data as HealthData
  const cals = (await api.getCalendars()).filter(c => c.writable && c.enabled && c.canEditEvents !== false)
  const cal = cals.find(c => c.default) ?? cals.find(c => c.kind === 'local') ?? cals[0]
  if (!cal) throw new Error(t('There is no calendar to add it to. Add one in Settings → Calendars.'))
  const ty = HEALTH_TYPES.find(x => x.key === d.type) ?? HEALTH_TYPES[5]
  const title = `${ty.emoji} ${tm(ty.label)}${m.id ? ` · ${m.name}` : ''}`
  const next = format(new Date(new Date(`${e.date}T12:00:00`).getTime() + 86_400_000), 'yyyy-MM-dd')
  const start = d.time ? new Date(`${e.date}T${d.time}`) : null
  return api.createEvent({
    calendarId: cal.id, title, memberIds: m.id ? [m.id] : [],
    ...(start ? { allDay: false, start: start.toISOString(), end: new Date(start.getTime() + minutes * 60000).toISOString() } : { allDay: true, start: e.date, end: next }),
    location: d.provider ?? null,
  })
}

const eventWhen = (ev: EventInstance, tz: string) => ev.allDay ? niceDate(ev.start.slice(0, 10)) : `${niceDate(visitFromEvent(ev, tz).date)} · ${formatTime(ev.start, tz)}`

/** Health's "Add from the calendar": the last month's and the next three months' events that look
 * like a doctor's or dentist's visit, not yet made into one. */
function PickEventSheet({ linked, tz, onClose, onPick }: { linked: Set<string>; tz: string; onClose: () => void; onPick: (ev: EventInstance) => void }) {
  const [events, setEvents] = useState<EventInstance[] | null>(null)
  useEffect(() => {
    const now = Date.now(), day = 86_400_000
    api.getEvents(new Date(now - 31 * day).toISOString(), new Date(now + 92 * day).toISOString())
      .then(list => setEvents(list.filter(e => looksMedical(e.title) && !linked.has(e.id)).sort((a, z) => a.start.localeCompare(z.start))))
      .catch(() => setEvents([]))
  }, [linked])
  return (
    <Sheet title={t('Add from the calendar')} onClose={onClose}>
      <p className="field-hint">{t("Events from the last month and the next three that look like a doctor's or dentist's visit.")}</p>
      {events === null ? <div className="state-card">{t('Loading…')}</div>
        : events.length === 0 ? <div className="empty-card"><span className="emoji">📅</span>{t('No events look like a visit. Open one on the calendar to make it a health visit.')}</div>
        : <div className="sheet-links">{events.map(ev => (
          <button key={`${ev.id}:${ev.start}`} type="button" className="sheet-link" onClick={() => onPick(ev)}>
            <span className="lib-emoji" aria-hidden="true">🩺</span><span>{ev.title}<small>{eventWhen(ev, tz)}{ev.location ? ` · ${ev.location}` : ''}</small></span>
          </button>
        ))}</div>}
    </Sheet>
  )
}
