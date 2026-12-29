// node --test test/ (npm test). The colors handed to an activity, read back from a probe element.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { themeForPlugin } from '../src/pluginTheme.ts'

/** A page with Reduce Motion on: styles.css gives every element a 0.01ms transition (!important), so
 * a color changed after its first read still reads as the old one, unless the element opts out. */
function reducedMotionPage() {
  let shown: string | undefined
  const inline = new Map<string, string>()
  const probe = {
    style: {
      color: '',
      setProperty: (name: string, value: string, priority = '') => { inline.set(name, `${value} !${priority}`) },
    },
    remove() {},
  }
  const body = { append() {} }
  return {
    document: { createElement: () => probe, body, documentElement: { getAttribute: () => 'light' } },
    getComputedStyle: (el: unknown) => {
      if (el === body) return { fontFamily: 'Nunito' }
      if (shown === undefined || inline.get('transition') === 'none !important') shown = probe.style.color
      return { color: shown }
    },
  }
}

test('themeForPlugin: every color is its own with Reduce Motion on, not all the background', () => {
  const page = reducedMotionPage()
  const g = globalThis as Record<string, unknown>
  const before = { document: g.document, getComputedStyle: g.getComputedStyle }
  Object.assign(g, page)
  try {
    assert.deepEqual(themeForPlugin(), {
      bg: 'var(--bg)', card: 'var(--card)', text: 'var(--text)', dim: 'var(--text-dim)',
      accent: 'var(--accent-strong)', accentInk: 'var(--accent-ink)', border: 'var(--border)',
      font: 'Nunito', dark: false,
    })
  } finally {
    Object.assign(g, before)
  }
})
