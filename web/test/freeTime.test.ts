import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freeTimeBlocker, freeTimeEnds, freeTimeHeadline } from '../src/freeTime.ts'
import { setHour12 } from '../src/timeFormat.ts'
import type { RoutineState } from '../src/routineMode.ts'

const base = { enabled: true, cutoff: '19:30', allowedWebsitesOnly: false, allowedWebDomains: [], date: '2026-10-22', timezone: 'UTC', locked: false, reason: 'ready', total: 1, remaining: [], validUntil: '2026-10-22T19:30:00Z', checkedAt: '2026-10-22T19:00:00Z' } satisfies RoutineState
const bonus = { active: false, until: null, grantedMinutesToday: 0, bankedMinutes: 30, usableNow: false, nextMinutes: 30, capRemaining: 60, latest: '2026-10-22T20:30:00Z', grants: [] }
test('saved Free time says why it has to wait', () => {
  assert.equal(freeTimeBlocker({ ...base, bonus: { ...bonus, usableNow: true } }), null)
  assert.equal(freeTimeBlocker({ ...base, bonus: { ...bonus, bankedMinutes: 0 } }), null)
  assert.match(freeTimeBlocker({ ...base, enabled: false, bonus })!, /off/)
  assert.match(freeTimeBlocker({ ...base, remaining: [{ id: 'c', title: 'Read', completed: false, pending: false }], bonus })!, /chores first/)
  assert.match(freeTimeBlocker({ ...base, bonus: { ...bonus, capRemaining: 15 } })!, /all the extra/)
  assert.match(freeTimeBlocker({ ...base, checkedAt: '2026-10-22T20:25:00Z', bonus: { ...bonus, nextMinutes: 60, bankedMinutes: 60 } })!, /all 60 minutes/)
  assert.match(freeTimeBlocker({ ...base, checkedAt: '2026-10-22T21:00:00Z', bonus })!, /too late/)
})

test('Free time says where a child stands, for the Free time page and their profile', () => {
  const clock = (iso: string) => iso.slice(11, 16)
  const todo = { id: 'c', title: 'Read', completed: false, pending: false }
  assert.equal(freeTimeHeadline({ ...base, enabled: false }, clock), 'Routine mode is off')
  assert.equal(freeTimeHeadline({ ...base, reason: 'bonus', bonus: { ...bonus, until: '2026-10-22T20:00:00Z' } }, clock), 'Bonus Free time until 20:00')
  assert.equal(freeTimeHeadline({ ...base, reason: 'scheduled' }, clock), 'Free time is available')
  assert.equal(freeTimeHeadline({ ...base, reason: 'bedtime', locked: true }, clock), 'Free time is finished for today')
  assert.equal(freeTimeHeadline({ ...base, locked: true, reason: 'chores', remaining: [todo] }, clock), 'One thing left before free time')
  assert.equal(freeTimeHeadline({ ...base, locked: true, reason: 'chores', remaining: [todo, { ...todo, id: 'd' }] }, clock), '2 things left before free time')
  assert.equal(freeTimeHeadline(base, clock), 'Ready for free time!')
})

test("freeTimeEnds: the day's end in the family's time format, not the stored 24-hour clock", () => {
  setHour12(true)
  assert.equal(freeTimeEnds({ ...base, effectiveCutoff: '20:00' }, () => ''), 'Free time ends at 8:00 PM, using your family’s timezone.')
  assert.equal(freeTimeEnds(base, () => ''), 'Free time ends at 7:30 PM, using your family’s timezone.')
  setHour12(false)
  assert.equal(freeTimeEnds(base, () => ''), 'Free time ends at 19:30, using your family’s timezone.')
  assert.equal(freeTimeEnds({ ...base, bonus: { active: true, until: '2026-10-22T20:00:00Z', grantedMinutesToday: 30 } }, () => '8:00 PM'), 'Free time ends at 8:00 PM, including bonus time.')
})

test('the Free time line on Chores: chores left, waiting, ready, and outside its hours', async () => {
  const { freeTimeProgress } = await import('../src/freeTime.ts')
  const todo = { completed: false, pending: false }, done = { completed: true, pending: false }, waiting = { completed: false, pending: true }
  assert.deepEqual(freeTimeProgress([todo, todo, done], 'locked'), { icon: '🔒', text: '2 of 3 chores left', done: 1, total: 3 })
  assert.equal(freeTimeProgress([waiting, done], 'locked').text, '1 of 2 chores left; 1 waiting for OK', 'waiting for an OK is not done')
  assert.equal(freeTimeProgress([done, done], 'ready').text, 'Ready for free time!')
  assert.equal(freeTimeProgress([todo], 'ready').text, '1 of 1 chores left', 'bonus time never claims the chores are done')
  assert.equal(freeTimeProgress([todo], 'scheduled').text, 'Free time is available')
  assert.equal(freeTimeProgress([todo], 'bedtime').text, 'Free time is finished for today')
  assert.equal(freeTimeProgress([], null).text, 'Ready for free time!', 'nothing needed today')
})
