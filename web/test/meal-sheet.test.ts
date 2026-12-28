// node --test test/ (npm test). Which sheet a tapped planned meal opens: its recipe, or the meal's details.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STATUS_LABEL, collectsOrders, isOrderNight, mealEventStatus, mealRecipe, statusLabel } from '../src/meal-date.ts'

test('mealRecipe: a recipe meal opens its recipe from the library; anything else opens the meal sheet', () => {
  const tacos = { id: 'r1', name: 'Tacos' }
  const library = [tacos, { id: 'r2', name: 'Soup' }]
  assert.equal(mealRecipe({ mealKind: 'recipe', recipeId: 'r1' }, library), tacos)
  assert.equal(mealRecipe({ mealKind: 'dining_out', recipeId: null }, library), undefined)
  assert.equal(mealRecipe({ mealKind: 'simple', recipeId: 'r1' }, library), undefined) // a leftover id on a simple meal
  assert.equal(mealRecipe({ mealKind: 'recipe', recipeId: 'gone' }, library), undefined) // deleted recipe: the meal keeps its snapshot
  assert.equal(mealRecipe({ mealKind: 'recipe', recipeId: 'r1' }, []), undefined)
})

test('isOrderNight: eating out from a binder restaurant opens the order view', () => {
  assert.equal(isOrderNight({ mealKind: 'dining_out', restaurantId: 'r1' }), true)
  assert.equal(isOrderNight({ mealKind: 'dining_out', restaurantId: null }), false) // "somewhere else": the meal sheet
  assert.equal(isOrderNight({ mealKind: 'recipe', restaurantId: 'r1' }), false)
})

test('collectsOrders: eating there waits for orders only once someone orders ahead or it is ordered', () => {
  const night = { mealKind: 'dining_out' as const, restaurantId: 'r1', status: 'planned' as const, orderCount: 0 }
  assert.equal(collectsOrders({ ...night, orderType: 'dine_in' }), false) // ordering at the table: nobody's chased
  assert.equal(collectsOrders({ ...night, orderType: 'dine_in', orderCount: 1 }), true) // someone ordered ahead: as before
  assert.equal(collectsOrders({ ...night, orderType: 'dine_in', status: 'prepared' }), true) // already marked ordered
  assert.equal(collectsOrders({ ...night, orderType: 'pickup' }), true)
  assert.equal(collectsOrders({ ...night, orderType: 'delivery' }), true)
  assert.equal(collectsOrders({ ...night, orderType: null }), true) // how isn't set: as before
  assert.equal(collectsOrders(night), true)
  assert.equal(collectsOrders({ ...night, orderType: 'pickup', restaurantId: null }), false) // not an order night
  assert.equal(collectsOrders({ ...night, mealKind: 'recipe' }), false)
  // A full meal counts its orders with something in them; an order that's only a note isn't one.
  const order = (items: unknown[]) => ({ memberId: 'm1', items, note: 'Thinking', updatedAt: '' })
  assert.equal(collectsOrders({ ...night, orderCount: undefined, orderType: 'dine_in', orders: [order([])] }), false)
  assert.equal(collectsOrders({ ...night, orderCount: undefined, orderType: 'dine_in', orders: [order([{ name: 'Dumplings' }])] }), true)
})

test('statusLabel: plain words for what the family did; the API values stay', () => {
  assert.equal(statusLabel({ status: 'planned', mealKind: 'recipe' }), 'Planned')
  assert.equal(statusLabel({ status: 'prepared', mealKind: 'recipe' }), 'Cooked')
  assert.equal(statusLabel({ status: 'prepared', mealKind: 'freeform' }), 'Cooked')
  assert.equal(statusLabel({ status: 'prepared', mealKind: 'dining_out' }), 'Ordered')
  assert.deepEqual(Object.keys(STATUS_LABEL), ['planned', 'prepared'])
})

test('mealEventStatus: what a meal event says on the calendar', () => {
  const meal = { status: 'planned' as const, mealKind: 'recipe' as const, restaurantId: null, eaterCount: 4, orderCount: 0 }
  assert.deepEqual(mealEventStatus(meal), { done: false, text: 'Planned', compact: '🍽️' })
  assert.deepEqual(mealEventStatus({ ...meal, status: 'prepared' }), { done: true, text: '✓ Cooked', compact: '🍽️✓' })
  const pizza = { ...meal, mealKind: 'dining_out' as const, restaurantId: 'r1', orderCount: 3 }
  assert.deepEqual(mealEventStatus(pizza), { done: false, text: '3 of 4 orders in', compact: '🍽️' })
  assert.equal(mealEventStatus({ ...pizza, eaterCount: 0, orderCount: 1 }).text, '1 order in')
  assert.deepEqual(mealEventStatus({ ...pizza, status: 'prepared' }), { done: true, text: '✓ Ordered', compact: '🍽️✓' })
  assert.equal(mealEventStatus({ ...pizza, restaurantId: null }).text, 'Planned') // eating out somewhere else: no orders to count
  const there = { ...pizza, orderType: 'dine_in' as const, orderCount: 0 }
  assert.deepEqual(mealEventStatus(there), { done: false, text: 'Eating there', compact: '🍽️' }) // not "0 of 4 orders in", past or not
  assert.equal(mealEventStatus({ ...there, orderCount: 1 }).text, '1 of 4 orders in')
  assert.equal(mealEventStatus({ ...there, status: 'prepared' }).text, '✓ Ordered')
  assert.equal(mealEventStatus({ ...pizza, orderType: 'pickup', orderCount: 0 }).text, '0 of 4 orders in')
})

test('planDay: Plan meal starts today in this week, else on the week shown', async () => {
  const { planDay } = await import('../src/meal-date.ts')
  assert.equal(planDay('2026-11-14', '2026-11-08', '2026-11-14'), '2026-11-14') // this week: today
  assert.equal(planDay('2026-11-14', '2026-11-15', '2026-11-21'), '2026-11-15') // another week: its first day
})

test("hasRecipePhoto: the Board asks for a meal's photo only when its recipe has one (no 404 on every load)", async () => {
  const { hasRecipePhoto } = await import('../src/meal-date.ts')
  assert.equal(hasRecipePhoto({ mealKind: 'recipe', recipeId: 'r1', recipePhoto: true }), true)
  assert.equal(hasRecipePhoto({ mealKind: 'recipe', recipeId: 'r2', recipePhoto: false }), false)
  assert.equal(hasRecipePhoto({ mealKind: 'recipe', recipeId: 'r3' }), false, 'an older server that does not say')
  assert.equal(hasRecipePhoto({ mealKind: 'freeform', recipeId: null, recipePhoto: false }), false)
})
