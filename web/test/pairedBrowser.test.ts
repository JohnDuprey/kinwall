import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rememberPairing, endPairing } from '../src/pairedBrowser.ts'

const store = () => {
  const values = new Map<string, string>()
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) } } as Storage
}
test('only this browser pairing is ended; pasted, replaced and legacy keys stay alone', async () => {
  const storage = store()
  const calls: RequestInit[] = []
  const send: typeof fetch = async (_url, init) => { calls.push(init!); throw new TypeError('offline') }
  await endPairing(storage, 'legacy', 'http://localhost/api/pair/self', send)
  rememberPairing(storage, 'paired', 'proof')
  await endPairing(storage, 'replacement', 'http://localhost/api/pair/self', send)
  rememberPairing(storage, 'paired', 'proof')
  rememberPairing(storage, 'pasted')
  await endPairing(storage, 'pasted', 'http://localhost/api/pair/self', send)
  assert.equal(calls.length, 0)
  rememberPairing(storage, 'paired', 'proof')
  await endPairing(storage, 'paired', 'http://localhost/api/pair/self', send)
  assert.equal(calls.length, 1)
  assert.equal(new Headers(calls[0].headers).get('Authorization'), 'Bearer paired')
  assert.deepEqual(JSON.parse(calls[0].body as string), { unpairToken: 'proof' })
  await endPairing(storage, 'paired', 'http://localhost/api/pair/self', send)
  assert.equal(calls.length, 1, 'local proof is gone even when offline')
})
