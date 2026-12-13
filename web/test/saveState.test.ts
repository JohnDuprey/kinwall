// node --test test/ (npm test). The save pill's state (api.ts useSaveState, App.tsx SaveIndicator).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FAILED_MS, SAVED_MS, saveState, saveStateChangesIn } from '../src/saveState.ts'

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
