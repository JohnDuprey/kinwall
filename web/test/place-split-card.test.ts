import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponent } from './helpers/render.ts'
import * as words from '../src/places.ts'
import { t, tn } from '../src/i18n.ts'

let rsvps: any[] = []
const { SplitCard, PlaceBody } = loadComponent('../../src/TripPlaces.tsx', {
  './a11y.tsx': { Segmented: ({ options }: any) => h('div', { role: 'group' }, options.map((o: any) => h('button', { key: o.key }, o.label))) },
  './api.ts': {}, './AppContext.tsx': {}, './dialog.tsx': {}, './Face': {}, './icons.tsx': {},
  './i18n.ts': { t, tn }, './PickField.tsx': {}, './places.ts': words, './Sheet.tsx': {}, './StayShare.tsx': {}, './trips.ts': { kindLabel: () => 'Rental', priceLabel: () => '$1,908', STAY_EMOJI: {} },
  './tripShared.tsx': {}, './Trips.tsx': { tripHref: () => '#families' },
  './useFamilyLabel.ts': { useFamilyLabel: () => (f: any) => f.name },
  './Village.tsx': { useTripTalk: () => [{ rsvps }] },
})
const us = { url: 'https://ours.example', name: 'Our Family', mine: true }
const other = { url: 'https://friends.example', name: 'Our Family', mine: false }
const render = (canManage = false, mode = 'family', extra: any = {}) => renderToStaticMarkup(h(SplitCard, {
  trip: { id: 'trip' }, v: { canManage, families: [us, other], places: [{ price: { basis: 'stay' } }] },
  split: { mode, ways: 2, people: 7, missing: [], nights: 7, ...extra }, busy: false, run() {},
}))

test('invited families get a heading and one split line; sharing families keep the switch and privacy hint', () => {
  rsvps = []
  for (const mode of ['family', 'person']) {
    const invited = render(false, mode)
    assert.match(invited, /Splitting the cost/)
    assert.doesNotMatch(invited, /Split by family|Split by person|Every family sees/)
    assert.equal((invited.match(/<p /g) ?? []).length, 1)
    const sharing = render(true, mode)
    assert.match(sharing, /Split by family/)
    assert.match(sharing, /Split by person/)
    assert.match(sharing, /Every family sees the same split. Only grown-ups see prices./)
  }
})

test('the exclusion hint appears only for a family on this trip answering Can’t go', () => {
  rsvps = [{ family: other, mine: false, answer: 'yes' }]
  assert.doesNotMatch(render(), /aren&#x27;t counted/)
  for (const family of [us, other]) {
    rsvps = [{ family, mine: family.mine, answer: 'no' }]
    assert.match(render(), /Families who can&#x27;t go aren&#x27;t counted./)
  }
  rsvps = [{ family: { url: 'https://removed.example' }, mine: false, answer: 'no' }]
  assert.doesNotMatch(render(), /aren&#x27;t counted/)
})

test('no split card when nobody attends; headcount prompts remain while counts are missing', () => {
  rsvps = []
  assert.equal(render(false, 'family', { ways: 0, people: 0 }), '')
  assert.match(render(false, 'person', { missing: [us, other], people: 0 }), /Say who’s coming/)
  assert.match(render(false, 'person', { missing: [us, other], people: 0 }), /They haven’t said how many are coming/)
  assert.doesNotMatch(render(false, 'person', { missing: [us, other], people: 0 }), /Split between 0/)
})

test('a place that is too small has a warning chip, first among its chips and in words; others have none', () => {
  const card = (sleeps: number | null, split: any, chosen: string | null = 'p') => renderToStaticMarkup(h(PlaceBody, {
    trip: { id: 'trip' }, p: { id: 'p', kind: 'rental', name: 'Seagrass Cottage', town: 'Harbor Point', sleeps, image: null, addedBy: other, overall: null, ratings: [], stars: [] },
    v: { chosen, split, places: [] },
  }))
  const split = { mode: 'family', ways: 2, people: 7, missing: [], nights: 7 }
  const small = card(6, split)
  assert.match(small, /class="outing-tags"><span class="chip chip-static place-small"><span aria-hidden="true">⚠️<\/span> Too small for all 7 people<\/span><span class="chip chip-static trip-badge">✓ Chosen/)
  assert.match(small, /class="place-dim">Harbor Point · Sleeps 6<\/span>/)
  assert.match(card(6, { ...split, missing: [other] }), /Too small: 7 people so far/)
  for (const html of [card(7, split), card(null, split), card(6, null)]) assert.doesNotMatch(html, /Too small|place-small/) // no split comes to a kid's or a wall device
})
