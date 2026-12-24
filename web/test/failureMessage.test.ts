// node --test test/ (npm test). What an API failure says to the person.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failureMessage, loadErrorText, SERVER_TROUBLE_MESSAGE } from '../src/failureMessage.ts'

test('failureMessage: a server error with no words of its own is calm and plain', () => {
  for (const m of ['', undefined, 'HTTP 500', 'Bad Gateway', 'Internal Server Error', 'Service Unavailable']) {
    assert.equal(failureMessage(502, m), SERVER_TROUBLE_MESSAGE)
  }
})

test('failureMessage: the server\'s own words are shown as they are (4xx, and 5xx a parent needs)', () => {
  assert.equal(failureMessage(400, 'name: Required'), 'name: Required')
  assert.equal(failureMessage(404, 'Not Found'), 'Not Found')
  assert.equal(failureMessage(502, 'Google said invalid_grant'), 'Google said invalid_grant')
  assert.equal(failureMessage(500, SERVER_TROUBLE_MESSAGE), SERVER_TROUBLE_MESSAGE)
})

test('loadErrorText: one plain wording for anything that didn\'t load', () => {
  assert.equal(loadErrorText('outings'), "Couldn't load outings. Check your connection.")
  assert.equal(loadErrorText('the meal plan'), "Couldn't load the meal plan. Check your connection.")
})

test("failureMessage: a refused key or sign-in says so in plain words, never the server's code word", () => {
  assert.equal(failureMessage(401, 'unauthorized'), "That key or sign-in didn't work. Check it and try again.")
  assert.equal(failureMessage(401, 'That recovery code was already used.'), 'That recovery code was already used.', "the server's own sentence stays")
})
