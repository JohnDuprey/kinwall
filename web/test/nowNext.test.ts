// node --test test/ (npm test). Where the Now / Next bar shows (Calendar.tsx).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const calendar = readFileSync(new URL('../src/Calendar.tsx', import.meta.url), 'utf8')

test('the Newscast leaves out Now / Next past a phone, like the Board, so its tabs stay put', () => {
  assert.match(calendar, /const showNowNext = \(device\.nowNext \?\? true\) && \(isPhone \|\| viewMode !== 'newscast'\)/)
})

test('the home toolbar row keeps the height of the Board buttons on the Newscast too', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.home-toolbar \{ grid-auto-rows: minmax\(44px, auto\); \}/)
})
