import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkAnswer, mealLinkStep } from '../src/mealLink.ts'
import { ApiError } from '../src/apiError.ts'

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

test('linkAnswer: only a 404 means gone; other failures may still be there', () => {
  assert.equal(linkAnswer(true), 'use')
  assert.equal(linkAnswer(true, new ApiError(404, 'meal not found')), 'gone')
  assert.equal(linkAnswer(true, new ApiError(500, 'server error')), 'failed')
  assert.equal(linkAnswer(true, new ApiError(0, 'offline')), 'failed') // no connection
  assert.equal(linkAnswer(true, new ApiError(408, 'timed out')), 'failed')
  assert.equal(linkAnswer(true, new TypeError('Failed to fetch')), 'failed')
})

test('linkAnswer: a slow answer for an older link is ignored', () => {
  assert.equal(linkAnswer(false), 'ignore')
  assert.equal(linkAnswer(false, new ApiError(404, 'meal not found')), 'ignore')
  assert.equal(linkAnswer(false, new ApiError(500, 'server error')), 'ignore')
})
