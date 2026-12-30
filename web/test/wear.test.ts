// node --test test/ (npm test). The What to wear card's rules (wear.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wearFor } from '../src/wear.ts'

const day = (high: number, low: number, code = 3, rainChance: number | null = 0) => ({ high, low, code, rainChance })
const ids = (high: number, low: number, code?: number, rain?: number | null) => wearFor(day(high, low, code, rain), 'celsius').map(w => w.id)

test('the day’s high picks the main layer', () => {
  assert.deepEqual(ids(7, 2), ['coat'])
  assert.deepEqual(ids(8, 2), ['jacket'])
  assert.deepEqual(ids(15, 9), ['sweater'])
  assert.deepEqual(ids(21, 14), ['tshirt'])
  assert.deepEqual(ids(27, 18), ['shorts'])
})

test('a freezing cold day adds a hat and gloves', () => {
  assert.deepEqual(ids(5, 0), ['coat', 'gloves'])
  assert.deepEqual(ids(12, -1), ['jacket'], 'a mild afternoon after a frosty night')
})

test('rain and snow add what keeps you dry', () => {
  assert.deepEqual(ids(16, 10, 63), ['sweater', 'umbrella'])
  assert.deepEqual(ids(16, 10, 3, 50), ['sweater', 'umbrella'], 'likely rain')
  assert.deepEqual(ids(16, 10, 3, 49), ['sweater'])
  assert.deepEqual(ids(16, 10, 3, null), ['sweater'])
  assert.deepEqual(ids(1, -4, 73, 90), ['coat', 'gloves', 'boots'], 'snow boots rather than an umbrella')
})

test('a clear warm day adds a sun hat', () => {
  assert.deepEqual(ids(24, 15, 0), ['tshirt', 'sunhat'])
  assert.deepEqual(ids(18, 9, 0), ['sweater'])
})

test('Fahrenheit forecasts follow the same rules', () => {
  assert.deepEqual(wearFor(day(45, 31), 'fahrenheit').map(w => w.id), ['coat', 'gloves'])
  assert.deepEqual(wearFor(day(82, 65), 'fahrenheit').map(w => w.id), ['shorts'])
})

test('a rounded display high does not move a temperature cutoff', () => {
  const celsius = { high: 8, low: 0 }
  const forecast = { ...day(46, 32), celsius }
  assert.deepEqual(wearFor(forecast, 'fahrenheit').map(w => w.id), ['jacket'])
  assert.deepEqual(wearFor({ ...day(8, 0), celsius }, 'celsius').map(w => w.id), ['jacket'])
})

test('missing temperatures never stand in for freezing but precipitation still gives advice', () => {
  assert.deepEqual(wearFor({ ...day(0, 0), high: null, low: null }, 'celsius'), [])
  assert.deepEqual(wearFor({ ...day(0, 0, 73), high: null, low: null }, 'celsius').map(w => w.id), ['boots'])
  assert.deepEqual(wearFor({ ...day(6, 0), low: null }, 'celsius').map(w => w.id), ['coat'])
})
