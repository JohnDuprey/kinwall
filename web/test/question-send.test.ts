import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSendKey, oneAtATime } from '../src/questions.ts'

// Question of the day's answer and suggestion sheets: Enter sends like the button, once per
// submission however long it's held or however fast it's pressed again, and again after a failure.
const key = (k: string, repeat = false, isComposing = false) => ({ key: k, repeat, nativeEvent: { isComposing } })

test('Enter sends; a held Enter, a composing keyboard and other keys do not', () => {
  assert.equal(isSendKey(key('Enter')), true)
  assert.equal(isSendKey(key('Enter', true)), false, 'held down: the repeats')
  assert.equal(isSendKey(key('Enter', false, true)), false, 'picking a word on a composing keyboard')
  assert.equal(isSendKey(key('a')), false)
})

test('one submission at a time: presses while it is sending are dropped', async () => {
  let posts = 0
  let finish!: () => void
  const once = oneAtATime()
  const post = () => once(() => { posts++; return new Promise<void>((r) => { finish = r }) })
  const first = post()
  void post(); void post() // Enter again and the button, while the first is on its way
  assert.equal(posts, 1)
  finish(); await first
  await Promise.all([post().then(() => {}), Promise.resolve().then(() => finish())])
  assert.equal(posts, 2, 'a new submission once the last one is done')
})

test('after a failure the person can try again', async () => {
  let posts = 0
  const once = oneAtATime()
  await assert.rejects(once(async () => { posts++; throw new Error('offline') }))
  await once(async () => { posts++ })
  assert.equal(posts, 2)
})

test('the sheet is told while a send is on its way, so its button can say so and wait', async () => {
  const seen: boolean[] = []
  const once = oneAtATime((busy) => seen.push(busy))
  let finish!: () => void
  const first = once(() => new Promise<void>((r) => { finish = r }))
  void once(async () => {}) // dropped: no second "busy"
  assert.deepEqual(seen, [true])
  finish(); await first
  assert.deepEqual(seen, [true, false])
  await assert.rejects(once(async () => { throw new Error('offline') }))
  assert.deepEqual(seen, [true, false, true, false], 'a failure ends it too, so the button comes back')
})
