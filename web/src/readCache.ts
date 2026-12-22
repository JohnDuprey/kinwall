// In-memory copies of what screens read (api.ts cachedGet), so going back to a screen draws it at
// once instead of waiting on the server. The offline copies in IndexedDB (outbox.ts) are for when
// the network is gone; these are for speed while it's there. Pure, so it's tested in
// test/readCache.test.ts.
//
// A copy read in the last `freshMs` is used as it is. An older one is shown at once and checked
// with the server meanwhile (api.ts says so when the answer differs, and the screen reads again).
// A change made on this device forgets every copy (`changed`), so a screen that reads right after
// saving never shows what was there before. A change made elsewhere (GET /api/rev moved) keeps them
// to show but has every one checked (`unsure`). Nothing older than `maxAgeMs` is shown.

type Entry = { json: string; at: number; sure: boolean }

export type ReadCache = ReturnType<typeof readCache>

export function readCache({ now = Date.now, freshMs = 60_000, maxAgeMs = 10 * 60_000, max = 200 } = {}) {
  const entries = new Map<string, Entry>() // least recently used first
  // Moves on every change, so the answer to a read that started before one can be told apart.
  let generation = 0
  let forgotAt = 0 // the last change made here (or sign-in): reads started before it aren't kept
  let unsureAt = 0 // the last change elsewhere: reads started before it are kept, to be checked

  return {
    /** Where things stand now; pass it to `put` with the answer of a read started now. */
    gen: () => generation,

    /** A copy of `key` to show at once (its own copy: changing it changes nothing kept), when the
     * server sent it (`at`, ms) and whether it still needs checking with the server; null when
     * there is none to show. */
    peek(key: string): { value: unknown; at: number; check: boolean } | null {
      const e = entries.get(key)
      if (!e) return null
      const age = now() - e.at
      entries.delete(key)
      if (age > maxAgeMs) return null
      entries.set(key, e)
      return { value: JSON.parse(e.json), at: e.at, check: !e.sure || age > freshMs }
    },

    /** Keeps the server's answer for `key` from a read started at `gen`. True when it differs from
     * the copy kept before, so a screen drawn from that copy should read again. */
    put(key: string, value: unknown, gen: number): boolean {
      if (gen < forgotAt) return false
      const json = JSON.stringify(value)
      if (json === undefined) return false
      const before = entries.get(key)
      entries.delete(key)
      entries.set(key, { json, at: now(), sure: gen >= unsureAt })
      while (entries.size > max) entries.delete(entries.keys().next().value!)
      return !!before && before.json !== json
    },

    /** Something was saved from this device: forget every copy. */
    changed() { forgotAt = ++generation; entries.clear() },

    /** Something changed on another device: keep the copies to show, but check each one. */
    unsure() {
      unsureAt = ++generation
      for (const e of entries.values()) e.sure = false
    },

    /** Signed in or out: nothing kept for the next household. */
    clear() { forgotAt = ++generation; entries.clear() },
  }
}
