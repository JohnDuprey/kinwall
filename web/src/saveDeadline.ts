import { isSave } from './saveState.ts'

export const SAVE_TIMEOUT_MS = 30_000
export class SaveTimeout extends Error {}

/** Slow operations own their lifetimes. Ordinary JSON saves get a bounded wait. */
export function hasSaveDeadline(path: string, init: RequestInit): boolean {
  return isSave(init.method, path.split('?')[0]) &&
    !(init.method === 'POST' && path.split('?')[0] === 'api/library') &&
    !(/^(POST|PATCH)$/.test(init.method ?? '') && /^api\/outing-feeds(?:\/[^/]+)?$/.test(path.split('?')[0])) &&
    (init.body == null || typeof init.body === 'string') &&
    !/(?:^|\/)(?:import[^/]*|parse[^/]*|ai|stream|sync|refresh|connect|details|link-preview)(?:\/|$)/.test(path.split('?')[0])
}

/** Covers headers AND the response body. Reject even if a transport ignores abort. Never resends. */
export async function saveDeadline<T>(run: (signal: AbortSignal) => Promise<T>, caller?: AbortSignal | null, ms = SAVE_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: () => void = () => {}
  const stopped = new Promise<never>((_resolve, reject) => {
    cancel = () => { reject(caller?.reason ?? new DOMException('Aborted', 'AbortError')); controller.abort(caller?.reason) }
    timer = setTimeout(() => { reject(new SaveTimeout()); controller.abort() }, ms)
    if (caller?.aborted) cancel()
    else caller?.addEventListener('abort', cancel, { once: true })
  })
  try { return await Promise.race([stopped, run(controller.signal)]) }
  finally { clearTimeout(timer); caller?.removeEventListener('abort', cancel) }
}
