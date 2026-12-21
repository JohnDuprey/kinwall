import type { RoutineStatus } from './routineMode.ts'

type Child = { id: string; kind?: 'person' | 'pet'; grownUp?: boolean; helper?: boolean }
/** Routine mode is for the family's kids: never a grown-up, a helper or a pet (family.ts). */
export const isRoutineChild = (m: Child): boolean => m.kind !== 'pet' && !m.grownUp && !m.helper
export function routineHomeMembers<T extends Child>(members: T[], parent: boolean, ownId: string | null, selectedId: string | null, focusId: string | null): T[] {
  // A wall screen (no grown-up, nobody's own device) reads every kid's status; the server gives it no more.
  return members.filter(m => isRoutineChild(m) && (parent || !ownId || m.id === ownId) && (!selectedId || m.id === selectedId) && (!focusId || m.id === focusId))
}
/** Whether this device can use a kid's Free time page (give, use, set up): a grown-up's device or the kid's own. */
export const freeTimeControls = (parent: boolean, ownId: string | null, id: string): boolean => parent || ownId === id
export function routineChild(children: { id: string }[], ownId: string | null, requested: string | null): string {
  return children.find(m => m.id === requested)?.id ?? children.find(m => m.id === ownId)?.id ?? children[0]?.id ?? ''
}
/** Home reports the last fresh server decision; ordinary chore totals cannot grant free time. */
export function routineHomeStatus(state: RoutineStatus, unavailable: boolean, now: number): 'locked' | 'ready' | 'scheduled' | 'bedtime' | 'unknown' | null {
  if (!state.enabled) return null
  const checked = Date.parse(state.checkedAt), until = Date.parse(state.validUntil)
  if (unavailable || !Number.isFinite(checked) || !Number.isFinite(until) || now - checked > 90000 || checked - now > 30000 || (until <= now && state.reason !== 'bedtime')) return 'unknown'
  return state.reason === 'bedtime' ? 'bedtime' : state.reason === 'scheduled' ? 'scheduled' : state.locked ? 'locked' : 'ready'
}
