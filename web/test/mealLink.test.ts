import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mealLinkStep } from '../src/mealLink.ts'

const week = [{ id: 'tacos' }, { id: 'soup' }]

test('mealLinkStep: opens a meal in the loaded week, waits while it loads', () => {
  assert.equal(mealLinkStep(null, week, false), 'none')
  assert.equal(mealLinkStep('tacos', null, false), 'wait')
  assert.equal(mealLinkStep('tacos', week, false), 'open')
  assert.equal(mealLinkStep('tacos', week, true), 'open') // after the jump, it's there
})

test('mealLinkStep: looks a missing meal up once, then lets the link go', () => {
  assert.equal(mealLinkStep('pizza', week, false), 'look')
  assert.equal(mealLinkStep('pizza', week, true), 'drop') // moved on to another week, or still not found
  assert.equal(mealLinkStep('pizza', [], false), 'look')
})
