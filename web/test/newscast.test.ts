// node --test test/ (npm test). Newscast's day sections, family totals, "New: N" and "You".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PER_DAY, daySections, newCount, ourWeekShown, pictureAlt, weekDigest } from '../src/newscast.ts'
import type { NewscastItem, OurWeek } from '../src/types.ts'

const item = (key: string, date: string, kind: NewscastItem['kind'] = 'chores', extra: Partial<NewscastItem> = {}): NewscastItem => ({
  key, kind, date, at: null, memberId: 'm4', emoji: '✅', title: 'Leo finished Make bed', detail: null, count: 1, photos: [], post: null, reactions: [], ...extra,
})
const today = '2026-10-01' // a Thursday

test('daySections: Today, Yesterday, weekdays this week, then dates; newest first', () => {
  const s = daySections([item('a', '2026-10-01'), item('b', '2026-09-30'), item('c', '2026-09-28'), item('d', '2026-09-20'), item('e', '2026-10-01')], today)
  assert.deepEqual(s.map(d => d.label), ['Today', 'Yesterday', 'Monday', 'Sunday, September 20'])
  assert.deepEqual(s.map(d => d.long), ['Thursday, October 1', 'Wednesday, September 30', 'Monday, September 28', 'Sunday, September 20'])
  assert.deepEqual(s[0].items.map(i => i.key), ['a', 'e'])
})

test('daySections: about 8 a day, the rest behind "Show all" for that day', () => {
  const many = Array.from({ length: 11 }, (_, i) => item(`k${i}`, today))
  const [day] = daySections(many, today)
  assert.equal(day.items.length, PER_DAY)
  assert.equal(day.more, 3)
  const [all] = daySections(many, today, new Set([today]))
  assert.deepEqual([all.items.length, all.more], [11, 0])
})

test('weekDigest: family totals for the last 7 days, counting grouped chores and pictures', () => {
  const d = weekDigest([
    item('c1', today, 'chores', { count: 4 }), item('c2', '2026-09-26', 'chores', { count: 2 }), item('c3', '2026-09-24', 'chores', { count: 9 }), // 8 days ago: not this week
    item('b', '2026-09-30', 'book'), item('p', today, 'photos', { count: 3 }), item('dr', today, 'drawings'), item('r', today, 'reward'), item('x', today, 'post'),
  ], today)
  assert.deepEqual(d, { chores: 6, books: 1, pictures: 4, rewards: 1 })
})

test('newCount: what a fresh load has that the screen does not', () => {
  const shown = [item('a', today), item('b', today)]
  assert.equal(newCount(shown, [item('c', today), ...shown]), 1)
  assert.equal(newCount(shown, shown), 0)
  assert.equal(newCount(shown, [item('a', today)]), 0, 'something going away is not new')
})

test('pictureAlt: names the picture for its full-size view, a drawing by its title', () => {
  assert.equal(pictureAlt(item('d', today, 'drawings', { title: 'Maya saved a drawing: “Our garden at night”' })), 'Maya saved a drawing: Our garden at night')
  assert.equal(pictureAlt(item('p', today, 'photos', { detail: '“Beach day”' })), 'Beach day')
  assert.equal(pictureAlt(item('x', today, 'post')), 'Family photo')
})

test('kudos: the same preset phrases as the server, and never to a pet or yourself', async () => {
  const { KUDOS, kudosRecipients } = await import('../src/newscast.ts')
  const server = await import('../../server/src/routes/newscast.ts').catch(() => null)
  if (server) assert.deepEqual(KUDOS.map(k => [k.id, k.emoji, k.phrase]), Object.entries(server.KUDOS).map(([id, k]) => [id, k.emoji, k.phrase]))
  const people = [{ id: 'm1' }, { id: 'm3' }, { id: 'p1', kind: 'pet' as const }, { id: 'm4', kind: 'person' as const }]
  assert.deepEqual(kudosRecipients(people, 'm3').map(m => m.id), ['m1', 'm4'])
})

test('our week: shows for the first days after the week, until this device puts it away', () => {
  const w: OurWeek = { from: '2026-12-13', to: '2026-12-19', chores: { done: 3, members: [] }, dinners: null, books: null, pictures: null, outings: null, rewards: null, pets: null, nextWeek: { events: null, dinners: null } }
  assert.equal(ourWeekShown(w, '2026-12-20', null), true)
  assert.equal(ourWeekShown(w, '2026-12-23', null), true)
  assert.equal(ourWeekShown(w, '2026-12-24', null), false, 'a few days, then it goes')
  assert.equal(ourWeekShown(w, '2026-12-20', '2026-12-13'), false, 'put away on this device')
  assert.equal(ourWeekShown(w, '2026-12-20', '2026-12-06'), true, 'last week put away, not this one')
  assert.equal(ourWeekShown({ ...w, chores: null }, '2026-12-20', null), false, 'nothing happened: no card')
})
