import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Question of the day: Enter in the answer or suggestion field sends it, like tapping the button,
// and only when the button would be enabled.
const card = readFileSync(new URL('../src/QuestionCard.tsx', import.meta.url), 'utf8')

test('Enter in the answer field shares the answer', () => {
  assert.match(card, /const share = \(\) => \{ if \(text\.trim\(\)\) onAnswer\(m, \{ text: text\.trim\(\) \}\) \}/)
  assert.match(card, /id="question-answer"[^\n]*onKeyDown=\{onEnter\(share\)\}/)
  assert.match(card, /disabled=\{!text\.trim\(\)\} onClick=\{share\}/)
})

test('Enter in the suggestion field sends it', () => {
  assert.match(card, /const ready = text\.trim\(\)\.length >= 3 && !\(needsWho && !who\)/)
  assert.match(card, /id="question-new"[^\n]*onKeyDown=\{onEnter\(\(\) => \{ if \(ready\) void send\(\) \}\)\}/)
  assert.match(card, /disabled=\{!ready\} onClick=\{send\}/)
})

test('Enter waits for a keyboard that is still composing a word', () => {
  assert.match(card, /e\.key === 'Enter' && !e\.nativeEvent\.isComposing/)
})
