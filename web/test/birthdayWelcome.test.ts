import { test } from 'node:test'
import assert from 'node:assert/strict'
import { birthdayToday, welcomeMemberId } from '../src/birthdayWelcome.ts'

test('birthday: yearless, full dates, no birthday and leap-day convention', () => {
  assert.equal(birthdayToday('--12-02', '2026-12-02'), true)
  assert.equal(birthdayToday('1988-12-02', '2026-12-02'), true)
  assert.equal(birthdayToday(null, '2026-12-02'), false)
  assert.equal(birthdayToday('--12-03', '2026-12-02'), false)
  assert.equal(birthdayToday('--02-29', '2027-02-28'), true)
  assert.equal(birthdayToday('--02-29', '2028-02-28'), false)
  assert.equal(birthdayToday('--02-29', '2028-02-29'), true)
})

test('personal devices greet their owner, shared devices wait until their day is opened', () => {
  assert.equal(welcomeMemberId('m1', null), 'm1')
  assert.equal(welcomeMemberId('m1', 'm3'), 'm1')
  assert.equal(welcomeMemberId(null, null), null)
  assert.equal(welcomeMemberId(null, 'm3'), 'm3')
})
