// node --test test/ (npm test). What the import summary says was left out of a Kinwall export.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importLeftOut } from '../src/importSummary.ts'

const none = { passkeys: 0, webhooks: 0, familyQuestions: 0, countdownDays: 0, countdownSettings: 0, countdownKept: false, countdownNeedsStart: false }

test('importLeftOut: nothing to say when everything came in (or an older server says nothing)', () => {
  assert.deepEqual(importLeftOut(none), [])
  assert.deepEqual(importLeftOut({ passkeys: 0, webhooks: 0 }), [])
})

test('importLeftOut: says which questions and countdown parts were left out, and what happened to the countdown', () => {
  assert.deepEqual(importLeftOut({ ...none, familyQuestions: 2, countdownDays: 1, countdownSettings: 1 }), [
    "2 questions of the day were left out: they don't fit the rules for questions.",
    "1 countdown day was left out: the countdown can't use it.",
    "1 countdown setting was left out: the countdown can't use it.",
  ])
  // Kept as it was: none of the file's countdown came in, so "N days were left out" would suggest the rest did.
  assert.deepEqual(importLeftOut({ ...none, countdownDays: 3, countdownSettings: 1, countdownKept: true }), [
    'Your holiday countdown was kept as it was, because the one in the file has parts it can’t use.',
  ])
  assert.deepEqual(importLeftOut({ ...none, countdownSettings: 1, countdownNeedsStart: true }), [
    "1 countdown setting was left out: the countdown can't use it.",
    'The holiday countdown came in without its first day, so it’s off. Pick a first day in Rewards to turn it on.',
  ])
})
