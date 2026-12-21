// "Take now": a card for each medicine dose that's due (from its time, or when the person's day started,
// until it's taken, skipped or its late window closes; a snooze hides it for 10 minutes). In a person's Day view and on their medications page;
// on the Board it's one of the count tiles (TakeNowTile), which opens the list in a sheet. The server decides what this device may see: a shared wall gets
// everyone's doses as "Meds" unless the family turned names on, a person's own device only theirs.
import { useEffect, useRef, useState } from 'react'
import { dueRecheckDelay } from './dueRecheck.ts'
import { doseChanges, sameDose } from './doseChanges.ts'
import { api, ApiError, PUSH_SUB_ID_KEY } from './api.ts'
import { useApp } from './AppContext.tsx'
import { announce } from './a11y.tsx'
import { askWhenTaken, cardLabel, cheerLine, doseTimeLabel, earlierInput, pickedTime } from './medications.ts'
import { formatTime } from './timeFormat.ts'
import { todayKeyInTz } from './date.ts'
import { activityPeople, medicationActivity } from './liveActivity.ts'
import { appKidDoses, appMedicineNames, endAppActivity, MED_NAMES_EVENT, tellAppActivity, tellAppMedicinePush } from './native.ts'
import { Confetti } from './Confetti.tsx'
import Sheet from './Sheet.tsx'
import { PillIcon } from './icons.tsx'
import type { DueDose, MedicationsDue } from './types.ts'
import { Face } from './Face'
import { t } from './i18n.ts'

const ACTIVITY_CLOCK_MS = 60_000 // local Live Activity display clock; no network request

// The Board and native Live Activity share requests when their deadlines or refreshes coincide.
type TimedMedicationsDue = MedicationsDue & { receivedAt: number }
let dueRequest: { revision: number; request: Promise<TimedMedicationsDue> } | null = null
const fetchDue = () => {
  if (!dueRequest || !doseChanges.current(dueRequest.revision)) {
    const read = { revision: doseChanges.revision, request: api.getMedicationsDue().then(d => ({ ...d, receivedAt: Date.now() })) }
    dueRequest = read
    read.request.finally(() => { if (dueRequest === read) dueRequest = null }).catch(() => {})
  }
  return dueRequest
}

/** Today's due doses for this device, refetched on changes and at the server's next deadline
 * while the screen is showing. The Board uses it to know whether to show its Take now tile; `drop`
 * removes a dose once it's marked. */
export function useDueDoses() {
  const { settings, refreshTick } = useApp()
  const [due, setDue] = useState<TimedMedicationsDue | null>(null)
  const [tick, setTick] = useState(0)
  const on = settings.medications
  useEffect(() => {
    if (!on) return
    let canceled = false
    const read = fetchDue()
    read.request.then(d => { if (!canceled && doseChanges.current(read.revision)) setDue(d) }).catch(() => { if (!canceled && doseChanges.current(read.revision)) setDue(null) }) // no card rather than an error
    return () => { canceled = true }
  }, [on, refreshTick, tick])
  useEffect(() => doseChanges.listen(change => {
    if (change.action !== 'unmark') setDue(x => x && { ...x, doses: x.doses.filter(d => !sameDose(d, change)) })
    setTick(x => x + 1)
  }), [])
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => { if (document.visibilityState !== 'hidden') setTick(x => x + 1) }, dueRecheckDelay(due, Date.now()))
    const onVis = () => { if (document.visibilityState === 'visible') setTick(x => x + 1) }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [on, due, tick])
  const drop = (d: DueDose) => setDue(x => x && { ...x, doses: x.doses.filter(y => key(y) !== key(d)) })
  return { doses: on && due ? due.doses : [], drop }
}
type Due = ReturnType<typeof useDueDoses>

/** Inside the phone app: this device's person's dose that's due, as a Live Activity with Taken and
 * Snooze (liveActivity.ts medicationActivity). The person's own doses, on their own device or a
 * parent's device that belongs to that parent; on a grown-up's own full-access phone that turned on
 * "Show the kids' doses on this phone" (appKidDoses), the kids' too, the earliest with "+1 more".
 * Never on a shared wall. It names the medicine only when this device turned on medicine names.
 * Snooze ends it until the snooze runs out (a kid's dose: on this phone only, server-side); Taken,
 * Skip, the late window closing, or anyone marking it anywhere (the next refresh) end it. Renders nothing. */
export function MedicationLiveActivity() {
  const { members, settings, meMemberId, parentDevice, refreshTick } = useApp()
  const { doses } = useDueDoses()
  const [names, setNames] = useState(false)
  const [namesLoaded, setNamesLoaded] = useState(false)
  const [namesTick, setNamesTick] = useState(0) // the app's own "Show medicine names" or "Show the kids' doses" changed
  useEffect(() => {
    const on = () => setNamesTick(t => t + 1)
    window.addEventListener(MED_NAMES_EVENT, on)
    return () => window.removeEventListener(MED_NAMES_EVENT, on)
  }, [])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ACTIVITY_CLOCK_MS); return () => clearInterval(t) }, [])
  useEffect(() => {
    let id: string | null = null
    try { id = localStorage.getItem(PUSH_SUB_ID_KEY) } catch { /* storage blocked: generic */ }
    if (!id) { setNames(appMedicineNames()); setNamesLoaded(true); return } // the app: no push subscription, its own device choice
    api.getPushSubscriptions().then(subs => { setNames(!!subs.find(s => s.id === id)?.prefs.medicationNames); setNamesLoaded(true) }).catch(() => { setNames(false); setNamesLoaded(true) })
  }, [refreshTick, namesTick])
  const me = members.find(m => m.id === meMemberId)
  const kids = activityPeople(me, members, parentDevice, appKidDoses()).slice(1) // namesTick re-reads it
  useEffect(() => { if (!namesLoaded) return; tellAppMedicinePush({ on: settings.medications && !!me, names, kids: !!me?.grownUp && parentDevice && appKidDoses() }) }, [settings.medications, me, names, namesLoaded, parentDevice, namesTick, refreshTick])
  const a = me ? medicationActivity(doses, me, now, names, kids) : null
  const liveDoses = useRef(doses)
  liveDoses.current = doses
  // Send the replacement/end in the save's own turn, not after the celebration, polling or a
  // React effect that the WebView may suspend when the person immediately leaves the app.
  useEffect(() => doseChanges.listen(change => {
    if (change.action === 'unmark') return // the confirmed refetch decides what is due again
    liveDoses.current = liveDoses.current.filter(d => !sameDose(d, change))
    const next = me ? medicationActivity(liveDoses.current, me, Date.now(), names, kids) : null
    if (next) tellAppActivity('medication', next)
    else endAppActivity('medication')
  }), [me, names, JSON.stringify(kids)]) // eslint-disable-line react-hooks/exhaustive-deps
  const json = JSON.stringify(a)
  useEffect(() => { if (a) tellAppActivity('medication', a); else endAppActivity('medication') }, [json]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

const key = (d: DueDose) => `${d.medicationId}:${d.date}:${d.time}`

export default function TakeNow({ memberId, className = '' }: { memberId?: string; className?: string }) {
  const due = useDueDoses()
  const doses = due.doses.filter(d => !memberId || d.memberId === memberId)
  if (!doses.length) return null
  return (
    <section className={`board-card meds-now ${className}`} aria-labelledby="meds-now-title">
      <h3 id="meds-now-title" className="snap-heading">💊 {t('Take now')}</h3>
      <DoseList doses={doses} drop={due.drop} />
    </section>
  )
}

/** The Board's count tile: "2 due" with who, opening the doses in a sheet. */
export function TakeNowTile({ doses, drop }: Due) {
  const { members } = useApp()
  const [open, setOpen] = useState(false)
  const who = [...new Set(doses.map(d => d.memberId))].map(id => members.find(m => m.id === id)).filter(m => m !== undefined)
  return <>
    <button className="board-tile meds-now meds-now-tile" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <span className="board-tile-label"><PillIcon width={16} height={16} />{t('Take now')}</span>
      <span className="board-tile-value">{t('{n} due', { n: doses.length })}</span>
      <span className="board-tile-people">
        {who.map(m => (
          <span key={m.id} className="board-tile-person">
            <Face m={m} className="board-avatar" aria-hidden="true" />{m.name}
          </span>
        ))}
      </span>
    </button>
    {open && <Sheet title={`💊 ${t('Take now')}`} onClose={() => setOpen(false)}><DoseList doses={doses} drop={drop} /></Sheet>}
  </>
}

/** Take now in the Board's "in Today" slot (Board.tsx TodaySlot), when the Board shows Today: the
 * same as the tile, whole (who, with avatars) or as one row, and the sheet it opens. */
export function useTakeNowSlot({ doses, drop }: Due) {
  const { members } = useApp()
  const [open, setOpen] = useState(false)
  const sheets = open && doses.length > 0 && <Sheet title={`💊 ${t('Take now')}`} onClose={() => setOpen(false)}><DoseList doses={doses} drop={drop} /></Sheet>
  if (!doses.length) return { item: null, sheets }
  const who = [...new Set(doses.map(d => d.memberId))].map(id => members.find(m => m.id === id)).filter(m => m !== undefined)
  const label = [t('Take now: {n} due', { n: doses.length }), ...who.map(m => m.name)].join(', ')
  return {
    sheets,
    item: {
      key: 'meds',
      chip: <button type="button" className="board-slot-chip attn" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)}><span aria-hidden="true">💊</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{doses.length}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{t('{n} to take', { n: doses.length })}</span></button>,
      row: <button type="button" className="board-slot-row attn" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)}>
        <PillIcon width={16} height={16} /><span className="board-slot-row-text">{t('Take now')} · {t('{n} due', { n: doses.length })}</span><span className="board-slot-row-meta">{who.map(m => m.name).join(', ')}</span>
      </button>,
      full: <button type="button" className="board-slot-full attn" aria-haspopup="dialog" aria-label={label} onClick={() => setOpen(true)}>
        <span className="board-slot-head"><PillIcon width={16} height={16} />{t('Take now')} · {t('{n} due', { n: doses.length })}</span>
        <span className="board-tile-people">{who.map(m => <span key={m.id} className="board-tile-person"><Face m={m} className="board-avatar" aria-hidden="true" />{m.name}</span>)}</span>
      </button>,
    },
  }
}

/** "When did you take it?" for a dose marked Taken more than ASK_AFTER_MS after its time: Just now (one
 *  tap), At its time, or Earlier… (from the start of its day to now). onPick gets the time, none for now. */
export function WhenTakenSheet({ dose, today, onPick, onClose }: { dose: { date: string; dueAt: string }; today: string; onPick: (at?: string) => void; onClose: () => void }) {
  const [earlier, setEarlier] = useState<ReturnType<typeof earlierInput> | null>(null)
  const picked = earlier && pickedTime(earlier.value, dose.date)
  return (
    <Sheet title={t('When did you take it?')} variant="dialog" onClose={onClose}
      actions={earlier && <button className="btn btn-primary" disabled={!picked} onClick={() => picked && onPick(picked)}>{t('Save')}</button>}>
      <div className="sheet-links">
        <button type="button" className="sheet-link" onClick={() => onPick()}>{t('Just now')}</button>
        <button type="button" className="sheet-link" onClick={() => onPick(dose.dueAt)}>{t('At {time}', { time: formatTime(new Date(dose.dueAt)) })}</button>
        <button type="button" className="sheet-link" aria-expanded={!!earlier} onClick={() => setEarlier(earlierInput(dose.date, today, dose.dueAt, Date.now()))}>{t('Earlier…')}</button>
      </div>
      {earlier && <div className="field">
        <label htmlFor="when-taken">{t('Taken at')}</label>
        <input id="when-taken" type={earlier.type} min={earlier.min} max={earlier.max} value={earlier.value} onChange={e => setEarlier({ ...earlier, value: e.target.value })} />
      </div>}
    </Sheet>
  )
}

export function DoseList({ doses, drop }: Due) {
  const { members, settings, toast } = useApp()
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<DueDose | null>(null) // Taken, well after its time: when?
  const [cheer, setCheer] = useState<{ key: string; line: string } | null>(null) // the dose just marked Taken: a moment of cheer before it goes
  const mark = async (d: DueDose, action: 'taken' | 'skipped' | 'snooze', at?: string) => {
    const who = members.find(m => m.id === d.memberId)?.name ?? t('Them')
    setBusy(key(d))
    try {
      await api.markDose(d.medicationId, { date: d.date, time: d.time, action, ...(at ? { at } : {}) })
      if (action === 'taken') {
        // A small celebration, no points: points would give a reason to tap Taken without taking it.
        // Low-stimulation mode (per device): one calm line, and its CSS already hides the confetti.
        const line = document.documentElement.hasAttribute('data-lowstim') ? t('Nice job, {name}.', { name: who }) : cheerLine(who, cheer?.line)
        setCheer({ key: key(d), line }); announce(t('{line} Taken ✓', { line }))
        setTimeout(() => { setCheer(c => (c?.key === key(d) ? null : c)); drop(d) }, 1400)
        return
      }
      drop(d)
      const said = action === 'skipped' ? t('Skipped for now: {name}', { name: who }) : t("We'll remind you again in 10 minutes")
      toast(said); announce(said)
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't save that"), true) }
    finally { setBusy(null) }
  }

  return <>
    <ul className="meds-now-list">
      {doses.map(d => {
        const m = members.find(x => x.id === d.memberId)
        const label = cardLabel(d)
        return (
          <li key={key(d)} className="meds-now-item">
            {m && <Face m={m} className="board-avatar meds-now-avatar" aria-hidden="true" />}
            <p className="meds-now-what">
              <strong>{m?.name ?? t('Someone')}</strong>
              <span>{label} · {doseTimeLabel(d)}</span>
            </p>
            {cheer?.key === key(d) ? <p className="meds-now-cheer" role="status">{t('{line} Taken ✓', { line: cheer.line })}<Confetti /></p> : <div className="meds-now-actions" role="group" aria-label={t('{name}: {dose}', { name: m?.name ?? t('Someone'), dose: `${label}, ${doseTimeLabel(d)}` })}>
              <button className="btn btn-primary" disabled={busy === key(d)} onClick={() => (askWhenTaken(d.dueAt, Date.now()) ? setAsking(d) : mark(d, 'taken'))}>{m?.kind === 'pet' ? t('Given') : t('Taken')}</button>
              <button className="btn btn-secondary" disabled={busy === key(d)} onClick={() => mark(d, 'skipped')}>{t('Skip')}</button>
              <button className="btn btn-secondary" disabled={busy === key(d)} onClick={() => mark(d, 'snooze')}>{t('Snooze 10 min')}</button>
            </div>}
          </li>
        )
      })}
    </ul>
    {asking && <WhenTakenSheet dose={asking} today={todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)} onClose={() => setAsking(null)}
      onPick={at => { setAsking(null); mark(asking, 'taken', at) }} />}
  </>
}
