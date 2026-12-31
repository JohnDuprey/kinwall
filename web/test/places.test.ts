import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capacityHint, byPrice, familiesRated, priceSortable, ratedLine, roundMoney, score, shareLine, splitLine, totalLine } from '../src/places.ts'
import type { VillagePlace, VillagePlaces } from '../src/trip-types.ts'

const fam = (n: string, mine = false) => ({ url: `https://${n}.example`, name: n, mine })
const place = (x: Partial<VillagePlace> = {}): VillagePlace => ({ id: 'p', kind: 'rental', name: 'Pine Cabin', town: null, url: null, image: null, sleeps: null, addedBy: fam('us', true), overall: null, ratings: [], stars: [], ...x })
const price = (basis: 'night' | 'stay' | 'week' | 'person' | null, amountMinor: number, fees: 'included' | 'extra' | 'unknown' = 'unknown', currency = 'USD') => ({ amountMinor, currency, basis, fees })
const split = (x: Partial<NonNullable<VillagePlaces['split']>> = {}) => ({ mode: 'family' as const, nights: 7, ways: 4, people: 12, ours: 4, missing: [], ...x })

test('scores and worked-out amounts are rounded sensibly, in the price’s own currency', () => {
  assert.equal(score(4), '4.0')
  assert.equal(roundMoney(61250, 'USD'), '$613')
  assert.equal(roundMoney(650, 'USD'), '$6.50')
  assert.equal(roundMoney(12000, 'JPY'), '¥12,000')
})

test('split by family says per family, and before fees when they come on top', () => {
  assert.equal(shareLine(place({ price: price('stay', 420000), total: 420000, each: 105000, ours: 105000 }), split()), 'about $1,050 per family')
  assert.equal(shareLine(place({ price: price('stay', 420000, 'extra'), total: 420000, each: 105000, ours: 105000 }), split()), 'about $1,050 per family, before fees')
  assert.equal(shareLine(place({ price: price('stay', 420000), total: 420000, each: 420000, ours: 420000 }), split({ ways: 1 })), null)
})

test('split by person shows one person’s amount and our share, or only the first until we say who’s coming', () => {
  const p = place({ price: price('stay', 420000), total: 420000, each: 35000, ours: 140000 })
  assert.equal(shareLine(p, split({ mode: 'person' })), 'about $350 a person, $1,400 for your family')
  assert.equal(shareLine({ ...p, ours: null }, split({ mode: 'person', ours: null })), 'about $350 a person')
})

test('a price listed by the person says only what our family pays', () => {
  const p = place({ price: price('person', 14500), total: null, each: 14500, ours: 58000 })
  assert.equal(shareLine(p, split({ mode: 'person' })), 'about $580 for your family')
  assert.equal(shareLine({ ...p, ours: null }, split({ mode: 'person' })), null)
})

test('a nightly price shows what the trip comes to; without dates only the listed price', () => {
  assert.equal(totalLine(place({ price: price('night', 30000), total: 210000 }), split()), 'about $2,100 for 7 nights')
  assert.equal(totalLine(place({ price: price('person', 20000), total: 240000 }), split()), 'about $2,400 for 12 people')
  assert.equal(totalLine(place({ price: price('night', 30000), total: null }), split({ nights: null })), null)
  assert.equal(shareLine(place({ price: price('night', 30000), total: null, each: null, ours: null }), split({ nights: null })), null)
})

test('on a device without amounts there’s nothing to say about them', () => {
  assert.equal(totalLine(place(), split()), null)
  assert.equal(shareLine(place(), split()), null)
})

test('another family with one rating so far is still rating, never one of four', () => {
  assert.equal(ratedLine({ family: fam('b'), average: 5, rated: 1, of: 4 }), 'Still rating')
  assert.equal(ratedLine({ family: fam('b'), average: 5, rated: 1, of: 1 }), 'Done rating')
  assert.equal(ratedLine({ family: fam('b'), average: 5, rated: 3, of: 4 }), '3 of 4 rated')
  for (const rated of [1, 3]) assert.equal(ratedLine({ family: fam('b'), average: 5, rated, of: null }), 'Has rated') // no headcount yet: never 'Done rating'
  assert.equal(ratedLine({ family: fam('us', true), average: 5, rated: 1, of: 4 }), '1 of 4 rated')
  assert.equal(ratedLine({ family: fam('b'), average: null, rated: 0, of: 4 }), 'Not yet')
})

test('sorting by price needs one currency, and puts a place without a total last', () => {
  const a = place({ id: 'a', price: price('stay', 300), total: 300 }), b = place({ id: 'b', price: price('night', 100), total: 200 }), c = place({ id: 'c', price: null, total: null })
  assert.ok(priceSortable([a, b, c]))
  assert.ok(!priceSortable([a, place({ price: price('stay', 1, 'unknown', 'EUR'), total: 1 })]))
  assert.deepEqual(byPrice([c, a, b]).map(p => p.id), ['b', 'a', 'c'])
})

test('families that rated count once however many places they rated', () => {
  const us = fam('us', true), b = fam('b')
  const v = { families: [us, b], places: [1, 2].map(() => place({ ratings: [{ family: us, average: 4, rated: 1, of: 2 }, { family: b, average: null, rated: 0, of: 2 }] })) } as unknown as VillagePlaces
  assert.equal(familiesRated(v), 1)
})

test('split description uses family or person counts, singular forms and no empty split', () => {
  assert.equal(splitLine(split({ ways: 2 })), 'Split evenly between 2 families.')
  assert.equal(splitLine(split({ ways: 1 })), 'Split evenly between 1 family.')
  assert.equal(splitLine(split({ mode: 'person', people: 7 })), 'Split between 7 people. Each family pays for its own.')
  assert.equal(splitLine(split({ mode: 'person', people: 1 })), 'Split between 1 person. Each family pays for its own.')
  assert.equal(splitLine(split({ ways: 0, people: 0 })), null)
  assert.equal(splitLine(split({ mode: 'person', people: 0 })), null)
})

test('capacity hint uses the known count in either mode without exposing absent headcounts', () => {
  for (const mode of ['family', 'person'] as const) {
    assert.equal(capacityHint(place({ sleeps: 6 }), split({ mode, people: 7 })), 'Too small for all 7 people')
    assert.equal(capacityHint(place({ sleeps: 7 }), split({ mode, people: 7 })), null)
    assert.equal(capacityHint(place(), split({ mode, people: 7 })), null)
    assert.equal(capacityHint(place({ sleeps: 6 }), split({ mode, people: 7, missing: [fam('ours', true)] })), 'Too small: 7 people so far')
    assert.equal(capacityHint(place({ sleeps: 6 }), split({ mode, people: 0 })), null)
    assert.equal(capacityHint(place({ sleeps: 6 }), null), null)
  }
})
