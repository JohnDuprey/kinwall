import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routineDemoStep } from '../src/routineDemo.ts'

test('the demo walkthrough goes approve, then choose apps as the parent, then back to the child', () => {
  assert.equal(routineDemoStep(null), 'approve')
  assert.equal(routineDemoStep({ demo: true, authorized: false }), 'approve')
  assert.equal(routineDemoStep({ demo: true, authorized: true }), 'choose')
  assert.equal(routineDemoStep({ demo: true, authorized: true, hasAppChoices: true }), 'child')
})

test('a declined Apple prompt still walks through the sample preview', () => {
  assert.equal(routineDemoStep({ demo: true, authorized: false, preview: true }), 'choose')
  assert.equal(routineDemoStep({ demo: true, authorized: false, preview: true, hasAppChoices: true }), 'child')
})
