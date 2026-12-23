// Together goal and personal best wording (src/together.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bestLine, goalLine, goalPercent } from '../src/together.ts'

test('together goal: talks about the family, never who', () => {
  const g = { chores: 30, reward: null, done: 23, met: false, streak: 0 }
  assert.equal(goalLine(g), '7 more chores to go')
  assert.equal(goalLine({ ...g, done: 29 }), '1 more chore to go')
  assert.equal(goalLine({ ...g, done: 31, met: true }), 'We did it!')
  assert.equal(goalPercent(g), 77)
  assert.equal(goalPercent({ ...g, done: 45 }), 100)
})

test('personal best: only against themselves, never "worse"', () => {
  assert.equal(bestLine({ thisWeek: 4, best: 0 }), null, 'no best yet: nothing to say')
  assert.equal(bestLine({ thisWeek: 4, best: 12 }), 'Best week: 12')
  assert.equal(bestLine({ thisWeek: 13, best: 12 }), 'New best!')
  assert.equal(bestLine({ thisWeek: 12, best: 12 }), 'Best week: 12')
})
