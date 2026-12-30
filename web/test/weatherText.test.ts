import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { forecastToday, temperatureRange } from '../src/weatherText.ts'
import type { WeatherDay } from '../src/types.ts'

const day = (date: string): WeatherDay => ({ date, code: 0, emoji: '☀️', text: 'Clear', high: 20, low: 10, rainChance: 0 })
const days = [day('2026-12-30'), day('2026-12-31')]
const board = readFileSync(new URL('../src/Board.tsx', import.meta.url), 'utf8')

test('after midnight the forecast moves on before the Board reloads', () => {
  assert.equal(forecastToday(days, '2026-12-30', '2026-12-30')?.date, '2026-12-30')
  assert.equal(forecastToday(days, '2026-12-30', '2026-12-31')?.date, '2026-12-31')
  assert.equal(forecastToday(days.slice(0, 1), '2026-12-30', '2026-12-31'), undefined, "never yesterday's")
})

test('a screen whose day is behind the server keeps the server\'s forecast', () => {
  assert.equal(forecastToday(days.slice(1), '2026-12-31', '2026-12-30')?.date, '2026-12-31')
})

test('the Board reloads when the household day changes', () => {
  assert.match(board, /\[refreshTick, tick, dayKey\]/)
})

test('a missing high or low is left out, not shown as zero', () => {
  assert.equal(temperatureRange({ high: 8, low: 0 }), '8°/0°')
  assert.equal(temperatureRange({ high: null, low: 0 }), '0°')
  assert.equal(temperatureRange({ high: null, low: null }), '')
})

// A card's rows only get a "+N more" button when they match the selector its body counts.
test('What to wear rows are ones the card counts, so none are cut off without a More button', () => {
  assert.match(board, /const ROWS = '\.snap-list > li,/)
  const card = board.slice(board.indexOf("has('wear') && <Card"))
  assert.match(card.slice(0, card.indexOf('</Card>')), /<ul className="snap-list"[^>]*>\s*\{wear\.map\(x => <li /)
})
