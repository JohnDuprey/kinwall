import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kitArriving, kitDate, kitUnits, kitUseLabel, kitPlanLabel, kitWhen, kitPlannedFor, kitPlans, plannedMealKit, readyToCook, readyBadge, readyPlanDraft } from '../src/meal-kits.ts'

test('kit plans count box units for doubled dinners', () => {
  const kit = { id: 'two', left: 2, servings: 2 }
  const meal = { status: 'planned', date: '2026-12-18', readyId: 'two', servings: 4 }
  assert.equal(kitPlans(kit, [meal]).allPlanned, true)
  assert.equal(kitUseLabel(meal, kit), 'Uses 2 kits')
  assert.equal(kitUnits({ servings: 5 }, kit), 3)
  assert.equal(kitUnits({ servings: 1 }, kit), 1)
  assert.equal(kitPlans({ ...kit, servings: null }, [meal]).allPlanned, false)
})

test('planner kit tags appear only on planned meals after a box arrived with units left', () => {
  const kits = [{ id: 'old', provider: 'Box service', receivedOn: '2026-11-20', cookBy: '2026-11-27', quantity: 2, left: 0 }, { id: 'new', provider: 'Box service', receivedOn: '2026-11-23', cookBy: '2026-11-30', quantity: 2, left: 1 }]
  assert.equal(plannedMealKit({ status: 'prepared', date: '2026-11-24' }, kits), undefined)
  assert.equal(plannedMealKit({ status: 'planned', date: '2026-11-22' }, kits), undefined)
  assert.equal(plannedMealKit({ status: 'planned', date: '2026-11-23' }, kits)?.id, 'new')
})

test('planner tags use a separator and the right use-by words for each kind', () => {
  const date = '2026-12-01'
  for (const [kind, words] of [['kit', 'Meal kit · cook by'], ['prepped', 'Prepped · eat by'], ['frozen', 'Frozen · use by']] as const) {
    assert.equal(kitPlanLabel({ kind, cookBy: date }), `${words} ${kitDate(date)}`)
  }
})

test('an explicit ready item wins over older recipe stock and never falls back to another item', () => {
  const kits = [
    { id: 'kit', kind: 'kit' as const, provider: '', receivedOn: '2026-11-20', cookBy: '2026-11-27', quantity: 2, left: 2 },
    { id: 'prepped', kind: 'prepped' as const, provider: '', receivedOn: '2026-11-21', cookBy: '2026-11-25', quantity: 1, left: 1 },
  ]
  assert.equal(plannedMealKit({ status: 'planned', date: '2026-11-24', readyId: 'prepped' }, kits)?.kind, 'prepped')
  assert.equal(plannedMealKit({ status: 'planned', date: '2026-11-24', readyId: 'missing' }, kits), undefined)
})

test('a kit dated after the family’s today is arriving, not arrived', () => {
  const kit = { id: 'k', kind: 'kit' as const, provider: '', receivedOn: '2026-12-16', cookBy: '2026-12-23', quantity: 1, left: 1 }
  assert.equal(kitArriving(kit, '2026-12-14'), true)
  assert.equal(kitArriving(kit, '2026-12-16'), false)
  assert.equal(kitArriving(kit, '2026-12-17'), false)
  assert.equal(kitWhen(kit, '2026-12-14'), `Arriving ${kitDate('2026-12-16')} · cook by ${kitDate('2026-12-23')}`)
  assert.equal(kitWhen(kit, '2026-12-16'), `Arrived ${kitDate('2026-12-16')} · cook by ${kitDate('2026-12-23')}`)
})

test('a ready to cook item lists its planned meals soonest first and is all planned once each meal has one', () => {
  const kit = { id: 'two', left: 2 }
  const meals = [
    { status: 'planned', date: '2026-12-18', readyId: 'two' },
    { status: 'prepared', date: '2026-12-12', readyId: 'two' },
    { status: 'planned', date: '2026-12-15', readyId: 'other' },
    { status: 'planned', date: '2026-12-15', readyId: null },
  ]
  assert.deepEqual(kitPlans(kit, meals), { plans: [meals[0]], units: 1, allPlanned: false })
  const both = kitPlans(kit, [...meals, { status: 'planned', date: '2026-12-16', readyId: 'two' }])
  assert.deepEqual(both.plans.map(m => m.date), ['2026-12-16', '2026-12-18'])
  assert.equal(both.allPlanned, true)
  assert.equal(kitPlans(kit, []).allPlanned, false)
  assert.equal(kitPlannedFor(['2026-12-16']), `Planned for ${kitDate('2026-12-16')}`)
  assert.equal(kitPlannedFor(['2026-12-16', '2026-12-18']), `Planned for ${kitDate('2026-12-16')} and ${kitDate('2026-12-18')}`)
})

test('ready to cook counts meals left on hand, not boxes still on the way', () => {
  const kits = [{ receivedOn: '2026-12-09', left: 2 }, { receivedOn: '2026-12-14', left: 1 }, { receivedOn: '2026-12-16', left: 3 }]
  assert.equal(readyToCook(kits, '2026-12-14'), 3)
  assert.equal(readyToCook(kits, '2026-12-16'), 6)
  assert.equal(readyToCook([], '2026-12-14'), 0)
})

test('the ready to cook badge caps at 9+ and hides at 0', () => {
  assert.equal(readyBadge(0), '')
  assert.equal(readyBadge(3), '3')
  assert.equal(readyBadge(9), '9')
  assert.equal(readyBadge(12), '9+')
})

test('planning a ready item drafts tonight’s dinner from it, named after it when it has no recipe', () => {
  const recipe = { id: 'r1', name: 'Tacos' }
  const kit = { id: 'k1', recipeId: 'r1', recipeName: 'Tacos' }
  assert.deepEqual(readyPlanDraft(kit, [recipe], '2026-12-14'), { date: '2026-12-14', slot: 'dinner', recipe, readyId: 'k1' })
  const frozen = { id: 'k2', recipeId: null, recipeName: 'Chili' }
  assert.deepEqual(readyPlanDraft(frozen, [recipe], '2026-12-14'), { date: '2026-12-14', slot: 'dinner', recipe: undefined, readyId: 'k2', title: 'Chili' })
})
