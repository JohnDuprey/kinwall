import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultStart, PAPER, starterDays } from '../src/countdown.ts'

test('countdown: the starter calendar is 24 days, 700 points and three gifts', () => {
  const days = starterDays()
  assert.equal(days.length, 24)
  assert.equal(days.reduce((s, d) => s + (d.points ?? 0), 0), 700)
  assert.equal(days.filter(d => d.kind === 'gift').length, 3)
})

test('countdown: a new countdown starts December 1st, next year after the 24th', () => {
  assert.equal(defaultStart('2026-11-30'), '2026-12-01')
  assert.equal(defaultStart('2026-12-24'), '2026-12-01')
  assert.equal(defaultStart('2026-12-25'), '2027-12-01')
})

test('countdown: each torn half of the paper reaches the bottom edge (no notch)', () => {
  assert.match(PAPER.bl, /L1(05|11) 230 L48 230/)
  assert.match(PAPER.br, / 174 230 L1(05|11) 230/)
  for (const d of Object.values(PAPER)) assert.ok(d.endsWith('Z'))
})
