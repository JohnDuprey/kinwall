// AGENTS.md → Design: hover styles live inside `@media (hover: hover) and (pointer: fine)`, so a tap
// on a touch screen never leaves a stuck highlight. This walks every stylesheet and lists any
// `:hover` selector outside such a block.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const dir = new URL('../src/', import.meta.url)

/** `file:line selector` for each rule with `:hover` that isn't inside a hover media query. */
function strayHovers(css: string, file = 'x.css'): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  const stack: boolean[] = [] // per open block: is it (inside) a hover media query?
  const found: string[] = []
  let start = 0
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') {
      const prelude = src.slice(start, i).trim()
      const inHover = stack.length > 0 && stack[stack.length - 1]
      const opensHover = /^@media\b/.test(prelude) && /\(\s*hover\s*:\s*hover\s*\)/.test(prelude)
      if (!prelude.startsWith('@') && /:hover\b/.test(prelude) && !inHover) {
        const line = src.slice(0, start).split('\n').length + (src.slice(start, i).match(/^\s*/)?.[0].split('\n').length ?? 1) - 1
        found.push(`${file}:${line} ${prelude.replace(/\s+/g, ' ')}`)
      }
      stack.push(inHover || opensHover)
      start = i + 1
    } else if (ch === '}') {
      stack.pop()
      start = i + 1
    } else if (ch === ';') {
      start = i + 1
    }
  }
  return found
}

test('strayHovers finds hover outside a hover media query and allows it inside', () => {
  assert.deepEqual(strayHovers('.a:hover { color: red }', 'a.css'), ['a.css:1 .a:hover'])
  assert.deepEqual(strayHovers('@media (hover: hover) and (pointer: fine) { .a:hover { color: red } }'), [])
  assert.deepEqual(strayHovers('@media (hover: hover) { @supports (x: y) { .a:hover { c: d } } }'), [])
  assert.equal(strayHovers('@media (min-width: 600px) { .a:hover { c: d } }').length, 1)
  assert.deepEqual(strayHovers('/* .a:hover { } */ .b { c: d }'), [])
})

test('no stylesheet has a hover style outside a hover media query', () => {
  const files = readdirSync(dir).filter(f => f.endsWith('.css'))
  assert.ok(files.includes('styles.css'))
  const stray = files.flatMap(f => strayHovers(readFileSync(new URL(f, dir), 'utf8'), f))
  assert.deepEqual(stray, [])
})
