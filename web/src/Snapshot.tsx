import { temperatureRange } from './weatherText.ts'
import PetCare from './PetCare.tsx'
import BirthdayWelcome from './BirthdayWelcome.tsx'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { isAudiobook, readingPercent } from './reading.ts'
import { rewardsOn } from './types.ts'
import type { ChoreDay, Member, ReadingData, TempCheck as TempCheckData, TempCheckInput, TrackerEntry, Snapshot, SnapshotBirthday, SnapshotChore, SnapshotEvent, SnapshotItem, WeatherDay } from './types.ts'
import { Confetti } from './Confetti.tsx'
import GetStuffDone from './GetStuffDone.tsx'
import { earnedText, waitsForOk } from './choreDay.ts'
import { checkInFocus, checkInLabel, checkInState } from './checkIn.ts'
import { feelingOptions, GOAL_MAX, SLEEP, tempCheckDone, toggleFeeling } from './tempCheck.ts'
import { CheckIcon } from './icons.tsx'
import GoalFollowUp from './GoalFollowUp.tsx'
import TakeNow from './TakeNow.tsx'
import CountdownGift from './CountdownGift.tsx'
import BatteryCard from './Battery.tsx'
import { batteryOn } from './battery.ts'
import Sheet from './Sheet.tsx'
import { PriorityBadge } from './PriorityBadge.tsx'
import { Segmented, announce } from './a11y.tsx'
import { minutesSinceMidnight, todayKeyInTz } from './date.ts'
import { formatTime } from './timeFormat.ts'
import { byMealTime, SLOT_LABEL } from './meal-date.ts'
import MealQuickSheet from './MealQuickSheet.tsx'
import type { Meal } from './meal-types.ts'
import { leadOf, leadText } from './leadTime.ts'
import { Face } from './Face'
import { intlLocale, t, tc, tm, tn } from './i18n.ts'

type Range = 'day' | 'week'

// First look at a member's day on this device, today: the greeting adds "Here's your day".
const SEEN_KEY = 'kinwall.snapshotSeen'
function readSeen(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') } catch { return {} }
}
function markSeen(memberId: string, today: string) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [memberId]: today })) } catch { /* private mode */ }
}

export const dayName = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(intlLocale(), { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))

/** Deep links: close the sheet, then go where a tap in the app would. */
function go(hash: string, close: () => void) { close(); location.hash = hash }
const eventHash = (e: SnapshotEvent) => `#/calendar?event=${encodeURIComponent(e.id)}&at=${encodeURIComponent(e.start)}`

/** Header avatar tap: one member's day (or week) - weather, their events, chores, due items, birthdays. */
export default function SnapshotSheet(props: { member: Member; onClose: () => void; toCheckIn?: boolean | 'morning' }) {
  // A pet's day opens its care page; on its birthday a shared screen greets it like anyone else.
  return props.member.kind === 'pet' ? <Sheet title={props.member.name} onClose={props.onClose}><PetCare member={props.member} /><BirthdayWelcome openedMember={props.member} /></Sheet> : <PersonSnapshot {...props} />
}

function PersonSnapshot({ member, onClose, toCheckIn }: { member: Member; onClose: () => void; toCheckIn?: boolean | 'morning' }) {
  const { settings, refreshTick, selectedMemberId, setSelectedMemberId, focusMemberId, reloadCore, toast, parentDevice, meMemberId, members } = useApp()
  const tz = settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
  const [range, setRange] = useState<Range>('day')
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [today] = useState(() => todayKeyInTz(tz))
  const [hello] = useState(() => readSeen()[member.id] !== today)
  useEffect(() => markSeen(member.id, today), [member.id, today])

  useEffect(() => {
    let canceled = false
    api.getSnapshot(member.id, range)
      .then(s => { if (!canceled) { setSnap(s); setError('') } })
      .catch(e => { if (!canceled) setError(e instanceof ApiError ? e.message : t("Couldn't load this snapshot.")) })
    return () => { canceled = true }
  }, [member.id, range, refreshTick])

  // A check-in link (#/home?checkin=<member>): scrolled to that part of their day once it's there.
  // Each card loads on its own, so wait a moment for the one that fits the time before taking another.
  useEffect(() => {
    if (!toCheckIn) return
    const temp = '.snap-temp:not(.snap-goalcheck)'
    const order = { evening: ['.snap-goalcheck', temp, '.snap-checkin'], temp: [temp, '.snap-checkin'], checkin: ['.snap-checkin', temp] }[checkInFocus(member.tempCheck, minutesSinceMidnight(new Date().toISOString(), tz), toCheckIn === 'morning')]
    const started = Date.now()
    const id = setInterval(() => {
      const waited = Date.now() - started
      const el = (waited > 2500 ? order : order.slice(0, 1)).map(sel => document.querySelector(`.sheet ${sel}`)).find(Boolean)
      if (el || waited > 6000) { clearInterval(id); el?.scrollIntoView({ block: 'start' }) }
    }, 150)
    return () => clearInterval(id)
  }, [toCheckIn, member.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = selectedMemberId === member.id
  const toggleFilter = () => {
    setSelectedMemberId(filtered ? null : member.id)
    announce(filtered ? t('Showing everyone') : t('Showing only {name}', { name: member.name }))
  }
  // The books they're in the middle of (Trackers), for "Reading: Charlotte's Web — 45%".
  const [books, setBooks] = useState<TrackerEntry<ReadingData>[]>([])
  useEffect(() => {
    if (!settings.features.trackersReading) return
    api.getTrackers('reading').then(all => setBooks((all as TrackerEntry<ReadingData>[]).filter(b => b.memberId === member.id && b.data.status === 'reading'))).catch(() => {})
  }, [member.id, refreshTick, settings.features.trackersReading])
  // No flash of the other range's data; chores and list items only while those features are on.
  const f = settings.features
  const shown = snap?.range === range ? {
    ...snap,
    chores: f.chores ? snap.chores : [],
    items: f.lists ? snap.items : [],
    tomorrow: snap.tomorrow && { ...snap.tomorrow, items: f.lists ? snap.tomorrow.items : [] },
  } : null

  // Chores tick off right here, like on the Chores tab. An "Anyone" chore done from someone's day
  // counts for them. The server refuses a chore whose checklist has open items (409): open the
  // checklist instead, and complete the chore from there.
  const [checklistFor, setChecklistFor] = useState<ChoreDay | null>(null)
  const setDone = (id: string, done: boolean, pending = false) => setSnap(s => s && { ...s, chores: s.chores.map(x => x.id === id ? { ...x, done, pending, doneBy: done || pending ? member.id : null } : x) })
  const toggleChore = async (c: SnapshotChore) => {
    const ticked = c.done || !!c.pending // waiting for a parent's OK unticks like done
    setDone(c.id, !ticked)
    try {
      let waits = false
      if (ticked) await api.uncompleteChore(c.id, c.date)
      else waits = !!((await api.completeChore(c.id, c.date, member.id)) as { pending?: boolean }).pending
      if (waits) setDone(c.id, false, true)
      announce(ticked ? t('{title} not done', { title: c.title }) : waits ? t("{title} done, waiting for a parent's OK", { title: c.title }) : tn(c.points, '{title} done, {n} point', '{title} done, {n} points', { title: c.title }))
      reloadCore()
    } catch (e) {
      setDone(c.id, c.done, c.pending)
      if (e instanceof ApiError && e.status === 409) {
        const day = await api.getChoresDay(c.date).catch(() => [] as ChoreDay[])
        const full = day.find(x => x.id === c.id)
        if (full?.checklist) { setChecklistFor(full); return }
      }
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
    }
  }

  return (
    <Sheet title={range === 'day' ? t("{name}'s day", { name: member.name }) : t("{name}'s week", { name: member.name })} onClose={onClose} className="snap-sheet">
      <BirthdayWelcome openedMember={member} />
      <CountdownGift member={member} />
      {/* One compact row on a short cast screen (styles.css), so the day itself shows without scrolling. */}
      <div className="snap-top">
      <div className="snap-hero">
        <Face m={member} className="snap-avatar" aria-hidden="true" />
        <div>
          <p className="snap-greeting">{shown?.greeting ?? ' '}</p>
          {hello && range === 'day' && <p className="snap-sub">{t("☀️ Here's your day")}</p>}
          {settings.features.chores && rewardsOn(settings) && <a className="snap-sub snap-points" href={`#/rewards/${member.id}`} onClick={onClose}>{pointsLine(members.find(m => m.id === member.id) ?? member)}</a>}
        </div>
        <a className="btn btn-secondary snap-profile" href={`#/profile/${member.id}`} onClick={onClose}>{t('Profile')}</a>
      </div>
      {!focusMemberId && (
        <button className="btn btn-secondary snap-filter" aria-pressed={filtered} onClick={toggleFilter}>
          {filtered ? t('Show everyone') : t('Show only {name}', { name: member.name })}
        </button>
      )}
      <Segmented label={t('Show')} value={range} onChange={setRange} className="snap-range"
        options={[{ key: 'day', label: t('Day') }, { key: 'week', label: t('Week') }]} />
      </div>
      {error && <p className="snap-empty" role="alert">{error}</p>}
      {!shown && !error && <p className="snap-empty">{t('Loading…')}</p>}
      {range === 'day' && <TakeNow memberId={member.id} className="meds-now-day" />}
      {/* Their battery: private, so only on their own device and parents' devices (never a shared wall). */}
      {range === 'day' && settings.features.checkIns && batteryOn(member.tempCheck) && (parentDevice || meMemberId === member.id) && <BatteryCard member={member} />}
      {shown && (range === 'day' ? <DayView snap={shown} tz={tz} close={onClose} onToggle={toggleChore} books={settings.features.trackersReading ? books : []} /> : <WeekView snap={shown} tz={tz} close={onClose} />)}
      {/* Last night's check-in, still open after midnight: before this morning's questions. */}
      {shown?.range === 'day' && settings.features.checkIns && member.tempCheck?.on && (member.tempCheck.evening || member.tempCheck.battery) && <GoalFollowUp member={member} lastNight />}
      {/* Check-in, one section: their questions (when on), then "I'm all caught up" for the day's points. */}
      {shown?.range === 'day' && settings.features.checkIns && (member.tempCheck?.on || (settings.features.chores && checkInState(shown, false) !== 'hidden')) && (
        <section className="snap-checkins" aria-labelledby={`checkin-${member.id}`}>
          <h3 className="snap-heading" id={`checkin-${member.id}`}>{t('☀️ Check-in')}</h3>
          {member.tempCheck?.on && <TempCheck member={member} />}
          <CheckIn snap={shown} onDone={() => setSnap(s => s && { ...s, checkedIn: true })} />
        </section>
      )}
      {shown?.range === 'day' && settings.features.checkIns && member.tempCheck?.on && (member.tempCheck.evening || member.tempCheck.battery) && <GoalFollowUp member={member} />}
      {checklistFor?.checklist && (
        <GetStuffDone listId={checklistFor.checklist.listId} onClose={() => setChecklistFor(null)}
          chore={{ memberId: checklistFor.memberId, title: checklistFor.title, points: checklistFor.points, done: earnedText(checklistFor.points, member.name, waitsForOk(checklistFor, member, parentDevice)), onComplete: () => {
            const c = checklistFor
            void toggleChore({ id: c.id, title: c.title, emoji: c.emoji, points: c.points, dueTime: c.dueTime, date: today, done: false, doneBy: null, shared: !c.memberId })
          } }} />
      )}
    </Sheet>
  )
}

/** Check-in questions: their daily questions (sleep, feelings, a goal), one tap each. On a shared wall the
 * server keeps sleep and feelings private (tc.private): once answered it says "Answered ✓", and
 * "Change" starts fresh rather than showing what they picked. */
function TempCheck({ member }: { member: Member }) {
  const { toast, reloadCore } = useApp()
  const [tc, setTc] = useState<TempCheckData | null>(null)
  const [open, setOpen] = useState(false) // the questions are showing (not the "Thanks" line)
  const [picked, setPicked] = useState<string[]>([]) // feelings, this session on a wall
  const [sleep, setSleep] = useState<string | null>(null)
  const [goal, setGoal] = useState('')
  const [other, setOther] = useState<string | null>(null) // "Other…" being typed
  useEffect(() => {
    let canceled = false
    api.getTempCheck(member.id).then(x => {
      if (canceled) return
      setTc(x); setSleep(x.sleep); setPicked(x.feelings ?? []); setGoal(x.goal ?? '')
      setOpen(!tempCheckDone(x.settings, x.answered))
    }).catch(() => { /* no card rather than an error at the end of their day */ })
    return () => { canceled = true }
  }, [member.id])
  if (!tc || !tc.settings.on) return null
  const s = tc.settings
  const save = async (body: TempCheckInput, finishing = false) => {
    try {
      const x = await api.putTempCheck(member.id, body)
      setTc(x)
      if (x.goal !== null) setGoal(x.goal)
      if ('goal' in body || 'goalSkipped' in body) reloadCore() // their goal on the Board and calendar
      if (finishing && tempCheckDone(x.settings, x.answered)) { setOpen(false); announce(t('Thanks, {name}', { name: member.name })) }
    } catch (e) { toast(e instanceof ApiError ? e.message : t("Couldn't save that"), true) }
  }
  const pickSleep = (k: string) => { setSleep(k); save({ sleep: k }, true) }
  const pickFeeling = (f: string) => { const next = toggleFeeling(picked, f); setPicked(next); save({ feelings: next }) }
  const addOther = () => {
    const f = other?.trim()
    setOther(null)
    if (f && !picked.some(p => p.toLowerCase() === f.toLowerCase())) { const next = [...picked, f]; setPicked(next); save({ feelings: next }) }
  }
  const change = () => { if (tc.private) { setSleep(null); setPicked([]) } setOpen(true) }
  const done = tempCheckDone(s, tc.answered)
  const sleepLabel = SLEEP.find(x => x.key === tc.sleep)
  const summary = tc.private ? t('Answered ✓') : [
    s.sleep && sleepLabel && `${sleepLabel.emoji} ${t('Slept {how}', { how: sleepLabel.label.toLowerCase() })}`,
    s.feelings && tc.feelings?.length && t('Feeling {feelings}', { feelings: tc.feelings.join(', ') }),
    s.goal && (tc.goal ? `🎯 ${tc.goal}` : tc.goalSkipped && t('No goal today')),
  ].filter(Boolean).join(' · ')

  return (
    <div className="snap-temp" role="group" aria-label={t('Check-in questions')}>
      {!open ? (
        <div className="snap-temp-done">
          <p role="status"><strong>{t('Thanks, {name} ✓', { name: member.name })}</strong><span className="snap-meta">{summary}</span></p>
          <button className="btn btn-secondary" onClick={change}>{t('Change')}</button>
        </div>
      ) : <>
        {s.sleep && (
          <div className="snap-temp-q" role="group" aria-labelledby={`tc-sleep-${member.id}`}>
            <p id={`tc-sleep-${member.id}`} className="snap-temp-ask">{t('How did you sleep last night?')}</p>
            <div className="snap-temp-sleep">
              {SLEEP.map(x => (
                <button key={x.key} className={`snap-temp-face ${sleep === x.key ? 'active' : ''}`} aria-pressed={sleep === x.key} onClick={() => pickSleep(x.key)}>
                  <span aria-hidden="true">{x.emoji}</span>{x.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {s.feelings && (
          <div className="snap-temp-q" role="group" aria-labelledby={`tc-feel-${member.id}`}>
            <p id={`tc-feel-${member.id}`} className="snap-temp-ask">{t('How are you feeling today?')} <span className="snap-dim">{t('Pick any')}</span></p>
            <div className="chip-row">
              {feelingOptions([...(tc.custom ?? []), ...picked]).map(f => {
                const on = picked.some(p => p.toLowerCase() === f.toLowerCase())
                return <button key={f} className={`chip ${on ? 'active' : ''}`} aria-pressed={on} onClick={() => pickFeeling(f)}>{f}</button>
              })}
              {other === null && <button className="chip" onClick={() => setOther('')}>{t('Other…')}</button>}
            </div>
            {other !== null && (
              <form className="snap-temp-row" onSubmit={e => { e.preventDefault(); addOther() }}>
                <input type="text" aria-label={t('Another feeling')} placeholder={t('How else?')} maxLength={40} value={other} onChange={e => setOther(e.target.value)} autoFocus />
                <button className="btn btn-primary" disabled={!other.trim()}>{t('Add')}</button>
              </form>
            )}
          </div>
        )}
        {s.goal && (
          <form className="snap-temp-q" onSubmit={e => { e.preventDefault(); if (goal.trim()) save({ goal: goal.trim() }, true) }}>
            <label htmlFor={`tc-goal-${member.id}`} className="snap-temp-ask">{t('Goal for today')}</label>
            <div className="snap-temp-row">
              <input id={`tc-goal-${member.id}`} type="text" maxLength={GOAL_MAX} placeholder={t('One thing I want to do')} value={goal} onChange={e => setGoal(e.target.value)} />
            </div>
            <div className="snap-temp-row">
              <button type="button" className="btn btn-secondary" onClick={() => { setGoal(''); save({ goalSkipped: true }, true) }}>{t('Skip')}</button>
              <button className="btn btn-primary" disabled={!goal.trim() || goal.trim() === tc.goal}>{t('Save goal')}</button>
            </div>
          </form>
        )}
        {done && <button className="btn btn-primary btn-block" onClick={() => { setOpen(false); announce(t('Thanks, {name}', { name: member.name })) }}>{t('Done ✓')}</button>}
      </>}
    </div>
  )
}

/** The end of their day: once they've read to here, "I'm all caught up" earns the daily check-in points. */
function CheckIn({ snap, onDone }: { snap: Snapshot; onDone: () => void }) {
  const { reloadCore, toast, settings } = useApp()
  const end = useRef<HTMLDivElement>(null)
  const [reached, setReached] = useState(false)
  const [busy, setBusy] = useState(false)
  const [burst, setBurst] = useState(false)
  const state = settings.features.chores && settings.features.checkIns ? checkInState(snap, reached) : 'hidden' // points are part of Chores & points, and of Check-ins
  useEffect(() => {
    const el = end.current
    if (!el || reached || state === 'hidden') return
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setReached(true) })
    io.observe(el)
    return () => io.disconnect()
  }, [reached, state])
  if (state === 'hidden') return null
  const checkIn = async () => {
    setBusy(true)
    try {
      const r = await api.checkIn(snap.member.id)
      onDone()
      if (r.awarded) {
        setBurst(true)
        announce(tn(r.awarded, 'Checked in, {n} point', 'Checked in, {n} points'))
        toast(tn(r.awarded, '+{n} point for {name} 🎉', '+{n} points for {name} 🎉', { name: snap.member.name }))
      }
      reloadCore()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Couldn't check in"), true)
    } finally { setBusy(false) }
  }
  return (
    <div className="snap-checkin" ref={end}>
      {state === 'done'
        ? <p className="snap-checkin-done" role="status">{checkInLabel(state, snap.checkInPoints)}</p>
        : <button className={`btn btn-block ${state === 'ready' ? 'btn-primary' : 'btn-secondary'}`} disabled={state !== 'ready' || busy} onClick={checkIn}>{checkInLabel(state, snap.checkInPoints)}</button>}
      {burst && <Confetti />}
    </div>
  )
}

function WeatherStrip({ snap }: { snap: Snapshot }) {
  const w = snap.weather
  const today = w?.days.find(d => d.date === snap.from)
  if (!w || !today) return null
  const deg = '°'
  return (
    <div className="snap-weather" role="group" aria-label={t('Weather in {place}', { place: w.location })}>
      {w.now && <span className="snap-weather-now"><span className="snap-emoji" aria-hidden="true">{w.now.emoji}</span> <strong>{w.now.temp}{deg}</strong> <span className="snap-dim">{t('now')} · {w.now.text}</span></span>}
      <span><span className="snap-emoji" aria-hidden="true">{today.emoji}</span> <span className="sr-only">{today.text}, </span>{today.high != null && t('High {n}', { n: `${today.high}${deg}` })}{today.high != null && today.low != null && ' · '}{today.low != null && t('Low {n}', { n: `${today.low}${deg}` })}</span>
      {today.rainChance != null && today.rainChance > 0 && <span>💧 {t('{n}% rain', { n: today.rainChance })}</span>}
      <span className="snap-dim snap-weather-where">{w.location}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="snap-section" aria-label={title}>
      <h3 className="snap-heading">{title}</h3>
      {children}
    </section>
  )
}

function EventRow({ e, tz, close }: { e: SnapshotEvent; tz: string; close: () => void }) {
  return (
    <li>
      <button className="snap-row" onClick={() => go(eventHash(e), close)}>
        <span className="snap-time">{e.allDay ? t('All day') : formatTime(e.start, tz)}</span>
        <span className="snap-main">
          <span className="snap-title"><span className="snap-swatch" aria-hidden="true" style={{ background: e.color }} />{e.busy === false && <span className="ev-free-mark">{tc('busy', 'Free')} ·</span>}{e.title}</span>
          {(leadOf(e) || e.location) && (
            <span className="snap-meta">{[leadText(e, iso => formatTime(iso, tz)), e.location && `📍 ${e.location.split('\n')[0]}`].filter(Boolean).join(' · ')}</span>
          )}
        </span>
      </button>
    </li>
  )
}

/** "⭐ 18 to spend · Saving for 🍦 Ice cream trip, 18 / 50" under the greeting. */
function pointsLine(m: Member) {
  const g = m.rewardGoal
  const title = `${g?.emoji ? `${g.emoji} ` : ''}${g?.title}`
  return [`⭐ ${t('{n} to spend', { n: m.balance })}`, g && (m.balance >= g.cost ? t('Saving for {title}, ready!', { title }) : t('Saving for {title}, {done} / {total}', { title, done: Math.max(0, m.balance), total: g.cost }))].filter(Boolean).join(' · ')
}

function ChoreRow({ c, onToggle }: { c: SnapshotChore; onToggle: (c: SnapshotChore) => void }) {
  const { members } = useApp()
  // An Anyone chore says who got the points once it's done.
  const by = c.shared && c.done ? (members.find(m => m.id === c.doneBy)?.name ?? t('nobody in particular')) : null
  return (
    <li>
      <button className={`snap-row snap-chore ${c.done ? 'done' : ''}`} role="checkbox" aria-checked={c.pending ? 'mixed' : c.done} onClick={() => onToggle(c)}
        aria-label={[c.title, c.dueTime && t('starts at {time}', { time: formatTime(c.dueTime) }), c.shared && t('anyone'), by && t('done by {name}', { name: by }), c.points > 0 && t('{n} points', { n: c.points }), c.pending && t("waiting for a parent's OK")].filter(Boolean).join(', ')}>
        <span className="snap-time snap-emoji" aria-hidden="true">{c.emoji || '⭐'}</span>
        <span className="snap-main" aria-hidden="true">
          <span className="snap-title">{c.title}</span>
          <span className="snap-meta">{[c.dueTime && formatTime(c.dueTime), c.shared && t('Anyone'), by && t('Done by {name}', { name: by }), c.points > 0 && t('{n} pts', { n: c.points }), c.pending && t('Waiting for OK')].filter(Boolean).join(' · ')}</span>
        </span>
        <span className={`chore-check ${c.done ? 'done' : c.pending ? 'pending' : ''}`} aria-hidden="true">{c.done ? <CheckIcon width={18} height={18} /> : c.pending && '⏳'}</span>
      </button>
    </li>
  )
}

function dueText(i: SnapshotItem, today: string): string | null {
  if (!i.dueDate) return null
  if (i.overdue) return t('Overdue ({date})', { date: dayName(i.dueDate, { month: 'short', day: 'numeric' }) })
  if (i.dueDate === today) return t('Due today')
  return t('Due {date}', { date: dayName(i.dueDate, { weekday: 'short', month: 'short', day: 'numeric' }) })
}

/** `after`: extra content at the row's end (the Board puts the owner's avatar there). */
export function ItemRow({ i, today, close, after }: { i: SnapshotItem; today: string; close: () => void; after?: React.ReactNode }) {
  return (
    <li>
      <button className="snap-row" onClick={() => go(`#/lists/${encodeURIComponent(i.listId)}`, close)}>
        <span className="snap-time snap-emoji" aria-hidden="true">{i.overdue ? '⚠️' : i.listEmoji || '📝'}{/* a ✅ list's emoji read as done */}</span>
        <span className="snap-main">
          <span className="snap-title">{i.priority !== 'normal' && <PriorityBadge p={i.priority} />}{i.title}</span>
          <span className={`snap-meta ${i.overdue ? 'snap-overdue' : ''}`}>{[dueText(i, today), i.listName, i.stepsTotal > 0 && t('{done}/{total} steps', { done: i.stepsDone, total: i.stepsTotal })].filter(Boolean).join(' · ')}</span>
        </span>
        {after}
      </button>
    </li>
  )
}

function birthdayLine(b: SnapshotBirthday, you?: string) {
  const who = b.memberId === you ? t('Your birthday 🎉') : b.memberId ? t("{name}'s birthday", { name: b.name }) : b.name
  return `${b.avatar ? `${b.avatar} ` : ''}${who}${b.age != null ? ` — ${b.memberId === you ? t("you're {age}", { age: b.age }) : t('turns {age}', { age: b.age })}` : ''}`
}
export function BirthdayRow({ b, you, close }: { b: SnapshotBirthday; you: string; close: () => void }) {
  const text = <><span className="snap-time snap-emoji" aria-hidden="true">🎂</span><span className="snap-main"><span className="snap-title">{birthdayLine(b, you)}</span></span></>
  return <li>{b.eventId ? <button className="snap-row snap-birthday" onClick={() => go(`#/calendar?event=${encodeURIComponent(b.eventId!)}&at=${b.date}`, close)}>{text}</button> : <div className="snap-row snap-birthday">{text}</div>}</li>
}

function DayView({ snap, tz, close, onToggle, books }: { snap: Snapshot; tz: string; close: () => void; onToggle: (c: SnapshotChore) => void; books: TrackerEntry<ReadingData>[] }) {
  const { features, mealTimes } = useApp().settings
  const [meal, setMeal] = useState<Meal | null>(null)
  const today = snap.from
  const next = snap.tomorrow
  const tw = snap.weather?.days.find(d => d.date === next?.date)
  const tomorrowRange = tw && temperatureRange(tw)
  const glance = next ? [
    tw && `${tw.emoji} ${tw.text}${tomorrowRange ? `, ${tomorrowRange}` : ''}${tw.rainChance ? ` · 💧 ${tw.rainChance}%` : ''}`,
    ...next.birthdays.map(b => `🎂 ${birthdayLine(b, snap.member.id)}`),
    next.events.length ? `🗓 ${next.events.slice(0, 3).map(e => `${e.allDay ? '' : `${formatTime(e.start, tz)} `}${e.title}`).join(', ')}${next.events.length > 3 ? ` ${t('+{n} more', { n: next.events.length - 3 })}` : ''}` : `🗓 ${t('Nothing on the calendar')}`,
    next.items.length > 0 && `📝 ${t('Due: {items}', { items: next.items.slice(0, 3).map(i => i.title).join(', ') })}${next.items.length > 3 ? ` ${t('+{n} more', { n: next.items.length - 3 })}` : ''}`,
    features.meals && next.meals.length > 0 && `🍽 ${byMealTime(next.meals, mealTimes).map(m => `${tm(SLOT_LABEL[m.slot])}: ${m.title}`).join(', ')}`,
  ].filter(Boolean) as string[] : []
  const meals = !features.meals ? [] : byMealTime(snap.meals.filter(m => m.date === today), mealTimes) // by time: a 3:30 snack before a 6:00 dinner
  const openChores = snap.chores.filter(c => !c.done).length
  return (
    <>
      <WeatherStrip snap={snap} />
      <Section title={t('Today')}>
        {snap.events.length === 0
          ? <p className="snap-empty">{t('Nothing on the calendar — enjoy it.')}</p>
          : <ul className="snap-list">{snap.events.map(e => <EventRow key={`${e.id}:${e.start}`} e={e} tz={tz} close={close} />)}</ul>}
      </Section>
      {features.chores && <Section title={snap.chores.length ? `${t('Chores')} · ${openChores ? tn(openChores, '{n} left', '{n} left') : t('all done 🎉')}` : t('Chores')}>
        {snap.chores.length === 0
          ? <p className="snap-empty">{t('No chores today.')}</p>
          : <ul className="snap-list">{snap.chores.map(c => <ChoreRow key={c.id} c={c} onToggle={onToggle} />)}</ul>}
      </Section>}
      {features.lists && <Section title={t('To do')}>
        {snap.items.length === 0
          ? <p className="snap-empty">{t('Nothing due — all caught up.')}</p>
          : <ul className="snap-list">{snap.items.map(i => <ItemRow key={i.id} i={i} today={today} close={close} />)}</ul>}
      </Section>}
      {meals.length > 0 && (
        <Section title={t('Meals')}>
          <ul className="snap-list">{meals.map(m => (
            <li key={m.id}>
              <button className="snap-row" onClick={() => setMeal(m)}>
                <span className="snap-time">{m.plannedTime ? formatTime(m.plannedTime) : tm(SLOT_LABEL[m.slot])}</span>
                <span className="snap-main"><span className="snap-title">{m.title}</span></span>
              </button>
            </li>
          ))}</ul>
          {meal && <MealQuickSheet meal={meal} onClose={() => setMeal(null)} />}
        </Section>
      )}
      {snap.birthdays.length > 0 && (
        <Section title={t('Birthdays 🎂')}>
          <ul className="snap-list">{snap.birthdays.map(b => <BirthdayRow key={`${b.memberId ?? b.eventId}`} b={b} you={snap.member.id} close={close} />)}</ul>
        </Section>
      )}
      {books.length > 0 && (
        <Section title={t('Reading 📚')}>
          <ul className="snap-list">{books.map(b => (
            <li key={b.id}>
              <button className="snap-row" onClick={() => go('#/trackers/reading', close)}>
                <span className="snap-time snap-emoji" aria-hidden="true">{isAudiobook(b.data) ? '🎧' : '📖'}</span>
                <span className="snap-main"><span className="snap-title">{b.title}{readingPercent(b.data) !== null ? ` — ${readingPercent(b.data)}%` : ''}</span></span>
              </button>
            </li>
          ))}</ul>
        </Section>
      )}
      {next && (
        <Section title={t('Tomorrow at a glance')}>
          <ul className="snap-glance">{glance.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </Section>
      )}
    </>
  )
}

function WeekView({ snap, tz, close }: { snap: Snapshot; tz: string; close: () => void }) {
  const today = snap.from
  const dates: string[] = []
  for (let d = new Date(`${snap.from}T12:00:00Z`); d.toISOString().slice(0, 10) <= snap.to; d.setUTCDate(d.getUTCDate() + 1)) dates.push(d.toISOString().slice(0, 10))
  const undated = snap.items.filter(i => !i.dueDate || i.overdue) // important with no date, or already late
  return (
    <>
      {undated.length > 0 && (
        <Section title={t('Keep in mind')}>
          <ul className="snap-list">{undated.map(i => <ItemRow key={i.id} i={i} today={today} close={close} />)}</ul>
        </Section>
      )}
      {dates.map(date => {
        const w: WeatherDay | undefined = snap.weather?.days.find(d => d.date === date)
        const events = snap.events.filter(e => e.date === date)
        const items = snap.items.filter(i => i.dueDate === date)
        const birthdays = snap.birthdays.filter(b => b.date === date)
        const chores = snap.chores.filter(c => c.date === date)
        const label = date === today ? t('Today') : dayName(date, { weekday: 'long', month: 'short', day: 'numeric' })
        const empty = !events.length && !items.length && !birthdays.length
        return (
          <section key={date} className="snap-section snap-weekday" aria-label={label}>
            <h3 className="snap-heading snap-day-heading">
              <span>{label}</span>
              {w && <span className="snap-day-weather"><span aria-hidden="true">{w.emoji}</span><span className="sr-only">{w.text}, </span> {temperatureRange(w)}{w.rainChance ? <span className="snap-dim"> · 💧{w.rainChance}%</span> : null}</span>}
            </h3>
            <ul className="snap-list">
              {birthdays.map(b => <BirthdayRow key={`${b.memberId ?? b.eventId}`} b={b} you={snap.member.id} close={close} />)}
              {events.map(e => <EventRow key={`${e.id}:${e.start}`} e={e} tz={tz} close={close} />)}
              {items.map(i => <ItemRow key={i.id} i={i} today={today} close={close} />)}
            </ul>
            {empty && <p className="snap-empty snap-empty-sm">{t('Nothing planned.')}</p>}
            {chores.length > 0 && (
              <button className="snap-chores-line" onClick={() => go('#/chores', close)}>
                {chores.slice(0, 4).map(c => c.emoji || '⭐').join(' ')} {tn(chores.length, '{n} chore', '{n} chores')}
              </button>
            )}
          </section>
        )
      })}
    </>
  )
}
