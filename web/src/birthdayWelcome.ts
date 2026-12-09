import { ApiError } from './apiError.ts'

/** Match the snapshot's Feb 29 convention, using the household's date. */
export function birthdayToday(birthday: string | null, today: string): boolean {
  if (!birthday) return false
  const year = Number(today.slice(0, 4))
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const md = birthday.slice(-5)
  return today.slice(5) === (md === '02-29' && !leap ? '02-28' : md)
}

/** Whose welcome this device may show: its owner's (any access), or on a shared everyday-access
 * screen whoever's day is opened. A parent's full-access device without an owner greets no one,
 * so opening a kid's day there leaves the welcome for the kid. The server enforces the same rule. */
export const welcomeMemberId = (owner: string | null, openedDay: string | null, parentDevice: boolean): string | null =>
  owner ?? (parentDevice ? null : openedDay)

/** One sign-in on one server (the API address and key), as a short one-way hash, so nothing the
 * welcome remembers carries over to another key, a re-paired device or another server. */
export function welcomeScope(identity: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ identity.length
  for (let i = 0; i < identity.length; i++) {
    a = Math.imul(a ^ identity.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ identity.charCodeAt(i), 0x5bd1e995)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

export type Welcome = { scope: string; id: string; date: string; message: string | null }
type Claim = { show: boolean; date: string; message: string | null }
type Store = Pick<Storage, 'getItem' | 'setItem'>
export type WelcomeDeps = {
  claim: (id: string) => Promise<Claim>
  dismiss: (id: string, date: string) => Promise<unknown>
  /** The current sign-in's scope (welcomeScope), read when a request is sent: claim and dismiss go with that sign-in's key. */
  scope: () => string
  storage?: Store | null
}

// Module-level, so a shown welcome outlives its component: the app shell remounts when the language
// changes, and a day sheet can close while the claim is in flight. Keyed by sign-in, member and day.
const showing = new Map<string, Welcome>()
const pending = new Map<string, Promise<Claim>>()
const DISMISSED = 'kinwall.birthdayWelcomeDismissed:'

const store = (deps: WelcomeDeps): Store | null => {
  if (deps.storage !== undefined) return deps.storage
  try { return globalThis.localStorage ?? null } catch { return null }
}
function dismissedHere(deps: WelcomeDeps, scope: string, id: string): { date: string; acked: boolean } | null {
  try { return JSON.parse(store(deps)?.getItem(`${DISMISSED}${scope}:${id}`) ?? 'null') } catch { return null }
}
function remember(deps: WelcomeDeps, w: Welcome, acked: boolean) {
  try { store(deps)?.setItem(`${DISMISSED}${w.scope}:${w.id}`, JSON.stringify({ date: w.date, acked })) } catch { /* private mode: the server still remembers once it hears */ }
}
async function acknowledge(deps: WelcomeDeps, w: Welcome) {
  if (deps.scope() !== w.scope) return // signed in differently since: only that sign-in's key may tell the server
  try { await deps.dismiss(w.id, w.date); remember(deps, w, true) } catch { /* tried again on the next check */ }
}

/** The welcome being shown for this member today on the current sign-in, if any. */
export const shownWelcome = (deps: WelcomeDeps, id: string, date: string): Welcome | null => showing.get(`${deps.scope()}:${id}:${date}`) ?? null

/** What the component remembers as settled: this sign-in, member and day. */
export const checkedKey = (deps: WelcomeDeps, id: string, date: string) => `${deps.scope()}:${id}:${date}`

/** Whether the component should call checkWelcome now: not yet settled for this sign-in, member and
 * day, or dismissed on this device without the server having heard yet. */
export function needsCheck(deps: WelcomeDeps, id: string, today: string, checked: string): boolean {
  if (checked !== checkedKey(deps, id, today)) return true
  const local = dismissedHere(deps, deps.scope(), id)
  return local?.date === today && !local.acked
}

/** Ask whether to show `id`'s welcome on `today`. A welcome: show it. null: nothing to show today.
 * undefined: ask again later (offline, or the server's day isn't this device's yet). The server
 * gives this device its claim again until it is dismissed, so a lost response or a closed sheet
 * only delays it. Everything is kept under the sign-in that asked, so a late answer never shows
 * for another key. */
export async function checkWelcome(id: string, today: string, deps: WelcomeDeps): Promise<Welcome | null | undefined> {
  const scope = deps.scope()
  const key = `${scope}:${id}:${today}`
  const cached = showing.get(key)
  if (cached) return cached
  const local = dismissedHere(deps, scope, id)
  if (local?.date === today) {
    if (!local.acked) await acknowledge(deps, { scope, id, date: today, message: null })
    return null
  }
  let request = pending.get(key)
  if (!request) {
    request = deps.claim(id).finally(() => pending.delete(key))
    pending.set(key, request)
  }
  let result: Claim
  try { result = await request } catch (e) { return e instanceof ApiError && e.status === 403 ? null : undefined }
  if (result.date !== today) return undefined
  if (!result.show || dismissedHere(deps, scope, id)?.date === today) return null
  const welcome = showing.get(key) ?? { scope, id, date: today, message: result.message }
  showing.set(key, welcome)
  return welcome
}

/** Close it for good: hidden at once, remembered on this device, then told to the server (retried
 * by checkWelcome, see needsCheck, until the server hears). */
export function dismissWelcome(w: Welcome, deps: WelcomeDeps): Promise<void> {
  showing.delete(`${w.scope}:${w.id}:${w.date}`)
  remember(deps, w, false)
  return acknowledge(deps, w)
}
