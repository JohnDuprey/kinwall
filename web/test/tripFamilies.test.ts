import { test } from 'node:test'
import assert from 'node:assert/strict'
import { familiesLine, tripFamilies } from '../src/tripFamilies.ts'

const f = (n: string) => ({ url: `https://${n}.example`, name: `The ${n}s` })
const rsvp = (n: string, answer: 'yes' | 'maybe' | 'no') => ({ family: f(n), mine: false, answer })
const names = (rows: { family: { name: string } }[]) => rows.map(r => r.family.name)

test('tripFamilies: our trip groups families by where they stand, and one that accepted and can’t go stays on the trip', () => {
  const talk = {
    families: [
      { family: f('Ash'), state: 'accepted' as const, invitedAt: null }, { family: f('Birch'), state: 'accepted' as const, invitedAt: null },
      { family: f('Cedar'), state: 'accepted' as const, invitedAt: null }, { family: f('Dune'), state: 'invited' as const, invitedAt: null },
      { family: f('Elm'), state: 'declined' as const, invitedAt: null }, { family: f('Fir'), state: 'left' as const, invitedAt: null },
    ],
    onTrip: null,
    rsvps: [{ family: f('Us'), mine: true, answer: 'yes' as const }, rsvp('Ash', 'yes'), rsvp('Birch', 'maybe'), rsvp('Cedar', 'no')],
  }
  const g = tripFamilies(talk)
  assert.deepEqual(names(g.coming), ['The Ashs', 'The Birchs'])
  assert.deepEqual(g.coming.map(r => r.answer), ['yes', 'maybe'])
  assert.deepEqual(names(g.waiting), ['The Dunes'])
  assert.deepEqual(names(g.notComing), ['The Cedars', 'The Elms', 'The Firs'])
  assert.deepEqual(g.notComing.map(r => r.state), ['accepted', 'declined', 'left'], 'Cedar is still on the trip')
  assert.equal(familiesLine(talk), '6 invited · 1 going · 1 waiting')
  assert.equal(familiesLine({ ...talk, families: talk.families.slice(4) }), '2 invited', 'no zero counts')
})

test('tripFamilies: on their trip, only the families on it, with their answers, and a count of who is going (us too)', () => {
  const talk = { families: null, onTrip: [f('Ash'), f('Birch'), f('Cedar')], rsvps: [{ family: f('Us'), mine: true, answer: 'yes' as const }, rsvp('Ash', 'yes'), rsvp('Cedar', 'no'), rsvp('Zed', 'yes')] }
  const g = tripFamilies(talk)
  assert.deepEqual(names(g.coming), ['The Ashs', 'The Birchs', 'The Cedars'])
  assert.deepEqual(g.coming.map(r => r.answer), ['yes', null, 'no'])
  assert.deepEqual([g.waiting, g.notComing], [[], []])
  assert.equal(familiesLine(talk), '2 families going')
  assert.equal(familiesLine({ ...talk, rsvps: [] }), 'No answers yet')
})
