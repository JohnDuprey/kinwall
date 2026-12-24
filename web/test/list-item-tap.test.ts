import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')

// A one-line item on a short screen (Nest Hub, 1024×600) drew a 37px body, so a tap just above or below its name missed.
test('a list item opens from a tap at least 44px tall', () => {
  assert.match(css, /\.list-item-body \{[^}]*min-height: 44px/)
})
