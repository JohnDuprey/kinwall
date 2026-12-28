// The calendar sheet's view of an event a trip added: which generated Notes line to leave out, and
// whether the leg it came from still departs when the event starts.
import { exactInstant } from './travelContext.ts'
import type { TripLeg } from './trip-types.ts'

/** The event's notes without the line Kinwall wrote when it added the event ("Kinwall trip: <link
 * to this trip>"). Only that exact line for this trip goes; anything a person wrote stays. The
 * stored description keeps it, so the link still works in other calendar apps. */
export function withoutTripLine(text: string, tripId: string): string {
  const id = tripId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const generated = new RegExp('^\\s*Kinwall\\strip:\\s\\S*/#/trips\\?trip=' + id + '\\s*$') // what the publish route writes, in English
  return text.split(/\r?\n/).filter(l => !generated.test(l)).join('\n').trim()
}

/** True when the leg still departs at the event's start, so its clocks agree with the calendar. */
export function legMatchesEvent(leg: Pick<TripLeg, 'departDate' | 'departTime' | 'departTz'>, event: { start: string; allDay: boolean }): boolean {
  if (event.allDay) return false
  const depart = exactInstant(leg.departDate, leg.departTime, leg.departTz)
  return !!depart && depart.getTime() === Date.parse(event.start)
}
