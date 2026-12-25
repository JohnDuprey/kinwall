// node --test test/ (npm test). The Lists page's sections by type, and reordering inside one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canChangeItem, listSections, listType, reorderWithin, typeFields, aisleGroup } from '../src/listSections.ts'

type L = { id: string; kind: 'todo' | 'shopping' | 'reusable'; catalog?: 'groceries' | 'shopping' | null; sort: number; createdAt: string }
const l = (id: string, kind: L['kind'], sort: number, createdAt = '2026-01-01', catalog?: L['catalog']) => ({ id, kind, sort, createdAt, catalog })

test('listSections: Groceries, Shopping, To-dos, Reusable in that order, each in the family order, empty ones left out', () => {
  const lists = [l('packing', 'reusable', 0), l('chores', 'todo', 3), l('hardware', 'shopping', 4, undefined, 'shopping'), l('groceries', 'shopping', 1, undefined, 'groceries'), l('market', 'shopping', 5), l('errands', 'todo', 2)]
  const s = listSections(lists)
  assert.deepEqual(s.map(x => [x.type, x.label, x.lists.map(i => i.id)]), [
    ['groceries', 'Groceries', ['groceries', 'market']], // no catalog (an older server): groceries
    ['shopping', 'Shopping', ['hardware']],
    ['todo', 'To-dos', ['errands', 'chores']],
    ['reusable', 'Reusable', ['packing']],
  ])
  assert.deepEqual(listSections([l('a', 'todo', 0)]).map(x => x.type), ['todo'])
})

test('listType and typeFields: a type is a kind, and a catalog on shopping lists', () => {
  assert.equal(listType({ kind: 'shopping', catalog: 'shopping' }), 'shopping')
  assert.equal(listType({ kind: 'shopping' }), 'groceries')
  assert.equal(listType({ kind: 'todo', catalog: null }), 'todo')
  assert.deepEqual(typeFields('groceries'), { kind: 'shopping', catalog: 'groceries' })
  assert.deepEqual(typeFields('shopping'), { kind: 'shopping', catalog: 'shopping' })
  assert.deepEqual(typeFields('reusable'), { kind: 'reusable' })
})

test('listSections: equal sort (lists from before ordering) falls back to oldest first', () => {
  const s = listSections([l('new', 'todo', 0, '2026-03-01'), l('old', 'todo', 0, '2026-01-01')])
  assert.deepEqual(s[0].lists.map(i => i.id), ['old', 'new'])
})

test('reorderWithin: the moved section takes its own slots; every other list stays put', () => {
  const all = [l('g', 'shopping', 0), l('c', 'todo', 1), l('h', 'shopping', 2), l('e', 'todo', 3), l('p', 'reusable', 4)]
  assert.deepEqual(reorderWithin(all, ['e', 'c']), ['g', 'e', 'h', 'c', 'p'])
  assert.deepEqual(reorderWithin(all, ['h', 'g']), ['h', 'c', 'g', 'e', 'p'])
})

test('boardListTiles: Groceries counts only Groceries lists; Shopping shows only while a Shopping list has open items', async () => {
  const { boardListTiles } = await import('../src/listSections.ts')
  const t = (id: string, catalog: 'groceries' | 'shopping', openCount: number) => ({ id, kind: 'shopping' as const, catalog, openCount })
  const tiles = (ls: ReturnType<typeof t>[]) => boardListTiles(ls).map(x => [x.type, x.open, x.lists.map(l => l.id)])
  assert.deepEqual(tiles([t('g', 'groceries', 0), t('h', 'shopping', 4)]), [['groceries', 0, ['g']], ['shopping', 4, ['h']]])
  assert.deepEqual(tiles([t('g', 'groceries', 3), t('h', 'shopping', 0)]), [['groceries', 3, ['g']]])
  assert.deepEqual(tiles([t('h', 'shopping', 0)]), [])
  assert.deepEqual(boardListTiles([{ id: 'x', kind: 'todo', openCount: 5 }]), [])
})

test('canChangeItem: a kid\'s device changes theirs, nobody\'s, and anything on their own list', () => {
  const family = { memberIds: [] }, leos = { memberIds: ['leo'] }
  assert.equal(canChangeItem({ memberId: 'leo' }, family, 'leo'), true)
  assert.equal(canChangeItem({ memberId: null }, family, 'leo'), true)
  assert.equal(canChangeItem({ memberId: 'maya' }, family, 'leo'), false)
  assert.equal(canChangeItem({ memberId: 'maya' }, leos, 'leo'), true)
  assert.equal(canChangeItem({ memberId: 'maya' }, family, null), true, 'wall screens and parents: anything')
})

test('Ask first on an occasion overrides ownership of the list', () => {
  const occasion = { memberIds: ['leo'], startsOn: '2026-12-23', endsOn: '2026-12-25' }
  assert.equal(canChangeItem({ memberId: 'sam' }, occasion, 'leo'), false)
  assert.equal(canChangeItem({ memberId: null }, occasion, 'leo'), true)
  assert.equal(canChangeItem({ memberId: 'sam' }, occasion, null), true)
})

test('aisleGroup: by store and aisle; with no aisle, by department instead of one Other heap', () => {
  assert.equal(aisleGroup({ store: 'Market', aisle: 'Produce', category: 'Fruit' }), 'Market\u0000Produce')
  assert.equal(aisleGroup({ store: null, aisle: '4', category: 'Dairy' }), '\u00004')
  assert.equal(aisleGroup({ store: null, aisle: null, category: 'Dairy' }), '\u0000Dairy', 'no store chosen: its department')
  assert.equal(aisleGroup({ store: 'Market', aisle: null, category: 'Household' }), '\u0000Household')
  assert.equal(aisleGroup({ store: null, aisle: null, category: null }), null, 'nothing known: Other')
})

test('listSections: Pantry lists (to-do lists with purpose pantry) get their own section, after the shopping ones', () => {
  const s = listSections([l('chores', 'todo', 0), { id: 'kitchen', kind: 'todo' as const, purpose: 'pantry' as const, sort: 1, createdAt: '2026-01-01' }, l('groceries', 'shopping', 2, undefined, 'groceries')])
  assert.deepEqual(s.map(x => [x.type, x.label]), [['groceries', 'Groceries'], ['pantry', 'Pantry'], ['todo', 'To-dos']])
  // A pantry list is a to-do list underneath, so older apps keep working; To-do clears it.
  assert.deepEqual(typeFields('pantry'), { kind: 'todo', purpose: 'pantry' })
  assert.deepEqual(typeFields('todo'), { kind: 'todo', purpose: null })
  assert.equal(listType({ kind: 'todo', purpose: 'pantry' }), 'pantry')
  assert.equal(listType({ kind: 'shopping', catalog: 'groceries', purpose: 'pantry' }), 'groceries') // only a to-do list is one
})

test('listDefaultChanged: refresh other cards only when the saved default changes', async () => {
  const { listDefaultChanged } = await import('../src/listSections.ts')
  assert.equal(listDefaultChanged({ isDefault: false }, { isDefault: true }), true)
  assert.equal(listDefaultChanged({ isDefault: true }, { isDefault: false }), true)
  assert.equal(listDefaultChanged({ isDefault: true }, { isDefault: true }), false)
  assert.equal(listDefaultChanged({ isDefault: false }, { isDefault: false }), false)
  assert.equal(listDefaultChanged({}, { isDefault: false }), false)
  assert.equal(listDefaultChanged(undefined, { isDefault: true }), false, 'first load has no previous card')
})
