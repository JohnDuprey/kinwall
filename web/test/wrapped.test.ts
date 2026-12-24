// node --test test/ (npm test). Kinwall Wrapped: its seasons and the slides a year becomes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerSeason, buildSlides, shareBlock, shareLines, summaryStats, wrappedYear } from '../src/wrapped.ts'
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

test('the banner and the Newscast item run Dec 20 to Jan 15', () => {
  assert.deepEqual(['12-19', '12-20', '01-01', '01-15', '01-16'].map(d => bannerSeason(`2026-${d}`)), [false, true, true, true, false])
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

test('dinners: new dinners first, then flavor and best-rated; cooked the most only for a real repeat', async () => {
  const long = 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon'
  const base = await mockWrapped(2026, null)
  const keys = (w: typeof base) => buildSlides(w, family).map(s => s.key).filter(k => ['dinners', 'flavor', 'bestNew', 'cookedMost'].includes(k))
  assert.deepEqual(keys(base), ['dinners', 'flavor', 'bestNew', 'cookedMost'])
  const slides = buildSlides(base, family)
  assert.equal(slides.find(s => s.key === 'dinners')?.kicker, 'New dinners tried')
  assert.equal(slides.find(s => s.key === 'flavor')?.unit, 'Tex-Mex night won: 31 dinners')
  // The summary (and so the share image) leads with the count, never a long name.
  assert.ok(summaryStats(base).some(s => s.label === 'new dinners tried' && s.value === '112'))
  assert.ok(!summaryStats(base).some(s => s.value === long))
  // One-offs only: no "cooked the most", even if the server sent one.
  const once = { ...base, dinners: { ...base.dinners!, top: [{ title: long, recipeId: 'x', count: 1 }] } }
  assert.deepEqual(keys(once), ['dinners', 'flavor', 'bestNew'])
  // Nothing new this year: the count of dinners at home leads instead.
  const old = { ...base, dinners: { ...base.dinners!, newRecipes: 0, top: [] } }
  assert.equal(buildSlides(old, family).find(s => s.key === 'dinners')?.kicker, 'Dinners at home')
  assert.equal(buildSlides(base, family).at(-1)?.big, 'Thanks, everyone')
})

test('shareLines: a long value wraps to at most two lines and shrinks to fit', () => {
  const measure = (text: string, size: number) => text.length * size * 0.5 // a fake font: half the size per character
  const fit = shareLines(measure, 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon', 96, 400)
  assert.ok(fit.lines.length <= 2)
  assert.ok(fit.size < 96)
  assert.ok(fit.lines.every(l => measure(l, fit.size) <= 400), JSON.stringify(fit))
  assert.equal(fit.lines.join(' '), 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon')
  assert.deepEqual(shareLines(measure, '1,284', 96, 400), { lines: ['1,284'], size: 96 })
})

test('shareBlock: a long dinner name takes more lines to stay big, within the tile', () => {
  const measure = (text: string, size: number) => text.length * size * 0.5
  const name = 'Grandma’s slow-roasted tomato and basil soup with grilled cheese' // 63 characters
  const fit = shareBlock(measure, name, 52, 364, 116) // the story image's tile
  assert.ok(fit.size >= 30, JSON.stringify(fit)) // two lines alone would be about 22px
  assert.ok(fit.lines.length * fit.size * 1.1 <= 116, JSON.stringify(fit))
  assert.ok(fit.lines.every(l => measure(l, fit.size) <= 364), JSON.stringify(fit))
  assert.equal(fit.lines.join(' '), name)
  assert.deepEqual(shareBlock(measure, 'Tacos', 52, 364, 116), { lines: ['Tacos'], size: 52 })
})
