// node --test test/ (npm test). The save pill's state (api.ts useSaveState, App.tsx SaveIndicator).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FAILED_MS, SAVED_MS, STILL_MS, isSave, saveState, saveStateChangesIn } from '../src/saveState.ts'

const at = 1_000_000

test('saveState: nothing saved yet is idle', () => {
  assert.equal(saveState({ inFlight: 0, savedAt: 0, failedAt: 0, now: at }), 'idle')
})

test('saveState: saving while any change is on its way, even after a failure', () => {
  assert.equal(saveState({ inFlight: 1, savedAt: 0, failedAt: 0, now: at }), 'saving')
  assert.equal(saveState({ inFlight: 2, savedAt: 0, failedAt: at - 10, now: at }), 'saving')
})

test('saveState: saved for a moment after a successful save, then idle', () => {
  assert.equal(saveState({ inFlight: 0, savedAt: at, failedAt: 0, now: at + SAVED_MS - 1 }), 'saved')
  assert.equal(saveState({ inFlight: 0, savedAt: at, failedAt: 0, now: at + SAVED_MS }), 'idle')
})

test('saveState: a failed save says so, longer than "Saved", then goes', () => {
  assert.ok(FAILED_MS > SAVED_MS, 'there is time to read it')
  assert.equal(saveState({ inFlight: 0, savedAt: 0, failedAt: at, now: at + FAILED_MS - 1 }), 'failed')
  assert.equal(saveState({ inFlight: 0, savedAt: 0, failedAt: at, now: at + FAILED_MS }), 'idle')
})

test('saveState: the next successful save clears a failure', () => {
  assert.equal(saveState({ inFlight: 0, savedAt: at + 100, failedAt: at, now: at + 200 }), 'saved')
  assert.equal(saveState({ inFlight: 0, savedAt: at + 100, failedAt: at, now: at + 100 + SAVED_MS }), 'idle', 'and the failure does not come back')
})

test('saveState: a failure after a success is the one shown', () => {
  assert.equal(saveState({ inFlight: 0, savedAt: at, failedAt: at + 100, now: at + 200 }), 'failed')
})

test('saveStateChangesIn: when the pill next needs drawing again', () => {
  assert.equal(saveStateChangesIn({ inFlight: 0, savedAt: at, failedAt: 0, now: at + 500 }), SAVED_MS - 500)
  assert.equal(saveStateChangesIn({ inFlight: 0, savedAt: 0, failedAt: at, now: at + 500 }), FAILED_MS - 500)
  assert.equal(saveStateChangesIn({ inFlight: 1, savedAt: at, failedAt: 0, now: at }), null, 'saving ends with the save itself')
  assert.equal(saveStateChangesIn({ inFlight: 0, savedAt: at, failedAt: 0, now: at + SAVED_MS }), null, 'already idle')
  assert.equal(saveStateChangesIn({ inFlight: 0, savedAt: 0, failedAt: 0, now: at }), null)
})

test('isSave: changes the family makes are saves', () => {
  assert.equal(isSave('POST', 'api/lists/abc/items'), true)
  assert.equal(isSave('PATCH', 'api/settings'), true)
  assert.equal(isSave('PUT', 'api/quiet-pin'), true, 'setting the night PIN')
  assert.equal(isSave('DELETE', 'api/passkeys/abc'), true)
  assert.equal(isSave('POST', 'api/passkeys/register/verify'), true, 'adding a passkey')
})

test('isSave: reads are not', () => {
  assert.equal(isSave(undefined, 'api/lists'), false)
  assert.equal(isSave('GET', 'api/lists'), false)
})

test('isSave: background writes nobody asked for are not, so opening something never says "Saved"', () => {
  assert.equal(isSave('POST', 'api/trips/abc/village/read'), false, 'reading a shared trip’s messages')
  assert.equal(isSave('POST', 'api/events/abc/village/read'), false, 'reading a shared event’s messages')
  assert.equal(isSave('POST', 'api/tasks/links/abc/sync'), false, 'pulling a synced list on open')
  assert.equal(isSave('POST', 'api/trips/abc/village/comments'), true, 'writing a message still is')
  assert.equal(isSave('POST', 'api/events/abc/village/comments'), true)
})

test('isSave: sign-in steps, code and PIN checks, and previews are not, so a typo never says "Not saved"', () => {
  for (const path of [
    'api/quiet-pin/verify',
    'api/recovery/login',
    'api/passkeys/login/options',
    'api/passkeys/login/verify',
    'api/passkeys/register/options',
    'api/passkeys/register-token',
    'api/sessions/logout',
    'api/setup/claim',
    'api/pair',
    'api/pair/poll',
    'api/pair/approve',
    'api/oauth/google/start',
    'api/tasks/accounts/microsoft/start',
    'api/push/test/abc',
    'api/recipes/import-url',
    'api/recipes/parse-text',
    'api/restaurants/parse-menu',
    'api/restaurants/details',
    'api/trips/link-preview',
    'api/trips/abc/date-change/preview',
    'api/away/preview',
    'api/contacts/import/preview',
  ]) assert.equal(isSave('POST', path), false, path)
})

test('saveState: a save that takes long says it is still trying (a frozen server), and only changes the words', () => {
  assert.equal(saveState({ inFlight: 1, savedAt: 0, failedAt: 0, now: at + STILL_MS - 1, since: at }), 'saving')
  assert.equal(saveState({ inFlight: 1, savedAt: 0, failedAt: 0, now: at + STILL_MS, since: at }), 'still')
  assert.equal(saveStateChangesIn({ inFlight: 1, savedAt: 0, failedAt: 0, now: at + 1000, since: at }), STILL_MS - 1000, 'the pill updates itself when it gets there')
  assert.equal(saveStateChangesIn({ inFlight: 1, savedAt: 0, failedAt: 0, now: at + STILL_MS, since: at }), null)
  assert.equal(saveState({ inFlight: 0, savedAt: at + STILL_MS + 5, failedAt: 0, now: at + STILL_MS + 10, since: at }), 'saved', 'it ends when the save does')
})

test('a timed-out save clears the spinner and says its outcome is uncertain', () => {
  const times = { inFlight: 0, savedAt: at - 1, failedAt: 0, uncertainAt: at, now: at }
  assert.equal(saveState(times), 'uncertain')
  assert.equal(saveStateChangesIn(times), FAILED_MS)
  assert.equal(saveState({ ...times, now: at + FAILED_MS }), 'idle')
  assert.equal(saveState({ ...times, savedAt: at + 1, now: at + 1 }), 'saved')
})
