// node --test test/ (npm test). The in-memory copies of reads that let a screen open at once (api.ts cachedGet).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readCache } from '../src/readCache.ts'

// What a screen gets from peek, leaving out when the copy was read (tested on its own below).
const seen = (p: { value: unknown; check: boolean } | null) => p && { value: p.value, check: p.check }

function clock(start = 1_000_000) {
  let t = start
  return { now: () => t, wait: (ms: number) => { t += ms } }
}

test('readCache: nothing kept yet', () => {
  const c = readCache()
  assert.equal(c.peek('a'), null)
})

test('readCache: a copy just read is used without asking the server', () => {
  const k = clock()
  const c = readCache({ now: k.now, freshMs: 60_000 })
  c.put('a', { n: 1 }, c.gen())
  k.wait(59_000)
  assert.deepEqual(seen(c.peek('a')), { value: { n: 1 }, check: false })
})

test('readCache: an older copy is still shown, but checked with the server', () => {
  const k = clock()
  const c = readCache({ now: k.now, freshMs: 60_000, maxAgeMs: 600_000 })
  c.put('a', { n: 1 }, c.gen())
  k.wait(61_000)
  assert.deepEqual(seen(c.peek('a')), { value: { n: 1 }, check: true })
})

test('readCache: a copy past its age limit is never shown', () => {
  const k = clock()
  const c = readCache({ now: k.now, maxAgeMs: 600_000 })
  c.put('a', { n: 1 }, c.gen())
  k.wait(600_001)
  assert.equal(c.peek('a'), null)
})

test('readCache: each read gets its own copy, so changing one changes no other', () => {
  const c = readCache()
  c.put('a', [3, 1, 2], c.gen())
  const first = c.peek('a')!.value as number[]
  first.sort()
  assert.deepEqual(c.peek('a')!.value, [3, 1, 2])
})

test('readCache: a change made here forgets every copy', () => {
  const c = readCache()
  c.put('a', 1, c.gen())
  c.put('b', 2, c.gen())
  c.changed()
  assert.equal(c.peek('a'), null)
  assert.equal(c.peek('b'), null)
})

test('readCache: a read that started before a change made here is not kept', () => {
  const c = readCache()
  const gen = c.gen()
  c.changed()
  assert.equal(c.put('a', 1, gen), false)
  assert.equal(c.peek('a'), null)
})

test('readCache: a change elsewhere keeps copies to show, but every one is checked', () => {
  const c = readCache()
  c.put('a', 1, c.gen())
  c.unsure()
  assert.deepEqual(seen(c.peek('a')), { value: 1, check: true })
  c.put('a', 2, c.gen())
  assert.deepEqual(seen(c.peek('a')), { value: 2, check: false })
})

test('readCache: a read that started before a change elsewhere stays to be checked', () => {
  const c = readCache()
  const gen = c.gen()
  c.unsure()
  c.put('a', 1, gen)
  assert.deepEqual(seen(c.peek('a')), { value: 1, check: true })
})

test('readCache: put says whether the answer differs from the copy kept', () => {
  const c = readCache()
  assert.equal(c.put('a', { n: 1 }, c.gen()), false) // nothing was kept: nobody was shown an old copy
  assert.equal(c.put('a', { n: 1 }, c.gen()), false)
  assert.equal(c.put('a', { n: 2 }, c.gen()), true)
})

test('readCache: keeps the most recent reads only', () => {
  const c = readCache({ max: 2 })
  c.put('a', 1, c.gen())
  c.put('b', 2, c.gen())
  c.peek('a') // used again: stays
  c.put('c', 3, c.gen())
  assert.equal(c.peek('b'), null)
  assert.notEqual(c.peek('a'), null)
  assert.notEqual(c.peek('c'), null)
})

test('readCache: clear forgets everything (signing in or out)', () => {
  const c = readCache()
  c.put('a', 1, c.gen())
  c.clear()
  assert.equal(c.peek('a'), null)
})

test('readCache: a copy says when it was read, so an offline screen drawn from it can say how old it is', () => {
  const k = clock()
  const c = readCache({ now: k.now, freshMs: 60_000, maxAgeMs: 600_000 })
  c.put('a', { n: 1 }, c.gen())
  const readAt = k.now()
  k.wait(5 * 60_000)
  assert.equal(c.peek('a')?.at, readAt, 'when the server sent it, not when it was shown')
})
