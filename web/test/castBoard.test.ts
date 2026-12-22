// A Nest Hub's Board (styles.css): what keeps its cards and sheets usable on a short cast screen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const short = css.split('@media (orientation: landscape) and (max-height: 820px) {').slice(1).join('')

test('every sheet on a short cast screen is a full-height panel clear of the nav rail, not just someone\'s day', () => {
  const rule = short.split(':root[data-cast] .sheet:not(.sheet-dialog) {')[1]?.split('}')[0] ?? ''
  assert.match(rule, /width: calc\(100% - 2 \* \(var\(--rail-w\) \+ var\(--scroll-clearance, 0px\) \+ var\(--gap\)\)\)/)
  assert.match(rule, /height: calc\(100% - var\(--gap\)\)/)
  assert.match(rule, /max-height: none/)
  // A small dialog (Delete "…"?) keeps its size.
  assert.doesNotMatch(short, /:root\[data-cast\] \.sheet \{/)
})

test('a row\'s faces stack with a ring in the row\'s color', () => {
  assert.match(css, /\.board-avatars > \.board-avatar \+ \.board-avatar \{ margin-inline-start: -8px; \}/)
  assert.match(css, /\.board-avatars > \.board-avatar \{ box-shadow: 0 0 0 2px var\(--face-ring, var\(--bg-alt\)\); \}/)
  assert.match(css, /background: transparent; --face-ring: var\(--card\);/)
})
