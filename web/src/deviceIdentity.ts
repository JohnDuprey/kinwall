import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import type { Me } from './types.ts'

/** Keep identity together. Failures retry with backoff; a known identity needs only the app's
 * normal data refresh and reconnect/visibility events, not a second perpetual poll. */
export function useDeviceIdentity(enabled: boolean) {
  const [me, setMe] = useState<Me | null>(null)
  const refreshRef = useRef(() => {})
  const refresh = useCallback(() => refreshRef.current(), [])
  useEffect(() => {
    if (!enabled) { setMe(null); return }
    let live = true
    let pending = false
    let refreshAgain = false
    let queued = false
    let delay = 30_000
    let retry: ReturnType<typeof setTimeout> | undefined
    const request = async () => {
      queued = false
      if (!live || pending) return
      pending = true
      try {
        const value = await api.meStrict(true)
        if (live) { setMe(value); delay = 30_000 }
      } catch {
        // Keep the known owner, but retry failed reads even if navigator.onLine stayed true.
        if (live) {
          retry = setTimeout(() => { queued = true; queueMicrotask(request) }, delay)
          delay = Math.min(delay * 2, 5 * 60_000)
        }
      }
      finally {
        pending = false
        if (live && refreshAgain) { refreshAgain = false; schedule() }
      }
    }
    const schedule = () => {
      if (!live) return
      if (pending) { refreshAgain = true; return }
      if (queued) return
      clearTimeout(retry)
      queued = true
      // A data poll can also freshen cached settings/members a moment later. Include those
      // reloadCore calls in the same burst, then share the request while it is in flight.
      retry = setTimeout(request, 200)
    }
    refreshRef.current = schedule
    const visible = () => { if (document.visibilityState === 'visible') schedule() }
    queued = true
    queueMicrotask(request) // startup needs no delay; StrictMode's discarded mount sends nothing
    window.addEventListener('online', schedule)
    document.addEventListener('visibilitychange', visible)
    return () => {
      live = false
      refreshRef.current = () => {}
      clearTimeout(retry)
      window.removeEventListener('online', schedule)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled])
  return { me, refresh }
}
