import { addDays, startOfWeek } from 'date-fns'
import { dateKey } from './date.ts'
import type { MealKind, MealSlot, MealStatus, OrderType, RecipeIngredient, RecipeKind, RecipePreview } from './meal-types.ts'
import { asShown, showsFor, type Shown } from './family.ts'
import { ORDER_TYPE_LABEL, ordersAtTable, ordersInLabel, type OrderNightish } from './orders.ts'
import { typeValue } from './recipe-search.ts'
import { dateRange, formatDate, intlLocale, MONTH_DAY, msg, t, tm, tn } from './i18n.ts'
import { germanUnitFor } from '../../server/src/recipe-units.ts'

export const MEAL_SLOTS: MealSlot[] = ['breakfast', 'brunch', 'lunch', 'dinner', 'snack']
/** The slots a day offers to plan on its own (the agenda's empty-slot chips): brunch is picked in the meal's sheet. */
export const DAILY_SLOTS: MealSlot[] = MEAL_SLOTS.filter(slot => slot !== 'brunch')
export const SLOT_LABEL: Record<MealSlot, string> = { breakfast: msg('Breakfast'), brunch: msg('Brunch'), lunch: msg('Lunch'), dinner: msg('Dinner'), snack: msg('Snack') }
/** The slot inside a sentence ("Plan dinner for Fri"): its own word, so a language that capitalizes nouns can. Show with tm(). */
export const SLOT_WORD: Record<MealSlot, string> = { breakfast: msg('breakfast'), brunch: msg('brunch'), lunch: msg('lunch'), dinner: msg('dinner'), snack: msg('snack') }
/** What the family did, in plain words (the API keeps planned / prepared). Eating out is "Ordered" once a parent marks it. */
export const STATUS_LABEL: Record<MealStatus, string> = { planned: msg('Planned'), prepared: msg('Cooked') }
export const statusLabel = (meal: { status: MealStatus; mealKind: MealKind }) => meal.status === 'prepared' && meal.mealKind === 'dining_out' ? t('Ordered') : tm(STATUS_LABEL[meal.status])
/** Eating out from a binder restaurant: tapping it opens the order view, with Edit meal a tap away. */
export const isOrderNight = (meal: { mealKind: MealKind; restaurantId?: string | null }) => meal.mealKind === 'dining_out' && !!meal.restaurantId
/** An order night that's gathering orders (counts, "Still waiting on", Mark ordered): not one eating there
 * with no orders yet, until someone orders ahead. Pickup, delivery and no "how" yet always are. */
export const collectsOrders = (meal: OrderNightish & { mealKind: MealKind }) => isOrderNight(meal) && !ordersAtTable(meal)
/** A meal's calendar event (GET /api/events `meal`): "✓ Cooked" / "✓ Ordered" once done, an order night's
 * "3 of 4 orders in" before then ("Eating there" when ordering at the table), else "Planned". `compact` is for month cells: 🍽️, with ✓ once done. */
export function mealEventStatus(meal: { status: MealStatus; mealKind: MealKind; restaurantId: string | null; orderType?: OrderType | null; eaterCount: number; orderCount: number }) {
  const done = meal.status === 'prepared'
  const text = done ? `✓ ${statusLabel(meal)}` : collectsOrders(meal) ? ordersInLabel(meal.orderCount, meal.eaterCount) : isOrderNight(meal) ? tm(ORDER_TYPE_LABEL.dine_in) : t('Planned')
  return { done, text, compact: done ? '🍽️✓' : '🍽️' }
}
/** Local noon avoids midnight DST transitions; date-fns advances calendar days, not 24-hour spans. */
export function mealWeek(anchor: string, weekStart: 0 | 1): string[] {
  const start = startOfWeek(new Date(`${anchor}T12:00:00`), { weekStartsOn: weekStart })
  return Array.from({ length: 7 }, (_, i) => dateKey(addDays(start, i)))
}
/** The dates a meal can swap into: today (or its week's start, if later) through its week's end; null once that week is over. */
export function swapWindow(date: string, today: string, weekStart: 0 | 1): { from: string; to: string } | null {
  const week = mealWeek(date, weekStart)
  const from = week[0] > today ? week[0] : today
  return from > week[6] ? null : { from, to: week[6] }
}
/** The meals to offer for a swap: every other one, by day and then slot. */
export function swapCandidates<M extends { id: string; date: string; slot: MealSlot }>(meals: M[], mealId: string): M[] {
  return meals.filter(m => m.id !== mealId).sort((a, b) => a.date.localeCompare(b.date) || MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot))
}
/** Minutes after midnight a meal is at: its own time, else the family's usual time for its slot. */
export const mealMinutes = (meal: { slot: MealSlot; plannedTime?: string | null }, mealTimes: Record<MealSlot, string>) => {
  const t = meal.plannedTime ?? mealTimes[meal.slot]
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
}
/** A day's meals in the order they happen (a 3:30 snack before a 6:00 dinner); slot order breaks ties. */
export function byMealTime<M extends { slot: MealSlot; plannedTime?: string | null }>(meals: M[], mealTimes: Record<MealSlot, string>): M[] {
  return [...meals].sort((a, b) => mealMinutes(a, mealTimes) - mealMinutes(b, mealTimes) || MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot))
}
/** How long a meal is "on" after its time, in minutes: 7:30 breakfast until 10:00, a 3:00 snack until 4:00. */
const MEAL_LASTS: Record<MealSlot, number> = { breakfast: 150, brunch: 150, lunch: 150, dinner: 150, snack: 60 }
/** The Board's Today's meals, like its Today card's events (boardFit.ts todayOrder): the ones still on or
 *  to come, in time order, and the earlier ones (cooked, or past their time) folded away. `minute`: now, after midnight. */
export function todaysMealOrder<M extends { slot: MealSlot; plannedTime?: string | null; status: MealStatus }>(meals: M[], mealTimes: Record<MealSlot, string>, minute: number): { shown: M[]; earlier: M[] } {
  const over = (m: M) => m.status === 'prepared' || mealMinutes(m, mealTimes) + MEAL_LASTS[m.slot] <= minute
  const sorted = byMealTime(meals, mealTimes)
  return { shown: sorted.filter(m => !over(m)), earlier: sorted.filter(over) }
}
export function moveMealDate(date: string, days: number) { return dateKey(addDays(new Date(`${date}T12:00:00`), days)) }
/** The day "Plan meal" starts on: the day on screen, or in a week view today when it's in the week, else the week's first day. */
export function planDay(today: string, from: string, to: string) {
  return today >= from && today <= to ? today : from
}
export function mealDayLabel(date: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return formatDate(new Date(`${date}T12:00:00`), options)
}
/** The week's range, the same way Calendar writes one (i18n.ts dateRange): "Dec 13 – 19", with the
 * year only when it isn't this year; `includeYear` false drops it (a phone's compact toolbar). */
export function mealWeekRange(from: string, to: string, today: string, includeYear = true) {
  const [a, b] = [new Date(`${from}T12:00:00`), new Date(`${to}T12:00:00`)]
  return includeYear ? dateRange(a, b, new Date(`${today}T12:00:00`)) : t('{from} – {to}', { from: formatDate(a, MONTH_DAY), to: formatDate(b, MONTH_DAY) }) // Intl would add the years
}
export const servingsLabel = (n: number) => tn(n, '{n} serving', '{n} servings')
// Kitchen fractions for what recipes print (0.5 -> ½, 1.25 -> 1¼); anything else as a plain number.
const FRACTIONS: Record<string, string> = { '0.125': '⅛', '0.250': '¼', '0.333': '⅓', '0.375': '⅜', '0.500': '½', '0.625': '⅝', '0.667': '⅔', '0.750': '¾', '0.875': '⅞' }
export function formatQuantity(quantity: number): string {
  const whole = Math.floor(quantity)
  const fraction = FRACTIONS[(quantity - whole).toFixed(3)]
  return fraction ? `${whole || ''}${fraction}` : new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 }).format(quantity)
}
// Abbreviations read the same for any amount ("2 oz"); words follow the amount ("1 cup", "2 cups").
const ABBREVIATED = /^(oz|fl\.? ?oz|tsp|tbsp|tbs|lbs?|g|kg|mg|ml|l|doz|pt|qt|gal)\.?$/i
export function unitFor(quantity: number | null, unit: string): string {
  const german = germanUnitFor(quantity, unit)
  if (german) return german
  if (quantity === null || ABBREVIATED.test(unit)) return unit
  if (quantity > 1) return /s$/i.test(unit) ? unit : /(ch|sh|x)$/i.test(unit) ? `${unit}es` : `${unit}s`
  return /(ch|sh|x)es$/i.test(unit) ? unit.slice(0, -2) : /[^s]s$/i.test(unit) ? unit.slice(0, -1) : unit
}
export function ingredientAmount(quantity: number | null, unit: string | null, qualifier?: string | null) {
  return [quantity === null ? '' : formatQuantity(quantity), unit && unitFor(quantity, unit), qualifier].filter(Boolean).join(' ')
}
/** A recipe source that is a PDF recipe card: the path ends in .pdf (query ignored). */
export function isPdfUrl(url: string): boolean {
  try { return /\.pdf$/i.test(new URL(url).pathname) } catch { return false }
}
export function urlHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}
/** Where an import came from, for its recipe view: `from` is the page that was read (another family's
 * Kinwall, or the cooking site pasted) and `source` the recipe's own source when that's another site
 * (a recipe the other family imported from a cooking site). */
export function importSources(link: string | undefined, sourceUrl: string | null | undefined): { from: string | null; source: string | null } {
  const from = link ? urlHost(link) || null : null
  const source = sourceUrl ? urlHost(sourceUrl) || null : null
  return { from, source: source === from ? null : source }
}
/** The link re-built from its parsed parts when it's https, so only a web page ever becomes a link's href. */
export function httpsHref(link: string | undefined): string | undefined {
  try {
    const u = new URL(link ?? '')
    return u.protocol === 'https:' ? `https://${u.host}${u.pathname}${u.search}${u.hash}` : undefined
  } catch { return undefined }
}
/** An import preview's ingredients in the shape the recipe view lists them (IngredientList), amounts as written. */
export function previewIngredients(r: Pick<RecipePreview, 'ingredients'>): RecipeIngredient[] {
  return r.ingredients.map((i, n) => ({ id: String(n), name: i.name || i.text, quantity: i.quantity, unit: i.unit, qualifier: i.qualifier ?? null, preparation: i.preparation ?? null,
    category: i.category ?? null, sort: n, normalizedName: '', scalable: false }))
}
type Times = { prepMinutes?: number | null; totalMinutes?: number | null } | null | undefined
export const minutesLabel = (m: number) => m >= 60 ? (m % 60 ? t('{h} hr {m} min', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} hr', { h: m / 60 })) : t('{n} min', { n: m })
/** "35 min · 10 min prep", "35 min", "10 min prep", or '' when the recipe doesn't say. */
export function recipeTime(r: Times): string {
  return [r?.totalMinutes ? minutesLabel(r.totalMinutes) : '', r?.prepMinutes ? t('{time} prep', { time: minutesLabel(r.prepMinutes) }) : ''].filter(Boolean).join(' · ')
}
/** When to start so a recipe taking `total` minutes is ready at `plannedTime` (HH:MM), same day only. */
export function startBy(plannedTime: string | null, total: number | null | undefined): string | null {
  if (!plannedTime || !total) return null
  const at = Number(plannedTime.slice(0, 2)) * 60 + Number(plannedTime.slice(3, 5)) - total
  return at < 0 ? null : `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
}
/** Who's cooking: cookIds, or an older server's single assigneeMemberId. */
export const mealCooks = (meal: { cookIds?: string[]; assigneeMemberId?: string | null }): string[] => meal.cookIds ?? (meal.assigneeMemberId ? [meal.assigneeMemberId] : [])
/** A person's filtered view (the header's member filter): meals they eat or cook, and meals with
 * nobody picked unless `shared` is off (a helper's own device: those are the family's). */
export function mealForMember(meal: { eaterIds?: string[]; cookIds?: string[]; assigneeMemberId?: string | null }, selected: Shown, shared = true): boolean {
  const shown = asShown(selected)
  return !shown.length || mealCooks(meal).some(id => shown.includes(id)) || showsFor(meal.eaterIds ?? [], shown, shared)
}
/** Tapping a planned meal opens its recipe (read-only, "Edit meal" a tap away) when the library has it; otherwise the meal's own sheet. */
export const mealRecipe = <R extends { id: string }>(meal: { mealKind: string; recipeId: string | null }, recipes: R[]): R | undefined =>
  meal.mealKind === 'recipe' ? recipes.find(r => r.id === meal.recipeId) : undefined

/** The family's own type wins: a "Breakfast" recipe is stored as a side. */
export const recipeTypeLabel = (kind: RecipeKind, customType?: { name: string } | null) => customType ? customType.name : kind === 'side' ? t('Side') : kind === 'dessert' ? t('Dessert') : kind === 'basic' ? t('Basic') : t('Main dish')
/** Every type a recipe can have: the built-in kinds, then the family's own ("type:<id>"). */
export const typeOptions = (types: { id: string; name: string }[]) => [
  ...(['meal', 'side', 'dessert', 'basic'] as const).map(kind => ({ value: kind as string, label: recipeTypeLabel(kind) })),
  ...types.map(type => ({ value: typeValue({ kind: 'side', customTypeId: type.id }), label: type.name })),
]

/** Whether a meal's recipe photo is worth asking for (the server's recipePhoto): a Board without this
 * asked for one for every recipe meal and got a 404 for each one without a photo, on every load. */
export const hasRecipePhoto = (meal: { mealKind: MealKind; recipeId: string | null; recipePhoto?: boolean }) =>
  meal.mealKind === 'recipe' && !!meal.recipeId && !!meal.recipePhoto
