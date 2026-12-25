// node --test test/ (npm test). Fitting a Board card's rows to its space.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardCardChoices, packBoardColumn, minimumRowSpace, boardColumns, boardAreas, boardChores, boardFixed, boardShort, tidbitCardsThatFit, tidbitCardsShown, castFit, boardItems, moreLabel, pollHost, slotLayout, rowsThatFit, chipFit, tileChips, tileColumns, todayOrder, chipWords, withTimedChores, stripFit, rankStrip, leadTier, nowAndNext, stripGroups, glanceArea, glanceFit, columnCard, glanceChoices, fabSpace, balanceColumns, packAboveFab, glanceColumn } from '../src/boardFit.ts'

const rows = (...bottoms: number[]) => bottoms.map(bottom => ({ bottom }))

test('rowsThatFit: everything fits, no More', () => {
  assert.equal(rowsThatFit(rows(40, 80, 120), 120, 50), 3)
  assert.equal(rowsThatFit([], 0, 50), 0)
})

test('rowsThatFit: leaves room for the More button', () => {
  assert.equal(rowsThatFit(rows(40, 80, 120, 160), 150, 50), 2) // 100px for rows: 40 and 80 fit
  assert.equal(rowsThatFit(rows(40, 80, 120, 160), 60, 50), 0) // not even one: just More
})

test('rowsThatFit: never ends on a heading', () => {
  const r = [{ bottom: 20, heading: true }, { bottom: 60 }, { bottom: 80, heading: true }, { bottom: 120 }, { bottom: 160 }]
  assert.equal(rowsThatFit(r, 140, 50), 2) // 90px: heading 2 fits but its row doesn't, so it goes too
})

test('moreLabel: counts rows, not headings', () => {
  const r = [{ heading: true }, {}, { heading: true }, {}, {}]
  assert.equal(moreLabel(r, 2), '+2 more')
  assert.equal(moreLabel(r, 5), 'More')
  assert.equal(moreLabel(r, 0), '+3 more') // nothing fit above the button
  assert.equal(moreLabel(r, 0, ['{n} meal', '{n} meals']), '3 meals', 'a card that says what its rows are')
  assert.equal(moreLabel(r.slice(0, 2), 0, ['{n} meal', '{n} meals']), '1 meal')
})

const chore = (memberId: string | null, remaining: number) => ({ memberId, name: memberId, avatar: null, color: null, remaining, total: remaining })
const chores = [chore('maya', 2), chore('leo', 1), chore(null, 1)]

test("boardChores: a kid's device counts only their chores, plus Anyone's unless hidden", () => {
  assert.deepEqual(boardChores(chores, null, null, true), chores)
  assert.deepEqual(boardChores(chores, 'maya', 'maya', true).map(c => c.memberId), ['maya', null])
  assert.deepEqual(boardChores(chores, 'maya', 'maya', false).map(c => c.memberId), ['maya'])
  // A parent's filter (not a pinned device) keeps Anyone's, like the Chores tab.
  assert.deepEqual(boardChores(chores, 'leo', null, false).map(c => c.memberId), ['leo', null])
})

test("boardItems: Due soon follows the person picked, like their chores", () => {
  const lists = [{ id: 'family', memberIds: [] }, { id: 'maya', memberIds: ['maya'] }, { id: 'alex', memberIds: ['alex'] }]
  const item = (id: string, listId: string, memberId: string | null) => ({ id, listId, memberId })
  const items = [item('a', 'family', 'maya'), item('b', 'family', 'alex'), item('c', 'family', null), item('d', 'maya', null), item('e', 'alex', null), item('f', 'alex', 'maya')]
  const ids = (sel: string | null, focus: string | null = null, shared = true) => boardItems(items, lists, sel, focus, shared).map(i => i.id)
  assert.deepEqual(ids(null), ['a', 'b', 'c', 'd', 'e', 'f'], 'everyone: everything')
  assert.deepEqual(ids('maya'), ['a', 'c', 'd', 'f'], "theirs (assigned, or unassigned on their list) and the family's unassigned")
  assert.deepEqual(ids('maya', 'maya', false), ['a', 'd', 'f'], "a display pinned to them can hide the family's")
  assert.deepEqual(boardItems([item('g', 'gone', null)], [], 'maya', 'maya', true), [], 'an unassigned item on a list not loaded yet waits')
})

test('boardChores: also narrows reward requests to the person picked', () => {
  const reqs = [{ memberId: 'maya' }, { memberId: 'leo' }]
  assert.equal(boardChores(reqs, 'maya', 'maya', true).length, 1)
  assert.equal(boardChores(reqs, null, null, true).length, 2)
})

test('tileColumns: one row when every tile gets room, else balanced rows', () => {
  assert.equal(tileColumns(1238, 6), 6, 'wall: one row')
  assert.equal(tileColumns(713, 6), 3, 'tablet portrait: 3 + 3, not six slivers')
  assert.equal(tileColumns(896, 6), 3, 'tablet landscape: 3 + 3, not 4 + 2')
  assert.equal(tileColumns(713, 5), 3, '3 + 2')
  assert.equal(tileColumns(713, 4), 4, 'four still fit in a row')
  assert.equal(tileColumns(100, 3), 1)
})

test('pollHost: Today, else Coming up, else a strip above the cards', () => {
  assert.equal(pollHost(['clock', 'today', 'coming']), 'today')
  assert.equal(pollHost(['clock', 'coming', 'photo']), 'coming')
  assert.equal(pollHost(['clock', 'photo']), 'strip')
})

test("slotLayout: the card's rows first, then each item whole in order while it fits", () => {
  const items = [{ full: 100, row: 40 }, { full: 80, row: 40 }, { full: 150, row: 50 }]
  const whole = (o: Parameters<typeof slotLayout>[0]) => slotLayout(o).whole
  assert.deepEqual(whole({ fixed: true, rows: 200, space: 900, items }), [true, true, true])
  // 130 rows + 200 left over: the first goes whole (+60), the second too (+40), not the third (+100)
  assert.deepEqual(whole({ fixed: true, rows: 200, space: 460, items }), [true, true, false])
  // a later, smaller item can still fit after a big one didn't
  assert.deepEqual(whole({ fixed: true, rows: 200, space: 380, items: [{ full: 200, row: 40 }, { full: 60, row: 40 }] }), [false, true])
  // a busy day: rows only, the card's rows go behind More
  assert.deepEqual(slotLayout({ fixed: true, rows: 500, space: 300, items, chips: 50 }), { chips: false, whole: [false, false, false], need: 130 })
  // a phone or a scrolling board: rows
  assert.deepEqual(slotLayout({ fixed: false, rows: 0, space: 9999, items, chips: 50 }), { chips: false, whole: [false, false, false], need: 0 })
})

test("slotLayout: Today keeps one of its own rows, two when it can, beside the items (chips when rows would crowd them out)", () => {
  const items = [{ full: 100, row: 50 }, { full: 80, row: 50 }, { full: 150, row: 50 }] // 150 as rows
  const keep: [number, number] = [110, 170] // one event + More, two events + More
  const chips = (space: number, its = items) => slotLayout({ fixed: true, rows: 400, space, items: its, chips: 52, keep }).chips
  assert.equal(chips(330), false, 'rows leave 180: two events fit beside them')
  assert.equal(chips(300), true, 'rows leave 150 (one event), chips leave 248: two events')
  assert.equal(chips(250), true, 'rows leave 100, room for More but not one event: chips, never a bare "Show 8"')
  assert.equal(chips(200), true, 'rows leave nothing: chips (148: one event)')
  assert.equal(chips(270, [items[0], items[1]]), false, 'rows leave 170: two events beside the rows')
  assert.equal(chips(180), true, 'too tight for even one event beside chips: still the smallest slot')
  assert.equal(slotLayout({ fixed: true, rows: 400, space: 180, items, chips: 52, keep }).need, 162, '...and the card grows to one event + More + chips')
  assert.equal(chips(100, [items[0]]), false, 'one item stays a row')
  assert.equal(slotLayout({ fixed: true, rows: 400, space: 100, items: [items[0]], chips: 52, keep }).need, 160, '...one event + More + the row')
  assert.equal(slotLayout({ fixed: false, rows: 400, space: 100, items, chips: 52, keep }).need, 0, 'a scrolling board grows by itself')
  assert.equal(slotLayout({ fixed: true, rows: 20, space: 175, items, chips: 52, keep: [20, 20] }).chips, false, "a short day's one row fits beside the rows")
})

test('tileChips: one or two list or Rewards tiles go on the toolbar, three or more keep the row', () => {
  assert.equal(tileChips(['groceries'], true), true, 'one tile')
  assert.equal(tileChips(['shopping', 'rewards'], true), true, 'two tiles')
  assert.equal(tileChips(['groceries', 'shopping', 'rewards'], true), false, 'three keep the row')
  assert.equal(tileChips([], true), false, 'nothing to show')
  assert.equal(tileChips(['groceries'], false), false, 'no toolbar (a phone, or a locked view)')
  assert.equal(tileChips(['chores', 'groceries'], true), false, 'Chores, Due soon and Take now stay tiles')
  assert.equal(tileChips(['meds'], true), false)
})

test('chipFit: names when every chip fits whole, else icon and count, else the toolbar buttons lose their words', () => {
  assert.equal(chipFit([153, 188], [70, 72], 349, 150), 'names', 'both whole, with the gap between them')
  assert.equal(chipFit([153, 188], [70, 72], 340, 150), 'short', 'not both: no names, rather than "G… 14"')
  assert.equal(chipFit([153], [70], 153, 150), 'names')
  assert.equal(chipFit([153], [70], 100, 150), 'short')
  assert.equal(chipFit([153], [70], 60, 150), 'tight', 'not even icon and count: Family wall and Polls go to their icons')
  assert.equal(chipFit([153, 188], [70, 72], 120, 150), 'tight')
})

test('chipFit: room is the toolbar with Family wall and Polls showing their words', () => {
  // Measured while tight, the spot is `freed` wider than it would be with the words back.
  assert.equal(chipFit([153], [70], 60 + 150, 150, 'tight'), 'tight', 'the words back would leave 60: stay tight')
  assert.equal(chipFit([153], [70], 90 + 150, 150, 'tight'), 'short', 'room for icon and count with the words back')
  assert.equal(chipFit([153], [70], 72 + 150, 150, 'tight'), 'tight', 'a few px short of leaving: no flip-flopping at the edge')
})

test('chipFit: not even tight: the chips take a row of their own, and come back with room to spare', () => {
  assert.equal(chipFit([153, 188], [70, 72], 20, 100), 'wrap', 'icons and counts need 150, the row has 120')
  assert.equal(chipFit([153, 188], [70, 72], 140, 100, 'wrap'), 'tight', 'measured from the toolbar row: room again')
  assert.equal(chipFit([153, 188], [70, 72], 52, 100, 'wrap'), 'wrap', 'a few px short of leaving: no flip-flopping at the edge')
})

test('todayOrder: on now first, then upcoming, then the finished ones folded away', () => {
  const t = (h: number, m = 0) => `2026-10-07T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`
  const ev = (title: string, start: string, end: string, allDay = false) => ({ title, start, end, allDay })
  const events = [
    ev('Soccer', t(16), t(17, 30)),
    ev('Holiday', t(0), t(23, 59), true),
    ev('Piano', t(23, 55), t(23, 59)),
    ev('Meeting', t(16, 30), t(17)),
    ev('Reading', t(22, 25), t(23, 10)),
    ev('Late film', t(23, 0), t(23, 30)),
  ]
  const { shown, earlier } = todayOrder(events, Date.parse(t(22, 45)))
  assert.deepEqual(shown.map(e => e.title), ['Holiday', 'Reading', 'Late film', 'Piano'])
  assert.deepEqual(earlier.map(e => e.title), ['Soccer', 'Meeting'])
})

test('todayOrder: nothing over yet keeps the day in order', () => {
  const e = [{ title: 'b', start: '2026-10-07T10:00:00Z', end: '2026-10-07T11:00:00Z', allDay: false }, { title: 'a', start: '2026-10-07T09:00:00Z', end: '2026-10-07T09:30:00Z', allDay: false }]
  const r = todayOrder(e, Date.parse('2026-10-07T08:00:00Z'))
  assert.deepEqual(r.shown.map(x => x.title), ['a', 'b'])
  assert.equal(r.earlier.length, 0)
})

test('chipWords: the chips say what they count when that fits on their line, or on two beside one of the card rows', () => {
  assert.equal(chipWords(44, 44, 100, 200), true, 'one line either way')
  assert.equal(chipWords(44, 94, 300, 200), true, 'two lines still leave the card a row and More')
  assert.equal(chipWords(44, 94, 250, 200), false, 'two lines would crowd out the card: counts only')
})

test('withTimedChores: chores with a start time sit among the events by time, timer-only ones last, finished ones gone', () => {
  const ev = (title: string, minute: number) => ({ title, minute })
  const ch = (title: string, dueTime: string | null, done = false, pending = false) => ({ title, dueTime, done, pending })
  const rows = withTimedChores(
    [ev('All day fair', -1), ev('Soccer', 15 * 60), ev('Dinner', 18 * 60)],
    e => e.minute,
    [ch('Read', null), ch('Practice piano', '16:00'), ch('Feed fish', '07:30'), ch('Walk dog', '15:00'), ch('Done one', '09:00', true), ch('Waiting one', '10:00', false, true)],
  )
  assert.deepEqual(rows.map(r => 'event' in r ? r.event.title : `chore:${r.chore.title}`),
    ['All day fair', 'chore:Feed fish', 'Soccer', 'chore:Walk dog', 'chore:Practice piano', 'Dinner', 'chore:Read'])
  assert.deepEqual(withTimedChores([], () => 0, [ch('Read', null)]).map(r => 'chore' in r && r.chore.title), ['Read'])
})

test('boardFixed: a wall or tablet on its side shares out its height; a cast screen does from two columns up', () => {
  assert.equal(boardFixed(1200, true), true)
  assert.equal(boardFixed(1200, false), false, 'an Android tablet on its side scrolls')
  assert.equal(boardFixed(860, true), false)
  assert.equal(boardFixed(860, false, true), true, 'a Nest Hub: 1024×600 less the rail')
  assert.equal(boardFixed(600, false, true), false, 'one column: still scrolls')
})

test('castFit: full size when the cards fit, else just small enough, never under 75%', () => {
  assert.equal(castFit(383, 383), 1)
  assert.equal(castFit(383, 300), 1)
  assert.equal(castFit(380, 400), 0.95)
  assert.equal(castFit(300, 1000), 0.75)
})

test('castFit: resizing the fitted cards preserves their scale instead of starting over', () => {
  const fitted = castFit(380, 400)
  assert.equal(fitted, 0.95)
  assert.equal(castFit(400, 400, fitted), fitted, 'its own resize must not enlarge the board again')
  assert.equal(castFit(400, 390, fitted), fitted, 'wrapping or hidden rows can free space')
  assert.equal(castFit(400, 420, fitted), 0.904, 'new overflow shrinks relative to the current scale')
  assert.equal(castFit(400, 1000, fitted), 0.75, 'the readability floor still applies')
  let scale = fitted
  for (let i = 0; i < 100; i++) scale = castFit(400, 400, scale)
  assert.equal(scale, fitted, 'repeated ResizeObserver deliveries settle at the same scale')
  assert.equal(castFit(400, 400), 1, 'a fresh fit after a viewport or appearance change may grow')
})

test('short three-column board: Today takes its whole column; meals go under the picture, no quote card', () => {
  assert.equal(boardShort(507), true) // a tablet on its side (1280x800)
  assert.equal(boardShort(780), false) // a wall
  assert.equal(tidbitCardsThatFit(1160, 507, true), 0)
  assert.equal(tidbitCardsThatFit(1160, 507, false), 1, 'two columns that scroll keep one')
  assert.equal(tidbitCardsThatFit(1700, 780, true), 3)
  const shown = ['clock', 'tiles', 'today', 'meals', 'photo', 'coming']
  assert.equal(boardAreas(shown, true)['--board-areas-3'], '"tiles tiles tiles" "clock today coming" "photo today coming" "photo today coming" "meals today coming"')
  assert.equal(boardAreas(shown)['--board-areas-3'], '"tiles tiles tiles" "clock today coming" "photo today coming" "photo today coming" "photo meals coming"', 'tall: as before')
  // With Chores' full card, Today keeps the top half and Chores the rest.
  assert.ok(boardAreas([...shown, 'chores'], true)['--board-areas-3'].endsWith('"photo chores coming" "meals chores coming"'))
})

test('stripFit: every chip on one line when they fit, else the ones that fit in order with room for +N', () => {
  assert.deepEqual(stripFit([100, 120, 80], 312, 40), [true, true, true], 'all three with their two gaps')
  assert.deepEqual(stripFit([100, 120, 80], 311, 40), [true, true, false], 'one short: two chips, then +1 (100 + 6 + 120 + 6 + 40 = 272)')
  assert.deepEqual(stripFit([100, 300, 80], 300, 40), [true, false, true], 'a chip too wide for what is left goes behind +N; a later one that fits still shows')
  assert.deepEqual(stripFit([300, 20], 200, 40), [false, true], 'a first chip wider than the line: the rest, then +N')
  assert.deepEqual(stripFit([], 100, 40), [])
})

test('rankStrip: by tier, then whose on a person\'s own device, then the sooner deadline, else as given', () => {
  const now = 1000
  const keys = (xs: { key: string }[]) => xs.map(x => x.key)
  const items = [
    { key: 'meal-kits' }, // tier 2 by default
    { key: 'trip', tier: 3 as const },
    { key: 'lunch', tier: 1 as const },
    { key: 'leave-later', tier: 1 as const, at: 9000 },
    { key: 'leave-soon', tier: 1 as const, at: 5000 },
    { key: 'meds', tier: 0 as const },
    { key: 'chores' },
  ]
  assert.deepEqual(keys(rankStrip(items, now)), ['meds', 'leave-soon', 'leave-later', 'lunch', 'meal-kits', 'chores', 'trip'])
  assert.deepEqual(keys(rankStrip([], now)), [])
  // Nothing ranked: today's order, untouched.
  assert.deepEqual(keys(rankStrip([{ key: 'a' }, { key: 'b' }, { key: 'c' }], now)), ['a', 'b', 'c'])
})

test('rankStrip: someone\'s own things first on their device, not on a shared one', () => {
  const items = [{ key: 'maya', for: ['maya'] }, { key: 'leo', for: ['leo'] }, { key: 'all' }]
  assert.deepEqual(rankStrip(items, 0, 'leo').map(x => x.key), ['leo', 'maya', 'all'])
  assert.deepEqual(rankStrip(items, 0, null).map(x => x.key), ['maya', 'leo', 'all'])
  // Never ahead of a more pressing tier.
  assert.deepEqual(rankStrip([{ key: 'now', tier: 0 as const }, { key: 'mine', for: ['leo'] }], 0, 'leo').map(x => x.key), ['now', 'mine'])
})

test('rankStrip: a chip whose time is up goes', () => {
  const items = [{ key: 'gone', at: 1000 }, { key: 'stays', at: 1001 }, { key: 'no deadline' }]
  assert.deepEqual(rankStrip(items, 1000).map(x => x.key), ['stays', 'no deadline'])
})

test('leadTier: a leave-by chip from an hour out, Now in the last 15 minutes and once it is past', () => {
  const min = 60_000, now = 0
  assert.equal(leadTier(61 * min, now), null, 'more than an hour out: the Today card has it')
  assert.equal(leadTier(60 * min, now), 1)
  assert.equal(leadTier(16 * min, now), 1)
  assert.equal(leadTier(15 * min, now), 0)
  assert.equal(leadTier(0, now), 0)
  assert.equal(leadTier(-5 * min, now), 0, 'leave-by passed, event not started: leave now')
})

test('nowAndNext: what is on (ending first) and what starts next, each with its tier and when it goes', () => {
  const min = 60_000, now = 100 * min
  const ev = (id: string, start: number, end: number, extra = {}) => ({ id, start: new Date(start * min).toISOString(), end: new Date(end * min).toISOString(), allDay: false, ...extra })
  const events = [ev('long', 0, 300), ev('reading', 90, 125), ev('soccer', 130, 220), ev('piano', 150, 160), ev('done', 10, 20)]
  const r = nowAndNext(events, now)
  assert.equal(r.now?.e.id, 'reading', 'the one ending soonest')
  assert.equal(r.now?.tier, 2)
  assert.equal(r.now?.at, 125 * min, 'gone when it ends')
  assert.equal(r.next?.e.id, 'soccer')
  assert.equal(r.next?.tier, 2, 'more than 15 minutes out')
  assert.equal(r.next?.at, 130 * min, 'gone when it starts')
  assert.equal(nowAndNext(events, 115 * min).next?.tier, 0, 'starts within 15 minutes: Now')
  // All-day and free events never count, as on Now / Next.
  const quiet = nowAndNext([ev('day', 0, 1000, { allDay: true }), ev('delivery', 90, 200, { busy: false })], now)
  assert.equal(quiet.now, null)
  assert.equal(quiet.next, null)
})

test('fixed columns keep each card once and isolate unrelated height budgets', () => {
  const shown = ['clock', 'photo', 'today', 'chores', 'meals', 'coming', 'due']
  assert.deepEqual(boardColumns(shown), [['clock', 'photo'], ['today', 'chores', 'meals'], ['coming', 'due']])
  assert.deepEqual(boardColumns(shown, true), [['clock', 'photo', 'meals'], ['today', 'chores'], ['coming', 'due']])
  assert.deepEqual(boardColumns(['clock', 'today', 'coming']), [['clock'], ['today'], ['coming']])
  assert.deepEqual(boardColumns(['photo', 'meals', 'due']), [['photo'], ['meals'], ['due']], 'missing leading cards leave no phantom slots')
  const extra = boardColumns([...shown, 'tiles', 'tidbit', 'tidbit2', 'tidbit3'])
  assert.deepEqual(extra, [['clock', 'photo', 'tidbit'], ['today', 'chores', 'meals', 'tidbit3'], ['coming', 'due', 'tidbit2']])
  assert.equal(new Set(extra.flat()).size, extra.flat().length)
})

test('a busy card reserves one complete row and More before short cards claim space', () => {
  assert.equal(minimumRowSpace(rows(44, 100, 160), 160, 50), 94)
  assert.equal(rowsThatFit(rows(44, 100, 160), minimumRowSpace(rows(44, 100, 160), 160, 50), 50), 1)
  assert.equal(minimumRowSpace([{ bottom: 30, heading: true }, { bottom: 100 }, { bottom: 180 }], 180, 50), 150, 'a heading stays with its first event')
  assert.equal(minimumRowSpace(rows(80), 80, 50), 80, 'one row needs no More button')
  assert.equal(minimumRowSpace([], 30, 50), 30, 'empty messages stay short')
})


test('column packing fills whole chore rows before leaving unused card space', () => {
  const chores = boardCardChoices(rows(44, 94, 154, 214), 214, 30, 50)
  assert.deepEqual(packBoardColumn([chores], 240), [234])
  assert.equal(rowsThatFit(rows(44, 94, 154, 214), 234 - 30, 50), 3)
})

test('Coming up receives spare height before an empty Due soon card', () => {
  const coming = boardCardChoices(rows(50, 110, 170, 230), 230, 30, 50)
  const empty = boardCardChoices([], 30, 30, 50)
  assert.deepEqual(packBoardColumn([coming, empty], 320), [260, 60])
})

test('short tips, empty messages and empty pictures never stretch to fill a column', () => {
  const cards = [80, 60, 70].map(height => [{ height, rows: 0, full: true }])
  assert.deepEqual(packBoardColumn(cards, 700), [80, 60, 70])
  assert.deepEqual(packBoardColumn([...cards, boardCardChoices(rows(44, 94, 154), 154, 30, 50)], 420), [80, 60, 70, 184])
})

test('Now chips exclude all-day, multi-day and very long events', () => {
  const now = Date.parse('2026-12-15T12:00:00Z')
  const e = (start: string, end: string, extra = {}) => ({ start, end, allDay: false, ...extra })
  for (const event of [
    e('2026-12-15T10:00:00Z', '2026-12-17T10:00:00Z'),
    e('2026-12-14T23:00:00Z', '2026-12-15T13:00:00Z'),
    e('2026-12-15T00:00:00Z', '2026-12-15T23:00:00Z'),
    e('2026-12-15T10:00:00Z', '2026-12-15T13:00:00Z', { allDay: true }),
  ]) assert.equal(nowAndNext([event], now).now, null)
  const overnight = e('2026-12-14T23:00:00Z', '2026-12-15T01:00:00Z')
  assert.equal(nowAndNext([overnight], Date.parse('2026-12-15T00:00:00Z')).now, null)
  assert.ok(nowAndNext([overnight], Date.parse('2026-12-15T00:00:00Z'), 'America/New_York').now, 'a local evening event can cross UTC midnight')
})

test('answering trivia never takes height from the picture: it and tidbits pack at their smallest and share what is left', () => {
  const clock = [{ height: 226, rows: 0, full: true }]
  const photo = [{ height: 100, rows: 0, full: false }, { height: 362, rows: 0, full: true }]
  const trivia = (full: number) => [{ height: 196, rows: 0, full: false }, { height: full, rows: 0, full: true }]
  const stretch = [false, true, true]
  // Before answering it fits whole; answered it outgrows the column and scrolls, and the picture keeps its size.
  assert.deepEqual(packBoardColumn([clock, photo, trivia(196)], 800, stretch), [226, 362, 196])
  assert.deepEqual(packBoardColumn([clock, photo, trivia(242)], 800, stretch), [226, 362, 212])
  // A shorter column: the picture takes what's left over trivia's smallest, answered or not.
  assert.deepEqual(packBoardColumn([clock, photo, trivia(196)], 600, stretch), [226, 178, 196])
  assert.deepEqual(packBoardColumn([clock, photo, trivia(242)], 600, stretch), [226, 178, 196])
  // A quote's extra rows don't shrink it either; the quote shows the rows that fit its share.
  const quote = boardCardChoices(rows(44, 94, 154, 214), 214, 30, 50)
  assert.deepEqual(packBoardColumn([clock, photo, quote], 800, stretch), [226, 362, 212])
  // Rows still come first: Today's meals under the picture on a short board keep their rows.
  const meals = boardCardChoices(rows(60, 120, 180), 180, 30, 50)
  assert.deepEqual(packBoardColumn([clock, photo, meals], 560, [false, true, false]), [226, 124, 210])
})

test('a card with a tall first row gives up its rows for its More button before the column overflows', () => {
  // 1024×768: the clock, the picture at its smallest and Today's meals, whose first row has a Done prepping button.
  const clock = [{ height: 137, rows: 0, full: true }]
  const photo = [{ height: 100, rows: 0, full: false }, { height: 360, rows: 0, full: true }]
  const meals = boardCardChoices(rows(128, 221, 312, 403, 494), 494, 50, 50)
  assert.deepEqual(meals[0], { height: 100, rows: 0, full: false }, 'just its heading and "5 meals"')
  const heights = packBoardColumn([clock, photo, meals], 400 - 24, [false, true, false])
  assert.ok(heights.reduce((a, b) => a + b) <= 376, `${heights} overflows the column`)
  assert.deepEqual(heights, [137, 139, 100])
  // A Nest Hub at its smallest zoom: even no rows overflows, so the picture gives up the rest, not the meals.
  const castMeals = boardCardChoices(rows(113, 215, 315, 414, 464), 464, 41, 50)
  assert.deepEqual(packBoardColumn([[{ height: 163, rows: 0, full: true }], photo, castMeals], 359 - 16, [false, true, false]), [163, 89, 91])
  // Only when it must: a row in every card beats more rows in one, as before.
  const chores = boardCardChoices(rows(44, 94, 144, 194), 194, 30, 50)
  assert.deepEqual(packBoardColumn([meals, chores], 352), [228, 124])
  assert.deepEqual(packBoardColumn([meals, chores], 330), [100, 224], 'room for one card\'s rows: the most rows')
})

test('stripGroups: the strip\'s hidden chips by area, in the order the strip ranked them', () => {
  const keys = ['school-lunch', 'late-chores', 'meal-kits', 'routine:m1', 'schoolwork', 'polls', 'leave:e1:x', 'trip', 'groceries', 'approvals', 'away', 'occasion:l8']
  const groups = stripGroups(keys.map(key => ({ key })))
  assert.deepEqual(groups.map(g => [g.group, g.items.map(i => i.key)]), [
    ['school', ['school-lunch', 'schoolwork']],
    ['chores', ['late-chores', 'routine:m1', 'approvals']],
    ['meals', ['meal-kits']],
    ['family', ['polls']],
    ['now', ['leave:e1:x']],
    ['travel', ['trip', 'away']],
    ['home', ['groceries', 'occasion:l8']],
  ])
  assert.deepEqual(stripGroups([]), [])
  assert.equal(stripGroups([{ key: 'something-new' }])[0].group, 'other', 'a chip nobody has grouped yet still shows')
})

test('glanceArea: the first quote slot left empty, only on a fixed board with something hidden', () => {
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 1, roomFor: 3 }), 'tidbit2')
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 0, roomFor: 3 }), 'tidbit')
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 3, roomFor: 3 }), null, 'every slot has a quote card')
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 0, roomFor: 0 }), null, 'a wall with no room for quote cards')
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 0, roomFor: 0, short: true }), 'tidbit2', 'a Nest Hub: under Coming up, not behind +N more')
  assert.equal(glanceArea({ fixed: true, hidden: 2, tidbits: 1, roomFor: 1 }), null)
  assert.equal(glanceArea({ fixed: true, hidden: 0, tidbits: 1, roomFor: 3 }), null, 'nothing hidden')
  assert.equal(glanceArea({ fixed: false, hidden: 2, tidbits: 1, roomFor: 3 }), null, 'a board that scrolls keeps +N more')
})

test('glanceFit: whole group cards in their order, each that still fits, never part of one', () => {
  assert.deepEqual(glanceFit([100, 80, 120], 400, 12), [true, true, true])
  assert.deepEqual(glanceFit([100, 80, 120], 192, 12), [true, true, false], 'exactly two with the gap between them')
  assert.deepEqual(glanceFit([100, 80, 120], 191, 12), [true, false, false])
  assert.deepEqual(glanceFit([100, 80, 120], 79, 12), [false, false, false], 'a busy board: none, so +N more stays in the strip')
  assert.deepEqual(glanceFit([469, 259, 88], 360, 8), [false, true, true], 'a tall Chores group does not keep Family and Now off the Board')
  assert.deepEqual(glanceFit([], 500, 12), [])
})

test('a Nest Hub: a tip shows whole above Coming up, never just "+1 more" beside empty space', () => {
  // Kids on 1024×600: the tip (two lines) over Coming up's rows, in a 379px column.
  const tip = boardCardChoices(rows(52, 70), 70, 79, 50)
  assert.deepEqual(tip[0], { height: 129, rows: 0, full: false }, 'its smallest is just its heading and "+1 more"')
  const coming = boardCardChoices([{ bottom: 30, heading: true }, ...rows(100, 170, 240, 310, 380)], 380, 40, 50)
  const t = columnCard('text', tip), c = columnCard('card', coming)
  assert.deepEqual(t, { choices: [{ height: 149, rows: 2, full: true }], stretch: false })
  const heights = packBoardColumn([t.choices, c.choices], 379 - 8, [t.stretch, c.stretch])
  assert.equal(heights[0], 149, 'the tip, whole')
  assert.equal(heights[1], 190, 'Coming up: its day and first row, then More')
  assert.ok(heights[0] + heights[1] <= 371, 'nothing overlaps')
  assert.deepEqual(columnCard('stretch', tip), { choices: tip, stretch: true }, 'trivia still scrolls in what is left')
})

test('glanceChoices: the strip\'s hidden chips get a card on the Board before Coming up gets more rows', () => {
  assert.deepEqual(glanceChoices([100, 80], 8), [{ height: 0, rows: 0, full: false }, { height: 80, rows: 1, full: false }, { height: 100, rows: 1, full: false }, { height: 188, rows: 2, full: true }])
  assert.deepEqual(glanceChoices([], 8), [{ height: 0, rows: 0, full: true }])
  // Each height is what glanceFit shows there, so the stack shows the cards its column made room for.
  for (const c of glanceChoices([469, 259, 88, 187], 8)) assert.equal(glanceFit([469, 259, 88, 187], c.height, 8).filter(Boolean).length, c.rows)
  // 1024×600: Coming up alone would take the column; with the group cards it keeps a row and one card shows.
  const coming = boardCardChoices([{ bottom: 30, heading: true }, ...rows(78, 170, 262, 354)], 354, 40, 50)
  assert.deepEqual(packBoardColumn([coming, glanceChoices([110, 96], 8)], 349 - 8), [168, 110])
  // More room: the most rows and cards together, Coming up whole before a second card.
  assert.deepEqual(packBoardColumn([coming, glanceChoices([110, 96], 8)], 520 - 8), [394, 110])
  assert.deepEqual(packBoardColumn([coming, glanceChoices([110, 96], 8)], 620 - 8), [394, 214])
})

test('fabSpace: rows under the add button go to More, measured in the board\'s own units', () => {
  const box = { left: 590, right: 870, top: 230, bottom: 580, height: 350 }
  const fab = { left: 834, right: 898, top: 512, bottom: 576, height: 64 }
  assert.deepEqual(fabSpace(box, null), { space: 350, beside: 0 })
  assert.deepEqual(fabSpace(box, fab), { space: 274, beside: 76 }, 'More goes beside the button')
  assert.deepEqual(fabSpace({ ...box, right: 580 }, fab), { space: 350, beside: 0 }, 'a column left of the button')
  // Chrome 114 (a Nest Hub) at zoom 0.75: the card reports its own units (screen px / 0.75), the button screen px.
  const z = 0.75, legacy = { left: 590 / z, right: 870 / z, top: 230 / z, bottom: 500 / z, height: 270 / z }
  const old = fabSpace(legacy, fab)
  assert.ok(old.space < 200, `mixing units hides rows that are clear of the button (${old.space})`)
  assert.deepEqual(fabSpace(legacy, fab, 1 / z), { space: 360, beside: 0 }, 'clear of the button: every row')
  assert.equal(Math.round(fabSpace({ ...legacy, bottom: 580 / z, height: 350 / z }, fab, 1 / z).space * z), 274, 'under it: the same rows as at full size')
})

test('castFit: a shrink left by the page loading grows back once every column has room to spare', () => {
  assert.equal(castFit(536, 536, 0.755, 0.27), 1, 'Chrome 114 on load: three quarters size with a quarter of every column empty')
  assert.equal(castFit(536, 536, 0.755, 0.09), 0.755, 'a fit that just fits stays')
  assert.equal(castFit(536, 536, 0.755), 0.755, 'a column that does not say keeps the scale')
  assert.equal(castFit(400, 420, 0.95, 0.5), 0.904, 'overflow still shrinks')
  // Growing then shrinking settles: the shrink leaves almost nothing spare.
  let scale = castFit(536, 536, 0.755, 0.27)
  scale = castFit(405, 419, scale)
  assert.equal(scale, 0.966)
  assert.equal(castFit(419, 419, scale, 0.01), 0.966)
})

test('tidbitCardsShown: a layout\'s tips and quotes stay off a short screen, so Chores today and Coming up get rows', () => {
  assert.equal(tidbitCardsShown({ layout: true, roomFor: 0, fixed: true, short: true }), 0, 'Kids on a Nest Hub (1024×600 or 1280×800)')
  assert.equal(tidbitCardsShown({ layout: true, roomFor: 3, fixed: true, short: false }), 3, 'a wall keeps them')
  assert.equal(tidbitCardsShown({ layout: true, roomFor: 1, fixed: false, short: true }), 3, 'a board that scrolls keeps them')
  assert.equal(tidbitCardsShown({ layout: false, roomFor: 1, fixed: false, short: false }), 1, 'the default arrangement: what fits')
})

test('balanceColumns: a card hiding all its rows moves to a column with room, so each card shows a row first', () => {
  const card = (id: string, ...hs: number[]) => ({ id, stretch: false, movable: true, choices: hs.map((height, i) => ({ height, rows: i, full: i === hs.length - 1 })) })
  const clock = { id: 'clock', stretch: false, movable: false, choices: [{ height: 160, rows: 0, full: true }] }
  const photo = { id: 'photo', stretch: true, movable: false, choices: [{ height: 100, rows: 0, full: false }, { height: 300, rows: 0, full: true }] }
  // Kids on a Nest Hub: Today and Chores can't both show a row, Coming up has room under its last one.
  const today = card('today', 90, 200, 300), chores = card('chores', 90, 180, 250), coming = card('coming', 90, 120)
  assert.deepEqual(balanceColumns([[clock, photo], [today, chores], [coming]], 340, 8), [['clock', 'photo'], ['today'], ['coming', 'chores']])
  // When each card already shows a row, nothing moves, even if a move would show one more.
  const roomy = card('coming', 90, 150, 300)
  assert.deepEqual(balanceColumns([[clock, photo], [card('today', 90, 160, 230), card('chores', 90, 150)], [roomy]], 340, 8), [['clock', 'photo'], ['today', 'chores'], ['coming']])
  // No column has room for the card: it stays where the layout put it.
  assert.deepEqual(balanceColumns([[clock, photo], [today, chores], [card('coming', 90, 260, 400)]], 340, 8), [['clock', 'photo'], ['today', 'chores'], ['coming']])
  // The clock and the picture never move, and a column is never emptied.
  assert.deepEqual(balanceColumns([[clock], [today, chores]], 340, 8), [['clock'], ['today', 'chores']])
})

test('packAboveFab: when none of the strip\'s group cards fits above the add button, the card above them uses the room beside it', () => {
  // Coming up (one row at 205, two at 310) above a group card (120), 300 above the button, 50 beside it.
  const coming = [{ height: 90, rows: 0, full: false }, { height: 205, rows: 1, full: false }, { height: 310, rows: 2, full: false }, { height: 900, rows: 9, full: true }]
  const glance = glanceChoices([120], 8)
  // Above the button, Coming up's row and the group card don't fit together (325), nor do its two rows: its row first.
  assert.deepEqual(packBoardColumn([coming, glance], 300), [205, 0])
  // Beside the button, More fits: two rows rather than none.
  assert.deepEqual(packAboveFab([coming, glance], 400, 300, 50), [310, 0])
  // A group card that fits with a row still ends above the button, and still comes first.
  assert.deepEqual(packAboveFab([coming, glance], 400, 330, 50), [205, 120])
  // Nothing beside the button (it leaves no room for More), or a column too short for it: as before.
  assert.deepEqual(packAboveFab([coming, glance], 400, 300, 0), [205, 0])
  assert.deepEqual(packAboveFab([coming, glance], 305, 300, 50), [205, 0])
})

test('a card\'s own first row comes before the strip\'s group cards (a Nest Hub\'s measurements)', () => {
  // Coming up and the group cards under it, 372 high, 305 above the add button, More fits beside it.
  const coming = [{ height: 94, rows: 0, full: false }, { height: 224, rows: 1, full: false }, { height: 415, rows: 2, full: false }, { height: 1037, rows: 9, full: true }]
  const glance = [{ height: 0, rows: 0, full: false }, { height: 96, rows: 1, full: false }, { height: 248, rows: 1, full: false }, { height: 351, rows: 2, full: true }]
  // Its row and a group card don't fit together above the button: its row wins, not "+9 more" and a card.
  assert.deepEqual(packAboveFab([coming, glance], 372 - 8, 305 - 8, 50), [224, 0])
  assert.deepEqual(packBoardColumn([coming, glance], 297), [224, 0])
  // With room for both, both.
  assert.deepEqual(packBoardColumn([coming, glance], 330), [224, 96])
})

test('boardCardChoices: room left after every row goes to the filler rows (Today\'s other chores)', () => {
  // Two rows (bottoms 97, 250) and three chores after them (bottoms 313, 376, 439), 44 of heading and padding.
  const choices = boardCardChoices(rows(97, 250), 250, 44, 50, [313, 376, 439])
  assert.deepEqual(choices.slice(-4), [{ height: 294, rows: 2, full: true }, { height: 357, rows: 2, full: true }, { height: 420, rows: 2, full: true }, { height: 483, rows: 2, full: true }])
  // A column 372 high shows both rows and one chore; the chores never take a row from another card.
  assert.deepEqual(packBoardColumn([choices], 372), [357])
  const meals = boardCardChoices(rows(60, 120), 120, 30, 50)
  assert.deepEqual(packBoardColumn([choices, meals], 372 - 8), [191, 150])
})

test('glanceColumn: the group cards go where they show more, never at the cost of a row', () => {
  const today = boardCardChoices(rows(97), 97, 44, 50, [160, 223, 286]) // one row, then chores
  const coming = [{ height: 94, rows: 0, full: false }, { height: 224, rows: 1, full: false }, { height: 415, rows: 2, full: false }]
  const glance = [{ height: 0, rows: 0, full: false }, { height: 96, rows: 1, full: true }]
  const room = [{ space: 372, above: 372, beside: 0 }, { space: 372, above: 305, beside: 50 }]
  const card = (choices: typeof coming) => ({ choices, stretch: false })
  // No room under Coming up above the button, room under Today (its chores give way): Today's column.
  assert.equal(glanceColumn([[card(today)], [card(coming)]], glance, 1, room, 8), 0)
  // Today's rows need the room: they stay, and so does the stack.
  const busy = boardCardChoices(rows(97, 250), 250, 44, 50, [313])
  assert.equal(glanceColumn([[card(busy)], [card(coming)]], glance, 1, room, 8), 1)
})
