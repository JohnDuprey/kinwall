// node --test test/ (npm test). Cooking mode: plain-text steps, timers and a step's ingredients.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cookingSteps, findDurations, saveStep, savedStep, stepIngredients, stepTimers } from '../src/cooking.ts'

const texts = (instructions: string) => cookingSteps({ instructions }).map(s => s.text)

test('cookingSteps: structured steps win; plain text splits by line, numbering dropped', () => {
  const steps = [{ text: 'Boil', bullets: ['Salt the water'] }]
  assert.equal(cookingSteps({ steps, instructions: 'ignored' }), steps)
  assert.deepEqual(texts('1. Heat oil\n2) Add 1.5 cups rice\n\nStep 3: Simmer'), ['Heat oil', 'Add 1.5 cups rice', 'Simmer'])
  assert.deepEqual(texts('1.5 cups flour, sifted\nMix well'), ['1.5 cups flour, sifted', 'Mix well'])
  assert.deepEqual(texts('Roast at 425°F. Serve with rice! Enjoy'), ['Roast at 425°F.', 'Serve with rice!', 'Enjoy'])
  assert.deepEqual(texts(''), [])
  assert.deepEqual(cookingSteps({ steps: [], instructions: null }), [])
})

test('findDurations: minutes, hours, seconds and ranges (to the high end, checked at the low end)', () => {
  assert.deepEqual(findDurations('Simmer for 10 minutes, then rest 30 seconds.'), [{ label: '10 min', seconds: 600 }, { label: '30 sec', seconds: 30 }])
  assert.deepEqual(findDurations('Bake 5-7 min'), [{ label: '5–7 min', seconds: 420, check: 300 }])
  assert.deepEqual(findDurations('cook 15–20 Minutes or 8 to 10 mins'), [{ label: '15–20 min', seconds: 1200, check: 900 }, { label: '8–10 min', seconds: 600, check: 480 }])
  assert.deepEqual(findDurations('Sear 2–3 min per side, rise 1-1.5 hours, whisk 30-45 seconds'), [
    { label: '2–3 min', seconds: 180, check: 120 }, { label: '1–1.5 hr', seconds: 5400, check: 3600 }, { label: '30–45 sec', seconds: 45, check: 30 },
  ])
  assert.deepEqual(findDurations('Rest 10-10 min, or 7-5 min'), [{ label: '10–10 min', seconds: 600 }, { label: '7–5 min', seconds: 420 }], 'not a real range: one time')
  assert.deepEqual(findDurations('Chill 1 hour. A 1.5 hr rise. A 10-minute rest.'), [{ label: '1 hr', seconds: 3600 }, { label: '1.5 hr', seconds: 5400 }, { label: '10 min', seconds: 600 }])
  assert.deepEqual(findDurations('Stir 2 minutes; stir 2 minutes more'), [{ label: '2 min', seconds: 120 }])
  assert.deepEqual(findDurations('Heat to 425°F, 2 cups, 3 mint leaves, 0 min'), [])
})

test('stepIngredients: whole names or their last word, case- and plural-insensitive', () => {
  const ingredients = ['Yellow onion', 'Olive oil', 'Tomatoes', 'Chicken broth', 'Salt', 'Eggs'].map(name => ({ name }))
  const names = (text: string, bullets: string[] = []) => stepIngredients({ text, bullets }, ingredients).map(i => i.name)
  assert.deepEqual(names('Soften the ONIONS in olive oil.', ['Add a tomato']), ['Yellow onion', 'Olive oil', 'Tomatoes'])
  assert.deepEqual(names('Season with salt; beat the egg.'), ['Salt', 'Eggs'])
  assert.deepEqual(names('Add the broth'), ['Chicken broth'])
  assert.deepEqual(names('Salted butter and oilcloth'), [])
})

test('stepTimers: a step\'s own timers, named, win over durations found in its text', () => {
  const text = 'Roast 25 minutes, then rest 5 minutes.'
  assert.deepEqual(stepTimers({ text, bullets: [], timers: [{ name: 'Veggies', minutes: 20 }, { name: null, minutes: 1.5 }] }), [
    { label: 'Veggies · 20 min', seconds: 1200 },
    { label: '1.5 min', seconds: 90 },
  ])
  assert.deepEqual(stepTimers({ text, bullets: [], timers: [] }), [{ label: 'Roast · 25 min', seconds: 1500 }, { label: 'Rest · 5 min', seconds: 300 }])
  assert.deepEqual(stepTimers({ text: 'Plate.', bullets: ['Bake 10 min'] }), [{ label: 'Bake · 10 min', seconds: 600 }], 'steps saved before timers')
  // Unnamed timers get a name from the words that start their part of the sentence.
  assert.deepEqual(stepTimers({ text: 'Bring the rice to a boil.', bullets: ['Cover, turn the heat to low and simmer 18-20 minutes.', 'Rest off the heat for 5 minutes, then fluff.'] }), [
    { label: 'Simmer · 18–20 min', seconds: 1200, check: 1080 }, { label: 'Rest · 5 min', seconds: 300 },
  ])
  assert.deepEqual(stepTimers({ text: 'For 10 minutes, stir.', bullets: [] }), [{ label: '10 min', seconds: 600 }], 'no name from a filler word')
  // A meal kit's timer is one number; its text may give the range ("Roast 15–20 min").
  assert.deepEqual(stepTimers({ text: 'Roast 15–20 minutes, then broil 2 min.', bullets: [], timers: [{ name: 'Veggies', minutes: 15 }, { name: null, minutes: 2 }] }), [
    { label: 'Veggies · 15–20 min', seconds: 1200, check: 900 },
    { label: 'Broil · 2 min', seconds: 120 },
  ])
})

test('savedStep: the step you left off on, forgotten after 12 hours', () => {
  const store = new Map<string, string>()
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } })
  const at = Date.UTC(2026, 9, 15, 17)
  saveStep('r1', 3, at)
  assert.equal(savedStep('r1', at + 3600_000), 3)
  assert.equal(savedStep('r1', at + 12 * 3600_000), 0, 'that dinner is over')
  saveStep('r1', null)
  assert.equal(savedStep('r1', at), 0)
  store.set('kinwall.cookingStep.r2', '4') // saved before it had a time
  assert.equal(savedStep('r2', at), 0)
})

test('cookingSteps: a typed recipe reads as the same numbered steps in its view and in cooking mode', () => {
  assert.deepEqual(texts('Whisk the flour and milk. Fold in the blueberries. Cook on a hot griddle.'), ['Whisk the flour and milk.', 'Fold in the blueberries.', 'Cook on a hot griddle.'])
  assert.deepEqual(texts('1. Whisk\n2. Fold\n3. Cook'), ['Whisk', 'Fold', 'Cook'])
})

const owner = 'Remove the baking dish from the oven and let it cool for at least 5 minutes. Right before serving, dust with powdered sugar if desired. Serve warm with maple syrup if desired.'

test('stepTimers: "let it cool" is named by the action, and a weak opener without one gets no name', () => {
  const label = (text: string) => stepTimers({ text, bullets: [] }).map(d => d.label)
  assert.deepEqual(label(owner), ['Cool · 5 min'])
  assert.deepEqual(label('Let the dough rest 30 minutes.'), ['Rest · 30 min'])
  assert.deepEqual(label('Let the pizza dough rest 30 minutes.'), ['Rest · 30 min'])
  assert.deepEqual(label('Cover and allow to rise for 1 hour.'), ['Rise · 1 hr'])
  assert.deepEqual(label('Let stand 10 minutes.'), ['Stand · 10 min'])
  assert.deepEqual(label('Leave to cool for 20 minutes.'), ['Cool · 20 min'])
  assert.deepEqual(label('Let sit 5 minutes.'), ['Sit · 5 min'])
  assert.deepEqual(label('Leave them to soak 2 hours.'), ['Soak · 2 hr'])
  assert.deepEqual(label('Continue cooking 5 min.'), ['Cook · 5 min'])
  assert.deepEqual(label('Continue to simmer 5 minutes.'), ['Simmer · 5 min'])
  assert.deepEqual(label('Continue baking 10 minutes.'), ['Bake · 10 min'])
  assert.deepEqual(label('Keep stirring 2 minutes.'), ['Stir · 2 min'])
  // No action to name: just the time, never a wrong name.
  assert.deepEqual(label('Keep warm for up to 30 minutes.'), ['30 min'])
  assert.deepEqual(label('Set aside for 10 minutes.'), ['10 min'])
  assert.deepEqual(label('Return to the oven for 5 minutes.'), ['5 min'])
  assert.deepEqual(label('At least 5 minutes.'), ['5 min'])
  assert.deepEqual(label('Once the oil is hot fry 2 minutes.'), ['2 min'])
  assert.deepEqual(label('It needs 5 minutes.'), ['5 min'])
  assert.deepEqual(label('Let it go 5 minutes.'), ['5 min'])
  assert.deepEqual(label('Continue for 5 minutes.'), ['5 min'])
  // Good names stay as they were; other languages keep their first word.
  assert.deepEqual(label('Simmer 10 minutes, then broil 2 min. Bake 20 minutes.'), ['Simmer · 10 min', 'Broil · 2 min', 'Bake · 20 min'])
  assert.deepEqual(label('Hornear 20 minutos.'), [])
  assert.deepEqual(label('Backen 20 min.'), ['Backen · 20 min'])
})

test('stepIngredients: a qualified last word ("powdered sugar") is not another kind ("granulated sugar")', () => {
  const ingredients = ['Bread', 'Eggs', 'Pumpkin puree', 'Granulated sugar', 'Packed brown sugar', 'Powdered sugar, for dusting', 'Maple syrup (optional)', 'Yellow onion'].map(name => ({ name }))
  const names = (text: string) => stepIngredients({ text, bullets: [] }, ingredients).map(i => i.name)
  assert.deepEqual(names(owner), ['Powdered sugar, for dusting', 'Maple syrup (optional)'])
  const sugars = ['Granulated sugar', 'Packed brown sugar', 'Powdered sugar, for dusting']
  assert.deepEqual(names('Whisk in the sugar.'), sugars)
  assert.deepEqual(names('Add both sugars.'), sugars)
  assert.deepEqual(names('Add sugar.'), sugars)
  assert.deepEqual(names('Sprinkle the remaining sugar on top.'), sugars, 'a word that names no ingredient still matches every sugar')
  assert.deepEqual(names('Add the granulated sugar.'), ['Granulated sugar'])
  assert.deepEqual(names('Stir in the brown sugar.'), sugars, 'limit: a partial name falls back to every sugar')
  assert.deepEqual(names('Add the chopped onion.'), ['Yellow onion'])
  assert.deepEqual(names('Add the onion and powdered sugar.'), ['Powdered sugar, for dusting', 'Yellow onion'])
})

test('stepIngredients: real names with amounts, notes and adjectives still match', () => {
  const ingredients = ['Unsalted butter', '(1/2 stick) unsalted butter, melted', 'day-old loaf brioche (about 1 pound), cut into 1-inch pieces',
    'granulated sugar', 'packed brown sugar', 'Powdered sugar (optional)', 'Maple syrup, for serving (optional)', 'all-purpose flour', 'large eggs',
    'boneless, skinless chicken breasts', '(14 oz) can black beans', '(1/2 stick) butter'].map(name => ({ name }))
  const names = (text: string) => stepIngredients({ text, bullets: [] }, ingredients).map(i => i.name)
  assert.deepEqual(names(owner), ['Powdered sugar (optional)', 'Maple syrup, for serving (optional)'])
  assert.deepEqual(names('Drizzle with the butter.'), ['Unsalted butter', '(1/2 stick) unsalted butter, melted', '(1/2 stick) butter'])
  assert.deepEqual(names('Tear the brioche and whisk the eggs with the flour.'), ['day-old loaf brioche (about 1 pound), cut into 1-inch pieces', 'all-purpose flour', 'large eggs'])
  assert.deepEqual(names('Season the chicken breasts with salt.'), ['boneless, skinless chicken breasts'])
  assert.deepEqual(names('Add the black beans and butter.'), ['Unsalted butter', '(1/2 stick) unsalted butter, melted', '(14 oz) can black beans', '(1/2 stick) butter'])
  assert.deepEqual(names('Use large pans.'), [], 'an adjective alone is not an ingredient')
})
