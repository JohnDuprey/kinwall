// node --test test/ (npm test). Where timed events go in the Day and Week grids (dayLayout.ts), and
// which events count for Now / Next and leave-by (leadTime.ts blocksTime).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dedupeEvents, eventPeople, FREE_EDGE, gridTop, hourPx, isTimedOnDate, layoutDay, compactTimedGroups, newEventDay, newEventStart, repeatChoice, repeatRule, wallHourPx } from '../src/dayLayout.ts'
import { blocksTime } from '../src/leadTime.ts'
import type { EventInstance } from '../src/types.ts'

const ev = (id: string, start: string, end: string, busy?: boolean) => ({ id, start, end, allDay: false, ...(busy === undefined ? {} : { busy }) }) as EventInstance

test('layoutDay: a free window never splits busy events into columns; they step in past its edge', () => {
  const window = ev('w', '2026-10-07T08:00:00Z', '2026-10-07T20:00:00Z', false)
  const soccer = ev('s', '2026-10-07T16:00:00Z', '2026-10-07T17:00:00Z')
  const early = ev('e', '2026-10-07T06:00:00Z', '2026-10-07T07:00:00Z')
  const out = layoutDay([soccer, window, early], 'UTC')
  assert.deepEqual(out.map(p => [p.ev.id, p.free, p.totalCols]), [['w', true, 1], ['e', false, 1], ['s', false, 1]], 'free first (drawn behind), each set packed on its own')
  assert.equal(out[0].width, 'calc((100% - 0px) / 1 - 4px)', 'the window keeps the full width')
  assert.ok(out[2].left.startsWith(`calc(${FREE_EDGE} `), 'Soccer overlaps the window: inset')
  assert.deepEqual(out.map(p => p.covered), [true, false, false], 'the window keeps its words to the lane Soccer leaves')
  assert.ok(out[1].left.startsWith('calc(0px'), 'the early event does not overlap it: no inset')
  // Two busy events still share the column between themselves.
  const clash = layoutDay([soccer, ev('p', '2026-10-07T16:30:00Z', '2026-10-07T17:30:00Z'), window], 'UTC').filter(p => !p.free)
  assert.deepEqual(clash.map(p => p.totalCols), [2, 2])
})

test('blocksTime: timed busy events only, so Now / Next and leave-by skip free and all-day ones', () => {
  assert.equal(blocksTime({ allDay: false }), true, 'busy when not said')
  assert.equal(blocksTime({ allDay: false, busy: true }), true)
  assert.equal(blocksTime({ allDay: false, busy: false }), false)
  assert.equal(blocksTime({ allDay: true, busy: true }), false)
})

const full = (id: string, calendarId: string, title: string, start: string, end: string, memberIds: string[], extra: Partial<EventInstance> = {}) =>
  ({ id, calendarId, title, start, end, allDay: false, memberIds, ...extra }) as EventInstance

test('layoutDay: concurrent events on the shared Day timeline get side-by-side lanes', () => {
  const a = ev('a', '2026-10-07T16:00:00Z', '2026-10-07T17:30:00Z')
  const b = ev('b', '2026-10-07T16:30:00Z', '2026-10-07T17:00:00Z')
  const c = ev('c', '2026-10-07T16:45:00Z', '2026-10-07T18:00:00Z')
  const later = ev('d', '2026-10-07T19:00:00Z', '2026-10-07T20:00:00Z')
  const out = layoutDay([a, b, c, later], 'UTC')
  assert.deepEqual(out.map(p => [p.ev.id, p.col, p.totalCols]), [['a', 0, 3], ['b', 1, 3], ['c', 2, 3], ['d', 0, 1]], 'three lanes for the clash; a later event gets the full width')
})

test('dedupeEvents: one block per event, merging the same event from two calendars', () => {
  const at = ['2026-10-07T16:30:00Z', '2026-10-07T17:00:00Z'] as const
  const family = full('f', 'family', 'Team Meeting', ...at, ['m1'])
  const work = full('w', 'work', ' team  meeting ', ...at, ['m1', 'm2'])
  const out = dedupeEvents([family, work, family])
  assert.deepEqual(out.map(e => [e.id, e.memberIds]), [['f', ['m1', 'm2']]], 'same title/time on two calendars and a repeated id: shown once, people from both')
  // Same title and time on one calendar: two real events (Sam's and Leo's dentist), both kept.
  const sam = full('s', 'family', 'Dentist', ...at, ['m2']), leo = full('l', 'family', 'Dentist', ...at, ['m4'])
  assert.deepEqual(dedupeEvents([sam, leo]).map(e => e.id), ['s', 'l'])
  // A different time or title is a different event.
  assert.equal(dedupeEvents([family, full('x', 'work', 'Team Meeting', at[0], '2026-10-07T17:30:00Z', [])]).length, 2)
  assert.equal(dedupeEvents([family, full('y', 'work', 'Standup', ...at, [])]).length, 2)
  // Show hidden: the visible copy wins over a hidden one.
  const hidden = { ...family, hidden: 'event' } as EventInstance
  assert.deepEqual(dedupeEvents([hidden, work]).map(e => [e.id, e.hidden]), [['w', undefined]])
})
test('dedupeEvents on the Board: the same event from two calendars once a day, a multi-day event under each day', () => {
  const at = ['2026-10-07T16:30:00Z', '2026-10-07T17:00:00Z'] as const
  const day = (e: EventInstance, date: string) => ({ ...e, date })
  const family = day(full('f', 'family', 'Team Meeting', ...at, ['m1']), '2026-10-07')
  const work = day(full('w', 'work', 'Team Meeting', ...at, ['m2']), '2026-10-07')
  assert.deepEqual(dedupeEvents([family, work]).map(e => [e.id, e.date, e.memberIds]), [['f', '2026-10-07', ['m1', 'm2']]])
  const trip = full('t', 'family', 'Camping', '2026-10-09', '2026-10-11', [])
  assert.deepEqual(dedupeEvents([day(trip, '2026-10-09'), day(trip, '2026-10-10')]).map(e => e.date), ['2026-10-09', '2026-10-10'])
})

test('eventPeople: who an event is for, in family order', () => {
  const members = [{ id: 'm1', name: 'Alex' }, { id: 'm2', name: 'Sam' }, { id: 'm3', name: 'Maya' }, { id: 'm4', name: 'Leo' }]
  assert.deepEqual(eventPeople({ memberIds: ['m4', 'm1', 'gone'] }, members).map(m => m.name), ['Alex', 'Leo'])
  assert.deepEqual(eventPeople({ memberIds: [] }, members), [])
})

test('newEventDay / newEventStart: + adds to the day on screen, at a sensible time', () => {
  const now = new Date(2026, 9, 1, 15, 40) // Thu Oct 1, 3:40 PM local
  const fri = new Date(2026, 9, 2), wed = new Date(2026, 8, 30)
  assert.equal(newEventDay([fri], now), fri, 'Day view on another day: that day')
  assert.equal(newEventDay([wed, new Date(2026, 9, 1), fri], now).getDate(), 1, 'Week with today in it: today')
  assert.equal(newEventDay([new Date(2026, 9, 4), new Date(2026, 9, 5)], now).getDate(), 4, 'Week paged ahead: its first day')
  const today = newEventStart(new Date(2026, 9, 1), now)
  assert.deepEqual([new Date(today.start).getHours(), new Date(today.start).getMinutes()], [16, 0], 'today: the next half hour')
  assert.equal(new Date(newEventStart(new Date(2026, 9, 1), new Date(2026, 9, 1, 9, 10)).start).getMinutes(), 30)
  const other = newEventStart(fri, now)
  assert.equal(new Date(other.start).toString(), new Date(2026, 9, 2, 9).toString(), 'another day: 9 AM')
})

test('hourPx: matches the CSS hour rows, including a phone on its side', () => {
  assert.equal(hourPx('comfortable'), 60)
  assert.equal(hourPx('compact'), 40)
  assert.equal(hourPx('comfortable', true), 44, 'styles.css sets --hour-h: 44px for short landscape')
  assert.equal(hourPx('compact', true), 44)
  assert.equal(hourPx('comfortable', false, true), 40, 'styles.css compacts a short landscape tablet to --hour-h: 40px')
  assert.equal(hourPx('compact', false, true), 40)
})

test('hourPx: a cast screen and a big screen draw their hour rows bigger, like styles.css', () => {
  assert.equal(hourPx('comfortable', false, true, 1), 48, 'a Nest Hub: --hour-h is 48px times --cast-k, whatever else matches')
  assert.equal(hourPx('compact', false, false, 1.2), 48 * 1.2)
  assert.equal(hourPx('comfortable', false, false, 0, 1.5), 90, 'a big screen: 60px times --screen-k')
  assert.equal(hourPx('compact', false, false, 0, 2), 80)
})

test('wallHourPx: a wall fits 7 AM to 9 PM, never bigger than usual nor under 40px', () => {
  assert.equal(wallHourPx(760, 72), 54) // 1920x1080: 14 hours in 760px
  assert.equal(wallHourPx(1400, 60), 60) // room to spare: the usual size
  assert.equal(wallHourPx(240, 48), 40) // a Nest Hub: as small as it goes, and it scrolls
})

test('gridTop: 7 AM, or an hour before now while 9 PM stays in view; now always on screen', () => {
  assert.equal(gridTop(10.5, 14, true), 7) // the whole day fits
  assert.equal(gridTop(10.5, 6, true), 9.5) // a Nest Hub in the morning: from 9:30
  assert.equal(gridTop(18, 6, true), 15) // the evening: 3 PM to 9 PM
  assert.equal(gridTop(23, 6, true), 21) // late: now stays on screen
  assert.ok(gridTop(5, 14, true) <= 5) // early morning: now on screen
  assert.equal(gridTop(16, 6, false), 7) // another day: 7 AM
})

test('repeat menu: Yearly saves FREQ=YEARLY, and a stored rule shows as its frequency', () => {
  assert.equal(repeatRule('yearly'), 'FREQ=YEARLY')
  assert.equal(repeatRule(''), null)
  assert.equal(repeatChoice('FREQ=YEARLY'), 'yearly')
  assert.equal(repeatChoice('FREQ=WEEKLY;BYDAY=MO,WE'), 'weekly')
  assert.equal(repeatChoice('FREQ=MONTHLY;BYDAY=+2TU'), 'monthly')
  assert.equal(repeatChoice(null), '')
})


test('overnight events occupy each day only until their actual end, keeping the original event', () => {
  const overnight = ev('night', '2026-10-03T00:30:00Z', '2026-10-03T13:00:00Z')
  const tz = 'America/Chicago' // Oct 2 7:30 PM to Oct 3 8 AM
  const range = (day: string) => layoutDay([overnight], tz, 20, day).map(p => [p.s, p.e])
  assert.deepEqual(range('2026-10-02'), [[1170, 1440]])
  assert.deepEqual(range('2026-10-03'), [[0, 480]])
  assert.equal(layoutDay([overnight], tz, 20, '2026-10-03')[0].ev, overnight)
  assert.deepEqual(range('2026-10-04'), [])
  const morning = ev('breakfast', '2026-10-03T12:00:00Z', '2026-10-03T14:00:00Z')
  assert.deepEqual(layoutDay([overnight, morning], tz, 20, '2026-10-03').map(p => p.totalCols), [2, 2])
})

test('multi-day events fill middle days and treat midnight ends as exclusive', () => {
  const trip = ev('trip', '2026-10-02T19:30:00Z', '2026-10-05T00:00:00Z')
  assert.deepEqual(layoutDay([trip], 'UTC', 20, '2026-10-03').map(p => [p.s, p.e]), [[0, 1440]])
  assert.deepEqual(layoutDay([trip], 'UTC', 20, '2026-10-04').map(p => [p.s, p.e]), [[0, 1440]])
  assert.equal(isTimedOnDate(trip, '2026-10-05', 'UTC'), false)
  assert.deepEqual(layoutDay([trip], 'UTC', 20, '2026-10-05'), [])
  const late = ev('late', '2026-10-04T23:55:00Z', '2026-10-05T00:00:00Z')
  assert.deepEqual(layoutDay([late], 'UTC', 20, '2026-10-04').map(p => [p.s, p.e]), [[1435, 1440]])
})

test('day segments follow the household timezone across daylight saving changes', () => {
  const night = ev('dst', '2026-11-01T03:30:00Z', '2026-11-01T13:00:00Z')
  assert.deepEqual(layoutDay([night], 'America/New_York', 20, '2026-10-31').map(p => [p.s, p.e]), [[1410, 1440]])
  assert.deepEqual(layoutDay([night], 'America/New_York', 20, '2026-11-01').map(p => [p.s, p.e]), [[0, 480]])
})


test('midnight boundary keeps a visit ending a few seconds into the next day', () => {
  const visit = ev('seconds', '2026-10-02T19:30:00Z', '2026-10-03T00:00:30Z')
  assert.equal(isTimedOnDate(visit, '2026-10-03', 'UTC'), true)
  assert.deepEqual(layoutDay([visit], 'UTC', 20, '2026-10-03').map(p => [p.s, p.e]), [[0, 20]])
})

test('crowded timed groups reserve space for two rows and the more button', () => {
  const at = (hour: string) => `2026-10-07T${hour}:00Z`
  const items = [
    ev('first', at('16:00'), at('16:30')),
    ev('second', at('16:00'), at('16:30')),
    ev('third', at('16:00'), at('16:30')),
    ev('nearby', at('17:00'), at('18:15')),
    ev('later', at('18:00'), at('19:00')),
    ev('free', at('09:00'), at('20:00'), false),
  ]
  const groups = compactTimedGroups(layoutDay(items, 'UTC'), 95)
  assert.deepEqual(groups.map(g => [g.start, g.events.map(e => e.id)]), [[960, ['first', 'second', 'third', 'nearby']]])
  assert.deepEqual(groups[0].freeEvents.map(e => e.id), ['free'])
  assert.deepEqual(compactTimedGroups(layoutDay(items.filter(e => e.id !== 'third'), 'UTC'), 95), [])
})

test('crowded multi-hour events do not hide a later appointment in an earlier stack', () => {
  const at = (hour: string) => `2026-10-07T${hour}:00Z`
  const long = ['a', 'b', 'c'].map(id => ev(id, at('08:00'), at('15:00')))
  const dentist = ev('dentist', at('13:00'), at('13:30'))
  assert.deepEqual(compactTimedGroups(layoutDay([...long, dentist], 'UTC'), 96), [])
})
