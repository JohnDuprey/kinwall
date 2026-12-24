// node --test test/ (npm test). How old the data on an offline screen is (api.ts, App.tsx OfflineIcon).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataAge, lastUpdatedText, toastOnceOnline } from '../src/dataAge.ts'
import { setHour12 } from '../src/timeFormat.ts'

const at = (h: number, m = 0, day = 30) => new Date(2026, 8, day, h, m).getTime() // Sep 2026

test('dataAge: nothing known yet', () => {
  assert.equal(dataAge().lastUpdated(), null)
})

test('dataAge: the last time the server answered', () => {
  const a = dataAge()
  a.reached(at(14, 15))
  assert.equal(a.lastUpdated(), at(14, 15))
  a.reached(at(14, 20))
  assert.equal(a.lastUpdated(), at(14, 20))
})

test('dataAge: a kept copy older than that is what the screen shows', () => {
  const a = dataAge()
  a.reached(at(14, 15))
  a.shown(at(9, 0))
  a.shown(at(11, 0))
  assert.equal(a.lastUpdated(), at(9, 0), 'the oldest copy shown')
})

test('dataAge: a wall started offline knows only its kept copies', () => {
  const a = dataAge()
  a.shown(at(22, 5, 29))
  assert.equal(a.lastUpdated(), at(22, 5, 29))
})

test('dataAge: copies with no time (kept before this was tracked) are ignored', () => {
  const a = dataAge()
  a.shown(undefined)
  assert.equal(a.lastUpdated(), null)
})

test('dataAge: the server answering again starts over', () => {
  const a = dataAge()
  a.shown(at(9, 0))
  a.reached(at(15, 0))
  assert.equal(a.lastUpdated(), at(15, 0))
})

test('lastUpdatedText: the time today, the weekday this week, the date before that', () => {
  setHour12(true)
  const now = new Date(at(18, 0))
  assert.equal(lastUpdatedText(at(14, 15), now), 'Last updated 2:15 PM')
  assert.equal(lastUpdatedText(at(22, 5, 29), now), 'Last updated Tue 10:05 PM')
  assert.equal(lastUpdatedText(at(8, 0, 3), now), 'Last updated Sep 3, 8:00 AM')
  assert.equal(lastUpdatedText(null, now), null)
})

test("toastOnceOnline: back online, the \"You're offline\" toast goes; any other toast stays", () => {
  const offline = "You're offline. This will work when you're back online."
  assert.equal(toastOnceOnline({ msg: offline, persist: true }, offline), null)
  const saved = { msg: 'Saved: Tacos' }
  assert.equal(toastOnceOnline(saved, offline), saved)
  assert.equal(toastOnceOnline(null, offline), null)
})
