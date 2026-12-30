// node --test test/ (npm test). A day of chores: whose points they are, and the order a column reads in.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choreMemberOrder, choreOrder, earnedText, isLate, mayUndo, pointsEarned, pointsGivenOut, waitsForOk } from '../src/choreDay.ts'

const done = (points: number, memberId: string | null, completedBy: string | null, completed = true) => ({ points, memberId, completedBy, completed })

test('wall chore columns put children first and keep the family order within each group', () => {
  const members = [
    { id: 'a', grownUp: true }, { id: 'k1', grownUp: false }, { id: 'b', grownUp: true },
    { id: 'k2' }, { id: 'helper', helper: true },
  ]
  assert.deepEqual(choreMemberOrder(members, true, null).map(m => m.id), ['k1', 'k2', 'a', 'b', 'helper'])
  assert.deepEqual(members.map(m => m.id), ['a', 'k1', 'b', 'k2', 'helper'])
  assert.deepEqual(choreMemberOrder(members, false, null), members)
  assert.deepEqual(choreMemberOrder(members, true, 'helper').map(m => m.id), ['helper', 'a', 'k1', 'b', 'k2'])
})

test('pts today follow who got the points, not the column', () => {
  const day = [done(5, 'm4', 'm4'), done(5, null, 'm4'), done(10, null, 'm3'), done(5, null, null), done(5, 'm4', null, false)]
  assert.equal(pointsEarned(day, 'm4'), 10, "Leo's own chore and the Anyone chore he did")
  assert.equal(pointsEarned(day, 'm3'), 10)
  assert.equal(pointsGivenOut(day), 15, '"Nobody in particular" hands out nothing')
  assert.equal(pointsEarned([done(5, 'm4', null)], 'm4'), 5, 'an older completion without a name counts for its person')
})

test('a column reads undone first, by start time, the rest in their own order', () => {
  const c = (title: string, dueTime: string | null, completed = false, pending = false) => ({ title, dueTime, completed, pending })
  const order = choreOrder([c('Bedtime', '20:00'), c('Tidy toys', null), c('Fish', '08:00'), c('Bed made', null, true), c('Dog', '07:00', false, true), c('Read', null)])
  assert.deepEqual(order.map(x => x.title), ['Fish', 'Bedtime', 'Tidy toys', 'Read', 'Bed made', 'Dog'])
})

test('isLate: a start time that has gone by', () => {
  assert.equal(isLate('08:00', '10:25'), true)
  assert.equal(isLate('20:00', '10:25'), false)
  assert.equal(isLate(null, '10:25'), false)
  assert.equal(isLate('after dinner', '10:25'), false)
})

test('waitsForOk follows the server: parent devices never, a gone activity always, else chore then person', () => {
  assert.equal(waitsForOk({ needsApproval: true }, undefined, true), false)
  assert.equal(waitsForOk({ needsApproval: false, activity: { available: false } }, undefined, false), true)
  assert.equal(waitsForOk({ needsApproval: null }, { needsApproval: true }, false), true)
  assert.equal(waitsForOk({ needsApproval: false }, { needsApproval: true }, false), false)
  assert.equal(earnedText(5, 'Leo', false), '⭐ 5 points for Leo')
  assert.equal(earnedText(1, 'Leo', true), 'a grown-up will OK it, then Leo gets 1 point')
})

test('manual order takes priority over start times and preserves done chores at the end', () => {
  const c = (title: string, sort: number, dueTime: string | null, completed = false) => ({ title, sort, dueTime, completed })
  assert.deepEqual(choreOrder([c('Early', 2, '08:00'), c('First', 1, null), c('Done', 0, null, true)]).map(x => x.title), ['First', 'Early', 'Done'])
})

test("mayUndo: someone's own device undoes only completions credited to them, like the server (auth.ts ownerBlock)", () => {
  const water = { memberId: null, completedBy: 'leo' } // the shared "Fresh water for the pets", done by Leo
  assert.equal(mayUndo(water, 'maya'), false, "Maya's tablet: Leo's tick isn't hers to undo")
  assert.equal(mayUndo(water, 'leo'), true, "Leo's tablet")
  assert.equal(mayUndo(water, null), true, 'a wall or a parent device')
  assert.equal(mayUndo({ memberId: 'maya', completedBy: null }, 'maya'), true, 'waiting for an OK, hers')
  assert.equal(mayUndo({ memberId: 'leo', completedBy: null }, 'maya'), false)
})

test('chore sections: Free time first, then the rest, then optional; no headings without either', async () => {
  const { choreSections } = await import('../src/choreDay.ts')
  const shape = (list: { id: string; freeTime?: boolean; optional?: boolean }[]) => choreSections(list).map(s => [s.key, s.heading, s.chores.map(c => c.id).join()])
  assert.deepEqual(shape([{ id: 'a' }, { id: 'b' }]), [['also', false, 'a,b']], 'an ordinary list looks as it always did')
  assert.deepEqual(shape([{ id: 'a' }, { id: 'o', optional: true }]), [['also', false, 'a'], ['optional', true, 'o']], 'only optional ones: the first group has no heading')
  assert.deepEqual(shape([{ id: 'a' }, { id: 'f', freeTime: true }, { id: 'o', optional: true }]), [['freeTime', true, 'f'], ['also', true, 'a'], ['optional', true, 'o']])
  assert.deepEqual(shape([{ id: 'f', freeTime: true }]), [['freeTime', true, 'f']])
})

test('reordering moves a chore in the family order and leaves other sections alone', async () => {
  const { movedOrder } = await import('../src/choreDay.ts')
  // a and c are in one section, b and d in another: moving c above a keeps b before d.
  const list = [{ id: 'a', sort: 1 }, { id: 'b', sort: 2 }, { id: 'c', sort: 3 }, { id: 'd', sort: 4 }]
  const ids = movedOrder(list, 'c', 'a')!
  assert.deepEqual(ids, ['c', 'a', 'b', 'd'])
  assert.ok(ids.indexOf('b') < ids.indexOf('d'))
  assert.deepEqual(movedOrder(list, 'a', 'c'), ['b', 'c', 'a', 'd'])
  assert.equal(movedOrder(list, 'a', 'x'), null)
})
