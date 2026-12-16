import { todayKeyInTz } from './date.ts'
import { formatDate, intlLocale, t } from './i18n.ts'
import type { MealKit, MealKitDetail } from './meal-types.ts'

export const kitUnits = (meal: { servings?: number | null }, kit: { servings?: number | null }) =>
  meal.servings && kit.servings ? Math.max(1, Math.ceil(meal.servings / kit.servings)) : 1
export const kitUseLabel = (meal: { servings?: number | null }, kit: { servings?: number | null }) =>
  kitUnits(meal, kit) > 1 ? t('Uses {n} kits', { n: kitUnits(meal, kit) }) : ''

export const plannedMealKit = (meal: { status: string; date: string; readyId?: string | null }, kits: MealKit[] = []) =>
  meal.status === 'planned' ? kits.find(kit => kit.left > 0 && (meal.readyId ? kit.id === meal.readyId : kit.receivedOn <= meal.date)) : undefined

export const kitDate = (date: string) => formatDate(new Date(`${date}T12:00:00`), { weekday: 'short', month: 'short', day: 'numeric' })
export const kitIcon = (kit: Pick<MealKit, 'kind'>) => kit.kind === 'prepped' ? '🥡' : kit.kind === 'frozen' ? '❄️' : '📦'
export const kitLabel = (kit: Pick<MealKit, 'kind'>) => kit.kind === 'prepped' ? t('Prepped') : kit.kind === 'frozen' ? t('Frozen') : t('Meal kit')
export const kitPlanLabel = (kit: Pick<MealKit, 'kind' | 'cookBy'>) => kit.kind === 'prepped'
  ? t('Prepped · eat by {date}', { date: kitDate(kit.cookBy) })
  : kit.kind === 'frozen' ? t('Frozen · use by {date}', { date: kitDate(kit.cookBy) })
  : t('Meal kit · cook by {date}', { date: kitDate(kit.cookBy) })
/** A box dated after the family's today (an import records the delivery day) hasn't arrived yet. */
export const kitArriving = (kit: Pick<MealKit, 'receivedOn'>, today: string) => kit.receivedOn > today
export const kitWhen = (kit: MealKit, today: string) => kit.kind === 'prepped'
  ? t('Prepped {date} · eat by {until}', { date: kitDate(kit.receivedOn), until: kitDate(kit.cookBy) })
  : kit.kind === 'frozen' ? t('Frozen {date} · use by {until}', { date: kitDate(kit.receivedOn), until: kitDate(kit.cookBy) })
  : kitArriving(kit, today) ? t('Arriving {arrived} · cook by {date}', { arrived: kitDate(kit.receivedOn), date: kitDate(kit.cookBy) })
  : t('Arrived {arrived} · cook by {date}', { arrived: kitDate(kit.receivedOn), date: kitDate(kit.cookBy) })
export const kitPast = (kit: MealKit, timezone?: string | null) => todayKeyInTz(timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) > kit.cookBy
/** Planned meals linked to a ready to cook item, soonest first, and whether every meal it covers is planned. */
export const kitPlans = <M extends { status: string; date: string; readyId?: string | null; servings?: number | null }>(kit: Pick<MealKit, 'id' | 'left' | 'servings'>, meals: M[]) => {
  const plans = meals.filter(m => m.status === 'planned' && m.readyId === kit.id).sort((a, b) => a.date.localeCompare(b.date))
  const units = plans.reduce((n, meal) => n + kitUnits(meal, kit), 0)
  return { plans, units, allPlanned: units >= kit.left }
}
/** "Planned for Tue, Dec 16" (and more days, as a list). */
export const kitPlannedFor = (dates: string[]) => t('Planned for {dates}', { dates: new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(dates.map(kitDate)) })
/** Meals ready to cook now (the Board's count): meals left on hand, not boxes still on the way. */
export const readyToCook = (kits: Pick<MealKit, 'receivedOn' | 'left'>[], today: string) => kits.filter(k => !kitArriving(k, today)).reduce((n, k) => n + k.left, 0)
/** The count on the Ready to cook button, like the header's: none at 0, 9+ past 9. */
export const readyBadge = (n: number) => n > 9 ? '9+' : n > 0 ? String(n) : ''
/** "Plan it" on a ready item: tonight's dinner from it, named after it when it has no recipe. */
export const readyPlanDraft = <R extends { id: string }>(item: Pick<MealKitDetail, 'id' | 'recipeId' | 'recipeName'>, recipes: R[], today: string) => {
  const recipe = recipes.find(r => r.id === item.recipeId)
  return { date: today, slot: 'dinner' as const, recipe, readyId: item.id, ...(!recipe ? { title: item.recipeName } : {}) }
}
