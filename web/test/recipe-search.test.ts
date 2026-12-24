// node --test test/ (npm test). Finding a recipe: the library search and the meal sheet's picker.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basicKey, hasType, matchBasic, pickerRecipes, recipeMatches, typeChoice, typeValue } from '../src/recipe-search.ts'

const recipe = (id: string, name: string, ingredients: string[] = [], archived = false, description: string | null = null) =>
  ({ id, name, description, archived, ingredients: ingredients.map(name => ({ name })) })

test('recipe pickers put on-hand meal kits first, oldest arrived box first', () => {
  const kit = (receivedOn: string) => [{ receivedOn, cookBy: '2026-11-27', left: 1 }]
  const recipes = [recipe('plain', 'Apple pie'), { ...recipe('new', 'Chicken'), kits: kit('2026-11-20') }, { ...recipe('old', 'Tacos'), kits: kit('2026-11-18') }]
  assert.deepEqual(pickerRecipes(recipes, '').map(r => r.id), ['old', 'new', 'plain'])
  assert.deepEqual(pickerRecipes(recipes, 'chicken').map(r => r.id), ['new'])
})

test('recipeMatches: name, description or an ingredient, any case; blank matches all', () => {
  const tacos = recipe('1', 'Fish tacos', ['Cod', 'Lime'], false, 'Friday favorite')
  assert.ok(recipeMatches(tacos, 'TACO'))
  assert.ok(recipeMatches(tacos, 'lime'))
  assert.ok(recipeMatches(tacos, 'friday'))
  assert.ok(recipeMatches(tacos, '  '))
  assert.ok(!recipeMatches(tacos, 'pasta'))
})

test('pickerRecipes: matches by name, skips archived unless it is the current one, sorted by name', () => {
  const all = [recipe('1', 'soup', ['Leek']), recipe('2', 'Apple pie', ['Apple']), recipe('3', 'Old stew', [], true), recipe('4', 'Banana bread', ['Banana'])]
  assert.deepEqual(pickerRecipes(all, '').map(r => r.id), ['2', '4', '1'])
  assert.deepEqual(pickerRecipes(all, '', '3').map(r => r.id), ['2', '4', '3', '1'])
  assert.deepEqual(pickerRecipes(all, 'leek').map(r => r.id), ['1'])
  assert.deepEqual(pickerRecipes(all, 'zzz'), [])
})

test('pickerRecipes: anyone\'s favorites come first, each group by name', () => {
  const all = [recipe('1', 'Apple pie'), { ...recipe('2', 'Tacos'), favoritedBy: ['m2'] }, { ...recipe('3', 'Banana bread'), favoritedBy: [] }, { ...recipe('4', 'Pancakes'), favoritedBy: ['m3', 'm4'] }]
  assert.deepEqual(pickerRecipes(all, '').map(r => r.id), ['4', '2', '1', '3'])
})

test('pickerRecipes: basics stay out unless asked for, or already chosen', () => {
  const all = [recipe('1', 'Tacos'), { ...recipe('2', 'Taco seasoning'), kind: 'basic' as const }, { ...recipe('3', 'Pizza dough'), kind: 'basic' as const }]
  assert.deepEqual(pickerRecipes(all, '').map(r => r.id), ['1'])
  assert.deepEqual(pickerRecipes(all, 'taco').map(r => r.id), ['1'])
  assert.deepEqual(pickerRecipes(all, 'taco', null, true).map(r => r.id), ['2', '1'])
  assert.deepEqual(pickerRecipes(all, '', '3').map(r => r.id), ['3', '1'])
})

test('pickerRecipes: sides and desserts can be planned by hand; only main dishes are swap suggestions', async () => {
  const { mainDish } = await import('../src/recipe-search.ts')
  const all = (['meal', 'side', 'dessert', 'basic'] as const).map((kind, i) => ({ ...recipe(`${i}`, kind), kind }))
  assert.deepEqual(pickerRecipes(all, '').map(r => r.kind), ['dessert', 'meal', 'side'])
  assert.deepEqual(all.filter(mainDish).map(r => r.kind), ['meal'])
  assert.ok(mainDish(recipe('old', 'Old recipe')))
})

test('basicKey: any case, punctuation and spacing; filler words like blend and mix drop out', () => {
  assert.equal(basicKey('Taco Seasoning'), 'taco seasoning')
  assert.equal(basicKey('  taco   seasoning blend '), 'taco seasoning')
  assert.equal(basicKey('Taco-Seasoning Mix'), 'taco seasoning')
  assert.equal(basicKey('Homemade pizza dough'), 'pizza dough')
  assert.equal(basicKey('Mix'), 'mix', 'a name that is only filler keeps it')
  assert.equal(basicKey('Crème fraîche'), 'crème fraîche')
})

test('matchBasic: one basic with the same key; none when several match or it is the recipe itself', () => {
  const basics = [{ id: 'b1', name: 'Taco seasoning' }, { id: 'b2', name: 'Pizza dough' }, { id: 'b3', name: 'Ranch' }, { id: 'b4', name: 'Ranch mix' }]
  assert.equal(matchBasic('Taco Seasoning Blend', basics)?.id, 'b1')
  assert.equal(matchBasic('pizza-dough', basics)?.id, 'b2')
  assert.equal(matchBasic('Taco', basics), null, 'a shorter name is another thing')
  assert.equal(matchBasic('Taco seasoning packet', basics), null)
  assert.equal(matchBasic('Ranch', basics), null, 'ambiguous')
  assert.equal(matchBasic('Taco seasoning', basics, 'b1'), null, 'not itself')
  assert.equal(matchBasic('', basics), null)
})

test('recipe browsing combines history filters and explicit sorts without mutating input', async () => {
  const { browseRecipes } = await import('../src/recipe-search.ts')
  const all = [
    { ...recipe('a', 'Apple'), createdAt: '2026-01-01', cookedCount: 2, lastCookedDate: '2026-10-01', favoritedBy: ['maya'] },
    { ...recipe('b', 'Bread'), createdAt: '2026-10-01', cookedCount: 0, lastCookedDate: null },
    { ...recipe('c', 'Curry'), createdAt: '2026-05-01', cookedCount: 4, lastCookedDate: '2026-09-01' },
  ]
  assert.deepEqual(browseRecipes(all, { sort: 'newest' }).map(r => r.id), ['b', 'c', 'a'])
  assert.deepEqual(browseRecipes(all, { sort: 'oldest' }).map(r => r.id), ['a', 'c', 'b'])
  assert.deepEqual(browseRecipes(all, { sort: 'most-cooked' }).map(r => r.id), ['c', 'a', 'b'])
  assert.deepEqual(browseRecipes(all, { sort: 'last-cooked' }).map(r => r.id), ['a', 'c', 'b'])
  assert.deepEqual(browseRecipes(all, { cooked: 'cooked', sort: 'newest' }).map(r => r.id), ['c', 'a'])
  assert.deepEqual(browseRecipes(all, { cooked: 'never' }).map(r => r.id), ['b'])
  assert.deepEqual(browseRecipes(all, { cooked: 'cooked', query: 'apple' }).map(r => r.id), ['a'])
  assert.deepEqual(all.map(r => r.id), ['a', 'b', 'c'])
  assert.deepEqual(browseRecipes([recipe('old', 'Old export')], { cooked: 'never' }).map(r => r.id), ['old'])
  assert.deepEqual(pickerRecipes(all, '', null, false, { sort: 'newest', cooked: 'cooked' }).map(r => r.id), ['c', 'a'])
})

test('week planner suggestions lead by default but explicit sorting takes precedence', () => {
  const all = [{ ...recipe('a', 'Apple'), createdAt: '2026-01-01' }, { ...recipe('b', 'Bread'), createdAt: '2026-05-01' }]
  const suggestedIds = new Set(['a'])
  assert.deepEqual(pickerRecipes(all, '', null, false, { sort: 'suggested', suggestedIds }).map(r => r.id), ['a', 'b'])
  assert.deepEqual(pickerRecipes(all, '', null, false, { sort: 'newest', suggestedIds }).map(r => r.id), ['b', 'a'])
})

test('recipe browsing matches all selected tags and combines them with ingredient search and history', async () => {
  const { browseRecipes, availableRecipeTagIds } = await import('../src/recipe-search.ts')
  const dinner = { id: 'dinner', name: 'Dinner' }
  const quick = { id: 'quick', name: 'Quick & Easy' }
  const all = [
    { ...recipe('tacos', 'Tuesday Tacos', ['Corn tortillas']), tags: [dinner, quick], cookedCount: 2 },
    { ...recipe('pizza', 'Garden vegetable pizza', ['Mozzarella']), tags: [dinner] },
    recipe('oats', 'Apple cinnamon oatmeal', ['Rolled oats']),
  ]
  assert.deepEqual(browseRecipes(all, { tagIds: [dinner.id] }).map(r => r.id), ['pizza', 'tacos'])
  assert.deepEqual(browseRecipes(all, { tagIds: [dinner.id, quick.id], query: 'TORTILLAS', cooked: 'cooked' }).map(r => r.id), ['tacos'])
  assert.deepEqual(browseRecipes(all, { tagIds: [dinner.id, quick.id], query: 'oats' }), [])
  assert.deepEqual(browseRecipes(all, { tagIds: [] }).map(r => r.id), ['oats', 'pizza', 'tacos'])
  assert.deepEqual(availableRecipeTagIds([dinner.id, quick.id], [{ ...quick, name: 'Weeknight meals' }]), [quick.id])
})

test('recipeSuggestions: names that start with the text, then a word that does, then any match', async () => {
  const { recipeSuggestions } = await import('../src/recipe-search.ts')
  const r = (name: string, archived = false) => ({ id: name, name, archived })
  const recipes = [r('Chicken pot pie'), r('Lemon chicken'), r('Chickpea wraps'), r('Spinach pasta'), r('Old chili', true), r('Peach cobbler')]
  assert.deepEqual(recipeSuggestions(recipes, 'chi').map(x => x.name), ['Chicken pot pie', 'Chickpea wraps', 'Lemon chicken'])
  assert.deepEqual(recipeSuggestions(recipes, 'ach').map(x => x.name), ['Peach cobbler', 'Spinach pasta'])
  assert.deepEqual(recipeSuggestions(recipes, '  '), [])
  assert.equal(recipeSuggestions(recipes, 'c', 2).length, 2)
})

test('a family type is its own type: kinds match only recipes without one', () => {
  const breakfast = { kind: 'side' as const, customType: { id: 'b' } }
  const beans = { kind: 'side' as const }
  assert.equal(hasType(breakfast, 'side'), false)
  assert.equal(hasType(beans, 'side'), true)
  assert.equal(hasType(breakfast, typeValue({ kind: 'side', customTypeId: 'b' })), true)
  assert.equal(hasType({}, 'meal'), true)
  assert.deepEqual(typeChoice(typeValue({ kind: 'side', customTypeId: 'b' })), { kind: 'side', customTypeId: 'b' })
  assert.deepEqual(typeChoice('dessert'), { kind: 'dessert', customTypeId: null })
})

test('recipeMatches: a tag or the notes match too, any case and part of a word', () => {
  const pasta = { ...recipe('1', 'Weeknight pasta'), tags: [{ id: 't1', name: 'Test kitchen' }], preparationNotes: 'Double the garlic' }
  assert.ok(recipeMatches(pasta, 'test'))
  assert.ok(recipeMatches(pasta, 'KITCH'))
  assert.ok(recipeMatches(pasta, 'garlic'))
  assert.ok(!recipeMatches(pasta, 'tacos'))
})
