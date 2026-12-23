import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const meals = readFileSync(new URL('../src/Meals.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/meals.css', import.meta.url), 'utf8')
const recipeSheet = readFileSync(new URL('../src/RecipeSheet.tsx', import.meta.url), 'utf8')
const restaurants = readFileSync(new URL('../src/Restaurants.tsx', import.meta.url), 'utf8')

test('meal tabs share one accessible floating add action and importing stays available', () => {
  assert.match(meals, /className="icon-btn meals-phone-groceries"/)
  assert.doesNotMatch(meals, /meals-add-recipe/)
  assert.match(meals, /admin && fab && <AddButton fab add=\{addMeal\} \/>/)
  assert.match(meals, /view === 'week' \? t\('Plan a meal'\) : view === 'recipes' \? t\('Add a recipe'\) : t\('Add a restaurant'\)/)
  assert.doesNotMatch(meals, /className="btn btn-primary" onClick=\{\(\) => view/)
  assert.match(recipeSheet, /!recipe && onImport/)
  assert.match(recipeSheet, /onClick=\{onImport\}/)
})

test('phone navigation sticks within the existing safe-area-aware scroll container', () => {
  assert.match(css, /@media \(max-width: 600px\), \(max-height: 500px\) and \(orientation: landscape\)/)
  assert.match(css, /\.meals-navigation\s*\{[^}]*position: sticky;[^}]*top: 0;[^}]*background: var\(--bg\)/)
  assert.match(meals, /className="meals-view scroll-y"/)
  assert.match(css, /\.meals-view\s*\{[^}]*overflow-x: hidden/)
})

test('Today scrolls only the planner after the requested week has loaded', () => {
  assert.doesNotMatch(meals, /scrollIntoView/)
  assert.match(meals, /if \(!meals\) return[\s\S]*scroller\.scrollTo\(/)
  assert.match(meals, /navigation\.getBoundingClientRect\(\)\.height/)
})

test('phone planner and restaurants share the pinned action row below the tabs', () => {
  assert.doesNotMatch(meals, /meals-phone-action/)
  assert.match(meals, /className="meals-planner-controls"/)
  assert.match(meals, /\{showRestaurantFilters && <Sheet/)
  assert.match(meals, /Show \{n\} restaurants/)
  assert.match(meals, /restaurantFilter !== 'active' && <span className="filter-badge"/)
  assert.match(meals, /className="sr-only" htmlFor="restaurant-search"/)
  assert.doesNotMatch(meals, /isPhone && view === 'restaurants'/)
  assert.doesNotMatch(meals, /controls=\{!isPhone/)
  assert.match(restaurants, /className="field-hint restaurant-count" role="status" aria-live="polite"/)
})

test('recipe filters use the sheet at every screen size', () => {
  assert.doesNotMatch(meals, /compactRecipeFilters/)
  assert.match(meals, /showFilters && <Sheet/)
  const filters = meals.slice(meals.indexOf('const filters ='), meals.indexOf('const freeSlot'))
  assert.match(filters, /RecipeTagFilter/)
  assert.match(filters, /Manage tags/)
  assert.match(filters, /RecipeBrowseControls/)
  assert.doesNotMatch(filters, /recipe-search/)
})

test('recipe and restaurant cards use the Meals navigation spacing', () => {
  assert.match(meals, /className="recipe-library"/)
  assert.match(restaurants, /className="recipe-library"/)
  assert.doesNotMatch(css, /\.recipe-library\s*\{[^}]*margin-(top|block-start)\s*:/)
})

test('recipe card descriptions clamp to two lines without changing recipe text', () => {
  const description = css.match(/\.recipe-card p\s*\{([^}]+)\}/)?.[1] ?? ''
  assert.match(description, /-webkit-line-clamp:\s*2/)
  assert.match(description, /(?:^|;)\s*line-clamp:\s*2/)
  assert.match(description, /overflow:\s*hidden/)
  assert.match(meals, /<p>\{recipe.description\}<\/p>/)
})

test('week planner: day columns on wide screens, a day-by-day list on phones, no Day/Week switch', () => {
  assert.doesNotMatch(meals, /<table className=\{`meal-grid/)
  assert.doesNotMatch(meals, /key: 'day', label: t\('Day'\)/)
  assert.match(meals, /className=\{agenda \? 'meal-week meal-agenda' : 'meal-week'\}/)
  assert.match(css, /\.meal-week\s*\{[^}]*grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/)
  assert.match(css, /\.meal-agenda\s*\{[^}]*flex-direction: column/)
  // A slot holds any number of meals: a full day still offers Add (a dessert or side beside dinner).
  assert.doesNotMatch(meals, /admin && open\.length > 0/)
  assert.match(meals, /open\.length \? open : \['dinner' as MealSlot\]/)
})

test('week controls and live date range belong to the tabs row at every width', () => {
  const navigation = meals.slice(meals.indexOf('<div className="meals-navigation"'), meals.indexOf('{authError &&'))
  assert.match(navigation, /view === 'week' && <div className="meals-planner-controls">/)
  assert.doesNotMatch(navigation, /isPhone && view === 'week'/)
  assert.match(navigation, /className="meals-week-range" aria-live="polite"/)
  assert.doesNotMatch(navigation, /\{readyButton\}/)
  const header = meals.slice(meals.indexOf('<div className="meals-heading">'), meals.indexOf('<div className="meals-navigation"'))
  assert.match(header, /view === 'week' && readyButton/)
  assert.match(header, /Groceries/)
  const panel = meals.slice(meals.indexOf("view === 'week' ? <section"))
  assert.doesNotMatch(panel, /className="meals-week-range"/)
  assert.match(css, /\.meals-planner-controls\s*\{[^}]*flex-wrap: nowrap/)
})

test('week dates can wrap within the right-aligned group ahead of the arrows', () => {
  const controls = meals.match(/className="meals-planner-controls">([\s\S]*?)<\/div>}/)?.[1] ?? ''
  assert.ok(controls.indexOf('meals-week-range') < controls.indexOf('{plannerControls}'))
  assert.match(css, /\.meals-planner-controls\s*\{[^}]*margin-left: auto/)
  assert.match(css, /\.meals-week-range\s*\{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere/)
})

test('header groceries follow ready food and import actions, with breathing room around Today', () => {
  const header = meals.slice(meals.indexOf('<div className="meals-heading">'), meals.indexOf('<div className="meals-navigation"'))
  assert.ok(header.indexOf('readyButton') < header.indexOf('meals-desktop-actions'))
  assert.ok(header.indexOf('meals-import') < header.indexOf('setProjection(true)'))
  assert.ok(header.indexOf('meals-desktop-actions') < header.indexOf('meals-phone-groceries'))
  assert.match(css, /\.meals-planner-controls \.meal-actions\s*\{[^}]*gap: 8px/)
})

test('a recipe (and a planned meal\'s recipe) opens wide on big screens, clear of the nav rail like a Nest Hub\'s panel', () => {
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  assert.match(recipeSheet, /<Sheet title=\{recipe\.name\} className="recipe-sheet"/)
  // In styles.css, not meals.css: the Board opens a meal's recipe before the Meals page has loaded.
  const rule = styles.split('@media (min-width: 1000px) {\n  .sheet.recipe-sheet {')[1]?.split('}')[0] ?? ''
  assert.match(rule, /width: calc\(100% - 2 \* \(var\(--rail-w\) \+ var\(--scroll-clearance, 0px\) \+ var\(--gap\)\)\)/)
  assert.match(rule, /max-width: calc\(824px \* var\(--screen-k\)\)/)
  assert.match(styles, /\.recipe-sheet \.meal-ingredients \{ columns: 2;/)
})
