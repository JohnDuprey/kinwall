import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createElement, useState, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

// Render the real editor's initial state without starting the app or making API calls.
const source = readFileSync(new URL('../src/Rewards.tsx', import.meta.url), 'utf8')
const editor = source.slice(source.indexOf('function RewardEditSheet('))
const compiled = ts.transpileModule(editor, { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
} }).outputText
const require = createRequire(import.meta.url)
const empty = () => null
const dependencies = {
  useState, useEffect: empty, useApp: () => ({ members: [] }), useDialog: () => ({}),
  FREE_MINUTES: [15, 30, 60], REWARD_EMOJI: ['📺'],
  localInput: () => '', isComing: () => false, isSingleEmoji: () => true,
  t: (key: string, values: Record<string, unknown> = {}) => key.replace(/\{(\w+)\}/g, (_, name) => String(values[name])),
  Sheet: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  PointsStepper: ({ label, value }: { label: string; value: number }) => createElement('input', { 'aria-label': label, defaultValue: value }),
  Segmented: empty, AnyEmojiField: empty, ChipFace: empty, Switch: empty, Choose: empty, familyOf: <T,>(members: T[]) => members, everyoneWord: () => 'Everyone',
}
const Editor = new Function('require', 'exports', ...Object.keys(dependencies), `${compiled}; return RewardEditSheet`)(require, {}, ...Object.values(dependencies))
const render = (freeMinutes: number | null) => renderToStaticMarkup(createElement(Editor, {
  reward: { title: 'Free time', emoji: '📺', cost: 10, freeMinutes }, onClose: empty, onSaved: empty,
}))

for (const minutes of [15, 30, 60]) {
  test(`${minutes}-minute reward selects its preset without a second number control`, () => {
    const html = render(minutes)
    assert.match(html, /id="reward-duration-label">How long<\/label>/)
    assert.match(html, new RegExp(`aria-pressed="true">${minutes} min</button>`))
    assert.doesNotMatch(html, /aria-label="Minutes of Free time"/)
    assert.match(html, /aria-pressed="false" aria-expanded="false"[^>]*>Custom<\/button>/)
  })
}

test('saved custom minutes open the stepper and select only Custom', () => {
  const html = render(45)
  assert.match(html, /aria-pressed="true" aria-expanded="true"[^>]*>Custom<\/button>/)
  assert.match(html, /aria-label="Minutes of Free time" value="45"/)
  for (const minutes of [15, 30, 60]) assert.match(html, new RegExp(`aria-pressed="false">${minutes} min</button>`))
})

test('treat rewards have no duration field', () => {
  assert.doesNotMatch(render(null), /reward-duration-label|Minutes of Free time/)
})
