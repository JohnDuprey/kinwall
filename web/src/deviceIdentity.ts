import { useEffect, useState } from 'react'
import { api } from './api.ts'
import type { Me } from './types.ts'

/** Keep identity together: an offline start stays unknown until a request succeeds. */
export function useDeviceIdentity(enabled: boolean, revision = 0) {
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    if (!enabled) { setMe(null); return }
    let live = true
    let pending = false
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const value = await api.meStrict()
        if (live) setMe(value)
      } catch { /* Keep the last known identity; retry even if navigator.onLine stayed true. */ }
      finally { pending = false }
    }
    const visible = () => { if (document.visibilityState === 'visible') void refresh() }
    void refresh()
    const timer = setInterval(refresh, 30_000)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled, revision])
  return me
}
