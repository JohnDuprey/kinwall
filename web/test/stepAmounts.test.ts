// node --test test/ (npm test). Amounts in recipe steps: the step's own amounts scaled to the servings
// picked, and an ingredient's amount added where no step gives one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepAmounts, type StepPiece } from '../src/stepAmounts.ts'

const ing = (name: string, quantity: number | null, unit: string | null, scalable = quantity !== null) => ({ name, quantity, unit, scalable })
/** The pieces as one string, each amount in [brackets] and an added one in [+brackets]. */
const show = (pieces: StepPiece[]) => pieces.map(p => typeof p === 'string' ? p : p.added ? `[+${p.amount}]` : `[${p.amount}]`).join('')
const one = (text: string, ingredients: ReturnType<typeof ing>[], factor: number) => show(stepAmounts([{ text, bullets: [] }], ingredients, factor)[0].text)

const bulgogi = [ing('ripe pear', 1, 'count'), ing('low-sodium soy sauce', 0.33, 'cup'), ing('brown sugar', 2, 'tbsp'), ing('sesame oil', 1.5, 'tbsp'), ing('garlic', 4, 'clove'), ing('sirloin steak', 2, 'lb'), ing('onion', 1, 'count'), ing('vegetable oil', 1, 'tbsp')]

test('stepAmounts: the amounts a step gives scale with the servings', () => {
  assert.equal(one('Combine 1 ripe pear (grated), ⅓ cup low-sodium soy sauce, 2 tbsp brown sugar, 1½ tbsp sesame oil and 4 garlic cloves. Toss with 2 lb sirloin steak and refrigerate 20 minutes.', bulgogi, 2),
    'Combine [2] ripe pears (grated), [⅔ cup] low-sodium soy sauce, [4 tbsp] brown sugar, [3 tbsp] sesame oil and [8] garlic cloves. Toss with [4 lb] sirloin steak and refrigerate 20 minutes.')
})

test('stepAmounts: at the recipe\'s own servings the amounts are marked but unchanged', () => {
  assert.equal(one('Cook 1 onion 4 minutes in 1 tbsp vegetable oil.', bulgogi, 1), 'Cook [1] onion 4 minutes in [1 tbsp] vegetable oil.')
})

test('stepAmounts: measure words follow the new amount', () => {
  const broth = [ing('chicken broth', 1, 'cup'), ing('black beans', 2, 'can')]
  assert.equal(one('Add 1 cup chicken broth and 2 cans black beans.', broth, 2), 'Add [2 cups] chicken broth and [4 cans] black beans.')
  assert.equal(one('Add 1 cup chicken broth and 2 cans black beans.', broth, 0.5), 'Add [½ cup] chicken broth and [1 can] black beans.')
})

test('stepAmounts: the longest name wins ("beef broth" is not the ground beef)', () => {
  const list = [ing('ground beef', 1, 'lb'), ing('beef broth', 0.25, 'cup')]
  const out = stepAmounts([{ text: 'Brown 1 lb ground beef. Add ¼ cup beef broth.', bullets: [] }, { text: 'Simmer the beef broth.', bullets: [] }], list, 2)
  assert.deepEqual(out.map(s => show(s.text)), ['Brown [2 lb] ground beef. Add [½ cup] beef broth.', 'Simmer the beef broth.'])
})

test('stepAmounts: a counted word agrees with the new count', () => {
  const list = [ing('onion', 2, 'count'), ing('garlic', 4, 'clove'), ing('egg', 2, 'count'), ing('tomato', 1, 'count')]
  assert.equal(one('Soften 2 onions with 4 garlic cloves and 2 hard-boiled eggs.', list, 0.25), 'Soften [½] onion with [1] garlic clove and [½] hard-boiled egg.')
  assert.equal(one('Add 1 tomato and 1 onion.', list, 3), 'Add [3] tomatoes and [3] onions.')
})

test('stepAmounts: a distinctive first word names its ingredient; counting words scale', () => {
  const list = [ing('guajillo chiles', 4, 'count'), ing('corn on the cob', 3, 'count'), ing('tofu', 2, 'block')]
  assert.equal(one('Simmer 4 guajillo in water. Add 3 ears corn and 2 blocks of cubed tofu.', list, 0.5), 'Simmer [2] guajillo in water. Add [1½ ears] corn and [1 block] of cubed tofu.')
})

test('stepAmounts: an added amount follows the words that go with the name', () => {
  const list = [ing('lemons', 2, 'count'), ing('lime', 1, 'count'), ing('onion', 1, 'count')]
  assert.equal(one('Toss with lemon juice and garlic.', list, 2), 'Toss with lemon juice [+4] and garlic.')
  assert.equal(one('Serve with lime wedges.', list, 1), 'Serve with lime wedges [+1].')
  assert.equal(one('Cook the onion 4 minutes, then season the onion lightly.', [list[2]], 1), 'Cook the onion [+1] 4 minutes, then season the onion lightly.')
  assert.equal(one('Add the onion and stir.', [list[2]], 1), 'Add the onion [+1] and stir.')
  assert.equal(one('Top with the onion sprinkled over.', [list[2]], 1), 'Top with the onion [+1] sprinkled over.')
})

test('stepAmounts: no amount goes inside a hyphenated word', () => {
  assert.equal(one('Thread chicken and green-onion pieces onto skewers.', [ing('green onion', 6, 'count')], 1), 'Thread chicken and green-onion pieces onto skewers.')
})

test('stepAmounts: "per package directions" is not an amount per piece', () => {
  assert.equal(one('Cook 1 lb egg noodles per package directions.', [ing('egg noodles', 1, 'lb')], 2), 'Cook [2 lb] egg noodles per package directions.')
})

test('stepAmounts: fractions, mixed numbers and decimals', () => {
  const salt = [ing('salt', 1.5, 'tsp'), ing('flour', 0.5, 'cup')]
  assert.equal(one('Whisk 1 1/2 tsp salt into 1/2 cup flour.', salt, 2), 'Whisk [3 tsp] salt into [1 cup] flour.')
  assert.equal(one('Whisk 1.5 tsp salt into ½ cup flour.', salt, 2), 'Whisk [3 tsp] salt into [1 cup] flour.')
})

test('stepAmounts: a measured amount scales even when its ingredient has another name', () => {
  assert.equal(one('Thin with 1 cup water and save ¼ cup for glazing.', [], 2), 'Thin with [2 cups] water and save [½ cup] for glazing.')
})

test('stepAmounts: times, temperatures, sizes and counts of other things stay as written', () => {
  const text = 'Bake at 400°F for 20–25 minutes in 2 batches. Cut into 2-inch pieces, shape 12 balls and rest 5 minutes.'
  assert.equal(one(text, bulgogi, 2), text)
})

test('stepAmounts: an oven temperature without a degree sign is not a count of the next ingredient', () => {
  const list = [ing('garlic', 4, 'clove'), ing('potatoes', 2, 'lb'), ing('carrots', 4, 'count'), ing('oil', 2, 'tbsp')]
  for (const text of ['Bake at 400 with the garlic.', 'Preheat the oven to 425 and toss the potatoes.', 'Roast at 200 C with the carrots.', 'Heat to 350 with the oil.', 'Bake at 400 carrots until tender.', 'Bake at 375 degrees with the carrots.', 'Roast at 400 F carrots.']) {
    for (const factor of [1, 2]) assert.equal(one(text, list, factor), text)
  }
})

test('stepAmounts: a bare count still reads past words that describe the ingredient, not linking words', () => {
  const list = [ing('egg', 2, 'count'), ing('garlic', 4, 'clove'), ing('onion', 2, 'count')]
  assert.equal(one('Slice 2 hard-boiled eggs, mince 4 garlic cloves and add 2 onions.', list, 2), 'Slice [4] hard-boiled eggs, mince [8] garlic cloves and add [4] onions.')
  assert.equal(one('Cook 2 minutes with the onions.', list, 2), 'Cook 2 minutes with the onions.')
  // A measured amount still reads past them: the measure says it's an ingredient's.
  assert.equal(one('Add 1 cup of the garlic.', list, 2), 'Add [2 cups] of the garlic.')
})

test('stepAmounts: an amount for each piece is not scaled', () => {
  const flautas = [ing('cooked chicken', 3, 'cup'), ing('Oaxaca cheese', 12, 'oz'), ing('corn tortillas', 18, 'count')]
  for (const text of ['Spread 2 tbsp filling along one edge of each tortilla.', 'Fill each pepper with 2 oz Oaxaca cheese.', 'Use ¼ cup cooked chicken per tortilla.']) assert.equal(one(text, flautas, 2), text)
  assert.equal(one('Fill 18 corn tortillas, then sear 2–3 minutes per side.', flautas, 2), 'Fill [36] corn tortillas, then sear 2–3 minutes per side.')
})

test('stepAmounts: an ingredient whose amount doesn\'t scale is left as written', () => {
  assert.equal(one('Stir in 1 package taco seasoning.', [ing('taco seasoning', 1, 'package', false)], 2), 'Stir in 1 package taco seasoning.')
  assert.equal(one('Stir in the taco seasoning.', [ing('taco seasoning', 1, 'package', false)], 2), 'Stir in the taco seasoning.')
})

test('stepAmounts: a mentioned ingredient gets its amount once, where the recipe first names it', () => {
  const steps = [{ text: 'Heat the vegetable oil.', bullets: [] }, { text: 'Add the onion and cook.', bullets: ['Season the onion'] }, { text: 'Return the onion.', bullets: [] }]
  const out = stepAmounts(steps, bulgogi, 2)
  assert.deepEqual(out.map(s => show(s.text)), ['Heat the vegetable oil [+2 tbsp].', 'Add the onion [+2] and cook.', 'Return the onion.'])
  assert.deepEqual(out[1].bullets.map(show), ['Season the onion'])
})

test('stepAmounts: no amount is added when a step already gives one', () => {
  const out = stepAmounts([{ text: 'Cook 1 onion.', bullets: [] }, { text: 'Add the onion back.', bullets: [] }], bulgogi, 2)
  assert.deepEqual(out.map(s => show(s.text)), ['Cook [2] onions.', 'Add the onion back.'])
})

test('stepAmounts: a share of an ingredient ("half the cilantro") gets no amount added', () => {
  const herbs = [ing('cilantro', 0.5, 'cup')]
  for (const text of ['Whisk in half the cilantro.', 'Top with the rest of the cilantro.', 'Add the remaining cilantro.']) assert.equal(one(text, herbs, 2), text)
})

test('stepAmounts: a word two ingredients share ("oil") gets no amount added', () => {
  assert.equal(one('Heat the oil in a wok.', bulgogi, 2), 'Heat the oil in a wok.')
  assert.equal(one('Heat the oil in a wok.', [ing('vegetable oil', 2, 'tbsp')], 1), 'Heat the oil [+2 tbsp] in a wok.')
})

test('stepAmounts: an ingredient without an amount, or a step that names none, stays as written', () => {
  assert.equal(one('Season with salt.', [ing('salt', null, null)], 2), 'Season with salt.')
  assert.equal(one('Serve hot.', bulgogi, 2), 'Serve hot.')
  assert.deepEqual(stepAmounts([{ text: '', bullets: [] }], bulgogi, 2)[0].text, [])
})

test('stepAmounts: a share uses up the ingredient, so a later mention gets no amount added', () => {
  const out = stepAmounts([{ text: 'Stir in half the cilantro.', bullets: [] }, { text: 'Garnish with the cilantro.', bullets: [] }], [ing('cilantro', 0.5, 'cup')], 2)
  assert.deepEqual(out.map(s => show(s.text)), ['Stir in half the cilantro.', 'Garnish with the cilantro.'])
})

test('stepAmounts: a measure that sizes a pan or dish stays as written', () => {
  for (const text of ['Bring water to a boil in a 2 quart saucepan.', 'Divide between four 12 oz ramekins.', 'Use a 1 qt pot.', 'Bake in a 9 inch baking dish.']) {
    for (const factor of [1, 2]) assert.equal(one(text, [ing('salt', 1, 'tsp')], factor), text)
  }
})

test('stepAmounts: a counted word that isn\'t English stays as written', () => {
  assert.equal(one('Exprime 1 limón.', [ing('limón', 1, 'count')], 2), 'Exprime [2] limón.')
  assert.equal(one('Coupez 1 poireau en rondelles et faites-le revenir dans le beurre.', [ing('poireau', 1, 'count')], 2),
    'Coupez [2] poireau en rondelles et faites-le revenir dans le beurre.')
})

test('stepAmounts: a number just before a mention skips only that mention, not the ones after it', () => {
  const list = [ing('butter', 2, 'tbsp'), ing('onion', 1, 'count'), ing('cilantro', 0.5, 'cup')]
  const steps = (...texts: string[]) => stepAmounts(texts.map(text => ({ text, bullets: [] })), list, 2).map(s => show(s.text))
  assert.deepEqual(steps('Heat oven to 350 and melt the butter.', 'Brush with the butter.'), ['Heat oven to 350 and melt the butter.', 'Brush with the butter [+4 tbsp].'])
  assert.deepEqual(steps('Step 2: chop the onion.', 'Fry the onion.'), ['Step 2: chop the onion.', 'Fry the onion [+2].'])
  assert.deepEqual(steps('Cook 3 minutes, add the onion.', 'Stir the onion.'), ['Cook 3 minutes, add the onion.', 'Stir the onion [+2].'])
  // A share still uses it up, with or without a number nearby.
  assert.deepEqual(steps('Simmer 10 minutes.', 'Stir in half the cilantro.', 'Garnish with the cilantro.'), ['Simmer 10 minutes.', 'Stir in half the cilantro.', 'Garnish with the cilantro.'])
  assert.deepEqual(steps('Add the remaining butter.', 'Brush with the butter.'), ['Add the remaining butter.', 'Brush with the butter.'])
})
