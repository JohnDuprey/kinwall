import { EventFollow } from './EventFollow.tsx'
import { AnnouncementsButton } from './FamilyAnnouncements.tsx'
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, startOfDay, startOfMonth, startOfWeek } from 'date-fns'
import { Choose } from './PickField.tsx'
import { useApp } from './AppContext.tsx'
import { api, ApiError, MOCK, stripHtmlToText } from './api.ts'
import { linkAnswer } from './mealLink.ts'
import type { CalendarEntry, Category, EventInstance, List, ListItem } from './types.ts'
import { REMINDER_OPTIONS, reminderLabel, trackerKinds } from './types.ts'
import { allDayLastDay, dateKey, minutesSinceMidnight, zonedDayKey } from './date.ts'
import { formatTime } from './timeFormat.ts'
import { inkFor } from './color.ts'
import Sheet from './Sheet.tsx'
import { CalendarIcon, CheckIcon, ChevronDown, ChevronLeft, ChevronRight, DayViewIcon, EyeIcon, ListIcon, ThreeDayViewIcon, EyeOffIcon, FilterIcon, SlidersIcon, LocationIcon, PlusIcon, RepeatIcon, EditIcon } from './icons.tsx'
import { hideLikeThis, NO_FILTER, type CalendarFilter } from './calendarFilter.ts'
import { IDLE_RESET_EVENT } from './App.tsx'
import { SHORT_LANDSCAPE, SHORT_TABLET, useIsPhone, useMediaQuery, useScreenK } from './useIsPhone.ts'
import { castScale } from './cast.ts'
import { Switch, announce, filterSortLabel, LoadError, pressable, Segmented, useRovingGrid } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { effectiveDensity, useDeviceAppearance } from './useTheme.ts'
import { NowNextCard, TransitionWarnings } from './NowNext.tsx'
import { warningTimes } from './transitions.ts'
import NotesThread, { Linkified } from './NotesThread.tsx'
import { EventOrders } from './MealQuickSheet.tsx'
import { mealEventStatus } from './meal-date.ts'
import Board from './Board.tsx'
import { LayoutChips } from './BoardEditor.tsx'
import SnapshotSheet from './Snapshot.tsx'
import { hashPath, hashQuery } from './hashQuery.ts'
import { eventDraft, outingExtras, type OutingExtras } from './eventDraft.ts'
import { addMinutes, endAfterStartMove } from './eventEnd.ts'
import { PollSheet, PollsButton } from './Polls.tsx'
import { EventOuting, OutingsButton } from './Outings.tsx'
import { EventTrip, useTripLinks } from './tripLinks.tsx'
import { legMatchesEvent, withoutTripLine } from './eventTrip.ts'
import { LEG_EMOJI } from './trips.ts'
import { EventVillageSection, messagesLink, useEventVillage } from './Village.tsx'
import { EventHealthVisit } from './Trackers.tsx'
import { PriorityBadge } from './PriorityBadge.tsx'
import { isSingleEmoji } from './emoji.ts'
import { calendarGoal } from './tempCheck.ts'
import { leadBy, leadIcon, leadOf, leadText } from './leadTime.ts'
import { allDayBarTimes, allDayEventRange, dedupeEvents, eventTimeOnDate, eventPeople, gridTop, hourPx, isAllDayOnDate, isLongTimed, isTimedOnDate, layoutAllDayRow, layoutDay, compactTimedGroups, type AllDayBar, newEventDay, newEventStart, repeatChoice, repeatRule, timedEventRange, wallHourPx, type RepeatChoice } from './dayLayout.ts'
import NewscastView from './Newscast.tsx'
import { CALENDAR_VIEWS, HOME_VIEWS, dayOrigin, isCalendarView, isHomeView, lastCalendarView, linkedCalendarView, monthDayLabel, rememberCalendarView, viewHint, viewLabel, type CalendarView, type ViewMode } from './calendarViews.ts'
import { onDayChange, onMinute, rollToToday } from './minuteTick.ts'
import { DAY, LONG_DAY, dateRange, formatDate, intlLocale, t, tc, tm, tn } from './i18n.ts'
import { InlineFaces, ChipFace } from './Face'
import { showsFor } from './family.ts'
import MiniMonth from './MiniMonth.tsx'
import { monthGridDays } from './monthGrid.ts'
import { HelperChips } from './MemberPicker.tsx'

const WeeklyPlanner = lazy(() => import('./WeeklyPlanner.tsx'))

const PHONE_WEEK_DAYS = 3
const NEW_LOCAL_CALENDAR = '__new_local'
const CATEGORY_FILTER_KEY = 'kinwall.categoryFilter'
const NO_CATEGORY = '__none'
const TASK_LIST_KEY = 'kinwall.taskList' // list the event sheet's "Add to-do…" last used

/** Row height for the density actually applied on this device (household, device override, low-stim). */
function useHourPx() {
  const { settings, parentPhone } = useApp()
  const device = useDeviceAppearance()
  const screenK = useScreenK(!!device.cast)
  return hourPx(effectiveDensity(settings, device, parentPhone), useMediaQuery(SHORT_LANDSCAPE), useMediaQuery(SHORT_TABLET), device.cast ? castScale(window.innerHeight) : 0, screenK)
}

/** Current minute-of-day in `tz`, refreshed every minute (for the now-line + auto-scroll). */
function useNowMinutes(tz: string) {
  const [minutes, setMinutes] = useState(() => minutesSinceMidnight(new Date().toISOString(), tz))
  useEffect(() => {
    setMinutes(minutesSinceMidnight(new Date().toISOString(), tz))
    return onMinute(() => setMinutes(minutesSinceMidnight(new Date().toISOString(), tz)))
  }, [tz])
  return minutes
}

/** Scrolls a time-grid to where it opens (dayLayout.ts gridTop): 7 AM, or near now on today.
 * `space`: the grid's height under its sticky head. */
function useGridAutoScroll(scrollRef: React.RefObject<HTMLDivElement | null>, nowMinutes: number, isToday: boolean, dep: unknown, hourPx: number, space: number) {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    // A little above the hour, so its label isn't under the day headers.
    el.scrollTop = Math.max(0, gridTop(nowMinutes / 60, (space || el.clientHeight) / hourPx, isToday) * hourPx - 10)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isToday, dep, hourPx, space])
}

function useSwipe(onLeft: () => void, onRight: () => void) {
  const startX = useRef<number | null>(null)
  const startY = useRef<number | null>(null)
  return {
    onPointerDown: (e: React.PointerEvent) => { startX.current = e.clientX; startY.current = e.clientY },
    onPointerUp: (e: React.PointerEvent) => {
      if (startX.current === null || startY.current === null) return
      const dx = e.clientX - startX.current
      const dy = e.clientY - startY.current
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { dx < 0 ? onLeft() : onRight() }
      startX.current = null; startY.current = null
    },
  }
}

/** The link this place handles its own query on: Home is #/home (or no link at all), Calendar #/calendar/…. */
const isHere = (home: boolean) => home ? /^#?\/?(home)?(\?|$)/.test(location.hash) : /^#\/calendar(\/|\?|$)/.test(location.hash)
/** Takes a handled link's query away, so a reload doesn't run it again. */
const clearQuery = () => history.replaceState(history.state, '', hashPath(location.hash) || '#/home')

/** Home (`place` home: the Board and Newscast) and Calendar (Day, Week, Month and Schedule): one
 * screen in two places, mounted apart (App.tsx keys them), so leaving Calendar forgets its day,
 * Back and Show hidden. */
export default function CalendarView({ place }: { place: 'home' | 'calendar' }) {
  const dialog = useDialog()
  const { settings, members, categories, selectedMemberId, setSelectedMemberId, focusMemberId, focusShowsShared, shownMemberIds, helperDevice, meMemberId, parentDevice, toast, reloadCore, refreshTick } = useApp()
  const device = useDeviceAppearance()
  const isPhone = useIsPhone()
  // Where the Board puts one or two count tiles as chips (boardFit.ts tileChips); a phone's toolbar has no room.
  const [chipHost, setChipHost] = useState<HTMLElement | null>(null)
  const tz = settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const home = place === 'home'
  // Home opens on the Board, or Newscast when its link says so (#/home?view=newscast: a screen that
  // opens to Newscast, calendarViews.ts startHash). Calendar opens the view its link names (#/calendar/month), else the one
  // this device used last, else Schedule on a phone (a 7-day grid is unreadable that narrow) and Week
  // on anything bigger. A device can lock the view (This display → Lock view): the switcher goes and
  // it never changes.
  const [chosenView, setViewMode] = useState<ViewMode>(() => {
    const demo = MOCK ? sessionStorage.getItem('kinwall.demoView') : null
    return home ? (isHomeView(demo) ? demo : hashQuery(location.hash).get('view') === 'newscast' ? 'newscast' : 'board') : linkedCalendarView(location.hash) ?? lastCalendarView(isPhone)
  })
  const locked = home ? isHomeView(device.lockView) : isCalendarView(device.lockView)
  const restsOnNewscast = !device.lockView && device.startPage === 'newscast'
  // Newscast turned off (Settings → Features): its tab goes, and a screen showing or locked to it shows the Board.
  const newscastOn = settings.features.newscast !== false
  const viewMode: ViewMode = ((v: ViewMode) => v === 'newscast' && !newscastOn ? 'board' : v)(locked ? device.lockView! : chosenView)
  // Board and Newscast are for reading: no paging, hidden events or category filter (the Board can add one).
  const calendarish = isCalendarView(viewMode)
  // Picked in the switcher: a calendar view is what Calendar opens next time on this device.
  const pickView = (v: ViewMode) => { if (isCalendarView(v)) rememberCalendarView(v); setViewMode(v); setDayFrom(null) }
  // Calendar's view switch fits inline on a phone at most text sizes; at big text (or a 320px
  // phone) it's the view button and its sheet instead.
  const viewsInline = !isPhone || window.innerWidth >= 21 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)
  const tabsShown = !locked && (home ? newscastOn : viewsInline)
  // A day opened by tapping it in the Week or Month grid: Back (phones) and the Calendar tab return there.
  const [dayFrom, setDayFrom] = useState<'week' | 'month' | null>(null)
  // The board carries its own big clock, so the header drops its clock while it's showing.
  useEffect(() => { document.documentElement.dataset.view = viewMode; return () => { delete document.documentElement.dataset.view } }, [viewMode])
  const [anchor, setAnchor] = useState(() => new Date())
  const [events, setEvents] = useState<EventInstance[]>([])
  const [calendars, setCalendars] = useState<CalendarEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0) // bumped by "Try again" to refetch the range
  const [detail, setDetail] = useState<EventInstance | null>(null)
  const [editState, setEditState] = useState<{ event: EventInstance | null; prefill?: Partial<EventInstance>; shared?: OutingExtras } | null>(null)

  const [calendarsLoaded, setCalendarsLoaded] = useState(false)
  useEffect(() => { api.getCalendars().then(setCalendars).catch(() => {}).finally(() => setCalendarsLoaded(true)) }, [refreshTick]) // refreshed, so a repaired calendar's warning goes away
  // Which calendars this device may add to / change (the server decides: canEditEvents). A kid's
  // device (pinned to a member) gets only calendars that are for them; with none, adding gives way
  // to a hint. Other devices can still start a Kinwall-only calendar when there's no local one.
  const kidDevice = !parentDevice && !!meMemberId
  // Temp check: the goal of the one person this calendar is about (pinned, filtered, or their own device).
  const goalMember = focusMemberId ?? selectedMemberId ?? meMemberId
  const goalText = settings.features.checkIns ? calendarGoal(members, goalMember) : null
  const goalLine = goalText ? { name: members.find(m => m.id === goalMember)?.name ?? '', goal: goalText } : null
  const editableCalendars = calendars.filter(c => c.writable && c.enabled && c.canEditEvents !== false)
  const offerNewLocal = !kidDevice && !calendars.some(c => c.kind === 'local' && c.writable)
  const canAdd = editableCalendars.length > 0 || offerNewLocal
  const canEditEvent = (ev: EventInstance) => calendars.find(c => c.id === ev.calendarId)?.canEditEvents !== false

  // Days shown by the Week/"3 Day" grid: on phones a 3-day window starting at anchor (paged by
  // 3), on the wall iPad the usual Sunday/Monday-aligned 7-day week. WeekView itself just renders
  // whatever list it's given — this is the one place that decides the day count.
  const weekDays = useMemo(() => {
    if (isPhone) { const from = startOfDay(anchor); return Array.from({ length: PHONE_WEEK_DAYS }, (_, i) => addDays(from, i)) }
    const from = startOfWeek(anchor, { weekStartsOn: settings.weekStart })
    return Array.from({ length: 7 }, (_, i) => addDays(from, i))
  }, [anchor, settings.weekStart, isPhone])

  const range = useMemo(() => {
    if (viewMode === 'week') return { from: weekDays[0], to: addDays(weekDays[weekDays.length - 1], 1) }
    // anchor is "now" after Today/initial load - start at midnight so today's earlier events show.
    // Home needs just today (Now / Next, transition warnings): the Board loads its own.
    if (viewMode === 'day' || home) return { from: startOfDay(anchor), to: addDays(startOfDay(anchor), 1) }
    if (viewMode === 'month') {
      const from = startOfWeek(startOfMonth(anchor), { weekStartsOn: settings.weekStart })
      const to = addDays(startOfWeek(endOfMonth(anchor), { weekStartsOn: settings.weekStart }), 7)
      return { from, to }
    }
    return { from: startOfDay(anchor), to: addDays(startOfDay(anchor), 30) } // schedule: rolling 30-day agenda
  }, [viewMode, anchor, settings.weekStart, weekDays, home])

  // Show hidden (parents' devices): hidden and filtered-out events too, faded and marked, so they can be shown again.
  const [showHiddenPicked, setShowHidden] = useState(false)
  const showHidden = parentDevice && showHiddenPicked && calendarish
  const loadEvents = () => api.getEvents(range.from.toISOString(), range.to.toISOString(), undefined, undefined, showHidden)
  useEffect(() => {
    let canceled = false
    setLoading(true)
    loadEvents()
      .then(evs => { if (!canceled) { setEvents(evs); setError(false) } })
      .catch(() => { if (!canceled) setError(true) })
      .finally(() => { if (!canceled) setLoading(false) })
    return () => { canceled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, refreshTick, showHidden, retry])

  // #/calendar?event=<id>&at=<start> (a tapped notification): jump to that day, then open the event
  // once it's loaded. Also handled on hashchange, for when the app was already open.
  const [pendingEventId, setPendingEventId] = useState<string | null>(null)
  const eventLink = useRef({ seq: 0, pending: null as string | null })
  useEffect(() => { eventLink.current.pending = pendingEventId }, [pendingEventId])
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(location.hash.split('?')[1] || '')
      const id = q.get('event')
      if (!id || home || !isHere(false)) return
      if (q.get('messages')) messagesLink.pending = id // a message notice: open the event with its messages
      const at = q.get('at')
      const day = (s: string) => s.length === 10 ? new Date(s + 'T00:00:00') : new Date(s)
      if (at) setAnchor(day(at))
      setViewMode(v => (v === 'month' ? 'schedule' : v))
      setPendingEventId(id)
      clearQuery()
      // The link's day can be old (a trip keeps the day an event was linked on): the event's own day
      // wins, once, unless it repeats (then the link names the occurrence). The answer counts only
      // while this is still the link being opened (not a newer one, not opened or given up), and
      // moves the calendar only if nobody has since. Not found (deleted, or not for this device):
      // say so rather than wait. Offline or a server error: keep waiting for the loaded events.
      const seq = ++eventLink.current.seq
      eventLink.current.pending = id
      const answer = (error?: unknown) => linkAnswer(eventLink.current.seq === seq && eventLink.current.pending === id, error)
      api.getEvent(id).then(ev => {
        if (answer() !== 'use' || ev.rrule || ev.seriesId || (at && day(at).toDateString() === day(ev.start).toDateString())) return
        setAnchor(a => !at || a.getTime() === day(at).getTime() ? day(ev.start) : a)
      }, (e: unknown) => {
        if (answer(e) !== 'gone') return
        setPendingEventId(p => p === id ? null : p)
        toast(t('Couldn’t open that event. It may have been deleted.'), true)
      })
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  // #/calendar/<view> while Calendar is open (a link, the demo's ?view=): that view.
  useEffect(() => {
    if (home) return
    const read = () => { const v = linkedCalendarView(location.hash); if (v) { setViewMode(v); setDayFrom(null) } }
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [home])
  // #/home?poll=<id> (the bell's "New poll"): that poll, over whatever Home shows.
  const [linkedPoll, setLinkedPoll] = useState<string | null>(null)
  useEffect(() => {
    const read = () => {
      const id = hashQuery(location.hash).get('poll')
      if (!id || !home || !isHere(true)) return
      setLinkedPoll(id)
      clearQuery()
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  // #/calendar?draft=event&… (the "Add to Kinwall" Shortcut, eventDraft.ts): the new event sheet, filled
  // in for a parent to check and save, once the calendars are in (the sheet picks one as it opens).
  const [draft, setDraft] = useState<{ prefill: Partial<EventInstance>; shared: OutingExtras } | null>(null)
  useEffect(() => {
    const read = () => {
      const q = hashQuery(location.hash)
      const found = !home && isHere(false) ? eventDraft(q, format(new Date(), 'yyyy-MM-dd')) : null
      if (!found) return
      if (found.start) setAnchor(new Date(found.start.length === 10 ? found.start + 'T00:00:00' : found.start)) // Calendar on that day
      setDraft({ prefill: found, shared: outingExtras(q) })
      clearQuery()
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  useEffect(() => {
    if (!draft || !calendarsLoaded) return
    setDraft(null)
    if (parentDevice && canAdd) setEditState({ event: null, ...draft })
    else toast(t("Open this link on a parent's phone to add the event"), true)
  }, [draft, calendarsLoaded, parentDevice, canAdd, toast])
  // #/home?checkin=<member> (the check-in widget): their day, at the check-in. Only for someone this
  // device could tap in the header (a display pinned to one person: just them); anyone else, just the calendar.
  const [checkIn, setCheckIn] = useState<string | null>(null)
  const [morningCheckIn, setMorningCheckIn] = useState(false)
  useEffect(() => {
    const read = () => {
      const id = hashQuery(location.hash).get('checkin')
      if (id === null || !home || !isHere(true)) return
      setCheckIn(id)
      setMorningCheckIn(hashQuery(location.hash).get('checkinPart') === 'morning')
      clearQuery()
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const checkInMember = checkIn && (!focusMemberId || checkIn === focusMemberId) ? members.find(m => m.id === checkIn) : undefined
  // Kept until the event shows up in a load (the jump above triggers a new fetch); give up after 10s.
  useEffect(() => {
    if (!pendingEventId) return
    const ev = events.find(e => e.id === pendingEventId)
    if (ev) { setDetail(ev); setPendingEventId(null); return }
    const t = setTimeout(() => setPendingEventId(null), 10000)
    return () => clearTimeout(t)
  }, [pendingEventId, events])

  useEffect(() => {
    // Back to the default view: Newscast on a screen that opens to it, else the Board.
    const onIdle = () => { setDetail(null); setEditState(null); setCheckIn(null); if (home) setViewMode(restsOnNewscast ? 'newscast' : 'board'); setAnchor(new Date()) }
    window.addEventListener(IDLE_RESET_EVENT, onIdle)
    return () => window.removeEventListener(IDLE_RESET_EVENT, onIdle)
  }, [home, restsOnNewscast])
  // Past midnight, a view that was showing today shows the new today (Now / Next, transition warnings
  // and the day's events follow); a day someone paged to stays put.
  useEffect(() => onDayChange(was => setAnchor(a => rollToToday(a, was))), [])

  // Category filter: [] shows everything; otherwise only the picked categories ('__none' = events
  // with no category). Saved per device, since a wall display may want e.g. work events hidden for
  // good. Applied here, so every view (week/3-day, day, month, schedule) honors it.
  const [categoryFilter, setCategoryFilterState] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(CATEGORY_FILTER_KEY) || '[]') } catch { return [] }
  })
  const setCategoryFilter = (ids: string[]) => {
    setCategoryFilterState(ids)
    try { localStorage.setItem(CATEGORY_FILTER_KEY, JSON.stringify(ids)) } catch { /* private mode */ }
  }
  const [filterOpen, setFilterOpen] = useState(false)
  // Ignore ids of categories that have since been deleted, or a stale filter could hide everything.
  const activeCategoryFilter = categoryFilter.filter(id => id === NO_CATEGORY || categories.some(c => c.id === id))

  const shows = useMemo(
    () => (e: EventInstance) =>
      (!selectedMemberId || showsFor(e.memberIds, shownMemberIds, !!focusMemberId && focusShowsShared)) &&
      (activeCategoryFilter.length === 0 || activeCategoryFilter.includes(e.categoryId ?? NO_CATEGORY)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedMemberId, shownMemberIds, focusMemberId, focusShowsShared, activeCategoryFilter.join()],
  )
  // Notes turned off (Settings → Features): no note counts on event blocks either.
  const notesOn = settings.features.notes
  // Each event once (dedupeEvents: the same event synced from two calendars merges), then filtered.
  const visibleEvents = useMemo(() => dedupeEvents(events).filter(shows).map(e => notesOn || !e.noteCount ? e : { ...e, noteCount: 0 }), [events, shows, notesOn])

  const warnTimes = useMemo(() => warningTimes(device.warnings, device.warningRepeat), [device.warnings, device.warningRepeat])
  // Today's instances for Now / Next and transition warnings, taken from whatever range is loaded
  // while it covers today, and kept (not refetched) while the user pages to another week/month.
  const [todayEvents, setTodayEvents] = useState<EventInstance[]>([])
  useEffect(() => {
    const todayKey = dateKey(new Date())
    if (loading || range.from > new Date() || range.to <= new Date()) return
    setTodayEvents(visibleEvents.filter(e => !e.hidden && (e.allDay ? isAllDayOnDate(e, todayKey) : isTimedOnDate(e, todayKey, tz))))
  }, [visibleEvents, loading, range.from, range.to, tz])
  // Not on the Newscast past a phone: the Board there has it in its strip instead (styles.css hides
  // the bar), so the Board / Newscast tabs would move between the two.
  const showNowNext = (device.nowNext ?? true) && (isPhone || viewMode !== 'newscast')

  // Which way the last period change went, so the new period slides in from that side.
  const [slideDir, setSlideDir] = useState<1 | -1 | 0>(0)
  const step = (dir: 1 | -1) => {
    setSlideDir(dir)
    if (viewMode === 'week') setAnchor(a => addDays(a, dir * (isPhone ? PHONE_WEEK_DAYS : 7)))
    else if (viewMode === 'day') setAnchor(a => addDays(a, dir))
    else if (viewMode === 'month') setAnchor(a => addMonths(a, dir))
    else setAnchor(a => addDays(a, dir * 30))
  }
  const swipe = useSwipe(() => step(1), () => step(-1))

  const periodLabel = useMemo(() => {
    if (viewMode === 'week') {
      const from = weekDays[0], to = weekDays[weekDays.length - 1]
      if (isPhone) return dateRange(from, to)
      const weekEnd = endOfWeek(anchor, { weekStartsOn: settings.weekStart })
      return isSameMonth(from, weekEnd) ? formatDate(from, { month: 'long', year: 'numeric' }) : new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: 'numeric' }).formatRange(from, weekEnd)
    }
    if (viewMode === 'day') return formatDate(anchor, isPhone ? DAY : LONG_DAY) // "Thu, Oct 15" fits a phone's toolbar
    if (viewMode === 'month') return formatDate(anchor, { month: 'long', year: 'numeric' })
    return t('Next 30 days')
  }, [viewMode, anchor, settings.weekStart, weekDays, isPhone])

  const openAdd = (prefill?: Partial<EventInstance>) => { if (canAdd) setEditState({ event: null, prefill }) }
  // + adds to the day on screen (newEventDay), not always today.
  const shownDays = viewMode === 'week' ? weekDays : viewMode === 'month' ? eachDayOfInterval({ start: startOfMonth(anchor), end: endOfMonth(anchor) }) : [startOfDay(anchor)]
  const addOnShownDay = () => openAdd({ ...newEventStart(newEventDay(viewMode === 'board' ? [new Date()] : shownDays)), allDay: false }) // the Board is today
  // Opening a day from the week/month grid replaces the focused cell; land focus on the new
  // period heading instead of dropping it to the top of the page.
  const periodRef = useRef<HTMLHeadingElement>(null)
  const openDay = (d: Date) => { setDayFrom(dayOrigin(viewMode)); setAnchor(d); setViewMode('day'); requestAnimationFrame(() => periodRef.current?.focus()) }
  const openEdit = (ev: EventInstance) => { setDetail(null); setEditState({ event: ev }) }

  const saveEvent = async (body: Partial<EventInstance>, id: string | null, seriesCategory?: { categoryId: string | null; scope: 'occurrence' | 'series' }) => {
    try {
      if (body.calendarId === NEW_LOCAL_CALENDAR) {
        const cal = await api.createCalendar({ kind: 'local', name: 'Kinwall', color: '#F2A27A' })
        setCalendars(cs => [...cs, cal])
        body = { ...body, calendarId: cal.id }
      }
      const saved = id ? await api.updateEvent(id, body) : await api.createEvent(body)
      if (id && seriesCategory) await api.updateEvent(id, seriesCategory)
      setEditState(null)
      reloadCore()
      setEvents(evs => [...evs]) // no-op to be explicit; real refetch happens via refreshTick after reloadCore bump isn't guaranteed for mock — force refetch:
      loadEvents().then(setEvents).catch(() => {})
      // View opens it the way a notification does (#/calendar?event=…), from here or any other tab.
      toast(id ? t('Event updated') : t('Event added'), false, { label: t('View'), run: () => { location.hash = `#/calendar?${new URLSearchParams({ event: saved.id, at: saved.start })}` } })
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not save event'), true)
    }
  }
  // Member chips in the detail sheet save immediately via a memberIds-only PATCH - works even on
  // read-only (ICS) events, since it's a local-only annotation that never touches the provider.
  // Recurring synced events (event.seriesId set) don't save immediately - see saveDetailMembers.
  const toggleDetailMember = async (memberId: string) => {
    if (!detail) return
    const was = detail.memberIds, removed = was.includes(memberId)
    const memberIds = removed ? was.filter(x => x !== memberId) : [...was, memberId]
    const save = async (ids: string[]) => {
      const updated = await api.updateEvent(detail.id, { memberIds: ids })
      setDetail(d => d?.id === updated.id ? updated : d)
      setEvents(evs => evs.map(e => e.id === updated.id ? updated : e))
    }
    try {
      await save(memberIds)
      // Saved at once, so a stray tap (a kid brushing the wall) says what it did and can be undone.
      const name = members.find(m => m.id === memberId)?.name ?? t('Someone')
      toast(removed ? t('Removed {name} from {event}', { name, event: detail.title }) : t('Added {name} to {event}', { name, event: detail.title }), false, {
        label: t('Undo'), run: () => { save(was).catch(e => toast(e instanceof ApiError ? e.message : t('Could not update members'), true)) },
      })
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not update members'), true)
    }
  }
  // Used once the user picks "This event" / "All events in the series" for a recurring synced event.
  const saveDetailMembers = async (id: string, memberIds: string[], scope: 'occurrence' | 'series') => {
    try {
      const updated = await api.updateEvent(id, { memberIds, scope })
      setDetail(updated)
      setEvents(evs => evs.map(e => e.id === updated.id ? updated : e))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not update members'), true)
    }
  }

  // Travel time is a Kinwall-only annotation, so the detail sheet saves it straight away - even on a
  // read-only (ICS/holiday) event, like the member chips.
  const saveTravel = async (travelMinutes: number | null, remindBeforeLeave: boolean) => {
    if (!detail) return
    try {
      const updated = await api.updateEvent(detail.id, { travelMinutes, remindBeforeLeave })
      setDetail(updated)
      setEvents(evs => evs.map(e => e.id === updated.id ? updated : e))
      announce(!travelMinutes ? t('Travel time removed') : updated.leaveAt ? tn(travelMinutes, 'Travel time {n} minute, leave by {time}', 'Travel time {n} minutes, leave by {time}', { time: formatTime(updated.leaveAt, tz) }) : tn(travelMinutes, 'Travel time {n} minute', 'Travel time {n} minutes'))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not save travel time'), true)
    }
  }

  const deleteEvent = async ({ id, title }: EventInstance) => {
    if (!await dialog.confirm({ title: t('Delete “{title}”?', { title }), body: t('If it came from Google or Outlook it is deleted there too.'), confirmLabel: t('Delete'), danger: true })) return
    try {
      await api.deleteEvent(id)
      setDetail(null)
      setEvents(evs => evs.filter(e => e.id !== id))
      toast(t('Event deleted'))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not delete event'), true)
    }
  }

  // Hiding (parents' devices): gone for the whole family until shown again (docs/using/calendar.md "Hiding events").
  const afterHide = (message: string) => { setDetail(null); reloadCore(); loadEvents().then(setEvents).catch(() => {}); toast(message) }
  const hideEvent = async (ev: EventInstance, scope: 'occurrence' | 'series') => {
    try { await api.hideEvent(ev.id, scope, ev.occurrenceStart); afterHide(scope === 'series' ? t('Hidden: every {title}', { title: ev.title }) : t('Hidden: {title}', { title: ev.title })) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not hide the event'), true) }
  }
  const unhideEvent = async (ev: EventInstance) => {
    try { await api.unhideEvent(ev.id, ev.hidden === 'series' ? 'series' : 'occurrence', ev.occurrenceStart); afterHide(t('Showing again: {title}', { title: ev.title })) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not show the event'), true) }
  }
  const hideEventsLike = async (ev: EventInstance, filter: CalendarFilter) => {
    const cal = calendars.find(c => c.id === ev.calendarId)
    if (!cal || !await dialog.confirm({ title: t('Hide every "{title}"?', { title: ev.title }), body: t('Every event on {calendar} with "{title}" in its title stays hidden, including new ones. Change it any time in Settings → Calendars → {calendar} → Filter.', { calendar: cal.name, title: ev.title }), confirmLabel: t('Hide them') })) return
    try {
      await api.updateCalendar(cal.id, { filter })
      setCalendars(cs => cs.map(c => c.id === cal.id ? { ...c, filter } : c))
      afterHide(t('Hidden: events like {title}', { title: ev.title }))
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not change the filter'), true) }
  }

  const onlyMember = selectedMemberId ? members.find(m => m.id === selectedMemberId) : undefined
  return (
    <div className="content">
      {showNowNext && <NowNextCard events={todayEvents} tz={tz} placeholder={isPhone} warnMinutes={warnTimes} />}
      {warnTimes.length > 0 && <TransitionWarnings events={todayEvents} minutes={warnTimes} sound={!!device.warningSound} settings={settings} />}
      {parentDevice && <SyncAlert calendars={calendars} />}
      {parentDevice && !locked && home && <Suspense fallback={null}><WeeklyPlanner home /></Suspense>}
      {home ? (!locked || (viewMode === 'board' && categories.length > 0)) && (
        // Home: Board | Newscast, the Board's count chips, Polls, Outings and Layout and filter. Locked
        // to a view, just the category filter (when the family has categories).
        <div className="calendar-toolbar home-toolbar">
          {tabsShown && <Segmented tabs idBase="homeview" label={t('View')} className="view-switch" value={viewMode} onChange={pickView}
            options={HOME_VIEWS.map(v => ({ key: v, label: viewLabel(v, isPhone) }))} />}
          {viewMode === 'board' && !isPhone && <div className="board-chips" ref={setChipHost} />}
          <div className="toolbar-end">
            {viewMode === 'board' && !locked && parentDevice && settings.features.announcements !== false && <AnnouncementsButton />}
            {viewMode === 'board' && !locked && !helperDevice && settings.features.polls !== false && <PollsButton />}
            {viewMode === 'board' && !locked && settings.features.outings !== false && <OutingsButton />}
            {viewMode === 'board' && (
              <button className={`icon-btn filter-btn ${activeCategoryFilter.length ? 'active' : ''}`} onClick={() => setFilterOpen(true)} aria-haspopup="dialog"
                aria-label={locked ? filterSortLabel(activeCategoryFilter.length)
                  : activeCategoryFilter.length ? tn(activeCategoryFilter.length, 'Layout and filter: {n} category', 'Layout and filter: {n} categories') : t('Layout and filter')}>
                {locked ? <FilterIcon width={20} height={20} /> : <SlidersIcon width={20} height={20} />}
                {activeCategoryFilter.length > 0 && <span className="filter-badge" aria-hidden="true">{activeCategoryFilter.length}</span>}
              </button>
            )}
          </div>
        </div>
      ) : (
        // Calendar: Day | Week | Month | Schedule, paging and the period, then Show hidden and the filter.
        <div className={`calendar-toolbar cal-toolbar ${locked ? 'locked' : tabsShown ? '' : 'no-switch'}`}>
          {!locked && (tabsShown
            ? <Segmented tabs idBase="calview" label={t('Calendar view')} className="view-switch" value={viewMode} onChange={pickView}
                options={CALENDAR_VIEWS.map(v => ({ key: v, label: viewLabel(v, isPhone) }))} />
            : <ViewPicker value={viewMode as CalendarView} onChange={pickView} />)}
          <div className="toolbar-nav">
            <button className="icon-btn" onClick={() => step(-1)} aria-label={viewMode === 'schedule' ? t('Previous 30 days') : viewMode === 'week' && isPhone ? t('Previous 3 days') : viewMode === 'week' ? t('Previous week') : viewMode === 'day' ? t('Previous day') : t('Previous month')}><ChevronLeft width={20} height={20} /></button>
            <button className="today-btn" onClick={() => { setSlideDir(0); setAnchor(new Date()) }}>{t('Today')}</button>
            <button className="icon-btn" onClick={() => step(1)} aria-label={viewMode === 'schedule' ? t('Next 30 days') : viewMode === 'week' && isPhone ? t('Next 3 days') : viewMode === 'week' ? t('Next week') : viewMode === 'day' ? t('Next day') : t('Next month')}><ChevronRight width={20} height={20} /></button>
            <h2 className="period-label" aria-live="polite" ref={periodRef} tabIndex={-1}>{periodLabel}</h2>
          </div>
          {/* Show hidden and the filter sit together at the end, same size and gap. */}
          <div className="toolbar-end">
            {parentDevice && !locked && <Suspense fallback={null}><WeeklyPlanner home={false} /></Suspense>}
            {/* A day opened from Month on a phone: Back to it. With the switch inline, its Month is that one tap already. */}
            {isPhone && viewMode === 'day' && dayFrom && !locked && !tabsShown && (
              <button type="button" className="btn btn-secondary day-back" aria-label={t('Back to {view}', { view: viewLabel(dayFrom, true) })} onClick={() => { setViewMode(dayFrom); setDayFrom(null) }}>
                <ChevronLeft width={18} height={18} />{viewLabel(dayFrom, true)}
              </button>
            )}
            {parentDevice && (
              <button className={`icon-btn hidden-toggle ${showHidden ? 'active' : ''}`} onClick={() => setShowHidden(v => !v)} aria-pressed={showHidden}
                aria-label={t('Show hidden events')} title={t('Show hidden events')}>
                {showHidden ? <EyeIcon width={20} height={20} /> : <EyeOffIcon width={20} height={20} />}
              </button>
            )}
            {categories.length > 0 && (
              <button className={`icon-btn filter-btn ${activeCategoryFilter.length ? 'active' : ''}`} onClick={() => setFilterOpen(true)} aria-haspopup="dialog"
                aria-label={filterSortLabel(activeCategoryFilter.length)}>
                <FilterIcon width={20} height={20} />
                {activeCategoryFilter.length > 0 && <span className="filter-badge" aria-hidden="true">{activeCategoryFilter.length}</span>}
              </button>
            )}
          </div>
        </div>
      )}

      {filterOpen && (
        // Home's is Layout and filter: this screen's Board layout, then the categories. Calendar's
        // (and a locked Home's) is the categories alone. One category filter per device, for both.
        <Sheet title={home && !locked ? t('Layout and filter') : t('Filter and sort')} onClose={() => setFilterOpen(false)}
          actions={<>
            {categories.length > 0 && <button className="btn btn-secondary" onClick={() => setCategoryFilter([])} disabled={activeCategoryFilter.length === 0}>{t('Show all')}</button>}
            <button className="btn btn-primary" onClick={() => setFilterOpen(false)}>{t('Done')}</button>
          </>}>
          {home && !locked && <>
            <h3 className="scheme-group-title">{t('Layout on this screen')}</h3>
            <LayoutChips onLeave={() => setFilterOpen(false)} />
          </>}
          {categories.length > 0 && <>
            {home && !locked && <h3 className="scheme-group-title sheet-group-gap">{t('Categories')}</h3>}
            <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{t('Pick one or more. With none picked, every event shows.')}</p>
            <div className="chip-row" role="group" aria-label={t('Categories')}>
              {[...categories.map(c => ({ id: c.id, label: `${c.emoji ? c.emoji + ' ' : ''}${c.name}`, color: c.color })), { id: NO_CATEGORY, label: t('No category'), color: undefined }].map(c => {
                const on = activeCategoryFilter.includes(c.id)
                return (
                  <button key={c.id} className={`chip ${on ? 'active' : ''}`} aria-pressed={on} style={c.color ? { ['--chip-color' as string]: c.color } : undefined}
                    onClick={() => setCategoryFilter(on ? activeCategoryFilter.filter(x => x !== c.id) : [...activeCategoryFilter, c.id])}>
                    {c.label}
                  </button>
                )
              })}
            </div>
          </>}
        </Sheet>
      )}

      {/* Picked in the header (not a display pinned to them): say so, or events just look missing. */}
      {!focusMemberId && onlyMember && (
        <div className="only-row">
          <button className="chip only-chip" onClick={() => setSelectedMemberId(null)} aria-label={t('Showing only {name}. Show everyone', { name: onlyMember.name })}>
            <ChipFace m={onlyMember} /> {t('Showing only {name}', { name: onlyMember.name })} <span aria-hidden="true">✕</span>
          </button>
        </div>
      )}
      {calendarish && goalLine && <p className="cal-goal"><span className="sr-only">{t("{name}'s goal:", { name: goalLine.name })} </span><span aria-hidden="true">🎯</span> {goalLine.goal}</p>}

      <div className={`swipe-area${viewMode === 'day' ? ' day-view' : ''}`} {...(calendarish ? swipe : {})} role={tabsShown ? 'tabpanel' : 'region'}
        aria-labelledby={tabsShown ? `${home ? 'homeview' : 'calview'}-${viewMode}` : undefined} aria-label={tabsShown ? undefined : t('{view} view', { view: viewLabel(viewMode, isPhone) })}>
        {viewMode === 'day' && <MiniMonth selected={anchor} weekStart={settings.weekStart} onPick={setAnchor} />}
        {/* Keyed by view + period so each change re-mounts and plays the slide/fade in. */}
        <div key={calendarish ? `${viewMode}:${dateKey(range.from)}` : viewMode} className={`view-anim ${slideDir === 1 ? 'from-right' : slideDir === -1 ? 'from-left' : ''}`}>
        {viewMode === 'board' ? (
          <Board show={shows} onTap={setDetail} chipHost={chipHost} />
        ) : viewMode === 'newscast' ? (
          <NewscastView />
        ) : error ? (
          <LoadError what="events" onRetry={() => setRetry(r => r + 1)} />
        ) : !loading && visibleEvents.length === 0 && viewMode === 'schedule' ? (
          <div className="empty-card"><span className="emoji">🗓️</span>{activeCategoryFilter.length ? t('No events in the next 30 days match the category filter.') : t('No events in the next 30 days.')}</div>
        ) : viewMode === 'week' ? (
          <WeekView days={weekDays} events={visibleEvents} tz={tz} members={members} categories={categories} onTap={setDetail} onSlotTap={openAdd} onDayTap={openDay} />
        ) : viewMode === 'day' ? (
          // One shared timeline (the Week grid with one day): concurrent events side by side, each once, with who it's for on it.
          <WeekView days={[startOfDay(anchor)]} events={visibleEvents} tz={tz} members={members} categories={categories} onTap={setDetail} onDayTap={openDay}
            onSlotTap={p => openAdd(selectedMemberId ? { ...p, memberIds: [selectedMemberId] } : p)} />
        ) : viewMode === 'month' ? (
          <MonthView anchor={anchor} events={visibleEvents} tz={tz} weekStart={settings.weekStart} members={members} categories={categories} onTap={setDetail} onDayTap={openDay} dayOnly={isPhone && !locked} />
        ) : (
          <ScheduleView anchor={anchor} events={visibleEvents} tz={tz} members={members} categories={categories} onTap={setDetail} />
        )}
        </div>
      </div>

      {/* The Board too (not Newscast, which is for reading): its cards keep their rows clear of it
          (Board.tsx FitBody, and room to scroll past it where the Board scrolls). */}
      {(calendarish || viewMode === 'board') && canAdd ? <button className="fab" onClick={addOnShownDay} aria-label={t('Add event')}><PlusIcon /></button>
        : calendarish && (kidDevice && calendars.length > 0 && <p className="fab-hint">{calendars.some(c => c.memberIds.includes(meMemberId!))
          ? t('Ask a parent to let this device change your calendar in Settings → Calendars.')
          : t('Ask a parent to give you a calendar in Settings → Calendars.')}</p>)}

      {linkedPoll && settings.features.polls !== false && <PollSheet id={linkedPoll} onClose={() => setLinkedPoll(null)} />}
      {detail && (
        <EventDetailSheet
          event={detail}
          members={members}
          categories={categories}
          calendars={calendars}
          canEdit={canEditEvent(detail)}
          tz={tz}
          onClose={() => setDetail(null)}
          onEdit={() => openEdit(detail)}
          onDelete={() => deleteEvent(detail)}
          onToggleMember={toggleDetailMember}
          onSaveScopedMembers={saveDetailMembers}
          onSaveTravel={saveTravel}
          parent={parentDevice}
          onHide={scope => hideEvent(detail, scope)}
          onUnhide={() => unhideEvent(detail)}
          onHideLike={filter => hideEventsLike(detail, filter)}
        />
      )}
      {editState && (
        <EventEditSheet
          event={editState.event}
          prefill={editState.prefill}
          shared={editState.shared}
          calendars={editableCalendars}
          offerNewLocal={offerNewLocal}
          members={members}
          categories={categories}
          onClose={() => setEditState(null)}
          onSave={saveEvent}
          parent={parentDevice}
        />
      )}
      {checkInMember && <SnapshotSheet member={checkInMember} toCheckIn={morningCheckIn ? 'morning' : true} onClose={() => setCheckIn(null)} />}
    </div>
  )
}

type ChipMember = { id: string; name: string; color: string; avatar: string; picture?: string | null }
type ChipCategory = { id: string; name: string; color: string; emoji: string | null }

/** What a screen reader hears for an event block: "4:00 PM Soccer Practice, Sam, Park field". */
function eventLabel(ev: EventInstance, tz: string, members: ChipMember[], categories: ChipCategory[], day?: string): string {
  const who = new Intl.ListFormat(intlLocale()).format(members.filter(m => ev.memberIds.includes(m.id)).map(m => m.name))
  const category = ev.categoryId ? categories.find(c => c.id === ev.categoryId)?.name : undefined
  const head = `${ev.allDay ? allDayEventRange(ev) : isLongTimed(ev, tz) ? timedEventRange(ev, tz) : day ? eventTimeOnDate(ev, day, tz) : formatTime(ev.start, tz)} ${ev.title}`
  return [ev.hidden ? t('Hidden: {event}', { event: head }) : ev.cancelled ? t('Called off: {event}', { event: head }) : head, ev.busy === false && t('free'), who, ev.location, category, ((l) => l && leadBy(l, formatTime(l.at, tz), true))(leadOf(ev)), ev.noteCount && tn(ev.noteCount, '{n} note', '{n} notes'), ev.meal && t('meal: {status}', { status: mealEventStatus(ev.meal).text.replace('✓ ', '') })].filter(Boolean).join(', ')
}

/** Solid category color (overrides member color entirely) when the event has one, else: solid
 * member color for a single-member event, calendar/event color for zero members, or diagonal
 * stripes cycling through each assigned member's color (in family sort order, so a shared pair
 * always stripes the same way) for 2+. Single helper used by every view - routes the category
 * override through the same place every view already gets its background/avatars/ink from.
 * `ink` is the best-contrast text color for that background (any member/category/custom color
 * can be very light or very dark) - for stripes it's picked across all assigned colors, with the
 * title's translucent pill (see EventTitle) as an extra safety net. */
function eventVisual(ev: EventInstance, members: ChipMember[], categories: ChipCategory[], stripeWidth: number, quiet = false): { background: string; avatars: ChipMember[]; ink: string; emoji: string | null; pill: boolean; solid: string } {
  const assigned = eventPeople(ev, members)
  const category = ev.categoryId ? categories.find(c => c.id === ev.categoryId) : undefined
  if (category) {
    // Category color always wins, but member avatars stay visible - without stripes, a solid
    // category color alone wouldn't say who's assigned.
    // Its emoji, or its name when it has none: the category must not be told by its color alone.
    return { background: category.color, avatars: assigned, ink: inkFor(category.color), emoji: category.emoji || category.name, pill: true, solid: category.color }
  }
  if (assigned.length <= 1) {
    const color = assigned[0]?.color ?? ev.color
    // The avatar too, not just the color: who it's for must not depend on telling colors apart.
    return { background: color, avatars: assigned, ink: inkFor(color), emoji: null, pill: false, solid: color }
  }
  if (quiet) return { background: ev.color, avatars: assigned, ink: inkFor(ev.color), emoji: null, pill: false, solid: ev.color }
  const stops = assigned.map((m, i) => `${m.color} ${i * stripeWidth}px ${(i + 1) * stripeWidth}px`).join(', ')
  return { background: `repeating-linear-gradient(135deg, ${stops})`, avatars: assigned, ink: inkFor(assigned.map(m => m.color)), emoji: null, pill: true, solid: assigned[0].color }
}

/** Inline fill for an event block. `--ev-bg` lets low-stimulation mode (styles.css) swap the filled
 * block for a neutral card with just a thin bar of the same color/stripes. */
// --ev-solid: one color for a free event's outline (background can be stripes).
const evFill = (background: string, ink: string, solid?: string) => ({ background, color: ink, ['--ev-bg' as string]: background, ...(solid ? { ['--ev-solid' as string]: solid } : {}) })

/** Dashed line across an event's column at its leave-by or start-prep time (same day only), in its color. */
function LeaveMarker({ ev, tz, dayKey, hourPx, left, width, color }: { ev: EventInstance; tz: string; dayKey: string; hourPx: number; left: string; width: string; color: string }) {
  const lead = leadOf(ev)
  if (!lead || zonedDayKey(lead.at, tz) !== dayKey) return null
  return <div className="leave-marker" aria-hidden="true" style={{ top: (minutesSinceMidnight(lead.at, tz) / 60) * hourPx, left, width, borderColor: color }}><span>{leadIcon(lead)}</span></div>
}

/** A category's emoji (its own span so icon-first density can enlarge it apart from the title), or
 * its name and a dot when it has no emoji. */
function CategoryMark({ mark }: { mark: string }) {
  return isSingleEmoji(mark) ? <span className="event-emoji">{mark}</span> : <>{mark} ·</>
}

/** Title text (truncating), optionally prefixed with a category emoji, plus - for striped
 * multi-member or categorized events - an inline avatar row and a translucent backing pill so
 * text stays readable over the stripes/category color. */
function EventTitle({ title, avatars, emoji, pill, hidden, cancelled, free, meal, maxFaces = Infinity, memberDots = false }: { title: string; avatars: ChipMember[]; emoji?: string | null; pill?: boolean; hidden?: boolean; cancelled?: boolean; free?: boolean; meal?: EventInstance['meal']; maxFaces?: number; memberDots?: boolean }) {
  // A planned meal's 🍽 (✓ once cooked or ordered) stands in for a 🍽 category emoji rather than doubling it.
  if (meal && emoji?.startsWith('🍽')) emoji = null
  const text = <>{hidden && <HiddenMark />}{cancelled && <CancelledMark />}{free && <FreeMark />}{meal && <><span className="event-emoji">{mealEventStatus(meal).compact}</span> </>}{emoji ? <><CategoryMark mark={emoji} /> {title}</> : title}</>
  if (avatars.length === 0) return <span className="event-title-text">{text}</span>
  if (memberDots && avatars.length > 1) return <>
    <span className="event-title-text">{text}</span>
    <span className="calendar-member-dots" aria-hidden="true">
      {avatars.slice(0, 3).map(member => <span key={member.id} style={{ background: member.color }} />)}
      {avatars.length > 3 && <span className="calendar-member-count">+{avatars.length - 3}</span>}
    </span>
  </>
  return (
    <>
      <span className={`event-title-text ${pill ? 'event-title-pill' : ''}`}>{text}</span>
      {/* A small block keeps its faces to `maxFaces` and "+2", rather than cut the last one off. */}
      <InlineFaces who={avatars.length > maxFaces ? avatars.slice(0, maxFaces) : avatars} />
      {avatars.length > maxFaces && <span className="event-avatars-more" aria-hidden="true">+{avatars.length - maxFaces}</span>}
    </>
  )
}

/** A hidden event, shown with Show hidden: faded (.ev-hidden) and marked, never by color alone. */
const HiddenMark = () => <span className="ev-hidden-mark"><EyeOffIcon width={12} height={12} />{t('Hidden ·')}</span>
/** Show as free: outlined and striped instead of filled (.ev-free), and says "Free" (never color alone). */
const FreeMark = () => <span className="ev-free-mark">{t('Free ·')}</span>
/** One meeting of a shared repeating event called off (village.ts): struck through (.ev-cancelled) and says so. */
const CancelledMark = () => <span className="ev-cancelled-mark">{t('Called off ·')}</span>
const evClass = (ev: EventInstance) => (ev.hidden ? ' ev-hidden' : '') + (ev.cancelled ? ' ev-cancelled' : '') + (ev.busy === false ? ' ev-free' : '')

function AllDayEventBar({ bar, dayKeys, tz, members, categories, onTap }: { bar: AllDayBar; dayKeys: string[]; tz: string; members: ChipMember[]; categories: ChipCategory[]; onTap: () => void }) {
  const { ev, from, to, lane, continuesBefore, continuesAfter } = bar
  const times = allDayBarTimes(ev, dayKeys, tz)
  const { background, avatars, ink, emoji, pill, solid } = eventVisual(ev, members, categories, 7, true)
  return (
    <button type="button" className={`allday-chip${evClass(ev)}${continuesBefore ? ' continues-before' : ''}${continuesAfter ? ' continues-after' : ''}`}
      style={{ ...evFill(background, ink, solid), gridColumn: `${from + 2} / ${to + 3}`, gridRow: lane + 1 }}
      onClick={onTap} aria-label={eventLabel(ev, tz, members, categories)}>
      <span className="allday-bar-content" aria-hidden="true">
        {continuesBefore && <span className="allday-continuation">‹</span>}
        <span className="allday-bar-body">
          <span className="event-title-row"><EventTitle title={ev.title} avatars={avatars} emoji={emoji} pill={pill} hidden={!!ev.hidden} cancelled={!!ev.cancelled} free={ev.busy === false} meal={ev.meal} maxFaces={2} /></span>
          {(times.from || times.until) && <span className="allday-bar-times">
            {times.from && <span className={`allday-from${pill ? ' event-title-pill' : ''}`}>{times.from}</span>}
            {times.until && <span className={`allday-until${pill ? ' event-title-pill' : ''}`}>{times.until}</span>}
          </span>}
        </span>
        {continuesAfter && <span className="allday-continuation">›</span>}
      </span>
    </button>
  )
}

/** A timed meal event's words after its time: ✓ Cooked / ✓ Ordered, and an order night's "3 of 4 orders in"
 * only where there's room (Day view). Planned says nothing; the 🍽 already marks it. */
function timedMealText(meal: NonNullable<EventInstance['meal']>, wide: boolean) {
  const { done, text } = mealEventStatus(meal)
  return done || (wide && text !== t('Planned')) ? ` · ${text}` : ''
}

/** Renders an N-day time grid (all-day row, now-line, auto-scroll, overlap columns). Used for
 * the wall iPad's 7-day Week, the phone's 3-day view and Day view (one day) — `days` is the only
 * thing that changes between them, decided by the caller. */
function WeekView({ days, events, tz, members, categories, onTap, onSlotTap, onDayTap }: {
  days: Date[]; events: EventInstance[]; tz: string; members: ChipMember[]; categories: ChipCategory[]
  onTap: (e: EventInstance) => void; onSlotTap: (prefill: Partial<EventInstance>) => void; onDayTap: (d: Date) => void
}) {
  const baseHourPx = useHourPx()
  const todayStr = dateKey(new Date())
  const isCurrentWeek = days.some(d => dateKey(d) === todayStr)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nowMinutes = useNowMinutes(tz)
  // A wall or cast screen (nobody scrolls it) fits 7 AM to 9 PM where it can (dayLayout.ts wallHourPx).
  const wide = useMediaQuery('(min-width: 1280px)')
  const cast = !!useDeviceAppearance().cast
  const wall = wide || cast
  const [space, setSpace] = useState(0)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const head = el.querySelector<HTMLElement>('.grid-head')
    const ro = new ResizeObserver(() => {
      el.style.setProperty('--grid-height', `${el.clientHeight}px`)
      setSpace(el.clientHeight - (head?.offsetHeight ?? 0) - 12)
    })
    ro.observe(el)
    if (head) ro.observe(head)
    return () => ro.disconnect()
  }, [])
  const HOUR_PX = wall && space > 0 ? wallHourPx(space, baseHourPx) : baseHourPx
  useGridAutoScroll(scrollRef, nowMinutes, isCurrentWeek, days[0].getTime(), HOUR_PX, space)

  const [moreEvents, setMoreEvents] = useState<{ date: string; events: EventInstance[] } | null>(null)
  const stackHeight = 96 // two 24px event rows, a 44px button and two 2px gaps

  const dayKeys = days.map(dateKey)
  const longTimed = events.filter(e => isLongTimed(e, tz))
  const gridEvents = events.filter(e => !e.allDay && !isLongTimed(e, tz))
  const timedByDay = dayKeys.map(k => gridEvents.filter(e => isTimedOnDate(e, k, tz)))
  const { bars, lanes } = layoutAllDayRow(events, dayKeys, tz)
  const [barOverflow, setBarOverflow] = useState(false)
  const firstDayKey = dayKeys[0]
  useLayoutEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>('.allday-scroll')
    if (!el) {
      scrollRef.current?.style.setProperty('--allday-scrollbar', '0px')
      setBarOverflow(false)
      return
    }
    el.scrollTop = 0
    const ro = new ResizeObserver(() => {
      // Keep day headers and hourly columns aligned when this area's scrollbar takes space.
      scrollRef.current?.style.setProperty('--allday-scrollbar', `${el.offsetWidth - el.clientWidth}px`)
      setBarOverflow(el.scrollHeight > el.clientHeight + 1)
    })
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [lanes, firstDayKey])
  // Day headers are the keyboard way into the grid: arrows move between days, Enter opens that day.
  const roving = useRovingGrid(days.length, dayKeys.indexOf(todayStr))
  // A short event is drawn at least 24px tall (WCAG 2.5.8), 44px on a touch screen so a finger can
  // hit it (--ev-min in styles.css); layoutDay sets overlapping ones side by side with the same floor.
  const evMin = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ev-min')) || 24
  const minMinutes = (evMin / HOUR_PX) * 60

  return (
    <div className="grid-scroll" ref={scrollRef} style={{ '--hour-h': `${HOUR_PX}px` } as React.CSSProperties} onFocus={e => {
      // A keyboard-focused event under the sticky day header and all-day band scrolls out from under it.
      const el = e.target, box = e.currentTarget, head = box.querySelector<HTMLElement>('.grid-head')
      if (!el.classList.contains('timed-event') || !head) return
      const gap = el.getBoundingClientRect().top - (box.getBoundingClientRect().top + head.offsetHeight)
      if (gap < 0) box.scrollTop += gap - 8
    }}>
      <div className="grid-head">
        {/* Day view (one day): the toolbar already names the day. */}
        {days.length > 1 && <div className="week-header" style={{ gridTemplateColumns: `50px repeat(${days.length}, minmax(0, 1fr))` }} onKeyDown={roving.onKeyDown}>
          <div />
          {days.map((d, i) => {
            const count = events.filter(e => e.allDay ? isAllDayOnDate(e, dayKeys[i]) : isTimedOnDate(e, dayKeys[i], tz)).length
            return (
              <button key={i} type="button" data-roving className={`week-header-cell ${dateKey(d) === todayStr ? 'today' : ''}`} tabIndex={roving.tabIndex(i)}
                aria-current={dateKey(d) === todayStr ? 'date' : undefined}
                aria-label={tn(count, '{day}, {n} event. Open day', '{day}, {n} events. Open day', { day: formatDate(d, LONG_DAY) })} onClick={() => onDayTap(d)}>
                <div className="wd">{formatDate(d, { weekday: 'short' })}</div>
                <div className="dn">{d.getDate()}</div>
              </button>
            )
          })}
        </div>}
        {lanes > 0 && (
          <div className="allday-scroll" role="region" aria-label={t('All-day and multi-day events')} tabIndex={0}>
            <div className="allday-row" style={{ gridTemplateColumns: `50px repeat(${days.length}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${lanes}, minmax(var(--allday-lane-min, 44px), auto))` }}>
              <div style={{ gridColumn: 1, gridRow: '1 / -1' }} />
              {dayKeys.map((key, i) => <div className="allday-cell" key={key} style={{ gridColumn: i + 2, gridRow: '1 / -1' }} />)}
              {bars.map(bar => <AllDayEventBar key={`${bar.ev.id}|${bar.ev.start}`} bar={bar} dayKeys={dayKeys} tz={tz} members={members} categories={categories} onTap={() => onTap(bar.ev)} />)}
            </div>
          </div>
        )}
        {barOverflow && <div className="allday-scroll-hint">{t('Scroll for more events')}</div>}
      </div>
      <div className="timegrid" style={{ gridTemplateColumns: `50px repeat(${days.length}, minmax(0, 1fr))`, height: 24 * HOUR_PX }}>
        <div className="time-gutter">
          {Array.from({ length: 24 }, (_, h) => <div className="time-label" key={h}>{h === 0 ? '' : formatTime(`${h}:00`, undefined, { hourOnly: true })}</div>)}
        </div>
        {days.map((d, i) => {
          const laidOut = layoutDay(timedByDay[i], tz, minMinutes, dayKeys[i])
          const groups = days.length > 1 ? compactTimedGroups(laidOut, stackHeight * 60 / HOUR_PX) : []
          const grouped = new Set(groups.flatMap(group => group.events))
          return (
            <div key={i} className={`day-col${dateKey(d) === todayStr ? ' today' : ''}`}
              onClick={e => {
                const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
                const minutes = Math.max(0, Math.round(((e.clientY - rect.top) / HOUR_PX) * 60 / 15) * 15)
                const hh = Math.floor(minutes / 60), mm = minutes % 60
                const start = new Date(d); start.setHours(hh, mm, 0, 0)
                onSlotTap({ start: start.toISOString(), allDay: false }) // the sheet adds the family's event length
              }}>
              {Array.from({ length: 24 }, (_, h) => <div className="hour-line" key={h} />)}
              {dateKey(d) === todayStr && <div className="now-line" style={{ top: (nowMinutes / 60) * HOUR_PX }}><span className="now-dot" /></div>}
              {longTimed.map(ev => <LeaveMarker key={`${ev.id}|${ev.start}`} ev={ev} tz={tz} dayKey={dayKeys[i]} hourPx={HOUR_PX} left="2px" width="calc(100% - 4px)" color={eventVisual(ev, members, categories, 10, true).solid} />)}
              {laidOut.map(({ ev, s, e, left, width, covered }) => {
                const { background, avatars, ink, emoji, pill, solid } = eventVisual(ev, members, categories, 10, true)
                const time = `${eventTimeOnDate(ev, dayKeys[i], tz)}${ev.meal ? timedMealText(ev.meal, days.length === 1) : ''}`
                // Too short for a second line (under about 48px): "Title · 4:00 PM" on one.
                const oneLine = ((e - s) / 60) * HOUR_PX < 48
                return (
                  <Fragment key={ev.id}>
                    <LeaveMarker ev={ev} tz={tz} dayKey={dayKeys[i]} hourPx={HOUR_PX} left={left} width={width} color={solid} />
                    {!grouped.has(ev) && <div className={`timed-event${evClass(ev)}${covered ? ' ev-covered' : ''}${oneLine ? ' ev-one-line' : ''}`}
                      style={{ top: (s / 60) * HOUR_PX, height: Math.max(((e - s) / 60) * HOUR_PX - 2, 24), left, width, ...evFill(background, ink, solid) }}
                      {...pressable(() => onTap(ev))} aria-label={eventLabel(ev, tz, members, categories, dayKeys[i])}>
                      <div className="event-title-row"><EventTitle title={oneLine ? `${ev.title} · ${time}` : ev.title} avatars={avatars} emoji={emoji} pill={pill} hidden={!!ev.hidden} cancelled={!!ev.cancelled} free={ev.busy === false} meal={ev.meal} maxFaces={2} /></div>
                      {!oneLine && <span className={`ev-time${pill ? ' event-title-pill' : ''}`}>{time}</span>}
                    </div>}
                  </Fragment>
                )
              })}
              {groups.map(group => (
                <button key={group.start} className="calendar-event-stack" aria-haspopup="dialog"
                  style={{ top: (group.start / 60) * HOUR_PX, left: 2 }}
                  onClick={click => { click.stopPropagation(); setMoreEvents({ date: dayKeys[i], events: [...group.events, ...group.freeEvents] }) }}>
                  {group.events.slice(0, 2).map(ev => {
                    const { background, avatars, ink, solid } = eventVisual(ev, members, categories, 10, true)
                    return <span key={`${ev.id}|${ev.start}`} className={`calendar-stack-event${evClass(ev)}`} style={evFill(background, ink, solid)}>
                      <EventTitle memberDots title={ev.title} avatars={avatars.length > 1 ? avatars : []} hidden={!!ev.hidden} cancelled={!!ev.cancelled} meal={ev.meal} />
                    </span>
                  })}
                  <span className="btn btn-secondary calendar-stack-more">
                    {t('+{n} more', { n: group.events.length + group.freeEvents.length - 2 })}
                  </span>
                </button>
              ))}
            </div>
          )
        })}
      </div>
      {moreEvents && <Sheet title={t('Overlapping events')} onClose={() => setMoreEvents(null)}>
        <div className="sheet-links calendar-stack-list">
          {moreEvents.events.map(ev => {
            const { avatars, emoji } = eventVisual(ev, members, categories, 10, true)
            return <button key={`${ev.id}|${ev.start}`} className="sheet-link"
              aria-label={eventLabel(ev, tz, members, categories, moreEvents.date)}
              onClick={() => { setMoreEvents(null); onTap(ev) }}>
              <span>
                <span className="event-title-row"><EventTitle title={ev.title} avatars={avatars} emoji={emoji} hidden={!!ev.hidden} cancelled={!!ev.cancelled} meal={ev.meal} maxFaces={2} /></span>
                <small>{eventTimeOnDate(ev, moreEvents.date, tz)}{ev.busy === false && ` · ${t('Free')}`}</small>
                {leadOf(ev) && <small>{leadText(ev, at => formatTime(at, tz))}</small>}
              </span>
            </button>
          })}
        </div>
      </Sheet>}
    </div>
  )
}

// Chip row height (font + padding, from .month-chip) plus the cell's flex `gap: 3px` between
// rows, and the fixed space taken by the day-number row — used to compute how many event chips
// fit in a cell before falling back to "+N more" (measured from the live DOM instead, see below;
// these are just the fallback defaults for the very first paint).
const MONTH_CHIP_ROW_PX = 21
const MONTH_DAYNUM_ROW_PX = 32

function MonthView({ anchor, events, tz, weekStart, members, categories, onTap, onDayTap, dayOnly }: {
  anchor: Date; events: EventInstance[]; tz: string; weekStart: 0 | 1; members: ChipMember[]; categories: ChipCategory[]
  onTap: (e: EventInstance) => void; onDayTap: (d: Date) => void
  /** Phones: a cell is too small to aim at one event, so the whole day is one button that opens it. */
  dayOnly?: boolean
}) {
  const isPhone = useIsPhone()
  const days = useMemo(() => monthGridDays(anchor, weekStart), [anchor, weekStart])
  const todayStr = dateKey(new Date())
  const weeks = days.length / 7
  const roving = useRovingGrid(7, Math.max(days.findIndex(d => dateKey(d) === todayStr), days.findIndex(d => isSameMonth(d, anchor))))

  // Rows now stretch to fill the cell (minmax(0, 1fr)), so how many chips fit varies with
  // viewport height/orientation — measure a live cell instead of hardcoding a chip count.
  const gridRef = useRef<HTMLDivElement>(null)
  const [maxFit, setMaxFit] = useState(3)
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => {
      const cell = grid.querySelector('.month-cell') as HTMLElement | null
      if (!cell) return
      const avail = cell.clientHeight - MONTH_DAYNUM_ROW_PX
      setMaxFit(Math.max(1, Math.floor(avail / MONTH_CHIP_ROW_PX)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(grid)
    return () => ro.disconnect()
  }, [weeks])

  return (
    <div className="scroll-y" style={{ height: '100%' }}>
      {/* .month-grid's CSS `flex: 1` only stretches it when its parent is a flex container — this
          wrapper is a plain scrollable block, so give the grid an explicit height here instead;
          otherwise its minmax(0, 1fr) rows collapse to content height instead of filling the area. */}
      <div className="month-grid" ref={gridRef} style={{ height: '100%', gridTemplateRows: `24px repeat(${weeks}, minmax(0, 1fr))` }} onKeyDown={roving.onKeyDown}>
        {/* From the real first week, so a Monday-start week is labeled M T W… (was always S M T…). */}
        {days.slice(0, 7).map((d, i) => (
          <div key={i} aria-hidden="true" style={{ textAlign: 'center', fontSize: '0.6875rem', fontWeight: 800, color: 'var(--text-dim)', paddingTop: 4 }}>{formatDate(d, { weekday: 'narrow' })}</div>
        ))}
        {days.map((d, i) => {
          const key = dateKey(d)
          const dayEvents = events.filter(e => e.allDay ? isAllDayOnDate(e, key) : isTimedOnDate(e, key, tz))
          const overflow = dayEvents.length > maxFit
          const shown = overflow ? dayEvents.slice(0, Math.max(1, maxFit - 1)) : dayEvents
          const hidden = dayEvents.length - shown.length
          if (dayOnly) return (
            <button key={i} type="button" data-roving tabIndex={roving.tabIndex(i)} className={`month-cell ${isSameMonth(d, anchor) ? '' : 'dim'}`}
              aria-current={key === todayStr ? 'date' : undefined} aria-label={monthDayLabel(d, dayEvents.length)} onClick={() => onDayTap(d)}>
              <span aria-hidden="true" className={`month-daynum ${key === todayStr ? 'today' : ''}`}>{d.getDate()}</span>
              {shown.map(ev => {
                const { background, ink, emoji, pill, solid } = eventVisual(ev, members, categories, 6)
                return (
                  <span key={ev.id} aria-hidden="true" className={`month-chip${evClass(ev)}`} style={evFill(background, ink, solid)}>
                    <EventTitle title={ev.title} avatars={[]} emoji={emoji} pill={pill} hidden={!!ev.hidden} cancelled={!!ev.cancelled} free={ev.busy === false} meal={ev.meal} />
                  </span>
                )
              })}
              {hidden > 0 && <span className="month-more" aria-hidden="true">{t('+{n} more', { n: hidden })}</span>}
            </button>
          )
          return (
            <div key={i} className={`month-cell ${isSameMonth(d, anchor) ? '' : 'dim'}`} onClick={() => onDayTap(d)}>
              <button type="button" data-roving tabIndex={roving.tabIndex(i)} className={`month-daynum ${key === todayStr ? 'today' : ''}`}
                aria-current={key === todayStr ? 'date' : undefined}
                aria-label={tn(dayEvents.length, '{day}, {n} event. Open day', '{day}, {n} events. Open day', { day: formatDate(d, LONG_DAY) })}
                onClick={e => { e.stopPropagation(); onDayTap(d) }}>{d.getDate()}</button>
              {shown.map(ev => {
                const { background, avatars, ink, emoji, pill, solid } = eventVisual(ev, members, categories, 6)
                return (
                  <div key={ev.id} className={`month-chip${evClass(ev)}`} style={evFill(background, ink, solid)} {...pressable(() => onTap(ev))} aria-label={eventLabel(ev, tz, members, categories, key)}>
                    {/* A phone's month cell is ~50px wide: time or avatars alone filled it, so show just the title. */}
                    <EventTitle title={`${ev.allDay || isPhone || eventTimeOnDate(ev, key, tz) === t('All day') ? '' : eventTimeOnDate(ev, key, tz) + ' '}${ev.title}`} avatars={isPhone ? [] : avatars} emoji={emoji} pill={pill} hidden={!!ev.hidden} cancelled={!!ev.cancelled} free={ev.busy === false} meal={ev.meal} />
                  </div>
                )
              })}
              {hidden > 0 && <div className="month-more" aria-hidden="true">{t('+{n} more', { n: hidden })}</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ScheduleView({ anchor, events, tz, members, categories, onTap }: { anchor: Date; events: EventInstance[]; tz: string; members: ChipMember[]; categories: ChipCategory[]; onTap: (e: EventInstance) => void }) {
  const byDay = useMemo(() => {
    const map = new Map<string, EventInstance[]>()
    for (let i = 0; i < 30; i++) {
      const d = addDays(anchor, i)
      const key = dateKey(d)
      const list = events.filter(e => e.allDay ? isAllDayOnDate(e, key) : isTimedOnDate(e, key, tz))
      if (list.length) map.set(key, list.sort((a, b) => a.start.localeCompare(b.start)))
    }
    return map
  }, [anchor, events, tz])

  if (byDay.size === 0) return <div className="empty-card"><span className="emoji">🗓️</span>{t('No events in the next 30 days.')}</div>

  return (
    <div className="scroll-y schedule-list">
      {[...byDay.entries()].map(([key, list]) => (
        <div key={key}>
          <div className="schedule-day-label">{formatDate(new Date(key + 'T00:00:00'), LONG_DAY)}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {list.map(ev => {
              const { background, avatars, emoji } = eventVisual(ev, members, categories, 8)
              return (
              // The whole row is tappable; its title is the real button (the location link can't nest in one).
              <div key={ev.id} className={`schedule-item${evClass(ev)}`} onClick={() => onTap(ev)}>
                <div className="schedule-color-bar" style={{ background }} />
                <div className="schedule-time" aria-hidden="true">{ev.allDay ? t('All day') : eventTimeOnDate(ev, key, tz)}</div>
                <div>
                  <button type="button" className="plain-btn schedule-title" aria-label={eventLabel(ev, tz, members, categories, key)}
                    onClick={e => { e.stopPropagation(); onTap(ev) }}>{ev.hidden && <HiddenMark />}{ev.cancelled && <CancelledMark />}{ev.busy === false && <FreeMark />}{ev.meal && <><span className="event-emoji">🍽️</span> </>}{emoji && !(ev.meal && emoji.startsWith('🍽')) && <><CategoryMark mark={emoji} /> </>}{ev.title}{avatars.length > 0 && <InlineFaces who={avatars} className="event-avatars schedule-avatars" />}{!!ev.noteCount && <span className="schedule-notes" aria-hidden="true">💬 {ev.noteCount}</span>}{ev.meal && <span className={`chip chip-static schedule-meal${ev.meal.status === 'prepared' ? ' done' : ''}`} aria-hidden="true">{mealEventStatus(ev.meal).text}</span>}</button>
                  {leadOf(ev) && <div className="leave-by" aria-hidden="true">{leadText(ev, t => formatTime(t, tz))}</div>}
                  {ev.location && (() => {
                    const href = locationHref(ev.location)
                    // stopPropagation: tapping the address opens maps; the rest of the row opens the event.
                    return <div className="schedule-loc">{href ? <a className="location-link" href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{ev.location}</a> : ev.location}</div>
                  })()}
                </div>
              </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

// Text for "where did these tags come from" - shown when the chips aren't mid-edit.
function memberScopeLabel(scope: EventInstance['memberScope']): string | null {
  if (scope === 'series') return t('Tagged for the whole series')
  if (scope === 'occurrence') return t('Tagged for this event')
  if (scope === 'calendar') return t('From the calendar')
  return null
}

// "🎂 Birthdays · auto" / "🎂 Birthdays · from calendar" when the category came from a keyword
// match or the calendar default, or just "🎂 Birthdays" for an explicit override.
function categoryLabel(event: EventInstance, categories: Category[]): string | null {
  if (!event.categoryId) return null
  const cat = categories.find(c => c.id === event.categoryId)
  if (!cat) return null
  return `${cat.emoji ? cat.emoji + ' ' : ''}${cat.name}`
}

/** Where an event's location should link: the URL itself if it is one (a Zoom link), else a maps
 * search - Apple Maps on Apple devices, Google Maps elsewhere. Obviously non-physical locations
 * ("Microsoft Teams Meeting", "TBD") stay plain text. */
function locationHref(location: string): string | null {
  const text = location.trim()
  const url = text.match(/https?:\/\/\S+/)
  if (url) return url[0]
  if (/\b(zoom|teams|google meet|webex|online|virtual|tbd|tba)\b/i.test(text)) return null
  const q = encodeURIComponent(text)
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? `https://maps.apple.com/?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`
}

function EventDetailSheet({ event, members, categories, calendars, canEdit, tz, onClose, onEdit, onDelete, onToggleMember, onSaveScopedMembers, onSaveTravel, parent, onHide, onUnhide, onHideLike }: {
  event: EventInstance; members: { id: string; name: string; color: string; avatar: string; helper?: boolean }[]; categories: Category[]; calendars: CalendarEntry[]; canEdit: boolean; tz: string
  onClose: () => void; onEdit: () => void; onDelete: () => void; onToggleMember: (memberId: string) => void
  onSaveScopedMembers: (id: string, memberIds: string[], scope: 'occurrence' | 'series') => void
  onSaveTravel: (travelMinutes: number | null, remindBeforeLeave: boolean) => void
  parent: boolean; onHide: (scope: 'occurrence' | 'series') => void; onUnhide: () => void; onHideLike: (filter: CalendarFilter) => void
}) {
  const { settings } = useApp()
  const [hiding, setHiding] = useState(false) // Hide…'s choices are open
  // Recurring synced events don't save a member-chip change immediately - the chips stay
  // "pending" until the user picks This event / All events in the series (see the scope-choice
  // block below). Everything else (local events, non-recurring synced events) keeps the old
  // save-immediately behavior via onToggleMember.
  const [pendingMemberIds, setPendingMemberIds] = useState<string[] | null>(null)
  const chipMemberIds = pendingMemberIds ?? event.memberIds
  const toggleChip = (memberId: string) => {
    const next = chipMemberIds.includes(memberId) ? chipMemberIds.filter(x => x !== memberId) : [...chipMemberIds, memberId]
    if (event.seriesId) setPendingMemberIds(next)
    else onToggleMember(memberId)
  }
  const { background: detailBar } = eventVisual(event, members, categories, 10)
  const calendarEntry = calendars.find(c => c.id === event.calendarId)
  const calendarName = calendarEntry?.name ?? t('another calendar')
  const scopeLabel = memberScopeLabel(event.memberScope)
  const catLabel = categoryLabel(event, categories)
  const village = useEventVillage(event, !!parent && !!settings.features.village)
  // A shared event's group is named once, in its own section: not again as its calendar or category.
  const sharedGroup = village.v?.shared?.group.name
  const groupShown = calendarEntry?.kind === 'village' && !!sharedGroup
  const catIsGroup = !!sharedGroup && !!catLabel?.includes(sharedGroup)
  const tripLink = useTripLinks().get(`event:${event.id}`)
  // A leg that still leaves when the event starts: its own clocks replace the times here. A leg
  // deleted or moved since leaves the event's own time and just the trip row.
  const leg = tripLink?.leg && legMatchesEvent(tripLink.leg, event) ? tripLink.leg : null
  // The "Kinwall trip: <link>" line the trip wrote is the trip row here; other calendar apps keep it.
  const notes = event.description ? stripHtmlToText(event.description) : ''
  const shownNotes = tripLink ? withoutTripLine(notes, tripLink.tripId) : notes
  const hideable = parent && !event.hidden
  const hideRef = useRef<HTMLButtonElement>(null)
  const editable = canEdit && !event.readOnly
  return (
    <Sheet title={leg ? <><span aria-hidden="true">{LEG_EMOJI[leg.mode]} </span>{event.title}</> : event.title} onClose={onClose}
      actions={editable || hideable ? <>
        {hideable && <button ref={hideRef} type="button" className="btn btn-secondary hide-open" onClick={() => setHiding(h => !h)} aria-expanded={hiding}><EyeOffIcon width={18} height={18} />{t('Hide…')}</button>}
        {editable && <button className="btn btn-secondary" onClick={onEdit}><EditIcon width={18} height={18} />{t('Edit')}</button>}
      </> : undefined}>
      <div className="event-detail">
        <div className="detail-color-bar" style={{ background: detailBar }} />
        <div className="event-detail-when">
          {leg?.departDate ? formatDate(new Date(leg.departDate + 'T00:00:00'), DAY)
            : event.allDay ? (() => { const last = allDayLastDay(event.start, event.end); return `${formatDate(new Date(event.start + 'T00:00:00'), DAY)}${last ? ' – ' + formatDate(new Date(last + 'T00:00:00'), DAY) : ''} · ${t('All day')}` })()
            : `${formatDate(new Date(event.start), DAY)} · ${formatTime(event.start, tz)} – ${formatTime(event.end, tz)}`}
        </div>
        {tripLink && <EventTrip link={tripLink} leg={leg} />}
        {/* Where, how often, which calendar: a tight group of small facts. */}
        <div className="event-facts">
          {event.meal && event.meal.mealKind !== 'dining_out' && <div className="chip-row"><span className="chip chip-static">🍽️ {mealEventStatus(event.meal).text}</span></div>}
          {event.location && (() => {
            const href = locationHref(event.location)
            return (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--text-dim)', fontWeight: 700 }}>
                <LocationIcon width={18} height={18} style={{ flexShrink: 0 }} />
                {href ? <a className="location-link" href={href} target="_blank" rel="noopener noreferrer">{event.location}</a> : event.location}
              </div>
            )
          })()}
          {event.rrule && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--text-dim)', fontWeight: 700 }}>
              <RepeatIcon width={18} height={18} />{t('Repeats')}
            </div>
          )}
          {calendarEntry && !groupShown && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--text-dim)', fontWeight: 700 }}>
              <CalendarIcon width={18} height={18} style={{ flexShrink: 0 }} />{calendarEntry.name}
            </div>
          )}
          {catLabel && !groupShown && !catIsGroup && <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>{catLabel}</div>}
          {event.busy === false && <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>{t("Free: doesn't block time")}</div>}
          {reminderLabel(event.reminders) && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>
              🔔 {(() => { const reminder = event.remindBeforeLeave && event.leaveAt ? t('{reminder} leaving', { reminder: reminderLabel(event.reminders)! }) : reminderLabel(event.reminders)!; return event.reminderSource === 'default' ? t('{reminder} · default', { reminder }) : reminder })()}
            </div>
          )}
        </div>
        {leadOf(event) && <div className="leave-by">{leadText(event, t => formatTime(t, tz))}</div>}
        {/* Read-only events have no edit sheet, so their travel time is set right here. */}
        {canEdit && event.readOnly && !event.allDay && (
          <TravelFields minutes={event.travelMinutes} savedMinutes={event.travelMinutes} remind={event.remindBeforeLeave} onChange={onSaveTravel} />
        )}
        {members.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="chip-row">
              {members.filter(m => !m.helper).map(m => ( // people and pets: pets can be tagged on events
                <button key={m.id} className={`chip ${chipMemberIds.includes(m.id) ? 'active' : ''}`} aria-pressed={chipMemberIds.includes(m.id)} style={{ ['--chip-color' as string]: m.color }} onClick={() => toggleChip(m.id)} disabled={!canEdit}>
                  <ChipFace m={m} /> {m.name}
                </button>
              ))}
            </div>
            <HelperChips members={members} selected={chipMemberIds} onToggle={toggleChip} disabled={!canEdit} />
            {pendingMemberIds === null && scopeLabel && (
              <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>{scopeLabel}</div>
            )}
            {pendingMemberIds !== null && (
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  className="btn btn-secondary btn-block"
                  style={{ minHeight: 56 }}
                  onClick={() => { onSaveScopedMembers(event.id, pendingMemberIds, 'occurrence'); setPendingMemberIds(null) }}
                >
                  {t('This event')}
                </button>
                <button
                  className="btn btn-primary btn-block"
                  style={{ minHeight: 56 }}
                  onClick={() => { onSaveScopedMembers(event.id, pendingMemberIds, 'series'); setPendingMemberIds(null) }}
                >
                  {t('All events in the series')}
                </button>
              </div>
            )}
          </div>
        )}
        <EventFollow key={`${event.id}:${event.start}`} event={event} />
        {shownNotes && (
          <section className="notes-thread" aria-label={t('Notes')}>
            <h3 className="notes-title">{t('Notes')}</h3>
            <div className="event-notes"><Linkified text={shownNotes} /></div>
          </section>
        )}
        {settings.features.meals !== false && <EventOrders eventId={event.id} />}
        {settings.features.outings !== false && <EventOuting eventId={event.id} />}
        {/* Health never on a wall or a kid's device: parents' and grown-ups' own devices only (the server refuses the rest).
            Its linked visit shows here; "Make it a health visit" is in the edit sheet, or here when there's none. */}
        {parent && trackerKinds(settings).includes('health') && calendarEntry?.kind !== 'village' && <EventHealthVisit event={event} show={canEdit && !event.readOnly ? 'visit' : 'both'} />}
        {/* "+ Add to-do" and "+ Add note" share a row while both are empty; each with something in it
            takes the full width with its heading. */}
        {/* Other families' answers and comments: parents' devices only (the server refuses the rest). */}
        <EventVillageSection village={village} />
        <div className="event-extras">
          {settings.features.lists && <EventTasks eventId={event.id} canAdd={canEdit} />}
          {/* The family's back-and-forth, kept apart from the event's own Notes above. */}
          {settings.features.notes && <NotesThread target={`event:${event.id}`} title={t('Discussion')} />}
        </div>
        {!canEdit && (
          <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>
            {t("This device can't change events on {calendar}.", { calendar: calendarName })}
          </div>
        )}
        {canEdit && event.readOnly && (
          <div style={{ color: 'var(--text-dim)', fontSize: '0.8125rem', fontWeight: 700 }}>
            {t('Only the family members and travel time are saved in Kinwall — the event itself comes from {calendar}.', { calendar: calendarName })}
          </div>
        )}
        {parent && <HideSection event={event} calendar={calendarEntry} onHide={onHide} onUnhide={onUnhide} onHideLike={onHideLike} choosing={hiding} setChoosing={open => { setHiding(open); if (!open) hideRef.current?.focus() }} />}
        {((canEdit && !event.readOnly) || village.stop) && <div className="sheet-danger-zone">
          {village.stop && <button type="button" className="link-btn link-danger" onClick={() => void village.stop!()}>{t('Stop sharing')}</button>}
          {canEdit && !event.readOnly && <button className="link-btn link-danger" onClick={() => { setHiding(false); onDelete() }}>{t('Delete event…')}</button>}
        </div>}
      </div>
    </Sheet>
  )
}

/** Parents' devices: calendars that stopped syncing (two failed syncs in a row, so one network blip
 * doesn't count, or an imported one never reconnected), so someone repairs the connection before
 * the board quietly goes stale. Several make one warning. */
function SyncAlert({ calendars }: { calendars: CalendarEntry[] }) {
  // Two failures in a row, so one blip doesn't cry wolf; a revoked sign-in at once (it won't fix itself).
  const broken = calendars.filter(c => c.enabled && c.kind !== 'local' && ((c.lastError && ((c.syncFailures ?? 0) >= 2 || c.lastErrorCode === 'revoked')) || c.needsReconnect))
  if (!broken.length) return null
  const names = broken.map(c => c.name)
  return (
    <div className="sync-alert" role="status">
      <span aria-hidden="true">⚠️</span>
      <span>{broken.length === 1 ? t("The {name} calendar isn't syncing.", { name: names[0] }) : t("{n} calendars aren't syncing: {names}.", { n: broken.length, names: names.join(', ') })} <a className="text-link" href="#/settings?tab=calendars">{t('Repair the connection')}</a></span>
    </div>
  )
}

/** Bottom of a parent's event sheet: once Hide… (in the footer) is tapped, hide it (or its series, or
 * every event like it); or show a hidden one again. */
function HideSection({ event, calendar, onHide, onUnhide, onHideLike, choosing, setChoosing }: {
  event: EventInstance; calendar?: CalendarEntry; onHide: (scope: 'occurrence' | 'series') => void; onUnhide: () => void; onHideLike: (filter: CalendarFilter) => void
  choosing: boolean; setChoosing: (open: boolean) => void // the sheet's: Delete closes the choices
}) {
  const name = calendar?.name ?? t('this calendar')
  // Opened from the footer: bring the choices into view and put focus on the first.
  const choicesRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (choosing) { choicesRef.current?.scrollIntoView({ block: 'nearest' }); choicesRef.current?.querySelector<HTMLElement>('.btn')?.focus() } }, [choosing])
  if (event.hidden === 'filter') return (
    <div className="hidden-note"><EyeOffIcon width={20} height={20} />
      <span>{t("Hidden by {name}'s filter.", { name })} <a className="text-link" href="#/settings?tab=calendars">{t('Change it in Settings → Calendars')}</a></span>
    </div>
  )
  if (event.hidden) return (
    <div className="hidden-note"><EyeOffIcon width={20} height={20} />
      <span>{event.hidden === 'series' ? t('Hidden: every one in the series') : t('Hidden')}</span>
      <button type="button" className="btn btn-secondary" onClick={onUnhide}><EyeIcon width={18} height={18} />{t('Show again')}</button>
    </div>
  )
  if (!choosing) return null // Hide… itself is in the sheet's footer, beside Edit
  const likeThis = calendar ? hideLikeThis(calendar.filter ?? NO_FILTER, event) : null
  const recurring = !!(event.seriesId || event.rrule)
  return (
    <div className="hide-choices" role="group" aria-label={t('Hide {title}', { title: event.title })} ref={choicesRef}>
      <p className="settings-row-sub">{t('Hidden events are gone for the whole family: the calendar, the Board, reminders and connected apps. Show them again any time from Settings → Calendars → {name}.', { name })}</p>
      {recurring ? <>
        <button type="button" className="btn btn-secondary" onClick={() => onHide('occurrence')}>{t('Just this one')}</button>
        <button type="button" className="btn btn-secondary" onClick={() => onHide('series')}>{t('Every one in the series')}</button>
      </> : <button type="button" className="btn btn-secondary" onClick={() => onHide('occurrence')}>{t('Hide this event')}</button>}
      {likeThis ? <button type="button" className="btn btn-secondary" onClick={() => onHideLike(likeThis)}>{t('Hide events like this')}</button>
        : calendar?.filter?.mode === 'only' && <p className="settings-row-sub">{t('{name} shows only events that match its filter. To hide more like this one, change the filter in Settings → Calendars.', { name })}</p>}
      <button type="button" className="link-btn" onClick={() => setChoosing(false)}>{t('Cancel')}</button>
    </div>
  )
}

/** List items linked to this event: tick them off, or add one to a list (the last one used).
 * The add form stays folded behind "+ Add to-do" so every event sheet isn't a form. */
function EventTasks({ eventId, canAdd }: { eventId: string; canAdd: boolean }) {
  const { toast } = useApp()
  const [items, setItems] = useState<(ListItem & { listName: string })[]>([])
  const [lists, setLists] = useState<List[]>([])
  const [listId, setListId] = useState(() => { try { return localStorage.getItem(TASK_LIST_KEY) ?? '' } catch { return '' } })
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const addBtnRef = useRef<HTMLButtonElement>(null)
  const collapse = () => { setAdding(false); setDraft(''); requestAnimationFrame(() => addBtnRef.current?.focus()) }
  const load = () => api.getEventItems(eventId).then(setItems).catch(() => setItems([]))
  useEffect(() => {
    load()
    api.getLists().then(ls => {
      setLists(ls)
      setListId(id => ls.some(l => l.id === id) ? id : (ls.find(l => l.kind === 'todo' && l.purpose !== 'pantry') ?? ls[0])?.id ?? '')
    }).catch(() => setLists([]))
  }, [eventId]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (item: ListItem) => {
    try { await api.updateListItem(item.listId, item.id, { done: !item.done }); load() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not update task'), true) }
  }
  const add = async () => {
    const title = draft.trim()
    if (!title || !listId) return
    setDraft('')
    try { localStorage.setItem(TASK_LIST_KEY, listId) } catch { /* private mode */ }
    try { await api.addListItems(listId, { title, eventId }); load(); announce(t('Added {title}', { title })) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not add task'), true) }
  }
  if ((lists.length === 0 || !canAdd) && items.length === 0) return null
  return (
    <div className={`event-tasks ${items.length === 0 && !adding ? 'is-folded' : ''}`}>
      {items.length > 0 && <h3 className="notes-title">{t('Tasks')}</h3>}
      {items.map(i => (
        <div key={i.id} className={`list-item-row ${i.done ? 'done' : ''}`}>
          <button className={`list-item-check ${i.done ? 'done' : ''}`} onClick={() => toggle(i)} role="checkbox" aria-checked={i.done} aria-label={i.title}>{i.done && <CheckIcon width={20} height={20} />}</button>
          <div className="list-item-body">
            <div className="list-item-title-row"><PriorityBadge p={i.priority} /><div className="list-item-title">{i.title}</div></div>
            <div className="list-item-meta">{i.listName}</div>
          </div>
        </div>
      ))}
      {canAdd && lists.length > 0 && !adding && (
        <button ref={addBtnRef} className="link-btn" style={{ alignSelf: 'flex-start' }} aria-expanded={adding} aria-controls={`tasks-add-${eventId}`}
          onClick={() => setAdding(true)}>{t('+ Add to-do')}</button>
      )}
      {canAdd && lists.length > 0 && adding && (
        // One composite field: text, list chip, go. Escape or leaving it empty folds it back. Capture
        // phase: the sheet's own Escape would close the whole sheet.
        <div id={`tasks-add-${eventId}`} className="task-add" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget) && !draft.trim()) setAdding(false) }}
          onKeyDownCapture={e => { if (e.key === 'Escape') { e.stopPropagation(); collapse() } }}>
          <div className="task-add-field">
            <input type="text" value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} autoFocus
              enterKeyHint="done" placeholder={t('New task')} aria-label={t('New task')} />
            <button type="button" className="task-add-go" onClick={add} disabled={!draft.trim()} aria-label={t('Add to-do')}><PlusIcon width={20} height={20} /></button>
          </div>
          <div className="chip-row task-add-lists" role="radiogroup" aria-label={t('Add to list')}>
            {lists.map(l => (
              <button key={l.id} type="button" role="radio" aria-checked={listId === l.id} className={`chip ${listId === l.id ? 'active' : ''}`} onClick={() => setListId(l.id)}>
                {l.emoji ? <span aria-hidden="true">{l.emoji} </span> : null}{l.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const TRAVEL_PRESETS = [10, 15, 30, 45, 60]

/** Travel time (None / presets / custom minutes) and, once set, "remind me before I need to leave".
 * Kinwall-only: never written to Google/Outlook, so it works on any event. A custom value commits on
 * blur/Enter, so the detail sheet (which saves on change) doesn't save on every keystroke. */
function TravelFields({ minutes, savedMinutes, remind, onChange }: { minutes: number | null; savedMinutes?: number | null; remind: boolean; onChange: (minutes: number | null, remind: boolean) => void }) {
  const [custom, setCustom] = useState(minutes !== null && !TRAVEL_PRESETS.includes(minutes))
  const [draft, setDraft] = useState(minutes ? String(minutes) : '')
  const draftMinutes = Math.min(600, parseInt(draft, 10) || 0) || null
  const savedDraft = savedMinutes === undefined ? undefined : savedMinutes === draftMinutes ? draft : String(savedMinutes ?? '')
  const commit = () => {
    if (draftMinutes !== minutes) onChange(draftMinutes, draftMinutes ? remind : false)
  }
  return (
    <>
      <div className="field">
        <label>{t('Travel time')}</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <Choose hideLabel label={t('Travel time')} value={custom ? 'custom' : minutes === null ? 'none' : minutes} style={{ flex: 1, minWidth: 0 }} onChange={next => {
              const v = next
              if (v === 'custom') { setCustom(true); setDraft(minutes ? String(minutes) : ''); return }
              setCustom(false)
              onChange(v === 'none' ? null : v, v === 'none' ? false : remind)
            }} sheet
            options={[
              { value: 'none', label: t('None') },
              ...TRAVEL_PRESETS.map(m => ({ value: m, label: t('{n} min', { n: m }) })),
              { value: 'custom', label: t('Custom…') },
            ]} />
          {custom && (
            <input type="number" inputMode="numeric" min={1} max={600} value={draft} data-saved-value={savedDraft} placeholder={t('Minutes')} aria-label={t('Travel time in minutes')}
              style={{ width: '7em' }} autoFocus onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit() }} />
          )}
        </div>
        <div className="settings-row-sub">{t('Only in Kinwall — not added to Google/Outlook.')}</div>
      </div>
      {minutes !== null && (
        <Switch checked={remind} onChange={() => onChange(minutes, !remind)} label={t('Remind me before I need to leave')} id="travel-remind-label" />
      )}
    </>
  )
}

export function EventEditSheet({ event, prefill, shared, calendars, offerNewLocal, members, categories, onClose, onSave, parent }: {
  event: EventInstance | null; prefill?: Partial<EventInstance>; calendars: CalendarEntry[]; offerNewLocal: boolean
  /** A parent's or grown-up's own device: a saved event can be made a health visit (with Health on). */
  parent?: boolean
  /** Opened from a share (a flyer or invite): Save to Outings sits beside Add event, with what the flyer said. */
  shared?: OutingExtras
  members: { id: string; name: string; color: string; avatar: string; helper?: boolean }[]; categories: Category[]
  onClose: () => void
  onSave: (body: Partial<EventInstance>, id: string | null, seriesCategory?: { categoryId: string | null; scope: 'occurrence' | 'series' }) => void
}) {
  const writable = calendars // already just the ones this device may add to (writable, on, and allowed)
  const base = event ?? prefill ?? {}
  const eventMinutes = useApp().settings.defaultEventMinutes ?? 60
  const [title, setTitle] = useState(base.title ?? '')
  const [noTitle, setNoTitle] = useState(false) // Add event tapped with no title
  const titleInput = useRef<HTMLInputElement>(null)
  const [allDay, setAllDay] = useState(!!base.allDay)
  const [calendarId, setCalendarId] = useState(base.calendarId ?? (writable.find(c => c.default) ?? writable[0])?.id ?? NEW_LOCAL_CALENDAR)
  const calKind = calendarId === NEW_LOCAL_CALENDAR ? 'local' : calendars.find(c => c.id === calendarId)?.kind
  const remindersEditable = calKind === 'local' || calKind === 'google' || calKind === 'microsoft'
  const [memberIds, setMemberIds] = useState<string[]>(base.memberIds ?? [])
  // Only an explicit override (categorySource 'event'/'series') pre-selects a category here - a
  // keyword/calendar-resolved categoryId shows as "Automatic" with a hint (see autoHint below),
  // same as how the detail sheet's memberScope label distinguishes an explicit tag from a fallback.
  const initialCategoryId = event && (event.categorySource === 'event' || event.categorySource === 'series') ? event.categoryId : null
  const [categoryId, setCategoryId] = useState<string | null>(initialCategoryId)
  // A category on a recurring event usually means every occurrence (a yearly birthday), so the
  // series is the default; the choice only appears once the category actually changes.
  const categoryChanged = categoryId !== initialCategoryId
  const inSeries = !!event?.seriesId
  const [categoryScope, setCategoryScope] = useState<'occurrence' | 'series'>(event?.categorySource === 'event' ? 'occurrence' : 'series')
  const autoHint = event && categoryId === null ? categoryLabel(event, categories) : null
  const [location, setLocation] = useState(base.location ?? '')
  // Notes are plain text; a provider's HTML (from before the server stored it as text) shows as text too.
  const initialNotes = base.description ? stripHtmlToText(base.description).trim() : ''
  const [notes, setNotes] = useState(initialNotes)
  const initialRepeat = repeatChoice(base.rrule)
  const [rrule, setRrule] = useState(initialRepeat)
  // reminderSource says whether the reminders are the event's own or the default. The event's own
  // ones pre-select a matching preset, or show as "keep" when they don't fit one (e.g. 10 min + 1 day
  // from Google); no reminders on an existing event means they were turned off.
  const ownReminders = base.reminderSource === 'event' ? base.reminders ?? [] : null
  const initialReminder = !event || base.reminderSource === 'default' ? 'default'
    : ownReminders === null || ownReminders.length === 0 ? 'none'
    : ownReminders.length === 1 && REMINDER_OPTIONS.some(o => o.minutes[0] === ownReminders[0]) ? String(ownReminders[0])
    : 'keep'
  const [reminder, setReminder] = useState(initialReminder)
  const [travel, setTravel] = useState<{ minutes: number | null; remind: boolean }>({ minutes: base.travelMinutes ?? null, remind: !!base.remindBeforeLeave })
  const [busy, setBusy] = useState(base.busy !== false)

  // All-day values are plain dates ('YYYY-MM-DD', end exclusive): read them as local days, never via
  // new Date('YYYY-MM-DD'), which is UTC midnight and shows the previous day west of UTC.
  const localDay = (d: string) => new Date(d + 'T00:00:00')
  const seedStart = base.start ? (base.allDay ? localDay(base.start) : new Date(base.start)) : new Date()
  const seedEnd = base.end
    ? (base.allDay ? addDays(localDay(base.end), -1) : new Date(base.end)) // all-day end shown inclusive
    : new Date(seedStart.getTime() + eventMinutes * 60000) // the family's new-event length (Settings → Calendars)
  const [startDate, setStartDate] = useState(format(seedStart, 'yyyy-MM-dd'))
  const [startTime, setStartTime] = useState(base.allDay ? '09:00' : format(seedStart, 'HH:mm'))
  const [endDate, setEndDate] = useState(format(seedEnd, 'yyyy-MM-dd'))
  const [endTime, setEndTime] = useState(base.allDay ? addMinutes({ date: '2000-01-01', time: '09:00' }, eventMinutes).time : format(seedEnd, 'HH:mm'))
  // The end follows the start (eventEnd.ts): the default length until someone picks an end (an
  // existing event's, or a link's, counts), then the length they picked.
  const [endPicked, setEndPicked] = useState(!!base.end)
  const moveStart = (date: string, time: string) => {
    if (allDay) { if (date > endDate) setEndDate(date) } // all day: just never let the range invert
    else {
      const end = endAfterStartMove({ date: startDate, time: startTime }, { date: endDate, time: endTime }, { date, time }, eventMinutes, endPicked)
      setEndDate(end.date); setEndTime(end.time)
    }
    setStartDate(date); setStartTime(time)
  }
  const endBeforeStart = allDay ? endDate < startDate : `${endDate}T${endTime}` <= `${startDate}T${startTime}`

  const toggleMember = (id: string) => setMemberIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])

  // Save to Outings (a shared flyer): the sheet's fields plus what the flyer said about cost, tickets and ages.
  const { settings: appSettings, toast } = useApp()
  const outingsOn = appSettings.features.outings !== false
  const [savingOuting, setSavingOuting] = useState(false)
  const saveToOutings = async () => {
    const place = location.trim()
    setSavingOuting(true)
    try {
      const res = await api.saveToOutings({
        title: title.trim(), kind: 'upcoming', startsOn: startDate, endsOn: shared?.endsOn ?? (allDay && endDate > startDate ? endDate : null),
        startTime: allDay ? null : startTime, endTime: allDay ? null : endTime, placeName: place && !/\d/.test(place) ? place : null, address: /\d/.test(place) ? place : null,
        notes: notes.trim() || null, priceCents: shared?.priceCents ?? null, buyBy: shared?.buyBy ?? null, ticketsOnSaleAt: shared?.ticketsOnSaleAt ?? null, ageMin: shared?.ageMin ?? null, ageMax: shared?.ageMax ?? null,
        ...(shared?.ageMax != null && shared.ageMax <= 17 ? { audience: ['kids' as const] } : {}),
      })
      toast(res.summary)
      onClose()
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not save to Outings.'), true) } finally { setSavingOuting(false) }
  }

  const submit = () => {
    if (!title.trim()) { setNoTitle(true); titleInput.current?.focus(); return }
    if (!calendarId) return
    // The menu only knows plain daily/weekly/monthly/yearly: an untouched menu keeps the real rule
    // (e.g. FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR) instead of flattening it.
    const rruleStr = rrule === initialRepeat && base.rrule ? base.rrule : repeatRule(rrule)
    if (endBeforeStart) return
    let start: string, end: string
    if (allDay) {
      start = startDate
      end = format(addDays(localDay(endDate), 1), 'yyyy-MM-dd') // stored exclusive
    } else {
      start = new Date(`${startDate}T${startTime}:00`).toISOString()
      end = new Date(`${endDate}T${endTime}:00`).toISOString()
    }
    // Server's EventInput.location is string|undefined (not nullable) — send undefined, not null, when empty.
    // Only send categoryId when it changed, so saving an unrelated edit never pins the auto category.
    // On a series it goes as its own scoped PATCH, leaving the rest of the edit on this occurrence.
    const body: Partial<EventInstance> = { title: title.trim(), calendarId, location: location.trim() || undefined, rrule: rruleStr }
    // Only send people when they changed: re-sending the inherited list would pin it as a per-event
    // tag, so "From the calendar" events stopped following the calendar after any unrelated edit.
    const initialMembers = base.memberIds ?? []
    if (!event || memberIds.length !== initialMembers.length || memberIds.some(id => !initialMembers.includes(id))) body.memberIds = memberIds
    // A repeating event opens on one occurrence; sending its dates back unchanged would restart the
    // whole series there and drop the earlier occurrences. Only send the timing when it was edited.
    const timingChanged = !event || allDay !== !!event.allDay || start !== (event.allDay ? event.start : new Date(event.start).toISOString())
      || end !== (event.allDay ? event.end : new Date(event.end).toISOString())
    if (timingChanged) Object.assign(body, { allDay, start, end })
    if (categoryChanged && !inSeries) body.categoryId = categoryId
    // Only when changed (same "don't pin an inherited value" reasoning as memberIds). On Google and
    // Outlook this writes the reminder to the event there.
    if (remindersEditable && reminder !== initialReminder && reminder !== 'keep') {
      body.reminders = reminder === 'default' ? null : reminder === 'none' ? [] : [Number(reminder)]
    }
    // Kinwall-only, so it rides along on any calendar; only sent when changed.
    const travelMinutes = allDay ? null : travel.minutes
    if (travelMinutes !== (base.travelMinutes ?? null)) body.travelMinutes = travelMinutes
    if ((travelMinutes !== null && travel.remind) !== !!base.remindBeforeLeave) body.remindBeforeLeave = travelMinutes !== null && travel.remind
    // Only when changed: an Outlook event shown as tentative or away stays that way after other edits.
    if (busy !== (base.busy !== false)) body.busy = busy
    // Only when changed (new events: when there are any), so other edits never rewrite a synced
    // event's notes and its formatting there. '' clears them.
    if (event ? notes.trim() !== initialNotes : notes.trim()) body.description = notes.trim()
    onSave(body, event?.id ?? null, categoryChanged && inSeries ? { categoryId, scope: categoryScope } : undefined)
  }

  return (
    <Sheet title={event ? t('Edit event') : t('New event')} onClose={onClose} dirty="auto"
      actions={<>
        {shared && outingsOn && <button className="btn btn-secondary" onClick={() => void saveToOutings()} disabled={endBeforeStart || !title.trim() || savingOuting}>🎟 {t('Save to Outings')}</button>}
        <button className="btn btn-primary btn-block" onClick={submit} disabled={endBeforeStart}>{event ? t('Save') : t('Add event')}</button>
      </>}>
      <div className="field">
        <label htmlFor="event-title">{t('Title')}</label>
        <input id="event-title" ref={titleInput} type="text" value={title} onChange={e => { setTitle(e.target.value); setNoTitle(false) }} placeholder={t('Event title')} autoFocus={!event} /* new events only: on a phone, opening Edit shouldn't throw up the keyboard */
          aria-invalid={noTitle || undefined} aria-describedby={noTitle ? 'event-title-error' : undefined} />
        {noTitle && <p className="field-error" id="event-title-error" role="alert">{t('Add a title.')}</p>}
      </div>
      <Switch checked={allDay} onChange={() => setAllDay(v => !v)} label={t('All day')} id="event-allday-label" />
      <div className={allDay ? 'row-2' : 'row-datetime'}>
        <div className="field">
          <label htmlFor="event-start-date">{t('Starts')}</label>
          <input id="event-start-date" type="date" value={startDate} onChange={e => { if (e.target.value) moveStart(e.target.value, startTime) }} />
        </div>
        {!allDay && (
          <div className="field">
            <label>&nbsp;</label>
            <input type="time" value={startTime} onChange={e => { if (e.target.value) moveStart(startDate, e.target.value) }} aria-label={t('Start time')} />
          </div>
        )}
        <div className="field">
          <label htmlFor="event-end-date">{t('Ends')}</label>
          <input id="event-end-date" type="date" value={endDate} min={startDate} onChange={e => { setEndDate(e.target.value); setEndPicked(true) }}
            aria-invalid={endBeforeStart || undefined} aria-describedby={endBeforeStart ? 'event-end-error' : undefined} />
        </div>
        {!allDay && (
          <div className="field">
            <label>&nbsp;</label>
            <input type="time" value={endTime} onChange={e => { setEndTime(e.target.value); setEndPicked(true) }} aria-label={t('End time')}
              aria-invalid={endBeforeStart || undefined} aria-describedby={endBeforeStart ? 'event-end-error' : undefined} />
          </div>
        )}
      </div>
      {endBeforeStart && <p className="field-error" id="event-end-error" role="alert">{t('The end has to be after the start.')}</p>}
      {!event && <div className="field">
        <label>{t('Calendar')}</label>
        <Choose hideLabel label={t('Calendar')} value={calendarId} onChange={setCalendarId} sheet
          options={[
            ...writable.map(c => ({ value: c.id, label: c.name })),
            ...(!event && offerNewLocal ? [{ value: NEW_LOCAL_CALENDAR, label: t('Kinwall only (not synced)') }] : []),
          ]} />
      </div>}
      <div className="field">
        <label htmlFor="event-location">{t('Location (optional)')}</label>
        <input id="event-location" type="text" value={location} onChange={e => setLocation(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="event-notes">{t('Notes (optional)')}</label>
        <textarea id="event-notes" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('What to bring, a link, a gate code')} />
      </div>
      <div className="field">
        <label>{t('Who')}</label>
        <div className="chip-row">
          {members.filter(m => !m.helper).map(m => ( // people and pets: pets can be tagged on events
            <button key={m.id} className={`chip ${memberIds.includes(m.id) ? 'active' : ''}`} aria-pressed={memberIds.includes(m.id)} style={{ ['--chip-color' as string]: m.color }} onClick={() => toggleMember(m.id)}>
              <ChipFace m={m} /> {m.name}
            </button>
          ))}
        </div>
        <HelperChips members={members} selected={memberIds} onToggle={toggleMember} />
        {members.some(m => m.helper) && !memberIds.length && <p className="field-hint">{t('Nobody picked: it’s for the family. Helpers see it only when you pick them.')}</p>}
      </div>
      {/* Most events need only a title, a time and who: the rest folds away, saying what's set. */}
      <details className="settings-disclosure event-more">
        <summary>{[t('More options'), rrule && { daily: t('Repeats daily'), weekly: t('Repeats weekly'), monthly: t('Repeats monthly'), yearly: t('Repeats yearly') }[rrule], !busy && tc('busy', 'Free'), !allDay && travel.minutes && t('{n} min travel', { n: travel.minutes }),
          categories.find(c => c.id === categoryId)?.name].filter(Boolean).join(' · ')}</summary>
      {remindersEditable && (
        <div className="field">
          <label>{t('Reminder')}</label>
          <Choose hideLabel label={t('Reminder')} value={reminder} onChange={setReminder} sheet
            options={[
              ...(initialReminder === 'keep' ? [{ value: 'keep', label: reminderLabel(ownReminders) ?? t('None') }] : []),
              ...(calKind !== 'microsoft' ? [{ value: 'default', label: calKind === 'google' ? t('Google calendar default') : t('Family default') }] : []),
              ...REMINDER_OPTIONS.map(o => ({ value: o.value, label: tm(o.label) })),
            ]} />
        </div>
      )}
      <div className="field">
        <label htmlFor="event-show-as">{t('Show as')}</label>
        <Choose hideLabel label={t('Show as')} id="event-show-as" value={busy ? 'busy' : 'free'} onChange={next => setBusy(next === 'busy')}
          options={[
            { value: 'busy', label: t('Busy') },
            { value: 'free', label: t("Free (doesn't block time)") },
          ]} />
      </div>
      {!allDay && <TravelFields minutes={travel.minutes} remind={travel.remind} onChange={(minutes, remind) => setTravel({ minutes, remind })} />}
      <div className="field">
        <label>{t('Repeat')}</label>
        <Choose hideLabel label={t('Repeat')} value={rrule} onChange={next => setRrule(next as RepeatChoice)}
          options={[
            { value: '', label: t('Does not repeat') },
            { value: 'daily', label: t('Daily') },
            { value: 'weekly', label: t('Weekly') },
            { value: 'monthly', label: t('Monthly') },
            { value: 'yearly', label: t('Yearly') },
          ]} />
      </div>
      <div className="field">
        <label>{t('Category')}</label>
        <Choose hideLabel label={t('Category')} value={categoryId ?? ''} onChange={next => setCategoryId(next || null)} sheet
          options={[
            { value: '', label: t('Automatic') },
            ...categories.map(c => ({ value: c.id, label: `${c.emoji ? `${c.emoji} ` : ''}${c.name}` })),
          ]} />
        {autoHint && <div className="settings-row-sub">{autoHint}</div>}
        {inSeries && categoryChanged && (
          <Segmented label={t('Apply the category to')} style={{ marginTop: 10 }} value={categoryScope} onChange={setCategoryScope}
            options={[{ key: 'series', label: t('All events') }, { key: 'occurrence', label: t('This event') }]} />
        )}
      </div>
      </details>
      {event && parent && trackerKinds(appSettings).includes('health') && <EventHealthVisit event={event} show="make" />}
    </Sheet>
  )
}

const VIEW_ICONS: Record<CalendarView, typeof CalendarIcon> = { day: DayViewIcon, week: ThreeDayViewIcon, month: CalendarIcon, schedule: ListIcon }

/** A phone at big text (or a 320px phone), where Calendar's view switch doesn't fit inline: one
 * button shows the view and opens a sheet of Day, 3 Day, Month and Schedule. */
function ViewPicker({ value, onChange }: { value: CalendarView; onChange: (v: CalendarView) => void }) {
  const [open, setOpen] = useState(false)
  const Icon = VIEW_ICONS[value]
  return (
    <>
      <button type="button" className="btn btn-secondary view-pick" aria-haspopup="dialog" aria-label={t('Calendar view: {view}', { view: viewLabel(value, true) })} onClick={() => setOpen(true)}>
        <Icon width={18} height={18} /><span>{viewLabel(value, true)}</span><ChevronDown width={16} height={16} />
      </button>
      {open && (
        <Sheet title={t('Calendar view')} onClose={() => setOpen(false)}>
          <div className="sheet-links">
            {CALENDAR_VIEWS.map(v => {
              const VIcon = VIEW_ICONS[v]
              return (
                <button key={v} type="button" className="sheet-link" aria-pressed={v === value} onClick={() => { onChange(v); setOpen(false) }}>
                  <VIcon /><span>{viewLabel(v, true)}<small>{viewHint(v, true)}</small></span>{v === value && <CheckIcon className="pick-check" />}
                </button>
              )
            })}
          </div>
        </Sheet>
      )}
    </>
  )
}
