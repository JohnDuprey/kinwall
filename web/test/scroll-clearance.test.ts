import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const mealsCss = readFileSync(new URL('../src/meals.css', import.meta.url), 'utf8')

test('nested list scrollers keep clearance when overlay bars ignore gutters', () => {
  for (const selector of [':where(.scroll-y)', '.lists-col']) {
    const rule = css.split(selector + ' {')[1]?.split('}')[0] ?? ''
    assert.match(rule, /padding-inline-end: var\(--scroll-clearance\)/, selector)
  }
})

// The build lowers padding-inline-* for old Safari as `:not(:lang(…))` + padding-right, one class
// heavier: a bare .scroll-y then beat .sheet-body's padding, so sheets on touch-only screens (the
// Nest Hub, phones) had none on the right. :where() keeps the built rule as light as a class.
test('scroll clearance stays lighter than a sheet body or page padding once built', () => {
  const bare = css.split('\n.scroll-y {')[1]?.split('}')[0] ?? ''
  assert.doesNotMatch(bare, /padding/)
  assert.match(css, /\n:where\(\.scroll-y\) \{ padding-inline-end: var\(--scroll-clearance\); \}/)
})

test('a secondary fine pointer gets clearance while pure touch keeps its spacing', () => {
  assert.match(css, /--scroll-clearance: 0px/)
  assert.match(css, /@media \(any-pointer: fine\)\s*\{\s*:root \{ --scroll-clearance: 20px;/)
  assert.match(css, /@media \(pointer: coarse\) and \(not \(any-pointer: fine\)\) \{ ::-webkit-scrollbar \{ width: 0; height: 0;/)
  assert.match(mealsCss, /@media \(pointer: coarse\) and \(not \(any-pointer: fine\)\) \{ \.use-it-up-strip-scroll \{ scrollbar-width: none;/)
})

test('rail clearance preserves the safe inset on its logical end in both directions', () => {
  assert.match(css, /padding-inline-end: calc\(6px \+ var\(--scroll-clearance\) \+ var\(--rail-safe-end, 0px\)\)/)
  assert.match(css, /\.nav-rail-right \{ --rail-safe-end: var\(--safe-r\);/)
  assert.match(css, /\.nav-rail-left:dir\(rtl\) \{ --rail-safe-end: var\(--safe-l\);/)
  assert.match(css, /\.nav-rail-right:dir\(rtl\) \{ --rail-safe-end: 0px;/)
  assert.match(css, /\.nav-rail-measure \{[^}]*width: calc\(var\(--rail-w\) - 13px\)/)
})

test('a short whole-sheet scroller protects its header and footer controls', () => {
  const mouseRules = css.split('@media (any-pointer: fine) {').at(-1) ?? ''
  assert.match(mouseRules, /@container sheet \(max-height: 300px\)/)
  assert.match(mouseRules, /\.sheet-backdrop \.sheet \{ scrollbar-gutter: stable;/)
  assert.match(mouseRules, /:root\[data-density="compact"\] \.sheet :is\(\.sheet-header, \.sheet-actions\) \{ padding-inline-end: var\(--scroll-clearance\);/)
})

test('all-day headers and hourly columns share the overlay inset', () => {
  assert.match(css, /\.week-header, \.timegrid \{ padding-inline-end: calc\(var\(--allday-scrollbar, 0px\) \+ var\(--scroll-clearance\)\)/)
  const allDay = css.split('.allday-scroll {')[1]?.split('}')[0] ?? ''
  assert.match(allDay, /padding-inline-end: var\(--scroll-clearance\)/)
})
