import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardMeasureTargets, frameMeasure } from '../src/useBoardMeasure.ts'

function frames() {
  let id = 0
  const pending = new Map<number, FrameRequestCallback>()
  const request = (callback: FrameRequestCallback) => { pending.set(++id, callback); return id }
  const cancel = (key: number) => { pending.delete(key) }
  const run = () => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(callback => callback(0)) }
  return { pending, request, cancel, run }
}

test('card resize notifications share one measurement per animation frame', () => {
  const clock = frames()
  let reads = 0
  const measure = frameMeasure(() => { reads++ }, clock.request, clock.cancel)
  for (let i = 0; i < 20; i++) measure.schedule()
  assert.equal(clock.pending.size, 1)
  assert.equal(reads, 0)
  clock.run()
  assert.equal(reads, 1)
  measure.schedule(); clock.run()
  assert.equal(reads, 2, 'later changes still remeasure')
})

test('a content measurement replaces a pending resize, and cleanup cancels pending work', () => {
  const clock = frames()
  let reads = 0
  const measure = frameMeasure(() => { reads++ }, clock.request, clock.cancel)
  measure.schedule(); measure.flush()
  assert.equal(reads, 1)
  assert.equal(clock.pending.size, 0)
  measure.schedule(); measure.cancel(); clock.run()
  assert.equal(reads, 1)
  measure.schedule(); clock.run()
  assert.equal(reads, 2, 'Strict Mode can set up the observer again after cleanup')
})

test('row height changes remain observable when the card and its body cannot grow', () => {
  const body = {}, heading = {}, footer = {}, row = {}, replacement = {}
  let rows = [row]
  const root = { children: [body], querySelectorAll: () => rows } as unknown as HTMLElement
  const card = { children: [heading, root, footer] } as unknown as HTMLElement
  const targets = boardMeasureTargets(root, card, '.snap-list > li')
  assert.ok(targets.has(row as Element), 'a late-loading font can resize a row inside a constrained body')
  assert.ok(targets.has(footer as Element), 'footer changes still take room from the rows')
  rows = [replacement]
  const next = boardMeasureTargets(root, card, '.snap-list > li')
  assert.ok(next.has(replacement as Element), 'new rows join the observer')
  assert.ok(!next.has(row as Element), 'removed rows leave the observer')
})
