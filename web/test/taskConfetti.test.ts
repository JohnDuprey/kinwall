import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskCompleted } from '../src/taskConfetti.ts'

test('celebrates only a new completion of a to-do', () => {
  assert.equal(taskCompleted('todo', false, true), true)
  for (const [before, after] of [[false, false], [true, false], [true, true]]) {
    assert.equal(taskCompleted('todo', before, after), false)
  }
})

test('shopping, pantry and reusable ticks do not celebrate as tasks', () => {
  for (const kind of ['shopping', 'pantry', 'reusable'] as const) {
    assert.equal(taskCompleted(kind, false, true), false)
  }
})
