import { hasSaveDeadline, saveDeadline, SaveTimeout } from './saveDeadline.ts'
import { rememberPairing, endPairing } from './pairedBrowser.ts'
import type { PetCare, PetStarter, Wrapped } from './types.ts'
import type { PlanningDraft, WeeklyPlanning } from './weekly-planning.ts'
import type { Announcement, AnnouncementInput, Announcements } from './announcements.ts';
import type { InboxItem, InboxSort } from './inbox.ts';
import { lang, msg, t, tm, type Lang } from './i18n.ts'
import { useEffect, useRef, useState } from 'react'
import { remoteNightKey, type DeviceKind, type RemoteNight } from './wallScreen.ts'
import { tellAppSignedIn, tellAppSignedOut, tellAppDoseChanged } from './native.ts'
import { doseChanges } from './doseChanges.ts'
import { changedAreas, type RevAnswer } from './revs.ts'
import { failureMessage } from './failureMessage.ts'
import { mediaTokenStale } from './mediaToken.ts'
import { mock, mockPlugins } from './mock.ts'
import { SECURITY_PAGE } from './securityActivity.ts'
import { libraryQuery } from './library.ts'
import { readyToCook } from './meal-kits.ts'
import { readCache } from './readCache.ts'
import { dataAge } from './dataAge.ts'
import { isSave, saveState, saveStateChangesIn, type SaveState } from './saveState.ts'
import { applyChoreOps, applyListOps, cacheEntry, cachePut, clearOffline, enqueue, flush, onOutboxChange, outboxReady, pendingOps, type Dropped, type Op } from './outbox.ts'
import type { CustomScheme } from './skins.ts'
import type { PasskeyAuthenticator } from './webauthn.ts'
import type { BasicChoices, ReadyInput, MealKitDetail, Meal, MealInput, OrderItem, ParsedMenuItem, Recipe, RecipeTag, RecipeType, RecipeImport, RecipeInput, RecipePreviewResult, RecipeShare, Restaurant, RestaurantInput, ShoppingProjection } from './meal-types.ts'
import type { SchoolGrade, SchoolRecords, SchoolKid, SchoolKidInput, SchoolDays, SchoolLog, SchoolLunch, SchoolLogInput, SchoolSubject, SchoolSummary } from './types.ts'
import type { UpkeepArea, UpkeepDoneInput, UpkeepEntry, UpkeepFile, UpkeepJob, UpkeepJobInput, UpkeepStarter, UpkeepThing, UpkeepThingInput } from './types.ts'
import type { Outing, OutingCategory, OutingFeed, OutingFeedInput, OutingIdeas, OutingInput, OutingPile, Poll, PollInput, ChoreSuggestion, ChoreSuggestionAnswer, ChoreSuggestionInput, TaskAccount, TaskAppList, TaskLink, PantrySuggestions, PantryReceipt } from './types.ts'
import type { ActivityInput, AwayInput, CareInput, AwayPeriod, AwayReview, CalendarPublish, DateChangePreview, LegInput, LinkInput, LinkPreview, StayGroupInput, StayOptionInput, StopInput, Trip, TripInput, TripLinkRef, TripInvite, TripSummary, TripVillage, VillagePlaceInput, VillagePlaces } from './trip-types.ts'
import type { Countdown, CountdownDayInput, CountdownGate, CountdownLock, CountdownOpened, CountdownWaiting, HolidayShop, StyleOrder, WrapStyle } from './countdown.ts'
import type { Contact, ContactCategory, ContactInput, ImportPreviewEntry } from './contact-types.ts'
import type { EventVillage, Village, VillageAnswer, VillageGroup, VillageLink } from './types.ts'
import type { ActivityChoreProgress, OnlineTidbits, Plugin, PluginActionItem, PluginCatalogEntry,
  Milestone, MilestoneInput, StickerPack, StickerPatch, StickerPlacement, Photo, PhotoQuota, FamilyColoringPage, GooglePhotos, Reward, Redemption, RewardShare, PointAward, PointEntry, MemberStats, StatsPeriod,
  Account, ApiKey, AppNotification, Appearance, CalendarEntry, Category, Chore, ChoreDay, ChoreDateCount, LibraryChore, LibraryChoreInput, PendingApproval, EventInstance, LeaderboardEntry, LeaderboardPeriod, List,
  BarcodeLookup, BookResult, GeocodeResult, LibraryBook, LibraryBookInput, HiddenEvent, HostEvent, ImportResult, SecurityEvent, ListDetail, ListGroup, ListItem, ListItemInput, ListItemPatch, Member, Me, Note, NoteTarget, Passkey, TrackerEntry, TrackerInput, TrackerKind, Providers, PushSubscription, PushSubscriptionPrefs, RemoteCalendar, Settings, Snapshot, Board, Webhook, WebhookWithSecret,
  Newscast, NewscastItem, NewscastPostInput, NewscastReaction, OnThisDay, OurWeek, QuestionsToday, Together,
  TempCheck, TempCheckInput, Journal, JournalEntry, JournalPrivacy, Insights, InsightRange, Battery, Medication, MedicationInput, RefillCard, RefillRequest, MedicationsDue, MedicationDose, MedicationHistory, RememberedItem, RememberedItemInput, ListCatalog,
} from './types.ts'

/** Demo build: every call is served from mock.ts in memory - no server, nothing persists. */
const milestonePath = (id?: string) => ['api', 'reward-milestones', ...(id ? [encodeURIComponent(id)] : [])].join('/')
const demoFollows = new Map<string,{enabled:boolean;minutes:number;scope:'occurrence'|'series'}>()
export const MOCK = import.meta.env.VITE_MOCK === '1'
doseChanges.listen(tellAppDoseChanged)
/** This device's push subscription id (Settings → This display → Notifications), for its own prefs. */
export const PUSH_SUB_ID_KEY = 'kinwall.pushSubId'
const KEY_STORAGE = 'kinwall.apiKey'
const ADMIN_KEY_STORAGE = 'kinwall.adminKey' // sessionStorage: { key, expiresAt } — cleared after 5 min
const ADMIN_TTL_MS = 5 * 60 * 1000
const MEDIA_STORAGE = 'kinwall.mediaToken' // { of: the key's last 12 characters, token } from GET /api/media-token

export function getKey(): string | null {
  return localStorage.getItem(KEY_STORAGE)
}
export function setKey(key: string, unpairToken?: string) {
  rememberPairing(localStorage, key, unpairToken)
  localStorage.setItem(KEY_STORAGE, key)
  reads.clear()
  forgetMediaToken()
  refreshMediaToken()
  tellAppSignedIn()
  syncNow() // changes queued before a rejected key was replaced
}
/** Tries a key without keeping it: storing a key tells the app the page signed in, and dropping a
 * rejected one tells it the page signed out, so a mistyped key must never be stored. */
export async function checkKey(key: string): Promise<'ok' | 'rejected' | 'unreachable'> {
  if (MOCK) return 'ok'
  try {
    const res = await fetch(apiUrl('api/settings'), { headers: { Authorization: `Bearer ${key}` } })
    return res.ok ? 'ok' : res.status === 401 || res.status === 403 ? 'rejected' : 'unreachable'
  } catch { return 'unreachable' }
}
/** `rejected`: the server refused the key (revoked, or an app's short-lived key lapsed);
 * `signOut`: the person chose to sign out or unpair. */
export function clearKey(reason: 'signOut' | 'rejected' = 'signOut'): Promise<void> {
  const pairingEnded = reason === 'signOut' && !MOCK ? endPairing(localStorage, getKey(), apiUrl('api/pair/self')) : Promise.resolve()
  rememberPairing(localStorage, '', undefined)
  localStorage.removeItem(KEY_STORAGE)
  reads.clear()
  forgetMediaToken()
  tellAppSignedOut(reason)
  // Offline copies go with the key (and at start-up with no key: see below). A rejected key
  // (revoked, or the app's sign-in lapsed) keeps its queued changes: the same household signs in
  // again on this device and they go then. Await it before reloading.
  return Promise.all([
    pairingEnded,
    clearOffline(reason === 'rejected'),
    reason === 'signOut' && 'caches' in window ? caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))) : null,
  ]).then(() => {}, () => {})
}

/** Temporary admin key used only for accounts/oauth/keys/webhooks/calendar-create-delete
 * when the stored key is display-scoped. Expires 5 min after it's set. */
export function getAdminKey(): string | null {
  try {
    const raw = sessionStorage.getItem(ADMIN_KEY_STORAGE)
    if (!raw) return null
    const { key, expiresAt } = JSON.parse(raw) as { key: string; expiresAt: number }
    if (Date.now() > expiresAt) { sessionStorage.removeItem(ADMIN_KEY_STORAGE); return null }
    return key
  } catch { return null }
}
export function setAdminKey(key: string) {
  try { sessionStorage.setItem(ADMIN_KEY_STORAGE, JSON.stringify({ key, expiresAt: Date.now() + ADMIN_TTL_MS })) } catch { /* ignore */ }
}
export function clearAdminKey() {
  try { sessionStorage.removeItem(ADMIN_KEY_STORAGE) } catch { /* ignore */ }
}
/** A typed-in admin key, held for this session only once the server says it's an admin key (a
 * wrong key, or a display key, is dropped again, so nothing acts on it for the next 5 minutes). */
export async function verifyAdminKey(key: string): Promise<void> {
  setAdminKey(key)
  try {
    const me = await api.checkAdminKey()
    if (me.scope !== 'admin') throw new ApiError(403, t('That key has everyday access. Use a key with full access.'))
  } catch (e) { clearAdminKey(); throw e }
}

// An <img src> can't send a header, so its credential rides in the URL, where it lands in history
// and access logs. The server takes only a media token there (auth.ts mediaTokenFor), never the
// key: it opens only the images, as this key, and stays the same for this sign-in, so image URLs
// and the browser's cache stay put. Kept next to the key, for whichever key it came from: the
// Kinwall app swaps its hourly key in localStorage behind our back, and that's noticed here and the
// token asked for again (an app's token is per sign-in, so the one kept still works meanwhile).
let mediaAskedAt = 0
let mediaAsking = false
let mediaChecked = false // asked the server this load (mediaToken.ts); a different answer replaces the kept one, and images draw again
let mediaRetry: ReturnType<typeof setTimeout> | undefined
const mediaListeners = new Set<() => void>()
function forgetMediaToken() {
  try { localStorage.removeItem(MEDIA_STORAGE) } catch { /* nothing kept */ }
  mediaAskedAt = 0
}
function savedMediaToken(): { of: string; token: string | null } | null {
  try { return JSON.parse(localStorage.getItem(MEDIA_STORAGE) ?? 'null') } catch { return null }
}
function refreshMediaToken() {
  const key = getKey()
  if (MOCK || !key || mediaAsking || !mediaTokenStale(savedMediaToken(), key, mediaChecked)) return
  // At most once a minute, so a wall that starts offline doesn't ask on every image; and again then.
  const wait = mediaAskedAt + 60_000 - Date.now()
  if (wait > 0) { mediaRetry ??= setTimeout(() => { mediaRetry = undefined; refreshMediaToken() }, wait); return }
  mediaAsking = true
  mediaAskedAt = Date.now()
  fetch(apiUrl('api/media-token'), { headers: { Authorization: `Bearer ${key}` } })
    .then(r => (r.ok ? r.json() as Promise<{ token: string | null }> : null))
    .then(r => {
      if (!r || getKey() !== key) return
      mediaChecked = true
      const before = savedMediaToken()?.token
      localStorage.setItem(MEDIA_STORAGE, JSON.stringify({ of: key.slice(-12), token: r.token }))
      if (r.token !== before) mediaListeners.forEach(l => l()) // images drawn without it draw again (usePoll)
    })
    .catch(() => { /* offline: try again later */ })
    .finally(() => { mediaAsking = false })
}
/** An image route with this sign-in's media token as ?key=, or '' while the token isn't known yet (the
 * first start after signing in, a wall that boots offline with none kept): never the full key. */
function mediaUrl(path: string, more = ''): string {
  const key = getKey()
  if (!key) return ''
  const saved = savedMediaToken()
  if (mediaTokenStale(saved, key, mediaChecked)) refreshMediaToken()
  return saved?.token ? apiUrl(`${path}?key=${encodeURIComponent(saved.token)}${more}`) : ''
}

export { ApiError } from './apiError.ts'
import { ApiError } from './apiError.ts'
/** A goal that hasn't dropped yet comes without a name (the server hides it): everywhere it shows, it's a 🎁 Surprise. */
const surpriseGoal = (m: Member): Member => (m.rewardGoal?.surprise ? { ...m, rewardGoal: { ...m.rewardGoal, title: t('Surprise'), emoji: '🎁' } } : m)

// Server may be mounted under a sub-path (e.g. Home Assistant ingress); resolve API paths
// (no leading slash) against the page's own base rather than assuming the origin root.
function apiUrl(path: string): string {
  return new URL(path, document.baseURI).toString()
}

// In-flight changes (non-GET requests) drive the "Saving… / Saved / Not saved" pill (saveState.ts).
// Background polling is all GET, and the pairing screen's poll isn't a change, so neither shows.
let savesInFlight = 0
let lastSavedAt = 0
let lastUncertainAt = 0
let lastFailedAt = 0
let savingSince = 0 // when savesInFlight last went from 0 to 1
const saveListeners = new Set<() => void>()
const notifySaves = () => saveListeners.forEach(l => l())
/** `failures: false` for replays of queued changes: one that doesn't go through stays queued (and
 * one the server refuses is reported by onSynced), so it isn't "Not saved". */
function trackSave<T>(p: Promise<T>, failures = true): Promise<T> {
  if (savesInFlight++ === 0) savingSince = Date.now()
  notifySaves()
  return p.then(
    v => { lastSavedAt = Date.now(); return v },
    e => {
      if (failures) {
        if (e instanceof ApiError && e.status === 408) lastUncertainAt = Date.now()
        else lastFailedAt = Date.now()
      }
      throw e
    },
  ).finally(() => { savesInFlight--; notifySaves() })
}

const saveTimes = () => ({ inFlight: savesInFlight, uncertainAt: lastUncertainAt, savedAt: lastSavedAt, failedAt: lastFailedAt, now: Date.now(), since: savingSince })

/** 'saving' while any change is in flight, then 'saved' for a moment after a successful one, or
 * 'failed' for a little longer when the last one didn't go through. */
export function useSaveState(): SaveState {
  const [, rerender] = useState(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    // "Saved" and "Not saved" go on their own, including after a save made just before this mounted
    // (the setup wizard's last step, then the app): without that timer they would stay up for good.
    const hideLater = () => {
      clearTimeout(timer)
      const left = saveStateChangesIn(saveTimes())
      if (left !== null) timer = setTimeout(() => rerender(n => n + 1), left)
    }
    const onChange = () => { rerender(n => n + 1); hideLater() }
    hideLater()
    saveListeners.add(onChange)
    return () => { saveListeners.delete(onChange); clearTimeout(timer) }
  }, [])
  return saveState(saveTimes())
}

// ---- offline --------------------------------------------------------------------------------
// Reads: the GETs below keep their last good answer (IndexedDB, per server) and fall back to it
// when the network fails or dawdles. Writes: list item and chore ticks go through a persistent
// outbox (outbox.ts) and replay when the connection returns; every other write says it needs one.

export const OFFLINE_MESSAGE = msg("You're offline. This will work when you're back online.")
// What an ordinary view reads. Not admin-only data (trackers, keys, accounts, webhooks) and never
// with the temporary admin key.
const CACHEABLE = /^api\/(me|settings|appearance|members|categories|lists|board|snapshot|events|chores|meals|recipes|restaurants|announcements|inbox|outings|outing-categories|outing-feeds|upkeep|school|notes|notifications|leaderboard)([/?]|$)/
const SLOW_MS = 4000 // one bar in a grocery store: show the last copy rather than a spinner

let offline = typeof navigator !== 'undefined' && navigator.onLine === false
const offlineListeners = new Set<() => void>()
function setOffline(v: boolean) {
  if (v === offline) return
  offline = v
  offlineListeners.forEach(l => l())
  if (!v) syncNow()
}
const outboxTag = () => apiUrl('api/')

// How old what's on screen is, for "Last updated 2:15 PM" while offline (dataAge.ts).
const ages = dataAge()
function shownKept(at: number | undefined) {
  const before = ages.lastUpdated()
  ages.shown(at)
  if (ages.lastUpdated() !== before) offlineListeners.forEach(l => l())
}

/** { offline, pending, lastUpdated }: offline once a request fails for want of a network (or the
 * browser says so) until one gets through; pending = queued changes not yet on the server;
 * lastUpdated = when the oldest data on screen came from the server (ms), null when not known. */
export function useOffline(): { offline: boolean; pending: number; lastUpdated: number | null } {
  const [, rerender] = useState(0)
  useEffect(() => {
    const on = () => rerender(n => n + 1)
    offlineListeners.add(on)
    const off = onOutboxChange(on)
    return () => { offlineListeners.delete(on); off() }
  }, [])
  return { offline, pending: MOCK ? 0 : pendingOps(outboxTag()).length, lastUpdated: MOCK ? null : ages.lastUpdated() }
}

// Copies kept in memory for speed (readCache.ts): a screen visited a moment ago draws at once.
const reads = readCache()
const freshenedListeners = new Set<() => void>()
let freshenedTimer: ReturnType<typeof setTimeout> | undefined
/** A screen was drawn from a kept copy and the server's answer turned out different: read again. */
export const onFreshened = (l: () => void) => { freshenedListeners.add(l); return () => { freshenedListeners.delete(l) } }
function freshened() {
  // Several reads that come back together refresh the screen once.
  freshenedTimer ??= setTimeout(() => { freshenedTimer = undefined; freshenedListeners.forEach(l => l()) }, 100)
}

async function cachedGet<T>(path: string): Promise<T> {
  const k = apiUrl(path)
  const kept = reads.peek(k)
  // Drawn from the copy in memory: note how old it is, as the IndexedDB path does (useKept), so
  // "Last updated" offline isn't the time some other screen last reached the server.
  if (kept) shownKept(kept.at)
  if (kept && !kept.check) return kept.value as T
  const gen = reads.gen()
  const fresh = send<T>(path, {})
  fresh.then(v => { cachePut(k, v); if (reads.put(k, v, gen) && kept) freshened() }).catch(() => {})
  if (kept) return kept.value as T // shown now, checked meanwhile
  const stale = cacheEntry<T>(k)
  return new Promise<T>((resolve, reject) => {
    let settled = false
    // The kept copy, noting how old it is; the first answer wins (a fresh one that beat it is current).
    const useKept = (c: { v: T; at?: number }) => { if (!settled) { settled = true; shownKept(c.at); resolve(c.v) } }
    const fallback = (e: unknown) => stale.then(c => (c?.v !== undefined ? useKept(c) : reject(e)), () => reject(e))
    fresh.then(v => { settled = true; resolve(v) }, e => (e instanceof ApiError && e.status === 0 ? fallback(e) : reject(e)))
    setTimeout(() => stale.then(c => { if (c?.v !== undefined) useKept(c) }, () => {}), SLOW_MS)
  })
}

type SyncResult = { sent: number; dropped: Dropped[] }
const syncListeners = new Set<(r: SyncResult) => void>()
/** Called after a replay sent or dropped something: refresh views, and say what was dropped. */
export const onSynced = (l: (r: SyncResult) => void) => { syncListeners.add(l); return () => { syncListeners.delete(l) } }

/** Replay queued changes now (no-op in the demo, signed out, or known offline). */
export function syncNow() {
  if (MOCK || !getKey() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
  flush(outboxTag(), op => {
    const init = { method: op.method, body: op.body === undefined ? undefined : JSON.stringify(op.body) }
    return offline ? send(op.path, init) : trackSave(send(op.path, init), false) // no "Saving…" flashes while retrying offline
  }).then(r => { if (r.sent || r.dropped.length) syncListeners.forEach(l => l(r)) }, () => {})
}

/** Queues a change (shown at once, sent in order, kept across reloads) and starts sending it. */
function queue(method: Op['method'], path: string, body?: unknown): Op {
  const op: Op = { tag: outboxTag(), method, path, body }
  reads.changed()
  enqueue(op).then(syncNow, syncNow)
  return op
}

if (!MOCK && typeof window !== 'undefined') {
  window.addEventListener('online', () => { setOffline(false); syncNow(); refreshMediaToken() })
  window.addEventListener('offline', () => setOffline(true))
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow() })
  setInterval(() => { if (pendingOps(outboxTag()).length) syncNow() }, 15000)
  if (getKey()) { outboxReady().then(syncNow); refreshMediaToken() }
  else clearOffline().catch(() => {}) // signed out (however it happened): nothing kept for the next person
}

async function req<T>(path: string, { quiet, ...opts }: RequestInit & { useAdmin?: boolean; quiet?: boolean } = {}): Promise<T> {
  // Only saves show in the pill (saveState.ts isSave): a preview, a sign-in step or a PIN check
  // changes nothing, so it never says "Saved" or "Not saved"; nor does a write the app makes on its
  // own (`quiet`), since the person didn't save anything.
  const isChange = !quiet && isSave(opts.method, path)
  return isChange ? trackSave(send<T>(path, opts)) : send<T>(path, opts)
}

async function send<T>(path: string, opts: RequestInit & { useAdmin?: boolean }): Promise<T> {
  if (!hasSaveDeadline(path, opts)) return sendRequest<T>(path, opts)
  try { return await saveDeadline(signal => sendRequest<T>(path, { ...opts, signal }), opts.signal) }
  catch (e) {
    if (e instanceof SaveTimeout) throw new ApiError(408, t("The server took too long to answer. Your change may have been saved. Your text is still here; check before trying again."))
    throw e
  }
}

async function sendRequest<T>(path: string, opts: RequestInit & { useAdmin?: boolean }): Promise<T> {
  if (MOCK && /^api\/weekly-plan([/?]|$)/.test(path)) {
    const { mockWeeklyPlanningRequest } = await import('./mock-weekly-planning.ts')
    return mockWeeklyPlanningRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/(meal-kits|meals|recipes|recipe-shares|recipe-tags|recipe-types|restaurants)([/?]|$)/.test(path)) {
    const { mockMealRequest } = await import('./mock-meals.ts')
    return mockMealRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/(outings|outing-categories|outing-feeds|share|events\/[^/]+\/outing)([/?]|$)/.test(path)) {
    const { mockOutingRequest } = await import('./mock-outings.ts')
    return mockOutingRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/upkeep([/?]|$)/.test(path)) {
    const { mockUpkeepRequest } = await import('./mock-upkeep.ts')
    return mockUpkeepRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/school([/?]|$)/.test(path)) {
    const { mockSchoolRequest } = await import('./mock-school.ts')
    return mockSchoolRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/announcements([/?]|$)/.test(path)) {
    const { mockAnnouncementRequest } = await import('./mock-announcements.ts')
    return mockAnnouncementRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/inbox([/?]|$)/.test(path)) {
    const { mockInboxRequest } = await import('./mock-inbox.ts')
    return mockInboxRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/(trips|away|stay-links|polls\/trip-)/.test(path)) {
    const { mockTripRequest } = await import('./mock-trips.ts')
    return mockTripRequest(path, opts) as Promise<T>
  }
  if (MOCK && /^api\/polls([/?]|$)/.test(path)) {
    const { mockPollRequest } = await import('./mock-polls.ts')
    return mockPollRequest(path, opts) as Promise<T>
  }
  const { useAdmin, ...init } = opts
  const key = useAdmin ? (getAdminKey() ?? getKey()) : getKey()
  // A change (or an attempt at one): no screen may draw from a copy read before it, whether it
  // went through or not.
  const change = !!init.method && init.method !== 'GET'
  if (change) reads.changed()
  let res: Response
  try {
    res = await fetch(apiUrl(path), {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        'Accept-Language': lang(), // the server writes its text (errors, insights, the newscast) in the language shown
        ...init.headers,
      },
    })
  } catch (e) {
    if (init.signal?.aborted) throw e
    if (change) reads.changed()
    // No response at all: no network (or the server is unreachable). Status 0 tells callers apart.
    setOffline(true)
    throw new ApiError(0, tm(OFFLINE_MESSAGE))
  }
  ages.reached(Date.now())
  setOffline(false)
  if (change) reads.changed() // reads that started while it was on its way may predate it
  if (!res.ok) {
    let msg = res.statusText
    // Most routes send SPEC's { error: string }, but zod validation failures come back as
    // { error: { name, message } } — handle both so the UI never toasts "[object Object]".
    try {
      const err = (await res.json()).error
      msg = typeof err === 'string' ? err : err?.message ?? msg
    } catch { /* ignore */ }
    throw new ApiError(res.status, failureMessage(res.status, msg))
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

const get = <T,>(path: string, useAdmin?: boolean) => (!useAdmin && getKey() && CACHEABLE.test(path) ? cachedGet<T>(path) : req<T>(path, { useAdmin }))
const post = <T,>(path: string, body?: unknown, useAdmin?: boolean) => req<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), useAdmin })
const patch = <T,>(path: string, body: unknown, useAdmin?: boolean) => req<T>(path, { method: 'PATCH', body: JSON.stringify(body), useAdmin })
const put = <T,>(path: string, body: unknown, useAdmin?: boolean) => req<T>(path, { method: 'PUT', body: JSON.stringify(body), useAdmin })
const del = <T,>(path: string, useAdmin?: boolean) => req<T>(path, { method: 'DELETE', useAdmin })

/** Home upkeep's paths: an id in a path, and a query from what's set. */
const U = (id: string) => encodeURIComponent(id)
const qs = (q: Record<string, string | undefined>) => { const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString(); return p ? '?' + p : '' }

type TripPart = 'stops' | 'stay-groups' | 'stays' | 'legs' | 'items' | 'care'
const routinePath = (id: string) => ['api', 'routine-mode', U(id)].join('/')

const recipeTagsPath = 'api/recipe-tags'
const recipeTypesPath = 'api/recipe-types'

export const api = {
  getPetCare: (id: string, date: string): Promise<PetCare> => MOCK ? mock.getChoresDay(date).then(chores => ({ date, chores: chores.filter(c => c.petIds?.includes(id)), jobs: [], history: [] })) : get<PetCare>('api/pets/' + U(id) + '/care' + qs({ date })),
  getPetStarters: (id: string): Promise<PetStarter[]> => MOCK ? Promise.resolve([]) : get<PetStarter[]>('api/pets/' + U(id) + '/starters'),
  addPetStarters: (id: string, tasks: (PetStarter & { memberId: string | null; points: number })[]) => post<{ added: number }>('api/pets/' + U(id) + '/starters', { tasks }),

  getWeeklyPlanning: (weekStart?: string) => get<WeeklyPlanning>('api/weekly-plan' + qs({ weekStart })),
  saveWeeklyDraft: (weekStart: string, revision: number, draft: PlanningDraft) => put<WeeklyPlanning>('api/weekly-plan/' + encodeURIComponent(weekStart), { revision, draft }),
  applyWeeklyPlan: (weekStart: string, input: { revision: number; sourceVersion: number; requestId: string; draft: PlanningDraft }) => post<WeeklyPlanning>('api/weekly-plan/' + encodeURIComponent(weekStart) + '/apply', input),
  getRoutineMode: (id: string) => MOCK ? import('./mock-routine.ts').then(m => m.mockRoutine(id)) : get<import('./routineMode.ts').RoutineState>(routinePath(id)),
  setRoutineMode: (id: string, policy: import('./routineMode.ts').RoutinePolicy) => MOCK ? import('./mock-routine.ts').then(m => m.mockRoutine(id, policy)) : put<import('./routineMode.ts').RoutinePolicy>(routinePath(id), policy),
  grantFreeTime: (id: string, minutes: number) => MOCK ? import('./mock-routine.ts').then(m => m.mockGrantFreeTime(id, minutes)) : post<import('./routineMode.ts').RoutineState>(routinePath(id) + '/bonus', { minutes }),
  endFreeTime: (id: string, grantId: string) => MOCK ? import('./mock-routine.ts').then(m => m.mockEndFreeTime(id, grantId)) : del<import('./routineMode.ts').RoutineState>(routinePath(id) + '/bonus/' + U(grantId)),
  useFreeTime: (id: string) => MOCK ? import('./mock-routine.ts').then(m => m.mockUseFreeTime(id)) : post<import('./routineMode.ts').RoutineState>(routinePath(id) + '/bonus/use', {}),
  getRoutineDevices: (id: string): Promise<import('./routineDevices.ts').RoutineDevices> => MOCK ? import('./mock-routine.ts').then(m => m.mockRoutineDevices(id)) : get<import('./routineDevices.ts').RoutineDevices>(['api', 'routine-mode', U(id), 'devices'].join('/')),
  setRoutineDeviceEnrollment: (id: string, deviceId: string, enrolled: boolean) => MOCK ? import('./mock-routine.ts').then(m => m.mockRoutineEnrollment(id, deviceId, enrolled)) : patch<{ enrolled: boolean }>(['api', 'routine-mode', U(id), 'devices', U(deviceId)].join('/'), { enrolled }),
  getContacts: () => MOCK ? mock.getContacts() : get<Contact[]>('api/contacts'),
  getContactCategories: () => MOCK ? mock.getContactCategories() : get<ContactCategory[]>('api/contact-categories'),
  createContact: (body: ContactInput) => MOCK ? mock.createContact(body) : post<Contact>('api/contacts', body),
  updateContact: (id: string, body: Partial<ContactInput>) => MOCK ? mock.updateContact(id, body) : patch<Contact>(`api/contacts/${encodeURIComponent(id)}`, body),
  deleteContact: (id: string) => MOCK ? mock.deleteContact(id) : del<void>(`api/contacts/${encodeURIComponent(id)}`),
  // The server parses vCard text (or checks drafts from the device's contact picker) and finds duplicates.
  previewContactImport: (body: { vcard: string } | { contacts: ContactInput[] }) => MOCK ? mock.previewContactImport(body) : post<{ entries: ImportPreviewEntry[] }>('api/contacts/import/preview', body),
  importContacts: (body: { contacts: ContactInput[]; strategy: 'create' | 'merge'; mergeTargets?: string[]; confirmMerge?: true }) => MOCK ? mock.importContacts(body) : post<{ created: number; merged: number; skipped: number; ids: string[] }>('api/contacts/import', body),
  getMealKits: () => get<MealKitDetail[]>('api/meal-kits'),
  addReadyItem: (input: ReadyInput) => post<MealKitDetail>('api/meal-kits', input),
  updateReadyItem: (id: string, input: Partial<Pick<ReadyInput, 'kind' | 'title' | 'quantity' | 'servings' | 'cookBy'>>) => patch<{ ok: boolean }>('api/meal-kits/' + encodeURIComponent(id), input),
  getMealPrep: (date: string) => get<Meal[]>('api/meals/prep?date=' + encodeURIComponent(date)),
  finishMealPrep: (date: string, mealIds: string[]) => post<{ ok: boolean }>('api/meals/prep', { date, mealIds }),
  markMealKitDone: (id: string, count?: number) => post<{ ok: boolean }>('api/meal-kits/' + encodeURIComponent(id) + '/done', { count }),
  deleteMealKit: (id: string) => del('api/meal-kits/' + encodeURIComponent(id)),
  getRecipes: (archived = false) => get<Recipe[]>(`api/recipes?archived=${archived}`),
  getRecipeTags: () => get<RecipeTag[]>(recipeTagsPath),
  createRecipeTag: (name: string) => post<RecipeTag>(recipeTagsPath, { name }),
  renameRecipeTag: (id: string, name: string) => patch<RecipeTag>(`${recipeTagsPath}/${encodeURIComponent(id)}`, { name }),
  deleteRecipeTag: (id: string) => del(`${recipeTagsPath}/${encodeURIComponent(id)}`),
  getRecipeTypes: () => get<RecipeType[]>(recipeTypesPath),
  createRecipeType: (name: string) => post<RecipeType>(recipeTypesPath, { name }),
  renameRecipeType: (id: string, name: string) => patch<RecipeType>(`${recipeTypesPath}/${encodeURIComponent(id)}`, { name }),
  deleteRecipeType: (id: string) => del(`${recipeTypesPath}/${encodeURIComponent(id)}`),
  createRecipe: (body: RecipeInput) => post<Recipe>('api/recipes', body),
  getRecipe: (id: string) => get<Recipe>(`api/recipes/${encodeURIComponent(id)}`),
  // Read a recipe page (or pasted text) into a preview; nothing is saved until importRecipe.
  previewRecipeUrl: (url: string) => post<RecipePreviewResult>('api/recipes/import-url', { url, photo: true }),
  previewRecipeText: (text: string, url?: string) => post<RecipePreviewResult>('api/recipes/parse-text', { text, ...(url && { url }) }),
  importRecipe: (body: RecipeImport) => post<{ recipeId: string; created: boolean }>('api/recipes/import', body),
  updateRecipe: (id: string, body: Partial<RecipeInput>) => patch<Recipe>(`api/recipes/${encodeURIComponent(id)}`, body),
  deleteRecipe: (id: string) => del(`api/recipes/${encodeURIComponent(id)}`),
  // A basic: link it to the other recipes' unlinked lines that name it.
  linkBasicUses: (id: string) => post<{ linked: number }>(`api/recipes/${encodeURIComponent(id)}/link-uses`),
  // A recipe's public link: made once (asking again returns the same one), and turned off.
  /** The recipe's link, made family-only the first time; `public` and `readable` change who it opens for. */
  shareRecipe: (id: string, change?: { public?: boolean; readable?: boolean; newPreview?: boolean }) => post<RecipeShare & { token: string }>(`api/recipes/${encodeURIComponent(id)}/share`, change),
  /** Which of the family's recipes a /r/ link opens (what follows /r/). Rejects for any other link. */
  sendRecipe: (id: string, body: { to: string[]; note?: string; memberId?: string }) => post<{ to: string[] }>('api/recipes/' + encodeURIComponent(id) + '/send', body),
  findSharedRecipe: (link: string) => post<{ recipeId: string }>('api/recipe-shares/find', { link }),
  unshareRecipe: (id: string) => del(`api/recipes/${encodeURIComponent(id)}/share`),
  // null clears the member's rating.
  rateRecipe: (id: string, memberId: string, stars: number | null) => put<Recipe>(`api/recipes/${encodeURIComponent(id)}/rating`, { memberId, stars }),
  favoriteRecipe: (id: string, memberId: string, favorite: boolean) => put<Recipe>(`api/recipes/${encodeURIComponent(id)}/favorite`, { memberId, favorite }),
  getRestaurants: (archived = false) => get<Restaurant[]>(`api/restaurants?archived=${archived}`),
  createRestaurant: (body: RestaurantInput) => post<Restaurant>('api/restaurants', body),
  updateRestaurant: (id: string, body: Partial<RestaurantInput>) => patch<Restaurant>(`api/restaurants/${encodeURIComponent(id)}`, body),
  deleteRestaurant: (id: string) => del(`api/restaurants/${encodeURIComponent(id)}`),
  // Pasted menu text read into items to review; nothing is saved.
  parseMenuText: (text: string) => post<{ items: ParsedMenuItem[] }>('api/restaurants/parse-menu', { text }),
  restaurantDetails: (url: string) => post<{ details: Pick<RestaurantInput, 'name' | 'cuisine' | 'phone' | 'address' | 'website' | 'menuUrl'> }>('api/restaurants/details', { url }),
  // Order nights: a member's order (no items and no note clears it), asking who's eating, and the meal behind a calendar event.
  setMealOrder: (mealId: string, memberId: string, body: { items: OrderItem[]; note: string | null }) => put<Meal>(`api/meals/${encodeURIComponent(mealId)}/orders/${encodeURIComponent(memberId)}`, body),
  askForOrders: (mealId: string) => post<{ ok: boolean; sent: number }>(`api/meals/${encodeURIComponent(mealId)}/ask-orders`),
  getEventMeal: async (eventId: string): Promise<{ meal: Meal | null }> => MOCK ? (await import('./mock-meals.ts')).mockEventMeal(eventId) : get(`api/events/${encodeURIComponent(eventId)}/meal`),
  getAnnouncements: (status: 'active' | 'all' = 'active') => get<Announcements>('api/announcements?status=' + status),
  createAnnouncement: (body: AnnouncementInput) => post<Announcement>('api/announcements', body),
  // The quick-capture inbox (parents): sorting makes the task, event or note on the server.
  getInbox: () => get<{ items: InboxItem[] }>('api/inbox'),
  addToInbox: (body: { id: string; text: string }) => post<InboxItem>('api/inbox', body),
  setInboxStatus: (id: string, status: 'open' | 'cleared') => patch<InboxItem>('api/inbox/' + U(id), { status }),
  sortInboxItem: (id: string, body: InboxSort) => post<InboxItem>('api/inbox/' + U(id) + '/sort', body),
  updateAnnouncement: (id: string, body: Partial<AnnouncementInput>) => patch<Announcement>('api/announcements/' + U(id), body),
  deleteAnnouncement: (id: string) => del<{ ok: boolean }>('api/announcements/' + U(id)),
  // The village (routes/village.ts): parents' devices.
  getVillage: () => get<Village>('api/village'),
  setVillageName: (name: string) => put<{ name: string; nameConfirmed: true }>('api/village/name', { name }),
  createVillageInvite: () => post<{ id: string; invite: string; expiresAt: string }>('api/village/invites'),
  joinVillage: (invite: string) => post<VillageLink>('api/village/join', { invite }),
  acceptVillageLink: (id: string) => post<VillageLink>('api/village/links/' + U(id) + '/accept'),
  chooseVillageBlock: (id: string, family: string, choice: 'stay' | 'leave') => put<{ ok: true }>('api/village/groups/' + U(id) + '/block-choice', { family, choice }),
  blockVillageLink: (id: string) => post<{ ok: true }>('api/village/links/' + U(id) + '/block'),
  removeVillageLink: (id: string) => del<{ ok: true }>('api/village/links/' + U(id)),
  createVillageGroup: (body: { name: string; color: string; emoji: string | null }) => post<VillageGroup>('api/village/groups', body),
  removeVillageGroup: (id: string) => del<{ ok: true }>('api/village/groups/' + U(id)),
  addToVillageGroup: (id: string, linkId: string) => put<VillageGroup>('api/village/groups/' + U(id) + '/families/' + U(linkId), {}),
  removeFromVillageGroup: (id: string, linkId: string) => del<VillageGroup>('api/village/groups/' + U(id) + '/families/' + U(linkId)),
  getEventVillage: (eventId: string, occurrence?: string) => req<EventVillage>('api/events/' + U(eventId) + '/village' + (occurrence ? '?occurrence=' + U(occurrence) : ''), {}), // never from the offline cache: answers and comments change from outside
  shareEventWithVillage: (eventId: string, groupId: string) => put<EventVillage>('api/events/' + U(eventId) + '/village', { groupId }),
  stopSharingEvent: (eventId: string) => del<{ ok: true }>('api/events/' + U(eventId) + '/village'),
  answerVillageEvent: (eventId: string, answer: VillageAnswer, occurrence?: string) => put<EventVillage>('api/events/' + U(eventId) + '/village/rsvp', { answer, occurrence }),
  cancelVillageOccurrence: (eventId: string, occurrence: string, cancelled: boolean) => put<EventVillage>('api/events/' + U(eventId) + '/village/cancelled', { occurrence, cancelled }),
  commentOnVillageEvent: (eventId: string, body: string) => post<EventVillage>('api/events/' + U(eventId) + '/village/comments', { body }),
  readVillageEvent: (eventId: string, at: string) => post<{ ok: true }>('api/events/' + U(eventId) + '/village/read', { at }),
  readVillageTrip: (tripId: string, at: string) => post<{ ok: true }>('api/trips/' + U(tripId) + '/village/read', { at }),
  deleteVillageComment: (eventId: string, id: string) => del<EventVillage>('api/events/' + U(eventId) + '/village/comments/' + U(id)),
  getTripVillage: (tripId: string) => req<TripVillage>('api/trips/' + U(tripId) + '/village', {}), // never from the offline cache
  shareTrip: (tripId: string, body: { groupId: string; stays: boolean; legs: boolean; families?: string[] }) => put<Trip>('api/trips/' + U(tripId) + '/village', body),
  inviteToTrip: (tripId: string, families: string[]) => post<TripVillage>('api/trips/' + U(tripId) + '/village/invites', { families }),
  uninviteFromTrip: (tripId: string, family: string) => del<TripVillage>('api/trips/' + U(tripId) + '/village/invites?family=' + U(family)),
  leaveTrip: (tripId: string, keep: boolean) => post<{ ok: true; tripId: string | null }>('api/trips/' + U(tripId) + '/village/leave', { keep }),
  getTripInvites: () => req<TripInvite[]>('api/village/trip-invites', {}),
  acceptTripInvite: (id: string) => post<{ tripId: string }>('api/village/trip-invites/' + U(id) + '/accept', {}),
  declineTripInvite: (id: string) => post<{ ok: true }>('api/village/trip-invites/' + U(id) + '/decline', {}),
  stopSharingTrip: (tripId: string) => del<{ ok: true }>('api/trips/' + U(tripId) + '/village'),
  answerVillageTrip: (tripId: string, answer: VillageAnswer) => put<TripVillage>('api/trips/' + U(tripId) + '/village/rsvp', { answer }),
  commentOnVillageTrip: (tripId: string, body: string) => post<TripVillage>('api/trips/' + U(tripId) + '/village/comments', { body }),
  makeStayLink: (trip: string, kind: 'place' | 'stay', id: string) => req<{ url: string; shared: boolean }>('api/trips/' + U(trip) + '/stay-links', { method: 'POST', body: JSON.stringify({ kind, id }), quiet: true }),
  openStayLink: (link: string, signal: AbortSignal) => req<{ destination: import('./stayLink.ts').StayDestination | null }>('api/stay-links/open', { method: 'POST', body: JSON.stringify({ link }), quiet: true, signal }),
  getTripPlaces: (tripId: string) => req<VillagePlaces>('api/trips/' + U(tripId) + '/village/places', {}), // never from the offline cache: other families' ratings change from outside
  addTripPlace: (tripId: string, body: VillagePlaceInput) => post<VillagePlaces>('api/trips/' + U(tripId) + '/village/places', body),
  updateTripPlace: (tripId: string, placeId: string, body: VillagePlaceInput) => put<VillagePlaces>('api/trips/' + U(tripId) + '/village/places/' + U(placeId), body),
  removeTripPlace: (tripId: string, placeId: string) => del<VillagePlaces>('api/trips/' + U(tripId) + '/village/places/' + U(placeId)),
  rateTripPlace: (tripId: string, placeId: string, memberId: string, stars: number | null) => put<VillagePlaces>('api/trips/' + U(tripId) + '/village/places/' + U(placeId) + '/stars', { memberId, stars }),
  decideTripPlaces: (tripId: string, body: { chosen?: string | null; closed?: boolean; split?: 'family' | 'person' }) => put<VillagePlaces>('api/trips/' + U(tripId) + '/village/places', body),
  /** A suggested place's picture, through the server like stayImageUrl. */
  tripPlaceImageUrl: (tripId: string, placeId: string) => mediaUrl('api/trips/' + U(tripId) + '/village/places/' + U(placeId) + '/image') || null,
  deleteTripComment: (tripId: string, id: string) => del<TripVillage>('api/trips/' + U(tripId) + '/village/comments/' + U(id)),
  getPolls: (status?: Poll['status']) => get<Poll[]>(`api/polls${status ? `?status=${status}` : ''}`),
  getPoll: (id: string) => get<Poll>(`api/polls/${encodeURIComponent(id)}`),
  createPoll: (body: PollInput) => post<Poll>('api/polls', body),
  votePoll: (id: string, memberId: string, optionId: string | null) => put<Poll>(`api/polls/${encodeURIComponent(id)}/vote`, { memberId, optionId }),
  closePoll: (id: string, optionId?: string) => post<Poll>(`api/polls/${encodeURIComponent(id)}/close`, { optionId }),
  updatePoll: (id: string, body: { question?: string; mealId?: string | null }) => patch<Poll>(`api/polls/${encodeURIComponent(id)}`, body),
  deletePoll: (id: string) => del<{ ok: boolean }>(`api/polls/${encodeURIComponent(id)}`),
  // School (routes/school.ts). Walls and kids' devices read and log; the rest is for parents.
  getSchoolSubjects: (archived = false) => get<SchoolSubject[]>('api/school/subjects' + (archived ? '?archived=all' : '')),
  createSchoolSubject: (body: { name: string; emoji?: string | null; color: string }) => post<SchoolSubject>('api/school/subjects', body),
  updateSchoolSubject: (id: string, body: Partial<Omit<SchoolSubject, 'id'>>) => patch<SchoolSubject>('api/school/subjects/' + U(id), body),
  deleteSchoolSubject: (id: string) => del<{ ok: boolean }>('api/school/subjects/' + U(id)),
  getSchoolKids: () => get<SchoolKid[]>('api/school/kids'),
  putSchoolKid: (memberId: string, body: SchoolKidInput) => put<SchoolKid>('api/school/kids/' + U(memberId), body),
  getSchoolGrades: (memberId: string, year: number) => get<SchoolGrade[]>('api/school/grades' + qs({ memberId, year: String(year) })),
  putSchoolGrade: (body: { memberId: string; year: number; term: number; subjectId: string; grade: string }) => put<SchoolGrade | null>('api/school/grades', body),
  getSchoolDays: (from: string, to: string) => get<SchoolDays>('api/school/days' + qs({ from, to })),
  markSchoolDay: (memberId: string, date: string, kind: 'school' | 'half' | 'off' | null) => put<{ ok: boolean }>('api/school/days/' + U(memberId) + '/' + U(date), { kind }),
  getSchoolLunch: (date: string) => get<SchoolLunch>('api/school/lunch' + qs({ date })),
  setSchoolLunch: (memberId: string, date: string, choice: 'school' | 'packed') => put<SchoolLunch>('api/school/lunch/' + U(memberId) + '/' + U(date), { choice }),
  getSchoolTermsUsed: (memberId: string) => get<{ highestTerm: number }>('api/school/kids/' + U(memberId) + '/terms-used'),
  deleteSchoolKid: (memberId: string) => del<{ ok: boolean }>('api/school/kids/' + U(memberId)),
  getSchoolLogs: (q: { from?: string; to?: string; pending?: boolean } = {}) => get<SchoolLog[]>('api/school/logs' + qs({ from: q.from, to: q.to, pending: q.pending ? '1' : undefined })),
  logSchool: (body: SchoolLogInput) => post<{ logs: SchoolLog[] }>('api/school/logs', body),
  getSchoolRecords: (memberId: string, year: number) => get<SchoolRecords>('api/school/records' + qs({ memberId, year: String(year) })),
  putSchoolReportCard: (body: { memberId: string; year: number; term: number; photoId: string | null }) => put<{ ok: boolean }>('api/school/report-cards', body),
  updateSchoolLog: (id: string, body: Partial<Pick<SchoolLog, 'subjectId' | 'date' | 'minutes' | 'title' | 'notes' | 'photoId'>>, all = false) => patch<{ logs: SchoolLog[] }>('api/school/logs/' + U(id) + (all ? '?all=1' : ''), body),
  approveSchoolLog: (id: string, all = false) => post<{ ok: boolean }>('api/school/logs/' + U(id) + '/approve' + (all ? '?all=1' : '')),
  deleteSchoolLog: (id: string, all = false) => del<{ ok: boolean }>('api/school/logs/' + U(id) + (all ? '?all=1' : '')),
  getSchoolSummary: (from: string, to: string) => get<SchoolSummary>('api/school/summary' + qs({ from, to })),
  // Trips (routes/trips.ts) and away days (routes/away.ts). Never kept offline (not CACHEABLE): a
  // trip can carry booking details for this device, and those stay off IndexedDB and the outbox.
  // Every change answers with the whole trip, read again for this device, and needs its revision.
  /** includeArchived: put-away and not-this-time trips too (the Trips tab's Put away list); the Board leaves them out. */
  getTrips: (includeArchived = false) => get<TripSummary[]>('api/trips' + (includeArchived ? '?archived=1' : '')),
  getTrip: (id: string) => get<Trip>('api/trips/' + U(id)),
  getTripLinks: () => get<TripLinkRef[]>('api/trips/links'),
  createTrip: (body: TripInput & { title: string }) => post<Trip>('api/trips', body),
  updateTrip: (id: string, body: TripInput & { revision: number }) => patch<Trip>('api/trips/' + U(id), body),
  deleteTrip: (id: string, revision: number) => del<{ ok: boolean }>('api/trips/' + U(id) + qs({ revision: String(revision) })),
  markTrip: (id: string, memberId: string, kind: 'interested' | 'really' | null) => put<Trip>('api/trips/' + U(id) + '/marks', { memberId, kind }),
  markTripItem: (id: string, itemId: string, memberId: string, kind: 'interested' | 'really' | null) => put<Trip>('api/trips/' + U(id) + '/items/' + U(itemId) + '/marks', { memberId, kind }),
  addTripPart: (id: string, part: TripPart, revision: number, body: StopInput | StayGroupInput | StayOptionInput | LegInput | ActivityInput | LinkInput | CareInput) =>
    post<Trip>('api/trips/' + U(id) + '/' + part, { ...body, revision }),
  updateTripPart: (id: string, part: TripPart, childId: string, revision: number, body: StopInput | StayGroupInput | StayOptionInput | LegInput | ActivityInput | CareInput) =>
    patch<Trip>('api/trips/' + U(id) + '/' + part + '/' + U(childId), { ...body, revision }),
  deleteTripPart: (id: string, part: TripPart, childId: string, revision: number) =>
    del<Trip>('api/trips/' + U(id) + '/' + part + '/' + U(childId) + qs({ revision: String(revision) })),
  previewStayLink: (url: string) => post<LinkPreview>('api/trips/link-preview', { url }),
  startStayVote: (id: string, groupId: string, revision: number, restart = false) => post<Trip>('api/trips/' + U(id) + '/stay-groups/' + U(groupId) + '/vote', { revision, ...(restart && { restart }) }),
  chooseStay: (id: string, groupId: string, revision: number, optionId: string | null) => post<Trip>('api/trips/' + U(id) + '/stay-groups/' + U(groupId) + '/choose', { revision, optionId }),
  /** Ends a stay vote without picking: choosing is its own step for a grown-up. */
  endStayVote: (pollId: string) => post<Poll>('api/polls/' + U(pollId) + '/close', {}),
  publishTrip: (id: string, revision: number, body: CalendarPublish) => post<Trip>('api/trips/' + U(id) + '/calendar', { ...body, revision }),
  previewTripDates: (id: string, startDate: string | null, endDate: string | null) => post<DateChangePreview>('api/trips/' + U(id) + '/date-change/preview', { startDate, endDate }),
  /** A saved place to stay's picture as an <img src>: the server fetches the option's own saved
   * imageUrl (like a recipe's photo) and the browser keeps it a week. Never the remote URL. */
  stayImageUrl: (optionId: string) => MOCK ? null : mediaUrl('api/trips/stays/' + U(optionId) + '/image') || null,
  getAway: (from?: string, to?: string) => get<AwayPeriod[]>('api/away' + qs({ from, to })),
  getAwayPeriod: (id: string) => get<AwayPeriod>('api/away/' + U(id)),
  previewAway: (draft: AwayInput & { id?: string }) => post<AwayReview>('api/away/preview', draft),
  createAway: (draft: AwayInput & { token: string }) => post<AwayPeriod>('api/away', draft),
  updateAway: (id: string, draft: AwayInput & { token: string; revision: number }) => patch<AwayPeriod>('api/away/' + U(id), draft),
  deleteAway: (id: string, revision: number) => del<{ ok: boolean }>('api/away/' + U(id) + qs({ revision: String(revision) })),
  // Home upkeep (routes/upkeep.ts). A wall or kid's device gets its own jobs and no costs or files.
  getUpkeepJobs: (status?: string) => get<UpkeepJob[]>('api/upkeep/jobs' + qs({ status })),
  getArchivedUpkeepJobs: () => get<UpkeepJob[]>('api/upkeep/jobs?archived=true'),
  getUpkeepJob: (id: string) => get<UpkeepJob>('api/upkeep/jobs/' + U(id)),
  createUpkeepJob: (body: UpkeepJobInput & { title: string }) => post<UpkeepJob>('api/upkeep/jobs', body),
  updateUpkeepJob: (id: string, body: UpkeepJobInput) => patch<UpkeepJob>('api/upkeep/jobs/' + U(id), body),
  deleteUpkeepJob: (id: string) => del<{ ok: boolean }>('api/upkeep/jobs/' + U(id)),
  markUpkeepDone: (id: string, body: UpkeepDoneInput) => post<{ entry: UpkeepEntry | null; job: UpkeepJob; pending?: boolean }>('api/upkeep/jobs/' + U(id) + '/done', body),
  snoozeUpkeepJob: (id: string, until: string | null) => post<UpkeepJob>('api/upkeep/jobs/' + U(id) + '/snooze', { until }),
  skipUpkeepJob: (id: string) => post<UpkeepJob>('api/upkeep/jobs/' + U(id) + '/skip'),
  addUpkeepToCalendar: (id: string, body: { date?: string; startTime?: string | null; endTime?: string | null; calendarId?: string }) => post<UpkeepJob>('api/upkeep/jobs/' + U(id) + '/calendar', body),
  getUpkeepThings: (archived = false) => get<UpkeepThing[]>('api/upkeep/things' + (archived ? '?archived=all' : '')),
  createUpkeepThing: (body: UpkeepThingInput & { name: string }) => post<UpkeepThing>('api/upkeep/things', body),
  updateUpkeepThing: (id: string, body: UpkeepThingInput) => patch<UpkeepThing>('api/upkeep/things/' + U(id), body),
  deleteUpkeepThing: (id: string) => del<{ ok: boolean }>('api/upkeep/things/' + U(id)),
  getUpkeepAreas: () => get<UpkeepArea[]>('api/upkeep/areas'),
  getUpkeepLog: (q: { job?: string; thing?: string; year?: string; q?: string } = {}) => get<UpkeepEntry[]>('api/upkeep/log' + qs(q)),
  updateUpkeepEntry: (id: string, body: Partial<Pick<UpkeepEntry, 'doneOn' | 'memberId' | 'contactId' | 'costCents' | 'reading' | 'readingUnit' | 'notes'>>) => patch<UpkeepEntry>('api/upkeep/log/' + U(id), body),
  deleteUpkeepEntry: (id: string) => del<{ ok: boolean }>('api/upkeep/log/' + U(id)),
  getUpkeepStarters: () => get<UpkeepStarter[]>('api/upkeep/starters'),
  addUpkeepStarters: (keys: string[]) => post<UpkeepJob[]>('api/upkeep/starters', { keys }),
  /** A receipt, manual or photo (at most 2 MB) on a thing or a Done. */
  uploadUpkeepFile: (to: { thing: string } | { entry: string }, file: Blob, name: string) => req<UpkeepFile>('api/upkeep/files' + qs(to), {
    method: 'POST', body: file, useAdmin: true, headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(name) },
  }),
  deleteUpkeepFile: (id: string) => del<{ ok: boolean }>('api/upkeep/files/' + U(id), true),
  /** A file to open in a new tab: the media token as ?key=, like photos ('' until it's known). */
  upkeepFileUrl: (id: string) => MOCK ? '' : mediaUrl('api/upkeep/files/' + U(id)),
  getOutings: () => get<Outing[]>('api/outings?past=all'),
  getOutingIdeas: () => get<OutingIdeas>('api/outings/ideas'),
  getOuting: (id: string) => get<Outing>(`api/outings/${encodeURIComponent(id)}`),
  createOuting: (body: OutingInput & { title: string }) => post<Outing>('api/outings', body),
  updateOuting: (id: string, body: OutingInput) => patch<Outing>(`api/outings/${encodeURIComponent(id)}`, body),
  deleteOuting: (id: string) => del<{ ok: boolean }>(`api/outings/${encodeURIComponent(id)}`),
  markOuting: (id: string, memberId: string, level: 'interested' | 'really' | null) => put<Outing>(`api/outings/${encodeURIComponent(id)}/interest`, { memberId, level }),
  addOutingToCalendar: (id: string, body: { date?: string; endDate?: string; startTime?: string | null; endTime?: string | null; calendarId?: string; memberIds?: string[] }) => post<Outing>(`api/outings/${encodeURIComponent(id)}/calendar`, body),
  getEventOuting: (eventId: string) => get<{ outing: Outing | null }>(`api/events/${encodeURIComponent(eventId)}/outing`),
  getOutingCategories: () => get<OutingCategory[]>('api/outing-categories'),
  createOutingCategory: (body: { name: string; emoji?: string | null }) => post<OutingCategory>('api/outing-categories', body),
  updateOutingCategory: (id: string, body: { name?: string; emoji?: string | null; sort?: number }) => patch<OutingCategory>(`api/outing-categories/${encodeURIComponent(id)}`, body),
  deleteOutingCategory: (id: string) => del<{ ok: boolean }>(`api/outing-categories/${encodeURIComponent(id)}`),
  getOutingFeeds: () => get<OutingFeed[]>('api/outing-feeds'),
  createOutingFeed: (body: OutingFeedInput) => post<OutingFeed>('api/outing-feeds', body),
  updateOutingFeed: (id: string, body: Partial<OutingFeedInput>) => patch<OutingFeed>(`api/outing-feeds/${encodeURIComponent(id)}`, body),
  refreshOutingFeed: (id: string) => post<OutingFeed>(`api/outing-feeds/${encodeURIComponent(id)}/refresh`),
  deleteOutingFeed: (id: string) => del<{ ok: boolean }>(`api/outing-feeds/${encodeURIComponent(id)}`),
  getOutingPile: () => get<OutingPile>('api/outing-feeds/pile'),
  decidePileItem: (id: string, keep: boolean) => post<Outing>(`api/outing-feeds/pile/${encodeURIComponent(id)}`, { keep }),
  /** Save to Outings (POST /api/share kind outing): adds it, or fills in the one with the same name that day. */
  saveToOutings: (outing: OutingInput & { title: string }) => post<{ summary: string; link: string }>('api/share', { kind: 'outing', outing }),
  getMeals: (from: string, to: string) => get<Meal[]>(`api/meals?${new URLSearchParams({ from, to })}`),
  createMeal: (body: MealInput) => post<Meal>('api/meals', body),
  getMeal: (id: string) => get<Meal>('api/meals/' + U(id)),
  updateMeal: (id: string, body: Partial<MealInput> & { refreshRecipe?: boolean; reviewPantry?: boolean; removePantryItemIds?: string[] }) => patch<Meal>(`api/meals/${encodeURIComponent(id)}`, body),
  deleteMeal: (id: string) => del(`api/meals/${encodeURIComponent(id)}`),
  swapMeal: (id: string, otherId: string) => post<Meal[]>(`api/meals/${encodeURIComponent(id)}/swap`, { otherId }),
  linkMealCalendar: (id: string, eventId: string) => post<Meal>(`api/meals/${encodeURIComponent(id)}/calendar-link`, { eventId }),
  unlinkMealCalendar: (id: string) => del<Meal>(`api/meals/${encodeURIComponent(id)}/calendar-link`),
  createMealCalendarEvent: (id: string, body: { calendarId?: string; eventStart?: 'meal' | 'cooking' }) => post<Meal>(`api/meals/${encodeURIComponent(id)}/calendar-event`, body),
  getMealProjection: (from: string, to: string, listId?: string) => get<ShoppingProjection>(`api/meals/projection?${new URLSearchParams({ from, to, ...(listId ? { listId } : {}) })}`),
  applyMealProjection: (body: { from: string; to: string; listId: string; omitKeys: string[]; includeNotes: boolean; includeKitItems?: boolean; basics?: BasicChoices }) => post<{ added: number; itemIds: string[]; projection: ShoppingProjection }>('api/meals/projection/apply', body),

  getRev: (): Promise<RevAnswer & { nightScreen?: RemoteNight }> => MOCK ? mock.getRev() : get('api/rev'),

  // First-run setup (no auth). MOCK always reports claimed so the mock UI never shows the wizard.
  getSetup: (): Promise<{ claimed: boolean; oauth: { google: boolean; microsoft: boolean }; passkeys: boolean; passkeyRequired: boolean; hasPasskey: boolean }> =>
    MOCK ? Promise.resolve({ claimed: true, oauth: { google: false, microsoft: false }, passkeys: false, passkeyRequired: false, hasPasskey: false }) : get('api/setup'),
  claimSetup: (code: string, deviceRole: 'admin' | 'display', deviceName: string) =>
    post<{ adminKey: string; adminKeyId: string; displayKey?: string; displayKeyId?: string }>('api/setup/claim', { code, deviceRole, deviceName }),

  // Strict check (no fail-open) against the sessionStorage admin key — used by the
  // "Unlock with admin key" prompt to verify what was just typed in.
  checkAdminKey: (): Promise<Me> => MOCK ? Promise.resolve({ scope: 'admin', keyName: 'mock', kind: 'api' }) : get<Me>('api/me', true),
  // Strict check (no fail-open) against whatever key is currently stored — used by the QR-pairing
  // "confirm" screen and Settings (which must fail closed to the display view, not assume admin).
  // Identity refreshes await the server: a saved copy would hide failed reads and owner changes.
  meStrict: (fresh = false): Promise<Me> => MOCK ? Promise.resolve(mock.demoWall() ? { scope: 'display', keyName: 'mock', kind: 'api', locked: false, owner: 'shared' } : mock.demoKid() ? { scope: 'display', keyName: 'Kid’s tablet', kind: 'api', locked: mock.demoKidLocked(), owner: mock.demoKid() } : { scope: 'admin', keyName: 'mock', kind: 'api', locked: false, owner: mock.myOwner() }) : fresh ? req<Me>('api/me', {}) : get<Me>('api/me'),

  /** The family a key signs in to, before it's stored (a sign-in link asks first, App.tsx
   * KeyLinkGate): its name; null when this server refuses the key (a setup code, or a key that
   * no longer works). Throws when the server can't be reached. Any key may read settings. */
  familyNameFor: async (key: string): Promise<string | null> => {
    const res = await fetch(apiUrl('api/settings'), { headers: { Authorization: `Bearer ${key}` } })
    if (res.status === 401 || res.status === 403) return null
    if (!res.ok) throw new ApiError(res.status, failureMessage(res.status, ''))
    return ((await res.json()) as Settings).familyName?.trim() ?? ''
  },
  getSettings: (useAdmin?: boolean) => MOCK ? mock.getSettings() : get<Settings>('api/settings', useAdmin),
  // useAdmin: the setup wizard saves household settings with the in-memory admin key when this
  // device only just claimed a display-scope key (settings PATCH isn't display-allowed).
  addColorScheme: (scheme: CustomScheme) => MOCK ? mock.updateSettings({}) : post<Settings>('api/settings/color-schemes', scheme),
  // Night PIN to wake (server/src/routes/quiet-pin.ts): set and removed from parent devices; wall screens verify it.
  setQuietPin: (pin: string) => MOCK ? mock.setQuietPin(pin) : put<{ ok: boolean }>('api/quiet-pin', { pin }),
  removeQuietPin: () => MOCK ? mock.setQuietPin(null) : del<{ ok: boolean }>('api/quiet-pin'),
  verifyQuietPin: (pin: string) => MOCK ? mock.verifyQuietPin(pin) : post<{ ok: boolean }>('api/quiet-pin/verify', { pin }),
  updateSettings: (body: Partial<Settings>, useAdmin?: boolean) => MOCK ? mock.updateSettings(body) : patch<Settings>('api/settings', body, useAdmin),
  // A fresh household's first-run default, made by the app on load: no "Saved" pill.
  adoptTimezone: (timezone: string) => MOCK ? mock.updateSettings({ timezone }) : req<Settings>('api/settings', { method: 'PATCH', body: JSON.stringify({ timezone }), quiet: true }),
  // No-auth subset of Settings for the pre-pairing screen (useTheme.ts) — see GET /api/appearance.
  getAppearance: (): Promise<Appearance> => MOCK ? mock.getSettings() : get<Appearance>('api/appearance'),

  getMembers: (useAdmin?: boolean) => (MOCK ? mock.getMembers() : get<Member[]>('api/members', useAdmin)).then(ms => ms.map(surpriseGoal)),
  // useAdmin: the setup wizard creates/removes members with the in-memory admin key when this
  // device only just claimed a display-scope key (member create/delete aren't display-allowed).
  createMember: (body: Partial<Member>, useAdmin?: boolean) => MOCK ? mock.createMember(body) : post<Member>('api/members', body, useAdmin),
  updateMember: (id: string, body: Partial<Member>, useAdmin?: boolean) => MOCK ? mock.updateMember(id, body) : patch<Member>(`api/members/${id}`, body, useAdmin),
  deleteMember: (id: string, useAdmin?: boolean) => MOCK ? mock.deleteMember(id) : del(`api/members/${id}`, useAdmin),
  /** A kid's own device sets its own avatar; parents use updateMember. */
  setMemberLanguage: (id: string, language: Lang | null) => MOCK ? mock.updateMember(id, { language }).then(() => ({ language })) : put<{ language: Lang | null }>(`api/members/${id}/language`, { language }),
  setMemberAvatar: (id: string, avatar: string) => MOCK ? mock.updateMember(id, { avatar }).then(() => ({ avatar })) : put<{ avatar: string | null }>(`api/members/${id}/avatar`, { avatar }),
  /** A profile picture (a square crop, picture.ts): parents for anyone, a kid's own device for them.
   * from: the family photo it was cropped from (a reference; the original isn't uploaded again). */
  setMemberPicture: (id: string, blob: Blob, size: number, from?: string) => MOCK ? mock.setMemberPicture(id, blob)
    : req<{ picture: string }>(`api/members/${id}/picture${from ? `?${new URLSearchParams({ from })}` : ''}`, {
      method: 'PUT', body: blob, useAdmin: true,
      headers: { 'Content-Type': blob.type, 'X-Photo-Width': String(size), 'X-Photo-Height': String(size) },
    }),
  clearMemberPicture: (id: string) => MOCK ? mock.updateMember(id, { picture: null }).then(() => ({ picture: null })) : del<{ picture: null }>(`api/members/${id}/picture`, true),
  /** A member's picture (Member.picture, a server path) as an <img src>: the media token as ?key=
   * like photos; '' until it's known. The demo's are plain URLs. */
  pictureUrl: (path: string) => MOCK ? path : mediaUrl(path.replace(/^\//, '')),

  claimBirthdayWelcome: (id: string) => MOCK ? mock.claimBirthdayWelcome(id) : post<{ show: boolean; date: string; message: string | null }>('api/members/' + encodeURIComponent(id) + '/birthday-welcome'),
  /** The server and key requests go out with now. In memory only: birthdayWelcome.ts keeps a one-way hash of it. */
  signInIdentity: () => MOCK ? 'demo' : `${apiUrl('api/')}\n${getKey() ?? ''}`,
  dismissBirthdayWelcome: (id: string, date: string) => MOCK ? mock.dismissBirthdayWelcome(id, date) : post<{ ok: true }>('api/members/' + encodeURIComponent(id) + '/birthday-welcome/dismiss', { date }),

  getSnapshot: (memberId: string, range: 'day' | 'week') =>
    MOCK ? Promise.all([mock.getSnapshot(memberId, range), import('./mock-meals.ts')]).then(([s, { mockMeals }]) =>
      ({ ...s, meals: mockMeals(s.from, s.to), tomorrow: s.tomorrow && { ...s.tomorrow, meals: mockMeals(s.tomorrow.date, s.tomorrow.date) } }))
    : get<Snapshot>(`api/snapshot?member=${encodeURIComponent(memberId)}&range=${range}`),
  // Server-side lookup (Open-Meteo): the browser never talks to the geocoder itself.
  getBoard: (days = 7) => MOCK ? Promise.all([mock.getBoard(days), import('./mock-meals.ts'), mock.getSettings()]).then(async ([b, { mockMeals, mockMealKits }, settings]) => ({ ...b, mealKitCount: settings.features.meals ? readyToCook(await mockMealKits(), b.today) : 0, meals: settings.features.meals ? mockMeals(b.today, b.to) : [] })) : get<Board>(`api/board?days=${days}`),
  // `query`: a display's own sources and categories (tidbitQuery); none = the family's.
  getTidbits: (query?: string) => MOCK ? mock.getTidbits() : get<OnlineTidbits>(query ? `api/tidbits?${query}` : 'api/tidbits'),

  // Activity plugins. The demo serves the reviewed ones baked into its build (mock.ts mockPlugins).
  getPluginCatalog: () => MOCK ? mockPlugins.catalog() : get<{ catalogOnly: boolean; plugins: PluginCatalogEntry[] }>('api/plugins/catalog'),
  getPlugins: () => MOCK ? mockPlugins.list() : get<Plugin[]>('api/plugins'),
  installPlugin: (url: string) => MOCK ? mockPlugins.install(url) : post<Plugin>('api/plugins', { url }, true),
  uploadPlugin: (zip: File) => req<Plugin>('api/plugins', { method: 'POST', body: zip, useAdmin: true, headers: { 'Content-Type': 'application/zip' } }),
  updatePlugin: (id: string) => MOCK ? mockPlugins.list().then(l => l.find(p => p.id === id)!) : post<Plugin>(`api/plugins/${id}/update`, undefined, true),
  setPluginEnabled: (id: string, enabled: boolean) => MOCK ? mockPlugins.setEnabled(id, enabled) : patch<Plugin>(`api/plugins/${id}`, { enabled }, true),
  deletePlugin: (id: string) => MOCK ? mockPlugins.remove(id) : del(`api/plugins/${id}`, true),
  getPluginData: (id: string, member: string) => MOCK ? mockPlugins.load(id, member) : get<Record<string, unknown>>(`api/plugins/${id}/data?member=${encodeURIComponent(member)}`),
  savePluginData: (id: string, member: string, key: string, value: unknown) => MOCK ? mockPlugins.save(id, member, key, value) : put<void>(`api/plugins/${id}/data`, { member, key, value }),
  getPluginActions: (id: string, member: string) => MOCK ? Promise.resolve([]) : get<PluginActionItem[]>(`api/plugins/${id}/actions/pending?member=${encodeURIComponent(member)}`),
  donePluginAction: (id: string, item: string) => MOCK ? Promise.resolve() : del<void>(`api/plugins/${id}/actions/${encodeURIComponent(item)}`),
  // Not a tracked save: a background heartbeat shouldn't flash "Saving…". keepalive lets the last one
  // go out as the page closes.
  sendPlaytime: (id: string, member: string, seconds: number) => MOCK ? mockPlugins.playtime(id, member, seconds)
    : send<ActivityChoreProgress[]>(`api/plugins/${id}/playtime`, { method: 'POST', body: JSON.stringify({ member, seconds }), keepalive: true }),
  // A parent clears a day's counted play (default today); chores it already completed stay done.
  resetPlaytime: (id: string, member: string, date?: string) => MOCK ? mockPlugins.resetPlaytime(id, member)
    : del<ActivityChoreProgress[]>(`api/plugins/${id}/playtime?member=${encodeURIComponent(member)}${date ? `&date=${date}` : ''}`),
  pluginUrl: (p: Pick<Plugin, 'url'>) => apiUrl(p.url.replace(/^\//, '')),

  geocode: (q: string) => MOCK ? mock.geocode(q) : get<GeocodeResult[]>(`api/geocode?q=${encodeURIComponent(q)}`),

  getCalendars: () => MOCK ? mock.getCalendars() : get<CalendarEntry[]>('api/calendars'),
  // create/delete are admin-only per SPEC's key scopes; patch/sync stay usable with a display key.
  createCalendar: (body: Partial<CalendarEntry> & { url?: string }) => MOCK ? mock.createCalendar(body) : post<CalendarEntry>('api/calendars', body, true),
  updateCalendar: (id: string, body: Partial<CalendarEntry> & { url?: string }) => MOCK ? mock.updateCalendar(id, body) : patch<CalendarEntry>(`api/calendars/${id}`, body),
  deleteCalendar: (id: string) => MOCK ? mock.deleteCalendar(id) : del(`api/calendars/${id}`, true),
  syncCalendar: (id: string, useAdmin?: boolean) => MOCK ? mock.syncCalendar(id) : post<{ ok: boolean; count: number }>(`api/calendars/${id}/sync`, undefined, useAdmin),

  getProviders: () => MOCK ? mock.getProviders() : get<Providers>('api/providers', true),
  saveProvider: (kind: 'google' | 'microsoft', body: { clientId: string; clientSecret?: string; tenant?: string }) =>
    MOCK ? mock.saveProvider(kind, body) : put<Providers['google']>(`api/providers/${kind}`, body, true),
  deleteProvider: (kind: 'google' | 'microsoft') => MOCK ? mock.deleteProvider(kind) : del(`api/providers/${kind}`, true),
  savePublicUrl: (value: string) => MOCK ? mock.savePublicUrl(value) : put<{ value: string; warning?: string }>('api/providers/public-url', { value }, true),

  getAccounts: () => MOCK ? mock.getAccounts() : get<Account[]>('api/accounts', true),
  deleteAccount: (id: string) => MOCK ? mock.deleteAccount(id) : del(`api/accounts/${id}`, true),
  createCaldavAccount: (body: { name: string; serverUrl: string; username: string; password: string }) =>
    MOCK ? mock.createCaldavAccount(body) : post<Account>('api/accounts/caldav', body, true),
  getRemoteCalendars: (accountId: string) => MOCK ? mock.getRemoteCalendars(accountId) : get<RemoteCalendar[]>(`api/accounts/${accountId}/remote-calendars`, true),
  // The provider's consent URL; the response also sets this browser's cookie for the callback (routes/oauth.ts), so open the URL here.
  // To-do apps (Todoist, Google Tasks, Microsoft To Do) and the lists synced with them.
  getTaskAccounts: () => MOCK ? mock.getTaskAccounts() : get<TaskAccount[]>('api/tasks/accounts', true),
  connectTodoist: (token: string) => MOCK ? mock.connectTodoist(token) : post<TaskAccount>('api/tasks/accounts/todoist', { token }, true),
  startTaskApp: (kind: 'google' | 'microsoft', loginHint?: string) => MOCK ? Promise.reject(new Error(t("The demo doesn't connect to Google or Microsoft."))) : post<{ url: string }>('api/tasks/accounts/' + kind + '/start', loginHint ? { loginHint } : {}, true),
  deleteTaskAccount: (id: string) => MOCK ? mock.deleteTaskAccount(id) : del('api/tasks/accounts/' + id, true),
  getTaskAppLists: (accountId: string) => MOCK ? mock.getTaskAppLists(accountId) : get<TaskAppList[]>('api/tasks/accounts/' + accountId + '/lists', true),
  getTaskLinks: () => MOCK ? mock.getTaskLinks() : get<TaskLink[]>('api/tasks/links'),
  linkTaskList: (listId: string, body: { accountId: string; remoteId?: string; newListName?: string }) => MOCK ? mock.linkTaskList(listId, body) : put<TaskLink>('api/tasks/links/' + listId, body, true),
  unlinkTaskList: (listId: string) => MOCK ? mock.unlinkTaskList(listId) : del('api/tasks/links/' + listId, true),
  syncTaskList: (listId: string) => MOCK ? mock.syncTaskList(listId) : post<TaskLink>('api/tasks/links/' + listId + '/sync', undefined, true),
  oauthStart: (kind: 'google' | 'microsoft') => MOCK ? Promise.reject(new Error(t("The demo doesn't connect to Google or Microsoft."))) : post<{ url: string }>(`api/oauth/${kind}/start`, undefined, true),

  // includeHidden (parents' devices): also the events the family doesn't see, each with `hidden` saying why.
  getEventFollow: (id:string,occurrenceStart?:string|null) => MOCK ? Promise.resolve(demoFollows.get(`${id}:${occurrenceStart??''}`) ?? {enabled:false,minutes:15,scope:'occurrence' as const}) : get<{enabled:boolean;minutes:number;scope:'occurrence'|'series'}>(['api','events',encodeURIComponent(id),'follow'].join('/')+'?'+new URLSearchParams(occurrenceStart?{occurrenceStart}:{})),
  setEventFollow: (id:string,choice:{enabled:boolean;minutes:number;scope:'occurrence'|'series';occurrenceStart?:string|null;showNow?:boolean}) => {
    if(MOCK){const saved={enabled:choice.enabled,minutes:choice.minutes,scope:choice.scope};demoFollows.set(`${id}:${choice.occurrenceStart??''}`,saved);return Promise.resolve(saved)}
    return put<{enabled:boolean;minutes:number;scope:'occurrence'|'series'}>(['api','events',encodeURIComponent(id),'follow'].join('/'),choice)
  },
  getEventActivities: () => MOCK ? Promise.resolve({enabled:false,plans:[] as import('../../server/src/event-activity-plan.ts').EventActivity[]}) : get<{enabled:boolean;plans:import('../../server/src/event-activity-plan.ts').EventActivity[]}>('api/event-activities'),
  getEvents: (from: string, to: string, memberId?: string, calendarId?: string, includeHidden?: boolean) => {
    if (MOCK) return mock.getEvents(from, to, calendarId, includeHidden)
    const q = new URLSearchParams({ from, to })
    if (memberId) q.set('memberId', memberId)
    if (calendarId) q.set('calendarId', calendarId)
    if (includeHidden) q.set('includeHidden', 'true')
    return get<EventInstance[]>(`api/events?${q}`)
  },
  createEvent: (body: Partial<EventInstance>) => MOCK ? mock.createEvent(body) : post<EventInstance>('api/events', body),
  getEvent: (id: string) => MOCK ? mock.getEvent(id) : get<EventInstance>('api/events/' + U(id)),
  updateEvent: (id: string, body: Partial<EventInstance> & { scope?: 'occurrence' | 'series' }) =>
    MOCK ? mock.updateEvent(id, body) : patch<EventInstance>(`api/events/${id}`, body),
  deleteEvent: (id: string) => MOCK ? mock.deleteEvent(id) : del(`api/events/${id}`),
  // Hiding events (parents' devices): just this one or its whole series; Show again from the event or the calendar's list.
  hideEvent: (id: string, scope: 'occurrence' | 'series', occurrenceStart?: string | null) =>
    MOCK ? mock.hideEvent(id, scope, occurrenceStart) : put<HiddenEvent>(`api/events/${encodeURIComponent(id)}/hidden`, { scope, occurrenceStart: occurrenceStart ?? undefined }),
  unhideEvent: (id: string, scope: 'occurrence' | 'series', occurrenceStart?: string | null) =>
    MOCK ? mock.unhideEvent(id, scope, occurrenceStart) : del(`api/events/${encodeURIComponent(id)}/hidden?${new URLSearchParams({ scope, ...(occurrenceStart ? { occurrenceStart } : {}) })}`),
  getHiddenEvents: (calendarId: string) => MOCK ? mock.getHiddenEvents(calendarId) : get<HiddenEvent[]>(`api/calendars/${encodeURIComponent(calendarId)}/hidden`),
  showHiddenEvent: (calendarId: string, hiddenId: string) =>
    MOCK ? mock.showHiddenEvent(calendarId, hiddenId) : del(`api/calendars/${encodeURIComponent(calendarId)}/hidden/${encodeURIComponent(hiddenId)}`),

  getChoreCounts: (from: string, to: string) => MOCK ? mock.getChoreCounts(from, to) : get<ChoreDateCount[]>('api/chores/counts?' + new URLSearchParams({ from, to })),
  getChoresDay: (date: string) => MOCK ? mock.getChoresDay(date)
    : Promise.all([get<ChoreDay[]>(`api/chores/day?date=${date}`), outboxReady()]).then(([c]) => applyChoreOps(c, date, pendingOps(outboxTag()))),
  // useAdmin: the setup wizard's starter chores on a device that just claimed a display-scope key.
  getChores: () => MOCK ? mock.getChores() : get<Chore[]>('api/chores'),
  createChore: (body: Partial<Chore>, useAdmin?: boolean) => MOCK ? mock.createChore(body) : post<Chore>('api/chores', body, useAdmin),
  updateChore: (id: string, body: Partial<Chore>) => MOCK ? mock.updateChore(id, body) : patch<Chore>(`api/chores/${id}`, body),
  orderChores: (ids: string[]) => MOCK ? mock.orderChores(ids) : post('api/chores/order', { ids }),
  deleteChore: (id: string) => MOCK ? mock.deleteChore(id) : del(`api/chores/${id}`),
  // The chore library: parent devices only (the server answers 403 to wall screens and kids' devices).
  getChoreLibrary: () => MOCK ? mock.getChoreLibrary() : get<LibraryChore[]>('api/chore-library'),
  createLibraryChore: (body: LibraryChoreInput) => MOCK ? mock.createLibraryChore(body) : post<LibraryChore>('api/chore-library', body),
  updateLibraryChore: (id: string, body: LibraryChoreInput) => MOCK ? mock.updateLibraryChore(id, body) : patch<LibraryChore>(`api/chore-library/${id}`, body),
  deleteLibraryChore: (id: string) => MOCK ? mock.deleteLibraryChore(id) : del(`api/chore-library/${id}`),
  assignLibraryChore: (id: string, body: { date: string; memberId?: string | null; memberIds?: string[]; oneOf?: boolean; rrule?: string | null }) => MOCK ? mock.assignLibraryChore(id, body) : post<Chore>(`api/chore-library/${id}/assign`, body),
  setChoreDismissed: (id: string, date: string, dismissed: boolean) =>
    MOCK ? mock.setChoreDismissed(id, date, dismissed) : put(`./api/chores/${encodeURIComponent(id)}/dismissal`, { date, dismissed }),
  completeChore: (id: string, date: string, memberId?: string) =>
    MOCK ? mock.completeChore(id, date, memberId) : post(`api/chores/${id}/complete`, { date, memberId, operationId: crypto.randomUUID() }),
  uncompleteChore: (id: string, date: string) =>
    MOCK ? mock.uncompleteChore(id, date) : del(`api/chores/${id}/complete?date=${date}`),
  // Parent approval (parent devices only).
  getPendingApprovals: () => MOCK ? mock.getPendingApprovals() : get<PendingApproval[]>('api/chores/pending'),
  approveChore: (id: string, date: string) => MOCK ? mock.approveChore(id, date) : post<{ ok: boolean; points: number }>(`api/chores/${id}/approve`, { date }),
  rejectChore: (id: string, date: string, note?: string) => MOCK ? mock.rejectChore(id, date, note) : post<{ ok: boolean }>(`api/chores/${id}/reject`, { date, note }),
  // Chores kids suggest: they send and dismiss answers; a parent's device says yes or not this time.
  getChoreSuggestions: (memberId?: string) => MOCK ? mock.getChoreSuggestions(memberId) : get<ChoreSuggestion[]>(`api/chore-suggestions${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`),
  suggestChore: (body: ChoreSuggestionInput) => MOCK ? mock.suggestChore(body) : post<ChoreSuggestion>('api/chore-suggestions', body),
  approveSuggestion: (id: string, body: ChoreSuggestionAnswer) => MOCK ? mock.answerSuggestion(id, 'approve', body) : post<ChoreSuggestion>(`api/chore-suggestions/${id}/approve`, body),
  declineSuggestion: (id: string, note?: string) => MOCK ? mock.answerSuggestion(id, 'decline', { note }) : post<ChoreSuggestion>(`api/chore-suggestions/${id}/decline`, { note }),
  dismissSuggestion: (id: string) => MOCK ? mock.dismissSuggestion(id) : post<{ ok: boolean }>(`api/chore-suggestions/${id}/seen`),
  withdrawSuggestion: (id: string) => MOCK ? mock.withdrawSuggestion(id) : del<{ ok: boolean }>(`api/chore-suggestions/${encodeURIComponent(id)}`),

  getLeaderboard: (period: LeaderboardPeriod) =>
    MOCK ? mock.getLeaderboard(period) : get<LeaderboardEntry[]>(`api/leaderboard?period=${period}`),

  // Kinwall Wrapped: the family's year in review, or one person's (memberId).
  getWrapped: (year: number, memberId?: string) =>
    MOCK ? import('./mock-wrapped.ts').then(m => m.mockWrapped(year, memberId ?? null))
      : get<Wrapped>('api/wrapped/' + year + (memberId ? '?member=' + encodeURIComponent(memberId) : '')),
  getMemberStats: (memberId: string, period: StatsPeriod) =>
    MOCK ? Promise.all([mock.getMembers(), import('./mock-profiles.ts')]).then(([ms, { mockMemberStats }]) => mockMemberStats(memberId, period, ms.find(m => m.id === memberId)?.birthday ?? null))
      : get<MemberStats>(`api/members/${encodeURIComponent(memberId)}/stats?period=${period}`),
  // Temp check: a person's daily questions (sleep and feelings come back null on a shared wall: private).
  // date: today by default (last night's check-in while it's open)
  getTempCheck: (memberId: string, date?: string) => MOCK ? mock.getTempCheck(memberId, date) : req<TempCheck>(`api/members/${encodeURIComponent(memberId)}/temp-check${date ? `?date=${date}` : ''}`, {}), // never the offline cache: health data
  putTempCheck: (memberId: string, body: TempCheckInput, date?: string) => MOCK ? mock.putTempCheck(memberId, body, date) : put<TempCheck>(`api/members/${encodeURIComponent(memberId)}/temp-check${date ? `?date=${date}` : ''}`, body),
  // Journal: a person's days and their own entries (their own device and parents' devices only). Never the offline cache.
  getJournal: (memberId: string, opts: { to?: string; days?: number } = {}) => {
    const qs = new URLSearchParams(Object.entries(opts).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
    return MOCK ? mock.getJournal(memberId, opts) : req<Journal>(`api/members/${encodeURIComponent(memberId)}/journal${qs ? `?${qs}` : ''}`, {})
  },
  // Insights: worked out on the server from their check-ins (their own device and parents' devices only). Never the offline cache.
  getInsights: (memberId: string, range: InsightRange) =>
    MOCK ? mock.getInsights(memberId, range) : req<Insights>(`api/members/${encodeURIComponent(memberId)}/insights?range=${range}`, {}),
  // Energy battery: worked out on the server (their own device and parents' devices only). Never the offline cache.
  getBattery: (memberId: string) =>
    MOCK ? mock.getBattery(memberId) : req<Battery>(`api/members/${encodeURIComponent(memberId)}/battery`, {}),
  addJournalEntry: (memberId: string, body: { date?: string; text: string; mood?: string | null }) =>
    MOCK ? mock.addJournalEntry(memberId, body) : post<JournalEntry>(`api/members/${encodeURIComponent(memberId)}/journal`, body),
  updateJournalEntry: (memberId: string, id: string, body: { date?: string; text?: string; mood?: string | null }) =>
    MOCK ? mock.updateJournalEntry(memberId, id, body) : patch<JournalEntry>(`api/members/${encodeURIComponent(memberId)}/journal/${encodeURIComponent(id)}`, body),
  deleteJournalEntry: (memberId: string, id: string) =>
    MOCK ? mock.deleteJournalEntry(memberId, id) : del<void>(`api/members/${encodeURIComponent(memberId)}/journal/${encodeURIComponent(id)}`),
  // Private journal: `private` from a device that's theirs; `allowed` (a kid) from a parent's device.
  setJournalPrivacy: (memberId: string, body: { private?: boolean; allowed?: boolean }) =>
    MOCK ? mock.setJournalPrivacy(memberId, body) : put<JournalPrivacy>(`api/members/${encodeURIComponent(memberId)}/journal/privacy`, body),
  // "This is my device" (a parent's device): a grown-up's id, or 'shared' for no one. It then reads their private journal.
  setMyOwner: (owner: string) => MOCK ? mock.setMyOwner(owner) : put<{ owner: string }>('api/me/owner', { owner }),
  // Medication reminders: health data, so never the offline cache. Adding and editing: parents' devices.
  getMedications: (memberId?: string) => MOCK ? mock.getMedications(memberId) : req<Medication[]>(`api/medications${memberId ? `?memberId=${encodeURIComponent(memberId)}` : ''}`),
  addMedication: (body: MedicationInput) => MOCK ? mock.addMedication(body) : post<Medication>('api/medications', body),
  updateMedication: (id: string, body: Partial<Omit<MedicationInput, 'memberId'>>) => MOCK ? mock.updateMedication(id, body) : patch<Medication>(`api/medications/${encodeURIComponent(id)}`, body),
  deleteMedication: (id: string) => MOCK ? mock.deleteMedication(id) : del<void>(`api/medications/${encodeURIComponent(id)}`),
  deleteAllMedications: () => MOCK ? mock.deleteAllMedications() : del<{ deleted: number }>('api/medications'),
  getMedicationsDue: () => MOCK ? mock.getMedicationsDue() : req<MedicationsDue>('api/medications/due'),
  markDose: (medicationId: string, body: { date: string; time: string; action: 'taken' | 'skipped' | 'snooze' | 'unmark'; at?: string }) =>
    doseChanges.saved(MOCK ? mock.markDose(medicationId, body) : post<MedicationDose>(`api/medications/${encodeURIComponent(medicationId)}/doses`, body), { medicationId, date: body.date, time: body.time, action: body.action }),
  dayStarted: (memberId: string) => MOCK ? Promise.resolve() : post<void>(`api/members/${encodeURIComponent(memberId)}/day-started`),
  // Refills: the card and request on parent devices and the person's own device.
  getRefillCard: (medicationId: string) => MOCK ? mock.getRefillCard(medicationId) : req<RefillCard>(`api/medications/${encodeURIComponent(medicationId)}/refill`),
  refillRequest: (medicationId: string, action: 'open' | 'done') => MOCK ? mock.refillRequest(medicationId, action) : post<{ request: RefillRequest | null; created: boolean }>(`api/medications/${encodeURIComponent(medicationId)}/refill-request`, { action }),
  getMedicationHistory: (memberId: string, days = 7) => MOCK ? mock.getMedicationHistory(memberId, days) : req<MedicationHistory>(`api/members/${encodeURIComponent(memberId)}/medications?days=${days}`),
  // Daily check-in: once per household day; a second call awards nothing.
  checkIn: (memberId: string) =>
    MOCK ? mock.checkIn(memberId) : post<{ date: string; points: number; awarded: number; balance: number }>(`api/members/${encodeURIComponent(memberId)}/check-in`),
  // Holiday countdown: parents set it up; kids open today's day and any they missed.
  getCountdown: () => MOCK ? mock.getCountdown() : req<Countdown>('api/countdown'),
  askCountdown: (memberId: string) => MOCK ? mock.askCountdown(memberId) : post<{ lock: CountdownLock | null }>(`api/members/${encodeURIComponent(memberId)}/countdown/ask`),
  approveCountdown: (memberId: string) => MOCK ? mock.approveCountdown(memberId) : post<{ ok: boolean }>(`api/members/${encodeURIComponent(memberId)}/countdown/approve`),
  saveCountdown: (input: { title: string; start: string | null; days: CountdownDayInput[]; styles: WrapStyle[]; styleOrder: StyleOrder; gate: CountdownGate }) => MOCK ? mock.saveCountdown(input) : put<Countdown>('api/countdown', input),
  getHolidayShop: () => MOCK ? mock.getHolidayShop() : req<HolidayShop>('api/countdown/shop'),
  getCountdownWaiting: (memberId: string) => MOCK ? mock.getCountdownWaiting(memberId) : req<CountdownWaiting>(`api/members/${encodeURIComponent(memberId)}/countdown`),
  getCountdownDay: (memberId: string, day: number) => MOCK ? mock.getCountdownDay(memberId, day) : req<CountdownOpened>(`api/members/${encodeURIComponent(memberId)}/countdown/${day}`),
  openCountdownDay: (memberId: string, day: number) => MOCK ? mock.openCountdownDay(memberId, day) : post<CountdownOpened>(`api/members/${encodeURIComponent(memberId)}/countdown/${day}/open`),
  countdownImageUrl: (day: number, imageUrl?: string | null) => MOCK ? imageUrl ?? null : mediaUrl(`api/countdown/${day}/image`) || null,
  getStickerPacks: (memberId: string) => MOCK ? mock.getStickerPacks(memberId) : get<StickerPack[]>(`api/stickers/packs?memberId=${encodeURIComponent(memberId)}`),
  buyStickerPack: (packId: string, memberId: string) =>
    MOCK ? mock.buyStickerPack(packId, memberId) : post<{ pack: StickerPack; balance: number }>(`api/stickers/packs/${packId}/buy`, { memberId }),
  // Points ledger (balance and the last 50 entries; a sibling's device gets no entries) and bonus
  // points a parent gives (parent devices only).
  getMemberPoints: (memberId: string) => MOCK ? mock.getMemberPoints(memberId)
    : get<{ balance: number; earnedTotal: number; spentTotal: number; entries: PointEntry[] }>(`api/members/${encodeURIComponent(memberId)}/points`),
  givePoints: (body: { memberId: string; points: number; note?: string; date?: string }) =>
    MOCK ? mock.givePoints(body) : post<{ award: PointAward; balance: number }>('api/points/awards', body),
  deletePointAward: (id: string) => MOCK ? mock.deletePointAward(id) : del<{ ok: boolean; balance: number }>(`api/points/awards/${encodeURIComponent(id)}`),
  // Rewards: anyone lists and redeems (a member's own device only for them); parents manage and decide.
  getRewards: (opts: { memberId?: string; archived?: boolean } = {}) => MOCK ? mock.getRewards(opts)
    : get<Reward[]>(`api/rewards?${new URLSearchParams({ ...(opts.memberId ? { memberId: opts.memberId } : {}), ...(opts.archived ? { archived: 'true' } : {}) })}`),
  getMilestones: (opts: { memberId?: string; archived?: boolean } = {}) => MOCK ? mock.getMilestones(opts) : get<Milestone[]>(`${milestonePath()}?${new URLSearchParams({ ...(opts.memberId ? { memberId: opts.memberId } : {}), ...(opts.archived ? { archived: 'true' } : {}) })}`),
  createMilestone: (body: MilestoneInput) => MOCK ? mock.createMilestone(body) : post<Milestone>(milestonePath(), body),
  updateMilestone: (id: string, active: boolean) => MOCK ? mock.updateMilestone(id, active) : patch<{ ok: boolean }>(milestonePath(id), { active }),
  giveMilestone: (id: string, memberId: string) => MOCK ? mock.giveMilestone(id, memberId) : post<{ ok: boolean }>([milestonePath(id), 'given'].join('/'), { memberId }),
  createReward: (body: Partial<Reward>) => MOCK ? mock.createReward(body) : post<Reward>('api/rewards', body),
  updateReward: (id: string, body: Partial<Reward>) => MOCK ? mock.updateReward(id, body) : patch<Reward>(`api/rewards/${id}`, body),
  deleteReward: (id: string) => MOCK ? mock.deleteReward(id) : del(`api/rewards/${id}`),
  redeemReward: (id: string, memberId: string, shares?: RewardShare[]) =>
    MOCK ? mock.redeemReward(id, memberId, shares) : post<{ redemption: Redemption; balance: number }>(`api/rewards/${id}/redeem`, { memberId, shares }),
  getRedemptions: (opts: { memberId?: string; status?: string; limit?: number } = {}) => MOCK ? mock.getRedemptions(opts)
    : get<Redemption[]>(`api/rewards/redemptions?${new URLSearchParams(Object.entries(opts).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`),
  decideRedemption: (id: string, action: 'approve' | 'decline' | 'given', note?: string) =>
    MOCK ? mock.decideRedemption(id, action, note) : post<Redemption>(`api/rewards/redemptions/${id}/${action}`, action === 'decline' ? { note } : undefined),
  /** A kid takes back their own request while it waits: the points come back. */
  cancelRedemption: (id: string) => MOCK ? mock.cancelRedemption(id) : post<{ ok: boolean; balance: number }>(`api/rewards/redemptions/${id}/cancel`),
  setRewardGoal: (memberId: string, rewardId: string | null) =>
    MOCK ? mock.setRewardGoal(memberId, rewardId) : put<{ rewardId: string | null }>(`api/members/${memberId}/reward-goal`, { rewardId }),
  getScrapbook: (memberId: string) => MOCK ? mock.getScrapbook(memberId) : get<StickerPlacement[]>(`api/stickers/scrapbook/${memberId}`),
  placeSticker: (memberId: string, body: StickerPatch & { sticker: string }) =>
    MOCK ? mock.placeSticker(memberId, body) : post<StickerPlacement>(`api/stickers/scrapbook/${memberId}`, body),
  updateSticker: (memberId: string, id: string, body: StickerPatch) =>
    MOCK ? mock.updateSticker(memberId, id, body) : patch<StickerPlacement>(`api/stickers/scrapbook/${memberId}/${id}`, body),
  // Photos: anyone can look, only admin keys change them (the admin key is used when unlocked).
  getPhotos: () => MOCK ? mock.getPhotos() : get<Photo[]>('api/photos'),
  getPhotoQuota: () => MOCK ? mock.getPhotoQuota() : get<PhotoQuota>('api/photos/quota'),
  /** family false: a memory's own photo, kept out of the family photos (attach it to the memory). */
  /** drawing / by: a Paint drawing and its artist (Newscast says "Maya saved a drawing"). */
  uploadPhoto: (blob: Blob, width: number, height: number, caption?: string, family = true, credit: { drawing?: boolean; by?: string } = {}) => MOCK ? mock.uploadPhoto(blob, width, height, caption, family)
    : req<Photo>(`api/photos?${new URLSearchParams({ ...(caption ? { caption } : {}), ...(family ? {} : { family: '0' }), ...(credit.drawing ? { drawing: '1' } : {}), ...(credit.by ? { by: credit.by } : {}) })}`, {
      method: 'POST', body: blob, useAdmin: true,
      headers: { 'Content-Type': blob.type, 'X-Photo-Width': String(width), 'X-Photo-Height': String(height) },
    }),
  updatePhoto: (id: string, body: { caption?: string | null; memberId?: string | null }) => MOCK ? mock.updatePhoto(id, body) : patch<Photo>(`api/photos/${id}`, body, true),
  deletePhoto: (id: string) => MOCK ? mock.deletePhoto(id) : del(`api/photos/${id}`, true),
  // Paint's coloring book: every device draws on the family's pages, a parent's device adds and deletes them.
  getColoringPages: () => MOCK ? mock.getColoringPages() : get<FamilyColoringPage[]>('api/coloring-pages'),
  addColoringPage: (png: Blob, width: number, height: number, name: string) => MOCK ? mock.addColoringPage(png, width, height, name)
    : req<FamilyColoringPage>(`api/coloring-pages?${new URLSearchParams({ name })}`, {
      method: 'POST', body: png, useAdmin: true,
      headers: { 'Content-Type': 'image/png', 'X-Photo-Width': String(width), 'X-Photo-Height': String(height) },
    }),
  deleteColoringPage: (id: string) => MOCK ? mock.deleteColoringPage(id) : del(`api/coloring-pages/${id}`, true),
  /** Zip backup of every photo (admin): a link that works once, within a minute, so no key is in the URL. */
  downloadPhotos: async () => {
    const { url } = await req<{ url: string }>('api/photos/export-link', { method: 'POST', useAdmin: true, quiet: true })
    const a = document.createElement('a')
    a.href = apiUrl(url.replace(/^\//, ''))
    a.download = ''
    a.click()
  },
  importPhotos: (zip: File) => MOCK ? mock.importPhotos() : req<{ imported: number; skipped: number }>('api/photos/import', {
    method: 'POST', body: zip, useAdmin: true, headers: { 'Content-Type': 'application/zip' },
  }),
  // Google Photos (Night screen sheet): connecting and disconnecting are for parent devices.
  getGooglePhotos: (useAdmin?: boolean) => MOCK ? mock.getGooglePhotos() : get<GooglePhotos>('api/google-photos', useAdmin),
  connectGooglePhotos: () => MOCK ? mock.connectGooglePhotos() : post<GooglePhotos>('api/google-photos/connect', undefined, true),
  disconnectGooglePhotos: () => MOCK ? mock.disconnectGooglePhotos() : del<GooglePhotos>('api/google-photos', true),
  /** The next Google Photos picture, fitted to w×h, as an <img src>. The server passes Google's bytes
   * through (they need its token), so they come as a blob URL the caller revokes. */
  nextGooglePhoto: async (w: number, h: number): Promise<{ src: string; revoke: boolean; caption?: string }> => {
    if (MOCK) return mock.nextGooglePhoto(w, h)
    let res: Response
    try {
      res = await fetch(apiUrl(`api/google-photos/next?w=${w}&h=${h}`), { headers: { Authorization: `Bearer ${getKey() ?? ''}` } })
    } catch { throw new ApiError(0, tm(OFFLINE_MESSAGE)) }
    if (!res.ok) throw new ApiError(res.status, failureMessage(res.status, res.statusText))
    return { src: URL.createObjectURL(await res.blob()), revoke: true }
  },
  /** The next picture from the server's photo folder (routes/photo-folder.ts), as a blob URL the caller
   * revokes; its folder's name is the caption. */
  nextFolderPhoto: async (): Promise<{ src: string; revoke: boolean; caption?: string }> => {
    if (MOCK) return mock.nextFolderPhoto()
    let res: Response
    try {
      res = await fetch(apiUrl('api/photo-folder/next'), { headers: { Authorization: `Bearer ${getKey() ?? ''}` } })
    } catch { throw new ApiError(0, tm(OFFLINE_MESSAGE)) }
    if (!res.ok) throw new ApiError(res.status, failureMessage(res.status, res.statusText))
    const caption = res.headers.get('x-caption')
    return { src: URL.createObjectURL(await res.blob()), revoke: true, caption: caption ? decodeURIComponent(caption) : undefined }
  },
  /** An <img src> for a photo: it can't send the Bearer header, so the media token rides as ?key=
   * (mediaUrl; '' until it's known). The demo's photos are plain public URLs. */
  photoImageUrl: (p: Pick<Photo, 'id' | 'url'>) => MOCK ? p.url : mediaUrl(`api/photos/${p.id}/image`),
  /** The same by id alone, for a memory's photo (its own photo isn't in getPhotos). */
  photoImageUrlById: (id: string) => MOCK ? mock.photoUrl(id) : mediaUrl(`api/photos/${id}/image`),
  /** A recipe's photo as an <img src> (the media token as ?key=, like photos; the server fetches the recipe's own imageUrl).
   * null in the demo, which has no server to fetch through, so it shows no photos. */
  // Step n (from 1); v (the recipe's updatedAt) keeps a cached photo from outliving an edit that moved steps.
  // The demo's step photos are stock Picsum images (allowed by the CSP, like the demo's family photos).
  recipeStepImageUrl: (id: string, n: number, v: string) => MOCK ? `https://picsum.photos/seed/kinwall-${id}-${n}/800/600` : mediaUrl(`api/recipes/${encodeURIComponent(id)}/steps/${n}/image`, `&v=${encodeURIComponent(v)}`) || null,
  recipeImageUrl: (kind: 'recipes' | 'meals', id: string) => MOCK ? null : mediaUrl(`api/${kind}/${encodeURIComponent(id)}/image`) || null,
  removeSticker: (memberId: string, id: string) => MOCK ? mock.removeSticker(memberId, id) : del(`api/stickers/scrapbook/${memberId}/${id}`),

  getLists: (archived?: boolean) => MOCK ? mock.getLists(archived) : get<List[]>(`api/lists${archived ? '?archived=true' : ''}`),
  // After a grocery trip: bought food onto a pantry list, got on today (what's already there is skipped).
  stockPantry: (listId: string, items: { title: string; quantity: string | null }[]) => MOCK ? mock.stockPantry(listId, items)
    : post<{ added: ListItem[]; skipped: string[] }>('api/pantry/stock', { listId, items }),
  // Food to use soon on pantry lists, and the family's recipes that use it up (best first).
  getPantryRecent: (days = 14) => MOCK ? mock.getPantryRecent(days) : get<{ today: string; receipts: PantryReceipt[] }>('api/pantry/recent' + qs({ days: String(days) })),
  hadOne: (listId: string, itemId: string, quantity: string | null) => MOCK ? mock.hadOne(listId, itemId, quantity) : post<ListItem>(`api/lists/${listId}/items/${itemId}/had-one`, { quantity }),
  finishLeftovers: (listId: string, gone: string[], keep: string[]) => MOCK ? mock.finishLeftovers(listId, gone, keep) : post<{ gone: number; kept: number; archived: boolean }>(`api/lists/${listId}/leftovers`, { gone, keep }),
  getPantrySuggestions: (days = 7) => MOCK ? mock.getPantrySuggestions(days) : get<PantrySuggestions>('api/pantry/suggestions' + qs({ days: String(days) })),
  createList: (body: Partial<List>) => MOCK ? mock.createList(body) : post<List>('api/lists', body),
  // Queued changes show on top of what the server (or the offline copy) says.
  // store: on a one-store trip, also the other list type's items for that store (alsoAtStore).
  getList: (id: string, store?: string) => MOCK ? mock.getList(id, store)
    : Promise.all([get<ListDetail>(`api/lists/${id}${store ? `?store=${encodeURIComponent(store)}` : ''}`), outboxReady()]).then(([d]) => applyListOps(d, pendingOps(outboxTag()))),
  reorderLists: (ids: string[]) => MOCK ? mock.reorderLists(ids) : put<{ ok: boolean }>('api/lists/order', { ids }),
  updateList: (id: string, body: Partial<List>) => MOCK ? mock.updateList(id, body) : patch<List>(`api/lists/${id}`, body),
  deleteList: (id: string) => MOCK ? mock.deleteList(id) : del(`api/lists/${id}`),
  addListItems: (listId: string, items: ListItemInput | ListItemInput[]) =>
    MOCK ? mock.addListItems(listId, items) : post<ListItem[]>(`api/lists/${listId}/items`, items),
  updateListItem: (listId: string, itemId: string, body: ListItemPatch) =>
    MOCK ? mock.updateListItem(listId, itemId, body) : patch<ListItem>(`api/lists/${listId}/items/${itemId}`, body),
  getEventItems: (eventId: string) =>
    MOCK ? mock.getEventItems(eventId) : get<(ListItem & { listName: string })[]>(`api/events/${encodeURIComponent(eventId)}/items`),
  getTrackers: (kind: TrackerKind) => MOCK ? mock.getTrackers(kind) : get<TrackerEntry[]>(`api/trackers?kind=${kind}`),
  addTracker: (body: TrackerInput & { kind: TrackerKind }) => MOCK ? mock.addTracker(body) : post<TrackerEntry>('api/trackers', body),
  updateTracker: (id: string, body: TrackerInput) => MOCK ? mock.updateTracker(id, body) : patch<TrackerEntry>(`api/trackers/${id}`, body),
  deleteTracker: (id: string) => MOCK ? mock.deleteTracker(id) : del(`api/trackers/${id}`),
  // Book lookup and covers go through the server (Open Library), so the browser never talks to a third party.
  // The family's library (server: routes/library.ts). Adding by ISBN alone looks the book up there.
  getLibrary: (q?: { q?: string; unread?: boolean; lent?: boolean; borrowed?: boolean; returned?: boolean; wanted?: boolean; location?: string }) => MOCK ? mock.getLibrary(q)
    : req<LibraryBook[]>(`api/library?${libraryQuery(q)}`),
  addToLibrary: (input: LibraryBookInput) => MOCK ? mock.addToLibrary(input) : post<LibraryBook>('api/library', input),
  updateLibraryBook: (id: string, changes: LibraryBookInput) => MOCK ? mock.updateLibraryBook(id, changes) : patch<LibraryBook>(`api/library/${encodeURIComponent(id)}`, changes),
  deleteLibraryBook: (id: string) => MOCK ? mock.deleteLibraryBook(id) : del(`api/library/${encodeURIComponent(id)}`),
  // Look its details up on Open Library now (parent devices): fills only what's empty; a 404 when nothing matches.
  lookUpLibraryBook: (id: string) => MOCK ? mock.lookUpLibraryBook(id) : post<LibraryBook>(`api/library/${encodeURIComponent(id)}/details`, {}),
  libraryCoverUrl: (b: LibraryBook) => !b.coverUrl ? null : MOCK ? b.coverUrl
    : mediaUrl(`api/library/${encodeURIComponent(b.id)}/cover`, `&v=${encodeURIComponent(b.updatedAt)}`) || null,
  searchBooks: (q: string) => MOCK ? mock.searchBooks(q) : get<BookResult[]>(`api/books/search?q=${encodeURIComponent(q)}`),
  bookThumbUrl: (r: BookResult) => MOCK ? r.coverUrl ?? null : r.coverId ? mediaUrl(`api/books/covers/${r.coverId}`) || null : null,
  // v (the entry's updatedAt) refetches the cover after its link changes.
  trackerCoverUrl: (e: TrackerEntry) => MOCK ? (e.data as { coverUrl?: string }).coverUrl ?? null
    : mediaUrl(`api/trackers/${encodeURIComponent(e.id)}/cover`, `&v=${encodeURIComponent(e.updatedAt)}`) || null,
  // Newscast (server: routes/newscast.ts). Not cached offline: it's for now, not for later.
  getOnThisDay: () => MOCK ? mock.getOnThisDay() : get<OnThisDay>('api/on-this-day'),
  getTogether: () => MOCK ? mock.getTogether() : get<Together>('api/together'),
  getOurWeek: () => MOCK ? mock.getOurWeek() : get<OurWeek>('api/our-week'),
  getQuestionsToday: () => MOCK ? mock.getQuestionsToday() : get<QuestionsToday>('api/questions/today', true),
  answerQuestion: (memberId: string, answer: { text: string } | { choice: number }) => MOCK ? mock.answerQuestion(memberId, answer) : put<QuestionsToday>('api/questions/today/answer', { memberId, ...answer }),
  removeQuestionAnswer: (memberId: string) => MOCK ? mock.removeQuestionAnswer(memberId) : del<QuestionsToday>('api/questions/today/answer/' + encodeURIComponent(memberId), true),
  addQuestion: (text: string, memberId?: string) => MOCK ? mock.addQuestion(text, memberId) : post<{ id: string; status: 'approved' | 'pending' }>('api/questions', { text, ...(memberId ? { memberId } : {}) }, true),
  approveQuestion: (id: string) => MOCK ? mock.approveQuestion(id) : post<{ ok: boolean }>('api/questions/' + encodeURIComponent(id) + '/approve', {}, true),
  deleteQuestion: (id: string) => MOCK ? mock.deleteQuestion(id) : del<{ ok: boolean }>('api/questions/' + encodeURIComponent(id), true),
  hideOnThisDay: (key: string) => MOCK ? mock.hideOnThisDay(key) : post<{ ok: true }>('api/on-this-day/hide', { key }, true),
  getNewscast: (q: { days?: number; before?: string } = {}) => MOCK ? mock.getNewscast(q)
    : req<Newscast>(`api/newscast?${new URLSearchParams({ ...(q.days ? { days: String(q.days) } : {}), ...(q.before ? { before: q.before } : {}) })}`),
  postNewscast: (body: NewscastPostInput) => MOCK ? mock.postNewscast(body) : post<NewscastItem>('api/newscast/posts', body),
  /** A parent's device removes anyone's (alsoPhoto: from family photos too); the author's own device deletes theirs. */
  /** A thank-you with a preset phrase; points only from a grown-up's device (POST /api/newscast/kudos). */
  giveKudos: (body: { to: string; kudo: string; points?: number; memberId?: string }) => MOCK ? mock.giveKudos(body) : post<NewscastItem>('api/newscast/kudos', body, !!body.points),
  removeNewscastPost: (id: string, alsoPhoto = false) => MOCK ? mock.removeNewscastPost(id, alsoPhoto)
    : del<{ ok: true; removed: 'deleted' | 'hidden' }>(`api/newscast/posts/${id}${alsoPhoto ? '?alsoPhoto=true' : ''}`, true),
  reactNewscast: (body: { itemKey: string; emoji: NewscastReaction; on: boolean; memberId?: string }) => MOCK ? mock.reactNewscast(body)
    : put<{ reactions: NewscastItem['reactions'] }>('api/newscast/reactions', body),
  getNotes: (target: NoteTarget) => MOCK ? mock.getNotes(target) : get<Note[]>(`api/notes?target=${encodeURIComponent(target)}`),
  addNote: (target: NoteTarget, body: string, memberId: string | null) => MOCK ? mock.addNote(target, body, memberId) : post<Note>('api/notes', { target, body, memberId }),
  updateNote: (id: string, body: string) => MOCK ? mock.updateNote(id, body) : patch<Note>(`api/notes/${id}`, { body }),
  deleteNote: (id: string) => MOCK ? mock.deleteNote(id) : del(`api/notes/${id}`),
  // Move items to another list of the same type; each keeps its id and everything on it.
  moveListItems: (listId: string, itemIds: string[], toListId: string) =>
    MOCK ? mock.moveListItems(listId, itemIds, toListId) : post<ListItem[]>(`api/lists/${listId}/items/move`, { itemIds, toListId }),
  deleteListItem: (listId: string, itemId: string) => MOCK ? mock.deleteListItem(listId, itemId) : del(`api/lists/${listId}/items/${itemId}`),
  // Offline-capable versions for the Lists and Chores tabs: each resolves at once with the queued
  // change (apply it with applyListOps for an instant UI); the demo runs its mock and gets null.
  // Idempotent on replay: a client-made id for a new item, "done: true/false" rather than a toggle.
  // A scanned product's name for a shopping list; null when nobody knows it. Not cached: the family's names change.
  lookupBarcode: (listId: string, code: string): Promise<BarcodeLookup | null> => MOCK ? mock.lookupBarcode(listId, code)
    : req<BarcodeLookup>(`api/lists/${listId}/barcodes/${code}`).catch((e: unknown) => { if (e instanceof ApiError && e.status === 404) return null; throw e }),
  queueAddListItem: async (listId: string, input: ListItemInput): Promise<Op | null> =>
    MOCK ? (await mock.addListItems(listId, input), null) : queue('POST', `api/lists/${listId}/items`, { id: crypto.randomUUID(), ...input }),
  queueUpdateListItem: async (listId: string, itemId: string, body: ListItemPatch): Promise<Op | null> =>
    MOCK ? (await mock.updateListItem(listId, itemId, body), null) : queue('PATCH', `api/lists/${listId}/items/${itemId}`, body),
  queueDeleteListItem: async (listId: string, itemId: string): Promise<Op | null> =>
    MOCK ? (await mock.deleteListItem(listId, itemId), null) : queue('DELETE', `api/lists/${listId}/items/${itemId}`),
  queueCompleteChore: async (id: string, date: string, memberId?: string): Promise<unknown> =>
    MOCK ? mock.completeChore(id, date, memberId) : queue('POST', `api/chores/${id}/complete`, { date, memberId, operationId: crypto.randomUUID() }),
  queueUncompleteChore: async (id: string, date: string): Promise<unknown> =>
    MOCK ? mock.uncompleteChore(id, date) : queue('DELETE', `api/chores/${id}/complete?date=${date}`),
  // Checkout / Reset: only itemIds (still checked) when given, so a tick made meanwhile isn't swept up.
  // store: Checkout at the end of a shopping trip - remembered as where these were last bought.
  clearListCompleted: (listId: string, itemIds?: string[], store?: string) => MOCK ? mock.clearListCompleted(listId, itemIds, store) : post<{ deleted: number }>(`api/lists/${listId}/clear-completed`, itemIds ? { itemIds, ...(store ? { store } : {}) } : undefined),
  resetList: (listId: string, itemIds?: string[]) => MOCK ? mock.resetList(listId, itemIds) : post<{ reset: number }>(`api/lists/${listId}/reset`, itemIds ? { itemIds } : undefined),
  // Stores & departments (per list type, catalog): rename (to) or remove (to: null) a value; a store's aisle order; each type's stores.
  renameListValue: (body: { field: 'store' | 'category' | 'aisle'; from: string; to: string | null; store?: string | null; catalog?: ListCatalog }) =>
    MOCK ? mock.renameListValue(body) : post<{ updated: number }>('api/lists/values', body),
  // A list type's catalog (groceries or shopping): every remembered item and where it's found per store; edit or add one.
  getRemembered: (catalog: ListCatalog) => MOCK ? mock.getRemembered(catalog) : get<RememberedItem[]>(`api/lists/remembered?catalog=${catalog}`),
  updateRemembered: (catalog: ListCatalog, key: string, body: RememberedItemInput) =>
    MOCK ? mock.updateRemembered(catalog, key, body) : put<RememberedItem>(`api/lists/remembered/${encodeURIComponent(key)}?catalog=${catalog}`, body),
  addRemembered: (catalog: ListCatalog, body: RememberedItemInput & { title: string }) => MOCK ? mock.addRemembered(catalog, body) : post<RememberedItem>(`api/lists/remembered?catalog=${catalog}`, body),
  // Rename (to) or remove (to: null) a catalog category on every item.
  renameCatalogTag: (catalog: ListCatalog, from: string, to: string | null) => MOCK ? mock.renameCatalogTag(catalog, from, to) : patch<{ updated: number }>(`api/lists/remembered-tags?catalog=${catalog}`, { from, to }),
  // Stop suggesting a remembered item name (and forget where it goes).
  forgetItemName: (catalog: ListCatalog, key: string) => MOCK ? mock.forgetItemName(catalog, key) : del<{ ok: boolean }>(`api/lists/remembered/${encodeURIComponent(key)}?catalog=${catalog}`),
  setStoreAisles: (store: string | null, aisles: string[], catalog: ListCatalog) =>
    MOCK ? mock.setStoreAisles(store, aisles, catalog) : put<{ store: string | null; aisles: string[] }>('api/lists/aisles', { store, aisles, catalog }),
  getListStores: () => MOCK ? mock.getListStores() : get<Record<ListCatalog, string[]>>('api/lists/stores'),
  // Step routes answer with the whole updated item (it may have auto-completed or re-opened).
  addListItemStep: (listId: string, itemId: string, title: string) =>
    MOCK ? mock.addListItemStep(listId, itemId, title) : post<ListItem>(`api/lists/${listId}/items/${itemId}/steps`, { title }),
  updateListItemStep: (listId: string, itemId: string, stepId: string, body: { title?: string; done?: boolean }) =>
    MOCK ? mock.updateListItemStep(listId, itemId, stepId, body) : patch<ListItem>(`api/lists/${listId}/items/${itemId}/steps/${stepId}`, body),
  deleteListItemStep: (listId: string, itemId: string, stepId: string) =>
    MOCK ? mock.deleteListItemStep(listId, itemId, stepId) : del<ListItem>(`api/lists/${listId}/items/${itemId}/steps/${stepId}`),
  reorderListItemSteps: (listId: string, itemId: string, stepIds: string[]) =>
    MOCK ? mock.reorderListItemSteps(listId, itemId, stepIds) : post<ListItem>(`api/lists/${listId}/items/${itemId}/steps/reorder`, { stepIds }),
  reorderListItems: (listId: string, itemIds: string[]) =>
    MOCK ? mock.reorderListItems(listId, itemIds) : post<{ ok: boolean }>(`api/lists/${listId}/reorder`, { itemIds }),
  setListGroups: (listId: string, groups: { kind: 'store' | 'category'; name: string }[]) =>
    MOCK ? mock.setListGroups(listId, groups) : put<ListGroup[]>(`api/lists/${listId}/groups`, { groups }),

  getCategories: () => MOCK ? mock.getCategories() : get<Category[]>('api/categories'),
  createCategory: (body: Partial<Category>) => MOCK ? mock.createCategory(body) : post<Category>('api/categories', body),
  updateCategory: (id: string, body: Partial<Category>) => MOCK ? mock.updateCategory(id, body) : patch<Category>(`api/categories/${id}`, body),
  deleteCategory: (id: string) => MOCK ? mock.deleteCategory(id) : del(`api/categories/${id}`),
  reorderCategories: (ids: string[]) => MOCK ? mock.reorderCategories(ids) : post<{ ok: boolean }>('api/categories/reorder', { ids }),

  getKeys: () => MOCK ? mock.getKeys() : get<ApiKey[]>('api/keys', true),
  createKey: (name: string, scope: 'admin' | 'display' = 'display') =>
    MOCK ? mock.createKey(name) : post<{ id: string; name: string; key: string }>('api/keys', { name, scope }, true),
  deleteKey: (id: string) => MOCK ? mock.deleteKey(id) : del(`api/keys/${id}`, true),

  // Display pairing (device-flow style). Start/poll are unauthenticated on the server (no key
  // yet), so they're plain fetches — never gated by MOCK, since a not-yet-paired display is the
  // one screen mock mode has no stand-in for.
  pairStart: () => post<{ pairingId: string; code: string; pollToken: string; expiresAt: string }>('api/pair'),
  pairPoll: (pairingId: string, pollToken: string) =>
    post<{ status: 'pending' | 'approved'; key?: string; unpairToken?: string; kind?: DeviceKind | null }>('api/pair/poll', { pairingId, pollToken }),
  pairApprove: (code: string, name: string, device: { kind: DeviceKind; owner?: string }) => post<{ keyId: string; name: string; kind: DeviceKind }>('api/pair/approve', { code, name, ...device }, true),
  renameKey: (id: string, name: string) => MOCK ? mock.renameKey(id, name) : patch<ApiKey>(`api/keys/${id}`, { name }, true),
  setKeyOwner: (id: string, owner: string) => patch<ApiKey>(`api/keys/${id}`, { owner }, true),
  setKeyKind: (id: string, device: { kind: DeviceKind; owner?: string }) => MOCK ? mock.setKeyKind(id, device) : patch<ApiKey>(`api/keys/${id}`, device, true),
  // OAuth consent (#/authorize) and Settings → Access → Connected apps.
  authorizationRequest: (qs: string) => get<{ clientName: string; redirectHost: string; requestedScope: 'admin' | 'display'; deviceApp?: boolean }>(`api/authorizations/request?${qs}`, true),
  decideAuthorization: (body: Record<string, string | undefined>) => post<{ redirect: string }>('api/authorizations/approve', body, true),
  getAuthorizations: () => MOCK ? Promise.resolve([]) : get<{ id: string; clientName: string; scope: 'admin' | 'display'; approvedBy: string | null; createdAt: string; lastUsedAt: string | null; owner: string | null; deviceApp: boolean; current?: boolean }[]>('api/authorizations'),
  setAuthorizationOwner: (id: string, owner: string) => patch<{ ok: boolean; owner: string }>(`api/authorizations/${id}`, { owner }),
  revokeAuthorization: (id: string) => del(`api/authorizations/${id}`),

  getWebhooks: () => MOCK ? mock.getWebhooks() : get<Webhook[]>('api/webhooks', true),
  // Raw JSON file (not parsed): the caller hands the Blob straight to a download link.
  exportData: async (): Promise<Blob> => {
    const key = getAdminKey() ?? getKey()
    const res = await fetch(apiUrl('api/export'), { headers: key ? { Authorization: `Bearer ${key}` } : {} })
    if (!res.ok) throw new ApiError(res.status, failureMessage(res.status, res.statusText || t('Export failed')))
    return res.blob()
  },
  // A recipe card PDF the server fetched from that recipe's or meal's own sourceUrl.
  recipeCardPdf: async (path: string): Promise<ArrayBuffer> => {
    const key = getKey()
    const res = await fetch(apiUrl(path), { headers: key ? { Authorization: `Bearer ${key}` } : {} })
    if (!res.ok) {
      let msg = res.statusText
      try { msg = (await res.json()).error ?? msg } catch { /* not JSON */ }
      throw new ApiError(res.status, failureMessage(res.status, msg))
    }
    return res.arrayBuffer()
  },
  importData: (file: unknown) => post<ImportResult>('api/import', file, true),
  getHostEvents: () => MOCK ? Promise.resolve([]) : get<HostEvent[]>('api/host-events', true),
  getSecurityEvents: (o: { before?: string; q?: string; kinds?: readonly string[] } = {}) => {
    if (MOCK) return mock.getSecurityEvents(o)
    const p = new URLSearchParams({ limit: String(SECURITY_PAGE) })
    if (o.before) p.set('before', o.before)
    if (o.q?.trim()) p.set('q', o.q.trim())
    if (o.kinds?.length) p.set('kinds', o.kinds.join(','))
    return get<SecurityEvent[]>(`api/security-events?${p}`, true)
  },
  createWebhook: (url: string, events: string[], secret?: string) =>
    MOCK ? mock.createWebhook(url, events) : post<WebhookWithSecret>('api/webhooks', { url, events, secret }, true),
  rotateWebhookSecret: (id: string) => MOCK ? mock.rotateWebhookSecret(id) : post<WebhookWithSecret>(`api/webhooks/${id}/rotate`, {}, true),
  updateWebhook: (id: string, body: Partial<Webhook>) => MOCK ? mock.updateWebhook(id, body) : patch<Webhook>(`api/webhooks/${id}`, body, true),
  deleteWebhook: (id: string) => MOCK ? mock.deleteWebhook(id) : del(`api/webhooks/${id}`, true),

  // Passkeys (WebAuthn). register/options+verify take `useAdmin` when called with the in-memory
  // setup-wizard admin key (see webauthn.ts's registerPasskey, called from Setup.tsx); a `token`
  // instead authorizes a not-yet-signed-in device (the QR "finish on your phone" flow), so those
  // two calls skip the bearer key entirely and go straight through `req`.
  passkeyRegisterOptions: (token?: string, useAdmin?: boolean, authenticator?: PasskeyAuthenticator) =>
    token ? post<Record<string, unknown>>('api/passkeys/register/options', { token, authenticator })
      : post<Record<string, unknown>>('api/passkeys/register/options', { authenticator }, useAdmin),
  passkeyRegisterVerify: (body: { token?: string; name: string; response: unknown }, useAdmin?: boolean) =>
    body.token ? post<{ id: string; name: string; session?: { key: string; expiresAt: string } }>('api/passkeys/register/verify', body)
      : post<{ id: string; name: string; session?: { key: string; expiresAt: string } }>('api/passkeys/register/verify', body, useAdmin),
  passkeyRegisterToken: () => post<{ token: string; expiresAt: string }>('api/passkeys/register-token', undefined, true),
  passkeyLoginOptions: () => post<Record<string, unknown>>('api/passkeys/login/options'),
  passkeyLoginVerify: (response: unknown) => post<{ key: string; expiresAt: string }>('api/passkeys/login/verify', { response }),
  getPasskeys: (): Promise<Passkey[]> => MOCK ? Promise.resolve([]) : get<Passkey[]>('api/passkeys', true),
  renamePasskey: (id: string, name: string) => patch<Passkey>(`api/passkeys/${id}`, { name }, true),
  deletePasskey: (id: string) => del(`api/passkeys/${id}`, true),
  generateRecoveryCodes: (): Promise<{ codes: string[] }> => MOCK ? Promise.resolve({ codes: Array.from({ length: 10 }, (_, i) => String(1000 + i).repeat(3)) }) : post<{ codes: string[] }>('api/recovery-codes', undefined, true),
  getRecoveryCodes: () => MOCK ? Promise.resolve({ total: 0, remaining: 0, createdAt: null }) : get<{ total: number; remaining: number; createdAt: string | null }>('api/recovery-codes', true),
  recoveryLogin: (code: string) => post<{ key: string; expiresAt: string; remaining: number }>('api/recovery/login', { code }),
  sessionLogout: () => post<{ ok: boolean }>('api/sessions/logout'),

  // Web Push. MOCK has no service worker / push manager to stand in for, so these skip the
  // mock-mode branch other calls use - the Settings UI itself checks `pushSupported()` first.
  getVapidPublicKey: () => get<{ publicKey: string }>('api/push/vapid-public-key'),
  subscribePush: (body: { subscription: PushSubscriptionJSON; deviceName: string; memberIds?: string[]; prefs?: Partial<PushSubscriptionPrefs> }) =>
    post<PushSubscription>('api/push/subscriptions', body),
  updatePushSubscription: (id: string, body: { deviceName?: string; memberIds?: string[]; prefs?: Partial<PushSubscriptionPrefs> }) =>
    patch<PushSubscription>(`api/push/subscriptions/${id}`, body),
  deletePushSubscription: (id: string) => del<{ ok: boolean }>(`api/push/subscriptions/${id}`),
  getPushSubscriptions: () => MOCK ? Promise.resolve([] as PushSubscription[]) : get<PushSubscription[]>('api/push/subscriptions', true),
  testPush: (id: string) => post<{ ok: boolean }>(`api/push/test/${id}`),
  sendNotification: (body: { title: string; body: string; memberIds?: string[]; url?: string }) =>
    MOCK ? mock.sendNotification(body) : post<{ ok: boolean; sent: number }>('api/notify', body, true),
  getNotifications: (limit = 50) => MOCK ? mock.getNotifications() : get<AppNotification[]>(`api/notifications?limit=${limit}`),
  deleteNotification: (id: string) => MOCK ? mock.deleteNotification(id) : del(`api/notifications/${id}`, true),
  clearNotifications: () => MOCK ? mock.clearNotifications() : del<{ ok: true; deleted: number }>('api/notifications', true),
}

/** Provider event descriptions are often HTML (Google/Outlook). Never render as HTML — this
 * strips tags via DOMParser (safe: result is only ever used as text/textContent, not innerHTML)
 * and keeps paragraph/line breaks as newlines for readability. */
export function stripHtmlToText(input: string): string {
  if (!/<[a-z][\s\S]*>/i.test(input)) return input // plain text already, skip parser overhead
  const withBreaks = input.replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html')
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim()
}

/** Bumps a counter every `intervalMs` (default 30s) and on tab visibility change, by polling
 * /api/rev for changes. Also reports `unauthorized: true` on a 401 (e.g. this display's key was
 * revoked from another session) so App.tsx can drop back to the pairing/key-gate screen without
 * waiting for the next manual action. `nightScreen` is this device's remote Night screen from the
 * same response (undefined until the first poll); while it's on, polls come every `nightIntervalMs`
 * so a wall wakes soon after someone gets home (one cheap read, no writes).
 * `tick` moves on any change; `areaTicks` only when that area changed (revs.ts), for refetches that
 * don't need to follow every change. A hidden tab doesn't poll (it checks as soon as it's shown
 * again) unless `live`: a wall screen keeps going. */
export function usePoll(intervalMs = 30000, nightIntervalMs = intervalMs, live = false) {
  const [tick, setTick] = useState(0)
  const [areaTicks, setAreaTicks] = useState({ events: 0, lists: 0, chores: 0 })
  const [unauthorized, setUnauthorized] = useState(false)
  const [nightScreen, setNightScreen] = useState<RemoteNight | undefined>(undefined)
  const last = useRef<RevAnswer | null>(null)
  const every = nightScreen ? nightIntervalMs : intervalMs

  useEffect(() => {
    let canceled = false
    const check = async () => {
      if (!getKey()) return // no key yet (pairing screen) - nothing to poll, and a 401 here is meaningless
      if (!live && document.visibilityState === 'hidden') return
      try {
        const { rev, revs, nightScreen: night } = await api.getRev()
        if (canceled) return
        const next = night ?? null
        setNightScreen(cur => cur !== undefined && remoteNightKey(cur) === remoteNightKey(next) ? cur : next)
        const changed = changedAreas(last.current, { rev, revs })
        last.current = { rev, revs }
        if (!changed.any) return
        reads.unsure() // changed on another device (or by the server): check every kept copy
        setTick(t => t + 1)
        setAreaTicks(t => ({ events: t.events + +changed.events, lists: t.lists + +changed.lists, chores: t.chores + +changed.chores }))
      } catch (e) {
        if (!canceled && e instanceof ApiError && e.status === 401) setUnauthorized(true)
        // otherwise offline / transient — ignore, next poll will retry
      }
    }
    check()
    const id = setInterval(check, every)
    const onMedia = () => setTick(t => t + 1) // image URLs drawn before the media token arrived (mediaUrl)
    mediaListeners.add(onMedia)
    // A screen drawn from a kept copy that turned out out of date reads again (cachedGet).
    const offFreshened = onFreshened(() => {
      setTick(t => t + 1)
      setAreaTicks(t => ({ events: t.events + 1, lists: t.lists + 1, chores: t.chores + 1 }))
    })
    const onVis = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVis)
    return () => { canceled = true; clearInterval(id); mediaListeners.delete(onMedia); offFreshened(); document.removeEventListener('visibilitychange', onVis) }
  }, [every, live])

  return { tick, areaTicks, unauthorized, nightScreen }
}
