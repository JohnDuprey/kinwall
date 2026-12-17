import { t } from './i18n.ts'
import { clearDemoRoutine } from './routineDemo.ts'
import { accentFill } from './color.ts'
import type { Skin } from './skins.ts'
import type { CustomColors, ThemeMode } from './types.ts'
import type { DoseChange } from './doseChanges.ts'

/** Cancel this dose's scheduled/delivered alerts on the phone as soon as its save succeeds.
 * Only identifiers cross the bridge; never a medicine name, notes or a response body. */
export function tellAppDoseChanged(dose: DoseChange) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'doseChanged', payload: dose }) } catch { /* browser or older app */ }
}

// Inside the Kinwall iPhone/iPad/Android app (kinwall-mobile repo: a native frame around this web
// app). The app injects window.kinwallNative before the page loads and adds "KinwallApp/<version>"
// to the user agent. Keep in sync with the bridge in src/WebShell.tsx there.
export const inNativeApp = (): boolean =>
  typeof window !== 'undefined' && (!!(window as Window & { kinwallNative?: unknown }).kinwallNative || /\bKinwallApp\//.test(navigator.userAgent))

/** Which app: window.kinwallNative.platform ('ios' or 'android'); an older app without it is the
 * iPhone app. null in a browser. */
export function appPlatform(): 'ios' | 'android' | null {
  if (!inNativeApp()) return null
  return (window as Window & { kinwallNative?: { platform?: unknown } }).kinwallNative?.platform === 'android' ? 'android' : 'ios'
}

/** Guardian selection and child authorization became separate in bridge version 2. */
export function appRoutineSelection(): boolean {
  return appRoutineSupported() && Number((window as Window & { kinwallNative?: { routineModeVersion?: number } }).kinwallNative?.routineModeVersion ?? 0) >= 2
}

/** iPad apps running on a Mac can edit policies, but cannot present Apple's Screen Time picker. */
export function appRoutineSupported(): boolean {
  return appPlatform() === 'ios' && (window as Window & { kinwallNative?: { routineModeSupported?: boolean } }).kinwallNative?.routineModeSupported !== false
}

/** Marks the app and its status bar so iOS styles can use the space the app gives them.
 * Older clients keep their original layout (hidden on iOS, visible on Android). */
export function markNativeApp() {
  const p = appPlatform()
  if (p) {
    document.documentElement.dataset.native = p
    if (appCanPrint()) document.documentElement.dataset.nativePrint = ''
    document.documentElement.dataset.statusBar = (appStatusBarHidden() ?? p === 'ios') ? 'hidden' : 'visible'
  }
}

/** null in a browser or an older app: only a capable app with valid state offers the setting. */
export function appStatusBarHidden(): boolean | null {
  if (typeof window === 'undefined') return null
  const n = (window as Window & { kinwallNative?: { statusBar?: unknown; statusBarHidden?: unknown } }).kinwallNative
  return n?.statusBar === true && typeof n.statusBarHidden === 'boolean' ? n.statusBarHidden : null
}

/** Native storage owns this device's choice; the app acknowledges it through kinwallnative. */
export function setAppStatusBarHidden(hidden: boolean) {
  if (appStatusBarHidden() === null) return
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'statusBar', hidden }) } catch { /* app unavailable */ }
}

/** Tells the app the page signed out (Unpair, or its key stopped working), so it can refresh an
 * expired sign-in or return to its own sign-in screen. No-op in a browser. */
/** Tells the app the page now has a key (paired or signed in), so it can set up its widgets. */
export function tellAppSignedIn() {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'signedIn' }) } catch { /* not in the app */ }
}

export function tellAppSignedOut(reason: 'signOut' | 'rejected') {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'signedOut', reason }) } catch { /* not in the app */ }
}

/** Tells the app where the page is now (any message carries the page's address), so if the app
 * has to restart its web view it reopens here, an open cooking mode or Get stuff done included. */
export function tellAppHere() {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'here' }) } catch { /* not in the app */ }
}

/** Shopping mode is showing: asks the app to keep the screen on (a phone otherwise sleeps). The
 * browser's own Screen Wake Lock is held by main.tsx. No-op in a browser. */
export function tellAppKeepAwake(on: boolean) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'keepAwake', on }) } catch { /* not in the app */ }
}

/** The demo inside the app: "Leave demo" in the demo bar asks the app to go back to its first screen. */
export function tellAppLeaveDemo() {
  clearDemoRoutine()
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'leaveDemo' }) } catch { /* not in the app */ }
}

type Surface = { bg: string; card: string }

/** The page's background and card colors in light and dark: custom colors over the scheme's. */
export function surfaces(skin: Skin, custom: CustomColors): { light: Surface; dark: Surface } {
  const pick = (t: Skin['light']) => ({ bg: custom.bg || t.bg, card: custom.card || t.card })
  return { light: pick(skin.light), dark: pick(skin.dark) }
}

/** The same filled accent that the page paints (including the demo banner), in either theme. */
export function statusBarColors(skin: Skin, custom: CustomColors): { light: string; dark: string } {
  return { light: accentFill(custom.accent || skin.light.accent), dark: accentFill(custom.accent || skin.dark.accent) }
}

type AppAppearance = { mode: ThemeMode; dark: boolean; colors: { light: Surface; dark: Surface }; statusBarColors?: { light: string; dark: string } }

let lastAppearance = ''
let realLook: Parameters<typeof tellAppAppearance>[0] | null = null
let nightOn = false
const NIGHT_BG = '#050403' // .quiet-overlay's background
/** The look in effect, so the app paints its frame (and the next launch) in the page's colors
 * instead of flashing its own. Both variants go, so in 'auto' the app can follow the system on
 * its own. Sent only when something changed. No-op in a browser. */
export function tellAppAppearance(a: AppAppearance) {
  realLook = a
  if (!nightOn) postAppearance(a)
}

/** The Night screen covers the page, not the app's frame (the status bar strip): paint the frame
 * the Night screen's black while it shows, and the page's look again after. In a browser, the
 * theme-color does the same for the PWA's and Safari's bars. */
export function tellAppNight(on: boolean) {
  if (on === nightOn) return
  nightOn = on
  if (on) document.documentElement.dataset.night = '1'; else delete document.documentElement.dataset.night
  const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
  for (const m of metas) {
    if (on) { m.dataset.day = m.content; m.content = NIGHT_BG } else if (m.dataset.day) m.content = m.dataset.day
  }
  const night = { bg: NIGHT_BG, card: NIGHT_BG }
  if (on) postAppearance({ mode: 'dark', dark: true, colors: { light: night, dark: night }, statusBarColors: { light: NIGHT_BG, dark: NIGHT_BG } })
  else if (realLook) postAppearance(realLook)
}

function postAppearance(a: AppAppearance) {
  const json = JSON.stringify(a)
  if (json === lastAppearance) return
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  const app = w.webkit?.messageHandlers?.kinwall
  if (!app) return
  lastAppearance = json
  try { app.postMessage({ type: 'appearance', ...a }) } catch { /* not in the app */ }
}

export type AppActivityKind = 'cooking' | 'shopping' | 'leaveBy' | 'medication' | 'event'
// undefined: not told since this page loaded (so the first end always goes, in case the app still
// shows one from before a reload); '': ended.
const lastActivity: Partial<Record<AppActivityKind, string>> = {}

/** Starts or updates the app's Live Activity of this kind (liveActivity.ts builds the payload).
 * Sent only when it changed. No-op in a browser. */
export function tellAppActivity(kind: AppActivityKind, payload: object) {
  const json = JSON.stringify(payload)
  if (lastActivity[kind] === json) return
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  const app = w.webkit?.messageHandlers?.kinwall
  if (!app) return
  lastActivity[kind] = json
  try { app.postMessage({ type: 'activity', kind, payload }) } catch { /* not in the app */ }
}

/** Explicit device choices for medicine push-to-start. Older shells ignore this message. */
export function tellAppMedicinePush(preferences: { on: boolean; names: boolean; kids: boolean }) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'medicineActivityPush', preferences }) } catch { /* outside the app */ }
}

/** Ends the app's Live Activity of this kind. No-op in a browser, or when it's already ended. */
export function endAppActivity(kind: AppActivityKind) {
  if (lastActivity[kind] === '') return
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  const app = w.webkit?.messageHandlers?.kinwall
  if (!app) return
  lastActivity[kind] = ''
  try { app.postMessage({ type: 'activityEnd', kind }) } catch { /* not in the app */ }
}

/** Whether the iPhone app may show Live Activities (iPhone Settings → Kinwall → Live Activities),
 * as the app last said; null outside the iPhone app (a browser, Android, an older app). */
export function appLiveActivities(): boolean | null {
  if (typeof window === 'undefined') return null
  const v = (window as Window & { kinwallNative?: { liveActivities?: unknown } }).kinwallNative?.liveActivities
  return typeof v === 'boolean' ? v : null
}

/** The Notifications section's line about them, or null where they don't apply. On Android they're
 * ongoing notifications. */
export function liveActivitiesLine(on: boolean | null, platform: 'ios' | 'android' = 'ios'): string | null {
  if (on === null) return null
  if (platform === 'android') return on
    ? t('Countdowns show as ongoing notifications. Turn them off in Android Settings → Apps → Kinwall → Notifications.')
    : t('Countdowns as ongoing notifications: Off in Android Settings. Turn them on in Android Settings → Apps → Kinwall → Notifications.')
  return on
    ? t('Countdowns and timers show on the Lock Screen. Turn them off in iPhone Settings → Kinwall → Live Activities.')
    : t('Countdowns and timers on the Lock Screen: Off in iPhone Settings. Turn them on in iPhone Settings → Kinwall → Live Activities.')
}

let lastLeaveByPush: boolean | undefined
/** Whether this device's person gets transition reminders, so the app registers for the server's
 * leave-by push (a Live Activity while the app is closed) only when they would. Sent on change. */
export function tellAppLeaveByPush(on: boolean) {
  if (lastLeaveByPush === on) return
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  const app = w.webkit?.messageHandlers?.kinwall
  if (!app) return
  lastLeaveByPush = on
  try { app.postMessage({ type: 'leaveByPush', on }) } catch { /* not in the app */ }
}

// "Show medicine names" for this device inside the app, which has no web push subscription to keep
// it on (Settings → Notifications). Off by default: the medicine countdown says "Leo's medicine".
const MED_NAMES_KEY = 'kinwall.appMedicationNames'
export const MED_NAMES_EVENT = 'kinwallmednames'
export function appMedicineNames(): boolean {
  try { return localStorage.getItem(MED_NAMES_KEY) === '1' } catch { return false }
}
export function setAppMedicineNames(on: boolean) {
  try { if (on) localStorage.setItem(MED_NAMES_KEY, '1'); else localStorage.removeItem(MED_NAMES_KEY) } catch { /* not kept */ }
  window.dispatchEvent(new Event(MED_NAMES_EVENT))
}

// "Show the kids' doses on this phone" (a grown-up's own phone in the app, Settings → Notifications):
// their kids' due doses join the medicine countdown. Off by default; sends MED_NAMES_EVENT too.
const KID_DOSES_KEY = 'kinwall.appKidDoses'
export function appKidDoses(): boolean {
  try { return localStorage.getItem(KID_DOSES_KEY) === '1' } catch { return false }
}
export function setAppKidDoses(on: boolean) {
  try { if (on) localStorage.setItem(KID_DOSES_KEY, '1'); else localStorage.removeItem(KID_DOSES_KEY) } catch { /* not kept */ }
  window.dispatchEvent(new Event(MED_NAMES_EVENT))
}

const nativeFlag = (key: 'notificationSettings' | 'quickSettingsTiles' | 'barcodeScanner' | 'providerReturn' | 'speech'): boolean =>
  typeof window !== 'undefined' && (window as Window & { kinwallNative?: Record<string, unknown> }).kinwallNative?.[key] === true

/** The Android app can open one of its notification channels in Android Settings. */
export const appNotificationSettings = () => nativeFlag('notificationSettings')
/** The Android app can offer its Quick Settings tiles (Android 13 and later). */
export const appQuickSettingsTiles = () => nativeFlag('quickSettingsTiles')
/** The app has a camera barcode scanner (scanBarcode). */
export const appBarcodeScanner = () => nativeFlag('barcodeScanner')

/** A wall screen (not a grown-up's device, not a kid's own): its front camera faces the room. */
export const wallCamera = (a: { parentDevice: boolean; meMemberId: string | null }) => !a.parentDevice && !a.meMemberId

/** Opens the app's barcode scanner (the front camera when `front`, e.g. a wall tablet): the barcode's
 * digits (a book's ISBN), or null when closed. The app answers with a 'kinwall:barcode' event
 * (kinwall-mobile src/barcode.ts). */
export function scanBarcode(front = false): Promise<string | null> {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  return new Promise(resolve => {
    const on = (e: Event) => {
      w.removeEventListener('kinwall:barcode', on)
      const code = (e as CustomEvent<unknown>).detail
      resolve(typeof code === 'string' && /^\d{8,14}$/.test(code) ? code : null)
    }
    w.addEventListener('kinwall:barcode', on)
    try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'scanBarcode', ...(front ? { facing: 'front' } : {}) }) } catch { w.removeEventListener('kinwall:barcode', on); resolve(null) }
  })
}

/** The app takes a Google/Microsoft sign-in back from its in-app browser (family.kinwall.app:/provider-return,
 * server/src/routes/oauth.ts handBack). An older app can't: that sign-in lands where the flow's
 * cookie isn't, so connecting there can't finish. */
export const appProviderReturn = () => nativeFlag('providerReturn')

/** Opens a notification channel's page in Android Settings, e.g. 'medicine' for Override Do Not
 * Disturb. No-op in a browser. */
export function openAppNotificationSettings(channel: 'medicine') {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'notificationSettings', channel }) } catch { /* not in the app */ }
}

/** Asks Android to add one of the app's Quick Settings tiles; Android asks the person. No-op in a browser. */
export function addAppTile(tile: 'groceries' | 'night') {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'addTile', tile }) } catch { /* not in the app */ }
}

// A contact shared into the app (Android's share sheet: kinwall-mobile src/WebShell.tsx). The app
// fires IMPORT_CONTACTS_EVENT with the vCard text; main.tsx hands it to receiveSharedContacts,
// which keeps it and opens Contacts, whose Import sheet takes it (parent devices only).
export const IMPORT_CONTACTS_EVENT = 'kinwall:import-contacts'
export const CONTACTS_SHARED_EVENT = 'kinwall:contacts-shared'
let sharedVcard: string | null = null
/** Keeps a shared vCard (up to 2 MB, like a chosen file) and opens Contacts; false if it isn't one. */
export function receiveSharedContacts(vcard: unknown): boolean {
  if (typeof vcard !== 'string' || vcard.length > 2_000_000 || !/BEGIN:VCARD/i.test(vcard)) return false
  sharedVcard = vcard
  location.hash = '#/contacts'
  window.dispatchEvent(new Event(CONTACTS_SHARED_EVENT))
  return true
}
/** The shared vCard, once. */
export function takeSharedContacts(): string | null {
  const v = sharedVcard
  sharedVcard = null
  return v
}

/** The app speaks for activity plugins (Android's WebView has no speechSynthesis): web/src/pluginSpeech.ts.
 * It says each one is done with a 'kinwall-native' { type: 'spoken', id } event on window. */
export const appSpeech = () => nativeFlag('speech')
export function tellAppSpeak(m: { id: number; text: string; rate: number; lang: string }): boolean {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'speak', ...m }); return true } catch { return false }
}
export function tellAppStopSpeaking() {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'stopSpeaking' }) } catch { /* not in the app */ }
}

/** Native push needs an entitled iOS or Firebase-enabled Android build. Tokens never cross this bridge. */
export function appNativePush(): boolean {
  return (window as Window & { kinwallNative?: { nativePush?: boolean } }).kinwallNative?.nativePush === true
}
export function appPushReady(): boolean {
  return (window as Window & { kinwallNative?: { pushReady?: boolean } }).kinwallNative?.pushReady === true
}
/** Why the app's push stayed off (kinwall-mobile's PushProblem), or null: older apps don't say. */
export function appPushProblem(): 'address' | 'device' | 'server' | null {
  const p = (window as Window & { kinwallNative?: { pushProblem?: unknown } }).kinwallNative?.pushProblem
  return p === 'address' || p === 'device' || p === 'server' ? p : null
}
export function setAppPushEnabled(on: boolean) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'nativePush', on })
}

/** Event schedules are personal. New shells schedule Android alarms and register iPhone pushes. */
export function tellAppEventActivities(schedule:{enabled:boolean;plans:import('../../server/src/event-activity-plan.ts').EventActivity[]}) {
 const w=window as Window & {webkit?:{messageHandlers?:{kinwall?:{postMessage:(m:unknown)=>void}}}}
 try {w.webkit?.messageHandlers?.kinwall?.postMessage({type:'eventActivities',schedule})}catch{/* outside the app */}
}

export function appEventActivitiesSupported():boolean {
 return typeof window !== 'undefined' && (window as Window & {kinwallNative?:{eventActivitiesSupported?:boolean}}).kinwallNative?.eventActivitiesSupported === true
}

/** Local reminder preference advertised by current shells; older shells cannot change it. */
export function appChoreNudgeAnyone(): boolean | null {
  const value = (window as Window & { kinwallNative?: { choreNudgeAnyone?: unknown } }).kinwallNative?.choreNudgeAnyone
  return typeof value === 'boolean' ? value : null
}
export function setAppChoreNudgeAnyone(on: boolean) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'choreNudgeAnyone', on })
}

/** An app that prints the page it shows (kinwallNative.print); WebViews ignore window.print(). */
export function appCanPrint(): boolean {
  return inNativeApp() && (window as Window & { kinwallNative?: { print?: unknown } }).kinwallNative?.print === true
}

/** Asks the app to print this page as it looks now (print styles applied). */
export function printInApp(title: string) {
  const w = window as Window & { webkit?: { messageHandlers?: { kinwall?: { postMessage: (m: unknown) => void } } } }
  try { w.webkit?.messageHandlers?.kinwall?.postMessage({ type: 'print', title }) } catch { /* app unavailable */ }
}
