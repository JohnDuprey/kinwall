// Proofs belong to the exact key returned to this browser by pairing, never to pasted keys.
const STORAGE = 'kinwall.browserPairing'
export function rememberPairing(storage: Storage, key: string, token?: string) {
  storage.removeItem(STORAGE)
  if (token) storage.setItem(STORAGE, JSON.stringify({ key, token }))
}
export async function endPairing(storage: Storage, key: string | null, url: string, send = fetch): Promise<void> {
  const raw = storage.getItem(STORAGE)
  storage.removeItem(STORAGE)
  let timer: ReturnType<typeof setTimeout> | undefined
  const controller = new AbortController()
  try {
    const proof = JSON.parse(raw ?? 'null')
    if (!key || proof?.key !== key || !proof?.token) return
    // Local sign-out must finish even when no server can answer.
    await Promise.race([
      new Promise<void>(resolve => { timer = setTimeout(() => { resolve(); controller.abort() }, 2000) }),
      send(url, { method: 'DELETE', headers: { Authorization: ['Bearer', key].join(' '), 'Content-Type': 'application/json' },
        body: JSON.stringify({ unpairToken: proof.token }), signal: controller.signal }),
    ])
  } catch { /* offline or an older server: forget locally regardless */ }
  finally { clearTimeout(timer) }
}
