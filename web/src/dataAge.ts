// How old the data on screen is while the server can't be reached: "Last updated 2:15 PM" by the
// offline icon (App.tsx OfflineIcon), so a wall left offline for hours says so. api.ts tells it when
// the server last answered and which kept copies (outbox.ts cacheEntry) screens were drawn from.
// Pure, so it's tested in test/dataAge.test.ts.
import { t } from './i18n.ts'
import { whenLabel } from './addedBy.ts'

export function dataAge() {
  let reachedAt = 0 // the server's last answer (this page load)
  let oldestShown = 0 // the oldest kept copy a screen has shown since then

  return {
    /** The server answered: what's read from now on is current. */
    reached(at: number) { reachedAt = at; oldestShown = 0 },
    /** A screen was drawn from a copy kept at `at` (unknown for older copies: ignored). */
    shown(at: number | undefined) { if (at && (!oldestShown || at < oldestShown)) oldestShown = at },
    /** The oldest data that may be on screen, or null when nothing says. */
    lastUpdated(): number | null {
      const known = [reachedAt, oldestShown].filter(x => x > 0)
      return known.length ? Math.min(...known) : null
    },
  }
}

/** "Last updated 2:15 PM" (or "Tue 10:05 PM", "Sep 3, 8:00 AM"), or null when it isn't known. */
export function lastUpdatedText(at: number | null, now = new Date()): string | null {
  return at ? t('Last updated {when}', { when: whenLabel(new Date(at).toISOString(), now) }) : null
}

/** The toast to keep once the connection is back: not the "You're offline" one (`offlineText`, api.ts
 * OFFLINE_MESSAGE as shown), which would otherwise stay up until the next save. */
export const toastOnceOnline = <T extends { msg: string }>(toast: T | null, offlineText: string): T | null => (toast?.msg === offlineText ? null : toast)
