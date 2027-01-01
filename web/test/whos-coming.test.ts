import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadComponent } from './helpers/render.ts'

const stub = () => null
const { WhosComing } = loadComponent('../../src/TripPlaces.tsx', {
  './a11y.tsx': {}, './api.ts': {}, './dialog.tsx': {}, './Face': { Face: stub }, './icons.tsx': {},
  './AppContext.tsx': { useApp: () => ({ members: [{ id: 'alex', name: 'Alex' }] }) },
  './i18n.ts': { t: (s: string) => s },
  './PickField.tsx': { __esModule: true, default: () => h('button', null, 'Pick people') },
  './places.ts': {}, './Village.tsx': {}, './Sheet.tsx': {}, './StayShare.tsx': {}, './trips.ts': {}, './Trips.tsx': {}, './useFamilyLabel.ts': {},
  './tripShared.tsx': { Labeled: ({ label, children }: any) => h('label', null, label, children('people')) },
})
const render = (answer: string | null, memberIds: string[], overview = true) => renderToStaticMarkup(h(WhosComing, {
  t_: { trip: { id: 'trip', memberIds }, save() {}, busy: false }, answer, overview,
}))

for (const [name, answer, people, visible] of [
  ['unanswered', null, [], true], ['unanswered with people', null, ['alex'], true],
  ['Going with nobody picked', 'yes', [], true], ['Going with people picked', 'yes', ['alex'], false],
  ['Maybe with nobody picked', 'maybe', [], true], ['Maybe with people picked', 'maybe', ['alex'], false],
  ['Can’t go', 'no', [], false], ['Can’t go with previous picks', 'no', ['alex'], false],
] as const) {
  test(`overview who’s coming: ${name}`, () => {
    const html = render(answer, [...people])
    if (visible) assert.match(html, /Who’s coming from your family/)
    else assert.equal(html, '', 'remove the card itself, leaving no empty wrapper')
  })
}

test('Families picker remains available for every answer, with current privacy text', () => {
  for (const answer of [null, 'yes', 'maybe', 'no']) {
    const html = render(answer, ['alex'], false)
    assert.match(html, /Who’s coming from your family/)
    assert.ok(html.includes(answer === 'yes' || answer === 'maybe'
      ? 'Other families see how many of you are coming, never who.'
      : 'Once you answer Going or Maybe, other families see how many of you are coming, never who.'))
    if (answer === 'yes' || answer === 'maybe') assert.doesNotMatch(html, /Once you answer/)
  }
})
