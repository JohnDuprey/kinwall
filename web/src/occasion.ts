// Occasions (docs/using/lists.md "Set aside for an occasion"): a pantry list with a rough date range
// holding food bought for a holiday, a party or a trip. Dates follow server/src/pantry.ts occasionPhase.
import { expiryLabel, expiryStatus } from './pantry.ts'
import { DAY, formatDate, t, tn } from './i18n.ts'
import type { List, ListItem } from './types.ts'

export type OccasionPhase = 'soon' | 'on' | 'over'

/** A pantry list with dates. */
export const isOccasion = (l: Pick<List, 'kind' | 'purpose' | 'startsOn' | 'endsOn'>) => l.kind === 'todo' && l.purpose === 'pantry' && !!l.startsOn && !!l.endsOn

/** Keep untouched food ahead of food the family has started. */
export const untouchedFirst = (a: { hadAt?: string | null }, b: { hadAt?: string | null }) => +!!a.hadAt - +!!b.hadAt

const DATE = /^\d{4}-\d{2}-\d{2}$/
const dayNumber = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86_400_000

/** Where today (YYYY-MM-DD) falls: before, during (days to the last day, 0 on it) or after. */
export function occasionPhase(startsOn: string | null | undefined, endsOn: string | null | undefined, today: string): { phase: OccasionPhase; daysLeft: number } | null {
  if (!startsOn || !endsOn || !DATE.test(startsOn) || !DATE.test(endsOn)) return null
  const daysLeft = Math.round(dayNumber(endsOn) - dayNumber(today))
  return { phase: today < startsOn ? 'soon' : daysLeft >= 0 ? 'on' : 'over', daysLeft }
}

/** Whether "Had one" counts it down: a whole number above one ("2", "x3"). Like the server's countDown. */
export function countable(quantity: string | null | undefined): boolean {
  const m = quantity?.trim().match(/^(x\s*)?(\d{1,6})$/i)
  return !!m && Number(m[2]) > 1
}

const at = (d: string) => new Date(`${d}T12:00:00`)

/** "Dec 23 – Jan 1", or one day ("Thu, Dec 31") for one party. */
export function occasionDates(startsOn: string, endsOn: string): string {
  if (startsOn === endsOn) return formatDate(at(startsOn), { weekday: 'short', month: 'short', day: 'numeric' })
  // Not Intl's formatRange: across New Year it adds both years, too long for a chip.
  const day = (d: string) => formatDate(at(d), { month: 'short', day: 'numeric' })
  return t('{from} – {to}', { from: day(startsOn), to: day(endsOn) })
}

/** How far along it is: "Starts Thu, Dec 31", "8 days left", "Last day", "Over". */
export function occasionWhen(p: { phase: OccasionPhase; daysLeft: number }, startsOn: string): string {
  if (p.phase === 'soon') return t('Starts {date}', { date: formatDate(at(startsOn), { weekday: 'short', month: 'short', day: 'numeric' }) })
  if (p.phase === 'over') return t('Over')
  return p.daysLeft === 0 ? t('Last day') : tn(p.daysLeft + 1, '{n} day left', '{n} days left')
}

/** Food to use first on an occasion: open items whose use-by date is today, within 3 days or past. */
export const toUseSoon = (item: Pick<ListItem, 'dueDate' | 'done'>, today: string) => {
  const s = item.done ? null : expiryStatus(item.dueDate, today)
  return !!s && s.status !== 'later'
}

/** The occasions food can be set aside for: open ones that aren't over, soonest last day first. */
export const openOccasions = (lists: List[], today: string) =>
  lists.filter(l => !l.archived && isOccasion(l) && occasionPhase(l.startsOn, l.endsOn, today)?.phase !== 'over').sort((a, b) => a.endsOn!.localeCompare(b.endsOn!))

/** The pantry lists leftovers can go back to: open ones that aren't occasions, in the family's order. */
export const homePantries = (lists: List[]) => lists.filter(l => !l.archived && l.kind === 'todo' && l.purpose === 'pantry' && !isOccasion(l))

/** The food an occasion's Board card shows: the four most urgent open ones, soonest use-by first,
 *  then what nobody's started, then A-Z. */
export const boardFood = (items: ListItem[]) => items.filter(i => !i.done)
  .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || untouchedFirst(a, b) || a.title.localeCompare(b.title)).slice(0, 4)

const howMany = (q: string | null) => (countable(q) ? t('{n} left', { n: q!.replace(/\D/g, '') }) : q)

/** Under a food on the Board: where it's kept, how many, then its use-by when it's close or past,
 *  else that nobody's had any yet ("Fridge · 2 left · ⏳ Use by Sat, Dec 26"). */
export function foodLine(i: ListItem, today: string): string {
  const use = expiryLabel(i, today)
  const when = use && use.status !== 'later' ? use.text : !i.hadAt ? t('Nobody’s had any yet') : null
  return [i.category, howMany(i.quantity), when].filter(Boolean).join(' · ')
}

/** Under a leftover: where it's kept, how much and its use-by date, or that it has passed, which is
 *  why it starts on Gone. */
export function leftoverLine(i: ListItem, today: string): { text: string; passed: boolean } {
  const s = expiryStatus(i.dueDate, today), date = s ? formatDate(at(i.dueDate!), DAY) : ''
  const when = !s ? t('No use-by date') : s.status === 'expired' ? t('⚠ Use by {date} has passed', { date }) : t('Use by {date}', { date })
  return { text: [i.category, i.quantity, when].filter(Boolean).join(' · '), passed: s?.status === 'expired' }
}
