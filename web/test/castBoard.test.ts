// A Nest Hub's Board (styles.css): what keeps its cards and sheets usable on a short cast screen.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const board = readFileSync(new URL('../src/Board.tsx', import.meta.url), 'utf8')
const short = css.split('@media (orientation: landscape) and (max-height: 820px) {').slice(1).join('')

test('every sheet on a short cast screen is a full-height panel clear of the nav rail, not just someone\'s day', () => {
  const rule = short.split(':root[data-cast] .sheet:not(.sheet-dialog) {')[1]?.split('}')[0] ?? ''
  assert.match(rule, /width: calc\(100% - 2 \* \(var\(--rail-w\) \+ var\(--scroll-clearance, 0px\) \+ var\(--gap\)\)\)/)
  assert.match(rule, /height: calc\(100% - var\(--gap\)\)/)
  assert.match(rule, /max-height: none/)
  // A small dialog (Delete "…"?) keeps its size.
  assert.doesNotMatch(short, /:root\[data-cast\] \.sheet \{/)
})

test('on a short cast family Board, a card with two rows or more keeps titles to one line, faces kept', () => {
  assert.match(board, /data-one-line=\{fixed && short && cast && !custom \|\| undefined\}/)
  assert.match(board, /toggleAttribute\('data-board-many', /)
  const rule = css.split('.board-scroll[data-one-line] .board-card[data-board-many] .board-fit .snap-title {')[1]?.split('}')[0] ?? ''
  assert.match(rule, /white-space: nowrap/)
  assert.match(rule, /text-overflow: ellipsis/)
  // Faces don't shrink, so the title gives way rather than them.
  assert.match(css, /\.board-avatars \{ display: flex; gap: 2px; flex-shrink: 0;/)
})

test('a row\'s faces stack with a ring in the row\'s color', () => {
  assert.match(css, /\.board-avatars > \.board-avatar \+ \.board-avatar \{ margin-inline-start: -8px; \}/)
  assert.match(css, /\.board-avatars > \.board-avatar \{ box-shadow: 0 0 0 2px var\(--face-ring, var\(--bg-alt\)\); \}/)
  assert.match(css, /background: transparent; --face-ring: var\(--card\);/)
})

test('the panel is centered beside the nav rail, as far from it as from the other edge', () => {
  assert.match(short, /:root\[data-cast\]:has\(\.app-shell-rail-right\) \.sheet:not\(\.sheet-dialog\) \{ margin-right: calc\(var\(--rail-w\) \+ var\(--safe-r\) \+ var\(--scroll-clearance, 0px\)\); \}/)
  assert.match(short, /:root\[data-cast\]:has\(\.app-shell-rail-left\) \.sheet:not\(\.sheet-dialog\) \{ margin-left: calc\(var\(--rail-w\) \+ var\(--safe-l\) \+ var\(--scroll-clearance, 0px\)\); \}/)
})
