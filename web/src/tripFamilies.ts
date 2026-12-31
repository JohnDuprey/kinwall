// A shared trip's Families page (docs/using/village.md): who is coming along, who hasn't answered and
// who isn't coming, and the short count on the trip's Families row.
import { t, tn } from './i18n.ts'
import type { TripInviteState, TripVillage } from './trip-types.ts'
import type { VillageAnswer } from './types.ts'

type Talk = Pick<TripVillage, 'families' | 'onTrip' | 'rsvps'>
export type TripFamilyRow = { family: { url: string; name: string }; state: TripInviteState; answer: VillageAnswer | null }

/** Our trip: accepted families are coming along unless they answered Can't go, which puts them under
 * Not coming while still on the trip. Their trip: only the families on it, as this Kinwall knows them. */
export function tripFamilies(talk: Talk) {
  const answer = (url: string) => talk.rsvps.find(r => !r.mine && r.family.url === url)?.answer ?? null
  if (!talk.families) return { coming: (talk.onTrip ?? []).map((family): TripFamilyRow => ({ family, state: 'accepted', answer: answer(family.url) })), waiting: [] as TripFamilyRow[], notComing: [] as TripFamilyRow[] }
  const rows = talk.families.map((f): TripFamilyRow => ({ family: f.family, state: f.state, answer: f.state === 'accepted' ? answer(f.family.url) : null }))
  return {
    coming: rows.filter(r => r.state === 'accepted' && r.answer !== 'no'),
    waiting: rows.filter(r => r.state === 'invited'),
    notComing: rows.filter(r => r.state === 'declined' || r.state === 'left' || (r.state === 'accepted' && r.answer === 'no')),
  }
}

/** The Families row's count: "6 invited · 3 going · 1 waiting" on our trip, how many families are going on theirs. */
export function familiesLine(talk: Talk): string {
  const g = tripFamilies(talk)
  if (!talk.families) {
    const going = g.coming.filter(r => r.answer === 'yes').length + (talk.rsvps.some(r => r.mine && r.answer === 'yes') ? 1 : 0)
    return going ? tn(going, '{n} family going', '{n} families going') : t('No answers yet')
  }
  const going = g.coming.filter(r => r.answer === 'yes').length
  return [tn(talk.families.length, '{n} invited', '{n} invited'), going ? tn(going, '{n} going', '{n} going') : null, g.waiting.length ? tn(g.waiting.length, '{n} waiting', '{n} waiting') : null].filter(Boolean).join(' · ')
}
