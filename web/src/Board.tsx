import PetCare from './PetCare.tsx'
import { ApprovalSheet, useApprovals } from './Approvals.tsx'
import FamilyAnnouncements from './FamilyAnnouncements.tsx'
// Board view: the calendar as a family bulletin board - clock + weather, today, the week ahead,
// what's due, chores, a rotating picture and a quote or fact. Read-mostly; rows open the same
// things they do elsewhere (an event's detail sheet, the list, the chores tab).
import { boardListTiles } from './listSections.ts'
import { Children, isValidElement, Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useHashParam } from './hashQuery.ts'
import { useBoardMeasure } from './useBoardMeasure.ts'
import { createPortal } from 'react-dom'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import type { Board as BoardData, Milestone, EventInstance, List, ListItem, Member, OnlineTidbits, OnThisDayItem, Redemption, SnapshotEvent, TimedChore, WeatherDay } from './types.ts'
import { rewardsOn } from './types.ts'
import { zonedDayKey, zonedParts } from './date.ts'
import { LoadError } from './a11y.tsx'
import { dedupeEvents } from './dayLayout.ts'
import { formatTime } from './timeFormat.ts'
import { isLate } from './choreDay.ts'
import { durationLabel } from './timers.ts'
import { formatDate, intlLocale, MONTH_DAY, msg, t, tm, tn } from './i18n.ts'
import { useDeviceAppearance } from './useTheme.ts'
import { fitPicture, useSlideshowPictures } from './Screensaver.tsx'
import { boardSources, nightFieldsFor } from './saverSources.ts'
import { tidbitCardTitle, tidbitCards, tidbitFor, tidbitQuery, tidbitSlot, withOurs, yearsAgoToday, OURS_QUERY, type Tidbit } from './tidbits.ts'
import { BirthdayRow, ItemRow, dayName } from './Snapshot.tsx'
import PrepToday from './PrepToday.tsx'
import { BoardReadyToCook } from './ReadyToCook.tsx'
import TodaysMeals from './TodaysMeals.tsx'
import { boardGoals } from './tempCheck.ts'
import { TakeNowTile, useDueDoses, useTakeNowSlot } from './TakeNow.tsx'
import Sheet from './Sheet.tsx'
import GetStarted from './GetStarted.tsx'
import GetStuffDone from './GetStuffDone.tsx'
import { usePollSlot } from './Polls.tsx'
import { useSchoolLunchSlot } from './SchoolLunchSlot.tsx'
import { useLateChoresSlot } from './LateChores.tsx'
import { BasketIcon, CartIcon } from './icons.tsx'
import { boardCardChoices, packBoardColumn, packAboveFab, glanceColumn, columnCard, glanceChoices, fabSpace, balanceColumns, type CardHeightChoice, minimumRowSpace, boardColumns, boardAreas, boardChores, boardFixed, boardShort, castFit, boardItems, moreLabel, pollHost, rowsThatFit, slotLayout, tidbitCardsThatFit, tidbitCardsShown, chipFit, type ChipFit, tileChips, tileColumns, todayOrder, chipWords, withTimedChores, stripFit, rankStrip, leadTier, nowAndNext, type StripRank, stripGroups, glanceArea, glanceFit, type StripGroup } from './boardFit.ts'
import { forecastToday, temperatureRange } from './weatherText.ts'
import { wearFor } from './wear.ts'
import { columnRows, type BoardCardSpec, cardOn, layoutAreas, layoutFor, type BoardCardId, type CardDensity } from './boardLayout.ts'
import { blocksTime, leadIcon, leadOf, leadText, upcomingLeadToday } from './leadTime.ts'
import { durationLabel as untilLabel } from './NowNext.tsx'
import { onMinute } from './minuteTick.ts'
import { clockTimeZone } from './timezone.ts'
import { Face } from './Face'
import { ChoreTimerButton } from './ChoreTimer.tsx'
import { useUpkeepDue } from './Upkeep.tsx'
import { useTripGlance } from './tripGlance.tsx'
import { boardFood, foodLine, isOccasion, occasionPhase } from './occasion.ts'
import { dueLabel } from './upkeep.ts'
import RoutineHomeIndicator from './RoutineHomeIndicator.tsx'
import { useHomeRoutine } from './useHomeRoutine.ts'
import { routineHomeMembers } from './routineHome.ts'
import { showsFor } from './family.ts'

const REFRESH_MS = 10 * 60_000
// Auto shows the full Chores and Due soon cards only on a board this big (CSS px); smaller boards get the count tiles.
const FULL_W = 1600, FULL_H = 900
const noop = () => {}

function Avatar({ m }: { m: Pick<Member, 'name' | 'color' | 'avatar' | 'picture'> }) {
  return <Face m={m} className="board-avatar" />
}

/** A card's text size in a layout (boardLayout.ts), as a class. */
const densityClass = (d: CardDensity | undefined) => d && d !== 'normal' ? ` board-density-${d}` : ''

/** What turns the rect of something outside the Board (the add button) into the units of `el`'s, inside
 * `board`: 1, or 1 / the zoom between them (the cast fit times a card's text size) on a browser whose
 * zoomed elements report their own units, Chrome before 128 like a Nest Hub's. Zoom above the Board
 * applies to both alike. */
function screenToDrawn(el: HTMLElement, board: HTMLElement): number {
  let zoom = 1
  for (let e: HTMLElement | null = el; e; e = e === board ? null : e.parentElement) zoom *= parseFloat(getComputedStyle(e).zoom) || 1
  const drawn = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1
  return drawn / zoom
}

/** On the fixed board, the space in `el` (its rect `box`) above the add button (Calendar.tsx), which
 * covers what's under it (boardFit.ts fabSpace). Not once the board overflows (a Get started card
 * above the cards): it scrolls, so the button covers nothing for good. */
function aboveFab(el: HTMLElement, box: DOMRect, scale = 1) {
  const board = el.closest<HTMLElement>('[data-fixed]')
  const fab = board && board.scrollHeight <= board.clientHeight + 1 && document.querySelector('.fab')?.getBoundingClientRect() || null
  return fabSpace(box, fab, board && fab ? screenToDrawn(el, board) : 1, scale)
}

function fitCastBoard(el: HTMLElement) {
  const current = Number(el.style.getPropertyValue('--board-fit')) || 1
  // A column whose cards' smallest overflow cuts the picture to fit (packBoardColumn), so it says by how much.
  const columns = [...el.querySelectorAll<HTMLElement>('.board-custom-column')]
  const over = Math.max(0, ...columns.map(c => Number(c.dataset.over) || 0))
  // Every column's spare share at its cards' smallest, when they all say: lets a shrink from loading grow back.
  const rooms = columns.map(c => c.dataset.room).filter(r => r !== undefined).map(Number)
  const z = castFit(el.clientHeight, el.scrollHeight + over, current, columns.length && rooms.length === columns.length ? Math.min(...rooms) : undefined)
  if (z !== current) el.style.setProperty('--board-fit', String(z))
}

/** `?fitDebug=1`: what the fixed Board measured, over it, so one photo of a screen we can't attach a
 * debugger to (a Nest Hub) says why a card shows the rows it does. Each column: its height, the
 * space it packs into, how much its smallest cards overflow; each card: its text zoom, its height,
 * the rows it shows of all, and its choices (height/rows, F when whole). Not copy: never translated. */
const FIT_DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fitDebug')
function FitDebug({ board }: { board: React.RefObject<HTMLElement | null> }) {
  const [text, setText] = useState('')
  useEffect(() => {
    // Each line is name-value pairs: a name, then what it measured.
    const line = (pairs: Record<string, unknown>) => Object.entries(pairs).map(([k, v]) => k + v).join(' ')
    const r = (b: DOMRect) => [b.left, b.top, b.width, b.height].map(Math.round).join(',')
    const read = () => {
      const el = board.current
      if (!el) return
      const fab = document.querySelector('.fab')?.getBoundingClientRect()
      const head = line({ screen: [innerWidth, innerHeight].join(','), dpr: devicePixelRatio, fit: el.style.getPropertyValue('--board-fit') || 1, board: [el.clientHeight, el.scrollHeight].join('/'), fab: fab ? r(fab) : '-' })
      // Above the add button: the column's (BoardColumn) and a card's rows' (FitBody), in their own units.
      const above = (e: HTMLElement) => { const b = e.getBoundingClientRect(); return Math.round(aboveFab(e, b).space / (e.clientHeight ? b.height / e.clientHeight : 1)) }
      const columns = [...el.querySelectorAll<HTMLElement>('.board-custom-column')].flatMap((c, i) => [
        line({ c: i, box: r(c.getBoundingClientRect()), h: c.clientHeight, fab: above(c), space: c.dataset.space ?? '-', over: c.dataset.over, room: c.dataset.room }),
        ...([...c.children] as HTMLElement[]).map(k => {
          const rows = [...k.querySelectorAll<HTMLElement>(ROWS)].filter(e => !e.matches('.snap-day-heading'))
          const fit = k.querySelector<HTMLElement>(':scope > .board-fit')
          const choices = (JSON.parse(k.getAttribute('data-board-choices') || '[]') as CardHeightChoice[]).map(x => [x.height, x.rows].join('/') + (x.full ? 'F' : ''))
          return '  ' + line({ [k.className.replace(/board-card |board-/g, '')]: '', z: parseFloat(getComputedStyle(k).zoom) || 1, h: k.offsetHeight, set: k.style.getPropertyValue('--board-height') || '-',
            rows: [rows.filter(e => !e.hidden).length, rows.length].join('/'), ...fit ? { fit: fit.clientHeight, fitfab: above(fit) } : {}, choices: choices.join(',') })
        }),
      ])
      setText([head, ...columns].join('\n'))
    }
    read()
    const timer = setInterval(read, 2000)
    return () => clearInterval(timer)
  }, [board])
  return <pre className="board-fit-debug" aria-hidden="true">{text}</pre>
}

/** Fixed boards share height independently in each column. Unplaced children are sheets,
 * which keep their normal owner. Scrolling boards retain their row-by-row reading order.
 * `balance` (a layout on a short cast screen): cards move between columns when that leaves fewer
 * of them at just "+3 more" (boardFit.ts balanceColumns), from what each column measured.
 * `glance` (the default short board): the strip's group cards, by their slot, move to the column
 * where they show more (boardFit.ts glanceColumn). */
function BoardGrid({ columns, automatic, balance = false, glance, style, children }: {
  columns?: BoardCardSpec[][]; automatic?: boolean; balance?: boolean; glance?: string; style: React.CSSProperties; children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [moved, setMoved] = useState('') // balanceColumns' columns as JSON, when a card moved
  const slots = new Map<string, React.ReactNode>(), sheets: React.ReactNode[] = []
  Children.toArray(children).forEach(child => {
    if (!isValidElement<{ area?: string; 'data-board-area'?: string }>(child)) return
    const area = child.props.area ?? child.props['data-board-area']
    if (area) slots.set(area, child); else sheets.push(child)
  })
  const placed = (columns ?? []).map(col => col.map(c => c.id as string).filter(id => slots.has(id)))
  const layoutKey = JSON.stringify(placed)
  const arrange = balance || !!glance && placed.some(col => col.includes(glance))
  useLayoutEffect(() => {
    const grid = ref.current
    if (!arrange || !grid) { setMoved(''); return }
    const from: string[][] = JSON.parse(layoutKey)
    // Always from the layout's own columns: a card measures the same in any column, so this settles.
    const run = () => {
      const packs = new Map([...grid.querySelectorAll<HTMLElement>('[data-board-pack]')].map(e => [e.dataset.boardId, JSON.parse(e.dataset.boardPack!)]))
      const columns = [...grid.querySelectorAll<HTMLElement>(':scope > .board-custom-column')]
      if (columns.length !== from.length || columns.some(c => !c.dataset.space) || !from.flat().every(id => packs.has(id))) return
      const gap = parseFloat(getComputedStyle(columns[0]).gap) || 0
      let next: string[][]
      if (balance) next = balanceColumns(from.map(col => col.map(id => ({ id, ...packs.get(id), movable: id !== 'clock' && id !== 'photo' }))),
        columns.map(c => Number(c.dataset.space)), gap)
      else {
        const at = from.findIndex(col => col.includes(glance!))
        const room = columns.map(c => { const [space, above, beside] = c.dataset.space!.split(',').map(Number); return { space, above, beside } })
        const to = glanceColumn(from.map(col => col.filter(id => id !== glance).map(id => packs.get(id))), packs.get(glance!).choices, at, room, gap)
        next = from.map((col, i) => [...col.filter(id => id !== glance), ...i === to ? [glance!] : []])
      }
      const key = JSON.stringify(next) === layoutKey ? '' : JSON.stringify(next)
      setMoved(m => m === key ? m : key)
    }
    run()
    const watch = new MutationObserver(run)
    watch.observe(grid, { attributes: true, attributeFilter: ['data-board-pack', 'data-space'], subtree: true })
    const resize = new ResizeObserver(run)
    resize.observe(grid)
    return () => { watch.disconnect(); resize.disconnect() }
  }, [arrange, balance, glance, layoutKey])
  if (!columns) return <div className="board" style={style}>{children}</div>
  const shownColumns = (moved ? JSON.parse(moved) as string[][] : placed).map(col => col.filter(id => slots.has(id)))
  const tiles = slots.get('tiles')
  return <div ref={ref} className={`board board-custom-columns${automatic ? ' board-auto-columns' : ''}`} style={{ ...style, gridTemplateAreas: 'none', gridTemplateRows: tiles ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)' }}>
    {tiles}
    {columns.map((col, i) => <BoardColumn key={i} automatic={automatic} balance={balance} ids={arrange ? shownColumns[i] : undefined} style={{ gridColumn: i + 1, gridRow: tiles ? 2 : 1, gridTemplateRows: automatic ? undefined : columnRows(col) }}>
      {(arrange ? shownColumns[i] : col.map(c => c.id)).map(id => slots.get(id))}
    </BoardColumn>)}
    {sheets}
  </div>
}

/** `ids`: the cards' ids, in order, when the grid arranges its columns: each card then says how it
 * packs, and the column its space (`balance`, a layout's: one number; else its height, the space
 * above the add button and how far More goes beside it). */
function BoardColumn({ automatic, balance, ids, style, children }: { automatic?: boolean; balance?: boolean; ids?: string[]; style: React.CSSProperties; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const column = ref.current
    if (!automatic || !column) return
    const fit = () => {
      const cards = [...column.children] as HTMLElement[]
      // A card with bigger or smaller text is zoomed: its sizes are its own, the column's are these.
      const zooms = cards.map(card => parseFloat(getComputedStyle(card).zoom) || 1)
      const packed = cards.map(card => {
        const measured = card.getAttribute('data-board-choices')
        if (measured) return JSON.parse(measured) as CardHeightChoice[]
        if (card.matches('.board-photo')) {
          const empty = card.querySelector<HTMLElement>('.board-photo-empty')
          if (empty) return [{ height: Math.ceil(empty.offsetHeight + 16), rows: 0, full: true }]
          return [{ height: 100, rows: 0, full: false }, { height: Math.max(100, Math.ceil(card.clientWidth * 10 / 16)), rows: 0, full: true }]
        }
        const height = Math.ceil(parseFloat(card.style.minHeight) || card.scrollHeight)
        return [{ height, rows: 0, full: true }]
      }).map((choices, i) => columnCard(cards[i].matches('.board-photo, .board-glance-stack:not(.board-glance-rows)') ? 'stretch'
        : !cards[i].matches('.board-tidbit') ? 'card' : cards[i].querySelector('.board-trivia-body') ? 'stretch' : 'text',
      choices.map(c => ({ ...c, height: Math.ceil(c.height * zooms[i]) }))))
      if (ids) cards.forEach((card, i) => {
        const pack = JSON.stringify(packed[i])
        card.dataset.boardId = ids[i]
        if (card.dataset.boardPack !== pack) card.dataset.boardPack = pack
      })
      const choices = packed.map(p => p.choices)
      const gap = parseFloat(getComputedStyle(column).gap) || 0
      // A short board's "More today" cards go last and can't go beside the add button, so their column ends above it.
      // A balanced layout's rows end above it too, with room for More beside it (FitBody), so cards move to show them.
      // On the default board, when none of those cards shows, the card above them has More beside the button, where there's room for it.
      const box = column.getBoundingClientRect(), scale = column.clientHeight ? box.height / column.clientHeight : 1
      const fab = aboveFab(column, box), above = fab.space / scale
      const glance = cards.some(card => card.matches('.board-glance-rows'))
      const height = glance ? Math.min(column.clientHeight, above)
        : balance ? Math.min(column.clientHeight, above + MORE_SPACE) : column.clientHeight
      const beside = fab.beside ? MORE_SPACE : 0
      const published = balance ? String(Math.floor(height)) : [column.clientHeight, Math.min(column.clientHeight, above), beside].map(Math.floor).join(',')
      if (ids && column.dataset.space !== published) column.dataset.space = published
      const gaps = gap * Math.max(0, cards.length - 1), space = height - gaps
      const heights = glance && !balance ? packAboveFab(choices, column.clientHeight - gaps, space, beside, packed.map(p => p.stretch))
        : packBoardColumn(choices, space, packed.map(p => p.stretch))
      const least = choices.reduce((sum, c) => sum + c[0].height, 0)
      column.dataset.over = String(Math.max(0, Math.ceil(least - space)))
      column.dataset.room = String(space > 0 ? Math.round((space - least) / space * 1000) / 1000 : 0)
      cards.forEach((card, i) => {
        const height = `${Math.floor(heights[i] / zooms[i] * 100) / 100}px`
        if (card.style.getPropertyValue('--board-height') !== height) card.style.setProperty('--board-height', height)
      })
    }
    fit()
    const resize = new ResizeObserver(fit)
    resize.observe(column)
    // FitBody publishes new intrinsic budgets after content, text size or footer changes.
    const content = new MutationObserver(fit)
    content.observe(column, { attributes: true, attributeFilter: ['style', 'data-board-choices'], childList: true, subtree: true })
    return () => { resize.disconnect(); content.disconnect() }
  }, [automatic, balance, ids, children])
  return <div ref={ref} className="board-custom-column" style={style}>{children}</div>
}

/** `foot`: something right under the rows that always shows (the "in Today" slot), taking its space from them. */
function Card({ title, area, link, density, foot, what, rows, children }: { title: string; area: string; link?: React.ReactNode; density?: CardDensity; foot?: React.ReactNode; what?: [string, string]; rows?: string; children: React.ReactNode }) {
  return (
    <section className={`board-card board-${area}${densityClass(density)}`} aria-label={title}>
      <h3 className="snap-heading">{title}{link}</h3>
      <FitBody title={title} what={what} rows={rows}>{children}</FitBody>
      {foot}
    </section>
  )
}

function BoardWeatherRange({ day: { high, low, rainChance }, afterNow }: { day: WeatherDay; afterNow: boolean }) {
  const hasRange = high != null || low != null
  if (!hasRange && !rainChance) return null
  return (
    <span className="snap-dim board-wx-range">
      {afterNow && <span className="board-wx-sep" aria-hidden="true"> · </span>}
      {hasRange && <span className="board-wx-unit">
        {high != null && <><span className="sr-only">{t('high')} </span>{high}°</>}
        {high != null && low != null && ' / '}
        {low != null && <><span className="sr-only">{t('low')} </span>{low}°</>}
      </span>}
      {!!rainChance && <>
        {hasRange && <><span className="board-wx-sep" aria-hidden="true"> ·</span>{' '}</>}
        <span className="board-wx-unit">💧{rainChance}%</span>
      </>}
    </span>
  )
}

const ROWS = '.snap-list > li, .snap-day-heading'
const CHORE_ROWS = '.snap-list > li, .snap-day-heading, .board-routine-indicators > a'
const MEALS: [string, string] = [msg('{n} meal'), msg('{n} meals')] // Today's meals' More button: "4 meals"
const MORE_SPACE = 50 // the More button (44px) and the gap above it
/** A card's body that shows the rows that fit its space and a "+3 more" button for the rest, which
 *  opens the whole card in a sheet. Only a wall or tablet Board gives a card a fixed space; on a phone
 *  the card grows to its rows, so everything fits and nothing is cut. */
function FitBody({ title, rows = ROWS, bodyClass = 'board-body', head, what, scroll = false, children }: { title: string; rows?: string; bodyClass?: string; head?: React.ReactNode; what?: [string, string]; scroll?: boolean; children: React.ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState<string | null>(null)
  const [none, setNone] = useState(false) // no row fits: `head` shows above "+3 more"
  const [open, setOpen] = useState(false)
  const fit = useCallback(() => {
    const w = wrap.current, b = body.current
    if (!w || !b) return
    // Filler rows (.board-filler: Today's other chores) only take room that's left: never More.
    const fillers = [...b.querySelectorAll<HTMLElement>('.board-filler')]
    const els = [...b.querySelectorAll<HTMLElement>(rows)].filter(e => !e.matches('.board-filler'))
    const days = [...b.querySelectorAll<HTMLElement>('.board-day')]
    for (const e of [...els, ...days, ...fillers]) e.hidden = false
    // Measure without the last fit's heading and More button: they change the wrap's height, so the
    // next fit would undo this one, flipping every frame (rowsThatFit already leaves room for More).
    const extras = ([...w.children] as HTMLElement[]).filter(c => c !== b && !c.hidden)
    for (const e of extras) e.hidden = true
    const top = b.getBoundingClientRect().top
    const info = els.map(e => ({ bottom: e.getBoundingClientRect().bottom - top, heading: e.matches('.snap-day-heading') }))
    const card = w.parentElement!
    const css = getComputedStyle(card)
    const zoom = card.offsetWidth ? card.getBoundingClientRect().width / card.offsetWidth : 1
    const siblings = [...card.children].filter(e => e !== w)
    const chrome = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) + siblings.reduce((sum, e) => {
      const style = getComputedStyle(e)
      return sum + e.getBoundingClientRect().height / zoom + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
    }, 0)
    const content = Math.max(0, ...(els.length ? info.map(row => row.bottom) : [...b.children].map(e =>
      e.getBoundingClientRect().bottom - top + parseFloat(getComputedStyle(e).marginBottom) * zoom))) / zoom
    // Restore every row before measuring: a previous fit must never become the next height budget.
    // Sparse cards stop at their full content height; busy cards share the remaining column space.
    const minimum = minimumRowSpace(scroll ? [] : info.map(row => ({ ...row, bottom: row.bottom / zoom })), content, MORE_SPACE)
    const full = `${Math.ceil(chrome + content)}px`, min = `${Math.ceil(chrome + minimum)}px`
    if (card.style.getPropertyValue('--board-content-height') !== full) card.style.setProperty('--board-content-height', full)
    if (card.style.getPropertyValue('--board-min-height') !== min) card.style.setProperty('--board-min-height', min)
    // Trivia's smallest is its question, choices and answer line, as before it's answered; Try again scrolls.
    const keep = scroll && info.length > 3 ? [{ height: Math.ceil(chrome + info[2].bottom / zoom), rows: 0, full: false }] : []
    const fill = fillers.map(e => e.getBoundingClientRect().bottom - top)
    const choices = JSON.stringify([...keep, ...boardCardChoices(scroll ? [] : info.map(row => ({ ...row, bottom: row.bottom / zoom })), content, chrome, MORE_SPACE, fill.map(f => f / zoom))])
    if (card.getAttribute('data-board-choices') !== choices) card.setAttribute('data-board-choices', choices)
    // Two rows or more: on a short Board their titles keep to one line (styles.css), so more of them show.
    card.toggleAttribute('data-board-many', els.filter(e => !e.matches('.snap-day-heading')).length > 1)
    if (scroll) return // Trivia keeps every answer in its own scrolling body.
    // A card with bigger or smaller text is zoomed: measure the space as drawn, like the rows.
    const box = w.getBoundingClientRect(), scale = w.clientHeight ? box.height / w.clientHeight : 1
    for (const e of extras) e.hidden = false
    // Rows under the add button go to More; More sits beside it when there's room there.
    const { space, beside } = aboveFab(w, box, scale)
    const shown = rowsThatFit(info, space, Math.max(0, MORE_SPACE * scale - beside))
    els.forEach((e, i) => { e.hidden = i >= shown })
    fillers.forEach((e, i) => { e.hidden = shown < els.length || fill[i] > space })
    for (const d of days) d.hidden = !!d.querySelector('.snap-day-heading[hidden]') // a day whose rows all went
    setMore(shown < els.length ? moreLabel(info, shown, what) : null)
    setNone(shown === 0 && els.length > 0)
  }, [rows, what, scroll])
  useBoardMeasure(wrap, fit, children, true, rows)
  return (
    <div ref={wrap} className="board-fit">
      <div ref={body} className={bodyClass}>{children}</div>
      {none && head}
      {more && <button className="btn btn-secondary board-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>{more}</button>}
      {open && <Sheet title={title} onClose={() => setOpen(false)}><div className="board-sheet">{children}</div></Sheet>}
    </div>
  )
}

/** One thing in a card's "in Today" slot: shown whole (`full`), as one tappable row (`row`), or as a
 *  small chip sharing one line with the others when space is very tight (`chip`: its icon, then a
 *  `.board-slot-chip-short` count and a `.board-slot-chip-long` one in words, used when they fit: boardFit.ts chipWords). All plain elements
 *  (their sheets live with their owner), since they're also drawn unseen to measure. */
type SlotItem = { key: string; full: React.ReactNode; row: React.ReactNode; chip: React.ReactNode } & StripRank

/** The "in Today" slot at the foot of a Board card (Today; Coming up or a strip above the cards for a
 *  poll without Today): the small things about today (Take now, today's chores, what's due today, an
 *  open poll), in that order. The card's own rows come first; each item gets at least its row, always
 *  shown, and goes whole when the room left allows (boardFit.ts slotLayout), so nothing is clipped and
 *  no other card is squeezed. Every item and its row is drawn unseen too, to know their heights.
 *  `fixed`: the Board shares out the screen's height (the three-column wall or tablet board). */
function TodaySlot({ fixed, items }: { fixed: boolean; items: SlotItem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLElement | null>(null)
  const [whole, setWhole] = useState('') // '1' per item shown whole, or 'chips' ('words': chips with their words)
  const measure = useCallback(() => {
    const el = ref.current, fit = el?.parentElement?.querySelector<HTMLElement>(':scope > .board-fit')
    const unseen = el?.querySelector<HTMLElement>(':scope > .board-slot-measure')
    card.current = el?.parentElement ?? card.current
    if (!el || !fit || !unseen || !fixed) { setWhole(''); if (card.current) card.current.style.minHeight = ''; return }
    // The card's rows at full length: FitBody may have hidden some, shown just to measure and hidden
    // again before anything paints. All measured as drawn, since a card with bigger text is zoomed.
    const body = fit.firstElementChild as HTMLElement
    const cut = [...body.querySelectorAll<HTMLElement>('[hidden]')]
    for (const e of cut) e.hidden = false
    const top = body.getBoundingClientRect().top
    const scale = fit.clientHeight ? fit.getBoundingClientRect().height / fit.clientHeight : 1
    const rows = Math.max(0, ...[...body.children].map(c => c.getBoundingClientRect().bottom - top))
    // What the card needs to show its first one and two rows (and More, when more are left).
    const own = [...body.querySelectorAll<HTMLElement>(ROWS)].filter(e => !e.matches('.snap-day-heading')).map(e => e.getBoundingClientRect().bottom - top)
    const keep = (k: number) => own.length <= k ? rows : own[k - 1] + MORE_SPACE * scale
    for (const e of cut) e.hidden = true
    const [chipRow, wordRow] = [...unseen.querySelectorAll<HTMLElement>(':scope > .board-slot-chips')]
    const hs = [...unseen.children].filter(c => !c.matches('.board-slot-chips')).map(c => c.getBoundingClientRect().height)
    const chips = chipRow.getBoundingClientRect().height, wordsH = wordRow.getBoundingClientRect().height
    const sizes = Array.from({ length: hs.length / 2 }, (_, i) => ({ full: hs[2 * i], row: hs[2 * i + 1] }))
    // The rows don't stretch (the slot follows them), so their space is the card's, under its heading.
    const c = el.parentElement!, box = c.getBoundingClientRect(), padBottom = parseFloat(getComputedStyle(c).paddingBottom)
    const space = box.bottom - padBottom * scale - fit.getBoundingClientRect().top
    const how = slotLayout({ fixed, rows, space, items: sizes, chips, keep: [keep(1), keep(2)] })
    const words = how.chips && chipWords(chips, wordsH, space, keep(1))
    setWhole(how.chips ? (words ? 'words' : 'chips') : how.whole.map(b => b ? '1' : '0').join(''))
    // Never too short for that: the card's rows grow (a grid row grows to a minimum only as a length).
    c.style.minHeight = `${Math.ceil((top - box.top + how.need + (words ? wordsH - chips : 0)) / scale + padBottom)}px`
  }, [fixed])
  useBoardMeasure(ref, measure, items, fixed && items.length > 0)
  if (!items.length) return null
  return (
    <div ref={ref} className="board-slot">
      {whole === 'chips' || whole === 'words' ? <div className={`board-slot-item board-slot-chips ${whole === 'words' ? 'board-slot-words' : ''}`}>{items.map(it => <Fragment key={it.key}>{it.chip}</Fragment>)}</div>
        : items.map((it, i) => <div key={it.key} className="board-slot-item">{whole[i] === '1' ? it.full : it.row}</div>)}
      <div className="board-slot-measure" aria-hidden="true" inert>
        {items.map(it => [<div key={`${it.key}:full`} className="board-slot-item">{it.full}</div>, <div key={`${it.key}:row`} className="board-slot-item">{it.row}</div>])}
        <div className="board-slot-item board-slot-chips">{items.map(it => <Fragment key={it.key}>{it.chip}</Fragment>)}</div>
        <div className="board-slot-item board-slot-chips board-slot-words">{items.map(it => <Fragment key={it.key}>{it.chip}</Fragment>)}</div>
      </div>
    </div>
  )
}

const GROUP_TITLES: Record<StripGroup, string> = {
  now: msg('Now'), chores: msg('Chores and rewards'), school: msg('School'), meals: msg('Meals'),
  family: msg('Family'), travel: msg('Trips and time away'), home: msg('Lists and home'), other: msg('More'),
}
/** The strip's chips that didn't fit, whole, under a heading for each area (boardFit.ts stripGroups). */
function GlanceGroups({ items }: { items: SlotItem[] }) {
  return <>{stripGroups(items).map(g => (
    <div key={g.group} className="board-glance-group">
      <h4 className="snap-heading snap-day-heading board-glance-heading">{tm(GROUP_TITLES[g.group])}</h4>
      {g.items.map(it => <div key={it.key} className="board-slot-item">{it.full}</div>)}
    </div>
  ))}</>
}

/** A group's chips as a card of its own: the strip's chips that didn't fit, under their area's title. */
function GlanceGroupCard({ group, items }: { group: StripGroup; items: SlotItem[] }) {
  return (
    <section className="board-card board-glance" aria-label={tm(GROUP_TITLES[group])}>
      <h3 className="snap-heading">{tm(GROUP_TITLES[group])}</h3>
      <div className="board-slot">{items.map(it => <div key={it.key} className="board-slot-item">{it.full}</div>)}</div>
    </section>
  )
}

/** The fixed Board's group cards, stacked in a quote slot nobody uses (boardFit.ts glanceArea): the
 *  strip's chips that didn't fit, a card per area, as many whole cards as the slot has room for
 *  (glanceFit). `onShown` says which chips they hold; the rest stay behind +N more. On a wall the
 *  slot asks its column for no height of its own, only what's left over, up to all of its cards; on a
 *  short board (`rows`) its column counts each card like a row (boardFit.ts glanceChoices), so at
 *  least one shows when it fits. */
function GlanceStack({ area, items, rows, onShown }: { area: string; items: SlotItem[]; rows: boolean; onShown: (keys: string) => void }) {
  const ref = useRef<HTMLElement>(null)
  const [fit, setFit] = useState('') // '1' per group card shown
  const groups = stripGroups(items)
  const measure = useCallback(() => {
    const el = ref.current, unseen = el?.querySelector<HTMLElement>(':scope > .board-glance-measure')
    if (!el || !unseen) return
    // In the column's units, like its other cards' (a cast screen's board is zoomed).
    const box = el.getBoundingClientRect(), scale = el.offsetWidth ? box.width / el.offsetWidth : 1
    const heights = [...unseen.children].map(c => c.getBoundingClientRect().height / scale)
    const gap = parseFloat(getComputedStyle(el).rowGap) || 0
    const full = Math.ceil(heights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, heights.length - 1))
    const choices = JSON.stringify(rows ? glanceChoices(heights, gap) : [{ height: 0, rows: 0, full: false }, { height: full, rows: 0, full: true }])
    if (el.getAttribute('data-board-choices') !== choices) el.setAttribute('data-board-choices', choices)
    setFit(glanceFit(heights, el.clientHeight, gap).map(b => b ? '1' : '0').join(''))
  }, [rows])
  useBoardMeasure(ref, measure, items)
  const shown = groups.filter((_, i) => fit[i] === '1')
  const keys = shown.flatMap(g => g.items.map(it => it.key)).join(',')
  useEffect(() => { onShown(keys) }, [keys, onShown])
  useEffect(() => () => onShown(''), [onShown])
  return (
    <div ref={ref as React.RefObject<HTMLDivElement>} className={`board-card board-glance-stack${rows ? ' board-glance-rows' : ''}`} style={{ gridArea: area }}>
      {shown.map(g => <GlanceGroupCard key={g.group} group={g.group} items={g.items} />)}
      <div className="board-glance-measure" aria-hidden="true" inert>
        {groups.map(g => <GlanceGroupCard key={g.group} group={g.group} items={g.items} />)}
      </div>
    </div>
  )
}

/** The wall or tablet Board's "Today at a glance" strip above the cards: today's slot items as chips
 *  with their words, on one line (boardFit.ts stripFit). The ones that don't fit go behind a "+N more"
 *  chip that opens them whole in a sheet, grouped by area, or, where the Board has a quote slot to
 *  spare, into its group cards instead (`onHidden` says which are hidden, `inCards` which the cards hold).
 *  Every chip is drawn unseen too, at its own width, to measure. */
function StatusStrip({ items, onHidden, inCards = '' }: { items: SlotItem[]; onHidden?: (keys: string) => void; inCards?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<boolean[]>([])
  const [open, setOpen] = useState(false)
  const measure = useCallback(() => {
    const el = ref.current, unseen = el?.querySelector<HTMLElement>(':scope > .board-status-measure')
    if (!el || !unseen) return
    const [more, ...chips] = [...unseen.children].map(c => c.getBoundingClientRect().width)
    setShown(stripFit(chips, el.getBoundingClientRect().width, more, 8))
  }, [])
  useBoardMeasure(ref, measure, items)
  const fits = items.map((_, i) => shown[i] ?? true), hidden = items.filter((_, i) => !fits[i])
  const hiddenKeys = hidden.map(it => it.key).join(',')
  const carded = new Set(inCards.split(',')), rest = hidden.filter(it => !carded.has(it.key))
  useEffect(() => { onHidden?.(hiddenKeys) }, [hiddenKeys, onHidden])
  // A tap on something in the sheet goes where it leads (a list, a poll's sheet), so this one closes.
  const leave = (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest('a, button')) setOpen(false) }
  return (
    <div ref={ref} className="board-status board-slot-words" role="group" aria-label={t('Today at a glance')}>
      {items.filter((_, i) => fits[i]).map(it => <span key={it.key} className="board-status-item">{it.chip}</span>)}
      {rest.length > 0 && <button type="button" className="board-slot-chip board-status-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('+{n} more', { n: rest.length })}</button>}
      <div className="board-status-measure board-slot-words" aria-hidden="true" inert>
        <span className="board-slot-chip board-status-more">{t('+{n} more', { n: items.length })}</span>
        {items.map(it => <span key={it.key} className="board-status-item">{it.chip}</span>)}
      </div>
      {open && <Sheet title={t('Today at a glance')} onClose={() => setOpen(false)}>
        <div className="board-sheet board-slot" onClickCapture={leave}><GlanceGroups items={rest} /></div>
      </Sheet>}
    </div>
  )
}

type CountTile = { key: string; href: string; icon: React.ReactNode; name: string; value: string; count: string }

/** The Board's one or two count tiles as chips on the toolbar (`host`, boardFit.ts tileChips): with
 *  their names when they all fit whole, else each its icon and count, else (a phone on its side at a
 *  large text size) the toolbar's Polls and Outings buttons drop to their icons too, else (a narrow
 *  portrait tablet) the chips take a row of their own (boardFit.ts chipFit). */
function ToolbarChips({ host, tiles }: { host: HTMLElement | null | undefined; tiles: CountTile[] }) {
  const [fit, setFit] = useState<ChipFit>('names')
  const text = tiles.map(t => t.name + t.count).join()
  useLayoutEffect(() => {
    const bar = host?.parentElement
    if (!host || !bar) return
    // A hidden name or button word still measures its text as scrollWidth. A chip's gaps are 6px with
    // its name, 3px without (styles.css .board-chip), and a button's word sits 8px from its icon.
    const check = () => {
      const chips = [...host.querySelectorAll<HTMLElement>('.board-chip')].map(c => {
        const n = c.querySelector<HTMLElement>('.board-chip-name')
        const named = !!n && n.clientWidth > 0
        return { full: c.offsetWidth + (n && !named ? n.scrollWidth + 6 : 0), short: c.offsetWidth - (n && named ? n.clientWidth + 6 : 0) }
      })
      // The toolbar buttons' words: Polls' and Outings' (both .polls-btn-label).
      const words = [...bar.querySelectorAll<HTMLElement>('.polls-btn-label')]
      const was = (bar.dataset.chips ?? 'names') as ChipFit
      // On their own row, the room is what the toolbar row's other items leave.
      const gap = parseFloat(getComputedStyle(bar).columnGap) || 8
      const others = [...bar.children].filter(c => c !== host && (c as HTMLElement).offsetWidth > 0) as HTMLElement[]
      const row = was === 'wrap' ? bar.clientWidth - parseFloat(getComputedStyle(bar).paddingLeft) * 2 - others.reduce((n, c) => n + c.offsetWidth + gap, 0) : host.clientWidth
      const next = chipFit(chips.map(c => c.full), chips.map(c => c.short), row, words.reduce((n, w) => n + w.scrollWidth + 8, 0), was)
      if (next === 'tight' || next === 'wrap') bar.dataset.chips = next; else delete bar.dataset.chips
      setFit(next === 'wrap' ? chipFit(chips.map(c => c.full), chips.map(c => c.short), host.clientWidth, 0) : next)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(host)
    return () => { ro.disconnect(); delete bar.dataset.chips }
  }, [host, text])
  const names = fit === 'names'
  return host && createPortal(tiles.map(t => (
    <a key={t.key} className={`btn btn-secondary board-chip ${names ? '' : 'board-chip-short'}`} href={t.href} aria-label={`${t.name}: ${t.value}`}>
      <span aria-hidden="true" className="board-chip-icon">{t.icon}</span><span aria-hidden="true" className="board-chip-name">{t.name}</span><span aria-hidden="true" className="board-chip-count">{t.count}</span>
    </a>
  )), host)
}

/** `show`: the calendar's member/category filter, so a focused display's board matches its calendar.
 *  `chipHost`: a spot on the toolbar for one or two count tiles as chips (boardFit.ts tileChips). */
export default function Board(props: { show: (e: EventInstance) => boolean; onTap: (e: EventInstance) => void; chipHost?: HTMLElement | null }) {
  const { members, selectedMemberId } = useApp()
  const pet = members.find(m => m.id === selectedMemberId && m.kind === 'pet')
  return pet ? <PetCare key={pet.id} member={pet} /> : <FamilyBoard {...props} />
}

function FamilyBoard({ show, onTap, chipHost }: { show: (e: EventInstance) => boolean; onTap: (e: EventInstance) => void; chipHost?: HTMLElement | null }) {
  const { settings, members, refreshTick, selectedMemberId, focusMemberId, focusShowsShared, shownMemberIds, helperDevice, parentDevice, meMemberId } = useApp()
  const approvals = useApprovals()
  const [approvalsOpen, setApprovalsOpen] = useState(false)
  const kidDevice = !parentDevice && !!meMemberId && members.find(m => m.id === meMemberId)?.grownUp === false
  const device = useDeviceAppearance()
  const upkeepDue = useUpkeepDue() // Home upkeep jobs late or due soon, shown in Due soon
  const travel = useTripGlance() // who's away today, and a trip under way or coming soon
  const tz = settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const [now, setNow] = useState(() => new Date())
  const dayKey = zonedDayKey(now.toISOString(), tz)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const stopClock = onMinute(() => setNow(new Date()))
    const refresh = setInterval(() => setTick(t => t + 1), REFRESH_MS)
    return () => { stopClock(); clearInterval(refresh) }
  }, [])
  const [data, setData] = useState<BoardData | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let canceled = false
    api.getBoard(7)
      .then(b => { if (!canceled) { setData(b); setError(false) } })
      .catch(() => { if (!canceled) setError(true) }) // keep showing the last board, if any
    return () => { canceled = true }
  }, [refreshTick, tick, dayKey])
  // For the tiles: grocery lists' open items and reward requests waiting for a parent.
  const f = settings.features
  const wallScreen = !parentDevice && !meMemberId
  const routineRows = useHomeRoutine(f.chores ? routineHomeMembers(members, parentDevice, meMemberId, selectedMemberId, focusMemberId) : [], refreshTick).filter(row => row.state.enabled)
  const rewards = rewardsOn(settings) && !helperDevice // a helper has no points or rewards (family.ts)
  const [lists, setLists] = useState<List[]>([])
  const [occasionFood, setOccasionFood] = useState<Record<string, ListItem[]>>({})
  const [earlierOpen, setEarlierOpen] = useState(false) // Today's events that are over, in a sheet
  const [readyOpen, setReadyOpen] = useState(false) // the Ready to cook sheet (ReadyToCook.tsx)
  const [doing, setDoing] = useHashParam('gsd') // the Checklist card's list, in Get stuff done (in the link: back after a reload)
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [redemptions, setRedemptions] = useState<Redemption[]>([])
  useEffect(() => {
    let canceled = false
    if (f.lists) api.getLists().then(l => { if (!canceled) setLists(l) }).catch(() => { /* keep the last count */ })
    if (rewards) api.getMilestones().then(rows => { if (!canceled) setMilestones(rows) }).catch(() => {})
    if (rewards) api.getRedemptions({ status: 'pending' }).then(r => { if (!canceled) setRedemptions(r) }).catch(() => { /* likewise */ })
    return () => { canceled = true }
  }, [refreshTick, tick, f.lists, rewards])
  useEffect(() => {
    let canceled = false
    const active = f.lists && data ? lists.filter(l => !l.archived && l.openCount > 0 && isOccasion(l) && occasionPhase(l.startsOn, l.endsOn, data.today)?.phase !== 'soon') : []
    Promise.all(active.map(async l => [l.id, (await api.getList(l.id)).items.filter(i => !i.done)] as const))
      .then(rows => { if (!canceled) setOccasionFood(Object.fromEntries(rows)) }).catch(() => {})
    return () => { canceled = true }
  }, [lists, f.lists, data?.today])
  // Auto: measure the board to decide between full lists and counts.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [big, setBig] = useState(false)
  const [roomFor, setRoomFor] = useState(1) // tidbit cards
  const [stripHidden, setStripHidden] = useState('') // the strip's chips behind +N more (keys), for the group cards
  const [glanceShown, setGlanceShown] = useState('') // those the group cards hold
  const [boardW, setBoardW] = useState(0)
  const [fixed, setFixed] = useState(false) // the three-column board that shares out the screen's height (styles.css)
  const [short, setShort] = useState(false)
  const cast = !!device.cast
  const loaded = !!data
  const meds = useDueDoses()
  const medsSlot = useTakeNowSlot(meds)
  const pollSlot = usePollSlot()
  const lunchSlot = useSchoolLunchSlot()
  const lateSlot = useLateChoresSlot(data && f.chores ? boardChores(data.overdueChores ?? [], shownMemberIds, focusMemberId, focusShowsShared) : [])
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      setBig(e.contentRect.width >= FULL_W && e.contentRect.height >= FULL_H)
      const fixed = boardFixed(e.contentRect.width, matchMedia('(min-height: 640px)').matches, cast)
      setRoomFor(tidbitCardsThatFit(e.contentRect.width, e.contentRect.height, fixed))
      setBoardW(e.contentRect.width)
      setShort(boardShort(e.contentRect.height))
      setFixed(fixed)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [loaded, cast])
  // The clock is never squeezed on the fixed board: it's as tall as the time, date and weather it
  // shows (the forecast only where styles.css has room for it), and the other cards give up the space.
  // A grid row grows to an item's minimum only when it's a length, so it's measured.
  const clockRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const c = clockRef.current
    if (!c) return
    const set = () => {
      const box = c.getBoundingClientRect(), scale = c.offsetHeight ? box.height / c.offsetHeight : 1
      const bottom = Math.max(0, ...[...c.children].map(e => e.getBoundingClientRect().bottom - box.top))
      c.style.minHeight = fixed && bottom ? `${Math.ceil(bottom / scale + parseFloat(getComputedStyle(c).paddingBottom))}px` : ''
    }
    set()
    const ro = new ResizeObserver(set)
    for (const e of c.children) ro.observe(e)
    return () => ro.disconnect()
  }, [fixed, loaded, data?.weather, device.boardLayout, device.boardCustom])
  // Cast fitting can resize its own cards. Keep the current scale on those notifications; only
  // start at full size again when the available space or appearance changes, otherwise wrapping
  // and the Today slot can send the board back and forth between two sizes without settling.
  useLayoutEffect(() => {
    const el = scrollRef.current, host = el?.parentElement
    if (!el || !host) return
    el.style.removeProperty('--board-fit')
    if (!cast || !fixed) return
    // Observe the unscaled host, not the board whose dimensions our own zoom changes.
    let width = host.clientWidth, height = host.clientHeight
    const space = new ResizeObserver(() => {
      if (width === host.clientWidth && height === host.clientHeight) return
      width = host.clientWidth; height = host.clientHeight
      el.style.removeProperty('--board-fit')
      fitCastBoard(el)
    })
    space.observe(host)
    return () => space.disconnect()
  }, [cast, fixed, loaded, device, settings])
  // Reattach after rendering: a quote can rotate or a feature can add a card without resizing its
  // column. Measure those new children at the existing scale, without restarting the fitting loop.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !cast || !fixed) return
    fitCastBoard(el)
    const ro = new ResizeObserver(() => fitCastBoard(el))
    for (const e of el.querySelectorAll(':scope > *, :scope > .board > *, :scope > .board > .board-custom-column > *')) ro.observe(e)
    return () => ro.disconnect()
  })

  const p = zonedParts(now.toISOString(), tz)
  // Tidbit cards: the family's one (Settings → Quotes & facts) or this device's own (Settings →
  // This display). Online sources are fetched when the day or the choice changes: the family's
  // with no params, as before, and each own card with its sources and categories (one at a time,
  // so a free API isn't asked twice at once). Keyed by query; '' is the family's.
  const own = !!device.tidbitCards?.length
  // A layout (Settings -> This display -> Board layout) places its cards itself, but leaves its quote
  // cards out on a short screen; the default arrangement takes as many as the screen has room for.
  const layout = layoutFor(device.boardLayout, device.boardCustom, settings.boardPresets ?? [])
  const placed = new Set(layout?.columns.flat().map(c => c.id))
  // Food set aside for an occasion that's on: a card of its own each, soonest-ending first, in the
  // quote slots ahead of the quotes, where the default arrangement has room for more than one card.
  const occasionsOn = f.lists && data ? lists.filter(l => !l.archived && l.openCount > 0 && isOccasion(l) && occasionPhase(l.startsOn, l.endsOn, data.today)?.phase === 'on')
    .sort((a, b) => a.endsOn!.localeCompare(b.endsOn!)) : []
  const occasionCards = !layout && roomFor > 1 ? occasionsOn.filter(l => occasionFood[l.id]?.length).slice(0, roomFor) : []
  const cards = tidbitCards(settings.tidbits, device.tidbitCards).slice(0, Math.max(0, tidbitCardsShown({ layout: !!layout, roomFor, fixed, short }) - occasionCards.length))
  const queries = [...new Set(cards.map(c => tidbitQuery(c) === null ? null : own ? tidbitQuery(c)! : ''))].filter((q): q is string => q !== null)
  const [online, setOnline] = useState<Record<string, OnlineTidbits>>({})
  useEffect(() => {
    let canceled = false
    void (async () => {
      for (const q of queries) {
        try {
          const t = await api.getTidbits(q || undefined)
          if (canceled) return
          setOnline(o => ({ ...o, [q]: t }))
        } catch { /* offline: the built-in lists fill in */ }
      }
    })()
    return () => { canceled = true }
  }, [dayKey, queries.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  // The family's own memories, read again on every change (a grown-up hid one on another screen);
  // the online sources above stay once a day. Not on the first draw: the read above has them.
  const showsOurs = cards.some(c => c.sources.includes('ours'))
  const [ours, setOurs] = useState<OnThisDayItem[]>()
  const firstTick = useRef(refreshTick)
  useEffect(() => { setOurs(undefined) }, [dayKey])
  useEffect(() => {
    if (!showsOurs || refreshTick === firstTick.current) return
    let canceled = false
    api.getTidbits(OURS_QUERY).then(t => { if (!canceled) setOurs(t.ours ?? []) }, () => { /* offline: keep what's shown */ })
    return () => { canceled = true }
  }, [refreshTick, showsOurs])
  const slot = tidbitSlot(p.hour, p.minute, !!device.lowStim)
  const tidbits = cards.map((c, i) => {
    const q = tidbitQuery(c)
    return tidbitFor(new Date(p.year, p.month - 1, p.day), slot, c, q === null ? null : withOurs(online[own ? q : ''] ?? null, ours), i)
  })
  const quoteSlots = ['tidbit', 'tidbit2', 'tidbit3']
  // Occasion cards go under Coming up, then under Today, so the picture keeps its height; quotes take the rest.
  const occasionAreas = ['tidbit2', 'tidbit3', 'tidbit'].slice(0, occasionCards.length), tidbitAreas = quoteSlots.filter(a => !occasionAreas.includes(a))
  // The strip's hidden chips take the first quote slot left empty, when the default arrangement has one.
  const glanceSlot = layout ? null : glanceArea({ fixed, hidden: stripHidden ? stripHidden.split(',').length : 0, tidbits: occasionCards.length + tidbits.length, roomFor, short })
  const glance = occasionCards.length && glanceSlot ? tidbitAreas[tidbits.length] ?? null : glanceSlot

  if (!data) return error ? <LoadError what="the board" onRetry={() => setTick(n => n + 1)} /> : null
  const byId = new Map(members.map(m => [m.id, m]))
  const today = data.today
  const events = dedupeEvents(data.events).filter(show) // each event once, as on Calendar
  const w = data.weather
  const wToday = w ? forecastToday(w.days, today, dayKey) : undefined
  const [clockTime, clockPeriod] = formatTime(now, clockTimeZone(tz, device)).split(' ')
  const booksDue = data.booksDue ?? [] // an older server sends none
  const later = [...new Set([...events.map(e => e.date), ...data.birthdays.map(b => b.date), ...booksDue.map(b => b.date)])].filter(d => d > today).sort()
  // A borrowed library book due back that day (overdue ones stay on today); opens the library.
  const bookRows = (d: string) => booksDue.filter(b => b.date === d).map(b => (
    <li key={`book:${b.id}`} className={`board-book-due ${b.overdue ? 'lib-overdue' : ''}`}><a className="board-book-link" href="#/trackers/library"><span aria-hidden="true">📚</span><span>{b.overdue ? t('Return {title} to {from} (overdue)', { title: b.title, from: b.borrowedFrom }) : t('Return {title} to {from}', { title: b.title, from: b.borrowedFrom })}</span></a></li>
  ))

  // Due soon and reward requests follow who's shown, like the chores below (a kid's device: only theirs).
  const items = boardItems(data.items, lists, shownMemberIds, focusMemberId, focusShowsShared)
  const rewardRequests = boardChores(redemptions, shownMemberIds, focusMemberId, focusShowsShared).length
  const full = device.boardLists === 'full' || (device.boardLists !== 'counts' && big)
  const listTiles = boardListTiles(lists.filter(l => !focusMemberId || showsFor(l.memberIds, shownMemberIds, focusShowsShared)))
  // Take now shows whenever doses are due, Full lists too: then it's the tiles row's only tile (after the clock on a phone).
  // In a layout, the Chores and Due soon tiles stand in for their cards when those aren't placed.
  const choresTile = f.chores && (layout ? !placed.has('chores') : !full), dueTile = f.lists && (layout ? !placed.has('due') : !full)
  // The tiles about today (Take now, Chores, Due soon) move into Today's slot when the Board shows Today
  // (and the tiles at all: a layout without them, like Kids, keeps them off).
  const todayOn = !layout || placed.has('today')
  const todayTiles = todayOn && (!layout || layout.tiles)
  const tiles = [
    !todayTiles && meds.doses.length > 0 && 'meds', !todayTiles && choresTile && 'chores', !todayTiles && dueTile && 'due', ...(f.lists ? listTiles.map(t => t.type) : []), rewards && rewardRequests > 0 && 'rewards',
  ].filter((t): t is string => !!t)
  // One or two of them (Groceries, Rewards) go on the toolbar as chips rather than stretch across a row.
  const chips = tileChips(tiles, !!chipHost)
  // On the wall or tablet board with today's slot on, the count tiles join it in the strip above the cards (StatusStrip).
  const tilesInStrip = fixed && todayTiles && tiles.length > 0 && !chips
  // Whose chores count: a kid's device (or a picked person) sees only theirs, like the Chores tab.
  const chores = boardChores(data.chores, shownMemberIds, focusMemberId, focusShowsShared)
  // Saving for a reward: shown on the person's chores row, or a row of its own when they have no chores today.
  const goalsOnly = !rewards ? [] : members.filter(m => m.rewardGoal && (!selectedMemberId || m.id === selectedMemberId) && !chores.some(c => c.memberId === m.id))
  // What can show at all: a feature that's off, or a quote card with nothing to say, takes its card away.
  // The picture card stays with family photos off: Google Photos or nature pictures (saverSources.ts).
  // The Checklist card: its list, else the first reusable one; gone (or none), the card goes too.
  const checklistId = layout?.columns.flat().find(c => c.id === 'checklist')?.listId
  const checklist = lists.find(l => l.id === checklistId) ?? (checklistId ? undefined : lists.find(l => l.kind === 'reusable'))
  const wear = w && wToday ? wearFor(wToday, w.unit) : []
  const can = (a: BoardCardId | 'tiles') => a === 'tiles' ? tiles.length > 0 && !chips && !tilesInStrip : !cardOn(a, f) ? false
    : a === 'checklist' ? !!checklist : a === 'wear' ? wear.length > 0 : occasionAreas.includes(a) ? true : tidbitAreas.includes(a) ? !!tidbits[tidbitAreas.indexOf(a)] || a === glance : true
  const custom = layout && layoutAreas(layout, can)
  const shown = custom ? custom.shown : ['clock', 'tiles', 'today', 'meals', 'photo', 'coming', 'due', 'chores', ...quoteSlots].filter(a =>
    a === 'due' ? f.lists && full : a === 'chores' ? f.chores && full : can(a as BoardCardId | 'tiles'))
  const has = (a: string) => shown.includes(a)
  const dense = (a: string) => custom?.density.get(a)
  const choresLeft = chores.reduce((n, c) => n + c.remaining, 0)
  // Chores with a start time or a timer are rows of their own on Today (withTimedChores), so its
  // summary counts the rest; the Chores card and tiles still count them all.
  const timed = boardChores(data.timedChores ?? [], shownMemberIds, focusMemberId, focusShowsShared)
  const rest = (list: typeof chores, school: boolean) => list.map(c => {
    const own = timed.filter(t => t.memberId === c.memberId && !!t.school === school && !t.optional) // optional ones aren't in the counts
    return { ...c, remaining: c.remaining - own.filter(t => !t.done).length, total: c.total - own.length }
  }).filter(c => c.total > 0)
  // Schoolwork is counted on its own (it opens School); the timed ones are Today's rows like chores.
  const restWork = rest(boardChores(data.schoolwork ?? [], shownMemberIds, focusMemberId, focusShowsShared), true)
  const workLeft = restWork.reduce((n, c) => n + c.remaining, 0)
  const workText = workLeft ? t('{n} left today', { n: workLeft }) : t('All done ✓')
  const restChores = !timed.length ? chores : rest(chores, false)
  const restLeft = restChores.reduce((n, c) => n + c.remaining, 0)
  const overdue = items.filter(i => i.overdue).length
  const dueWeek = items.filter(i => !i.overdue && i.dueDate).length
  // Upkeep jobs follow who's shown like the rest: theirs, and nobody's when shared ones show.
  const upkeep = upkeepDue.filter(j => !focusMemberId || showsFor([j.memberId], shownMemberIds, focusShowsShared))
  const dueToday = items.filter(i => i.overdue || i.dueDate === today)
  const dueLater = items.filter(i => !i.overdue && i.dueDate && i.dueDate > today).length
  const dueSummary = [overdue > 0 && t('{n} overdue', { n: overdue }), dueToday.length - overdue > 0 && t('{n} due today', { n: dueToday.length - overdue }), dueLater > 0 && t('{n} later this week', { n: dueLater })].filter(Boolean).join(' · ')
  const people = (list: typeof chores) => list.length > 0 && <span className="board-tile-people">
    {list.map(c => (
      <span key={c.memberId ?? 'anyone'} className={`board-tile-person ${c.remaining ? '' : 'done'}`} aria-label={`${c.name ?? t('Anyone')}: ${c.remaining ? t('{n} left', { n: c.remaining }) : t('done')}`}>
        <Avatar m={{ name: c.name ?? t('Anyone'), color: c.color ?? 'var(--bg)', avatar: c.avatar ?? '⭐', picture: c.memberId ? byId.get(c.memberId)?.picture : null }} />
        <span aria-hidden="true">{c.remaining || '✓'}</span>
      </span>
    ))}
  </span>
  const choresPeople = people(restChores)
  const choresText = restLeft ? t('{n} left today', { n: restLeft }) : t('All done ✓')
  // Saving-for goals, short ("Leo 🍦 18/50"), on the compact chores line and tile too: the full Chores
  // card has them on each person's row, but a 1080p wall gets the line, and the kids' goal belongs on the wall.
  const goals = !rewards ? [] : members.filter(m => m.rewardGoal && (!selectedMemberId || m.id === selectedMemberId) && (!focusMemberId || m.id === focusMemberId))
  const goalsText = goals.map(m => `${m.name} ${m.rewardGoal!.emoji ?? '🎁'} ${m.balance >= m.rewardGoal!.cost ? t('Ready!') : `${Math.max(0, m.balance)}/${m.rewardGoal!.cost}`}`).join(' · ')
  const goalsShort = goals.map(m => `${m.rewardGoal!.emoji ?? '🎁'} ${m.balance >= m.rewardGoal!.cost ? '✓' : `${Math.max(0, m.balance)}/${m.rewardGoal!.cost}`}`).join(' ')
  const goalsSaid = goals.map(m => `${m.name} ${goalText(m)!.label}`).join(', ')
  const milestoneLines = !rewards ? [] : milestones.flatMap(m => m.members.filter(p => !p.givenAt && (!selectedMemberId || p.memberId === selectedMemberId) && (!focusMemberId || p.memberId === focusMemberId)).map(p => t('{name}: {milestone} · {progress}', { name: byId.get(p.memberId)?.name ?? t('Someone'), milestone: m.title, progress: p.earnedAt ? t('Earned!') : t('{have} of {target}', { have: p.progress, target: m.target }) }))).slice(0, 2)
  const milestonesChip = <a className="board-slot-chip" href="#/rewards" aria-label={t('Reward milestones')}><span aria-hidden="true">🏅</span><span className="board-slot-chip-text">{t('Milestones')}</span></a>
  const milestonesLink = milestoneLines.length > 0 && <a className="board-slot-row" href="#/rewards"><span aria-hidden="true">🏅</span><span className="board-slot-row-text">{t('Reward milestones: {progress}', { progress: milestoneLines.join(' · ') })}</span></a>
  const goalsLine = goals.length > 0 && <span className="board-goal-chips" aria-hidden="true">🎯 {goalsText}</span>
  const choresName = timed.length ? t('Other chores') : t('Chores')
  const upkeepLate = upkeep.filter(j => j.status === 'overdue').length
  const upkeepSummary = upkeepLate ? tn(upkeepLate, '{n} upkeep job late', '{n} upkeep jobs late') : tn(upkeep.length, '{n} upkeep job due soon', '{n} upkeep jobs due soon')
  const upkeepRow = <a className="board-slot-row" href="#/upkeep"><span aria-hidden="true">🔧</span><span className={`board-slot-row-text ${upkeepLate ? 'snap-overdue' : ''}`}>{upkeepSummary}</span></a>
  const dueRow = <a className="board-slot-row" href="#/lists"><span aria-hidden="true">📝</span><span className="board-slot-row-text">{dueSummary}</span></a>
  // Today's slot, in order: Take now, today's chores, what's due today (the week's still a tap away), an open poll.
  const todaySlot = [
    todayTiles && medsSlot.item,
    todayTiles && choresTile && restChores.length > 0 && {
      key: 'chores',
      chip: <a className="board-slot-chip" href="#/chores" aria-label={`${choresName}: ${choresText}`}><span aria-hidden="true">✅</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{restLeft || '✓'}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{!restLeft ? t('All done') : tn(restLeft, '{n} chore', '{n} chores')}</span></a>,
      row: <a className="board-slot-row" href="#/chores" aria-label={`${choresName}: ${choresText}`}><span aria-hidden="true">✅</span><span className="board-slot-row-text">{choresName} · {choresText}</span></a>,
      full: <a className="board-slot-full" href="#/chores"><span className="board-slot-head"><span aria-hidden="true">✅</span>{choresName} · {choresText}</span>{choresPeople}</a>,
    },
    todayTiles && choresTile && restWork.length > 0 && {
      key: 'schoolwork',
      chip: <a className="board-slot-chip" href="#/school" aria-label={`${t('Schoolwork')}: ${workText}`}><span aria-hidden="true">🎒</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{workLeft || '✓'}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{!workLeft ? t('Schoolwork done') : tn(workLeft, '{n} schoolwork', '{n} schoolwork')}</span></a>,
      row: <a className="board-slot-row" href="#/school" aria-label={`${t('Schoolwork')}: ${workText}`}><span aria-hidden="true">🎒</span><span className="board-slot-row-text">{t('Schoolwork')} · {workText}</span></a>,
      full: <a className="board-slot-full" href="#/school"><span className="board-slot-head"><span aria-hidden="true">🎒</span>{t('Schoolwork')} · {workText}</span>{people(restWork)}</a>,
    },
    todayTiles && choresTile && lateSlot.item,
    // Each kid's free time on its own, so a long one goes behind +N on its own (StatusStrip).
    ...(todayTiles && choresTile ? routineRows.map(row => ({
      key: `routine:${row.id}`,
      chip: <RoutineHomeIndicator rows={[row]} parent={parentDevice} wall={wallScreen} chip />,
      row: <RoutineHomeIndicator rows={[row]} parent={parentDevice} wall={wallScreen} />,
      full: <RoutineHomeIndicator rows={[row]} parent={parentDevice} wall={wallScreen} />,
    })) : []),
    // Right after the chores: what the kids are saving for, at every size the full Chores card isn't on.
    todayTiles && choresTile && goals.length > 0 && {
      key: 'goals',
      chip: <a className="board-slot-chip" href="#/rewards" aria-label={`Saving for: ${goalsSaid}`}><span aria-hidden="true">🎯</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{goalsShort}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{goalsText}</span></a>,
      row: <a className="board-slot-row" href="#/rewards" aria-label={`Saving for: ${goalsSaid}`}><span aria-hidden="true">🎯</span><span className="board-slot-row-text" aria-hidden="true">{goalsText}</span></a>,
      full: <a className="board-slot-row" href="#/rewards" aria-label={`Saving for: ${goalsSaid}`}><span aria-hidden="true">🎯</span><span className="board-slot-row-text" aria-hidden="true">{goalsText}</span></a>,
    },
    todayTiles && choresTile && milestoneLines.length > 0 && { key: 'milestones', chip: milestonesChip, row: milestonesLink, full: milestonesLink },
    todayTiles && dueTile && items.length > 0 && dueSummary && {
      key: 'due',
      chip: <a className="board-slot-chip" href="#/lists" aria-label={t('Due: {summary}', { summary: dueSummary })}><span aria-hidden="true">📝</span><span aria-hidden="true" className={`board-slot-chip-text board-slot-chip-short ${overdue ? 'snap-overdue' : ''}`}>{dueToday.length || dueLater}</span><span aria-hidden="true" className={`board-slot-chip-text board-slot-chip-long ${overdue ? 'snap-overdue' : ''}`}>{overdue && overdue === dueToday.length ? tn(overdue, '{n} to-do overdue', '{n} to-dos overdue') : dueToday.length ? tn(dueToday.length, '{n} to-do due', '{n} to-dos due') : tn(dueLater, '{n} to-do due soon', '{n} to-dos due soon')}</span></a>,
      row: dueRow,
      full: !dueToday.length ? dueRow : <div className="board-slot-due">
        <a className="board-slot-head board-slot-head-link" href="#/lists"><span aria-hidden="true">📝</span>{t('Due today')}<span className="board-slot-row-meta">{dueLater > 0 ? t('{n} later this week ›', { n: dueLater }) : t('All lists ›')}</span></a>
        <ul className="snap-list">{dueToday.map(i => <ItemRow key={i.id} i={i} today={today} close={noop} />)}</ul>
      </div>,
    },
    // Home upkeep jobs late or due soon (Upkeep.tsx), after the to-dos: a count that opens Upkeep.
    todayTiles && dueTile && upkeep.length > 0 && {
      key: 'upkeep',
      chip: <a className="board-slot-chip" href="#/upkeep" aria-label={upkeepSummary}><span aria-hidden="true">🔧</span><span aria-hidden="true" className={`board-slot-chip-text board-slot-chip-short ${upkeepLate ? 'snap-overdue' : ''}`}>{upkeep.length}</span><span aria-hidden="true" className={`board-slot-chip-text board-slot-chip-long ${upkeepLate ? 'snap-overdue' : ''}`}>{upkeepSummary}</span></a>,
      row: upkeepRow,
      full: upkeepRow,
    },
    f.meals && !!data.mealKitCount && {
      key: 'meal-kits',
      chip: <button type="button" className="board-slot-chip" aria-haspopup="dialog" onClick={() => setReadyOpen(true)}><span aria-hidden="true">📦</span><span className="board-slot-chip-text">{tn(data.mealKitCount, '{n} meal ready to cook', '{n} meals ready to cook')}</span></button>,
      row: <button type="button" className="board-slot-chip" aria-haspopup="dialog" onClick={() => setReadyOpen(true)}>📦 {tn(data.mealKitCount, '{n} meal ready to cook', '{n} meals ready to cook')}</button>,
      full: <button type="button" className="board-slot-chip" aria-haspopup="dialog" onClick={() => setReadyOpen(true)}>📦 {tn(data.mealKitCount, '{n} meal ready to cook', '{n} meals ready to cook')}</button>,
    },
    // Who's away and a trip that's close (tripGlance.tsx): after the day's own things.
    ...(todayTiles ? travel : []),
    // Food set aside for an occasion (Occasions.tsx): what's left while it's on, and leftovers after.
    ...(todayTiles && f.lists ? lists.flatMap(l => {
      const p = isOccasion(l) && !l.archived && l.openCount > 0 ? occasionPhase(l.startsOn, l.endsOn, today) : null
      if (!p || p.phase === 'soon') return []
      const text = p.phase === 'over' ? t('Leftovers from {name}: {n}', { name: l.name, n: l.openCount }) : tn(l.openCount, '{name}: {n} thing left', '{name}: {n} things left', { name: l.name })
      const link = (cls: string) => <a className={cls} href={`#/lists/${encodeURIComponent(l.id)}`} aria-label={text}><span aria-hidden="true">{l.emoji || '🎉'}</span><span aria-hidden="true" className={cls === 'board-slot-chip' ? 'board-slot-chip-text' : 'board-slot-row-text'}>{text}</span></a>
      const food = boardFood(occasionFood[l.id] ?? [])
      // Food the family set aside to share before it goes: it needs someone today, and while it's on its
      // `at` (the end of its last day, always ahead) puts it before those with none, so it stays in the strip.
      return [{ key: `occasion:${l.id}`, tier: 1 as const, at: p.phase === 'on' ? now.getTime() + (p.daysLeft + 1) * 86_400_000 : undefined, chip: link('board-slot-chip'), row: link('board-slot-row'), full: food.length ? <div className="board-slot-due">
        <a className="board-slot-head board-slot-head-link" href={`#/lists/${encodeURIComponent(l.id)}`}><span aria-hidden="true">{l.emoji || '🎉'}</span>{l.name}<span className="board-slot-row-meta">{t('See all')}</span></a>
        {food.map(i => <a key={i.id} className="board-slot-row" href={`#/lists/${encodeURIComponent(l.id)}`}><span className="board-slot-row-text">{i.title}</span><span className="board-slot-row-meta">{foodLine(i, today)}</span></a>)}
      </div> : link('board-slot-row') }]
    }) : []),
    pollHost(shown) === 'today' && pollSlot.item,
    pollHost(shown) === 'today' && lunchSlot.item,
  ].filter(Boolean) as SlotItem[]
  // Without Today, an open poll goes to the foot of Coming up, else a slim strip above the cards; the
  // other tiles stay in the tile row.
  const pollAlone = pollHost(shown) !== 'today' ? [pollSlot.item, lunchSlot.item].filter(x => x !== null) as SlotItem[] : []

  // Groceries, and Shopping while a Shopping list has something on it (one list opens it, several the
  // Lists page), and reward requests: a tile each, or a chip on the toolbar.
  const countTiles: CountTile[] = [
    ...listTiles.filter(t => tiles.includes(t.type)).map(({ type, lists: ls, open }) => {
      const Icon = type === 'groceries' ? BasketIcon : CartIcon
      return {
        key: type, href: ls.length === 1 ? `#/lists/${encodeURIComponent(ls[0].id)}` : '#/lists',
        icon: ls.length === 1 && ls[0].emoji ? <span className="emoji-plate" aria-hidden="true">{ls[0].emoji}</span> : <Icon width={16} height={16} aria-hidden="true" />,
        name: ls.length === 1 ? ls[0].name : type === 'groceries' ? t('Groceries') : t('Shopping'),
        value: open ? t('{n} on the list', { n: open }) : t('Nothing needed'), count: open ? `${open}` : '✓',
      }
    }),
    ...(tiles.includes('rewards') ? [{ key: 'rewards', href: '#/rewards', icon: <span aria-hidden="true">🎁 </span>, name: t('Rewards'), value: t('{n} waiting', { n: rewardRequests }), count: `${rewardRequests}` }] : []),
  ]

  // One of today's events as a strip chip that opens it: its icon and words, how long until, and who.
  // Tier 0 is solid, tier 1 ringed (styles.css .board-slot-chip-now, .attn).
  const eventChip = (e: SnapshotEvent, key: string, rank: Required<Pick<StripRank, 'tier' | 'at'>>, icon: string, text: string, until: string | false): SlotItem => {
    const who = e.memberIds.map(id => byId.get(id)).filter((m): m is Member => !!m)
    const label = [text, until, new Intl.ListFormat(intlLocale()).format(who.map(m => m.name))].filter(Boolean).join(', ')
    const body = <><span aria-hidden="true">{icon}</span><span aria-hidden="true" className="board-slot-chip-text">{text}</span>{until && <span aria-hidden="true" className="board-slot-chip-text board-slot-chip-meta">{until}</span>}{who.map(m => <Avatar key={m.id} m={m} />)}</>
    const row = <button type="button" className="board-slot-row" aria-label={label} onClick={() => onTap(e)}>{body}</button>
    return { key, ...rank, for: e.memberIds, row, full: row,
      chip: <button type="button" className={`board-slot-chip ${rank.tier === 0 ? 'board-slot-chip-now' : rank.tier === 1 ? 'attn' : ''}`} aria-label={label} onClick={() => onTap(e)}>{body}</button> }
  }
  const todays = events.filter(e => e.date === today), nowMs = now.getTime()
  // Time to leave (or start prep) for one of today's events, from an hour before until it starts:
  // the strip's most pressing chip in its last 15 minutes (boardFit.ts leadTier). Not on a phone,
  // whose Today card already says it on the event's row.
  const leaveBy: SlotItem[] = todays.filter(e => blocksTime(e) && Date.parse(e.start) > nowMs).flatMap(e => {
    const lead = leadOf(e), tier = lead && leadTier(Date.parse(lead.at), nowMs)
    if (!lead || tier === null) return []
    const left = Date.parse(lead.at) - nowMs, time = formatTime(lead.at, tz)
    const text = left > 0
      ? lead.prep ? t('Start prep by {time} for {title}', { time, title: e.title }) : t('Leave by {time} for {title}', { time, title: e.title })
      : lead.prep ? t('Start prep now for {title}', { title: e.title }) : t('Leave now for {title}', { title: e.title })
    return [eventChip(e, `leave:${e.id}:${e.start}`, { tier, at: Date.parse(e.start) }, leadIcon(lead), text, left > 0 && t('in {time}', { time: untilLabel(left) }))]
  })
  // What's on now and what's next (boardFit.ts nowAndNext): where the strip shows, it stands in for the
  // Now / Next bar, which styles.css hides then. Next goes when a leave-by chip already has it.
  const nn = nowAndNext(todays, nowMs, tz)
  const nowNext: SlotItem[] = [
    nn.now && eventChip(nn.now.e, `now:${nn.now.e.id}`, nn.now, '▶️', t('Now: {title}', { title: nn.now.e.title }), t('ends in {time}', { time: untilLabel(nn.now.at - nowMs) })),
    nn.next && !leaveBy.some(c => c.key === `leave:${nn.next!.e.id}:${nn.next!.e.start}`) && eventChip(nn.next.e, `next:${nn.next.e.id}`, nn.next, '⏭️',
      t('Next: {title} at {time}', { title: nn.next.e.title, time: formatTime(nn.next.e.start, tz) }), t('in {time}', { time: untilLabel(nn.next.at - nowMs) })),
  ].filter((x): x is SlotItem => !!x)
  // How pressing each of the strip's chips is, which orders them (boardFit.ts rankStrip): a dose due
  // first, then what needs someone today, today's state, then what's good to know. Count tiles are
  // places to go, not things to do: last in the strip, and the toolbar's chips stay out of it.
  const rank = (it: SlotItem): SlotItem => {
    const tier = ({ meds: 0, 'late-chores': 1, 'school-lunch': 1, polls: 1, goals: 3, milestones: 3, away: 3, trip: 3 } as Record<string, 0 | 1 | 2 | 3>)[it.key]
      ?? (it.key === 'due' && overdue ? 1 : it.key === 'upkeep' && !upkeepLate ? 3 : it.tier)
    return { ...it, tier, for: it.key.startsWith('routine:') ? [it.key.slice(8)] : it.for }
  }
  // On a wall or tablet board, today's slot is one strip of chips above the cards (with the count
  // tiles too when the board fits the screen), so Today keeps its height for the day's events; a
  // phone keeps the slot at Today's foot.
  const approvalChip = <button type="button" className="board-slot-chip" aria-haspopup="dialog" onClick={() => setApprovalsOpen(true)}><span aria-hidden="true">👍</span><span className="board-slot-chip-text">{t('{n} to approve', { n: approvals.count })}</span></button>
  const approvalItems: SlotItem[] = parentDevice && approvals.count > 0
    ? [{ key: 'approvals', tier: 1, for: meMemberId ? [meMemberId] : undefined, chip: approvalChip, row: approvalChip, full: approvalChip }]
    : []
  const stripItems: SlotItem[] = rankStrip([...approvalItems, ...leaveBy, ...nowNext, ...todaySlot.map(rank), ...(tilesInStrip ? countTiles : []).map(c => {
    const row = <a className="board-slot-row" href={c.href} aria-label={`${c.name}: ${c.value}`}>{c.icon}<span className="board-slot-row-text" aria-hidden="true">{c.name} · {c.value}</span></a>
    return { key: c.key, tier: 3 as const, row, full: row, chip: <a className="board-slot-chip" href={c.href} aria-label={`${c.name}: ${c.value}`}>{c.icon}<span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{c.name}</span><span aria-hidden="true" className="board-slot-chip-text">{c.count}</span></a> }
  })], now.getTime(), meMemberId)
  const slotStrip = (fixed || boardW >= 700) && stripItems.length > 0
  return (
    <div className="board-scroll" ref={scrollRef} data-fixed={fixed || undefined} data-short={fixed && short || undefined} data-one-line={fixed && short && cast && !custom || undefined}>
      <ToolbarChips host={chips ? chipHost : null} tiles={countTiles} />
      {FIT_DEBUG && fixed && <FitDebug board={scrollRef} />}
      {parentDevice && <ApprovalSheet queue={approvals} open={approvalsOpen} onClose={() => setApprovalsOpen(false)} />}
      <FamilyAnnouncements />
      <GetStarted />
      {pollHost(shown) === 'strip' && pollAlone.length > 0 && <div className="board-polls"><TodaySlot fixed={false} items={pollAlone} /></div>}
      {slotStrip && <div className="board-polls"><StatusStrip items={stripItems} onHidden={setStripHidden} inCards={glance && has(glance) ? glanceShown : ''} /></div>}
      {medsSlot.sheets}{pollSlot.sheets}{lunchSlot.sheets}{lateSlot.sheets}
      {readyOpen && <BoardReadyToCook admin={parentDevice} onClose={() => setReadyOpen(false)} />}
      <BoardGrid columns={fixed ? custom?.columns ?? boardColumns(shown, short).map(col => col.map(id => ({ id: id as BoardCardId, size: 'm', density: 'normal' }))) : undefined}
        automatic={!custom || cast} balance={!!custom && cast && short} glance={short && glance || undefined}
        style={custom ? custom.style : boardAreas(shown, short)}>
        {has('tiles') && (
          <nav data-board-area="tiles" className="board-tiles" aria-label={t('At a glance')} style={{ '--tile-cols': tileColumns(boardW, tiles.length) } as React.CSSProperties}>
            {tiles.includes('meds') && <TakeNowTile {...meds} />}
            {tiles.includes('chores') && (
              <div className="board-chore-tile-stack"><a className="board-tile" href="#/chores">
                <span className="board-tile-label">✅ {t('Chores')}</span>
                <span className="board-tile-value">{choresLeft ? t('{n} left today', { n: choresLeft }) : chores.length ? t('All done ✓') : t('None today')}</span>
                {goalsLine}{goalsSaid && <span className="sr-only">{goalsSaid}</span>}
                {chores.length > 0 && (
                  <span className="board-tile-people">
                    {chores.map(c => (
                      <span key={c.memberId ?? 'anyone'} className={`board-tile-person ${c.remaining ? '' : 'done'}`} aria-label={`${c.name ?? t('Anyone')}: ${c.remaining ? t('{n} left', { n: c.remaining }) : t('done')}`}>
                        <Avatar m={{ name: c.name ?? t('Anyone'), color: c.color ?? 'var(--bg)', avatar: c.avatar ?? '⭐', picture: c.memberId ? byId.get(c.memberId)?.picture : null }} />
                        <span aria-hidden="true">{c.remaining || '✓'}</span>
                      </span>
                    ))}
                  </span>
                )}
              </a>{lateSlot.item?.row}<RoutineHomeIndicator rows={routineRows} parent={parentDevice} wall={wallScreen} /></div>
            )}
            {tiles.includes('due') && (
              <a className="board-tile" href="#/lists">
                <span className="board-tile-label">📝 {t('Due soon')}</span>
                <span className="board-tile-value">
                  {!overdue && !dueWeek && !upkeep.length ? t('All caught up') : <>{overdue > 0 && <span className="snap-overdue">{t('{n} overdue', { n: overdue })}</span>}{overdue > 0 && dueWeek > 0 && ' · '}{dueWeek > 0 && <span>{t('{n} due this week', { n: dueWeek })}</span>}{upkeep.length > 0 && <span>{(overdue || dueWeek) ? ' · ' : ''}🔧 {tn(upkeep.length, '{n} upkeep job', '{n} upkeep jobs')}</span>}</>}
                </span>
              </a>
            )}
            {countTiles.map(t => (
              <a key={t.key} className="board-tile" href={t.href}>
                <span className="board-tile-label">{t.icon}{t.name}</span>
                <span className="board-tile-value">{t.value}</span>
              </a>
            ))}
          </nav>
        )}
        {has('clock') && <section data-board-area="clock" ref={clockRef} className={`board-card board-clock${densityClass(dense('clock'))}`} aria-label={t('Time and weather')}>
          {/* A phone puts today's weather beside the time (styles.css); everywhere else it stacks below. */}
          <div className="board-clock-top">
            <div className="board-clock-when">
              <div className="board-time">{clockTime}{clockPeriod && <> <span className="board-clock-period">{clockPeriod}</span></>}</div>
              <div className="board-date">{new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: clockTimeZone(tz, device) }).format(now)}</div>
            </div>
            {w && (
              <div className="board-weather" role="group" aria-label={t('Weather in {place}', { place: w.location })}>
                <div className="board-wx-where snap-dim">{w.location}</div>
                <div className="board-weather-now">
                  {w.now && <>
                    <span className="board-wx-now"><span className="board-wx-emoji board-wx-big" aria-hidden="true">{w.now.emoji}</span><strong className="board-wx-temp">{w.now.temp}°</strong></span>
                    {' '}<span className="board-wx-summary"><span className="board-wx-text">{w.now.text}</span><span className="board-wx-place-inline" aria-hidden="true"> · {w.location}</span></span>
                  </>}
                  {wToday && <BoardWeatherRange day={wToday} afterNow={!!w.now} />}
                </div>
              </div>
            )}
          </div>
          {w && (
            <ul className="board-forecast" aria-label={t('Forecast')}>
              {w.days.filter(d => d.date > today).slice(0, 4).map(d => (
                <li key={d.date}>
                  <span className="board-forecast-day">{dayName(d.date, { weekday: 'short' })}</span>
                  <span className="board-wx-emoji" aria-hidden="true">{d.emoji}</span>
                  <span className="sr-only">{d.text}, </span>
                  <span className="board-forecast-range">{d.high != null && `${d.high}° `}{d.low != null && <span className="snap-dim">{d.low}°</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>}

        {has('wear') && <Card title={t('What to wear')} area="wear" density={dense('wear')}>
          <ul className="snap-list" role="list">
            {wear.map(x => <li className="snap-row board-wear-row" key={x.id}><span className="snap-emoji" aria-hidden="true">{x.emoji}</span><span className="snap-title">{tm(x.label)}</span></li>)}
          </ul>
        </Card>}

        {has('today') && <Card title={t('Today')} area="today" density={dense('today')} foot={!slotStrip && <TodaySlot fixed={fixed} items={[...approvalItems, ...todaySlot]} />}>
          {(() => {
            const bdays = data.birthdays.filter(b => b.date === today)
            const todays = todayOrder(events.filter(e => e.date === today), now.getTime())
            // Temp check goals, for the people who chose to show theirs.
            const goals = !f.checkIns ? [] : boardGoals(members, focusMemberId, { selected: selectedMemberId, kidDevice }).map(m => (
              <li key={`goal:${m.id}`} className="board-goal-line"><Avatar m={m} /><span><span className="sr-only">{t("{name}'s goal:", { name: m.name })} </span>🎯 {m.todayGoal}</span></li>
            ))
            const books = bookRows(today)
            // Chores with a start time or a timer, among the events by time (boardFit.ts withTimedChores).
            const startOf = (e: SnapshotEvent) => { const z = zonedParts(e.start, tz); return e.allDay || `${z.year}-${String(z.month).padStart(2, '0')}-${String(z.day).padStart(2, '0')}` < today ? -1 : z.hour * 60 + z.minute }
            const rows = withTimedChores(todays.shown, startOf, timed)
            // Room left on a wall or tablet goes to today's other chores and schoolwork (FitBody: only what fits).
            const others = boardChores(data.otherChores ?? [], shownMemberIds, focusMemberId, focusShowsShared)
            if (!bdays.length && !rows.length && !todays.earlier.length && !books.length && !(fixed && others.length)) return <>{goals.length > 0 && <ul className="snap-list board-timeline">{goals}</ul>}<p className="snap-empty">{t('Nothing on the calendar today.')}</p></>
            return (
              <ul className="snap-list board-timeline">
                {goals}
                {bdays.map(b => <BirthdayRow key={`${b.memberId ?? b.eventId}`} b={b} you="" close={noop} />)}
                {books}
                {rows.map(r => 'event' in r
                  ? <EventLine key={`${r.event.id}:${r.event.start}`} e={r.event} tz={tz} byId={byId} onTap={onTap} boardNow={now} />
                  : <ChoreLine key={`chore:${r.chore.id}`} c={r.chore} who={byId.get(r.chore.memberId ?? selectedMemberId ?? '')} />)}
                {todays.earlier.length > 0 && <li><button className="snap-row board-earlier" aria-haspopup="dialog" onClick={() => setEarlierOpen(true)}>
                  {tn(todays.earlier.length, '{n} event earlier today', '{n} events earlier today')}<span aria-hidden="true"> ›</span>
                </button></li>}
                {fixed && others.map(c => <ChoreLine key={`other:${c.id}`} c={c} who={byId.get(c.memberId ?? selectedMemberId ?? '')} filler />)}
              </ul>
            )
          })()}
        </Card>}

        {earlierOpen && <Sheet title={t('Earlier today')} onClose={() => setEarlierOpen(false)}>
          <ul className="snap-list board-sheet">{todayOrder(events.filter(e => e.date === today), now.getTime()).earlier.map(e =>
            <EventLine key={`${e.id}:${e.start}`} e={e} tz={tz} byId={byId} onTap={ev => { setEarlierOpen(false); onTap(ev) }} past />)}</ul>
        </Sheet>}

        {has('meals') && <Card title={t('Today’s meals')} area="meals" density={dense('meals')} what={MEALS} rows=".prep-today-row, .snap-list > li"><PrepToday date={today} compact /><TodaysMeals now={now} meals={data.meals.filter(m => m.date === today)} /></Card>}

        {has('coming') && <Card title={t('Coming up')} area="coming" density={dense('coming')} foot={pollHost(shown) === 'coming' && <TodaySlot fixed={fixed} items={pollAlone} />}>
          {later.length === 0 ? <p className="snap-empty">{t('Nothing planned this week.')}</p> : later.map(d => {
            const wd = w?.days.find(x => x.date === d)
            const label = dayName(d, { weekday: 'long', month: 'short', day: 'numeric' })
            return (
              <section key={d} className="board-day" aria-label={label}>
                <h4 className="snap-heading snap-day-heading">
                  <span>{label}</span>
                  {wd && <span className="snap-day-weather"><span aria-hidden="true">{wd.emoji}</span><span className="sr-only">{wd.text}, </span> {temperatureRange(wd)}</span>}
                </h4>
                <ul className="snap-list board-timeline">
                  {data.birthdays.filter(b => b.date === d).map(b => <BirthdayRow key={`${b.memberId ?? b.eventId}`} b={b} you="" close={noop} />)}
                  {bookRows(d)}
                  {events.filter(e => e.date === d).map(e => <EventLine key={`${e.id}:${e.start}`} e={e} tz={tz} byId={byId} onTap={onTap} />)}
                </ul>
              </section>
            )
          })}
        </Card>}

        {has('due') && <Card title={t('Due soon')} area="due" density={dense('due')}>
          {upkeep.length > 0 && <ul className="snap-list board-upkeep">{upkeep.map(j => (
            <li key={`upkeep:${j.id}`}><a href={`#/upkeep?job=${encodeURIComponent(j.id)}`}><span aria-hidden="true">{j.emoji || '🔧'}</span> {j.title} · <span className={j.status === 'overdue' ? 'snap-overdue' : ''}>{dueLabel(j, today)}</span></a></li>
          ))}</ul>}
          {items.length === 0 ? (upkeep.length ? null : <p className="snap-empty">{t('Nothing due — all caught up.')}</p>) : (
            <ul className="snap-list">
              {items.map(i => {
                const owner = i.memberId ? byId.get(i.memberId) : undefined
                return <ItemRow key={i.id} i={i} today={today} close={noop} after={owner && <span className="board-avatars" aria-label={owner.name}><Avatar m={owner} /></span>} />
              })}
            </ul>
          )}
        </Card>}

        {has('chores') && <Card title={t('Chores today')} area="chores" density={dense('chores')} rows={CHORE_ROWS} link={rewards && <a className="board-card-link" href="#/rewards">🎁 {t('Rewards')}</a>}>
          {(chores.length > 0 || goalsOnly.length > 0 || lateSlot.item || milestonesLink) && (
            <ul className="snap-list">
              {/* Rows FitBody counts, first in the list, so a tight card shows them whole or folds them into "+3 more", never cuts them. */}
              {lateSlot.item && <li>{lateSlot.item.row}</li>}
              {milestonesLink && <li>{milestonesLink}</li>}
              {chores.map(c => {
                const done = c.total - c.remaining
                const name = c.name ?? t('Anyone')
                const waiting = c.pending ? t('{n} waiting for OK', { n: c.pending }) : '' // ticked, not counted until a parent approves
                const goal = rewards && c.memberId ? goalText(byId.get(c.memberId)) : null
                return (
                  <li key={c.memberId ?? 'anyone'}>
                    <button className="snap-row board-chore" onClick={() => { location.hash = '#/chores' }} aria-label={[`${name}: ${c.remaining ? tn(c.total, '{left} of {n} chore left', '{left} of {n} chores left', { left: c.remaining }) : t('all chores done')}`, waiting, goal?.label].filter(Boolean).join(', ')}>
                      <Avatar m={{ name, color: c.color ?? 'var(--bg)', avatar: c.avatar ?? '⭐', picture: c.memberId ? byId.get(c.memberId)?.picture : null }} />
                      <span className="snap-main">
                        <span className="snap-title">{name}</span>
                        <span className="board-meter" aria-hidden="true"><span style={{ width: `${(done / c.total) * 100}%`, background: c.color ?? 'var(--accent)' }} /></span>
                        {goal && <span className="snap-meta board-goal" aria-hidden="true">{goal.text}</span>}
                      </span>
                      <span className="board-chore-count" aria-hidden="true">{c.remaining ? t('{n} left', { n: c.remaining }) : '🎉'}{c.pending ? ` · ${c.pending} ⏳` : ''}</span>
                    </button>
                  </li>
                )
              })}
              {goalsOnly.map(m => {
                const goal = goalText(m)!
                return (
                  <li key={m.id}>
                    <button className="snap-row board-chore" onClick={() => { location.hash = `#/rewards/${m.id}` }} aria-label={`${m.name}: ${goal.label}`}>
                      <Avatar m={m} />
                      <span className="snap-main" aria-hidden="true">
                        <span className="snap-title">{m.name}</span>
                        <span className="snap-meta board-goal">{goal.text}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {chores.length === 0 && !goalsOnly.length && <p className="snap-empty">{t('No chores today.')}</p>}
          <RoutineHomeIndicator rows={routineRows} parent={parentDevice} wall={wallScreen} />
        </Card>}

        {has('checklist') && checklist && (() => {
          const done = checklist.itemCount - checklist.openCount, total = checklist.itemCount
          return <Card title={t('Get stuff done')} area="checklist" density={dense('checklist')}>
            <ul className="snap-list">
              <li>
                <button className="snap-row board-chore" onClick={() => setDoing(checklist.id)} aria-haspopup="dialog" aria-label={t('Get stuff done: {name}, {done} of {total} done', { name: checklist.name, done, total })}>
                  <span className="board-avatar board-checklist-emoji" aria-hidden="true">{checklist.emoji || '📝'}</span>
                  <span className="snap-main" aria-hidden="true">
                    <span className="snap-title">{checklist.name} · {t('{done} of {total}', { done, total })}</span>
                    <span className="board-meter"><span style={{ width: `${total ? done / total * 100 : 0}%`, background: checklist.color ?? 'var(--accent)' }} /></span>
                  </span>
                  <span className="board-chore-count" aria-hidden="true">{total && done === total ? '🎉' : t('Start ›')}</span>
                </button>
              </li>
            </ul>
          </Card>
        })()}
        {doing && <GetStuffDone listId={doing} onClose={() => { setDoing(null); setTick(n => n + 1) }} />}

        {has('photo') && <PhotoCard area="photo" density={dense('photo')} />}

        {occasionCards.map((l, i) => has(occasionAreas[i]) && <OccasionCard key={l.id} area={occasionAreas[i]} list={l} items={occasionFood[l.id]} today={today} density={dense(occasionAreas[i])} />)}
        {glance && has(glance) && slotStrip && <GlanceStack area={glance} rows={short} items={stripItems.filter(it => stripHidden.split(',').includes(it.key))} onShown={setGlanceShown} />}
        {tidbits.map((t, i) => t && has(tidbitAreas[i]) && (
          <TidbitCard density={dense(tidbitAreas[i])} key={`${i}:${t.kind === 'trivia' ? t.question : t.text}`} tidbit={t} area={tidbitAreas[i]} title={own ? tidbitCardTitle(cards[i]) : undefined} heading={cards[i].sources.length > 1} />
        ))}
      </BoardGrid>
    </div>
  )
}

/** Food set aside for an occasion that's on (Occasions.tsx), as a Board card: its most urgent food,
 *  each with where it's kept and its use-by date or that nobody's had any, then how many are left,
 *  until when, and See all. */
function OccasionCard({ area, list, items, today, density }: { area: string; list: List; items: ListItem[]; today: string; density?: CardDensity }) {
  const href = `#/lists/${encodeURIComponent(list.id)}`, left = items.filter(i => !i.done).length
  return (
    <section className={`board-card board-occasion${densityClass(density)}`} style={{ gridArea: area }} aria-label={list.name}>
      <h3 className="snap-heading"><span aria-hidden="true">{list.emoji || '🎉'} </span>{list.name}</h3>
      <FitBody title={list.name}>
        <ul className="snap-list">{boardFood(items).map(i => (
          <li key={i.id}><a className="snap-row board-event" href={href}><span className="snap-main">
            <span className="snap-title">{i.title}</span>
            <span className="snap-meta">{foodLine(i, today)}</span>
          </span></a></li>
        ))}</ul>
      </FitBody>
      <div className="board-occasion-foot">
        <a className="btn btn-secondary board-more" href={href}>{t('See all {n}', { n: left })}</a>
        <span className="snap-meta">{t('{n} left · until {date}', { n: left, date: formatDate(new Date(`${list.endsOn}T12:00:00`), MONTH_DAY) })}</span>
      </div>
    </section>
  )
}

/** "🍿 Movie night 40 / 100" (or "Ready!" once they have enough) for someone saving for a reward. */
function goalText(m: Member | undefined): { text: string; label: string } | null {
  const g = m?.rewardGoal
  if (!m || !g) return null
  const name = g.emoji ? `${g.emoji} ${g.title}` : g.title
  const ready = m.balance >= g.cost
  return {
    text: ready ? t('{name} · Ready!', { name }) : `${name} ${Math.max(0, m.balance)} / ${g.cost}`,
    label: ready ? t('saving for {title}, has enough points', { title: g.title }) : tn(g.cost, 'saving for {title}, {has} of {n} point', 'saving for {title}, {has} of {n} points', { title: g.title, has: m.balance }),
  }
}

/** `head`: the card's title when nothing else would say what it is (FitBody shows it once no row fits). */
function TidbitBody({ trivia, fitKey, title, head, children }: { trivia: boolean; fitKey: string; title: string; head?: React.ReactNode; children: React.ReactNode }) {
  return <FitBody key={fitKey} title={title} rows=".board-tidbit-body > *" bodyClass={trivia ? 'board-tidbit-body board-trivia-body' : 'board-tidbit-body'} scroll={trivia} head={head}>{children}</FitBody>
}

/** A quote / fact card. Trivia shows its question as tappable choices: a tap marks that guess
 *  right or wrong and highlights the answer, and Try again resets it for the next person. Online
 *  tidbits credit their source. With several cards each has a `title` from what it shows, shown
 *  as a `heading` when the card mixes sources; `area` is its grid slot (tidbit, tidbit2, tidbit3). */
function TidbitCard({ tidbit, area, title, heading, density }: { tidbit: Tidbit; area: string; title?: string; heading: boolean; density?: CardDensity }) {
  const [guess, setGuess] = useState<string | null>(null) // resets with each tidbit: the parent keys the card by it
  const key = tidbit.kind === 'trivia' ? tidbit.question : tidbit.text
  const label = tidbit.kind === 'quote' ? t('Quote') : tidbit.kind === 'trivia' ? t('Trivia') : tidbit.kind === 'onthisday' ? t('On this day') : tidbit.kind === 'ours' ? t('Our memories') : tidbit.kind === 'tip' ? t('Try this') : t('Did you know?')
  const calm = !!useDeviceAppearance().lowStim
  return (
    <section className={`board-card board-tidbit ${area === 'tidbit' ? '' : 'board-tidbit-extra'}${densityClass(density)}`} style={{ gridArea: area }} aria-label={title ?? label}>
      {title && heading && <h3 className="snap-heading">{title}</h3>}{/* one source: its tag already says what it is */}
      {/* Trivia keeps its answers on the card (answering happens right here), so it never trims rows
          into a "+N more" sheet; when space is tight its body scrolls instead. */}
      {/* Too small for even its first line, its tag goes with it: the title stays above "+1 more". */}
      <TidbitBody trivia={tidbit.kind === 'trivia'} fitKey={key} title={title ?? label} head={!(title && heading) && <h3 className="snap-heading">{title ?? label}</h3>}>
        {tidbit.kind === 'quote' && <blockquote><p>“{tidbit.text}”</p><footer>— {tidbit.by}</footer></blockquote>}
        {tidbit.kind === 'fact' && <p><span className="board-tidbit-tag">💡 {t('Did you know?')}</span> {tidbit.text}</p>}
        {tidbit.kind === 'tip' && <p><span className="board-tidbit-tag">🌱 {t('Try this')}</span> {tidbit.text}</p>}
        {tidbit.kind === 'onthisday' && <>
          <p><span className="board-tidbit-tag">{tidbit.type === 'holidays' ? `🎉 ${t('Today is')}` : tidbit.type === 'births' ? `🎂 ${tidbit.year ? t('Born on this day in {year}', { year: tidbit.year }) : t('Born on this day')}` : `📜 ${tidbit.year ? t('On this day in {year}', { year: tidbit.year }) : t('On this day')}`}</span> {tidbit.text}</p>
          <p className="board-tidbit-source">{t('From Wikipedia')}</p>
        </>}
        {tidbit.kind === 'ours' && <>
          <p><span className="board-tidbit-tag">🕰️ {yearsAgoToday(tidbit.item.yearsAgo)}</span> {tidbit.item.emoji} {tidbit.item.title}{tidbit.item.detail && <> {tidbit.item.detail}</>}</p>
          {!calm && tidbit.item.photos[0] && <img className="board-tidbit-photo" src={api.photoImageUrlById(tidbit.item.photos[0].id)} alt="" loading="lazy" />}
        </>}
        {tidbit.kind === 'trivia' && <>
          <p><span className="board-tidbit-tag">🧠 {t('Trivia')} · {tidbit.category}</span> {tidbit.question}</p>
          <ul className="board-trivia-choices">
            {tidbit.choices.map(c => (
              <li key={c}>
                <button type="button" disabled={guess !== null} onClick={() => setGuess(c)}
                  className={guess === null ? '' : c === tidbit.answer ? 'correct' : c === guess ? 'wrong' : ''}>
                  {guess !== null && c === tidbit.answer && <span aria-hidden="true">✓ </span>}
                  {guess === c && c !== tidbit.answer && <span aria-hidden="true">✗ </span>}
                  {c}
                </button>
              </li>
            ))}
          </ul>
          <p className="board-tidbit-source" role="status">
            {guess === null ? t('Tap an answer') : guess === tidbit.answer ? `🎉 ${t('That’s right!')}` : t('Not quite: it’s {answer}', { answer: tidbit.answer })} · {t('From Open Trivia DB')}
          </p>
          {guess !== null && <button className="btn btn-secondary" onClick={() => setGuess(null)}>{t('Try again')}</button>}
        </>}
      </TidbitBody>
    </section>
  )
}

/** One event: a bar in the member's color (stripes for several), time, title, avatars. */
function EventLine({ e, tz, byId, onTap, past, boardNow }: { e: SnapshotEvent; tz: string; byId: Map<string, Member>; onTap: (e: EventInstance) => void; past?: boolean; boardNow?: Date }) {
  const who = e.memberIds.map(id => byId.get(id)).filter((m): m is Member => !!m)
  const bar = who.length > 1
    ? `linear-gradient(${who.map((m, i) => `${m.color} ${(i * 100) / who.length}% ${((i + 1) * 100) / who.length}%`).join(', ')})`
    : who[0]?.color ?? e.color
  const when = e.allDay ? t('All day') : formatTime(e.start, tz)
  const lead = leadOf(e)
  const actionTime = boardNow && lead && zonedDayKey(lead.at, tz) !== zonedDayKey(boardNow.toISOString(), tz)
    ? null
    : leadText(e, time => formatTime(time, tz))
  const actionDue = boardNow && lead && upcomingLeadToday(lead, boardNow, tz)
  // Its category's emoji, as on Calendar, so a category-colored event there (⚽ Sports, green) reads
  // as the same one here, where its bar is in the person's color.
  const emoji = useApp().categories.find(c => c.id === e.categoryId)?.emoji
  return (
    <li>
      <button className={`snap-row board-event ${past ? 'past' : ''}${actionDue ? ' board-action-due' : ''}${e.busy === false ? ' ev-free-row' : ''}`} onClick={() => onTap(e)}
        aria-label={[`${when} ${e.title}`, e.cancelled && t('called off'), e.busy === false && t('free'), actionTime, new Intl.ListFormat(intlLocale()).format(who.map(m => m.name)), past && t('finished')].filter(Boolean).join(', ')}>
        <span className="board-bar" style={{ background: bar }} aria-hidden="true" />
        <span className="snap-main" aria-hidden="true">
          <span className="board-when">{when}</span>
          <span className={`snap-title${e.cancelled ? ' ev-cancelled-title' : ''}`}>{e.cancelled && <span className="ev-cancelled-mark">{t('Called off ·')}</span>}{e.busy === false && <span className="ev-free-mark">{t('Free ·')}</span>}{emoji && !e.title.startsWith(emoji) && `${emoji} `}{e.title}</span>
          {(actionTime || e.location) && <span className="snap-meta">{[actionTime, e.location && `📍 ${e.location.split('\n')[0]}`].filter(Boolean).join(' · ')}</span>}
        </span>
        {who.length > 0 && <span className="board-avatars" aria-hidden="true">{who.map(m => <Avatar key={m.id} m={m} />)}</span>}
      </button>
    </li>
  )
}

/** A chore with a start time or a timer on Today, like an event: "4:00 PM · 20 min", "🎹 Practice
 *  piano", whose it is, and Start for its timer (ChoreTimer.tsx). Without a timer it opens the Chores tab. */
/** A chore on Today: one with a start time or timer among the events, or (`filler`) another of today's
 *  chores or schoolwork in room that's left. Schoolwork opens School. */
function ChoreLine({ c, who, filler }: { c: TimedChore; who?: Member; filler?: boolean }) {
  const late = !c.optional && isLate(c.dueTime, new Date().toTimeString().slice(0, 5))
  const when = [c.dueTime ? (late ? t('{time} (late)', { time: formatTime(c.dueTime) }) : formatTime(c.dueTime)) : c.school ? t('Schoolwork') : filler ? t('Chore') : t('Today'), c.timerMinutes && durationLabel(c.timerMinutes), c.optional && t('Optional')].filter(Boolean).join(' · ')
  const main = <>
    <span className="board-bar" style={{ background: who?.color ?? 'var(--border)' }} aria-hidden="true" />
    <span className="snap-main" aria-hidden="true">
      <span className="board-when">{when}</span>
      <span className="snap-title">{c.emoji && <span>{c.emoji}</span>}{c.title}</span>
    </span>
    {who && <span className="board-avatars" aria-hidden="true"><Avatar m={who} /></span>}
  </>
  const label = (c.school ? t('Schoolwork: {details}', { details: [c.dueTime && formatTime(c.dueTime), late && t('late'), c.title, c.timerMinutes && t('{time} timer', { time: durationLabel(c.timerMinutes) }), who?.name ?? (!c.memberId && t('anyone'))].filter(Boolean).join(', ') }) : t('Chore: {details}', { details: [c.dueTime && formatTime(c.dueTime), late && t('late'), c.title, c.timerMinutes && t('{time} timer', { time: durationLabel(c.timerMinutes) }), who?.name ?? (!c.memberId && t('anyone')), c.optional && t('optional today')].filter(Boolean).join(', ') }))
  if (!c.timerMinutes) return <li className={filler ? 'board-filler' : undefined}><a className="snap-row board-event board-chore-line" href={c.school ? '#/school' : '#/chores'} aria-label={label}>{main}</a></li>
  return (
    <li className={filler ? 'board-filler' : undefined}><div className="snap-row board-event board-chore-line" role="group" aria-label={label}>
      {main}
      <ChoreTimerButton chore={c} who={who?.name} />
    </div></li>
  )
}

/** The screensaver's pictures, a new one every minute: this display's sources, or if none are picked
 * the family's own (Google Photos and family photos; nature photos until there are some). */
function PhotoCard({ area, density }: { area: string; density?: CardDensity }) {
  const device = useDeviceAppearance()
  const { refreshTick, settings } = useApp()
  const [hasPhotos, setHasPhotos] = useState(false)
  const nightPicks = nightFieldsFor(device, settings.nightLook).saverSources ?? [] // this screen's Night screen, or the family's
  const picked = nightPicks.length > 0
  useEffect(() => { if (!picked) api.getPhotoQuota().then(q => setHasPhotos(q.count - (q.memoryPhotos ?? 0) > 0)).catch(() => {}) }, [picked, refreshTick])
  const { pics, failed } = useSlideshowPictures(boardSources(nightPicks, { photos: settings.features.photos, paint: settings.features.paint, googlePhotos: settings.googlePhotos, photoFolder: settings.photoFolder }, hasPhotos), 60)
  const current = pics[pics.length - 1]
  return (
    <section style={{ gridArea: area }} className={`board-card board-photo${densityClass(density)}`} aria-label={t('Picture')}>
      {!failed && current ? (
        <>
          {/* The whole picture, uncropped, over a blurred, cropped copy of itself so the leftover space
              isn't empty bars; one far off the card's shape fills it and pans instead (fitPicture). */}
          {pics.map(p => (
            <div key={p.key} className="board-photo-frame">
              <img className="board-photo-fill" src={p.src} alt="" aria-hidden="true" />
              <img className="board-photo-img" src={p.src} alt={p.caption ?? ''} onLoad={e => fitPicture(e.currentTarget)} />
            </div>
          ))}
          {/* The same caption the Night screen shows under its clock; the image's alt already reads it. */}
          {current.caption && <div key={current.key} className="board-caption" aria-hidden="true"><span>{current.caption}</span></div>}
        </>
      ) : <div className="board-photo-empty" aria-hidden="true">🖼️</div>}
    </section>
  )
}
