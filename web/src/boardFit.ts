// How many of a Board card's rows fit its space (Board.tsx FitBody measures, this decides), and whose chores it counts. Pure, so
// it's tested in test/boardFit.test.ts.

import { t, tm } from './i18n.ts'
import { asShown, showsFor, type Shown } from './family.ts'
import { blocksTime } from './leadTime.ts'
import { zonedDayKey } from './date.ts'

/** Rows in order, each with its bottom edge (px from the top of the card's body) and whether it's a
 *  heading (a day in Coming up). Returns how many rows to show: all of them when they fit in `space`,
 *  else as many as fit above the More button (`moreSpace`), never ending on a heading with nothing under it. */
export function rowsThatFit(rows: { bottom: number; heading?: boolean }[], space: number, moreSpace: number): number {
  if (!rows.length || rows[rows.length - 1].bottom <= space + 0.5) return rows.length
  let n = 0
  while (n < rows.length && rows[n].bottom <= space - moreSpace + 0.5) n++
  while (n > 0 && rows[n - 1].heading) n--
  return n
}

/** A busy card keeps its first complete row (and its heading) above More. Empty messages and
 * single-row cards stop at their content instead. Scrollable trivia passes no trimmable rows. */
export function minimumRowSpace(rows: { bottom: number; heading?: boolean }[], content: number, moreSpace: number): number {
  const first = rows.findIndex(row => !row.heading)
  return Math.min(content, first < 0 ? moreSpace : rows[first].bottom + (first < rows.length - 1 ? moreSpace : 0))
}

/** The More button's label: how many rows (not headings) the sheet adds, "+4 more"; when none fit and
 * the card says what its rows are (`what`: msg() texts for one and many, with {n}), "4 meals". */
export function moreLabel(rows: { heading?: boolean }[], shown: number, what?: [string, string]): string {
  const n = rows.slice(shown).filter(r => !r.heading).length
  return n === 0 ? t('More') : shown === 0 && what ? tm(n === 1 ? what[0] : what[1], { n }) : t('+{n} more', { n })
}

/** The Board's chore rows for who's shown, the same rule as the Chores tab: with someone picked,
 *  only their chores plus Anyone's, which only a device pinned to them (`focusMemberId`) can hide. */
export function boardChores<T extends { memberId: string | null }>(chores: T[], selected: Shown, focusMemberId: string | null, focusShowsShared: boolean): T[] {
  const shown = asShown(selected)
  return chores.filter(c => showsFor([c.memberId], shown, !focusMemberId || focusShowsShared))
}

/** Due soon's items for who's shown, the same rule as the chores: with someone picked, items
 *  assigned to them or unassigned on a list that's theirs, plus unassigned ones on a list for
 *  nobody (which only a device pinned to them can hide). `lists` says whose each list is. */
export function boardItems<T extends { memberId: string | null; listId: string }>(items: T[], lists: { id: string; memberIds: string[] }[], selected: Shown, focusMemberId: string | null, focusShowsShared: boolean): T[] {
  const shown = asShown(selected)
  if (!shown.length) return items
  const whose = new Map(lists.map(l => [l.id, l.memberIds]))
  return items.filter(i => {
    if (i.memberId) return shown.includes(i.memberId)
    const on = whose.get(i.listId)
    return !!on && showsFor(on, shown, !focusMemberId || focusShowsShared)
  })
}

/** grid-template-areas for the cards actually on the Board, one per layout (styles.css picks one
 * per container width), so a card that's turned off leaves no hole. `shown` is in phone order.
 * `short`: a short three-column board (boardShort), where Today takes its whole column and Today's
 * meals go under the picture, in the quote card's place (tidbitCardsThatFit has none there), so the
 * picture and quote give up height before Today does. */
export function boardAreas(shown: string[], short = false): Record<string, string> {
  const has = (a: string) => shown.includes(a)
  // Two columns: rows of two cards; a card whose partner is off spans the row.
  const two = [['tiles'], ['clock', 'photo'], ['today', 'coming'], ['due', 'chores'], ['meals', 'tidbit'], ['tidbit2', 'tidbit3']]
    .map(row => row.filter(has)).filter(row => row.length).map(([a, b = a]) => `"${a} ${b}"`)
  // Three full-height columns: a missing card's rows go to the card above it.
  // Tidbit cards share the bottom row: a second under Coming up / Due soon, a third under Today,
  // which moves Today's meals up a row (beside Chores' slot, taking it when Chores is off).
  const squeeze = short && !has('tidbit3')
  const middle = has('tidbit3') ? ['today', has('chores') ? 'chores' : 'today', 'meals', 'tidbit3'] : squeeze ? ['today', 'today', 'chores', 'chores'] : ['today', 'today', 'chores', 'meals']
  const cols = [['clock', 'photo', 'photo', squeeze ? 'meals' : 'tidbit'], middle, ['coming', 'coming', 'due', 'tidbit2']]
    .map(col => col.reduce<string[]>((out, a) => [...out, has(a) ? a : out[out.length - 1]], []))
  const three = [...(has('tiles') ? ['"tiles tiles tiles"'] : []), ...[0, 1, 2, 3].map(r => `"${cols.map(c => c[r]).join(' ')}"`)]
  return {
    // The last row is capped so a long meals or tidbit card can't squeeze the photo.
    '--board-rows-3': `${has('tiles') ? 'auto ' : ''}auto minmax(40px, 1fr) minmax(40px, 1fr) fit-content(30%)`,
    '--board-areas-1': shown.map(a => `"${a}"`).join(' '),
    '--board-areas-2': two.join(' '),
    '--board-areas-3': three.join(' '),
  }
}

/** Fixed boards share height within each column, never across unrelated cards.
 * Reuse the default area ordering, including the short-screen meal placement. */
export function boardColumns(shown: string[], short = false): string[][] {
  const rows = boardAreas(shown, short)['--board-areas-3'].match(/"[^"]+"/g) ?? []
  const cells = rows.map(row => row.slice(1, -1).split(' '))
  return [0, 1, 2].map(col => [...new Set(cells.map(row => row[col]).filter(id => shown.includes(id) && id !== 'tiles'))])
}

export type CardHeightChoice = { height: number; rows: number; full: boolean }

/** Only useful card heights: complete rows with More, or the complete content without More.
 * Drop a partial height when showing everything would be shorter than reserving the button.
 * The smallest is no rows, just More ("5 meals"), so a tall first row never pushes a column over.
 * `fill`: filler rows' bottoms (FitBody), whole heights past the last row, taken only when it's spare. */
export function boardCardChoices(rows: { bottom: number; heading?: boolean }[], content: number, chrome: number, moreSpace: number, fill: number[] = []): CardHeightChoice[] {
  const full = Math.ceil(chrome + content)
  let count = 0
  const choices: CardHeightChoice[] = rows.some(row => !row.heading) ? [{ height: Math.ceil(chrome + moreSpace), rows: 0, full: false }] : []
  rows.forEach((row, i) => {
    if (row.heading) return
    count++
    if (i < rows.length - 1) choices.push({ height: Math.ceil(chrome + row.bottom + moreSpace), rows: count, full: false })
  })
  choices.push({ height: full, rows: count, full: true })
  // Filler rows after them (Today's other chores, their `fill` bottoms) only take room that's left.
  for (const bottom of fill) if (bottom > content) choices.push({ height: Math.ceil(chrome + bottom), rows: count, full: true })
  return choices.filter((choice, i) => !choices.slice(i + 1).some(later => later.height <= choice.height))
}

/** Pack whole rows across one column. Empty/short cards have one content-sized choice, never
 * a stretchy remainder. Prefer the fewest cards down to just More, then the most visible rows,
 * then complete cards, then more of the column used.
 * `stretch` cards (the picture, tidbits) pack at their smallest, then share what's left in column order,
 * each up to its full height: the picture above a tidbit gets it first, so answering trivia (which
 * then scrolls) or a longer quote never takes height from the picture or another card's rows.
 * When even every card's smallest overflows (a cast screen), they go below theirs, the picture first. */
export function packBoardColumn(all: CardHeightChoice[][], space: number, stretch: boolean[] = []): number[] {
  const budget = Math.max(0, Math.floor(space))
  const best = columnFit(all, space, stretch)
  if (!best) { // even the smallest heights overflow: the picture and tidbits give up theirs before anything clips
    let over = all.reduce((sum, choices) => sum + choices[0].height, 0) - budget
    return all.map((choices, i) => {
      const cut = stretch[i] ? Math.min(choices[0].height, over) : 0
      over -= cut
      return choices[0].height - cut
    })
  }
  let spare = budget - best.used
  return best.heights.map((height, i) => {
    const grow = stretch[i] ? Math.max(0, Math.min(spare, all[i][all[i].length - 1].height - height)) : 0
    spare -= grow
    return height + grow
  })
}

type ColumnFit = { bare: number; rows: number; whole: number; heights: number[]; used: number }
const betterFit = (a: Omit<ColumnFit, 'heights' | 'used'>, b: Omit<ColumnFit, 'heights' | 'used'>) =>
  a.bare < b.bare || a.bare === b.bare && (a.rows > b.rows || a.rows === b.rows && a.whole > b.whole)

/** packBoardColumn's pick before stretching, with how many cards it leaves at just More (`bare`: not
 * the strip's group cards at no height, which show nothing rather than "+3 more", so a card's own
 * first row comes before them) and the rows it shows; null when even every card's smallest overflows. */
function columnFit(all: CardHeightChoice[][], space: number, stretch: boolean[] = []): ColumnFit | null {
  const cards = all.map((choices, i) => stretch[i] ? choices.slice(0, 1) : choices)
  type Fit = Omit<ColumnFit, 'used'>
  const budget = Math.max(0, Math.floor(space))
  let fits = new Map<number, Fit>([[0, { bare: 0, rows: 0, whole: 0, heights: [] }]])
  for (const choices of cards) {
    const next = new Map<number, Fit>()
    for (const [used, fit] of fits) for (const choice of choices) {
      const height = used + choice.height
      if (height > budget) continue
      const candidate = { bare: fit.bare + +(!choice.rows && !choice.full && choice.height > 0), rows: fit.rows + choice.rows, whole: fit.whole + +choice.full, heights: [...fit.heights, choice.height] }
      const previous = next.get(height)
      if (!previous || betterFit(candidate, previous)) next.set(height, candidate)
    }
    if (!next.size) return null
    fits = next
  }
  let result: Fit | undefined, used = Infinity
  // Ties go to the fuller column: the same rows, but taller ones, rather than space left empty.
  for (const [height, fit] of fits) if (!result || betterFit(fit, result) || !betterFit(result, fit) && height > used) { result = fit; used = height }
  return result ? { ...result, used } : null
}

/** packBoardColumn for a short board's column under the add button whose last card is the strip's
 * group cards (GlanceStack): those end above the button (`above`), but when none of them shows, the
 * card above them may go `beside` further, where its More sits beside the button (FitBody), rather
 * than leave that room empty. `space` is the column's. */
export function packAboveFab(all: CardHeightChoice[][], space: number, above: number, beside: number, stretch: boolean[] = []): number[] {
  const last = all.length - 1
  return packBoardColumn(raiseLast(all, beside), Math.min(space, above + beside), stretch).map((h, i) => i === last && h ? h - beside : h)
}
const raiseLast = (all: CardHeightChoice[][], by: number) => all.map((choices, i) => i === all.length - 1 ? choices.map(c => c.height ? { ...c, height: c.height + by } : c) : choices)

/** Which column of a short board the strip's group cards (`glance`, its choices) go at the foot of:
 * where they are (`from`) unless another shows more in all (fewer cards at just More, then more rows,
 * then more cards whole), as packed (packAboveFab under the add button: each column's `room`, its
 * height, the space above the button and how far More can go beside it). `columns`: each one's other
 * cards, as they pack (columnCard). A card's own rows count before the group cards', so they never take a row's room. */
export function glanceColumn(columns: { choices: CardHeightChoice[]; stretch: boolean }[][], glance: CardHeightChoice[], from: number, room: { space: number; above: number; beside: number }[], gap: number): number {
  const score = (at: number) => columns.map((cards, i) => {
    const all = i === at ? [...cards, { choices: glance, stretch: false }] : cards, gaps = gap * Math.max(0, all.length - 1)
    const { space, above, beside } = room[i], choices = all.map(c => c.choices), stretch = all.map(c => c.stretch)
    const fit = i === at ? columnFit(raiseLast(choices, beside), Math.min(space, above + beside) - gaps, stretch) : columnFit(choices, space - gaps, stretch)
    return fit ?? { bare: all.length + 1, rows: 0, whole: 0 }
  }).reduce((a, b) => ({ bare: a.bare + b.bare, rows: a.rows + b.rows, whole: a.whole + b.whole }))
  let best = from, top = score(from)
  columns.forEach((_, i) => { const s = score(i); if (betterFit(s, top)) { best = i; top = s } })
  return best
}

export type BalanceCard = { id: string; choices: CardHeightChoice[]; stretch: boolean; movable: boolean }
/** A short cast screen's layout columns (cards in order, `space`: a column's height, `gap` between
 * cards; or each column's, as one under the add button has less), with cards moved to the foot of another column while that leaves fewer cards at just
 * More (of those, the one showing the most rows; the lowest card in a column first): so every card
 * with rows shows one before another card shows a second, and spare room in one column goes to a
 * card hiding all its rows in another. Only `movable` cards move
 * (not the clock or the picture), a column is never emptied, and a move must do better, so the
 * columns stay as the layout has them when that's as good. Returns each column's ids. */
export function balanceColumns(columns: BalanceCard[][], space: number | number[], gap: number): string[][] {
  const score = (col: BalanceCard[], i: number) => {
    const fit = columnFit(col.map(c => c.choices), (typeof space === 'number' ? space : space[i]) - gap * Math.max(0, col.length - 1), col.map(c => c.stretch))
    return fit ?? { bare: col.length + 1, rows: 0, whole: 0 }
  }
  const total = (cols: BalanceCard[][]) => cols.map(score).reduce((a, b) => ({ bare: a.bare + b.bare, rows: a.rows + b.rows, whole: a.whole + b.whole }))
  let cols = columns.map(col => [...col]), now = total(cols)
  for (let moves = 0; moves < 4; moves++) {
    let best: { cols: BalanceCard[][]; score: typeof now } | null = null
    cols.forEach((from, a) => [...from.entries()].reverse().forEach(([i, card]) => { // the lowest card in a column first
      if (!card.movable || from.length < 2) return
      cols.forEach((_, b) => {
        if (a === b) return
        const next = cols.map(col => [...col])
        next[a].splice(i, 1)
        next[b].push(card)
        const s = total(next)
        const than = best?.score ?? now
        if (s.bare < than.bare || best && s.bare === than.bare && s.rows > than.rows) best = { cols: next, score: s }
      })
    }))
    if (!best) break
    ;({ cols, score: now } = best as { cols: BalanceCard[][]; score: typeof now })
  }
  return cols.map(col => col.map(c => c.id))
}

/** How a card packs in its column (packBoardColumn): `stretch` ones (the picture, trivia, which
 * scrolls, and a wall's "More today" cards) take their smallest, then share what's left; `text` (a
 * quote or a tip) shows whole or not at all, since its "+1 more" alone says nothing and leaves its
 * space empty; anything else picks among its choices. */
export function columnCard(kind: 'stretch' | 'text' | 'card', choices: CardHeightChoice[]): { choices: CardHeightChoice[]; stretch: boolean } {
  return kind === 'text' ? { choices: choices.slice(-1), stretch: false } : { choices, stretch: kind === 'stretch' }
}

/** The "More today" group cards' useful heights in a short board's column (GlanceStack): what
 * glanceFit shows at each, each card counted like a row, so the column makes room for at least one before it gives
 * another card more rows, and the strip's hidden chips show on the Board rather than behind its +N more. */
export function glanceChoices(heights: number[], gap: number): CardHeightChoice[] {
  const shows = new Map<number, number>() // a height -> how many cards it shows
  for (let set = 0; set < 1 << heights.length; set++) { // every height the cards can add up to (a handful of groups)
    const budget = heights.reduce((sum, h, i) => set & 1 << i ? sum + h + gap : sum, -gap)
    const fit = glanceFit(heights, budget, gap)
    shows.set(Math.ceil(Math.max(0, heights.reduce((sum, h, i) => fit[i] ? sum + h + gap : sum, -gap))), fit.filter(Boolean).length)
  }
  return [...shows].sort((a, b) => a[0] - b[0]).map(([height, n]) => ({ height, rows: n, full: n === heights.length }))
}

type Box = { left: number; right: number; top: number; bottom: number; height: number }
/** Where a card's rows end above the add button (FitBody): rows under it go to More, and More itself
 * sits beside it when there's room (`scale`: the card's text zoom, `beside`: how much of More's height
 * that frees). `box` is the rows' space as getBoundingClientRect gives it, `fab` the add button's, and
 * `k` turns the button's screen px into the box's units: 1, or 1 / zoom on a browser whose zoomed
 * elements report their own units (Chrome before 128, a Nest Hub's), else every row looks covered. */
export function fabSpace(box: Box, fab: Box | null, k = 1, scale = 1): { space: number; beside: number } {
  if (!fab) return { space: box.height, beside: 0 }
  const f = { left: fab.left * k, right: fab.right * k, top: fab.top * k }
  if (!(f.left < box.right && f.right > box.left && f.top < box.bottom)) return { space: box.height, beside: 0 }
  const space = Math.max(0, f.top - 8 * k - box.top)
  return { space, beside: f.left - box.left >= 160 * scale ? box.height - space : 0 }
}

/** How many tidbit cards a Board this size (CSS px) has room for: one on a phone (one column) and on
 *  a short two-column board; none on a short three-column one (`fixed`: a tablet on its side, a Nest
 *  Hub), where Today needs the height (boardAreas' `short`); up to three on two columns (the page
 *  scrolls) and on a wall-sized three-column board. */
export function tidbitCardsThatFit(width: number, height: number, fixed = false): number {
  if (width < 620) return 1
  if (fixed && boardShort(height)) return 0
  return width < 880 || height >= 640 ? 3 : 1
}

/** How many quote cards the Board shows: a layout's own (up to 3), except on a short fixed board (a
 *  Nest Hub, a tablet on its side), where Chores today and Coming up need the height; else what the
 *  default arrangement has room for (`roomFor`, tidbitCardsThatFit). */
export const tidbitCardsShown = ({ layout, roomFor, fixed, short }: { layout: boolean; roomFor: number; fixed: boolean; short: boolean }) =>
  !layout ? roomFor : fixed && short ? 0 : 3

/** Whether a fixed board (`height`: its CSS px) is short, a tablet on its side or a Nest Hub: boardAreas' `short`. */
export const boardShort = (height: number) => height < 700

/** Whether the Board shares out the screen's height in columns that don't scroll (styles.css, the
 *  `data-fixed` board): a wall or a tablet on its side, 880px wide and 640 tall; shorter, it stays
 *  two columns that scroll. A cast screen (a Nest Hub, 600px tall, nobody to scroll it) always
 *  shares it out once there's room for two columns, in its own layout's columns. */
export const boardFixed = (width: number, tall: boolean, cast = false) => cast ? width >= 620 : width >= 880 && tall

/** A cast screen's Board drawn smaller when even its cards' smallest sizes are taller than the screen
 *  (`client`: the Board's height, `need`: what its cards take at the current scale), so nothing is cut off
 *  and nothing scrolls; never under 75%, where a long Board scrolls rather than go unreadable. */
// Keep an existing fit when its cards resize: zoom changes wrapping and which rows fit, so growing
// back to full size on those notifications can start an endless shrink/grow loop. A fresh fit uses 1.
// `room`: the least spare share of any column's height at its cards' smallest (BoardColumn's
// data-over), when every column says. A tenth or more spare everywhere means the shrink came from
// something passing (the page still loading), so it starts again at full size; a shrink lands with
// almost none spare, so that can't repeat.
export const castFit = (client: number, need: number, current = 1, room?: number) =>
  need > client + 0.5 ? Math.max(0.75, Math.floor(current * client / need * 1000) / 1000) : current < 1 && room !== undefined && room >= 0.1 ? 1 : current

/** Columns for the Board's count tiles: one row when each gets `min` px, else as few balanced rows as
 * fit (six on a tablet: 3 + 3, not six slivers with their words cut off, nor 4 + 2). */
export function tileColumns(width: number, count: number, min = 160, gap = 12): number {
  const fit = Math.max(1, Math.floor((width + gap) / (min + gap)))
  return Math.ceil(count / Math.ceil(count / fit))
}

/** Where the Board shows open family polls (Polls.tsx PollsOnBoard): at the foot of Today, else of
 *  Coming up when a layout leaves Today out, else a slim strip above the cards. */
export const pollHost = (shown: string[]): 'today' | 'coming' | 'strip' =>
  shown.includes('today') ? 'today' : shown.includes('coming') ? 'coming' : 'strip'

/** How a card's "in Today" slot (Board.tsx TodaySlot) shows its items. Each gets at least its one
 *  row; the card's own rows (`rows`: their height) come first, and what's left of `space` (what the
 *  rows and the slot share) goes to items in order, each whole only if that still fits. The card
 *  always keeps room for one of its own rows, two when it can (`keep`: what one and two need, with
 *  the More button when more are left): when the items' rows would take that, they become one line
 *  of small chips (`chips`: its height), the smallest the slot gets. `need`: the least space for
 *  that (one row of the card's own and the slot), which the card grows to when it has less. Whole
 *  items only on a fixed-height board: a phone or a scrolling board would just grow, so it gets rows. */
export function slotLayout({ fixed, rows, space, items, chips = 0, keep = [0, 0] }: { fixed: boolean; rows: number; space: number; items: { full: number; row: number }[]; chips?: number; keep?: [number, number] }): { chips: boolean; whole: boolean[]; need: number } {
  const asRows = items.reduce((n, i) => n + i.row, 0)
  const none = { chips: false, whole: items.map(() => false), need: 0 }
  if (!fixed) return none
  const leaves = (slot: number, k: 0 | 1) => space - slot >= keep[k] - 0.5
  // Two of the card's rows beside the items' rows, else beside chips, else one beside rows, else chips.
  if (items.length > 1 && chips && !leaves(asRows, 1) && (leaves(chips, 1) || !leaves(asRows, 0))) return { chips: true, whole: none.whole, need: keep[0] + chips }
  let left = space - rows - asRows
  return {
    chips: false,
    need: keep[0] + asRows,
    whole: items.map(i => {
      const fits = i.full - i.row <= left + 0.5
      if (fits) left -= i.full - i.row
      return fits
    }),
  }
}

/** Whether the Board's tile row becomes chips on its toolbar (Board.tsx): one or two tiles that are
 *  just a count (a list, Rewards) would each stretch across a whole row, so they go on the toolbar
 *  when there's room for them (`toolbar`: not a phone's, nor a locked view without one). Three or
 *  more, or Chores, Due soon and Take now (which show who and what), keep the row. */
export const tileChips = (tiles: string[], toolbar: boolean) =>
  toolbar && tiles.length > 0 && tiles.length <= 2 && tiles.every(t => !['meds', 'chores', 'due'].includes(t))

/** How the toolbar chips fit their spot (`room`, px, with the buttons' words showing): with their whole
 *  names (`full`: each chip's width) when all fit, else each just its icon and count (`short`; never
 *  "G… 14"), else 'tight': short chips, and the toolbar's Polls and Outings buttons down to their
 *  icons, which frees `freed` px, else 'wrap': the chips on a row of their own (a portrait tablet).
 *  `was` is the current fit: measured while tight the spot is `freed` wider, and it takes a few px to
 *  spare to step back, so it can't flip back and forth at an edge. */
export function chipFit(full: number[], short: number[], room: number, freed: number, was: ChipFit = 'names', gap = 8): ChipFit {
  const r = was === 'tight' ? room - freed - gap : room
  const fits = (w: number[], n: number) => w.reduce((t, x) => t + x, 0) + gap * (w.length - 1) <= n + 0.5
  return fits(full, r) ? 'names' : fits(short, r) ? 'short' : fits(short, r + freed - (was === 'wrap' ? gap : 0)) ? 'tight' : 'wrap'
}
export type ChipFit = 'names' | 'short' | 'tight' | 'wrap'

/** Which of the Board's status chips (`widths`, in order) fit on its one line of `room`: all of
 *  them, else each in turn that still fits beside the +N chip (`more`) that opens the rest, so one
 *  wide chip doesn't push the narrower ones after it off the line. */
export function stripFit(widths: number[], room: number, more: number, gap = 6): boolean[] {
  if (widths.reduce((t, w) => t + w + gap, -gap) <= room + 0.5) return widths.map(() => true)
  let used = more
  return widths.map(w => used + gap + w <= room + 0.5 ? (used += gap + w, true) : false)
}

/** Where a status chip belongs when the strip has no room for it: the +N more sheet and the Board's
 *  "More today" card list them under these headings (Board.tsx GlanceGroups). */
export type StripGroup = 'now' | 'chores' | 'school' | 'meals' | 'family' | 'travel' | 'home' | 'other'
const STRIP_GROUPS: [StripGroup, RegExp][] = [
  ['now', /^(leave|now|next):|^meds$/],
  ['chores', /^(approvals|chores|late-chores|goals|milestones|rewards)$|^routine:/],
  ['school', /^(schoolwork|school-lunch)$/],
  ['meals', /^meal-kits$/],
  ['family', /^polls$/],
  ['travel', /^(trip|away)$/],
  ['home', /^(due|upkeep|groceries|shopping)$|^occasion:/],
]
/** The chips by group, each group where its most pressing chip was (the strip's ranking), chips in order. */
export function stripGroups<T extends { key: string }>(items: T[]): { group: StripGroup; items: T[] }[] {
  const out: { group: StripGroup; items: T[] }[] = []
  for (const it of items) {
    const group = STRIP_GROUPS.find(([, re]) => re.test(it.key))?.[0] ?? 'other'
    const g = out.find(o => o.group === group)
    if (g) g.items.push(it)
    else out.push({ group, items: [it] })
  }
  return out
}

/** The quote-card slot a fixed Board's "More today" card takes (the strip's hidden chips, grouped):
 *  the first one no quote card fills, while the screen has room for it (tidbitCardsThatFit), else on a
 *  short one (`short`, boardShort) the second's, under Coming up. None on a scrolling board: the
 *  strip's +N more holds them there. */
export function glanceArea({ fixed, hidden, tidbits, roomFor, short = false }: { fixed: boolean; hidden: number; tidbits: number; roomFor: number; short?: boolean }): string | null {
  if (!fixed || !hidden) return null
  // A short board (a Nest Hub) has no quote cards: the cards go under Coming up, which makes room for one.
  if (tidbits >= roomFor) return short && !tidbits ? 'tidbit2' : null
  return ['tidbit', 'tidbit2', 'tidbit3'][tidbits] ?? null
}

/** Which of the stacked group cards (their `heights`, in order) fit `space` whole, with `gap` between
 *  them: each in turn that still fits, so one tall group doesn't keep the smaller ones after it off
 *  the Board (stripFit's rule). Never part of a card: the rest stay behind the strip's +N more. */
export function glanceFit(heights: number[], space: number, gap: number): boolean[] {
  let used = -gap
  return heights.map(h => used + gap + h <= space + 0.5 ? (used += gap + h, true) : false)
}

/** How pressing a status chip is: 0 now (a dose due, time to leave), 1 needs someone today (a lunch
 *  to pick, a vote), 2 today's state (the default), 3 good to know (a trip, a goal). `at`: when it
 *  stops mattering (ms), the sooner first; `for`: whose it is (member ids), none for everyone's. */
export type StripRank = { tier?: 0 | 1 | 2 | 3; at?: number; for?: string[] }

/** The status strip's chips, most pressing first (stripFit then keeps that order): by tier, then on a
 *  person's own device (`me`) theirs first, then the sooner `at`; ties keep the order given. A chip
 *  whose `at` has come (`now`) goes. */
export function rankStrip<T extends StripRank>(items: T[], now: number, me?: string | null): T[] {
  const mine = (x: T) => me && x.for?.includes(me) ? 0 : 1
  return items.map((x, i) => ({ x, i })).filter(({ x }) => x.at === undefined || x.at > now)
    .sort((a, b) => (a.x.tier ?? 2) - (b.x.tier ?? 2) || mine(a.x) - mine(b.x) || (a.x.at ?? Infinity) - (b.x.at ?? Infinity) || a.i - b.i)
    .map(({ x }) => x)
}

/** A leave-by (or start-prep) time's chip: none more than an hour out (Today's row has it), then
 *  needs-you, then now in its last 15 minutes and once it's passed (`lead`, `now`: ms). */
export function leadTier(lead: number, now: number): 0 | 1 | null {
  const left = lead - now
  return left > 60 * 60_000 ? null : left > 15 * 60_000 ? 1 : 0
}

type Timed = { start: string; end: string; allDay: boolean; busy?: boolean }
/** Now / Next as status chips (the Board's strip stands in for the Now / Next bar): what's on, the
 *  one ending soonest, gone when it ends; and what starts next, Now in its last 15 minutes, gone when
 *  it starts. All-day and free events do not count. Now also skips multi-day events and events over 12 hours. `now`: ms. */
export function nowAndNext<T extends Timed>(events: T[], now: number, timezone = 'UTC'): { now: { e: T; tier: 2; at: number } | null; next: { e: T; tier: 0 | 2; at: number } | null } {
  const timed = events.filter(blocksTime)
  const on = timed.filter(e => {
    const start = Date.parse(e.start), end = Date.parse(e.end)
    return start <= now && now < end && end - start <= 12 * 60 * 60_000
      && zonedDayKey(e.start, timezone) === zonedDayKey(new Date(end - 1).toISOString(), timezone)
  }).sort((a, b) => Date.parse(a.end) - Date.parse(b.end))[0]
  const next = timed.filter(e => Date.parse(e.start) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0]
  return {
    now: on ? { e: on, tier: 2, at: Date.parse(on.end) } : null,
    next: next ? { e: next, tier: Date.parse(next.start) - now <= 15 * 60_000 ? 0 : 2, at: Date.parse(next.start) } : null,
  }
}

/** Today's events on the Board, for a glance late in the day: what's on now (all-day ones too), then
 *  what's next, in start order; the ones already over go to `earlier`, which the card folds into one
 *  "3 earlier" row, so they never push what's on now behind "+N more". */
export function todayOrder<T extends { start: string; end: string; allDay: boolean }>(events: T[], now: number): { shown: T[]; earlier: T[] } {
  const byStart = [...events].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  const over = (e: T) => !e.allDay && Date.parse(e.end) < now
  const on = (e: T) => e.allDay || Date.parse(e.start) <= now
  return { shown: [...byStart.filter(e => !over(e) && on(e)), ...byStart.filter(e => !over(e) && !on(e))], earlier: byStart.filter(over) }
}

/** Whether the "in Today" slot's chips (slotLayout's `chips`) say what they count ("3 to take"): when
 *  that's still one line (`words`: its height, wrapping as it needs, vs `chips`: the counts alone), or
 *  when its lines still leave `keep` (the card's first row and More) of the `space`. Never clipped. */
export const chipWords = (chips: number, words: number, space: number, keep: number) =>
  words <= chips + 0.5 || space - words >= keep - 0.5

/** Today's rows on the Board: the events (in todayOrder's order) with the chores that have a start
 *  time or a timer between them by time of day. `minute`: an event's start in minutes after midnight
 *  (-1 for all day or one that began before today). A chore with a timer and no start time goes
 *  last; one that's done or waiting for a parent's OK drops off, like an event that's over. */
export function withTimedChores<E, C extends { dueTime: string | null; done: boolean; pending: boolean }>(events: E[], minute: (e: E) => number, chores: C[]): ({ event: E } | { chore: C })[] {
  const at = (t: string | null) => t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 24 * 60
  const left = chores.filter(c => !c.done && !c.pending).sort((a, b) => at(a.dueTime) - at(b.dueTime))
  const out: ({ event: E } | { chore: C })[] = []
  let i = 0
  for (const event of events) {
    while (i < left.length && at(left[i].dueTime) < minute(event)) out.push({ chore: left[i++] })
    out.push({ event })
  }
  return [...out, ...left.slice(i).map(chore => ({ chore }))]
}
