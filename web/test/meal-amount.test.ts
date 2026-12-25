// Ingredient amounts as the meal and recipe sheets show them; stored data is untouched.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ingredientAmount, isPdfUrl, urlHost } from '../src/meal-date.ts'

test('ingredientAmount: kitchen fractions, units that agree with the amount', () => {
  assert.equal(ingredientAmount(2, 'ounce'), '2 ounces')
  assert.equal(ingredientAmount(10, 'ounces'), '10 ounces')
  assert.equal(ingredientAmount(1, 'ounces'), '1 ounce')
  assert.equal(ingredientAmount(0.5, 'cup'), '½ cup')
  assert.equal(ingredientAmount(1.5, 'cup'), '1½ cups')
  assert.equal(ingredientAmount(0.333333, 'cup'), '⅓ cup')
  assert.equal(ingredientAmount(2, 'tsp'), '2 tsp')
  assert.equal(ingredientAmount(4, 'fl oz'), '4 fl oz')
  assert.equal(ingredientAmount(2, 'bunch'), '2 bunches')
  assert.equal(ingredientAmount(1, 'bunches'), '1 bunch')
  assert.equal(ingredientAmount(1.1, 'lb'), '1.1 lb')
  assert.equal(ingredientAmount(3, null), '3')
  assert.equal(ingredientAmount(null, null, 'to taste'), 'to taste')
})

test('ingredientAmount: German units never get an English plural', () => {
  assert.equal(ingredientAmount(2, 'EL'), '2 EL')
  assert.equal(ingredientAmount(1.5, 'TL'), '1½ TL')
  assert.equal(ingredientAmount(2, 'Pck.'), '2 Pck.')
  assert.equal(ingredientAmount(3, 'Prise'), '3 Prisen')
  assert.equal(ingredientAmount(1, 'Dosen'), '1 Dose')
  assert.equal(ingredientAmount(0.5, 'Bund'), '½ Bund')
  assert.equal(ingredientAmount(2, 'Glas'), '2 Gläser')
  assert.equal(ingredientAmount(4, 'Päckchen'), '4 Päckchen')
  assert.equal(ingredientAmount(2, 'Liter'), '2 l')
  assert.equal(ingredientAmount(500, 'Milliliter'), '500 ml')
  assert.equal(ingredientAmount(null, 'EL'), 'EL')
  // Lowercase it's the English word.
  assert.equal(ingredientAmount(2, 'liter'), '2 liters')
})

test('isPdfUrl / urlHost', () => {
  assert.equal(isPdfUrl('https://img.example.com/cards/abc.PDF?v=2'), true)
  assert.equal(isPdfUrl('https://example.com/recipes/abc'), false)
  assert.equal(isPdfUrl('https://example.com/pdf?x=.pdf'), false)
  assert.equal(isPdfUrl('not a url'), false)
  assert.equal(urlHost('https://www.hellofresh.com/recipes/x'), 'hellofresh.com')
})

test('importSources: the page read, then the recipe\'s own source only when it\'s another site', async () => {
  const { importSources } = await import('../src/meal-date.ts')
  assert.deepEqual(importSources('https://another.kinwall.family/r/tacos', 'https://www.seriouseats.com/tacos'), { from: 'another.kinwall.family', source: 'seriouseats.com' })
  assert.deepEqual(importSources('https://another.kinwall.family/r/tacos', 'https://another.kinwall.family/r/tacos'), { from: 'another.kinwall.family', source: null }, 'their own recipe')
  assert.deepEqual(importSources('https://www.hellofresh.com/recipes/x', 'https://hellofresh.com/recipes/x'), { from: 'hellofresh.com', source: null })
  assert.deepEqual(importSources(undefined, 'https://example.com/toast'), { from: null, source: 'example.com' }, 'pasted text')
  assert.deepEqual(importSources('https://another.kinwall.family/r/tacos', null), { from: 'another.kinwall.family', source: null })
})

test('recipeTime / startBy', async () => {
  const { recipeTime, startBy } = await import('../src/meal-date.ts')
  assert.equal(recipeTime({ prepMinutes: 10, totalMinutes: 35 }), '35 min · 10 min prep')
  assert.equal(recipeTime({ totalMinutes: 90 }), '1 hr 30 min')
  assert.equal(recipeTime({ prepMinutes: null, totalMinutes: 120 }), '2 hr')
  assert.equal(recipeTime(null), '')
  assert.equal(startBy('18:00', 35), '17:25')
  assert.equal(startBy('00:10', 35), null)
  assert.equal(startBy(null, 35), null)
  assert.equal(startBy('18:00', null), null)
})

test('mealForMember: eaters, the cook, and meals with nobody picked', async () => {
  const { mealForMember } = await import('../src/meal-date.ts')
  const meal = (eaterIds: string[], cook: string | null = null) => ({ eaterIds, assigneeMemberId: cook })
  assert.equal(mealForMember(meal(['a', 'b']), null), true)
  assert.equal(mealForMember(meal(['a', 'b']), 'a'), true)
  assert.equal(mealForMember(meal(['a', 'b']), 'c'), false)
  assert.equal(mealForMember(meal(['a'], 'c'), 'c'), true)
  assert.equal(mealForMember(meal([]), 'c'), true)
})

test('httpsHref: only an https page becomes a link', async () => {
  const { httpsHref } = await import('../src/meal-date.ts')
  assert.equal(httpsHref('https://another.kinwall.family/r/tacos'), 'https://another.kinwall.family/r/tacos')
  assert.equal(httpsHref('javascript:alert(1)'), undefined)
  assert.equal(httpsHref('http://example.com/'), undefined)
  assert.equal(httpsHref('not a url'), undefined)
  assert.equal(httpsHref(undefined), undefined)
})

test('previewIngredients: an import preview lists like a saved recipe, amounts as written', async () => {
  const { previewIngredients } = await import('../src/meal-date.ts')
  const rows = previewIngredients({ ingredients: [
    { text: '2 cups flour', name: 'flour', quantity: 2, unit: 'cups' },
    { text: 'Salt', name: '', quantity: null, unit: null, qualifier: 'to taste', preparation: 'fine' },
  ] })
  assert.deepEqual(rows.map(r => [r.id, r.name, r.quantity, r.unit, r.qualifier, r.preparation, r.scalable]), [
    ['0', 'flour', 2, 'cups', null, null, false],
    ['1', 'Salt', null, null, 'to taste', 'fine', false], // no parsed name: the line as written
  ])
})
