import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardFood, countable, foodLine, homePantries, leftoverLine, isOccasion, occasionDates, occasionPhase, occasionWhen, openOccasions, toUseSoon, untouchedFirst } from '../src/occasion.ts'
import type { List, ListItem } from '../src/types.ts'

const list = (over: Partial<List>): List => ({ id: 'x', name: 'X', emoji: null, color: null, kind: 'todo', purpose: 'pantry', memberIds: [], groupBy: 'category', sortBy: 'due', keepChecked: false, sort: 0, archived: false, createdAt: '', itemCount: 0, openCount: 0, ...over })

test('occasion phase and days left match the server, in whole days', () => {
  assert.equal(occasionPhase(null, null, '2026-12-24'), null)
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2026-12-22'), { phase: 'soon', daysLeft: 10 })
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2027-01-01'), { phase: 'on', daysLeft: 0 })
  assert.deepEqual(occasionPhase('2026-12-23', '2027-01-01', '2027-01-02'), { phase: 'over', daysLeft: -1 })
})

test('what it says: days left counts today, the last day says so, one day shows one date', () => {
  assert.equal(occasionWhen({ phase: 'on', daysLeft: 7 }, '2026-12-23'), '8 days left')
  assert.equal(occasionWhen({ phase: 'on', daysLeft: 0 }, '2026-12-23'), 'Last day')
  assert.equal(occasionWhen({ phase: 'over', daysLeft: -1 }, '2026-12-23'), 'Over')
  assert.equal(occasionWhen({ phase: 'soon', daysLeft: 9 }, '2026-12-31'), 'Starts Thu, Dec 31')
  assert.equal(occasionDates('2026-12-31', '2026-12-31'), 'Thu, Dec 31')
  assert.match(occasionDates('2026-12-23', '2027-01-01'), /^Dec 23\s*–\s*Jan 1$/)
})

test('Had one shows for whole numbers above one only', () => {
  assert.deepEqual(['2', 'x3', ' 12 ', '1', null, '1 lb', '2 boxes'].map(countable), [true, true, true, false, false, false, false])
})

test('food nobody has had sorts before started food', () => {
  assert.ok(untouchedFirst({ hadAt: null }, { hadAt: '2026-12-24T12:00:00Z' }) < 0)
  assert.equal(untouchedFirst({}, {}), 0)
})

test('use soon: today, within 3 days or past; open food only', () => {
  assert.equal(toUseSoon({ dueDate: '2026-12-26', done: false }, '2026-12-24'), true)
  assert.equal(toUseSoon({ dueDate: '2026-12-20', done: false }, '2026-12-24'), true)
  assert.equal(toUseSoon({ dueDate: '2026-12-30', done: false }, '2026-12-24'), false)
  assert.equal(toUseSoon({ dueDate: null, done: false }, '2026-12-24'), false)
  assert.equal(toUseSoon({ dueDate: '2026-12-24', done: true }, '2026-12-24'), false)
})

test('where food can go: open occasions that are not over, and pantry lists that are not occasions', () => {
  const kitchen = list({ id: 'k', name: 'Kitchen' })
  const party = list({ id: 'p', startsOn: '2026-12-23', endsOn: '2027-01-01' })
  const nye = list({ id: 'n', startsOn: '2026-12-31', endsOn: '2026-12-31' })
  const past = list({ id: 'g', startsOn: '2026-12-01', endsOn: '2026-12-02' })
  const groceries = list({ id: 'gr', kind: 'shopping', purpose: null })
  assert.equal(isOccasion(kitchen), false)
  assert.deepEqual(openOccasions([kitchen, party, nye, past, groceries], '2026-12-24').map(l => l.id), ['n', 'p'])
  assert.deepEqual(homePantries([kitchen, party, nye, past, groceries]).map(l => l.id), ['k'])
})

const food = (over: Partial<ListItem>) => ({ id: over.title ?? 'f', title: 'F', quantity: null, category: null, dueDate: null, done: false, hadAt: null, ...over }) as ListItem

test('the Board shows the four most urgent foods: soonest use-by, then untouched, then A-Z', () => {
  const items = [food({ title: 'Popcorn', hadAt: 'x' }), food({ title: 'Cheese' }), food({ title: 'Salami', dueDate: '2026-12-26' }),
    food({ title: 'Eggnog', dueDate: '2026-12-25' }), food({ title: 'Apples', hadAt: 'x' }), food({ title: 'Gone', done: true, dueDate: '2026-12-20' })]
  assert.deepEqual(boardFood(items).map(i => i.title), ['Eggnog', 'Salami', 'Cheese', 'Apples'])
})

test('a food on the Board says where it is, how many and its close use-by, else that nobody has had any', () => {
  const today = '2026-12-24'
  assert.equal(foodLine(food({ category: 'Fridge', dueDate: '2026-12-26', quantity: '2' }), today), 'Fridge · 2 left · ⏳ Use by Sat, Dec 26')
  assert.equal(foodLine(food({ category: 'Fridge', dueDate: '2027-01-10' }), today), 'Fridge · Nobody’s had any yet')
  assert.equal(foodLine(food({ category: 'Freezer', hadAt: 'x' }), today), 'Freezer')
})

test('a leftover says where it is, how much and its use-by date, or that it has passed', () => {
  const today = '2026-12-24'
  assert.deepEqual(leftoverLine(food({ category: 'Fridge', dueDate: '2026-12-23' }), today), { text: 'Fridge · ⚠ Use by Wed, Dec 23 has passed', passed: true })
  assert.deepEqual(leftoverLine(food({ category: 'Fridge', quantity: '4', dueDate: '2027-01-03' }), today), { text: 'Fridge · 4 · Use by Sun, Jan 3', passed: false })
  assert.deepEqual(leftoverLine(food({ category: 'Pantry' }), today), { text: 'Pantry · No use-by date', passed: false })
})
