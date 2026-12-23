// Newscast's grouping: day sections (Today, Yesterday, then days), about 8 a day before "Show all",
// family totals for the week, and the quiet "New: N · Show" count. The server groups items per
// person per day (server/src/routes/newscast.ts); this only lays them out.
import { format } from 'date-fns'
import type { NewscastItem, OurWeek } from './types.ts'
import { formatDate, LONG_DAY, msg, t } from './i18n.ts'

export const PER_DAY = 8

export type DaySection = { date: string; label: string; long: string; items: NewscastItem[]; more: number }

const local = (date: string) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d) }
const addDays = (date: string, n: number) => { const d = local(date); d.setDate(d.getDate() + n); return format(d, 'yyyy-MM-dd') }

/** Items by day, newest day first (items keep the server's order inside a day). A day shows
 * PER_DAY items unless it's in `showAll`; `more` is how many wait behind "Show all". */
export function daySections(items: NewscastItem[], today: string, showAll: ReadonlySet<string> = new Set()): DaySection[] {
  const days = new Map<string, NewscastItem[]>()
  for (const i of items) days.set(i.date, [...(days.get(i.date) ?? []), i])
  return [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, all]) => {
    const long = formatDate(local(date), LONG_DAY)
    const label = date === today ? t('Today') : date === addDays(today, -1) ? t('Yesterday') : date >= addDays(today, -6) ? formatDate(local(date), { weekday: 'long' }) : long
    const shown = showAll.has(date) ? all : all.slice(0, PER_DAY)
    return { date, label, long, items: shown, more: all.length - shown.length }
  })
}

/** "This week, together": family totals for the last 7 days. Totals only, nobody ranked. */
export function weekDigest(items: NewscastItem[], today: string) {
  const from = addDays(today, -6)
  const d = { chores: 0, books: 0, pictures: 0, rewards: 0 }
  for (const i of items) {
    if (i.date < from) continue
    if (i.kind === 'chores') d.chores += i.count
    else if (i.kind === 'book') d.books++
    else if (i.kind === 'photos' || i.kind === 'drawings') d.pictures += i.count
    else if (i.kind === 'reward') d.rewards++
  }
  return d
}

/** How many items a fresh load has that the screen doesn't, for "New: N · Show" (no jumping). */
export const newCount = (shown: NewscastItem[], fresh: NewscastItem[]) => {
  const have = new Set(shown.map(i => i.key))
  return fresh.filter(i => !have.has(i.key)).length
}

/** What a feed picture shows, for its alt text and full-size view. A single drawing has no detail,
 * so its title ("Maya saved a drawing: “Rocket”") says it. */
export const pictureAlt = (i: NewscastItem) =>
  (i.detail || (i.kind === 'drawings' ? i.title : '')).replace(/[“”„]/g, '') || t('Family photo')

/** Kudos' preset phrases (server/src/routes/newscast.ts KUDOS): kind words only, no free text. */
export const KUDOS: { id: string; emoji: string; phrase: string }[] = [
  { id: 'help', emoji: '🤝', phrase: msg('Thanks for helping!') },
  { id: 'kindness', emoji: '💛', phrase: msg('That was so kind.') },
  { id: 'teamwork', emoji: '🙌', phrase: msg('Great teamwork!') },
  { id: 'laugh', emoji: '😂', phrase: msg('You made me laugh.') },
  { id: 'share', emoji: '🎁', phrase: msg('Thanks for sharing.') },
  { id: 'tried', emoji: '💪', phrase: msg('You kept trying.') },
  { id: 'brave', emoji: '🦁', phrase: msg('That was brave.') },
  { id: 'proud', emoji: '🌟', phrase: msg('So proud of you!') },
]

/** Who can get kudos from `giver`: people only (never a pet), never the giver. */
export const kudosRecipients = <T extends { id: string; kind?: 'person' | 'pet' }>(members: T[], giver: string | null | undefined): T[] =>
  members.filter(m => m.kind !== 'pet' && m.id !== giver)
/** Our week (server routes/our-week.ts) sits at the top of Newscast for the first days after the
 *  week ends, until this device puts it away ("Got it": `seen` is that week's first day). An empty
 *  week shows nothing. */
export const OUR_WEEK_DAYS = 4
export function ourWeekShown(w: OurWeek, today: string, seen: string | null): boolean {
  if (seen === w.from || today <= w.to || today > addDays(w.to, OUR_WEEK_DAYS)) return false
  return !!(w.chores || w.dinners || w.books || w.pictures || w.outings || w.rewards || w.pets)
}
