// Question of the day wording (src/questions.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerText, triviaReveal } from '../src/questions.ts'

test('answers: typed as written, a choice by its label', () => {
  const q = { key: 'b:1', text: 'Cats or dogs?', choices: ['🐈 Cats', '🐕 Dogs'], suggestedBy: null }
  assert.equal(answerText(q, { memberId: 'm1', text: null, choice: 1 }), '🐕 Dogs')
  assert.equal(answerText({ ...q, choices: [] }, { memberId: 'm1', text: 'Pancakes', choice: null }), 'Pancakes')
})

test('trivia: kind either way, no score', () => {
  const tr = { kind: 'book' as const, question: 'Who finished “Wonder” this month?', choices: [{ label: 'Leo', memberId: 'm4' }, { label: 'Maya', memberId: 'm3' }], answer: 1 }
  assert.equal(triviaReveal(tr, 1), 'That’s it! 🎉')
  assert.equal(triviaReveal(tr, 0), 'Good guess! It was Maya.')
})
