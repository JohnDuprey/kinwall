import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveDeadline, SaveTimeout, hasSaveDeadline } from '../src/saveDeadline.ts'

test('save deadline includes a frozen response body, aborts and never retries', async () => {
  let calls = 0
  let signal: AbortSignal | undefined
  await assert.rejects(saveDeadline(async s => {
    calls++
    signal = s
    await new Promise(() => {})
  }, undefined, 5), SaveTimeout)
  assert.equal(calls, 1)
  assert.equal(signal?.aborted, true)
})

test('ordinary saves have a deadline; reads, uploads, imports, AI and streams do not', () => {
  assert.equal(hasSaveDeadline('api/notes', { method: 'POST', body: '{}' }), true)
  assert.equal(hasSaveDeadline('api/settings', { method: 'PATCH' }), true)
  for (const path of ['api/outing-feeds', 'api/outing-feeds/feed', 'api/library', 'api/import', 'api/contacts/import', 'api/recipes/import-url', 'api/restaurants/parse-menu', 'api/ai/chat', 'api/calendars/a/sync', 'api/outing-feeds/a/refresh']) {
    assert.equal(hasSaveDeadline(path, { method: 'POST' }), false, path)
  }
  assert.equal(hasSaveDeadline('api/outing-feeds/feed', { method: 'PATCH', body: JSON.stringify({ url: 'https://example.com/calendar.ics' }) }), false)
  assert.equal(hasSaveDeadline('api/notes', {}), false)
  assert.equal(hasSaveDeadline('api/photos', { method: 'POST', body: new Blob(['image']) }), false)
})

test('a completed save and caller cancellation clear the deadline', async () => {
  assert.equal(await saveDeadline(async () => 'saved', undefined, 20), 'saved')
  const controller = new AbortController()
  const saving = saveDeadline(async () => new Promise(() => {}), controller.signal, 100)
  controller.abort()
  await assert.rejects(saving, e => e instanceof DOMException && e.name === 'AbortError')
})
