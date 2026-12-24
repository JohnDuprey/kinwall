import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const newscast = readFileSync(new URL('../src/Newscast.tsx', import.meta.url), 'utf8')

// Our week shows for the first four days of a new week, so its look ahead covers the week already under way.
test('our week calls its look ahead this week, not next week', () => {
  assert.match(newscast, /news-ourweek-next"><b>\{t\('This week'\)\}/)
  assert.doesNotMatch(newscast, /news-ourweek-next"><b>\{t\('Next week'\)\}/)
})
