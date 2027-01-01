import BirthdayWelcome from './BirthdayWelcome.tsx'
import WrappedBanner from './WrappedBanner.tsx'
import { openJournal } from './pageNavigation.ts'
import { holdAwake } from './wakeLock.ts'
import { Suspense, lazy, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { navRailFit } from './navRailFit.ts'
import { hashPath } from './hashQuery.ts'
import { healthAccess, healthHref, healthRedirect, isHealthLink, medicinesNavTab, type HealthAccess } from './healthNavigation.ts'
import { encode } from 'uqr'
import { inAppShareHash, shareCodeOfHash } from './shareLink.ts'
import { isOpenStay, isStayLinkPage } from './stayLink.ts'
import { incomingVillageInvite, isVillageInvitePage } from './villageInvite.ts'
import { api, checkKey, clearKey, getKey, OFFLINE_MESSAGE, onSynced, setAdminKey, setKey, useOffline, usePoll, useSaveState, verifyAdminKey, ApiError, MOCK } from './api.ts'
import { dayStartDue } from './medications.ts'
import { AppContext, useApp, type ToastAction } from './AppContext.tsx'
import type { Category, Member, Settings } from './types.ts'
import { rewardsOn, trackerKinds } from './types.ts'
import { BookIcon, HeartIcon, CalendarIcon, MoreIcon, BrushIcon, HomeIcon, ChoreIcon, CloudOffIcon, GiftIcon, ListIcon, MealIcon, MoonIcon, PersonIcon, SettingsIcon, TicketIcon, WrenchIcon, SchoolIcon, LuggageIcon } from './icons.tsx'
import CalendarView from './Calendar.tsx'
import Chores from './Chores.tsx'
import Contacts from './Contacts.tsx'
import Outings from './Outings.tsx'
import Upkeep from './Upkeep.tsx'
import School from './School.tsx'
import GetStuffDone from './GetStuffDone.tsx'
import { pinnedNow } from './getStuffDone.ts'
import Trackers from './Trackers.tsx'
import { shownActivities } from './activityConfig.ts'
import { DeviceKindSelect, SeesFamilySwitch } from './settingsControls.tsx'
import { readSetupResume, resumeAtPasskey } from './setupResume.ts'
import { SHORT_LANDSCAPE, WIDE_BOTTOM_BAR, useIsPhone, useMediaQuery, usePhoneHeader } from './useIsPhone.ts'
import { useNavMode, type NavMode } from './useNavMode.ts'
import { readDeviceAppearance, setDeviceAppearance, useDeviceAppearance, useTheme, type LockedView } from './useTheme.ts'
import { lockedOut, meSlot, namesNoPage, navBadgeCount, restingHash, startHash } from './calendarViews.ts'
import { deviceKindHint, idleWaits, isSharedWall, isWallScreen, nightScreenDue, parseDeviceKind, remoteNightAction, remoteNightKey, wallDefaultsOn, type RemoteNight } from './wallScreen.ts'
import { pickAfterIdle } from './actingAs.ts'
import { PIN_RE, pinWaitMs, pressPinKey } from './quietPin.ts'
import { inkFor } from './color.ts'
import { loginWithPasskey, passkeysSupported, registerPasskey } from './webauthn.ts'
import { announce } from './a11y.tsx'
import { DialogProvider, useDialog } from './dialog.tsx'
import { expireSigninCookie, resolveKeyLink, takeKeyLink } from './keyLink.ts'
import NotificationBell from './Notifications.tsx'
const InboxButton = lazy(() => import('./Inbox.tsx')) // the quick-capture inbox, parents only
import { InstallNudge } from './Install.tsx'
import { latestOnly } from './latest.ts'
import { appPlatform, inNativeApp, tellAppHere, tellAppLeaveDemo, tellAppNight, tellAppSignedOut } from './native.ts'
import { HelpButton } from './Help.tsx'
import Slideshow, { SAVER_PREVIEW_EVENT, SAVER_START_EVENT } from './Screensaver.tsx'
import { TimerButton, TimerHost } from './Timers.tsx'
import { CLOCK_SPOTS, nextSpot, spotStyle, type Spot } from './nightClock.ts'
import SnapshotSheet from './Snapshot.tsx'
import Sheet from './Sheet.tsx'
import { unsavedSheets } from './sheetHistory.ts'
import { useDeviceIdentity } from './deviceIdentity.ts'
import { LeaveByLiveActivity } from './NowNext.tsx'
import { MedicationLiveActivity } from './TakeNow.tsx'
import { formatTime, resolveHour12, setHour12 } from './timeFormat.ts'
import { intlLocale, lang, msg, pickLang, rememberLang, setCurrency, setLang, t, tc, tn, tm } from './i18n.ts'
import { helpersLast, shownIds } from './family.ts'
import { dateKey } from './date.ts'
import { nightFieldsFor, nightSources } from './saverSources.ts'
import { onMinute } from './minuteTick.ts'
import { lastUpdatedText, toastOnceOnline } from './dataAge.ts'
import { shellIsNewer, shellUrl } from './appUpdate.ts'
import { clockTimeZone } from './timezone.ts'
import { Brand } from './Brand.tsx'
import { applyScreenScale, appliedScale } from './screenScale.ts'
import { Face, FacePic } from './Face'
import { useBackClose } from './backStack.ts'
import { rich } from './rich.tsx'

// Shared import functions let every browser and native web view prepare its screens after startup;
// web views cannot rely on a service worker for offline navigation.
const screenLoaders = {
  RoutineMode: () => import('./RoutineMode.tsx'),
  Lists: () => import('./Lists.tsx'),
  Meals: () => import('./Meals.tsx'),
  Activities: () => import('./Activities.tsx'),
  Rewards: () => import('./Rewards.tsx'),
  SettingsView: () => import('./Settings.tsx'),
  AuthorizeScreen: () => import('./Authorize.tsx'),
  Setup: () => import('./Setup.tsx'),
  Profile: () => import('./Profile.tsx'),
  Wrapped: () => import('./Wrapped.tsx'),
  Journal: () => import('./Journal.tsx'),
  Insights: () => import('./Insights.tsx'),
  Medications: () => import('./Medications.tsx'),
  Health: () => import('./Health.tsx'),
  Trips: () => import('./Trips.tsx'),
  Away: () => import('./Away.tsx'),
}
const RoutineMode = lazy(screenLoaders.RoutineMode)
const WrappedPage = lazy(screenLoaders.Wrapped)
const Trips = lazy(screenLoaders.Trips)
const Away = lazy(screenLoaders.Away)
const Lists = lazy(screenLoaders.Lists)
const Meals = lazy(screenLoaders.Meals)
const Activities = lazy(screenLoaders.Activities)
const Rewards = lazy(screenLoaders.Rewards)
const SettingsView = lazy(screenLoaders.SettingsView)
const StayLinkPage = lazy(() => import('./StayLinkPage.tsx'))
const VillageInvitePage = lazy(() => import('./VillageInvitePage.tsx'))
const AuthorizeScreen = lazy(screenLoaders.AuthorizeScreen)
const Setup = lazy(screenLoaders.Setup)
const Profile = lazy(screenLoaders.Profile)
const Journal = lazy(screenLoaders.Journal)
const Insights = lazy(screenLoaders.Insights)
const Medications = lazy(screenLoaders.Medications)
const Health = lazy(screenLoaders.Health)

/** A translated sentence with React nodes (bold names) for its {placeholders}. */

const NAV_ITEMS = [
  { key: 'home', href: '#/home', label: msg('Home'), Icon: HomeIcon },
  { key: 'calendar', href: '#/calendar', label: msg('Calendar'), Icon: CalendarIcon }, // opens the view this device used last
  { key: 'chores', href: '#/chores', label: msg('Chores'), Icon: ChoreIcon },
  { key: 'lists', href: '#/lists', label: msg('Lists'), Icon: ListIcon },
  { key: 'contacts', href: '#/contacts', label: msg('Contacts'), Icon: PersonIcon },
  { key: 'meals', href: '#/meals', label: msg('Meals'), Icon: MealIcon },
  { key: 'outings', href: '#/outings', label: msg('Outings'), Icon: TicketIcon },
  { key: 'upkeep', href: '#/upkeep', label: msg('Upkeep'), Icon: WrenchIcon },
  { key: 'trips', href: '#/trips', label: msg('Trips'), Icon: LuggageIcon },
  { key: 'school', href: '#/school', label: msg('School'), Icon: SchoolIcon },
  { key: 'trackers', href: '#/trackers', label: msg('Trackers'), Icon: BookIcon },
  { key: 'health', href: healthHref(), label: msg('Health'), Icon: HeartIcon },
  { key: 'activities', href: '#/activities', label: msg('Activities'), Icon: BrushIcon },
  // After the everyday views, so a phone's bottom bar keeps its four and Rewards sits under More.
  { key: 'rewards', href: '#/rewards', label: msg('Rewards'), Icon: GiftIcon },
  { key: 'settings', href: '#/settings', label: msg('Settings'), Icon: SettingsIcon },
] as const

/** The nav's "nooks": areas of their own with several parts inside. Only a heading in the phone's More list. */
const NOOKS = new Set(['meals', 'outings', 'upkeep', 'trips', 'school', 'trackers', 'health', 'activities'])

type NavItem = { key: string; href: string; label: string; Icon: (p: object) => ReactNode }

/** The nav items this family has on (Settings → Features); Activities goes when every activity is
 * off and no added activity (`plugins`) is on, and Rewards goes with its own switch or with chores
 * and points. A display with Lock view loses Home or Calendar (calendarViews.ts lockedOut). A
 * member's own device gets "Me" (their profile): after Chores on a kid's device (`kid`), so it stays
 * on a phone's bottom bar, after Lists on a grown-up's (meSlot), and "Journal" while check-ins are on. */
function navItems(s: Settings, me?: Member | null, plugins = false, lock?: LockedView, kid = false, health: HealthAccess = 'unavailable'): NavItem[] {
  const items: NavItem[] = NAV_ITEMS.filter(i => !lockedOut(i.key, lock)).filter(i => i.key === 'chores' ? s.features.chores : i.key === 'rewards' ? rewardsOn(s) : i.key === 'lists' ? s.features.lists : i.key === 'contacts' ? s.features.contacts : i.key === 'meals' ? s.features.meals : i.key === 'outings' ? s.features.outings !== false : i.key === 'upkeep' ? s.features.upkeep !== false : i.key === 'trips' ? !!s.features.trips : i.key === 'school' ? !!s.features.school : i.key === 'trackers' ? trackerKinds(s).length > 0 : i.key === 'health' ? health === 'available' : i.key === 'activities' ? shownActivities(s).length > 0 || plugins : true)
  if (me) items.splice(meSlot(items.map(i => i.key), kid), 0, { key: 'profile', href: `#/profile/${me.id}`, label: msg('Me'), Icon: () => me.picture ? <Face m={me} className="nav-me nav-me-pic" aria-hidden="true" /> : <span className="nav-me" aria-hidden="true">{me.avatar || me.name[0]}</span> })
  // Their journal, just before Settings: on a phone it sits under More, so the everyday tabs keep their place.
  if (me && s.features.checkIns) items.splice(items.findIndex(i => i.key === 'settings'), 0, { key: 'journal', href: `#/journal/${me.id}`, label: msg('Journal'), Icon: () => <span className="nav-me" aria-hidden="true">📓</span> })
  return items
}

/** Where to send a link to a screen whose feature is off (a bookmark, a push, an old tab), or one
 * that moved, or one a locked display can't show (`lock`), or null. `plugins`: an added activity is
 * on (null while that's not known yet). */
function featureRedirect(s: Settings, section: string, sub: string | undefined, plugins: boolean | null = null, lock?: LockedView): string | null {
  const rest = restingHash(lock)
  if (lockedOut(section, lock)) return rest
  if (section === 'activities' && sub === 'rewards') return '#/rewards' // rewards used to be an activity
  if (section === 'medications' && !s.medications) return rest
  if ((section === 'journal' || section === 'insights') && !s.features.checkIns) return rest
  if (section === 'activities' && sub === 'plugin') return null // an activity chore's play link works whatever else is on
  if (section === 'chores' || section === 'rewards' || section === 'lists' || section === 'contacts' || section === 'meals' || section === 'outings' || section === 'upkeep' || section === 'trips' || section === 'school' || section === 'trackers' || section === 'activities') {
    if (!navItems(s, null, plugins !== false).some(i => i.key === section)) return rest
    if (section === 'trackers') { const on = trackerKinds(s); return sub && !on.includes(sub) && !(sub === 'library' && on.includes('reading')) ? `#/trackers/${on[0]}` : null } // the library comes with Reading
    if (sub && section === 'activities' && sub !== 'plugin' && !shownActivities(s).some(a => a.key === sub)) return '#/activities'
  }
  return null
}

/** A phone's bottom bar fits five tabs: past that, the first four plus More, which lists the rest. A
 * phone on its side has room for seven 44px rail buttons, so its rail does the same at seven, and
 * so does a cast screen's rail of bigger buttons. */
const MAX_TABS = 5
const MAX_WIDE_TABS = 8 // a portrait tablet or wall: seven and More
const MAX_SHORT_RAIL = 7

function Nav({ tab, mode, items, toApprove = 0, rewardRequests = 0 }: { tab: string; mode: NavMode; items: NavItem[]; toApprove?: number; rewardRequests?: number }) {
  const [more, setMore] = useState(false)
  const rail = useRef<HTMLElement>(null), measure = useRef<HTMLDivElement>(null)
  const [railLimit, setRailLimit] = useState(Infinity)
  const itemKeys = items.map(item => item.key).join(',')
  useLayoutEffect(() => {
    const nav = rail.current, sizes = measure.current
    if (mode === 'bottom' || !nav || !sizes) return
    const fit = () => {
      const style = getComputedStyle(nav)
      const heights = [...sizes.children].map(child => child.getBoundingClientRect().height)
      const moreHeight = heights.pop() ?? 44
      const available = nav.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      setRailLimit(navRailFit(available, heights, parseFloat(style.rowGap) || 0, moreHeight))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(nav); observer.observe(sizes)
    return () => observer.disconnect()
  }, [mode, itemKeys])
  // A cast screen (a Nest Hub, 600px tall) too: its rail buttons are drawn big, so seven fit, the rest under More.
  const cast = !!useDeviceAppearance().cast
  const shortRail = useMediaQuery('(max-height: 500px) and (orientation: landscape)') || cast
  // Parent devices: what's waiting for an OK, each thing on one badge (navBadgeCount).
  const count = (key: string) => navBadgeCount(key, items.map(i => i.key), toApprove, rewardRequests)
  const badgeFor = (n: number) => n > 0
    ? <><span className="nav-badge" aria-hidden="true">{n > 9 ? '9+' : n}</span><span className="sr-only">{t(', {n} to approve', { n })}</span></>
    : null
  const badge = (key: string) => badgeFor(count(key))
  const bottom = mode === 'bottom'
  const wideBar = useMediaQuery(WIDE_BOTTOM_BAR)
  const max = bottom ? (wideBar ? MAX_WIDE_TABS : MAX_TABS) : Math.min(railLimit, shortRail ? MAX_SHORT_RAIL : Infinity)
  const overflow = items.length > max
  const shown = overflow ? items.slice(0, max - 1) : items
  const rest = overflow ? items.slice(max - 1) : []
  const inRest = rest.some(i => i.key === tab)
  // The page you're on, when it's under More, takes More's place so "you are here" shows (it still opens More).
  const here = rest.find(i => i.key === tab)
  const MoreSlotIcon = here?.Icon ?? MoreIcon
  const moreWord = here ? tm(here.label) : t('More')
  const btn = bottom ? 'tab-btn' : 'nav-rail-btn'
  return (
    <nav ref={rail} className={bottom ? 'tab-bar' : `nav-rail nav-rail-${mode}`} aria-label={t('Main')}>
      {!bottom && <div ref={measure} className="nav-rail-measure" aria-hidden="true">
        {items.map(item => <div key={item.key} className="nav-rail-btn"><item.Icon /><span>{tm(item.label)}</span></div>)}
        <div className="nav-rail-btn"><MoreIcon /><span>{t('More')}</span></div>
      </div>}
      {shown.map(item => (
        <a key={item.key} href={item.href} onClick={item.key === 'journal' ? openJournal : undefined} className={`${btn} ${tab === item.key ? 'active' : ''}`} aria-current={tab === item.key ? 'page' : undefined}><item.Icon />{bottom ? ` ${tm(item.label)}` : <span>{tm(item.label)}</span>}{badge(item.key)}</a>
      ))}
      {overflow && (
        <button className={`${btn} ${inRest ? 'active' : ''}`} aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(true)}
          aria-label={inRest ? t('More, showing {tab}', { tab: tm(rest.find(i => i.key === tab)!.label) }) : t('More')}>
          <MoreSlotIcon />{bottom ? ` ${moreWord}` : <span>{moreWord}</span>}{badgeFor(Math.max(0, ...rest.map(i => count(i.key))))}
        </button>
      )}
      {more && (
        <Sheet title={t('More')} onClose={() => setMore(false)}>
          <div className="more-list">
            {rest.map((item, i) => (<Fragment key={item.key}>
              {/* "Nooks": the spaces with several parts inside (Meals, Outings, Trackers, Activities) get a heading. */}
              {NOOKS.has(item.key) && !NOOKS.has(rest[i - 1]?.key ?? '') && <h3 className="more-heading">{t('Nooks')}</h3>}
              <a className={`more-row ${tab === item.key ? 'active' : ''} ${!NOOKS.has(item.key) && NOOKS.has(rest[i - 1]?.key ?? '') ? 'more-after-group' : ''}`} href={item.href} aria-current={tab === item.key ? 'page' : undefined}
                onClick={e => { setMore(false); if (item.key === 'journal') openJournal(e) }}>
                <item.Icon /> <span>{tm(item.label)}</span>{badge(item.key)}
              </a>
            </Fragment>))}
          </div>
        </Sheet>
      )}
    </nav>
  )
}

const IDLE_MS = 2 * 60 * 1000
export const IDLE_RESET_EVENT = 'kinwall:idle-reset'

function useHash() {
  const [hash, setHash] = useState(() => location.hash)
  useEffect(() => {
    const onHash = () => {
      setHash(location.hash)
      if (!incomingVillageInvite(location.hash) && !isVillageInvitePage(location.hash) && !isStayLinkPage(location.hash) && !isOpenStay(location.hash)) tellAppHere()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return hash
}

/** Recipe links in the app (shareLink.ts): #/r/{code} opens that recipe when it's one of the family's,
 * else the page everyone sees (it says when a link isn't shared). A tap on one of this server's /r/
 * links inside the app goes the same way instead of to the public page. Signed out, the sign-in shows
 * and #/r/ waits for it. */
function useShareLinks(hasKey: boolean) {
  useEffect(() => {
    if (!hasKey) return
    const open = () => {
      const code = shareCodeOfHash(location.hash)
      if (code === null) return
      api.findSharedRecipe(code).then(
        r => location.replace(`#/meals?recipe=${encodeURIComponent(r.recipeId)}`),
        () => { if (!MOCK) location.replace(`/r/${encodeURIComponent(code)}`) },
      )
    }
    const tap = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      const hash = a instanceof HTMLAnchorElement ? inAppShareHash(a.href, location.origin) : null
      if (hash) { e.preventDefault(); location.hash = hash }
    }
    open()
    window.addEventListener('hashchange', open)
    document.addEventListener('click', tap)
    return () => { window.removeEventListener('hashchange', open); document.removeEventListener('click', tap) }
  }, [hasKey])
}

/** A new build deployed while this tab stayed open (sw.js caches nothing, so a reload is all it
 * takes). Refetches the app shell and checks it still references the script this page loaded — the
 * server's package.json version rarely changes between deploys, so that's no signal. A wall
 * display reloads itself on its next idle reset; everyone else gets a "tap to reload" banner. */
function useUpdateAvailable(enabled: boolean, scope: string) {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const mine = (document.querySelector('script[src*="/assets/"]') as HTMLScriptElement | null)?.src.split('/').pop()
    if (!mine) return
    const check = () => fetch(shellUrl(), { cache: 'no-store' }).then(r => r.ok ? r.text() : '')
      .then(html => { if (shellIsNewer(html, mine)) setStale(true) })
      .catch(() => { /* offline: try again later */ })
    const onVis = () => { if (document.visibilityState === 'visible') check() }
    check()
    const id = setInterval(check, 10 * 60 * 1000)
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVis) }
  }, [enabled])
  useEffect(() => {
    if (!stale) return
    const onIdle = () => { if (scope === 'display' && !document.querySelector('.sheet')) location.reload() }
    window.addEventListener(IDLE_RESET_EVENT, onIdle)
    return () => window.removeEventListener(IDLE_RESET_EVENT, onIdle)
  }, [stale, scope])
  return stale
}

const PREVIEW_MS = 20 * 1000
const NIGHT_POLL_MS = 10 * 1000
const DAY_STARTED_KEY = 'kinwall-day-started' // the day this device last told the server its person's day started
const CLOCK_MOVE_MS = 3 * 60 * 1000

/** Night hours: a resting wall screen (wallScreen.ts nightScreenDue) shows a dim clock that moves around (or
 * a dim slideshow - see Screensaver.tsx; the family's choice or the screen's own). Any touch keeps it
 * awake for WAKE_MS. SAVER_PREVIEW_EVENT shows it for 20 s on any device so an admin can see what the
 * wall will do; SAVER_START_EVENT (the header's Night screen button) shows it until a tap or key.
 * With the family's night PIN set, a tap during night hours shows PinKeypad instead of waking;
 * the preview and the Night screen button never ask for it (outside night hours). */
function QuietOverlay({ settings, wall, remote, rest }: { settings: Settings; wall: boolean; remote: RemoteNight | undefined; rest: string }) {
  const device = useDeviceAppearance()
  const [now, setNow] = useState(new Date())
  const lastActive = useRef(0) // 0 = asleep from the start if loaded mid-window
  const [drift, setDrift] = useState<Spot>(CLOCK_SPOTS.center)
  const [manual, setManual] = useState<'' | 'preview' | 'hold'>('')
  const preview = manual === 'preview'
  const [keypad, setKeypad] = useState(false)
  const pinLocked = useRef(false) // mirrors `locked` below for the listeners
  const showing = useRef(false) // mirrors `asleep` below
  useEffect(() => {
    const touch = (e: Event) => {
      // While the night screen shows, a pointer wakes it on the overlay's own click (below), so the
      // whole tap lands on the overlay and never on what's underneath (a chore, an event). Keys
      // reach the overlay too: it takes focus when it shows (below).
      if (showing.current && e.type === 'pointerdown') return
      setManual('')
      if (pinLocked.current) { setKeypad(true); return }
      lastActive.current = Date.now(); setNow(new Date())
    }
    const events = ['pointerdown', 'keydown']
    events.forEach(ev => window.addEventListener(ev, touch))
    const stopTick = onMinute(() => setNow(new Date()))
    const onPreview = () => { setManual('preview'); announce(t('Previewing the Night screen for 20 seconds. Tap or press Escape to end.')) }
    const onStart = () => { setManual('hold'); if (hashPath(location.hash) !== hashPath(rest)) location.hash = rest; announce(t('Night screen on. Tap or press any key to end.')) }
    window.addEventListener(SAVER_PREVIEW_EVENT, onPreview)
    window.addEventListener(SAVER_START_EVENT, onStart)
    return () => { stopTick(); events.forEach(ev => window.removeEventListener(ev, touch)); window.removeEventListener(SAVER_PREVIEW_EVENT, onPreview); window.removeEventListener(SAVER_START_EVENT, onStart) }
  }, [rest])
  useEffect(() => {
    if (!preview) return
    const id = setTimeout(() => setManual(''), PREVIEW_MS)
    return () => clearTimeout(id)
  }, [preview])
  useEffect(() => { holdAwake('night-screen', manual === 'hold') }, [manual])
  // Remote Night screen (Home Assistant, a parent, a connected app): "on" starts it like the 🌙
  // button, "off" (or running out) ends it. Only on a change, so a local tap keeps it awake.
  const seenRemote = useRef<string | undefined>(undefined)
  const remoteKey = remote === undefined ? undefined : remoteNightKey(remote)
  useEffect(() => {
    const action = remoteNightAction(seenRemote.current, remote, wall)
    if (!wall || remote === undefined) return
    seenRemote.current = remoteNightKey(remote)
    if (action === 'start') window.dispatchEvent(new Event(SAVER_START_EVENT))
    else if (action === 'stop') setManual(m => (m === 'hold' ? '' : m))
  }, [remoteKey, wall]) // eslint-disable-line react-hooks/exhaustive-deps
  const due = nightScreenDue({ ...settings, wall, now, lastActive: lastActive.current })
  const locked = settings.quietPin && due
  useEffect(() => { pinLocked.current = locked }, [locked])
  const wake = useCallback(() => { lastActive.current = Date.now(); setNow(new Date()); setKeypad(false) }, [])
  const hideKeypad = useCallback(() => setKeypad(false), [])
  const asleep = !!manual || due
  useEffect(() => { tellAppNight(asleep); return () => tellAppNight(false) }, [asleep])
  const overlay = useRef<HTMLDivElement>(null)
  useEffect(() => { showing.current = asleep; if (asleep) overlay.current?.focus({ preventScroll: true }) }, [asleep])
  const activate = () => { setManual(''); if (pinLocked.current) setKeypad(true); else wake() }
  useBackClose(() => { if (keypad) hideKeypad(); else activate() }, asleep) // the app's Back button: like a tap
  // Photos turned off (Settings → Features) or Google Photos not ready: the other picks, or nature pictures.
  const night = { ...device, ...nightFieldsFor(device, settings.nightLook) } // this screen's own, or the family's
  const sources = nightSources(night.saverSources ?? [], { photos: settings.features.photos, paint: settings.features.paint, googlePhotos: settings.googlePhotos, photoFolder: settings.photoFolder })
  const fixed = night.clockPos && CLOCK_SPOTS[night.clockPos]
  const corners = sources.length > 0 // over a slideshow the small clock keeps to the corners
  useEffect(() => {
    // "Moves around" (the default burn-in guard): a new spot every few minutes, faded in (.night-spot).
    if (!asleep || fixed) return
    setDrift(corners ? nextSpot(undefined, true) : CLOCK_SPOTS.center)
    const id = setInterval(() => setDrift(d => nextSpot(d, corners)), CLOCK_MOVE_MS)
    return () => clearInterval(id)
  }, [asleep, fixed, corners])
  if (!asleep) return null
  const spot = fixed || drift
  const { time, date } = clockStrings(now, clockTimeZone(settings.timezone, device))
  const clock = (small: boolean) => small
    ? <div className="saver-clock"><div className="saver-time">{time}</div><div className="saver-date">{date}</div></div>
    : (
      <div className="quiet-clock night-spot" key={`${spot.x},${spot.y}`} style={spotStyle(spot)}>
        <div className="quiet-time">{time}</div>
        <div className="quiet-date">{date}</div>
      </div>
    )
  return (
    <div ref={overlay} className="quiet-overlay" role="button" tabIndex={0} aria-label={t('Wake display')} onClick={activate}
      onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); activate() } }}>
      {locked && keypad ? <PinKeypad onWake={wake} onIdle={hideKeypad} />
        : sources.length ? <Slideshow sources={sources} device={night} clock={clock} spot={spot} /> : clock(false)}
      {/* Settings' Preview: say so for 3 s (fades via CSS), so a black screen doesn't look frozen. */}
      {preview && <div className="saver-preview-pill" aria-hidden="true">{t('Preview: tap to end')}</div>}
    </div>
  )
}

/** This screen's pinned checklist (Settings → This display → Pin a checklist): Get stuff done opens
 * straight into it, all day or inside its window. Its way out goes to the Board, and an idle reset
 * (two minutes untouched, App's idle timer) opens it again, as other screens go back Home. The
 * Night screen still rests over it at night (.quiet-overlay sits above). */
function PinnedChecklist() {
  const device = useDeviceAppearance()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => onMinute(() => setNow(new Date())), [])
  const id = pinnedNow(device, now)
  const [open, setOpen] = useState(true)
  useEffect(() => { if (id) setOpen(true) }, [id]) // its window starting, or a newly pinned list
  useEffect(() => {
    const reopen = () => setOpen(true)
    window.addEventListener(IDLE_RESET_EVENT, reopen)
    return () => window.removeEventListener(IDLE_RESET_EVENT, reopen)
  }, [])
  return id && open ? <GetStuffDone key={id} listId={id} pinned onClose={() => setOpen(false)} /> : null
}

// Wrong tries in a row, and when the keypad may be used again (quietPin.ts). Per page load: the
// server keeps its own count per key, so a reload doesn't reset the real limit.
let pinFailures = 0
let pinWaitUntil = 0
const PIN_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok']

/** The night PIN pad on the night screen: big buttons, no hint, no on-screen keyboard. The
 * server checks the PIN; if it can't be reached the screen stays asleep. Hides after 30 s idle. */
function PinKeypad({ onWake, onIdle }: { onWake: () => void; onIdle: () => void }) {
  const [entry, setEntry] = useState('')
  const [msg, setMsg] = useState('')
  const [shake, setShake] = useState(0)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const waitLeft = Math.max(0, pinWaitUntil - now)
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  useEffect(() => { const id = setTimeout(onIdle, 30_000); return () => clearTimeout(id) }, [entry, msg, onIdle])
  const submit = async () => {
    if (busy || waitLeft || !PIN_RE.test(entry)) return
    setBusy(true)
    try {
      if ((await api.verifyQuietPin(entry)).ok) { pinFailures = 0; onWake(); return }
      pinFailures++
      pinWaitUntil = Date.now() + pinWaitMs(pinFailures)
      setMsg(t('Try again')); setShake(s => s + 1)
    } catch (e) {
      setMsg(e instanceof ApiError && e.status === 429 ? t('Wait a few minutes') : t("Can't check right now"))
    } finally {
      setBusy(false); setEntry(''); setNow(Date.now())
    }
  }
  const press = (k: string) => { if (k === 'ok') submit(); else { setEntry(e => pressPinKey(e, k)); setMsg('') } }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onIdle()
      else if (e.key === 'Enter') { if (!(e.target instanceof HTMLButtonElement)) press('ok') } // a focused key clicks itself
      else if (e.key === 'Backspace') press('back')
      else if (/^\d$/.test(e.key)) press(e.key)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const wait = waitLeft >= 60_000 ? t('Wait {n} min', { n: Math.ceil(waitLeft / 60_000) }) : waitLeft ? t('Wait {n} s', { n: Math.ceil(waitLeft / 1000) }) : ''
  return (
    <div className="quiet-keypad" role="group" aria-label={t('PIN')} onClick={e => e.stopPropagation()}>
      <div className={`quiet-keypad-dots ${shake ? 'quiet-keypad-shake' : ''}`} key={shake} aria-label={tn(entry.length, '{n} digit', '{n} digits')}>
        {[...entry].map((_, i) => <span key={i} />)}
      </div>
      <div className="quiet-keypad-msg" role="status">{wait || msg}</div>
      <div className="quiet-keypad-grid">
        {PIN_KEYS.map(k => (
          <button key={k} type="button" className="quiet-key" disabled={busy || !!waitLeft} aria-label={k === 'back' ? t('Delete') : k === 'ok' ? t('Done') : undefined} onClick={() => press(k)}>
            {k === 'back' ? '⌫' : k === 'ok' ? '✓' : k}
          </button>
        ))}
      </div>
    </div>
  )
}

function clockStrings(now: Date, tz: string | undefined) {
  return {
    time: formatTime(now, tz),
    date: new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }).format(now),
  }
}

function ManualKeyGate({ onKey, onBack }: { onKey: () => void; onBack: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!value.trim()) return
    setBusy(true); setError('')
    // Checked before it's stored (api.ts checkKey): a wrong key stays on this screen with its error.
    const result = await checkKey(value.trim())
    setBusy(false)
    if (result === 'ok') { setKey(value.trim()); onKey() }
    else setError(result === 'rejected' ? t("That key didn't work. Check it and try again.") : t("Couldn't reach Kinwall. Check your connection and try again."))
  }
  return (
    <div className="gate-screen" role="main">
      <div className="gate-card">
        <Brand />
        <HelpButton className="help-float" />
        <h1>{t('Welcome home 👋')}</h1>
        <p>{t('Paste the key a parent made for this device under Settings → Access.')}</p>
        <div className="field" style={{ textAlign: 'left' }}>
          <label htmlFor="gate-key">{t('Key')}</label>
          <input
            id="gate-key"
            type="password"
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submit()}
          />
        </div>
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button className="btn btn-primary btn-block" onClick={submit} disabled={busy}>{busy ? t('Checking…') : t('Unlock')}</button>
        <button className="link-btn" style={{ marginTop: 14 }} onClick={onBack}>{t('Back')}</button>
      </div>
    </div>
  )
}

/** Signs in with a one-time recovery code and resumes the invite or opens Settings → Access. */
function RecoveryCodeGate({ onKey, onBack }: { onKey: (banner?: string) => void; onBack: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!value.trim()) return
    setBusy(true); setError('')
    try {
      const res = await api.recoveryLogin(value.trim())
      setKey(res.key)
      if (!incomingVillageInvite(location.hash) && !isOpenStay(location.hash)) location.hash = '#/settings?tab=access'
      onKey(res.remaining <= 2
        ? tn(res.remaining, 'Signed in with a recovery code — add a new passkey now ({n} recovery code left)', 'Signed in with a recovery code — add a new passkey now ({n} recovery codes left)')
        : t('Signed in with a recovery code — add a new passkey now'))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Could not reach the server.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="gate-screen" role="main">
      <div className="gate-card">
        <Brand />
        <h1>{t('Use a recovery code')}</h1>
        <p>{t('Enter one of the codes you saved when you set up Kinwall. Each code works once.')}</p>
        <div className="field" style={{ textAlign: 'left' }}>
          <label htmlFor="recovery-code">{t('Recovery code')}</label>
          <input
            id="recovery-code"
            type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus
            placeholder="XXXX-XXXX-XXXX"
            style={{ fontFamily: 'ui-monospace, monospace' }}
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submit()}
          />
        </div>
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button className="btn btn-primary btn-block" onClick={submit} disabled={busy}>{busy ? t('Checking…') : t('Sign in')}</button>
        <button className="link-btn" style={{ marginTop: 14 }} onClick={onBack}>{t('Back')}</button>
      </div>
    </div>
  )
}

/** Renders a QR code as a single SVG `<path>` from uqr's boolean matrix — never via
 * renderSVG + dangerouslySetInnerHTML (innerHTML is banned in this app). Always dark-on-white
 * with a 4-module quiet zone, even in dark theme, so a phone camera can scan it either way. */
export function QrCode({ value, size = 168 }: { value: string; size?: number }) {
  const { path, dim } = useMemo(() => {
    const quiet = 4
    const { data } = encode(value, { border: 0, ecc: 'M' })
    let d = ''
    for (let y = 0; y < data.length; y++) {
      for (let x = 0; x < data[y].length; x++) {
        if (data[y][x]) d += `M${x + quiet} ${y + quiet}h1v1h-1z`
      }
    }
    return { path: d, dim: data.length + quiet * 2 }
  }, [value])
  return (
    <svg role="img" aria-label={t('QR code')} width={size} height={size} viewBox={`0 0 ${dim} ${dim}`} style={{ background: '#fff', borderRadius: 12, flexShrink: 0 }}>
      <path d={path} fill="#000" />
    </svg>
  )
}

const PAIR_POLL_MS = 3000

/** Device-flow pairing screen (like pairing a TV app): shows a 6-digit code, polls
 * /api/pair/poll every 3s (paused while the tab is hidden) until an admin approves it from
 * Settings → Access elsewhere, then stores the new display key. Falls back to a manual
 * "paste an API key" form via a small link, for automation/advanced setup. */
/** First screen for a signed-out device. Admins (usually on a phone) sign in with a passkey;
 * a wall display is set up from here via a pairing code. Without passkey support (plain HTTP),
 * pairing is the only way in, so it opens straight to that. */
/** A screen big enough to be the family wall (a TV or a large display), not a laptop. */
const WALL_SIZED = '(min-width: 1600px) and (min-height: 900px)'
function PairingGate({ onKey, unfinished }: { onKey: (banner?: string) => void; unfinished?: boolean }) {
  // The app's own "Pair with a code" opens the page with ?start=pair: straight to the code, no second tap.
  const [mode, setMode] = useState<'choose' | 'pair' | 'manual' | 'recovery'>(() => (inNativeApp() && new URLSearchParams(location.search).get('start') === 'pair') || !passkeysSupported() ? 'pair' : 'choose')
  const [error, setError] = useState('')
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [wallFirst] = useState(() => !!readDeviceAppearance().wallScreen || !!window.matchMedia?.(WALL_SIZED).matches)

  const signInWithPasskey = async () => {
    setPasskeyBusy(true); setError('')
    try {
      const session = await loginWithPasskey()
      setKey(session.key)
      onKey()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Passkey sign-in failed'))
    } finally {
      setPasskeyBusy(false)
    }
  }

  if (mode === 'recovery') return <RecoveryCodeGate onKey={onKey} onBack={() => setMode(passkeysSupported() ? 'choose' : 'pair')} />
  if (mode === 'manual') return <ManualKeyGate onKey={onKey} onBack={() => setMode(passkeysSupported() ? 'choose' : 'pair')} />
  // In the app, Back goes to the app's own sign-in screen (and from there, another server): Android's
  // web view has no passkeys, so this page would otherwise have no way out.
  const back = inNativeApp() ? () => tellAppSignedOut('signOut') : passkeysSupported() ? () => setMode('choose') : undefined
  if (mode === 'pair') return <DisplayPairing onKey={onKey} onManual={() => setMode('manual')} onBack={back}
    onRecovery={passkeysSupported() ? undefined : () => setMode('recovery')} />
  return (
    <div className="gate-screen" role="main">
      <div className="gate-card">
        <Brand />
        <h1>{t('Welcome home 👋')}</h1>
        <p>{t("Sign in to manage your family's calendar, chores and lists.")}</p>
        {/* Setup was claimed but its passkey step never finished (another device, cleared storage):
            there's no passkey to sign in with, so say what does work. */}
        {unfinished && <p className="state-card gate-unfinished" role="status">{t('Setup wasn’t finished, so no parent has a passkey yet. Use a recovery code if you saved them, or tap Enter a key manually and use the server’s ADMIN_API_KEY to finish.')}</p>}
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        {inNativeApp() ? <>
          {/* Passkeys need the app to be tied to this server's domain, which a self-hosted server can't be. */}
          <button className="btn btn-primary btn-block" onClick={() => setMode('pair')}>{t('Pair this app')}</button>
          <p className="gate-note">{t('Parents sign in with a passkey in Safari. Here, pair with a code a parent approves under Settings → Access.')}</p>
        </> : <>
          {/* On a wall-sized screen (or one already set to act as a wall), setting it up comes first. */}
          <div className="gate-choices">
            {[
              <div key="parent">
                <button className={`btn ${wallFirst ? 'btn-secondary' : 'btn-primary'} btn-block`} onClick={signInWithPasskey} disabled={passkeyBusy}>{passkeyBusy ? t('Checking…') : t('Sign in as a parent')}</button>
                <p className="gate-note">{t('With your passkey. Parents can change everything.')}</p>
              </div>,
              <div key="wall">
                <button className={`btn ${wallFirst ? 'btn-primary' : 'btn-secondary'} btn-block`} onClick={() => setMode('pair')}>{t('Set up with a code')}</button>
                <p className="gate-note">{t('A parent approves it. It gets the calendar, chores and lists, but not settings.')}</p>
              </div>,
            ][wallFirst ? 'reverse' : 'slice']()}
          </div>
        </>}
        <div className="gate-links">
          {inNativeApp() && back && <button className="link-btn" onClick={back}>{t('Back to sign in')}</button>}
          <button className="link-btn" onClick={() => setMode('manual')}>{t('Enter a key manually')}</button>
          <button className="link-btn" onClick={() => setMode('recovery')}>{t('Use a recovery code')}</button>
        </div>
      </div>
    </div>
  )
}

// onRecovery: set only when this is the landing screen (no passkey support, so no choose screen).
function DisplayPairing({ onKey, onManual, onBack, onRecovery }: { onKey: () => void; onManual: () => void; onBack?: () => void; onRecovery?: () => void }) {
  const [pairing, setPairing] = useState<{ pairingId: string; code: string; pollToken: string; expiresAt: string } | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const start = useCallback(async () => {
    setError('')
    try {
      setPairing(await api.pairStart())
    } catch {
      setError(t('Could not reach the server.'))
    }
  }, [])

  useEffect(() => { start() }, [start])

  // Auto-refresh to a new code once this one's 10-minute TTL is up.
  useEffect(() => {
    if (!pairing || success) return
    const ms = new Date(pairing.expiresAt).getTime() - Date.now()
    const id = setTimeout(start, Math.max(ms, 0))
    return () => clearTimeout(id)
  }, [pairing, success, start])

  useEffect(() => {
    if (!pairing || success) return
    let canceled = false
    const tick = async () => {
      if (document.hidden) return
      try {
        const res = await api.pairPoll(pairing.pairingId, pairing.pollToken)
        if (canceled || res.status !== 'approved' || !res.key) return
        setKey(res.key, res.unpairToken)
        // Paired as the family's wall screen: this device acts as one. Only now, once, so turning
        // it off later sticks.
        if (res.kind === 'wall') setDeviceAppearance({ ...readDeviceAppearance(), wallScreen: true })
        setSuccess(true)
        setTimeout(onKey, 1200)
      } catch (e) {
        // Pairing gone (expired / already consumed) on the server — get a fresh code.
        if (!canceled && e instanceof ApiError && e.status === 404) start()
      }
    }
    const id = setInterval(tick, PAIR_POLL_MS)
    return () => { canceled = true; clearInterval(id) }
  }, [pairing, success, onKey, start])

  if (success) {
    return (
      <div className="gate-screen" role="main">
        <div className="gate-card">
          <Brand />
          <h1>{t("You're connected! 🎉")}</h1>
          <p>{t('Loading your family calendar…')}</p>
        </div>
      </div>
    )
  }

  const digits = pairing?.code ?? ''
  // No secrets in here — the code alone can't mint a key, approval still needs an admin key.
  const qrValue = pairing ? new URL(`#/pair?code=${pairing.code}`, document.baseURI).href : ''
  return (
    <div className="gate-screen" role="main">
      <div className="gate-card pairing-card">
        <Brand />
        <h1>{t('Set up this screen')}</h1>
        <p>{t("On a parent's phone or computer, open Kinwall → Settings → Access → Add a device with a code, and enter this code:")}</p>
        <div className="pairing-body">
          <div className="pairing-code">
            <span aria-hidden="true">{digits ? `${digits.slice(0, 3)} ${digits.slice(3)}` : '⋯'}</span>
            <span className="sr-only">{digits ? t('Code: {code}', { code: digits.split('').join(' ') }) : t('Getting a code…')}</span>
          </div>
          {pairing && <QrCode value={qrValue} />}
        </div>
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <p className="settings-row-sub">{t("Or scan it with a parent's phone. The code refreshes on its own if it expires.")}</p>
        <div className="gate-links">
          {onBack && <button className="link-btn" onClick={onBack}>{t('Back to sign in')}</button>}
          <button className="link-btn" onClick={onManual}>{t('Enter a key manually')}</button>
          {onRecovery && <button className="link-btn" onClick={onRecovery}>{t('Use a recovery code')}</button>}
        </div>
      </div>
    </div>
  )
}

/** Landing screen for `#/pair?code=XXXXXX` — reached by scanning the QR code above, usually from
 * a phone that has no key (or only a display key), so this must be handled BEFORE the key gate.
 * Confirms the code, asks for a name, and — if the current key isn't admin — an admin key, then
 * approves the pairing. Never stores the admin key outside sessionStorage (see api.ts) and never
 * calls setKey(): the phone confirming the pair does not itself become a paired display. */
function PairPhoneScreen({ code }: { code: string }) {
  const [checkingAdmin, setCheckingAdmin] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [useAdminField, setUseAdminField] = useState(false)
  const [adminKeyValue, setAdminKeyValue] = useState('')
  const [name, setName] = useState(() => t('Wall screen'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [what, setWhat] = useState('wall')
  const [members, setMembers] = useState<Member[]>([])

  useEffect(() => {
    api.meStrict().then(me => setIsAdmin(me.scope === 'admin')).catch(() => setIsAdmin(false)).finally(() => setCheckingAdmin(false))
  }, [])
  // Who it belongs to needs the family's members, readable once this phone is signed in as an admin.
  useEffect(() => { if (isAdmin) api.getMembers(true).then(setMembers).catch(() => {}) }, [isAdmin])

  const unlockAdmin = async () => {
    if (!adminKeyValue.trim()) return
    setBusy(true); setError('')
    try {
      await verifyAdminKey(adminKeyValue.trim())
      setIsAdmin(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Admin key rejected'))
    } finally {
      setBusy(false)
    }
  }

  const unlockWithPasskey = async () => {
    setBusy(true); setError('')
    try {
      const session = await loginWithPasskey()
      setAdminKey(session.key)
      setIsAdmin(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Passkey sign-in failed'))
    } finally {
      setBusy(false)
    }
  }

  const approve = async () => {
    if (code.length !== 6 || !name.trim()) return
    setBusy(true); setError('')
    try {
      await api.pairApprove(code, name.trim(), parseDeviceKind(what))
      setDone(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Couldn't add the device"))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="gate-screen" role="main">
        <div className="gate-card">
          <Brand />
          <h1>{t('Connected! 🎉')}</h1>
          <p>{t('{name} is connected.', { name })}</p>
          <a className="btn btn-primary" href="#/home">{t('Back to Kinwall')}</a>
        </div>
      </div>
    )
  }

  return (
    <div className="gate-screen" role="main">
      <div className="gate-card">
        <Brand />
        <h1>{t('Add a device with a code')}</h1>
        <p>{t("Approve it to join your family's Kinwall. It gets the calendar, chores and lists, but not settings.")}</p>
        <div className="field" style={{ textAlign: 'left' }}>
          <label htmlFor="pair-code">{t('Code')}</label>
          <input id="pair-code" type="text" value={code} readOnly
            style={{ fontWeight: 800, fontSize: '1.25rem', letterSpacing: '0.12em', textAlign: 'center' }} />
        </div>
        <div className="field" style={{ textAlign: 'left' }}>
          <label htmlFor="pair-name">{t('Name')}</label>
          <input id="pair-name" type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t("Kitchen wall, Maya's tablet…")} />
        </div>
        {isAdmin && (
          <div className="field" style={{ textAlign: 'left' }}>
            <label htmlFor="pair-kind">{t('Who uses this device?')}</label>
            <DeviceKindSelect id="pair-kind" value={what} onChange={setWhat} members={members} />
            <p className="settings-row-sub">{deviceKindHint(what, members)} {t('Only a parent can change this later.')}</p>
            {(m => m && <SeesFamilySwitch member={m} onSaved={u => setMembers(list => list.map(x => x.id === u.id ? { ...x, ...u } : x))} onError={setError} />)(members.find(x => x.id === parseDeviceKind(what).owner))}
          </div>
        )}
        {!checkingAdmin && !isAdmin && (useAdminField || !passkeysSupported()) && (
          <div className="field" style={{ textAlign: 'left' }}>
            <label htmlFor="pair-admin-key">{t('Admin key')}</label>
            <input id="pair-admin-key" type="password" value={adminKeyValue} onChange={e => setAdminKeyValue(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && unlockAdmin()} placeholder={t('Admin API key')} autoFocus />
          </div>
        )}
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        {checkingAdmin ? (
          <p className="settings-row-sub">{t('Checking…')}</p>
        ) : isAdmin ? (
          <button className="btn btn-primary btn-block" onClick={approve} disabled={busy || code.length !== 6 || !name.trim()}>
            {busy ? t('Pairing…') : t('Approve')}
          </button>
        ) : passkeysSupported() && !useAdminField ? (
          <>
            <button className="btn btn-primary btn-block" onClick={unlockWithPasskey} disabled={busy}>
              {busy ? t('Checking…') : t('Approve as a parent')}
            </button>
            <button className="link-btn" style={{ marginTop: 10 }} onClick={() => setUseAdminField(true)}>{t('Use an admin key')}</button>
          </>
        ) : (
          <button className="btn btn-primary btn-block" onClick={unlockAdmin} disabled={busy || !adminKeyValue.trim()}>
            {busy ? t('Checking…') : t('Continue')}
          </button>
        )}
      </div>
    </div>
  )
}

/** Landing screen for `#/admin-setup?token=…` — reached by scanning the QR code from the wall
 * display's setup wizard ("finish on your phone"). Registers a passkey using the one-time
 * register-token (this device has no key at all yet), then stores the session key it gets back
 * and becomes the admin device. Must be handled before the key gate, like `#/pair`. */
function AdminSetupScreen({ token }: { token: string }) {
  const [name, setName] = useState(() => t('My phone'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const create = async () => {
    if (!name.trim()) return
    setBusy(true); setError('')
    try {
      const result = await registerPasskey(name.trim(), token)
      if (!result.session) throw new Error(t('No session was issued — try again'))
      setKey(result.session.key)
      setDone(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not create your passkey'))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="gate-screen" role="main">
        <div className="gate-card">
          <Brand />
          <h1>{t("You're the admin on this device 🎉")}</h1>
          <button className="btn btn-primary btn-block" onClick={() => { location.hash = '#/home' }}>{t('Continue')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="gate-screen" role="main">
      <div className="gate-card">
        <Brand />
        <h1>{t('Create your Kinwall passkey')}</h1>
        <p>{t("Use Face ID, Touch ID, or your device's screen lock to become the admin for this Kinwall.")}</p>
        <div className="field" style={{ textAlign: 'left' }}>
          <label htmlFor="passkey-name">{t('Name this passkey')}</label>
          <input id="passkey-name" type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t('My phone')} autoFocus />
        </div>
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <button className="btn btn-primary btn-block" onClick={create} disabled={busy || !name.trim()}>
          {busy ? t('Creating…') : t('Create passkey')}
        </button>
      </div>
    </div>
  )
}

/** Header avatars: a tap opens that member's snapshot (their day / week). "Show only them on the
 * calendar" lives inside it now; the avatar keeps its ring while the calendar is filtered to them. */
function MemberAvatars({ members, selectedMemberId }: { members: Member[]; selectedMemberId: string | null }) {
  const [open, setOpen] = useState<Member | null>(null)
  useEffect(() => {
    const close = () => setOpen(null) // an idle wall goes back to the plain calendar
    window.addEventListener(IDLE_RESET_EVENT, close)
    return () => window.removeEventListener(IDLE_RESET_EVENT, close)
  }, [])
  return (
    <div className={`member-filter-row ${members.length >= 4 ? 'many' : ''}`} role="group" aria-label={t('Family members')}>
      {members.map(m => (
        <button
          key={m.id}
          aria-haspopup="dialog"
          className={`member-avatar ${selectedMemberId && selectedMemberId !== m.id ? 'dim' : ''} ${selectedMemberId === m.id ? 'selected' : ''}${m.picture ? ' face-has-pic' : ''}`}
          style={{ background: m.color, color: inkFor(m.color) }}
          onClick={() => setOpen(m)}
          aria-label={selectedMemberId === m.id ? t("{name}'s day (showing only them)", { name: m.name }) : t("{name}'s day", { name: m.name })}
        >
          {m.avatar || m.name[0]}
          <FacePic m={m} />
        </button>
      ))}
      {open && <SnapshotSheet member={members.find(m => m.id === open.id) ?? open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Phone header: the family name and a pile of faces as one button. It opens the family sheet:
 * tap a person for their day (their snapshot, where chores tick off); the round button on the right shows only them. Same size for a family of three or nine, and the name is never squeezed. */
function FamilyButton({ name, members, selectedMemberId }: { name: string; members: Member[]; selectedMemberId: string | null }) {
  const { setSelectedMemberId } = useApp()
  const [open, setOpen] = useState(false)
  const [snap, setSnap] = useState<Member | null>(null)
  useEffect(() => {
    const close = () => { setOpen(false); setSnap(null) }
    window.addEventListener(IDLE_RESET_EVENT, close)
    return () => window.removeEventListener(IDLE_RESET_EVENT, close)
  }, [])
  const selected = members.find(m => m.id === selectedMemberId)
  // The filtered person always shows in the pile, then the others in order. Four slots: four faces
  // when that's everyone, otherwise three faces and a "+N" (never "+1", which takes a face's room).
  const ordered = [...(selected ? [selected] : []), ...members.filter(m => m.id !== selectedMemberId)]
  const shown = ordered.slice(0, ordered.length <= 4 ? 4 : 3)
  const more = members.length - shown.length
  return (
    <>
      <button className="family-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
        aria-label={selected ? tn(members.length, '{name}: {n} person, showing only {who}', '{name}: {n} people, showing only {who}', { name, who: selected.name }) : tn(members.length, '{name}: {n} person', '{name}: {n} people', { name })}>
        <span className="family-pile" aria-hidden="true">
          {shown.map(m => <Face key={m.id} m={m} className={`member-avatar-sm ${m.id === selectedMemberId ? 'selected' : ''}`} />)}
          {more > 0 && <span className="member-avatar-sm family-more">+{more}</span>}
        </span>
        <span className="family-name-sm">{name}</span>
      </button>
      {open && <FamilySheet name={name} members={members} selectedMemberId={selectedMemberId} onClose={() => setOpen(false)}
        onFilter={id => setSelectedMemberId(id)} onSnapshot={m => { setOpen(false); setSnap(m) }} />}
      {snap && <SnapshotSheet member={members.find(m => m.id === snap.id) ?? snap} onClose={() => setSnap(null)} />}
    </>
  )
}

function FamilySheet({ name, members, selectedMemberId, onClose, onFilter, onSnapshot }: {
  name: string; members: Member[]; selectedMemberId: string | null
  onClose: () => void; onFilter: (id: string | null) => void; onSnapshot: (m: Member) => void
}) {
  const { settings } = useApp()
  return (
    <Sheet title={name} onClose={onClose}>
      <p className="settings-row-sub family-hint">{t('Tap a name to see their day, or Only to show just them.')}</p>
      <div className="family-list">
        {members.map(m => (
          <div key={m.id} className="family-row-wrap">
            <button className={`family-row ${m.id === selectedMemberId ? 'on' : ''}`} aria-haspopup="dialog" onClick={() => onSnapshot(m)}>
              <Face m={m} className={`member-avatar-sm ${m.id === selectedMemberId ? 'selected' : ''}`} aria-hidden="true" />
              <span className="family-row-name">{m.name}</span>
              {(m.id === selectedMemberId || settings.features.chores || m.helper) && <span className="family-row-sub">{m.kind === 'pet' ? t('Pet') : m.id === selectedMemberId ? t('Showing only them') : m.helper ? t('Helper') : tn(m.pointsToday, '{n} pt today', '{n} pts today')}</span>}
            </button>
            <button className={`family-pick ${m.id === selectedMemberId ? 'on' : ''}`} aria-pressed={m.id === selectedMemberId}
              aria-label={t('Show only {name}', { name: m.name })} onClick={() => onFilter(m.id === selectedMemberId ? null : m.id)}><span aria-hidden="true" />{tc('family-pick', 'Only')}</button>
          </div>
        ))}
      </div>
    </Sheet>
  )
}

function Header({ settings, members, selectedMemberId, isAdmin, wall }: {
  settings: Settings
  members: Member[]
  selectedMemberId: string | null
  isAdmin: boolean
  wall: boolean
}) {
  const isPhone = usePhoneHeader()
  const { parentDevice } = useApp()
  const { offline } = useOffline()
  const [now, setNow] = useState(new Date())
  useEffect(() => onMinute(() => setNow(new Date())), [])
  const device = useDeviceAppearance()
  const clockTz = clockTimeZone(settings.timezone, device)
  const { time: timeStr, date: dateStr } = useMemo(() => clockStrings(now, clockTz), [now, clockTz])

  // Phones and tablets standing up get one row: family name, people, bell, help. No clock or date:
  // the status bar shows the time and every view names its date. Kept as a separate render path so the
  // ≥768px wall-iPad markup below is untouched.
  // How many icons sit beside the family button; styles.css hides the name when they leave it too
  // little room. Counted here rather than with :has(:nth-child()), which iOS Safari doesn't recheck
  // when the inbox appears after /api/me.
  const icons = 3 + Number(offline) + Number(isAdmin && parentDevice && settings.features.inbox !== false) + Number(wall)
  if (isPhone) {
    return (
      <header className="header header-phone" data-icons={icons}>
        <FamilyButton name={settings.familyName || t('Our Family')} members={members} selectedMemberId={selectedMemberId} />
        <div className="header-right">
          <OfflineIcon now={now} />
          <TimerButton />
          {isAdmin && settings.features.inbox !== false && <Suspense fallback={null}><InboxButton /></Suspense>}
          <NotificationBell isAdmin={isAdmin} />
          {wall && <NightScreenButton />}
          <HelpButton />
        </div>
      </header>
    )
  }

  return (
    <header className="header">
      <div className="header-left">
        <div className="family-name">{settings.familyName || t('Our Family')}</div>
        {/* Board view only (CSS): the name, big, over the space the hidden clock row keeps. */}
        <div className="family-name-big" aria-hidden="true"><span>{settings.familyName || t('Our Family')}</span></div>
        <div className="clock-row">
          <div className="clock">{timeStr}</div>
          <div className="date-text">{dateStr}</div>
        </div>
      </div>
      <div className="header-right">
        <MemberAvatars members={members} selectedMemberId={selectedMemberId} />
        <OfflineIcon now={now} />
        <TimerButton />
        {isAdmin && settings.features.inbox !== false && <Suspense fallback={null}><InboxButton /></Suspense>}
        <NotificationBell isAdmin={isAdmin} />
        {wall && <NightScreenButton />}
        <HelpButton />
      </div>
    </header>
  )
}

// A key handed over in the URL (a sign-in or setup link, see keyLink.ts). `#key=…` is preferred:
// browsers never send the fragment, so the key can't reach server/proxy logs; `?key=…` still works
// for older links. Out of the address as the app loads, before anything renders or asks.
const keyLink = MOCK ? null : takeKeyLink(location.href)
if (keyLink) history.replaceState(null, '', keyLink.url)

/** Asks before a link signs this browser in (keyLink.ts says when it doesn't), naming the family
 * and the address. Renders the app only once that's settled, with the key it took (`urlKey`,
 * possibly a setup code) stored before any of the app's API calls (usePoll's first /api/rev
 * would otherwise 401 without it and clear it again). Cancel leaves the browser as it was. */
function KeyLinkGate({ children }: { children: (urlKey: string | null) => ReactNode }) {
  const dialog = useDialog()
  const [urlKey, setUrlKey] = useState<string | null | undefined>(keyLink ? undefined : null) // undefined: still deciding
  const started = useRef(false)
  useEffect(() => {
    if (!keyLink || started.current) return
    started.current = true
    const link = keyLink
    const ask = async () => {
      const host = location.host
      // name: null when refused, undefined when unreachable. A setup code is refused, except a
      // hosted one, which also works as a key until setup is done.
      const [name, setup] = await Promise.all([api.familyNameFor(link.key).catch(() => undefined), api.getSetup().catch(() => null)])
      const replaces = getKey() ? ` ${t('This replaces the sign-in this browser has now.')}` : ''
      const bold = { host: <strong>{host}</strong>, name: <strong>{name}</strong> }
      if (setup?.claimed === false) {
        return dialog.confirm({
          title: name ? t('Set up {name}?', { name }) : t('Set up a new family?'),
          body: <>{rich(t('This link starts setting up Kinwall at {host}. Continue only if you were expecting it.'), bold)}{replaces}</>,
          confirmLabel: t('Continue'),
        })
      }
      if (name === null) {
        await dialog.alert({ title: t("This link doesn't work"), body: t('It may have expired or already been used. Ask for a new one.') })
        return false
      }
      return dialog.confirm({
        title: name ? t('Sign in to {name}?', { name }) : t('Sign in to this family?'),
        body: <>{rich(name ? t('This link signs this browser in to {name} at {host}. Continue only if you were expecting it.') : t('This link signs this browser in to the family at {host}. Continue only if you were expecting it.'), bold)}{replaces}</>,
        confirmLabel: t('Continue'),
      })
    }
    resolveKeyLink(link, { current: getKey(), cookies: document.cookie, ask }).then(take => {
      if (link.from) document.cookie = expireSigninCookie(location.hostname) // used up either way
      if (take) setKey(link.key)
      setUrlKey(take ? link.key : null)
    })
  }, [dialog])
  if (urlKey === undefined) return <div className="gate-screen" role="main" />
  return children(urlKey)
}

/** In the app the boot mark matches the launch splash's 120dp (styles.css .boot-screen), so under a
 * Screen scale it's drawn at 120 / scale CSS px to stay that size and not move at the handover. */
const bootMarkStyle = () => (inNativeApp() && appliedScale() !== 1 ? { '--boot-mark': `${120 / appliedScale()}px` } as CSSProperties : undefined)

/** Blank while the app sorts out a rejected key, but never for good: if it hasn't taken over
 * after a while (offline, a lost message), offer a retry. Reloading gets the app's key again. */
function WaitForApp() {
  const [late, setLate] = useState(false)
  useEffect(() => { const id = setTimeout(() => setLate(true), 10_000); return () => clearTimeout(id) }, [])
  return (
    <div className="gate-screen" role="main">
      {late && <div className="state-card">{t("Couldn't reach Kinwall.")} <button type="button" className="btn" onClick={() => location.reload()}>{t('Retry')}</button></div>}
    </div>
  )
}

/** Header icon on wall screens: the Night screen now, until a tap or key (QuietOverlay). */
function NightScreenButton() {
  return (
    <button className="icon-btn header-bell" title={t('Night screen')} aria-label={t('Night screen')} onClick={() => window.dispatchEvent(new Event(SAVER_START_EVENT))}>
      <MoonIcon width={22} height={22} />
    </button>
  )
}

/** Header icon, only while offline; a count of changes waiting to sync, and when what's on screen
 * was last updated (written out beside the icon on tablets and walls, so a wall left offline for
 * hours says so). Tap says what that means. `now` moves on each minute (Header's clock). */
function OfflineIcon({ now }: { now: Date }) {
  const { offline, pending, lastUpdated } = useOffline()
  const { toast } = useApp()
  if (!offline) return null
  const updated = lastUpdatedText(lastUpdated, now)
  const status = pending ? tn(pending, 'Offline: {n} change will sync', 'Offline: {n} changes will sync') : t('Offline: changes will sync')
  const label = updated ? `${status}. ${updated}` : status
  return (
    <button className={`icon-btn header-bell header-offline${updated ? ' has-age' : ''}`} title={label} aria-label={label}
      onClick={() => {
        const message = pending
          ? tn(pending, "You're offline. {n} change will sync when you're back online.", "You're offline. {n} changes will sync when you're back online.")
          : t("You're offline. List and chore changes sync when you're back online.")
        toast(updated ? `${message} ${updated}.` : message)
      }}>
      <CloudOffIcon width={22} height={22} />
      {updated && <span className="header-offline-age" aria-hidden="true">{updated}</span>}
      {pending > 0 && <span className="bell-badge" aria-hidden="true">{pending > 9 ? '9+' : pending}</span>}
    </button>
  )
}

/** Small pill while a change is being saved, then a brief "Saved", or "Not saved" when it didn't go
 * through (the screen's own message says why; this says that it happened). Also marks <html> so primary
 * buttons can't be tapped again mid-save (no double submits on a slow connection). */
function SaveIndicator() {
  const state = useSaveState()
  // Still blocked while a slow save is still on its way ('still'): a second tap would save twice.
  useEffect(() => { document.documentElement.toggleAttribute('data-saving', state === 'saving' || state === 'still') }, [state])
  // Always mounted: a live region is only read reliably when it exists before its text changes.
  return (
    <div className={state === 'idle' ? 'sr-only' : `save-indicator ${state}`} role="status" aria-live="polite">
      {state === 'saving' ? <><span className="spinner" aria-hidden="true" />{t('Saving…')}</>
        : state === 'still' ? <><span className="spinner" aria-hidden="true" />{t('Still saving… No need to tap again.')}</>
        : state === 'saved' ? <>✓ {t('Saved')}</>
        : state === 'uncertain' ? <><span aria-hidden="true">?</span> {t('Check whether your change was saved')}</>
        : state === 'failed' ? <><span aria-hidden="true">✕</span> {t('Not saved')}</> : null}
    </div>
  )
}

// Demo build: a slim strip across the very top; everything that pads against --safe-t moves down.
if (MOCK) document.documentElement.style.setProperty('--safe-t', appPlatform() === 'android' ? '28px' : 'calc(env(safe-area-inset-top, 0px) + 28px)') // the Android app has no insets (styles.css)

// Dialogs (confirm/prompt/alert) are available everywhere, the setup wizard and gates included.
// Timers ring wherever the app is (Timers.tsx).
function ScreenLoading() {
  return <div className="state-card" role="status"><span className="spinner" aria-hidden="true" /> {t('Loading…')}</div>
}

export default function App() {
  const inviteHref = () => isVillageInvitePage(location.hash) || isStayLinkPage(location.hash) ? location.href : null
  const [href, setHref] = useState(inviteHref)
  useEffect(() => {
    const onHash = () => setHref(inviteHref())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  if (href) return (
    <Suspense fallback={<div className="gate-screen"><ScreenLoading /></div>}>
      {isStayLinkPage(new URL(href).hash) ? <StayLinkPage key={href} href={href} /> : <VillageInvitePage key={href} href={href} />}
    </Suspense>
  )
  return <FamilyApp />
}

function FamilyApp() {
  // Fetch every screen's code once things settle, so the first visit to Lists or Meals doesn't wait
  // on a download (and the native app's web view has them for offline). Not with Data Saver on.
  useEffect(() => {
    if (!inNativeApp() && (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
    const timer = setTimeout(() => { void Promise.all(Object.values(screenLoaders).map(load => load().catch(() => {}))) }, 3000)
    return () => clearTimeout(timer)
  }, [])
  return <DialogProvider><Suspense fallback={<div className="gate-screen"><ScreenLoading /></div>}><KeyLinkGate>{urlKey => <AppRoutes urlKey={urlKey} />}</KeyLinkGate></Suspense><TimerHost /></DialogProvider>
}

function AppRoutes({ urlKey }: { urlKey: string | null }) {
  const [hasKey, setHasKey] = useState(() => MOCK || !!getKey()) // demo build: no sign-in
  // First-run setup wizard: checked once on mount (not re-checked as hasKey flips mid-wizard,
  // since the wizard itself sets a device key partway through display-role setup but still has
  // steps 3-6 left to run) - only Setup's onDone exits it. null = still checking.
  const [wizardActive, setWizardActive] = useState<boolean | null>(null)
  const [oauthFlags, setOauthFlags] = useState({ google: false, microsoft: false })
  const [passkeyRequired, setPasskeyRequired] = useState(false)
  const [unfinished, setUnfinished] = useState(false) // claimed, but no parent ever made a passkey
  useEffect(() => {
    const resume = readSetupResume()
    api.getSetup().then(async s => {
      setOauthFlags(s.oauth)
      setPasskeyRequired(s.passkeyRequired)
      setUnfinished(s.claimed && !s.hasPasskey)
      if (hasKey && resume) return setWizardActive(true) // mid-wizard reload (OAuth round trip, locked phone)
      // Claimed but the passkey step never finished on a host that requires one (reload before
      // it, or a support re-issued link): an admin key here reopens the wizard at that step.
      if (hasKey && s.claimed && s.passkeyRequired && !s.hasPasskey && passkeysSupported() && (await api.meStrict().catch(() => null))?.scope === 'admin') {
        resumeAtPasskey()
        return setWizardActive(true)
      }
      // A key handed over in the URL may be the setup code of an unclaimed instance (e.g. a host
      // that provisions it with ADMIN_API_KEY): still check, and run the wizard with it if so.
      setWizardActive(hasKey && !urlKey ? false : !s.claimed)
    }).catch(() => setWizardActive(hasKey && !!resume))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null)
  const [manualTick, setManualTick] = useState(0)
  const { me: identity, refresh: refreshIdentity } = useDeviceIdentity(hasKey)
  const scope = identity?.scope ?? ''
  const owner = identity?.owner ?? null
  const ownerLocks = !!identity?.locked
  const parentDevice = scope === 'admin' // until /api/me says otherwise, act as a device
  const [toApprove, setToApprove] = useState(0) // chores and rewards waiting for a parent's OK (parent devices)
  const [rewardRequests, setRewardRequests] = useState(0) // ...of which rewards
  // `persist`: errors and results worth reading stay until tapped; confirmations fade after 4s.
  // With an action, a button in it (one tap: run it) and 8s to reach it.
  const [toastMsg, setToastMsg] = useState<{ msg: string; persist: boolean; action?: ToastAction } | null>(null)
  // Sticky banner-style toast (tap to dismiss), e.g. after a recovery-code sign-in.
  const [bannerMsg, setBannerMsg] = useState<string | null>(null)
  const [coreLoadError, setCoreLoadError] = useState(false)
  const [membersLoadError, setMembersLoadError] = useState(false)
  const [membersLoaded, setMembersLoaded] = useState(false)
  const loadError = coreLoadError || membersLoadError
  // The key stopped working (revoked, or the app's sign-in lapsed while it slept). Inside the app,
  // the app takes it from here: it refreshes and reloads, or shows its own sign-in screen.
  const [rejected, setRejected] = useState(false)
  const hash = useHash()
  const tab = hashPath(hash).replace('#/', '') || 'home'
  // The Settings panel can remount when the signed-in family’s language loads.
  const [inviteDraft, setInviteDraft] = useState<string | null>(null)
  useEffect(() => { if (tab !== 'settings' || !hasKey) setInviteDraft(null) }, [tab, hasKey])
  const [route, sub, ...more] = tab.split('/') // #/activities/paint -> nav item 'activities', sub-page 'paint'
  const section = route === 'recipes' ? 'meals' : route // #/recipes/import?url=… (a shared link) opens in Meals
  const rest = more.join('/') // #/activities/plugin/sight-words -> 'sight-words'
  const { mode: navMode } = useNavMode()
  const isPhone = useIsPhone()
  const updateAvailable = useUpdateAvailable(hasKey, scope)
  useShareLinks(hasKey)
  const device = useDeviceAppearance()
  const wall = isWallScreen(scope, device)
  const healthDevice = healthAccess(true, scope, wall)
  const health = settings?.features.trackersHealth ? healthDevice : 'unavailable'
  const healthRoute = isHealthLink(hash)
  // A parent's own phone (not a wall screen or a kid's device) runs compact by default (density.ts).
  const shortLandscape = useMediaQuery(SHORT_LANDSCAPE)
  const parentPhone = parentDevice && !wall && (isPhone || shortLandscape)
  // Wall screens poll faster while a remote Night screen is on, so they wake soon after someone's home.
  const { tick: pollTick, areaTicks, unauthorized, nightScreen } = usePoll(30000, wall ? NIGHT_POLL_MS : 30000, wall)
  // Wall displays can't be zoomed: a pinch from a small hand leaves the wall stuck zoomed in, and
  // the text-size setting covers legibility there. Phones keep pinch-zoom for accessibility. The
  // viewport also carries this device's Screen scale (screenScale.ts).
  useEffect(() => { applyScreenScale(device.screenScale, scope === 'display', device.cast) }, [scope, device.screenScale, device.cast])

  // Newest load wins: the one started right after a chore tick (before its change reached the server)
  // can answer after the one the sync started, and mustn't put the old points back.
  const freshCore = useRef(latestOnly()).current
  const loadCore = useCallback(async () => {
    if (!hasKey) return
    refreshIdentity() // includes settings/owner changes detected by the normal /api/rev poll
    try {
      const [s, cats] = await freshCore(Promise.all([api.getSettings(), api.getCategories()]))
      // First-run default for a fresh household: no timezone set yet, so adopt this display's.
      const settings = s.timezone ? s : await api.adoptTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => s)
      setSettings(settings)
      setCategories(cats)
      setCoreLoadError(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { clearKey('rejected'); setRejected(true); setHasKey(false); return }
      setCoreLoadError(true)
    }
  }, [hasKey, freshCore, refreshIdentity])

  // Chores change points, but not settings, categories or this device's identity.
  const freshMembers = useRef(latestOnly()).current
  const loadMembers = useCallback(async () => {
    if (!hasKey) return
    try {
      setMembers(await freshMembers(api.getMembers()))
      setMembersLoaded(true)
      setMembersLoadError(false)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { clearKey('rejected'); setRejected(true); setHasKey(false); return }
      setMembersLoadError(true)
    }
  }, [hasKey, freshMembers])
  useEffect(() => { loadCore() }, [loadCore, areaTicks.events, manualTick])
  useEffect(() => { loadMembers() }, [loadMembers, areaTicks.events, areaTicks.chores, manualTick])

  // Queued (offline) changes reached the server: refresh every view so pending marks clear, and
  // say which ones the server refused (e.g. an item deleted on another device meanwhile).
  useEffect(() => onSynced(({ dropped }) => {
    setManualTick(n => n + 1)
    if (dropped.length) {
      const gone = dropped.every(d => d.status === 404)
      setToastMsg({ msg: gone ? tn(dropped.length, "A change made offline didn't sync: the item was deleted on another device.", "{n} changes made offline didn't sync: the item was deleted on another device.")
        : tn(dropped.length, "A change made offline didn't sync: {reason}", "{n} changes made offline didn't sync: {reason}", { reason: dropped[0].message }), persist: true })
    }
  }), [])

  // Key revoked elsewhere (e.g. Settings → Access → Displays) — the poll's own 401 catches it
  // even when nothing else is calling the API right now.
  useEffect(() => {
    if (!unauthorized) return
    clearKey('rejected')
    setRejected(true)
    setHasKey(false)
  }, [unauthorized])

  useTheme(settings, parentPhone)

  // A display pinned to one member: that member is always the selected one and the header shows
  // only them. On an everyday-access device an admin-set owner wins and locks it ('shared' =
  // nobody); devices paired before owners existed (owner null) pick their own under This display →
  // Show only. A parent's device (full access) is never locked by its owner: the owner is only for
  // personal defaults (meMemberId), and the family filter works as on any unowned device. A member
  // deleted since falls back to everyone.
  const focusMember = members.find(m => m.id === (ownerLocks ? owner : device.focusMemberId))
  const meMemberId = members.some(m => m.id === owner) ? owner : null
  // The owner's language on their own device, else this device's, else the family's (i18n.ts
  // pickLang). Another language's words load first; the shell is keyed on what's shown, so memoized
  // screens redraw in it. A wall stays in its language when someone is picked (only activities follow them).
  const language = pickLang({ member: members.find(m => m.id === meMemberId)?.language, device: device.language, family: settings?.language })
  const [shownLang, setShownLang] = useState(lang)
  useEffect(() => {
    let live = true
    setLang(language).then(() => { if (live) { setShownLang(lang()); rememberLang(lang()) } }, () => { /* offline: keep what's shown */ })
    return () => { live = false }
  }, [language])
  // Automatic time format: in English the browser's region decides, as before; in another language
  // that language does (German: 15:40). The device's and family's picks come first.
  setHour12(resolveHour12(settings?.timeFormat, device.timeFormat, lang() === 'en' ? undefined : intlLocale())) // before anything below formats a time
  setCurrency(settings?.currency) // and a price (restaurants.ts priceLabel)
  const effectiveMemberId = focusMember?.id ?? selectedMemberId
  // A helper's own device (family.ts): no points, rewards or polls, even showing the whole family;
  // narrowed (helperView) to them and their kids unless a parent turned that on.
  const helperDevice = !parentDevice && !!members.find(m => m.id === meMemberId)?.helper
  const helperView = ownerLocks && !!focusMember?.helper
  const shownMemberIds = useMemo(() => shownIds(members, effectiveMemberId, helperView), [members, effectiveMemberId, helperView])
  const setMemberId = focusMember ? () => {} : setSelectedMemberId
  // A wall's picked person lasts until it goes idle (and isn't kept across a reload): while picked,
  // "Who?" prompts act as them (actingAs.ts). Pinned and personal devices keep theirs.
  useEffect(() => {
    const onIdle = () => setSelectedMemberId(p => pickAfterIdle(wall, p))
    window.addEventListener(IDLE_RESET_EVENT, onIdle)
    return () => window.removeEventListener(IDLE_RESET_EVENT, onIdle)
  }, [wall])

  // idle reset: 2 min of no touch/pointer/keyboard activity -> back to the page this screen opens to (startHash: Home's Board, a locked display's calendar view, or its chosen page), close sheets.
  // Not while someone is in a text field or a sheet has unsaved changes: a slow typist, a
  // screen-reader user reading a form or someone who stepped away mid-event mustn't lose it; the
  // family's wall waits only 10 minutes for that, then lets go of the field (wallScreen.ts idleWaits).
  // Tabbing, typing and wheel-scrolling all count as activity.
  // It's for the wall: on by default for wall screens and kids' devices, off for a parent's
  // phone or computer (Settings → This device can change either).
  const idleReset = device.idleReset ?? wallDefaultsOn(parentDevice, device)
  // The 10-minute ceiling is for the family's own wall only: a kid's tablet or a grown-up's own device keeps typed text.
  const sharedWall = isSharedWall(scope, owner, device)
  const lockView = device.lockView
  const startRef = useRef('#/home') // startTo below, for the idle timer
  // Wall screens and kids' devices stay on; a parent's phone locks as usual unless its own switch says otherwise.
  const keepOn = device.keepAwake ?? wallDefaultsOn(parentDevice, device)
  useEffect(() => { holdAwake('device', keepOn) }, [keepOn])
  useEffect(() => {
    if (!idleReset) return
    let timer: ReturnType<typeof setTimeout>
    let last = Date.now()
    const activity = () => { last = Date.now(); reset() }
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const field = document.activeElement
        const typing = field instanceof HTMLElement && field.matches('input:not([type="checkbox"]), textarea, select, [contenteditable]')
        if (idleWaits({ wall: sharedWall, idleFor: Date.now() - last, typing, unsaved: unsavedSheets.size > 0 })) { reset(); return }
        if (typing) field.blur() // the on-screen keyboard goes too
        // Never out of an open activity (Paint, the sticker book, an added game): a kid mid-picture
        // pauses, and taps inside an added activity's frame never reach this window anyway.
        // Nor out of shopping mode (the list is on screen in a store aisle, not on the wall), Get
        // stuff done (a routine takes a while: two minutes of brushing teeth isn't idle) or cooking
        // mode (hands in the dough). .cook-mode is both of the last two (GetStuffDone, CookingMode).
        if (location.hash.startsWith('#/activities/') || /^#\/lists\/[^/]+\/shop/.test(location.hash) || document.querySelector('.cook-mode, .shop-mode')) { reset(); return }
        window.dispatchEvent(new CustomEvent(IDLE_RESET_EVENT))
        // Idle wall display drifts back to Home - but never away from an OAuth consent screen.
        // Already on it: left as is, query and all (an open mode's ?gsd= is Home's own).
        // On Home already, Calendar's own idle handler picks Board or Newscast.
        const rest = startRef.current
        if (hashPath(location.hash) !== hashPath(rest) && location.hash !== '' && !location.hash.startsWith('#/authorize')) location.hash = rest
      }, IDLE_MS)
    }
    reset()
    const events = ['pointerdown', 'touchstart', 'keydown', 'focusin', 'wheel']
    events.forEach(ev => window.addEventListener(ev, activity, { passive: true }))
    return () => { clearTimeout(timer); events.forEach(ev => window.removeEventListener(ev, activity)) }
  }, [idleReset, lockView, sharedWall])

  // A toast with an action ("Event added · View") waits while it's hovered or focused, and for a
  // keyboard user it stays until the screen changes, so Tab can still reach its button.
  const [heldToast, setHeldToast] = useState<object | null>(null) // the toast under the pointer or focus
  const toastHeld = !!toastMsg && heldToast === toastMsg
  const keyboardUser = useRef(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Tab' || e.key === 'Enter') keyboardUser.current = true }
    const pointer = () => { keyboardUser.current = false }
    const route = () => setToastMsg(t => (t?.action ? null : t))
    window.addEventListener('keydown', key); window.addEventListener('pointerdown', pointer); window.addEventListener('hashchange', route)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', pointer); window.removeEventListener('hashchange', route) }
  }, [])
  useEffect(() => { if (toastMsg) announce(toastMsg.msg, toastMsg.persist) }, [toastMsg])
  const { offline: isOffline } = useOffline()
  useEffect(() => { if (!isOffline) setToastMsg(m => toastOnceOnline(m, tm(OFFLINE_MESSAGE))) }, [isOffline])
  useEffect(() => {
    if (!toastMsg || toastMsg.persist || toastHeld || (toastMsg.action && keyboardUser.current)) return
    const id = setTimeout(() => setToastMsg(null), toastMsg.action ? 8000 : 4000)
    return () => clearTimeout(id)
  }, [toastMsg, toastHeld])
  useEffect(() => { if (bannerMsg) announce(bannerMsg) }, [bannerMsg])
  // "When I start my day" medicines: a person's own device opening the app starts their day, once a
  // day (the server keeps the first of that, their Temp check and their check-in): a kid's device, or
  // a grown-up's own phone (a parent device they own). Never a parent's device for a kid.
  const medsOn = !!settings?.medications
  const dayOwner = meMemberId // a kid's own device or a grown-up's own phone
  const dayOwnerGrownUp = !!members.find(m => m.id === dayOwner)?.grownUp
  useEffect(() => {
    const today = dateKey(new Date())
    let last: string | null = null
    try { last = localStorage.getItem(DAY_STARTED_KEY) } catch { /* storage blocked: ask again, the server ignores repeats */ }
    if (!dayOwner || !dayStartDue({ medications: medsOn, parentDevice, ownerId: dayOwner, ownerGrownUp: dayOwnerGrownUp, today }, last)) return
    api.dayStarted(dayOwner).then(() => { try { localStorage.setItem(DAY_STARTED_KEY, today) } catch { /* as above */ } }).catch(() => { /* next refresh tries again */ })
  }, [medsOn, parentDevice, dayOwner, dayOwnerGrownUp, pollTick, manualTick])
  const choresOn = !!settings?.features.chores
  const rewardsShown = !!settings && rewardsOn(settings)
  useEffect(() => {
    if (!parentDevice || !choresOn) { setToApprove(0); setRewardRequests(0); return }
    // Chores, chores kids suggested and rewards waiting for an OK (approved rewards not given yet don't count: nothing to decide).
    Promise.all([api.getPendingApprovals(), rewardsShown ? api.getRedemptions({ status: 'pending' }) : [], api.getChoreSuggestions()])
      .then(([c, r, ideas]) => { setToApprove(c.length + r.length + ideas.filter(i => i.status === 'pending').length); setRewardRequests(r.length) }).catch(() => { /* keep the last count */ })
  }, [parentDevice, choresOn, rewardsShown, areaTicks.chores, manualTick])
  // With Paint, Photos and the sticker book all off, Activities stays while an added activity is on.
  const builtInActivities = !settings || shownActivities(settings).length > 0
  const [pluginsOn, setPluginsOn] = useState<boolean | null>(null)
  useEffect(() => {
    if (!hasKey || builtInActivities) return
    api.getPlugins().then(l => setPluginsOn(l.some(p => p.enabled))).catch(() => { /* keep what we knew */ })
  }, [hasKey, builtInActivities, pollTick, manualTick])
  const redirect = settings && (
    healthRoute ? healthRedirect(hash, health, restingHash(lockView))
      : section === 'medications' && wall && sharedWall ? restingHash(lockView)
      : featureRedirect(settings, section, sub, pluginsOn, lockView)
  )
  useEffect(() => {
    if (!redirect) return
    if (healthRoute && health === 'unavailable' && settings?.features.trackersHealth) setToastMsg({ msg: t('Health is only on grown-ups’ phones and computers.'), persist: false })
    if (incomingVillageInvite(location.hash)) setToastMsg({ msg: t('Open this invite on a parent’s device.'), persist: true })
    location.replace(redirect)
  }, [redirect, health, healthRoute, settings?.features.trackersHealth])
  const nav = settings ? navItems(settings, members.find(m => m.id === meMemberId), !!pluginsOn, lockView, !parentDevice && !!meMemberId, health) : []
  // Where this screen opens and rests (This screen → Open Kinwall to; Lock view wins), else Home.
  const startTo = settings ? startHash(device.startPage, lockView, nav, settings.features.newscast !== false) : restingHash(lockView)
  useEffect(() => { startRef.current = startTo }, [startTo])
  // Opened with no page in the address (a bookmark, the app's launch, a home-screen icon): the
  // chosen page, in place of the empty address so Back doesn't land on Home. Any link (a share,
  // a notification, a widget, pairing) names its page and is left alone, as is a reload. The boot
  // screen stays up until then, so Home doesn't flash first.
  const [opening, setOpening] = useState(() => namesNoPage(location.hash) && !!device.startPage)
  useEffect(() => { const done = () => setOpening(false); window.addEventListener('hashchange', done); return () => window.removeEventListener('hashchange', done) }, [])
  // Wait for identity for Me and Health, and for added activities if needed. Fall back to Home if they don't answer.
  const loaded = opening && !!settings && membersLoaded
  const waitsForHealth = health === 'pending' && (device.startPage === 'health' || (device.startPage === 'trackers' && !!settings && trackerKinds(settings).length === 0))
  const known = !waitsForHealth && (device.startPage !== 'profile' || !!identity) && (device.startPage !== 'activities' || builtInActivities || pluginsOn !== null)
  const opensTo = loaded && known ? startTo : null
  useEffect(() => { if (!opensTo) return; if (opensTo === '#/home') setOpening(false); else location.replace(opensTo) }, [opensTo])
  useEffect(() => { if (!loaded) return; const id = setTimeout(() => setOpening(false), 4000); return () => clearTimeout(id) }, [loaded])
  const tabLabel = tm(section === 'routine' ? msg('Free time') : section === 'profile' ? msg('Profile') : section === 'journal' ? msg('Journal') : section === 'insights' ? msg('Insights') : section === 'health' && health !== 'available' ? msg('Home') : section === 'medications' ? msg('Medicines') : section === 'away' ? msg('Away days') : section === 'wrapped' ? msg('Kinwall Wrapped') : section === 'activities' && sub === 'paint' ? msg('Paint') : section === 'activities' && sub === 'stickers' ? msg('Sticker book') : section === 'activities' && sub === 'photos' ? msg('Photos') : NAV_ITEMS.find(i => i.key === section)?.label ?? msg('Home'))
  const inApp = hasKey && !!settings && !wizardActive && (section === 'routine' || section === 'profile' || section === 'journal' || section === 'insights' || section === 'medications' || section === 'away' || section === 'wrapped' || NAV_ITEMS.some(i => i.key === section))
  // "Chores · Our Family": the family, not the product, is what tells tabs and home-screen icons apart.
  const familyName = settings?.familyName?.trim()
  useEffect(() => { document.title = inApp ? `${tabLabel} · ${familyName || 'Kinwall'}` : 'Kinwall' }, [tabLabel, inApp, familyName])

  if (wizardActive === null) {
    return (
      <div className={`gate-screen boot-screen${inNativeApp() ? ' native' : ''}`} style={bootMarkStyle()} role="main">
        <Brand />
        <div className="boot-below"><div className="gate-loading" role="status"><span className="spinner" aria-hidden="true" /><span className="sr-only">{t('Loading…')}</span></div></div>
      </div>
    )
  }
  if (wizardActive) {
    return <Setup oauth={oauthFlags} setupCode={urlKey ?? undefined} passkeyRequired={passkeyRequired} onDone={() => { setWizardActive(false); setHasKey(!!getKey()) }} />
  }

  // #/pair?code=XXXXXX is reached by scanning the QR code from another (usually keyless) device,
  // so it must be handled before the key gate below.
  if (tab === 'pair') {
    const code = new URLSearchParams(location.hash.split('?')[1] || '').get('code')?.replace(/\D/g, '').slice(0, 6) ?? ''
    return <PairPhoneScreen code={code} />
  }

  // #/authorize?… is an MCP client's OAuth consent (via /oauth/authorize) - handled before the key
  // gate too, since it signs in on its own and must not be sent to pairing.
  if (tab === 'authorize') return <AuthorizeScreen />

  // #/admin-setup?token=… is reached by scanning the QR code from the wall display's setup
  // wizard ("finish on your phone") — also handled before the key gate, this device has no key.
  if (tab === 'admin-setup') {
    const token = new URLSearchParams(location.hash.split('?')[1] || '').get('token') ?? ''
    return <AdminSetupScreen token={token} />
  }

  // The app takes it from here (it refreshes and reloads, or shows its own sign-in): blank, not
  // the pairing screen, so a signed-in phone never flashes "Pair this app".
  if (!hasKey && rejected && inNativeApp()) return <WaitForApp />
  if (!hasKey) return <PairingGate unfinished={unfinished} onKey={banner => { if (banner) setBannerMsg(banner); setHasKey(true) }} />
  if (isOpenStay(hash)) return <StayLinkPage key={hash} href={location.href} />
  if (!settings || !membersLoaded || opening) {
    return (
      <div className={`gate-screen boot-screen${inNativeApp() ? ' native' : ''}`} style={bootMarkStyle()} role="main">
        <Brand />
        <div className="boot-below">{loadError ? <div className="state-card">{t('Could not reach the server. Retrying…')}</div> : <div className="gate-loading" role="status"><span className="spinner" aria-hidden="true" /><span className="sr-only">{t('Loading…')}</span></div>}</div>
      </div>
    )
  }

  // "Me" is lit on their own profile only, not while looking at someone else's. Pages with no nav
  // item of their own light the one their back button goes to: Away days → Chores, someone's
  // insights → their profile (Me when it's theirs), medicines → Health on a grown-up's device.
  const navTab = (section === 'profile' || section === 'journal' || section === 'insights') && sub !== meMemberId ? ''
    : section === 'insights' ? 'profile'
    : section === 'away' ? 'chores'
    : section === 'medications' ? medicinesNavTab(health, sub, meMemberId)
    : section
  return (
    <AppContext.Provider value={{
      settings, members, categories, selectedMemberId: effectiveMemberId, setSelectedMemberId: setMemberId,
      actingMemberId: wall ? effectiveMemberId : null,
      // A helper's own device: them and the kids they look after, never things for everyone (family.ts).
      focusMemberId: focusMember?.id ?? null, focusShowsShared: !device.focusHideShared && !helperView, focusLocked: ownerLocks, meMemberId, parentDevice, parentPhone,
      shownMemberIds, helperDevice,
      wallScreen: wall && sharedWall,
      healthDevice: healthDevice === 'available',
      nav,
      refreshTick: pollTick + manualTick,
      reloadCore: () => setManualTick(t => t + 1),
      toast: (msg, persist = false, action) => setToastMsg({ msg, persist, action }),
    }}>
      <div key={shownLang} className={`app-shell ${navMode !== 'bottom' ? `app-shell-rail app-shell-rail-${navMode}` : ''}`}>
        {/* A button, not href="#main": the hash is the router. */}
        <button className="skip-link" onClick={() => document.getElementById('main')?.focus()}>{t('Skip to content')}</button>
        {navMode === 'left' && <Nav tab={navTab} mode={navMode} items={nav} toApprove={toApprove} rewardRequests={rewardRequests} />}
        <div className="main-col">
          <Header settings={settings} members={focusMember ? [focusMember] : helpersLast(members)} selectedMemberId={effectiveMemberId} isAdmin={scope === 'admin'} wall={wall} />
          <main className="content" id="main" tabIndex={-1}>
            <h1 className="sr-only">{tabLabel}</h1>
            {section === 'home' && <WrappedBanner />}
            <Suspense key={section} fallback={<ScreenLoading />}>
              {redirect ? null : healthRoute ? (health === 'available' ? <Health /> : <ScreenLoading />) : section === 'wrapped' ? <WrappedPage memberId={sub} /> : section === 'routine' ? <RoutineMode /> : section === 'profile' ? <Profile memberId={sub} /> : section === 'journal' ? <Journal memberId={sub} /> : section === 'insights' ? <Insights memberId={sub} /> : section === 'medications' ? (identity ? <Medications memberId={sub} /> : <ScreenLoading />) : section === 'activities' ? <Activities sub={sub} rest={rest} /> : section === 'rewards' ? <Rewards memberId={sub} /> : section === 'meals' ? <Meals /> : section === 'outings' ? <Outings /> : section === 'upkeep' ? <Upkeep /> : section === 'trips' ? <Trips /> : section === 'away' ? <Away /> : section === 'school' ? <School /> : tab === 'chores' ? <Chores /> : section === 'lists' ? <Lists /> : section === 'contacts' ? <Contacts /> : section === 'trackers' ? <Trackers sub={sub} /> : tab === 'settings' ? <SettingsView inviteDraft={inviteDraft} setInviteDraft={setInviteDraft} /> : section === 'calendar' ? <CalendarView key="calendar" place="calendar" /> : <CalendarView key="home" place="home" />}
            </Suspense>
          </main>
          {navMode === 'bottom' && <Nav tab={navTab} mode={navMode} items={nav} toApprove={toApprove} rewardRequests={rewardRequests} />}
        </div>
        {navMode === 'right' && <Nav tab={navTab} mode={navMode} items={nav} toApprove={toApprove} rewardRequests={rewardRequests} />}
        <BirthdayWelcome />
        <SaveIndicator />
        {toastMsg && (toastMsg.action
          ? <div className="toast toast-with-action" onPointerEnter={() => setHeldToast(toastMsg)} onPointerLeave={() => setHeldToast(null)} onFocus={() => setHeldToast(toastMsg)} onBlur={() => setHeldToast(null)}>
              {toastMsg.msg}<button type="button" className="toast-action" onClick={() => { setToastMsg(null); toastMsg.action!.run() }}>{toastMsg.action.label}</button>
            </div>
          : toastMsg.persist
          ? <button className="toast" onClick={() => setToastMsg(null)} aria-label={t('{message} (dismiss)', { message: toastMsg.msg })}>{toastMsg.msg} <span aria-hidden="true">✕</span></button>
          : <div className="toast">{toastMsg.msg}</div>)}
        {MOCK && inNativeApp() && <div className="demo-bar" role="status">{t('Demo — nothing is saved.')}<button type="button" className="demo-bar-leave" onClick={tellAppLeaveDemo}>{t('Leave demo')}</button></div>}
        {MOCK && !inNativeApp() && !sessionStorage.getItem('kinwall.demoClean') && <div className="demo-bar" role="status">{t('Demo — nothing is saved. Reload for a fresh copy.')}</div>}
        {bannerMsg && <button className="toast update-banner" onClick={() => setBannerMsg(null)}>{bannerMsg}</button>}
        {updateAvailable && <button className="toast update-banner" onClick={() => location.reload()}>{t('Kinwall updated — tap to reload')}</button>}
        {isPhone && <InstallNudge />}
        {settings.features.lists && <PinnedChecklist />}
        <QuietOverlay settings={settings} wall={wall} remote={nightScreen} rest={startTo} />
        {inNativeApp() && <LeaveByLiveActivity />}
        {inNativeApp() && <MedicationLiveActivity />}
      </div>
    </AppContext.Provider>
  )
}
