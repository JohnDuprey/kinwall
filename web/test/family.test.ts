// node --test test/ (npm test). Helpers: who "everyone" is and what a helper's device shows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { everyoneWord, familyOf, helpersLast, showsFor, shownIds } from '../src/family.ts'

const alex = { id: 'alex' }, maya = { id: 'maya' }, leo = { id: 'leo' }
const pat = { id: 'pat', helper: true, looksAfter: ['leo'] }

test('family: helpers are not the family, and go last', () => {
  assert.deepEqual(familyOf([pat, alex, maya]).map(m => m.id), ['alex', 'maya'])
  assert.deepEqual(helpersLast([pat, alex, maya]).map(m => m.id), ['alex', 'maya', 'pat'])
  assert.equal(everyoneWord([alex, maya]), 'Everyone')
  assert.equal(everyoneWord([alex, pat]), 'Family')
})

test('family: pets are not people for "everyone", but stay in the member list', () => {
  const mochi = { id: 'mochi', kind: 'pet' as const }
  assert.deepEqual(familyOf([alex, mochi, maya, pat]).map(m => m.id), ['alex', 'maya'])
  assert.deepEqual(helpersLast([pat, mochi, alex]).map(m => m.id), ['mochi', 'alex', 'pat'])
})

test("family: a helper's own device shows them and the kids they look after", () => {
  const members = [alex, maya, leo, pat]
  assert.deepEqual(shownIds(members, 'pat', true), ['pat', 'leo'])
  assert.deepEqual(shownIds(members, 'pat', false), ['pat'], 'picking Pat on the wall shows only Pat')
  assert.deepEqual(shownIds(members, 'maya', true), ['maya'])
  assert.deepEqual(shownIds(members, null, true), [])
  const shown = shownIds(members, 'pat', true)
  assert.ok(showsFor(['leo', 'alex'], shown, false), "an event with Leo and a parent")
  assert.ok(showsFor(['pat'], shown, false))
  assert.ok(!showsFor(['maya'], shown, false))
  assert.ok(!showsFor(['alex'], shown, false), 'only for the parents')
  assert.ok(!showsFor([], shown, false), 'untagged family things')
  assert.ok(!showsFor([null], shown, false), 'Anyone chores')
  assert.ok(showsFor([], [], false), 'nobody picked: everything')
  assert.ok(showsFor([], ['maya'], true), "a kid's device still shows things for everyone")
  assert.ok(showsFor([null], ['maya'], true))
})
