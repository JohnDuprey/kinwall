import PetSubjects from './PetSubjects.tsx'
import { AddButton, useFabAdd } from './PageHeading.tsx'
import { ApprovalSheet, useApprovals } from './Approvals.tsx'
import { ChoreCreditPicker } from './ChoreCreditPicker.tsx'
import { Confetti } from './Confetti.tsx'
import { SchoolworkBadge } from './SchoolworkBadge.tsx'
import { choreCategory, schoolKindLabel, schoolworkGroups } from './schoolwork.ts'
import { openRoutine } from './pageNavigation.ts'
import { freeTimeProgress } from './freeTime.ts'
import { freeTimeControls, routineHomeMembers, routineHomeStatus } from './routineHome.ts'
import { useHomeRoutine } from './useHomeRoutine.ts'
import { choreCountLabel, countChoreDay, sumChoreCounts } from './choreCounts.ts'
import { goalLabel, goalProgressLabel, validGoal } from './choreGoal.ts'
import type { ChoreGoal, GoalProgress } from './choreGoal.ts'
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHashParam } from './hashQuery.ts'
import { addDays, isSameDay } from 'date-fns'
import { GivePoints } from './GivePoints.tsx'
import { SHORT_LANDSCAPE, useIsPhone, useMediaQuery } from './useIsPhone.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { actingMember } from './actingAs.ts'
import { api, ApiError } from './api.ts'
import type { Chore, ChoreDay, ChoreDateCount, LeaderboardEntry, LeaderboardPeriod, List, Plugin } from './types.ts'
import { MEMBER_EMOJI, rewardsOn } from './types.ts'
import { dateKey, todayKeyInTz } from './date.ts'
import Sheet from './Sheet.tsx'
import PickField, { Choose } from './PickField.tsx'
import { AnyEmojiField } from './AnyEmojiField.tsx'
import { isSingleEmoji } from './emoji.ts'
import { CheckIcon, ChevronRight, EditIcon, PlusIcon } from './icons.tsx'
import { ActivityRing } from './ActivityRing.tsx'
import { IDLE_RESET_EVENT } from './App.tsx'
import { Switch, announce } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { ChoreLibrarySheet, type RepeatDraft } from './ChoreLibrary.tsx'
import GetStuffDone from './GetStuffDone.tsx'
import { intervalRrule } from './choreLibrary.ts'
import { rruleToForm, scheduleBody, scheduleDates, scheduleText, validSchedule } from './choreSchedule.ts'
import type { ScheduleForm } from './choreSchedule.ts'
import { ChoreScheduleFields } from './ChoreScheduleFields.tsx'
import { Face, type FaceMember, ChipFace } from './Face'
import { TogetherCard } from './TogetherCard.tsx'
import { ChoreTimerText, startChoreTimer } from './ChoreTimer.tsx'
import { formatTime } from './timeFormat.ts'
import { durationLabel } from './timers.ts'
import { PointsStepper, SuggestChoreSheet, SuggestionCards } from './ChoreSuggest.tsx'
import { awayUntil, choreAwayNotice, groupChoreAway } from './away.ts'
import type { AwayPeriod } from './trip-types.ts'
import { choreMemberOrder, choreOrder, choreSections, earnedText, movedOrder, isLate, pointsEarned, pointsGivenOut, waitsForOk } from './choreDay.ts'
import { latestOnly } from './latest.ts'
import { onDayChange, rollToToday } from './minuteTick.ts'
import { DAY, formatDate, intlLocale, LONG_DAY, msg, t, tn, tm } from './i18n.ts'

const SchoolworkEditor = lazy(() => import('./School.tsx').then(m => ({ default: m.SchoolworkEditor })))

function updatedGoalProgress(progress: GoalProgress, doneDelta: number, pendingDelta: number): GoalProgress {
  const done = Math.max(0, progress.done + doneDelta), pending = Math.max(0, progress.pending + pendingDelta)
  return { ...progress, done, pending, full: done + pending >= progress.target }
}


const LB_PERIOD_STORAGE = 'kinwall.leaderboardPeriod'
const LB_PERIODS: LeaderboardPeriod[] = ['today', 'week', 'month']

function loadLbPeriod(): LeaderboardPeriod {
  try {
    const v = localStorage.getItem(LB_PERIOD_STORAGE)
    return (LB_PERIODS as string[]).includes(v ?? '') ? (v as LeaderboardPeriod) : 'week'
  } catch { return 'week' }
}
function saveLbPeriod(p: LeaderboardPeriod) {
  try { localStorage.setItem(LB_PERIOD_STORAGE, p) } catch { /* ignore */ }
}

const SECTION_HEADING = { freeTime: msg('For Free time'), also: msg('Also today'), optional: msg('Optional today') }
const LB_PERIOD_LABEL: Record<LeaderboardPeriod, string> = { today: msg('Today'), week: msg('This week'), month: msg('This month') }

function useChoreLeaderboard(enabled: boolean, refreshTick: number) {
  const [period, setPeriod] = useState<LeaderboardPeriod>(loadLbPeriod)
  useEffect(() => { saveLbPeriod(period) }, [period])
  const [result, setResult] = useState<{ period: LeaderboardPeriod; board: LeaderboardEntry[] }>({ period, board: [] })
  const prevLeaderId = useRef<string | null | undefined>(undefined) // undefined = not loaded yet, don't bounce on first paint
  const [bounceId, setBounceId] = useState<string | null>(null)

  const fresh = useRef(latestOnly()).current // newest answer wins (latest.ts)
  useEffect(() => {
    if (!enabled) return
    fresh(api.getLeaderboard(period)).then(list => {
      setResult({ period, board: list })
      const leader = list.find(e => e.rank === 1 && e.points > 0)?.memberId ?? null
      if (prevLeaderId.current !== undefined && leader && leader !== prevLeaderId.current) {
        setBounceId(leader)
        setTimeout(() => setBounceId(null), 650)
      }
      prevLeaderId.current = leader
    }).catch(() => { /* leave the last-known board up rather than blanking it on a transient error */ })
  }, [enabled, period, refreshTick, fresh])
  return { period, setPeriod, board: result.board, standingsPeriod: result.period, bounceId }
}

function Leaderboard({ away, filters, period, setPeriod, board, bounceId }: ReturnType<typeof useChoreLeaderboard> & { away: Set<string>; filters: ReactNode }) {
  const { members, parentDevice, settings } = useApp()
  const phone = useIsPhone(), landscape = useMediaQuery(SHORT_LANDSCAPE)
  const personActions = parentDevice && (phone || landscape)
  const [person, setPerson] = useState<LeaderboardEntry | null>(null)
  const [showRankings, setShowRankings] = useState(false)
  const Pill = personActions ? 'button' : 'a'
  const spendable = (id: string) => members.find(m => m.id === id)?.balance ?? null
  const maxPoints = Math.max(1, ...board.map(e => e.points))
  const rankings = (
      <div className="leaderboard-pills" role="list" aria-label={t('Leaderboard')}>
        {board.map(e => (
          <div key={e.memberId} role="listitem" className="leaderboard-item">
          <Pill className="leaderboard-pill" {...(personActions ? { type: 'button' as const, onClick: () => setPerson(e) } : { href: `#/profile/${e.memberId}` })}
            aria-label={[e.points > 0 ? tn(e.points, '{name}, rank {rank}, {n} point', '{name}, rank {rank}, {n} points', { name: e.name, rank: e.rank }) : t('{name}, no points yet', { name: e.name }), e.rank === 1 && e.points > 0 && t('leader'), e.streak >= 2 && t('{n} day streak', { n: e.streak }), spendable(e.memberId) !== null && t('{n} to spend', { n: spendable(e.memberId) ?? 0 })].filter(Boolean).join(', ')}>
            <div className="lb-rank">{e.points > 0 && `#${e.rank}`}</div>{/* no rank until they have points, not everyone "#1" at 0 */}
            <Face
              m={{ ...e, picture: members.find(m => m.id === e.memberId)?.picture }}
              className={`lb-avatar ${bounceId === e.memberId ? 'crown-bounce' : ''}`}
              style={{ ['--lb-color' as string]: e.color }}
            />
            <div className="lb-info">
              <div className="lb-name-row">
                <span className="lb-name">{e.name}</span>
                {e.rank === 1 && e.points > 0 && <span className="lb-crown" aria-label={t('Leader')}>👑</span>}
                {e.streak >= 2 && <span className="lb-streak" aria-label={t('{n} day streak', { n: e.streak })}>🔥{e.streak}</span>}
                {away.has(e.memberId) && <span className="lb-away" aria-label={t('Away today')}><span aria-hidden="true">✈️</span><span className="lb-away-word" aria-hidden="true"> {t('Away')}</span></span>}
              </div>
              <div className="lb-bar-track"><div className="lb-bar-fill" style={{ width: `${(e.points / maxPoints) * 100}%`, background: e.color }} /></div>
              {spendable(e.memberId) !== null && <div className="lb-spend" aria-hidden="true">{t('{n} to spend', { n: spendable(e.memberId) ?? 0 })}</div>}
            </div>
            <div className="lb-points">{t('{n} pts', { n: e.points })}</div>
          </Pill>
          </div>
        ))}
      </div>
  )
  return (
    <div className="leaderboard-strip">
      <div className="chores-toolbar">
        <Choose hideLabel label={t('Leaderboard period')} className="lb-period" value={period} onChange={next => setPeriod(next as LeaderboardPeriod)}
          options={LB_PERIODS.map(p => ({ value: p, label: tm(LB_PERIOD_LABEL[p]) }))} />
        <button type="button" className="btn btn-secondary chore-rankings-btn" aria-haspopup="dialog" onClick={() => setShowRankings(true)}>{t('Leaderboard')}</button>
        {filters}
      </div>
      {!showRankings && rankings}
      {showRankings && <Sheet title={t('Leaderboard')} onClose={() => setShowRankings(false)}><div className="chore-rankings-sheet">{rankings}</div></Sheet>}
      {person && <Sheet title={person.name} onClose={() => setPerson(null)}>
        <div className="sheet-links">
          <a className="sheet-link" href={`#/profile/${person.memberId}`}><span className="pick-lead" aria-hidden="true">👤</span><span>{t('Profile')}</span><ChevronRight /></a>
          <GivePoints memberId={person.memberId} className="sheet-link" label={t('Give points')}><span className="pick-lead" aria-hidden="true">⭐</span><span>{t('Give points')}</span><ChevronRight /></GivePoints>
          {rewardsOn(settings) && <a className="sheet-link" href={`#/rewards/${person.memberId}`}><span className="pick-lead" aria-hidden="true">🎁</span><span>{t('Rewards')}</span><ChevronRight /></a>}
        </div>
      </Sheet>}
    </div>
  )
}

function ProgressRing({ pct, m, label }: { pct: number; m: FaceMember; label: string }) {
  const color = m.color
  const r = 27, c = 2 * Math.PI * r
  return (
    <div className="progress-ring-wrap" role="img" aria-label={label}>
      <svg viewBox="0 0 64 64" width="100%" height="100%" style={{ position: 'absolute', transform: 'rotate(-90deg)' }}>
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--border)" strokeWidth="5" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 0.4s ease' }} />
      </svg>
      <Face m={m} className="avatar" style={{ width: '69%', height: '69%', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }} />
    </div>
  )
}

/** Whether this person can do a "just one of them" chore (any chore without that limit: yes). */
const canDo = (c: Pick<ChoreDay, 'eligibleMemberIds'>, memberId: string) => !c.eligibleMemberIds || c.eligibleMemberIds.includes(memberId)

function ChoreCard({ chore, editing, late, onToggle, onEdit, onNotDone }: { chore: ChoreDay; editing: boolean; late?: boolean; onToggle: () => void; onEdit: () => void; onNotDone?: () => void }) {
  const { members, pets, selectedMemberId, parentDevice } = useApp()
  const careFor = pets.filter(p => chore.petIds?.includes(p.id)).map(p => `${p.avatar ?? ''} ${p.name}`.trim()).join(', ')
  const schedule = chore.ongoing ? t('Available anytime') : chore.repeatGoal ? goalLabel(chore.repeatGoal) : scheduleText(chore.rrule)
  // An Anyone chore says who got the points once it's done.
  const by = !chore.memberId && chore.completed ? (members.find(m => m.id === chore.completedBy)?.name ?? t('nobody in particular')) : null
  // Waiting for a parent's OK: ticked (tapping unticks it) but not done.
  const pending = !!chore.pending
  const ticked = chore.completed || pending
  const goalBlocked = !!chore.goalProgress?.full && !ticked
  const goalProgress = chore.goalProgress
  const goalText = goalProgress && chore.repeatGoal ? goalProgressLabel(chore.repeatGoal, goalProgress.done) : ''
  // "Just one of them": who can do it ("Maya or Leo"), until one of them has.
  const oneOf = !chore.completed && chore.eligibleMemberIds ? new Intl.ListFormat(intlLocale(), { type: 'disjunction' }).format(members.filter(m => chore.eligibleMemberIds!.includes(m.id)).map(m => m.name)) : ''
  // A temporary handoff while its person is away (Away days): "From Maya until Tue".
  const handoff = chore.handoff ? t('From {name} until {day}', { name: members.find(m => m.id === chore.handoff!.fromMemberId)?.name ?? t('someone'), day: formatDate(new Date(`${chore.handoff.until}T12:00:00`), DAY) }) : ''
  const notYet = !ticked && chore.rejection ? (chore.rejection.note ? t('Not yet: {note}', { note: chore.rejection.note }) : t('Not yet')) : ''
  const notDone = !ticked && chore.dismissed ? t('Marked not done') : '' // heard, not shown: the Undo not done link says it
  const cl = chore.checklist
  const checklist = cl && !ticked ? `☑ ${cl.done}/${cl.total} ${cl.name}` : '' // a reusable list resets once done: "0/1" would look unfinished
  // A linked activity: tapping the card plays it (as the chore's person), the check still ticks it.
  // Removed or turned off, it's a plain chore that says so.
  const act = chore.activity?.available ? chore.activity : null
  const actLabel = act ? `${act.emoji ?? ''} ${t('{n} min of {name}', { n: act.needSeconds / 60, name: act.name ?? t('activity') })}`.trim() : chore.activity ? activityGoneText(chore.activity, parentDevice) : ''
  const actProgress = act && !chore.completed && act.doneSeconds > 0 ? t('{done} of {need} min', { done: Math.floor(act.doneSeconds / 60), need: act.needSeconds / 60 }) : ''
  const player = chore.memberId ?? selectedMemberId
  const play = () => { location.hash = `#/activities/plugin/${act!.pluginId}${player ? `?member=${player}` : ''}` }
  // A timer (not on an activity chore, which times itself): tapping the card starts it, the check ticks it.
  const timer = !act && !ticked && chore.timerMinutes ? chore.timerMinutes : 0
  const startsAt = chore.dueTime && /^\d{2}:\d{2}$/.test(chore.dueTime) ? late && !ticked ? t('{time} (late)', { time: formatTime(chore.dueTime) }) : formatTime(chore.dueTime) : ''
  const [burst, setBurst] = useState(false)
  // A missed day on a parent's device: a small "Not done" (or "Undo not done") link, not a button row.
  const notDoneLink = onNotDone && !editing ? (
    <button type="button" className="link-btn chore-notdone-link"
      aria-label={chore.dismissed ? t('Put {title} back on the list', { title: chore.title }) : t('Dismiss {title} as not done', { title: chore.title })}
      onClick={e => { e.stopPropagation(); onNotDone() }} onKeyDown={e => e.stopPropagation()}>{chore.dismissed ? t('Undo not done') : t('Not done')}</button>
  ) : null
  // Toggle on click, not pointerup: a sheet the toggle opens (Who did it?, a checklist) would
  // otherwise catch the click a touch sends right after lifting the finger.
  const handleClick = () => {
    if (!ticked) setBurst(true)
    onToggle()
  }
  const info = (
    <>
      <div className="chore-emoji" aria-hidden="true">{chore.emoji}</div>
      <div className="chore-info">
        <SchoolworkBadge kind={chore.schoolKind} />
        <div className={`chore-title ${chore.completed ? 'done' : ''}`}>{chore.title}</div>
        {careFor && <div className="chore-pts">{t('For {pets}', { pets: careFor })}</div>}
        <div className="chore-pts">{[startsAt, handoff, by && t('Done by {name}', { name: by }), oneOf, t('{n} pts', { n: chore.points }), schedule, checklist].filter(Boolean).join(' · ')}{notDoneLink && <> · {notDoneLink}</>}</div>
        {goalText && <div className="chore-pts">{goalText}</div>}
        {goalBlocked && <div className="chore-waiting">{goalProgress!.done >= goalProgress!.target ? t('Goal reached') : t('Waiting for OK')}</div>}
        {goalProgress && goalProgress.pending > 0 && <div className="chore-waiting">{t('{n} waiting for OK this interval', { n: goalProgress.pending })}</div>}
        {timer > 0 && <div className="chore-pts chore-activity"><ChoreTimerText chore={chore} /></div>}
        {pending && <div className="chore-waiting">{t('Waiting for OK')}</div>}
        {notYet && <div className="chore-notyet">{notYet}</div>}
        {actLabel && <div className="chore-pts chore-activity">{actLabel}</div>}
        {actProgress && <div className="chore-pts chore-activity-progress"><ActivityRing done={act!.doneSeconds} need={act!.needSeconds} />{actProgress}</div>}
      </div>
    </>
  )
  const check = <div className={`chore-check ${chore.completed ? 'done' : pending ? 'pending' : ''}${chore.optional ? ' optional' : ''}`}>{chore.completed ? <CheckIcon width={18} height={18} /> : pending && <span aria-hidden="true">⏳</span>}</div>
  const said = [schoolKindLabel(chore.schoolKind), chore.optional && t('optional today'), pending && t("waiting for a parent's OK"), notYet, notDone].filter(Boolean)
  const editOnRightClick = (e: React.MouseEvent) => { e.preventDefault(); onEdit() }
  // Edit chores mode (parent devices): the whole card opens the editor, a pencil where the check was.
  if (editing) {
    return (
      <button type="button" className="chore-card chore-card-edit" aria-haspopup="dialog" aria-label={t('Edit {title}', { title: chore.title })} onClick={onEdit}>
        {info}
        <span className="chore-edit-mark" aria-hidden="true"><EditIcon width={18} height={18} /></span>
      </button>
    )
  }
  if (goalBlocked) return <div className="chore-card chore-card-goal-met" onContextMenu={editOnRightClick}>
    {info}
    {parentDevice && <button type="button" className="icon-btn" aria-label={t('Edit {title}', { title: chore.title })} onClick={onEdit}><EditIcon width={18} height={18} /></button>}
  </div>
  if (act || timer) {
    // Two controls: play or start the timer (the card) and done (the check). Right-click still edits.
    // The play button lies under the words (styles.css), so Not done can sit in the details line like any chore's.
    return (
      <>
        <div className={`chore-card ${chore.completed ? 'done' : ''}`} onContextMenu={editOnRightClick}>
          <button className="chore-play" aria-label={act ? [t('Play {activity} for {chore}', { activity: act.name ?? t('activity'), chore: chore.title }), actLabel, actProgress && t('{progress} played', { progress: actProgress })].filter(Boolean).join(', ') : [t('Start a {time} timer for {chore}', { time: durationLabel(timer), chore: chore.title }), startsAt && t('starts at {time}', { time: startsAt })].filter(Boolean).join(', ')}
            onClick={() => { if (act) play(); else startChoreTimer(chore, members.find(m => m.id === player)?.name) }} />
          {info}
          <button className="chore-check-btn" role="checkbox" aria-checked={pending ? 'mixed' : chore.completed}
            aria-label={[t('{title} done', { title: chore.title }), by && t('by {name}', { name: by }), tn(chore.points, '{n} point', '{n} points'), ...said].filter(Boolean).join(', ')} onClick={handleClick}>{check}</button>
          {burst && <Confetti />}
        </div>
        {parentDevice && !chore.sourceId && <button className="btn btn-secondary focus-reveal" onClick={onEdit}>{t('Edit {title}', { title: chore.title })}</button>}
      </>
    )
  }

  // Tap/Space/Enter toggles it (a checkbox to assistive tech); Edit chores mode, right-click/Menu key
  // or the Edit button that appears when tabbed to opens the editor.
  const toggleByKey = (e: React.KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    e.preventDefault()
    if (!ticked) setBurst(true)
    onToggle()
  }
  return (
    <>
      <div className={`chore-card ${chore.completed ? 'done' : ''}`} role="checkbox" aria-checked={pending ? 'mixed' : chore.completed} tabIndex={0}
        aria-label={[chore.title, startsAt && t('starts at {time}', { time: startsAt }), by && t('done by {name}', { name: by }), tn(chore.points, '{n} point', '{n} points'), schedule, goalText, checklist && t('checklist {name} {done} of {total} done', { name: cl!.name, done: cl!.done, total: cl!.total }), actLabel, ...said].filter(Boolean).join(', ')}
        onKeyDown={toggleByKey} onContextMenu={editOnRightClick} onClick={handleClick}>
        {info}
        {check}
        {burst && <Confetti />}
      </div>
      {parentDevice && !chore.sourceId && <button className="btn btn-secondary focus-reveal" onClick={onEdit}>{t('Edit {title}', { title: chore.title })}</button>}
      {chore.activity && !act && parentDevice && <a className="chore-activity-fix" href="#/activities?more=1">{chore.activity.name ? t('Turn it on in Get more activities') : t('Install it from Get more activities')}</a>}
    </>
  )
}

/** What an activity chore says when its activity was removed or turned off. A parent gets a link
 * to fix it; anyone else can still do it and tick it, and a parent okays it (the server holds it). */
function activityGoneText(a: NonNullable<ChoreDay['activity']>, parentDevice: boolean): string {
  if (parentDevice) return a.name ? t('{name} is turned off.', { name: a.name }) : t("This chore's activity isn't installed.")
  return a.name
    ? t("{name} isn't here right now. Do it with a grown-up, and a parent will okay it.", { name: a.name })
    : t("This chore's activity isn't here right now. Do it with a grown-up, and a parent will okay it.")
}

export default function Chores() {
  const narrow = useIsPhone(), landscape = useMediaQuery(SHORT_LANDSCAPE)
  const isPhone = narrow || landscape
  const { members, selectedMemberId, focusMemberId, focusShowsShared, shownMemberIds, helperDevice, settings, toast, reloadCore, refreshTick, parentDevice, meMemberId, wallScreen } = useApp()
  const leaderboardEnabled = settings.leaderboardEnabled && !helperDevice
  const leaderboardState = useChoreLeaderboard(leaderboardEnabled, refreshTick)
  const standings = new Map(leaderboardEnabled ? leaderboardState.board.map(entry => [entry.memberId, entry]) : [])
  const dialog = useDialog()
  const [selectedDate, setSelectedDate] = useState(() => new Date())
  const [chores, setChores] = useState<ChoreDay[]>([])
  const [category, setCategory] = useState('')
  const [ordering, setOrdering] = useState(false)
  const draggedChore = useRef<string | null>(null)
  const categoryOptions = [...new Set([...chores.map(choreCategory).filter(Boolean), ...(category ? [category] : [])])].sort((a, b) => a.localeCompare(b))
  const inCategory = (c: ChoreDay) => !category || choreCategory(c) === category
  // `list`: the whole column, so moving a chore inside its section leaves the others' order alone.
  const reorder = async (list: ChoreDay[], from: string, to: string) => {
    if (ordering || from === to) return
    const ids = movedOrder(list.filter(c => !c.sourceId), from, to)
    if (!ids) return
    setOrdering(true)
    try {
      await api.orderChores(ids)
      setChores(all => all.map(c => ids.includes(c.id) ? { ...c, sort: ids.indexOf(c.id) + 1 } : c))
      announce(t('Chore order saved'))
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save chore order'), true) }
    finally { setOrdering(false) }
  }
  const [loadedKey, setLoadedKey] = useState<string | null>(null) // the day `chores` holds
  const [error, setError] = useState(false)
  const [editChore, setEditChore] = useState<Chore | 'new' | null>(null)
  const [schoolwork, setSchoolwork] = useState<ChoreDay | null>(null)
  const approvals = useApprovals()
  const [approvalsOpen, setApprovalsOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [editing, setEditing] = useState(false) // Edit chores mode: a tap opens a chore's editor instead of ticking it
  // The chore whose checklist is open in Get stuff done, by id in the link (#/chores?checklist=<id>) so a reload reopens it.
  const [checklistId, setChecklistId] = useHashParam('checklist')
  const checklistFor = chores.find(c => c.id === checklistId) ?? null
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [repeatDraft, setRepeatDraft] = useState<RepeatDraft | null>(null) // the library's "Make it repeat", in the chore editor
  // Kids suggest chores: off a parent's device, for the person shown (else a wall asks who first).
  const [suggestFor, setSuggestFor] = useState<string | 'who' | null>(null)
  const canSuggest = !parentDevice && !helperDevice && settings.features.chores && settings.kidChoreSuggestions
  // Kids suggest chores (grown-ups when there are no kids): a picked grown-up still gets asked who.
  const suggester = actingMember(selectedMemberId ?? focusMemberId, members, m => !m.grownUp || !members.some(x => !x.grownUp))?.id ?? null
  const [sentTick, setSentTick] = useState(0) // a new idea shows on its card straight away

  // The strip follows the day: past midnight it moves on, and a strip showing today shows the new today.
  const [today, setToday] = useState(() => dateKey(new Date()))
  useEffect(() => onDayChange(was => { setToday(dateKey(new Date())); setSelectedDate(d => rollToToday(d, was)) }), [])
  const strip = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(new Date(`${today}T00:00`), i - 4)), [today])
  const from = dateKey(strip[0]), to = dateKey(strip[strip.length - 1])
  const [dateCounts, setDateCounts] = useState<ChoreDateCount[]>([])
  const [countsLoaded, setCountsLoaded] = useState(false)
  const newestCounts = useMemo(latestOnly, [])
  const loadCounts = () => {
    if (!settings.features.chores) return
    newestCounts(api.getChoreCounts(from, to)).then(c => { setDateCounts(c); setCountsLoaded(true) }).catch(() => { /* keep known counts; never invent empty days after a failed load */ })
  }
  useEffect(loadCounts, [from, to, refreshTick, settings.features.chores])

  const key = dateKey(selectedDate)
  // Away days (#/away): who's away on the day shown, to say why their chores aren't there.
  const [away, setAway] = useState<AwayPeriod[]>([])
  useEffect(() => {
    let canceled = false
    api.getAway().then(x => { if (!canceled) setAway(x) }).catch(() => { /* say nothing */ })
    return () => { canceled = true }
  }, [refreshTick])
  const awayGroups = groupChoreAway(away, members, key, selectedMemberId)
  const everyoneAway = members.length > 0 && members.every(m => awayUntil(away, m.id, key))
  // Loading only while a new day's chores are on their way. A refresh of the same day (a sheet
  // saved, the rev moved) keeps what's on screen, so the columns don't collapse and jump back.
  const loading = loadedKey !== key
  // Keep the selected chip visible when the day changes programmatically (e.g. after adding a chore).
  useEffect(() => { document.querySelector('.date-chip.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [key])

  const keyRef = useRef(key)
  keyRef.current = key
  const load = (refreshCounts = true) => {
    if (refreshCounts) loadCounts()
    const k = key
    api.getChoresDay(k).then(c => { if (keyRef.current === k) { setChores(c); setError(false); setLoadedKey(k) } })
      .catch(() => { if (keyRef.current === k) { setError(true); setLoadedKey(k) } })
  }
  useEffect(() => load(false), [key, refreshTick])

  useEffect(() => {
    const onIdle = () => { setSelectedDate(new Date()); setEditChore(null); setSchoolwork(null); setEditing(false); setActionsOpen(false); setApprovalsOpen(false); setChecklistId(null); setLibraryOpen(false); setRepeatDraft(null); setSuggestFor(null) }
    window.addEventListener(IDLE_RESET_EVENT, onIdle)
    return () => window.removeEventListener(IDLE_RESET_EVENT, onIdle)
  }, [])

  // Parent devices: clear a person's counted play for an activity chore's day (someone opened it as
  // a kid to check something). A chore the play already completed stays done; unticking is separate.
  const editDay = editChore && editChore !== 'new' ? chores.find(c => c.id === editChore.id) : undefined
  const resetMember = parentDevice && editDay?.activity && editDay.activity.doneSeconds > 0 ? editDay.memberId ?? selectedMemberId : null
  const isToday = key === dateKey(new Date())
  const now = new Date().toTimeString().slice(0, 5) // late start times, as of this render (refreshTick re-renders)
  // Free time's hours for the line under each kid with routine mode on: Home's read, today only.
  const routineRows = useHomeRoutine(isToday && settings.features.chores ? routineHomeMembers(members, parentDevice, meMemberId, selectedMemberId, focusMemberId) : [], refreshTick)
  const freeTimeLine = (id: string, list: ChoreDay[]) => {
    const row = routineRows.find(r => r.id === id), needed = list.filter(c => c.freeTime)
    if (!isToday || !(row ? row.state.enabled : needed.length)) return null
    const { icon, text, done, total } = freeTimeProgress(needed, row ? routineHomeStatus(row.state, row.unavailable, Date.now()) : null)
    const link = wallScreen ? { href: `#/profile/${encodeURIComponent(id)}` } : freeTimeControls(parentDevice, meMemberId, id) ? { href: `#/routine?child=${encodeURIComponent(id)}`, onClick: openRoutine } : null
    const body = <>
      <span className="chore-free-time-name"><span aria-hidden="true">{icon}</span> {t('Free time')}</span>
      <span className="chore-free-time-text">{text}</span>
      {total > 0 && <span className="chore-free-time-bar" aria-hidden="true"><span style={{ width: `${(done / total) * 100}%` }} /></span>}
    </>
    return link ? <a className="chore-free-time" {...link}>{body}</a> : <div className="chore-free-time">{body}</div>
  }
  const resetTime = async (c: ChoreDay, member: string) => {
    const act = c.activity!
    const who = members.find(m => m.id === member)?.name ?? t('Someone')
    if (!await dialog.confirm({
      title: isToday
        ? t("Reset {name}'s {activity} time for today?", { name: who, activity: act.name ?? t('activity') })
        : t("Reset {name}'s {activity} time for {date}?", { name: who, activity: act.name ?? t('activity'), date: formatDate(selectedDate, DAY) }),
      body: c.completed ? t('"{title}" stays done. Untick it if it shouldn\'t count.', { title: c.title }) : t('{done} of {need} min goes back to 0.', { done: Math.floor(act.doneSeconds / 60), need: act.needSeconds / 60 }),
      confirmLabel: t('Reset time'),
    })) return
    try {
      await api.resetPlaytime(act.pluginId, member, key)
      setEditChore(null); load()
      toast(t('Time reset: {title}', { title: c.title })); announce(t('Time reset: {title}', { title: c.title }))
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not reset the time'), true) }
  }

  // "Who did it?" for an Anyone chore when the tab isn't filtered or pinned to one person.
  const [whoFor, setWhoFor] = useState<ChoreDay | null>(null)
  const householdToday = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const checklistGates = (c: ChoreDay) => (key >= householdToday || c.ongoing || c.sourceId)
    && c.checklist && c.checklist.done < c.checklist.total
  const toggle = async (c: ChoreDay, doneBy?: string | null) => {
    if (c.goalProgress?.full && !c.completed && !c.pending) return
    const ticked = c.completed || !!c.pending // a pending tick unticks like a done one
    // A kid's own device ticks only as them (the server refuses the rest). It can show everyone's
    // chores when a parent lets that kid see the whole family, so say so rather than queue a refusal.
    const kid = !parentDevice ? meMemberId : null
    if (kid && ((c.memberId && c.memberId !== kid) || (ticked && c.completedBy && c.completedBy !== kid))) {
      toast(t('This device can only do that for {name}.', { name: members.find(m => m.id === kid)?.name ?? '' }), true)
      return
    }
    if (kid && !c.memberId && doneBy === undefined) doneBy = kid
    // Unticking is deliberate: a stray tap on a done chore shouldn't quietly take points back.
    if (ticked && !await dialog.confirm({
      title: t('Mark "{title}" not done?', { title: c.title }),
      body: c.pending ? t('It goes back on the list, and the parent approval request is withdrawn.') : t('It goes back on the list, and the points it earned come off.'),
      confirmLabel: t('Mark not done'),
    })) return
    // A checklist with open items gates completion: open it here to tick off instead.
    if (!ticked && checklistGates(c)) { setChecklistId(c.id); return }
    // An Anyone chore credits the filtered (or pinned) person; otherwise ask who did it.
    // `doneBy` null = "Nobody in particular" was picked.
    const picked = !ticked && !c.memberId && doneBy === undefined ? actingMember(selectedMemberId, members, m => canDo(c, m.id)) : null
    if (!ticked && !c.memberId && doneBy === undefined) {
      if (picked) doneBy = picked.id
      else if (members.length > 0) { setWhoFor(c); return }
    }
    const creditTo = c.memberId ?? doneBy ?? undefined
    // Off a parent's device it's approved at once; otherwise the chore (or the person's default) says.
    // An activity chore whose activity is gone always waits off a parent's device (as on the server).
    const waits = !ticked && waitsForOk(c, members.find(m => m.id === creditTo), parentDevice)
    if (!c.ongoing) setChores(list => list.map(x => x.id === c.id ? { ...x, completed: !ticked && !waits, pending: waits, rejection: null, dismissed: false, completedBy: ticked ? null : creditTo ?? null, goalProgress: x.goalProgress ? updatedGoalProgress(x.goalProgress, ticked ? -(c.completed ? 1 : 0) : waits ? 0 : 1, ticked ? -(c.pending ? 1 : 0) : waits ? 1 : 0) : null } : x)) // optimistic
    // Ticked off for a past day: earns the household's late-completion share (rounded like the server).
    const late = !ticked && key < dateKey(new Date())
    const pts = late ? Math.round(c.points * settings.lateCompletionCredit / 100) : c.points
    const who = !c.memberId && creditTo ? members.find(m => m.id === creditTo)?.name : undefined
    announce(ticked ? t('{title} not done', { title: c.title })
      : waits ? (who ? t("{title} done by {name}, waiting for a parent's OK", { title: c.title, name: who }) : t("{title} done, waiting for a parent's OK", { title: c.title }))
      : (who ? tn(pts, '{title} done by {name}, {n} point', '{title} done by {name}, {n} points', { title: c.title, name: who }) : tn(pts, '{title} done, {n} point', '{title} done, {n} points', { title: c.title })) + (late ? t(', late') : ''))
    try {
      // Queued, so a tick works offline and syncs later; replays are idempotent (complete/undo for a date).
      if (ticked) await api.queueUncompleteChore(c.id, key)
      else await api.queueCompleteChore(c.id, key, creditTo)
      // Credited to the picked person without asking: say who, with a way back.
      if (picked && !c.ongoing) toast(`${waits ? t('Sent for a parent’s OK') : t('Done!')} ✓ ${picked.name}${late && !waits ? ` · ${t('+{n} (late)', { n: pts })}` : ''}`, false, { label: t('Undo'), run: () => { void api.queueUncompleteChore(c.id, key).then(() => { load(); reloadCore() }, () => toast(t('Could not undo that'), true)) } })
      else if (late && !waits) toast(t('+{n} (late)', { n: pts }))
      if (c.ongoing || c.sourceId) load()
      reloadCore()
    } catch (e) {
      if (!c.ongoing) setChores(list => list.map(x => x.id === c.id ? c : x)) // revert: the chore as it was
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
    }
  }

  // A missed day in the last week, on a parent's device: mark it not done (no points, not left) or undo
  // that, as from the Board's late list.
  const canMarkNotDone = parentDevice && key < today && key >= dateKey(addDays(new Date(`${today}T00:00`), -7))
  const markable = (c: ChoreDay) => canMarkNotDone && !c.completed && !c.pending && !c.ongoing && !c.optional && !c.repeatGoal && !c.sourceId
  const setNotDone = async (c: ChoreDay, dismissed: boolean) => {
    try {
      await api.setChoreDismissed(c.id, key, dismissed)
      const said = dismissed ? t('{title} dismissed as not done. No points awarded.', { title: c.title }) : t('{title} is back on the list.', { title: c.title })
      if (dismissed) toast(said, false, { label: t('Undo'), run: () => void setNotDone(c, false) })
      else toast(said)
      announce(said)
      load(); reloadCore()
    } catch (e) { toast(e instanceof ApiError ? e.message : dismissed ? t('Could not dismiss chore') : t('Could not restore chore'), true) }
  }

  // A checklist chore completes itself on its last tick when it knows who gets the points (its person,
  // or the person picked); an Anyone chore that would ask Who did it? waits for a tap instead.
  const checklistDone = (c: ChoreDay) => {
    const who = members.find(m => m.id === (c.memberId ?? actingMember(selectedMemberId, members, m => canDo(c, m.id))?.id))
    if (!who || c.completed || c.pending) return null
    const late = key < dateKey(new Date())
    return earnedText(late ? Math.round(c.points * settings.lateCompletionCredit / 100) : c.points, who.name, waitsForOk(c, who, parentDevice))
  }

  // #/chores?done=<id> (from the app's Chores widget): tap that chore once it's loaded, so it asks
  // "Who did it?" or opens its checklist, just like a tap here. A link can come from anywhere, so a
  // chore that would be ticked off straight away asks first. &date=YYYY-MM-DD (the Board's late
  // chores) goes to that day; without it, today.
  const [hashTick, setHashTick] = useState(0) // the app may set the link while this tab is already open
  useEffect(() => {
    const onHash = () => setHashTick(n => n + 1)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    const params = new URLSearchParams(location.hash.split('?')[1] || '')
    const id = params.get('done')
    if (!id || loading) return
    const day = params.get('date') ?? dateKey(new Date()) // the widget shows today
    if (key !== day) { setSelectedDate(new Date(`${day}T00:00`)); return }
    history.replaceState(history.state, '', '#/chores')
    const c = chores.find(x => x.id === id)
    if (!c || c.completed || c.pending) return
    const opensSheet = checklistGates(c) || (!c.memberId && !selectedMemberId && members.length > 0)
    // sure=1: "Mark done" on the chore's own timer, which already asked.
    if (opensSheet || params.get('sure') === '1') { toggle(c); return }
    const who = members.find(m => m.id === (c.memberId ?? selectedMemberId))?.name
    dialog.confirm({ title: who ? t('Mark "{title}" done for {name}?', { title: c.title, name: who }) : t('Mark "{title}" done?', { title: c.title }), confirmLabel: t('Mark done') }).then(ok => { if (ok) toggle(c) })
  }, [loading, chores, hashTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // Filtered to one person, the Anyone column leaves out "just one of them" chores they're not one of.
  const inAnyone = (c: ChoreDay) => !c.memberId && (!selectedMemberId || canDo(c, selectedMemberId))
  const columns = [...choreMemberOrder(members, wallScreen, helperDevice ? meMemberId : null), { id: '__anyone', name: t('Anyone'), color: '#C7B8A8', avatar: '🌟', pointsToday: 0, pointsWeek: 0, sort: 999 }]
  const visibleColumns = selectedMemberId
    // Anyone's chores stay beside the filtered person; only a display pinned to someone can hide them.
    ? columns.filter(m => shownMemberIds.includes(m.id) || (m.id === '__anyone' && (!focusMemberId || focusShowsShared)))
    : columns
  // Someone with nothing due gets a compact chip so the active columns can share the width.
  const hasChores = (id: string) => chores.filter(inCategory).some(c => id === '__anyone' ? inAnyone(c) : c.memberId === id)
  const idle = !loading ? visibleColumns.filter(m => !hasChores(m.id)) : []
  const active = visibleColumns.filter(m => !idle.includes(m))
  // Who's away today, marked on the leaderboard (their streak waits; Away days).
  const awayToday = new Set(members.filter(m => awayUntil(away, m.id, today)).map(m => m.id))
  const filters = categoryOptions.length > 0 && <div className="chore-category-filter">
    <PickField filter={{ count: category ? 1 : 0 }} label={t('Filters')} title={t('Chore category')} none={t('All chores')} summary={category || t('All chores')} value={[category]} onChange={values => setCategory(values[0] ?? '')}
      options={[{ value: '', label: t('All chores') }, ...categoryOptions.map(value => ({ value, label: value }))]} />
  </div>
  const leaderboard = leaderboardEnabled ? <Leaderboard away={awayToday} filters={filters} {...leaderboardState} /> : filters && <div className="chores-toolbar chores-toolbar-alone">{filters}</div>
  const rewardsShown = rewardsOn(settings)
  const fab = useFabAdd()

  return (
    <div className="content">
      {/* Scrolls the whole view as one, the day strip pinned (styles.css). */}
      <div className="chores-scroll">
      <div className="chores-header">
        <h2 className="period-label">{t('Chores')}</h2>
        <div className="meal-actions">
          {parentDevice && approvals.count > 0 && <button type="button" className="btn btn-primary" onClick={() => setApprovalsOpen(true)}>{t('{n} to approve', { n: approvals.count })}</button>}
          {!parentDevice && (meMemberId && !helperDevice) && <a className="btn btn-secondary" href="#/routine" onClick={openRoutine}>{t('Free time')}</a>}
          {canSuggest && <button type="button" className="btn btn-secondary" onClick={() => setSuggestFor(suggester ?? 'who')}>{t('Suggest a chore')}</button>}
          {parentDevice
            ? <button type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={() => setActionsOpen(true)}>{t('Actions')}</button>
            : rewardsShown && <a className="btn btn-secondary" href={selectedMemberId ? `#/rewards/${selectedMemberId}` : '#/rewards'}>{t('Rewards')}</a>}
          {parentDevice && !fab && <AddButton fab={false} add={{ label: t('Add chore'), onClick: () => setAddOpen(true) }} />}
        </div>
      </div>
      {awayGroups.length > 0 && <div className="chores-away" role="note">{awayGroups.map(group => {
        const notice = choreAwayNotice(group)
        return parentDevice
          ? <a key={group.until} className="chores-away-line" href="#/away" aria-label={notice.label}>{notice.text}</a>
          : <p key={group.until} className="chores-away-line" aria-label={notice.label}>{notice.text}</p>
      })}</div>}
      <div className="date-strip" role="group" aria-label={t('Day')}>
        {strip.map(d => {
          const day = dateKey(d)
          const live = day === key && loadedKey === key && !error
          const count = live ? countChoreDay(chores, shownMemberIds, !focusMemberId || focusShowsShared)
            : countsLoaded ? sumChoreCounts(dateCounts.filter(c => c.date === day), shownMemberIds, !focusMemberId || focusShowsShared) : null
          const summary = settings.features.chores && count ? choreCountLabel(count) : ''
          return <button key={day} className={`date-chip ${isSameDay(d, selectedDate) ? 'active' : ''}`} aria-pressed={isSameDay(d, selectedDate)} aria-label={summary ? t('{date}: {summary}', { date: formatDate(d, LONG_DAY), summary }) : formatDate(d, LONG_DAY)} onClick={() => setSelectedDate(d)}>
            <div className="wd">{formatDate(d, { weekday: 'short' })}</div>
            <div className="dn">{d.getDate()}</div>
            <div className={`date-chore-count${count?.total && !count.remaining ? ' date-chores-done' : ''}`} aria-hidden="true">
              {settings.features.chores && count && count.total > 0 && (count.remaining > 0 ? <>{count.pending > 0 && <span>⏳ </span>}{t('{n} left', { n: count.remaining })}</> : count.dismissed === count.total ? t('Not done') : <>✓ {t('Done')}</>)}
            </div>
          </button>
        })}
      </div>

      {!parentDevice && <SuggestionCards key={sentTick} memberId={suggester} />}

      <TogetherCard refreshTick={refreshTick} />
      {leaderboard}

      {editing && (
        <div className="edit-mode-bar chores-edit-bar" role="status">
          <span>{t('Tap a chore to edit it.')} {t('Drag chores or use Up and Down to put them in order.')}</span>
          <button type="button" className="btn btn-primary" onClick={() => setEditing(false)}>{t('Done')}</button>
        </div>
      )}

      {error ? (
        <div className="state-card">{t("Couldn't load chores.")}</div>
      ) : !loading && !chores.some(inCategory) ? (
        <div className="empty-card chores-empty"><span className="emoji">✨</span>{isPhone && everyoneAway ? t("Everyone’s away: chores wait until you’re back.") : category ? t('No chores in this category for this day.') : t('No chores for this day.')}</div>
      ) : (
        <div className="chore-columns" style={{ ['--chore-tracks' as string]: Math.max(1, active.length) }}>
          {active.map(col => {
            const standing = standings.get(col.id)
            const columnChores = chores.filter(c => inCategory(c) && (col.id === '__anyone' ? inAnyone(c) : c.memberId === col.id))
            const list = editing ? [...columnChores].sort((a, b) => a.sort - b.sort) : choreOrder(columnChores)
            const required = list.filter(c => !c.ongoing && !c.optional)
            const done = required.filter(c => c.completed || c.goalProgress?.full).length
            const pct = required.length ? done / required.length : 0
            return (
              <div key={col.id} className="chore-column">
                <div className={`chore-col-head${rewardsShown ? ' chore-col-head-rewards' : ''}`}>
                  <ProgressRing pct={pct} m={col} label={t('{name}: {done} of {total} done', { name: col.name, done, total: required.length })} />
                  <h3 className="chore-col-name" style={{ margin: 0 }}>{col.name}</h3>
                  <div className="chore-col-pts">{col.id === '__anyone' ? t('{n} pts given out', { n: pointsGivenOut(list) }) : isToday ? t('{n} pts today', { n: pointsEarned(chores, col.id) }) : t('{n} pts', { n: pointsEarned(chores, col.id) })}</div>
                  {rewardsShown && col.id !== '__anyone' && 'balance' in col && !('helper' in col && col.helper) && (
                    <a className="chore-col-spend" href={`#/rewards/${col.id}`} aria-label={t('{name} has {n} points to spend. See rewards', { name: col.name, n: col.balance })}>⭐ {t('{n} to spend', { n: col.balance })}</a>
                  )}
                  {standing && <div className="chore-col-standing">
                    {tm(LB_PERIOD_LABEL[leaderboardState.standingsPeriod])} · {t('{n} pts', { n: standing.points })}
                    {standing.points > 0 && <strong> #{standing.rank}</strong>}
                  </div>}
                </div>
                {freeTimeLine(col.id, list)}
                {choreSections(list).map(section => <Fragment key={section.key}>
                  {section.heading && <h4 className="chore-section-head">{section.key === 'freeTime' && <span aria-hidden="true">🔒 </span>}{tm(SECTION_HEADING[section.key])}</h4>}
                  {schoolworkGroups(section.chores).map(group => {
                  const movable = group.chores.filter(c => !c.sourceId)
                  return <Fragment key={group.schoolwork ? 'schoolwork' : 'chores'}>{group.chores.map((c, row) => {
                    const index = movable.findIndex(x => x.id === c.id)
                    const canOrder = editing && parentDevice && !c.sourceId
                    return <div key={c.id} className="chore-entry" draggable={canOrder && !ordering}
                      onDragStart={e => { draggedChore.current = c.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id) }}
                      onDragEnd={() => { draggedChore.current = null }}
                      onDragOver={e => { if (canOrder && draggedChore.current && movable.some(x => x.id === draggedChore.current)) e.preventDefault() }}
                      onDrop={e => { e.preventDefault(); const from = draggedChore.current; draggedChore.current = null; if (canOrder && from) void reorder(columnChores, from, c.id) }}>
                      {(!group.schoolwork || row === 0) && choreCategory(c) && <span className="chore-category-name">{choreCategory(c)}</span>}
                      <ChoreCard chore={c} editing={editing && parentDevice && !c.sourceId} late={!c.ongoing && !c.optional && isToday && isLate(c.dueTime, now)} onToggle={() => toggle(c)} onEdit={() => { if (parentDevice && !c.sourceId) { if (c.schoolKind) setSchoolwork(c); else setEditChore(c) } }}
                        onNotDone={markable(c) ? () => void setNotDone(c, !c.dismissed) : undefined} />
                      {canOrder && <div className="chore-order-actions">
                        <button className="btn btn-secondary" disabled={ordering || index === 0} aria-label={t('Move {title} up', { title: c.title })} onClick={() => void reorder(columnChores, c.id, movable[index - 1].id)}>↑<span className="chore-order-word"> {t('Up')}</span></button>
                        <button className="btn btn-secondary" disabled={ordering || index === movable.length - 1} aria-label={t('Move {title} down', { title: c.title })} onClick={() => void reorder(columnChores, c.id, movable[index + 1].id)}>↓<span className="chore-order-word"> {t('Down')}</span></button>
                      </div>}
                    </div>
                  })}</Fragment>
                  })}
                </Fragment>)}
              </div>
            )
          })}
          {idle.length > 0 && (
            <ul className="chores-idle" aria-label={t('Nothing due')}>
              {idle.map(m => (
                <li key={m.id} className="chores-idle-item">
                  <Face m={m} className="chores-idle-avatar" aria-hidden="true" />
                  <span><span className="chores-idle-name">{m.name}</span> · {t('nothing due')}</span>
                  {rewardsShown && m.id !== '__anyone' && 'balance' in m && !('helper' in m && m.helper) && (
                    <a className="chore-col-spend" href={`#/rewards/${m.id}`} aria-label={t('{name} has {n} points to spend. See rewards', { name: m.name, n: m.balance })}>⭐ {t('{n} to spend', { n: m.balance })}</a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      </div>

      {parentDevice && <ApprovalSheet queue={approvals} onClose={() => setApprovalsOpen(false)} onChanged={load} open={approvalsOpen} />}
      {actionsOpen && parentDevice && <Sheet title={t('Chore actions')} onClose={() => setActionsOpen(false)}>
        <div className="sheet-links">
          {parentDevice && <a className="sheet-link" href="#/routine" onClick={e => { setActionsOpen(false); openRoutine(e) }}><span className="pick-lead" aria-hidden="true">⏳</span><span>{t('Free time')}</span><ChevronRight /></a>}
          {parentDevice && <GivePoints memberId={selectedMemberId} className="sheet-link" label={t('Give points')}><span className="pick-lead" aria-hidden="true">⭐</span><span>{t('Give points')}</span><ChevronRight /></GivePoints>}
          {parentDevice && <button type="button" className="sheet-link" aria-pressed={editing} onClick={() => { setActionsOpen(false); setEditing(e => !e) }}><span className="pick-lead" aria-hidden="true">✏️</span><span>{editing ? t('Finish editing') : t('Edit chores')}</span><ChevronRight /></button>}
          {parentDevice && <button type="button" className="sheet-link" onClick={() => { setActionsOpen(false); setLibraryOpen(true) }}><span className="pick-lead" aria-hidden="true">🧰</span><span>{t('Library')}</span><ChevronRight /></button>}
          {parentDevice && <a className="sheet-link" href="#/away" onClick={() => setActionsOpen(false)}><span className="pick-lead" aria-hidden="true">✈️</span><span>{t('Away days')}</span><ChevronRight /></a>}
          {rewardsShown && <a className="sheet-link" href={selectedMemberId ? `#/rewards/${selectedMemberId}` : '#/rewards'} onClick={() => setActionsOpen(false)}><span className="pick-lead" aria-hidden="true">🎁</span><span>{t('Rewards')}</span><ChevronRight /></a>}
        </div>
      </Sheet>}

      {parentDevice && schoolwork && <Suspense fallback={<Sheet title={t('Change schoolwork')} onClose={() => setSchoolwork(null)}><div aria-busy="true" /></Sheet>}>
        <SchoolworkEditor work={schoolwork} onClose={() => { setSchoolwork(null); load() }} />
      </Suspense>}

      {parentDevice && fab && <AddButton fab add={{ label: t('Add chore'), onClick: () => setAddOpen(true) }} />}

      {addOpen && parentDevice && <Sheet title={t('Add chore')} onClose={() => setAddOpen(false)}>
        <div className="sheet-links">
          <button type="button" className="sheet-link" onClick={() => { setAddOpen(false); setEditChore('new') }}><PlusIcon /><span>{t('New chore')}</span><ChevronRight /></button>
          <button type="button" className="sheet-link" onClick={() => { setAddOpen(false); setLibraryOpen(true) }}><span className="pick-lead" aria-hidden="true">🧰</span><span>{t('From the library')}</span><ChevronRight /></button>
          <a className="sheet-link" href="#/away" onClick={() => setAddOpen(false)}><span className="pick-lead" aria-hidden="true">✈️</span><span>{t('Plan time away')}</span><ChevronRight /></a>
        </div>
      </Sheet>}

      {suggestFor === 'who' && (
        <Sheet title={t('Who has an idea?')} onClose={() => setSuggestFor(null)}>
          <div className="who-grid">
            {(members.some(m => !m.grownUp) ? members.filter(m => !m.grownUp) : members).map(m => (
              <button key={m.id} className="who-btn" onClick={() => setSuggestFor(m.id)}>
                <Face m={m} className="who-avatar" aria-hidden="true" />
                {m.name}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {suggestFor && suggestFor !== 'who' && <SuggestChoreSheet memberId={suggestFor} onClose={() => setSuggestFor(null)} onSent={() => { setSuggestFor(null); setSentTick(t => t + 1) }} />}
      {whoFor && (
        <ChoreCreditPicker chore={whoFor} members={members.filter(m => canDo(whoFor, m.id))}
          onClose={() => setWhoFor(null)}
          onPick={memberId => { setWhoFor(null); void toggle(whoFor, memberId) }}
          onNobody={() => { setWhoFor(null); void toggle(whoFor, null) }} />
      )}
      {/* A chore's checklist opens straight into Get stuff done; all ticked, it completes the chore here. */}
      {checklistFor?.checklist && (
        <GetStuffDone listId={checklistFor.checklist.listId} onClose={() => { setChecklistId(null); load() }}
          chore={{ memberId: checklistFor.memberId, title: checklistFor.title, points: checklistFor.points, done: checklistDone(checklistFor), onComplete: () => { const c = checklistFor; void toggle({ ...c, checklist: null }) } }} />
      )}
      {libraryOpen && parentDevice && (
        <ChoreLibrarySheet onClose={() => setLibraryOpen(false)}
          onAssigned={date => { if (date !== key) setSelectedDate(new Date(`${date}T00:00:00`)); load(); reloadCore() }}
          onRepeat={d => { setLibraryOpen(false); setRepeatDraft(d) }} />
      )}
      {(editChore || repeatDraft) && (
        <ChoreEditSheet
          chore={editChore && editChore !== 'new' ? editChore : null}
          draft={repeatDraft}
          resetTime={resetMember && editDay ? { label: isToday ? t("Reset today's time…") : t("Reset this day's time…"), run: () => void resetTime(editDay, resetMember) } : undefined}
          onClose={() => { setEditChore(null); setRepeatDraft(null) }}
          onSaved={first => {
            setEditChore(null); setRepeatDraft(null)
            // A new chore that isn't scheduled for the day on screen would otherwise vanish on save.
            if (first && !isSameDay(first, selectedDate)) { setSelectedDate(first); toast(t('Added — first on {date}', { date: formatDate(first, DAY) })) }
            load(); reloadCore()
          }}
        />
      )}
    </div>
  )
}

/** Add or edit a chore. `draft` (the library's "Make it repeat") fills a new chore from a library
 * item, repeating at its "about every" interval from the picked day. */
function ChoreEditSheet({ chore, draft, resetTime, onClose, onSaved }: { chore: Chore | null; draft?: RepeatDraft | null; resetTime?: { label: string; run: () => void }; onClose: () => void; onSaved: (firstDate?: Date) => void }) {
  const dialog = useDialog()
  const { members, pets, toast, settings } = useApp()
  const [repeatGoal, setRepeatGoal] = useState<ChoreGoal | null>(chore?.repeatGoal ?? null)
  const from = draft?.item
  const draftRrule = from ? intervalRrule(from.everyN, from.everyUnit) : null
  const storedRrule = chore ? chore.rrule : draftRrule // sent back as-is unless the schedule is edited
  const [petIds, setPetIds] = useState<string[]>(chore?.petIds ?? [])
  const [title, setTitle] = useState(chore?.title ?? from?.title ?? '')
  const [category, setCategory] = useState(chore?.category ?? '')
  const [categories, setCategories] = useState<string[]>([])
  const [ongoing, setOngoing] = useState(!!chore?.ongoing)
  useEffect(() => { api.getChores().then(all => setCategories([...new Set(all.map(c => c.category).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b)))).catch(() => {}) }, [])
  const [emoji, setEmoji] = useState(chore?.emoji ?? from?.emoji ?? MEMBER_EMOJI[0])
  const [points, setPoints] = useState(chore?.points ?? from?.points ?? 5)
  // Who it's for: [] is Anyone; several people each get their own linked copy (chore.groupId).
  const startMember = chore ? chore.memberId : null
  const [memberIds, setMemberIds] = useState<string[]>(draft?.memberIds ?? chore?.eligibleMemberIds ?? (startMember ? [startMember] : []))
  const [oneOf, setOneOf] = useState(!!chore?.eligibleMemberIds || !!draft?.oneOf) // several people: one shared chore, not a copy each
  const [groupLoaded, setGroupLoaded] = useState(!chore?.groupId) // saving sets the whole group, so wait for it
  useEffect(() => {
    const groupId = chore?.groupId
    if (!groupId) return
    api.getChores().then(all => { setMemberIds(all.filter(c => c.groupId === groupId && c.memberId).map(c => c.memberId as string)); setGroupLoaded(true) })
      .catch(() => toast(t('Could not load who this chore is for'), true))
  }, [chore?.groupId]) // eslint-disable-line react-hooks/exhaustive-deps -- toast is a new function each render
  const toggleMember = (id: string) => setMemberIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const [listId, setListId] = useState<string | null>(chore?.listId ?? from?.listId ?? null)
  const [lists, setLists] = useState<List[]>([])
  useEffect(() => { api.getLists().then(setLists).catch(() => { /* picker just stays empty */ }) }, [])
  const [pluginId, setPluginId] = useState<string | null>(chore?.pluginId ?? null)
  const [minutes, setMinutes] = useState(chore?.pluginMinutes ?? 5)
  const [needsApproval, setNeedsApproval] = useState<boolean | null>(chore?.needsApproval ?? from?.needsApproval ?? null)
  const [approveTimedPlay, setApproveTimedPlay] = useState(!!chore?.approveTimedPlay)
  // "Only required on school days": offered while School is on and a chosen person is a kid in School.
  const [schoolDaysOnly, setSchoolDaysOnly] = useState(!!chore?.schoolDaysOnly)
  const [schoolKids, setSchoolKids] = useState<string[]>([])
  useEffect(() => { if (settings.features.school) api.getSchoolKids().then(kids => setSchoolKids(kids.map(k => k.memberId))).catch(() => { /* not offered */ }) }, [settings.features.school])
  const [timerMinutes, setTimerMinutes] = useState<number | null>(chore?.timerMinutes ?? null)
  const [startTime, setStartTime] = useState(chore?.dueTime && /^\d{2}:\d{2}$/.test(chore.dueTime) ? chore.dueTime : '') // an older free-text one isn't kept
  const [plugins, setPlugins] = useState<Plugin[]>([])
  useEffect(() => { api.getPlugins().then(setPlugins).catch(() => { /* no activities to offer */ }) }, [])
  // The family's activities that are on, plus the linked one even if it's off (so saving keeps it).
  const activities = plugins.filter(p => p.enabled || p.id === pluginId)
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [dueDate, setDueDate] = useState(chore ? chore.dueDate ?? '' : draft?.date ?? today)
  const [sched, setSched] = useState(() => {
    const f = rruleToForm(storedRrule)
    return chore || draft ? f : { ...f, weekStart: settings.weekStart, days: [new Date(`${today}T12:00:00`).getDay()] } // new chore: preselect today, the day it anchors on
  })
  const [schedTouched, setSchedTouched] = useState(false) // untouched = send the stored rrule back as-is (keeps custom rules)
  const editSched = (patch: Partial<ScheduleForm>) => { setSched(s => ({ ...s, ...patch, custom: false })); setSchedTouched(true) }
  const scheduleValid = ongoing || validSchedule(sched, dueDate) && (!repeatGoal || !!dueDate && validGoal(repeatGoal))
  const assignee = memberIds.length === 1 ? members.find(m => m.id === memberIds[0]) : undefined
  const defaultApproval = !!assignee?.needsApproval
  const schoolDaysOffered = !!settings.features.school && !ongoing && !repeatGoal && memberIds.some(id => schoolKids.includes(id))

  const submit = async () => {
    if (!title.trim() || !isSingleEmoji(emoji) || !scheduleValid || !groupLoaded) return
    const schedule = scheduleBody({ rrule: storedRrule, dueDate: chore?.dueDate ?? draft?.date ?? today }, sched, schedTouched || (!chore && !draft), dueDate)
    const body = { petIds, title: title.trim(), emoji, points, memberIds: ongoing ? [] : memberIds, oneOf: !ongoing && oneOf && memberIds.length > 1, ...schedule, ...(ongoing ? { rrule: null, dueDate: dueDate || today } : {}), ongoing, category: category.trim() || null, repeatGoal: ongoing ? null : repeatGoal, listId, pluginId: ongoing ? null : pluginId, ...(!ongoing && pluginId ? { pluginMinutes: Math.min(60, Math.max(1, minutes)) } : {}), needsApproval, approveTimedPlay: !!pluginId && approveTimedPlay, timerMinutes: pluginId ? null : timerMinutes, dueTime: startTime || null, schoolDaysOnly: settings.features.school ? schoolDaysOffered && schoolDaysOnly : !!chore?.schoolDaysOnly, ...(from ? { libraryId: from.id } : {}) }
    try {
      if (chore) await api.updateChore(chore.id, body)
      else await api.createChore(body)
      const first = scheduleDates(schedule.rrule, dueDate || today, schedule.rrule && dueDate < today ? today : dueDate || today, 1)[0]
      onSaved(chore || !first ? undefined : new Date(`${first}T12:00:00`))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not save chore'), true)
    }
  }
  const saveToLibrary = async () => {
    if (!chore) return
    try { await api.createLibraryChore({ fromChoreId: chore.id }); toast(t('Saved to the library: {title}', { title: chore.title })) } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save it to the library'), true) }
  }
  const del = async () => {
    if (!chore) return
    if (!await dialog.confirm({ title: t('Delete “{title}”?', { title: chore.title }), body: chore.groupId ? t('It leaves the list for everyone it is for. Points already earned from it stay.') : t('It leaves the list. Points already earned from it stay.'), confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteChore(chore.id); onSaved() } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not delete chore'), true) }
  }

  return (
    <Sheet title={chore ? t('Edit chore') : draft ? t('Make it repeat') : t('New chore')} onClose={onClose} dirty="auto"
      actions={
        <>

          <button className="btn btn-primary" onClick={submit} disabled={!title.trim() || !isSingleEmoji(emoji) || !scheduleValid || !groupLoaded}>{chore ? t('Save') : t('Add chore')}</button>
        </>
      }>
      <div className="field">
        <label htmlFor="chore-title">{t('Title')}</label>
        <input id="chore-title" type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder={t('Chore title')} autoComplete="off" autoFocus={!chore} />
      </div>
      <div className="field">
        <label>{t('Emoji')}</label>
        <div className="emoji-swatch-row">
          {['🛏️', '🐕', '🗑️', '🪴', '🧹', '🍽️', '🧺', '📚', '🧼', '🚿'].map(e => (
            <button key={e} className={`emoji-swatch ${emoji === e ? 'active' : ''}`} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>
          ))}
        </div>
        <AnyEmojiField value={emoji} onChange={setEmoji} />
      </div>
      <div className="field">
        <label>{t('Points')}</label>
        <PointsStepper value={points} max={1000} onChange={setPoints} label={t('Points')} />
      </div>
      <div className="field">
        <label htmlFor="chore-category">{t('Category (optional)')}</label>
        {categories.length > 0 && <PickField label={t('Chore category')} value={category ? [category] : []} onChange={values => setCategory(values[0] ?? '')}
          options={[{ value: '', label: t('None') }, ...[...new Set([...categories, ...(category ? [category] : [])])].map(value => ({ value, label: value }))]} />}
        <input id="chore-category" value={category} maxLength={80} onChange={e => setCategory(e.target.value)} placeholder={t('Kitchen, garden…')} />
        <p className="field-hint">{t('Use the same name to keep shared chores together.')}</p>
      </div>
      <div className="field">
        <label htmlFor="chore-ongoing">{t('Completion')}</label>
        <Choose hideLabel label={t('Completion')} id="chore-ongoing" value={ongoing ? 'ongoing' : 'once'} onChange={next => { const on = next === 'ongoing'; setOngoing(on); if (on) { setMemberIds([]); setPluginId(null); setRepeatGoal(null) } }}
          options={[
            { value: 'once', label: t('Once each time it is due') },
            { value: 'ongoing', label: t('Keep available for anyone') },
          ]} />
        {ongoing && <p className="field-hint">{t('Anyone can do it as often as needed. Each tick earns points and stays in the history. This optional chore does not count toward daily progress or become late.')}</p>}
      </div>
      {pets.length > 0 && <PetSubjects pets={pets} value={petIds} onChange={setPetIds} />}
      {!ongoing && <div className="field">
        <label id="chore-assign">{t('Assign to')}</label>
        <div className="chip-row" role="group" aria-labelledby="chore-assign" aria-describedby="chore-assign-hint">
          <button className={`chip ${memberIds.length === 0 ? 'active' : ''}`} aria-pressed={memberIds.length === 0} onClick={() => setMemberIds([])}>🌟 {t('Anyone')}</button>
          {members.map(m => (
            <button key={m.id} className={`chip ${memberIds.includes(m.id) ? 'active' : ''}`} aria-pressed={memberIds.includes(m.id)} style={{ ['--chip-color' as string]: m.color }} onClick={() => toggleMember(m.id)}><ChipFace m={m} /> {m.name}</button>
          ))}
        </div>
        {memberIds.length > 1 && <Choose hideLabel label={t('How many of them do it')} value={oneOf ? 'one' : 'each'} onChange={next => setOneOf(next === 'one')} style={{ marginTop: 8 }}
          options={[
            { value: 'each', label: t('Each of them does it') },
            { value: 'one', label: t('Just one of them does it') },
          ]} />}
        <p className="field-hint" id="chore-assign-hint">{memberIds.length > 1
          ? oneOf ? t('The first of them to tick it off gets the points, and it is done for all of them.') : t('Each person ticks it off on their own and gets the points. Changes apply to all of them.')
          : memberIds.length === 0 ? t('Whoever does it first gets the points. Pick several people to give each of them their own.') : t('Pick more people to give each of them their own.')}</p>
      </div>}
      {ongoing && <div className="field"><label htmlFor="chore-available-from">{t('Starts')}</label><input id="chore-available-from" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></div>}
      {!ongoing && <ChoreScheduleFields value={sched} goal={repeatGoal} onGoal={setRepeatGoal} start={dueDate} today={today} onChange={editSched} onStart={setDueDate} />}
      {schoolDaysOffered && <div className="field">
        <Switch checked={schoolDaysOnly} onChange={() => setSchoolDaysOnly(v => !v)} label={t('Only required on school days')} hint={t("On weekends, days off and in summer it still shows, but it's optional.")} id="chore-school-days" />
      </div>}
      <details className="settings-disclosure" open={!!chore && !!(listId || pluginId || startTime || timerMinutes || needsApproval !== null) || undefined}>
        <summary>{t('More options')}</summary>
        {settings.features.lists && <div className="field">
          <label htmlFor="chore-checklist">{t('Checklist (optional)')}</label>
          <Choose hideLabel label={t('Checklist (optional)')} id="chore-checklist" value={listId ?? ''} onChange={next => setListId(next || null)} sheet
            options={[
              { value: '', label: t('None') },
              ...lists.filter(l => !l.archived || l.id === listId).map(l => ({ value: l.id, label: `${l.emoji ? `${l.emoji} ` : ''}${l.name}${l.kind === 'reusable' ? '' : ` (${t(l.purpose === 'pantry' ? 'pantry' : l.kind === 'todo' ? 'todo' : 'shopping')})`}` })),
            ]} />
          <p className="field-hint">{t('Every item on the list has to be ticked before this chore can be completed. A reusable list resets once it is.')}</p>
        </div>}
        {!ongoing && (activities.length > 0 || pluginId) && (
          <div className="field">
            <label htmlFor="chore-activity">{t('Do an activity (optional)')}</label>
            <Choose hideLabel label={t('Do an activity (optional)')} id="chore-activity" value={pluginId ?? ''} onChange={next => setPluginId(next || null)} sheet
              options={[
                { value: '', label: t('None') },
                ...activities.map(p => ({ value: p.id, label: `${p.emoji} ${p.enabled ? p.name : t('{name} (off)', { name: p.name })}` })),
                ...(pluginId && !activities.some(p => p.id === pluginId) ? [{ value: pluginId, label: t('Activity not available') }] : []),
              ]} />
            {pluginId && (
              <div className="chore-minutes">
                <label htmlFor="chore-minutes">{t('Minutes')}</label>
                <input id="chore-minutes" type="number" inputMode="numeric" min={1} max={60} value={minutes}
                  onChange={e => setMinutes(Math.min(60, Number(e.target.value.replace(/\D/g, '')) || 0))} onBlur={() => setMinutes(m => Math.max(1, m))} />
              </div>
            )}
            <p className="field-hint">{t("Playing it in Kinwall counts: once the day's active play reaches the minutes, the chore completes itself. It can still be ticked by hand.")}</p>
            {pluginId && (
              <Switch checked={approveTimedPlay} onChange={() => setApproveTimedPlay(v => !v)} label={t("Needs a parent's OK even for timed play")} id="chore-approve-play-label" />
            )}
          </div>
        )}
        <div className="field">
          <label htmlFor="chore-start">{t('Start time (optional)')}</label>
          <div className="timer-custom-row">
            <input id="chore-start" type="time" value={startTime} aria-describedby="chore-start-hint" onChange={e => setStartTime(e.target.value)} />
            {startTime && <button type="button" className="btn btn-secondary" onClick={() => setStartTime('')}>{t('No start time')}</button>}
          </div>
          <p className="field-hint" id="chore-start-hint">{t("When it should start, every day it's due. It shows on Today on the Board.")}</p>
        </div>
        {!pluginId && <div className="field">
          <label htmlFor="chore-timer">{t('Timer (optional)')}</label>
          <Choose hideLabel label={t('Timer (optional)')} id="chore-timer" value={timerMinutes ?? ''} onChange={next => setTimerMinutes(next === '' ? null : next)}
            options={[
              { value: '', label: t('None') },
              ...[...new Set([5, 10, 15, 20, 25, 30, 45, 60, 90, 120, ...(timerMinutes ? [timerMinutes] : [])])].sort((a, b) => a - b).map(m => ({ value: m, label: durationLabel(m) })),
            ]} />
          <p className="field-hint">{t('Tap the chore to start a timer this long. When it rings, it offers to mark the chore done.')}</p>
        </div>}
        <div className="field">
          <label htmlFor="chore-approval">{t("Needs a parent's OK")}</label>
          <Choose hideLabel label={t("Needs a parent's OK")} id="chore-approval" value={needsApproval === null ? 'default' : needsApproval ? 'yes' : 'no'} onChange={next => setNeedsApproval(next === 'default' ? null : next === 'yes')}
            options={[
              { value: 'default', label: assignee ? (defaultApproval ? t('Default (yes)') : t('Default (no)')) : t('Default') },
              { value: 'yes', label: t('Yes') },
              { value: 'no', label: t('No') },
            ]} />
          <p className="field-hint">{t("Ticks from wall screens and kids' devices wait for a parent to approve before the points count.")} {assignee
            ? (pluginId ? t("Default follows {name}'s setting in Settings → Family; timed play approves itself unless the switch above is on.", { name: assignee.name }) : t("Default follows {name}'s setting in Settings → Family.", { name: assignee.name }))
            : (pluginId ? t('Default follows the setting of whoever does it in Settings → Family; timed play approves itself unless the switch above is on.') : t('Default follows the setting of whoever does it in Settings → Family.'))}</p>
        </div>
      </details>

    {chore && <div className="sheet-danger-zone choice-actions" role="group" aria-label={t('Chore actions')}>
      {!chore.libraryId && <button type="button" className="btn btn-secondary" onClick={() => { void saveToLibrary(); }}>{t('Save to library')}</button>}
      {resetTime && <button type="button" className="btn btn-secondary" onClick={() => { resetTime?.run() }}>{resetTime.label}</button>}
      <button type="button" className="link-btn link-danger" onClick={() => { void del(); }}>{t('Delete chore…')}</button>
    </div>}
  </Sheet>
  )
}
