import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')

test('nested list scrollers keep clearance when overlay bars ignore gutters', () => {
  for (const selector of ['.scroll-y', '.lists-col']) {
    const rule = css.split(selector + ' {')[1]?.split('}')[0] ?? ''
    assert.match(rule, /padding-inline-end: var\(--scroll-clearance\)/, selector)
  }
})

test('mouse clearance leaves touch spacing unchanged', () => {
  assert.match(css, /--scroll-clearance: 0px/)
  assert.match(css, /@media \(pointer: fine\)\s*\{\s*:root \{ --scroll-clearance: 20px;/)
})

test('all-day headers and hourly columns share the overlay inset', () => {
  assert.match(css, /\.week-header, \.timegrid \{ padding-inline-end: calc\(var\(--allday-scrollbar, 0px\) \+ var\(--scroll-clearance\)\)/)
  const allDay = css.split('.allday-scroll {')[1]?.split('}')[0] ?? ''
  assert.match(allDay, /padding-inline-end: var\(--scroll-clearance\)/)
})
