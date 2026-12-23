// node --test test/ (npm test). Kinwall Wrapped: its seasons and the slides a year becomes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerSeason, buildSlides, newscastSeason, summaryStats, wrappedYear } from '../src/wrapped.ts'
import { mockWrapped } from '../src/mock-wrapped.ts'

const family = [
  { id: 'm1', name: 'Alex', color: '#3a86ff', avatar: '👩' },
  { id: 'm2', name: 'Sam', color: '#ff006e', avatar: '👨' },
  { id: 'm3', name: 'Maya', color: '#8338ec', avatar: '👧' },
  { id: 'm4', name: 'Leo', color: '#fb5607', avatar: '👦' },
  { id: 'pet1', name: 'Mochi', color: '#999', avatar: '🐕', kind: 'pet' as const },
  { id: 'pet2', name: 'Pepper', color: '#999', avatar: '🐈', kind: 'pet' as const },
]

test('wrappedYear: this year from Dec 20, else last year', () => {
  assert.equal(wrappedYear('2026-12-19'), 2025)
  assert.equal(wrappedYear('2026-12-20'), 2026)
  assert.equal(wrappedYear('2026-12-31'), 2026)
  assert.equal(wrappedYear('2027-01-15'), 2026)
})

test('the banner runs Dec 20 to Jan 15, the Newscast item Jan 1 to Jan 15', () => {
  assert.deepEqual(['12-19', '12-20', '01-01', '01-15', '01-16'].map(d => bannerSeason(`2026-${d}`)), [false, true, true, true, false])
  assert.deepEqual(['12-31', '01-01', '01-15', '01-16'].map(d => newscastSeason(`2026-${d}`)), [false, true, true, false])
})

test('summaryStats: never money, check-ins or places, at most four', async () => {
  for (const id of [null, 'm1', 'm3']) {
    const stats = summaryStats(await mockWrapped(2026, id))
    assert.ok(stats.length > 0 && stats.length <= 4)
    const text = stats.map(s => `${s.value} ${s.label}`).join(' ')
    assert.doesNotMatch(text, /\$|check-in|night|outing|spent/i)
  }
})

test('buildSlides: counts in the family order, pets thanked not ranked, private parts tagged', async () => {
  const slides = buildSlides(await mockWrapped(2026, null), family)
  assert.equal(slides[0].key, 'intro')
  assert.equal(slides.at(-1)?.key, 'outro')
  const chores = slides.find(s => s.key === 'chores')
  assert.deepEqual(chores?.bars?.map(b => b.key), ['m1', 'm2', 'm3', 'm4']) // not sorted by count
  const pets = slides.find(s => s.key === 'pets')
  assert.equal(pets?.tag, 'pets')
  assert.ok(pets?.bars?.every(b => b.key.startsWith('pet')))
  assert.equal(slides.find(s => s.key === 'home')?.tag, 'grownups')
  assert.ok(!slides.some(s => s.key === 'checkIns')) // only on a person's own year
  assert.ok(!slides.some(s => /winner|#1|1st|beat|ahead of|place/i.test(`${s.kicker} ${s.unit} ${s.line ?? ''}`)))
})

test('buildSlides: a person’s own year leads with them and keeps check-ins to themselves', async () => {
  const slides = buildSlides(await mockWrapped(2026, 'm1'), family)
  assert.deepEqual(slides[0].lead, { member: family[0] })
  assert.equal(slides.find(s => s.key === 'checkIns')?.tag, 'self')
  assert.ok(!slides.some(s => s.key === 'pets' && s.bars?.some(b => !b.key.startsWith('pet'))))
})
