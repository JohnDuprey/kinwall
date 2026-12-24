// Kinwall Wrapped: when it shows, and the slides a year's numbers (GET /api/wrapped/{year}) become.
// Wrapped.tsx plays them; wrappedShare.ts draws the share image from summaryStats. The server has
// already left out what this device may not see; this only words what's there. Counts stay in the
// family's member order: never a ranking. Pets are thanked, never ranked.
import { formatDate, intlLocale, money, t, tn } from './i18n.ts'
import type { Wrapped } from './types.ts'

/** The year a Wrapped is about on `today` (a household day): this year from Dec 20, else last year. */
export function wrappedYear(today: string): number {
  const y = Number(today.slice(0, 4))
  return today.slice(5) >= '12-20' ? y : y - 1
}

/** The Board's banner and the Newscast item: Dec 20 to Jan 15. */
export const bannerSeason = (today: string) => today.slice(5) >= '12-20' || today.slice(5) <= '01-15'
export const bannerKey = (year: number) => 'kinwall.wrappedBanner.' + year

export type WrappedMember = { id: string; name: string; color: string; avatar: string; kind?: 'person' | 'pet' }
export type Stat = { value: string; label: string }
export type Bar = { key: string; label: string; avatar?: string; color?: string; count: number }
export type Extra =
  | { kind: 'days'; lit: number }
  | { kind: 'shelf'; colors: string[] }
  | { kind: 'months'; values: number[]; top: number; labels: string[] }
  | { kind: 'stack'; items: { label: string; count: number }[] }
  | { kind: 'summary'; stats: Stat[] }
export type Slide = {
  key: string
  lead: { emoji: string } | { mark: true } | { member: WrappedMember }
  kicker: string
  big: string
  /** Count up to this (big is it, formatted). */
  count?: number
  word?: boolean
  unit: string
  line?: string
  bars?: Bar[]
  extra?: Extra
  tag?: 'self' | 'grownups' | 'pets'
  confetti?: boolean
}

/** "Cooked the most": only a dinner made at least 3 times (the server leaves out the rest too). */
const topDinner = (w: Wrapped) => (w.dinners?.top[0]?.count ?? 0) >= 3 ? w.dinners!.top[0] : undefined

/** A share image's text in at most `maxLines` lines no wider than `max`, shrinking from `size` (to
 * no less than a third of it) until it fits; a word too long for a line still gets the smallest
 * size. `measure(text, size)` is the canvas's width for that text at that size. */
export function shareLines(measure: (text: string, size: number) => number, text: string, size: number, max: number, maxLines = 2) {
  const floor = Math.max(12, Math.round(size / 3))
  let lines: string[] = [text]
  for (let s = size; s >= floor; s -= 2) {
    lines = []
    for (const word of text.split(' ')) {
      const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word
      if (lines.length && measure(joined, s) <= max) lines[lines.length - 1] = joined
      else lines.push(word)
    }
    if (lines.length <= maxLines && lines.every(l => measure(l, s) <= max)) return { lines, size: s }
  }
  return { lines: lines.length > maxLines ? [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(' ')] : lines, size: floor }
}

/** shareLines for a tile `height` tall: a long name takes up to `maxLines` lines (1.1 line height) at
 * the biggest size that fits, rather than two tiny ones. */
export function shareBlock(measure: (text: string, size: number) => number, text: string, size: number, max: number, height: number, maxLines = 4) {
  let best = shareLines(measure, text, size, max)
  for (let n = 3; n <= maxLines; n++) {
    const v = shareLines(measure, text, Math.min(size, Math.floor(height / (n * 1.1))), max, n)
    const fits = v.lines.length <= n && v.lines.every(l => measure(l, v.size) <= max)
    if (fits && v.size > best.size) best = v
  }
  return best
}

const num = (n: number) => n.toLocaleString(intlLocale())
const day = (d: string) => formatDate(new Date(`${d}T12:00:00`), { month: 'long', day: 'numeric' })

/** Up to four numbers for the summary slide and the share image: nothing private (no money, no
 * check-ins, no places), and for a person, only their own. */
export function summaryStats(w: Wrapped): Stat[] {
  const out: Stat[] = []
  if (w.chores) out.push({ value: num(w.chores.done), label: tn(w.chores.done, 'chore done', 'chores done') })
  if (w.streak) out.push({ value: tn(w.streak.days, '{n} day', '{n} days'), label: t('best streak') })
  if (w.books) out.push({ value: num(w.books.finished), label: tn(w.books.finished, 'book finished', 'books finished') })
  const top = topDinner(w)
  if (w.dinners?.newRecipes) out.push({ value: num(w.dinners.newRecipes), label: tn(w.dinners.newRecipes, 'new dinner tried', 'new dinners tried') })
  else if (top) out.push({ value: top.title, label: tn(top.count, 'cooked {n} time', 'cooked {n} times') })
  else if (w.favoriteDinner) out.push({ value: w.favoriteDinner.title, label: t('favorite dinner') })
  if (w.rewards) out.push({ value: num(w.rewards.picked), label: tn(w.rewards.picked, 'reward picked', 'rewards picked') })
  if (w.trips?.trips) out.push({ value: num(w.trips.trips), label: tn(w.trips.trips, 'trip', 'trips') })
  return out.slice(0, 4)
}

/** The slides for a year. `members`: everyone in the family, people and pets, in the family's order. */
export function buildSlides(w: Wrapped, members: WrappedMember[]): Slide[] {
  const byId = new Map(members.map(m => [m.id, m]))
  const me = w.memberId ? byId.get(w.memberId) : undefined
  const bars = (list: { memberId: string; count: number }[]) => list.flatMap(r => {
    const m = byId.get(r.memberId)
    return m ? [{ key: m.id, label: m.name, avatar: m.avatar, color: m.color, count: r.count }] : []
  })
  const out: Slide[] = []
  out.push(me
    ? { key: 'intro', lead: { member: me }, kicker: t('Kinwall Wrapped'), big: String(w.year), unit: t('{name}’s year', { name: me.name }), line: t('Tap to see your highlights.'), confetti: true }
    : { key: 'intro', lead: { mark: true }, kicker: t('Kinwall Wrapped'), big: String(w.year), unit: t('Our family’s year'), line: t('Tap to see what we did together.'), confetti: true })

  if (w.chores) {
    const top = w.topChore
    out.push({
      key: 'chores', lead: { emoji: '🧹' }, kicker: t('Chores'), big: num(w.chores.done), count: w.chores.done,
      unit: me ? tn(w.chores.done, 'chore done', 'chores done') : tn(w.chores.done, 'chore done together', 'chores done together'),
      line: top ? tn(top.count, 'Done most: {chore}, {n} time.', 'Done most: {chore}, {n} times.', { chore: `${top.emoji ? `${top.emoji} ` : ''}${top.title}` })
        : w.chores.points ? tn(w.chores.points, '{n} point earned along the way.', '{n} points earned along the way.') : undefined,
      bars: me ? undefined : bars(w.chores.members),
    })
  }
  if (w.streak) {
    out.push({
      key: 'streak', lead: { emoji: '🔥' }, kicker: me ? t('Your best streak') : t('Our longest streak'), big: num(w.streak.days), count: w.streak.days,
      unit: tn(w.streak.days, 'day in a row', 'days in a row'),
      line: me ? t('From {from} to {to}.', { from: day(w.streak.from), to: day(w.streak.to) }) : t('Someone did a chore every day from {from} to {to}.', { from: day(w.streak.from), to: day(w.streak.to) }),
      extra: { kind: 'days', lit: Math.min(w.streak.days, 42) },
    })
  }
  // Dinners: what was new first (most families cook lots of one-off meal kits), then the flavor
  // that kept coming back, the best-rated new dish, and "cooked the most" only for a real repeat.
  const d = w.dinners
  if (d && (d.newRecipes || d.cooked)) {
    const line = [
      d.newRecipes && d.cooked ? tn(d.cooked, '{n} dinner made at home this year.', '{n} dinners made at home this year.') : '',
      d.kits ? tn(d.kits, '{n} came from a meal kit.', '{n} came from meal kits.') : '',
      d.takeout ? tn(d.takeout, 'Plus {n} night of takeout or eating out.', 'Plus {n} nights of takeout or eating out.') : '',
    ].filter(Boolean).join(' ')
    out.push(d.newRecipes
      ? { key: 'dinners', lead: { emoji: '🍽️' }, kicker: t('New dinners tried'), big: num(d.newRecipes), count: d.newRecipes, unit: tn(d.newRecipes, 'new recipe on the table', 'new recipes on the table'), line: line || undefined }
      : { key: 'dinners', lead: { emoji: '🍽️' }, kicker: t('Dinners at home'), big: num(d.cooked), count: d.cooked, unit: tn(d.cooked, 'dinner made at home', 'dinners made at home'), line: line || undefined })
  }
  if (d?.flavor) out.push({ key: 'flavor', lead: { emoji: '🌶️' }, kicker: t('Favorite flavor'), big: d.flavor.name, word: true, unit: tn(d.flavor.dinners, '{name} night won: {n} dinner', '{name} night won: {n} dinners', { name: d.flavor.name }) })
  if (d?.bestNew) out.push({ key: 'bestNew', lead: { emoji: '⭐' }, kicker: t('Best-rated new dish'), big: d.bestNew.title, word: true, unit: t('{stars} out of 5 stars', { stars: d.bestNew.stars.toLocaleString(intlLocale(), { maximumFractionDigits: 1 }) }) })
  const first = topDinner(w)
  if (d && first) out.push({
    key: 'cookedMost', lead: { emoji: '🔁' }, kicker: t('Cooked the most'), big: first.title, word: true,
    unit: tn(first.count, '{n} time', '{n} times'),
    extra: { kind: 'stack', items: d.top.map(x => ({ label: x.title, count: x.count })) },
  })
  if (w.favoriteDinner) out.push({ key: 'favorite', lead: { emoji: '⭐' }, kicker: t('Your five-star dinner'), big: w.favoriteDinner.title, word: true, unit: tn(w.favoriteDinner.count, 'Cooked {n} time this year', 'Cooked {n} times this year') })
  if (w.books) {
    const colors = me ? Array.from({ length: Math.min(w.books.finished, 90) }, () => me.color)
      : w.books.members.flatMap(r => Array.from({ length: r.count }, () => byId.get(r.memberId)?.color ?? '#888')).slice(0, 90)
    out.push({
      key: 'books', lead: { emoji: '📚' }, kicker: t('Books finished'), big: num(w.books.finished), count: w.books.finished,
      unit: tn(w.books.finished, 'book', 'books'), line: w.books.pages ? tn(w.books.pages, '{n} page in all.', '{n} pages in all.') : undefined,
      bars: me ? undefined : bars(w.books.members), extra: { kind: 'shelf', colors },
    })
  }
  if (w.rewards) {
    const top = w.rewards.top
    out.push({
      key: 'rewards', lead: { emoji: '🎁' }, kicker: t('Rewards'), big: num(w.rewards.picked), count: w.rewards.picked, unit: tn(w.rewards.picked, 'reward picked', 'rewards picked'),
      line: top ? tn(top.count, 'The favorite: {reward}, picked {n} time.', 'The favorite: {reward}, picked {n} times.', { reward: `${top.emoji ? `${top.emoji} ` : ''}${top.title}` }) : undefined,
    })
  }
  if (w.freeTimeMinutes) {
    const hours = Math.round(w.freeTimeMinutes / 60)
    out.push(hours >= 1
      ? { key: 'freeTime', lead: { emoji: '⏳' }, kicker: t('Free time'), big: num(hours), count: hours, unit: tn(hours, 'hour of Free time earned', 'hours of Free time earned') }
      : { key: 'freeTime', lead: { emoji: '⏳' }, kicker: t('Free time'), big: num(w.freeTimeMinutes), count: w.freeTimeMinutes, unit: tn(w.freeTimeMinutes, 'minute of Free time earned', 'minutes of Free time earned') })
  }
  if (w.trips) {
    const outings = w.trips.outings ? tn(w.trips.outings, 'And {n} outing.', 'And {n} outings.') : undefined
    out.push(w.trips.trips
      ? { key: 'trips', lead: { emoji: '🏕️' }, kicker: t('Trips and outings'), big: num(w.trips.trips), count: w.trips.trips, unit: tn(w.trips.nights, '{trips}, {n} night away', '{trips}, {n} nights away', { trips: tn(w.trips.trips, '{n} trip', '{n} trips') }), line: outings }
      : { key: 'trips', lead: { emoji: '🎡' }, kicker: t('Outings'), big: num(w.trips.outings), count: w.trips.outings, unit: tn(w.trips.outings, 'place we went', 'places we went') })
  }
  if (w.calendar) {
    const top = w.calendar.months.indexOf(Math.max(...w.calendar.months))
    const month = (i: number, style: 'long' | 'narrow') => formatDate(new Date(w.year, i, 15), { month: style })
    out.push({
      key: 'calendar', lead: { emoji: '📅' }, kicker: t('Busiest month'), big: month(top, 'long'), word: true,
      unit: tn(w.calendar.months[top], '{n} thing on the calendar', '{n} things on the calendar'),
      line: w.calendar.busiestDay ? tn(w.calendar.busiestDay.events, 'The busiest day was {date}, with {n}.', 'The busiest day was {date}, with {n}.', { date: day(w.calendar.busiestDay.date) }) : undefined,
      extra: { kind: 'months', values: w.calendar.months, top, labels: w.calendar.months.map((_, i) => month(i, 'narrow')) },
    })
  }
  if (w.pets?.length) {
    const pets = w.pets.flatMap(p => { const m = byId.get(p.memberId); return m ? [{ m, tasks: p.tasks }] : [] })
    if (pets.length) {
      const total = pets.reduce((s, p) => s + p.tasks, 0)
      out.push({
        key: 'pets', lead: { emoji: pets[0].m.avatar || '🐾' }, kicker: t('Pet care'), big: num(total), count: total,
        unit: tn(total, 'time we looked after our pets', 'times we looked after our pets'), line: t('Thank you for taking such good care of them.'),
        bars: pets.map(p => ({ key: p.m.id, label: p.m.name, avatar: p.m.avatar, color: p.m.color, count: p.tasks })), tag: 'pets',
      })
    }
  }
  if (w.home) out.push({
    key: 'home', lead: { emoji: '🏠' }, kicker: t('Around the house'), big: num(w.home.jobs), count: w.home.jobs,
    unit: tn(w.home.jobs, 'home job done', 'home jobs done'), line: w.home.spentCents ? t('{amount} spent on the house.', { amount: money(w.home.spentCents) }) : undefined, tag: 'grownups',
  })
  if (w.checkIns) out.push({ key: 'checkIns', lead: { emoji: '💬' }, kicker: t('Just for you'), big: num(w.checkIns.days), count: w.checkIns.days, unit: tn(w.checkIns.days, 'day you checked in', 'days you checked in'), tag: 'self' })

  out.push({
    key: 'outro', lead: { mark: true }, kicker: t('That was {year}', { year: w.year }), word: true,
    big: me ? t('Nice one, {name}', { name: me.name }) : t('Thanks, everyone'), unit: t('See you in {year}.', { year: w.year + 1 }),
    extra: { kind: 'summary', stats: summaryStats(w) }, confetti: true,
  })
  return out
}
