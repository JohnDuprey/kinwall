import { addDays, endOfMonth, startOfMonth, startOfWeek } from 'date-fns'

/** Complete weeks around a month, shared by the full calendar and the Day picker. */
export function monthGridDays(anchor: Date, weekStart: 0 | 1): Date[] {
  const from = startOfWeek(startOfMonth(anchor), { weekStartsOn: weekStart })
  const to = addDays(startOfWeek(endOfMonth(anchor), { weekStartsOn: weekStart }), 6)
  const days: Date[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d)
  return days
}
