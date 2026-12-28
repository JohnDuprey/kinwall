// A link to one meal (#/meals?meal=<id>, from a trip's Day plan, Ask for orders, a poll, Spotlight
// or Siri) often carries no date, or a date the meal has since moved from. Meals shows the week it
// has; this says what to do with the link once that week is loaded.

/** wait: the week is still loading. open: the meal is in this week. look: read the meal by id to
 * find its week (once per link). drop: already looked, and it still isn't here (someone moved on,
 * or it can't be found): let the link go rather than chase it. */
export function mealLinkStep(id: string | null, meals: { id: string }[] | null, looked: boolean): 'none' | 'wait' | 'open' | 'look' | 'drop' {
  if (!id) return 'none'
  if (!meals) return 'wait'
  if (meals.some(m => m.id === id)) return 'open'
  return looked ? 'drop' : 'look'
}
