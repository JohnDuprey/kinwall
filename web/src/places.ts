// Picking a place to stay together on a shared trip (TripPlaces.tsx; server: village-places.ts): the
// words for scores and shares, and the list's order. Pure, so web/test/places.test.ts covers it.
import { intlLocale, t, tn } from './i18n.ts'
import type { VillagePlace, VillagePlaces } from './trip-types.ts'

/** "4.5", in the reader's own number format. */
export const score = (n: number) => n.toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** A worked-out amount, rounded to whole units (small ones keep their cents). */
export function roundMoney(minor: number, currency: string): string {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  const value = minor / 10 ** digits
  return new Intl.NumberFormat(intlLocale(), { style: 'currency', currency, ...(value >= 10 || !(value % 1) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(value)
}

const fees = (line: string, price: NonNullable<VillagePlace['price']>) => price.fees === 'extra' ? t('{price}, before fees', { price: line }) : line

/** What the whole place comes to for this trip, when that isn't the listed price already; null when it can't be said. */
export function totalLine(p: VillagePlace, split: NonNullable<VillagePlaces['split']>): string | null {
  if (!p.price || p.total == null || p.price.basis === 'stay') return null
  const amount = roundMoney(p.total, p.price.currency)
  return fees(p.price.basis === 'person' ? tn(split.people, 'about {amount} for {n} person', 'about {amount} for {n} people', { amount })
    : tn(split.nights ?? 0, 'about {amount} for {n} night', 'about {amount} for {n} nights', { amount }), p.price)
}

/** One share, and in a split by person what our family pays; null when there's nothing to split. */
export function shareLine(p: VillagePlace, split: NonNullable<VillagePlaces['split']>): string | null {
  if (!p.price || p.each == null || (split.mode === 'family' && split.ways < 2)) return null
  const each = roundMoney(p.each, p.price.currency)
  if (split.mode === 'family') return fees(t('about {amount} per family', { amount: each }), p.price)
  // Listed by the person already: only our own part is news.
  if (p.price.basis === 'person') return p.ours == null ? null : fees(t('about {amount} for your family', { amount: roundMoney(p.ours, p.price.currency) }), p.price)
  return fees(p.ours == null ? t('about {amount} a person', { amount: each }) : t('about {amount} a person, {ours} for your family', { amount: each, ours: roundMoney(p.ours, p.price.currency) }), p.price)
}

/** How far a family is with one place. While only one person of another family has rated, its average
 * is that person's rating: "Still rating", never "1 of 4 rated". Until a family has said how many are
 * coming, nobody knows how many of it may rate (of: null): only that it has rated. */
export function ratedLine(r: VillagePlace['ratings'][number]): string {
  if (!r.rated) return t('Not yet')
  if (r.of === null) return t('Has rated')
  if (!r.family.mine && r.rated === 1) return r.of > 1 ? t('Still rating') : t('Done rating')
  return t('{n} of {of} rated', { n: r.rated, of: r.of })
}

/** Families that have rated at least one of the places. */
export const familiesRated = (v: VillagePlaces) => v.families.filter(f => v.places.some(p => p.ratings.some(r => r.family.url === f.url && r.rated > 0))).length

/** Lowest price first compares what each comes to for this trip, and only in one currency. */
export function priceSortable(places: VillagePlace[]): boolean {
  const known = places.filter(p => p.price && p.total != null)
  return known.length > 1 && new Set(known.map(p => p.price!.currency)).size === 1
}
export const byPrice = (places: VillagePlace[]) => [...places].sort((a, b) => (a.total ?? Infinity) === (b.total ?? Infinity) ? 0 : (a.total ?? Infinity) - (b.total ?? Infinity))

/** The shared count; unknown headcounts keep their own prompt instead of claiming a zero-person split. */
export function splitLine(split: NonNullable<VillagePlaces['split']>): string | null {
  if (!split.ways || (split.mode === 'person' && !split.people)) return null
  return split.mode === 'person'
    ? tn(split.people, 'Split between {n} person. Each family pays for its own.', 'Split between {n} people. Each family pays for its own.')
    : tn(split.ways, 'Split evenly between {n} family.', 'Split evenly between {n} families.')
}

/** The words of the capacity warning, using only the headcount already available to this device. */
export function capacityHint(p: Pick<VillagePlace, 'sleeps'>, split: VillagePlaces['split']): string | null {
  if (!p.sleeps || !split || split.people <= p.sleeps) return null
  return split.missing.length
    ? tn(split.people, 'Too small: {n} person so far', 'Too small: {n} people so far')
    : tn(split.people, 'Too small for all {n} person', 'Too small for all {n} people')
}
