// node --test test/ (npm test). The Board's Today's meals: the meal that's on now or next leads; ones that are over fold away.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { todaysMealOrder } from '../src/meal-date.ts'
import type { MealSlot, MealStatus } from '../src/meal-types.ts'

const times = { breakfast: '07:30', lunch: '12:00', dinner: '18:00', snack: '15:00' }
const meal = (slot: MealSlot, status: MealStatus = 'planned', plannedTime: string | null = null) => ({ id: slot, slot, status, plannedTime })
const day = [meal('dinner'), meal('snack'), meal('lunch'), meal('breakfast')]
const at = (h: number, m = 0) => h * 60 + m
const ids = (o: { shown: { id: string }[]; earlier: { id: string }[] }) => ({ shown: o.shown.map(m => m.id), earlier: o.earlier.map(m => m.id) })

test('todaysMealOrder: morning shows the whole day in order', () => {
  assert.deepEqual(ids(todaysMealOrder(day, times, at(6))), { shown: ['breakfast', 'lunch', 'snack', 'dinner'], earlier: [] })
  // Breakfast that's still on (until 10:00) stays first.
  assert.deepEqual(ids(todaysMealOrder(day, times, at(8))), { shown: ['breakfast', 'lunch', 'snack', 'dinner'], earlier: [] })
})

test('todaysMealOrder: afternoon folds breakfast and a cooked lunch away', () => {
  assert.deepEqual(ids(todaysMealOrder(day, times, at(13))), { shown: ['lunch', 'snack', 'dinner'], earlier: ['breakfast'] })
  const cooked = [meal('breakfast'), meal('lunch', 'prepared'), meal('dinner')]
  assert.deepEqual(ids(todaysMealOrder(cooked, times, at(12, 30))), { shown: ['dinner'], earlier: ['breakfast', 'lunch'] })
})

test('todaysMealOrder: at 5 PM dinner leads (the 3:00 snack is over)', () => {
  assert.deepEqual(ids(todaysMealOrder(day, times, at(17, 3))), { shown: ['dinner'], earlier: ['breakfast', 'lunch', 'snack'] })
  // A meal's own time wins over the slot's usual one.
  const late = [meal('breakfast'), meal('lunch', 'planned', '15:30')]
  assert.deepEqual(ids(todaysMealOrder(late, times, at(17, 3))), { shown: ['lunch'], earlier: ['breakfast'] })
})

test('todaysMealOrder: after dinner everything is earlier', () => {
  assert.deepEqual(ids(todaysMealOrder(day, times, at(21))), { shown: [], earlier: ['breakfast', 'lunch', 'snack', 'dinner'] })
  assert.deepEqual(ids(todaysMealOrder([meal('dinner', 'prepared')], times, at(18, 45))), { shown: [], earlier: ['dinner'] })
})
