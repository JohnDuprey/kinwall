import { ApiError } from './apiError.ts'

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

/** What to do with the answer when a link (a meal, a calendar event) was looked up by id. ignore: a
 * newer link came, or this one is already done with (opened, closed, someone moved on). use: show
 * it. gone: not found (deleted, or not for this device). failed: anything else (offline, a timeout,
 * a server error): it may well still be there, so don't say it was deleted. */
export function linkAnswer(current: boolean, error?: unknown): 'ignore' | 'use' | 'gone' | 'failed' {
  if (!current) return 'ignore'
  if (error === undefined) return 'use'
  return error instanceof ApiError && error.status === 404 ? 'gone' : 'failed'
}
