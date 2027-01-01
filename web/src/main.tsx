import './compat.ts' // first: shims for old Safari
import { shellAssetUrls } from './offlineAssets.ts'
import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts/fonts.css'
import './styles.css'
import { IMPORT_CONTACTS_EVENT, markNativeApp, receiveSharedContacts } from './native.ts'
import { resumeShoppingHash } from './trip.ts'
import { hashQuery, withHashParam } from './hashQuery.ts'
import { retryBoot } from './appUpdate.ts'
import { applyScreenScale } from './screenScale.ts'
import { castScreen, screenParam, withoutScreenParam } from './cast.ts'
import { watchKeyboard } from './keyboard.ts'
import { watchIsland } from './safeArea.ts'
import { isLang, setLang, startLang, t } from './i18n.ts'
import { ROUTES } from './shareLink.ts'
import { isOpenStay, isStayLinkPage } from './stayLink.ts'
import { incomingVillageInvite, isVillageInvitePage } from './villageInvite.ts'
// The phone app reads this before opening a shared recipe or handing off a Village invite.
document.documentElement.dataset.routes = ROUTES
markNativeApp()
window.addEventListener('kinwallnative', markNativeApp)
window.addEventListener(IMPORT_CONTACTS_EVENT, e => { receiveSharedContacts((e as CustomEvent).detail) })

// Android / Chrome / Edge offer to install once the page qualifies, often before the App chunk
// has loaded, so keep the event here for Install.tsx's "Install" button.
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  ;(window as Window & { __kinwallInstall?: Event | null }).__kinwallInstall = e
  window.dispatchEvent(new Event('kinwall:install-changed'))
})
window.addEventListener('appinstalled', () => {
  ;(window as Window & { __kinwallInstall?: Event | null }).__kinwallInstall = null
  window.dispatchEvent(new Event('kinwall:install-changed'))
})

// ?screen=cast (a Nest Hub or other Cast smart display, cast.ts) or ?screen=normal: kept in this
// device's own settings with everything else there (its Board layout stays), then out of the address.
const castLink = screenParam(location.search)
if (castLink !== undefined) {
  try {
    const prefs = JSON.parse(localStorage.getItem('kinwall.deviceAppearance') || '{}')
    localStorage.setItem('kinwall.deviceAppearance', JSON.stringify({ ...prefs, cast: castLink }))
  } catch { /* storage blocked: the user agent still decides */ }
  history.replaceState(null, '', withoutScreenParam(location.href))
}

// Not imported from api.ts: that would load the mock data before the demo clock below is in place.
const MOCK = import.meta.env.VITE_MOCK === '1'

// Demo build only: ?theme=dark|light, ?skin=<id>, ?lowstim=1, ?lang=de|en (this device's language), ?view=board|week|day|month|schedule|newscast and ?clean=1
// (no demo bar) preset a fresh copy - for screenshots and shareable links; never in real builds.
if (MOCK) {
  const q = new URLSearchParams(location.search)
  if (location.search) { // not q.size: Safari < 17 lacks URLSearchParams.size
    try {
      const prefs = JSON.parse(localStorage.getItem('kinwall.deviceAppearance') || '{}')
      if (q.get('theme')) prefs.themeMode = q.get('theme')
      if (q.get('skin')) prefs.skin = q.get('skin')
      if (q.get('lowstim')) prefs.lowStim = true
      if (q.get('lang')) { prefs.language = q.get('lang'); localStorage.setItem('kinwall.lastLang', q.get('lang')!) }
      localStorage.setItem('kinwall.deviceAppearance', JSON.stringify(prefs))
      // Board and Newscast are Home's; Day, Week, Month and Schedule open Calendar in that view.
      const view = q.get('view')
      if (view === 'board' || view === 'newscast') sessionStorage.setItem('kinwall.demoView', view)
      else if (view) location.hash = `#/calendar/${view}`
      if (q.get('clean')) sessionStorage.setItem('kinwall.demoClean', '1')
      if (q.get('go')) location.hash = '#' + q.get('go')!.replace(/^#/, '')
    } catch { /* storage blocked: fine */ }
    // ?still=1: no animations or transitions (screenshots). ?now=2026-09-30T15:40: the demo's
    // clock starts there and keeps ticking, so the sample data lands at sensible times of day.
    if (q.get('still')) { const st = document.createElement('style'); st.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }'; document.head.appendChild(st) }
    const at = q.get('now') ? Date.parse(q.get('now')!) : NaN
    if (!Number.isNaN(at)) {
      const RealDate = Date
      const started = RealDate.now()
      const shifted = () => at + (RealDate.now() - started)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const FakeDate: any = function (this: unknown, ...args: unknown[]) {
        if (!new.target) return new RealDate(shifted()).toString()
        return args.length ? new (RealDate as any)(...args) : new RealDate(shifted())
      }
      FakeDate.prototype = RealDate.prototype
      FakeDate.now = shifted
      FakeDate.parse = RealDate.parse
      FakeDate.UTC = RealDate.UTC
      ;(globalThis as any).Date = FakeDate
    }
  }
}

// Until useTheme applies the family's look, paint the last look this device showed (mode and the
// color scheme's colors), else the system's (the default mode is Auto), so a refresh doesn't flash
// the default colors, or light on a dark screen.
try {
  document.documentElement.setAttribute('data-theme', localStorage.getItem('kinwall.lastTheme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const look = localStorage.getItem('kinwall.lastLook')
  if (look) document.documentElement.style.cssText = look
} catch { /* storage blocked: styles.css follows the system */ }

// This device's Screen scale (screenScale.ts) before the first render, so a scaled tablet doesn't
// lay out at 100% first. App re-applies it with the wall-display lock once the key's scope is known.
// A cast screen (cast.ts) is marked now too, so its first layout is already the big one.
let firstPrefs: { screenScale?: number; cast?: boolean } = {}
try { firstPrefs = JSON.parse(localStorage.getItem('kinwall.deviceAppearance') || '{}') ?? {} } catch { /* storage blocked */ }
const castNow = castScreen(firstPrefs.cast ?? castLink, navigator.userAgent)
document.documentElement.toggleAttribute('data-cast', castNow)
applyScreenScale(firstPrefs.screenScale, false, castNow)

if (import.meta.env.DEV) import('./skins.ts').then(({ assertSkinsAA }) => assertSkinsAA())

const publicVillageInvite = isVillageInvitePage(location.hash)
const publicStayLink = isStayLinkPage(location.hash)
const handoffLink = publicStayLink || isOpenStay(location.hash) || publicVillageInvite || incomingVillageInvite(location.hash) !== null

// Reloaded in cooking mode started from a meal on Home: only Meals opens a recipe from a link, so
// the recipe (and cooking mode, its cook param) comes back there.
const cook = handoffLink ? null : hashQuery(location.hash).get('cook')
if (cook && !location.hash.startsWith('#/meals')) history.replaceState(null, '', withHashParam('#/meals', 'cook', cook))

// Relaunched mid-shop (the app or tab was closed in the store): straight back into shopping mode.
const shopHash = handoffLink ? null : resumeShoppingHash(location.hash)
if (shopHash) history.replaceState(null, '', shopHash)

// Keeping the screen awake: see wakeLock.ts (held only for wall screens, the device switch,
// shopping mode and cooking).

// Push notifications need the SW registered before Settings can call pushManager.subscribe().
// Scope '/' (not sw.js's own directory) so it can control the whole app.
// It also keeps the app shell for opening offline: hand it what this page loaded before it was in
// control (the first visit), once things settle.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: new URL('.', document.baseURI).pathname }).catch(() => {})
  window.addEventListener('load', () => setTimeout(() => {
    const deferred = shellAssetUrls(document.querySelector('meta[name="kinwall-offline-assets"]')?.getAttribute('content') ?? null, document.baseURI, import.meta.env.LEGACY)
    const cacheUrls = [...new Set([...performance.getEntriesByType('resource').map(e => e.name), ...deferred])]
    navigator.serviceWorker.ready.then(reg => reg.active?.postMessage({ cacheUrls })).catch(() => {})
  }, 3000))
}

// Never a blank page: if the app's script doesn't load (a dropped connection at launch, a build
// replaced mid-load) or it crashes, reload once for a fresh copy, then offer a Reload button.
const canRetry = () => { try { return retryBoot(sessionStorage) } catch { return false } }
const BootFailed = () => (
  <div className="gate-screen" role="main">
    <div className="state-card">{t("Kinwall didn't load.")} <button type="button" className="btn" onClick={() => location.reload()}>{t('Reload')}</button></div>
  </div>
)
class BootBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: unknown) { console.error(e); if (canRetry()) location.reload() }
  render() { return this.state.failed ? <BootFailed /> : this.props.children }
}
watchIsland() // data-island on <html>: which side of an iPhone on its side has the island (safeArea.ts)
watchKeyboard() // data-keyboard and --kbd on <html> while the on-screen keyboard is up (keyboard.ts)
const root = createRoot(document.getElementById('root')!)

// Imported after the demo presets above so the mock's relative sample data sees the shifted clock.
// .then(), not top-level await: the legacy (SystemJS) build for old Safari can't do top-level await.
// The last language shown here loads with the App chunk, so the first paint is already in it (i18n.ts).
const browserLang = navigator.language?.split('-')[0]?.toLowerCase()
const firstLang = startLang((publicVillageInvite || publicStayLink) && isLang(browserLang) ? browserLang : undefined)
Promise.all([import('./App.tsx'), setLang(firstLang).catch(() => {})]).then(([{ default: App }]) => root.render(
  <StrictMode>
    <BootBoundary>
      <App />
    </BootBoundary>
  </StrictMode>,
), (e: unknown) => { console.error(e); if (canRetry()) location.reload(); else root.render(<BootFailed />) })
