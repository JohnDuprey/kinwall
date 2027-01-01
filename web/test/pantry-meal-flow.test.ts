import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canActOnPantryFood, canPlanPantryFood, pantryLinkEdit, reviewedPantryFood } from '../src/pantry-meal-flow.ts'

const soup = { id: 'soup', listId: 'kitchen', title: 'Soup', quantity: 'x3', useBy: '2026-12-22', memberId: null, listMemberIds: [] }
const roll = { ...soup, id: 'roll', memberId: 'maya', listMemberIds: ['leo'] }

test('pantry food actions follow the list owner and occasion rules', () => {
  assert.equal(canActOnPantryFood(soup, 'leo'), true)
  assert.equal(canActOnPantryFood(roll, 'leo'), true)
  assert.equal(canActOnPantryFood({ ...roll, occasion: true }, 'leo'), false)
  assert.equal(canActOnPantryFood({ ...roll, occasion: true }, null), true)
  assert.equal(canPlanPantryFood(soup, false), false)
  assert.equal(canPlanPantryFood(soup, true), true) // An expired date does not prevent planning.
  assert.equal(canPlanPantryFood({ ...soup, plannedFor: '2026-12-25' }, true), false)
  assert.equal(canPlanPantryFood({ ...soup, occasion: true }, true), false)
})

test('a meal edit sends only explicit removals while a draft sends its chosen links', () => {
  assert.deepEqual(pantryLinkEdit([soup, roll], undefined), { pantryItemIds: ['soup', 'roll'] })
  assert.deepEqual(pantryLinkEdit([soup], [soup, roll]), { removePantryItemIds: ['roll'] })
  assert.deepEqual(pantryLinkEdit([soup], [soup]), {})
  assert.deepEqual(pantryLinkEdit([], undefined), {})
})

test('review submits only ticked food that this device may change', () => {
  const other = { ...roll, id: 'chips', listMemberIds: [] }
  const review = [soup, roll, other]
  assert.deepEqual(reviewedPantryFood(review, 'leo', new Set(['soup', 'chips'])), [soup])
  assert.deepEqual(reviewedPantryFood(review, 'leo'), [soup, roll])
})

test('the demo can plan food, review a cooked meal and confirm only selected food', async () => {
  const { mock } = await import('../src/mock.ts')
  const { mockMealRequest } = await import('../src/mock-meals.ts')
  const pantry = (await mock.getLists()).find(l => l.purpose === 'pantry' && !l.startsOn)!
  const [a, b] = await mock.addListItems(pantry.id, [{ title: 'Tomato soup' }, { title: 'Dinner rolls' }])
  const post = (method: string, input: object) => ({ method, body: JSON.stringify(input) })
  const { today } = await mock.getPantrySuggestions()
  const meal = await mockMealRequest('api/meals', post('POST', {
    date: today, slot: 'lunch', mealKind: 'freeform', title: 'Soup and rolls', pantryItemIds: [a.id, b.id],
  })) as import('../src/meal-types.ts').Meal
  const list = () => mock.getList(pantry.id)
  assert.equal((await list()).items.find(i => i.id === a.id)?.plannedFor, today)
  const cooked = await mockMealRequest(`api/meals/${meal.id}`, post('PATCH', { status: 'prepared', reviewPantry: true })) as typeof meal
  assert.equal(cooked.pantryReview?.items.length, 2)
  assert.equal((await list()).items.find(i => i.id === a.id)?.done, false)
  const picked = reviewedPantryFood(cooked.pantryReview!.items, null, new Set([a.id]))
  for (const item of picked) {
    await mock.updateListItem(item.listId, item.id, { pantryAction: { action: 'used', reviewId: cooked.pantryReview!.id } })
  }
  const saved = (await list()).items
  assert.equal(saved.find(i => i.id === a.id)?.done, true)
  assert.equal(saved.find(i => i.id === b.id)?.done, false)
  assert.equal(saved.find(i => i.id === b.id)?.plannedFor, undefined)
})
