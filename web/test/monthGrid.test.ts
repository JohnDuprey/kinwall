import { test } from 'node:test'
import assert from 'node:assert/strict'
import { monthGridDays } from '../src/monthGrid.ts'
import { dateKey } from '../src/date.ts'

test('month grids include complete weeks and muted neighbors for either week start', () => {
  const sunday = monthGridDays(new Date(2026, 11, 16), 0)
  assert.equal(dateKey(sunday[0]), '2026-11-29')
  assert.equal(dateKey(sunday.at(-1)!), '2027-01-02')
  const monday = monthGridDays(new Date(2026, 11, 16), 1)
  assert.equal(dateKey(monday[0]), '2026-11-30')
  assert.equal(dateKey(monday.at(-1)!), '2027-01-03')
  assert.equal(sunday.length, 35)
  assert.equal(monday.length, 35)
})

test('short, leap-year and six-week months retain every date in order', () => {
  for (const [year, month, length] of [[2026, 1, 28], [2024, 1, 29], [2026, 7, 31]]) {
    const anchor = new Date(year, month, 16)
    const days = monthGridDays(anchor, 0)
    assert.equal(days.length % 7, 0)
    assert.deepEqual(days.filter(d => d.getMonth() === month).map(d => d.getDate()), Array.from({ length }, (_, i) => i + 1))
    for (let i = 1; i < days.length; i++) {
      const next = new Date(days[i - 1]); next.setDate(next.getDate() + 1)
      assert.equal(dateKey(days[i]), dateKey(next))
    }
    assert.equal(anchor.getDate(), 16, 'building a grid leaves the selected day untouched')
  }
  assert.equal(monthGridDays(new Date(2026, 7, 16), 0).length, 42)
})
