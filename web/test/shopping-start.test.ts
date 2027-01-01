import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shoppingStartBlocked } from '../src/trip.ts'

const detail = (items: { done: boolean }[], catalog = 'groceries') => ({ list: { id: 'g', kind: 'shopping', catalog }, items })

test('shopping starts: only an empty loaded shopping list without a trip is blocked', () => {
  for (const catalog of ['groceries', 'shopping']) {
    assert.equal(shoppingStartBlocked(detail([], catalog), 'g', null), true)
    assert.equal(shoppingStartBlocked(detail([{ done: false }], catalog), 'g', null), false, 'local or remote addition enables Shop')
    assert.equal(shoppingStartBlocked(detail([{ done: true }], catalog), 'g', null), false, 'all ticked is still a list with items')
    assert.equal(shoppingStartBlocked(detail([], catalog), 'g', 'Market'), false, 'empty active trip can resume')
    assert.equal(shoppingStartBlocked(detail([], catalog), 'g', '*'), false, 'Any store trip can resume')
  }
  assert.equal(shoppingStartBlocked(null, 'g', null), false, 'wait for load, including failures')
  assert.equal(shoppingStartBlocked(detail([]), 'other', null), false, 'previous list is not this list')
})

test('Shop start handler cannot pick a store or enter shopping on an empty list', () => {
  const source = readFileSync(new URL('../src/Lists.tsx', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('  const startShop = () => {'), source.indexOf('  // No store yet (Shop'))
  const calls: unknown[] = []
  const run = (emptyShop: boolean, stores: string[]) => new Function('emptyShop', 'tripStores', 'suggestions', 'ANY_STORE', 'setPicking', 'changeTrip', 'enterShop', `${body}; startShop()`)(
    emptyShop, stores, {}, '*', () => calls.push('pick'), (s: string) => calls.push(s), () => calls.push('enter'))
  run(true, ['Market'])
  run(true, ['Market', 'Supercenter'])
  assert.deepEqual(calls, [])
  run(false, ['Market'])
  assert.deepEqual(calls, ['Market', 'enter'])
})


test('shopping links wait for the list, reject empty starts and preserve existing trips', () => {
  const source = readFileSync(new URL('../src/Lists.tsx', import.meta.url), 'utf8')
  const start = source.lastIndexOf('  useEffect(() => {', source.indexOf('    if (storeLink === null'))
  const body = source.slice(start, source.indexOf('  const [reversed', start))
  for (const storeLink of ['Market', null]) {
    for (const loaded of [null, detail([]), detail([{ done: true }])]) {
      const changes: unknown[] = []
      const emptyShop = shoppingStartBlocked(loaded, 'g', null)
      const d = loaded && { ...loaded, suggestions: { stores: ['Market'] } }
      new Function('useEffect', 'storeLink', 'shopMode', 'detail', 'listId', 'emptyShop', 'tripStore', 'tripStoreFor', 'ANY_STORE', 'changeTrip', 'setStoreLink', 'history', 'location', 'hashPath', body)(
        (f: () => void) => f(), storeLink, true, d, 'g', emptyShop, () => null, () => 'Market', '*',
        (s: string) => changes.push(s), () => {}, { replaceState() {} }, { hash: '#/lists/g/shop' }, (h: string) => h)
      assert.equal(changes.length, storeLink && loaded && !emptyShop ? 1 : 0)
    }
  }
  const rejectStart = source.lastIndexOf('  useEffect(() => {', source.indexOf('    if (!shopMode || !emptyShop)'))
  const reject = source.slice(rejectStart, source.indexOf('  useBackClose(exitShop', rejectStart))
  for (const store of [null, 'Market', '*']) {
    const calls: unknown[] = []
    new Function('useEffect', 'shopMode', 'emptyShop', 'checkout', 'listId', 'toast', 't', 'location', 'setStoreLink', 'setPicking', reject)(
      (f: () => void) => f(), true, shoppingStartBlocked(detail([]), 'g', store), null, 'g',
      (s: string) => calls.push(s), (s: string) => s, { replace: (s: string) => calls.push(s) }, () => {}, () => {})
    assert.deepEqual(calls, store ? [] : ['Add something to shop for first', '#/lists/g'])
  }
})
