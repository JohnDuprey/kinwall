import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mealWeekRange } from '../src/meal-date.ts'

test('the current year stays out of the week label', () => {
  assert.equal(mealWeekRange('2026-12-13', '2026-12-19', '2026-12-15'), 'Dec 13 – Dec 19')
})

test('other years and cross-year weeks remain clear', () => {
  assert.equal(mealWeekRange('2025-12-14', '2025-12-20', '2026-12-15'), 'Dec 14 – Dec 20, 2025')
  assert.equal(mealWeekRange('2026-12-27', '2027-01-02', '2026-12-15'), 'Dec 27, 2026 – Jan 2, 2027')
})

test('compact week labels omit years to keep the date beside the arrows', () => {
  assert.equal(mealWeekRange('2026-12-27', '2027-01-02', '2026-12-15', false), 'Dec 27 – Jan 2')
})
