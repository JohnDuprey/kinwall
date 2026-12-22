// The save pill (App.tsx SaveIndicator, fed by api.ts useSaveState): "Saving…" while any change is
// on its way, then "Saved" for a moment, or "Not saved" for a little longer when the last change
// didn't go through. Pure, so it's tested in test/saveState.test.ts.

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'

export const SAVED_MS = 1500
/** Long enough to read, short enough that a wall isn't left saying it for good. */
export const FAILED_MS = 6000

export interface SaveTimes {
  inFlight: number // changes still on their way
  savedAt: number // the last change that went through (0: none)
  failedAt: number // the last change that didn't (0: none)
  now: number
}

/** Whichever happened last wins: a successful save clears an earlier failure, and the other way round. */
export function saveState({ inFlight, savedAt, failedAt, now }: SaveTimes): SaveState {
  if (inFlight > 0) return 'saving'
  if (failedAt > savedAt) return now - failedAt < FAILED_MS ? 'failed' : 'idle'
  return savedAt && now - savedAt < SAVED_MS ? 'saved' : 'idle'
}

/** Milliseconds until "Saved" or "Not saved" goes on its own; null when nothing will change by itself. */
export function saveStateChangesIn(times: SaveTimes): number | null {
  const state = saveState(times)
  if (state === 'saved') return SAVED_MS - (times.now - times.savedAt)
  if (state === 'failed') return FAILED_MS - (times.now - times.failedAt)
  return null
}

// Requests that change nothing the family made, so they never show as saving: sign-in steps, code
// and PIN checks (a typo isn't a failed save), pairing, starting a sign-in elsewhere, a test
// notification, and previews.
const NOT_SAVES = new RegExp('^api/(' + [
  'quiet-pin/verify',
  'recovery/login',
  'passkeys/(login/(options|verify)|register/options|register-token)',
  'sessions/logout',
  'setup/claim',
  'pair(/poll|/approve)?',
  '(oauth|tasks/accounts)/[^/]+/start',
  'push/test/[^/]+',
  'recipes/(import-url|parse-text)',
  'restaurants/(parse-menu|details)',
  'trips/(link-preview|[^/]+/date-change/preview)',
  'away/preview',
  'contacts/import/preview',
].join('|') + ')$')

/** Whether a request is a change the family made: drives "Saving… / Saved / Not saved". */
export function isSave(method: string | undefined, path: string): boolean {
  return !!method && method !== 'GET' && !NOT_SAVES.test(path)
}
