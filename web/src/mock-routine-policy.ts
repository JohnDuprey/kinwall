import { routineChoreName } from './routineChores.ts'
import type { RoutinePolicy } from './routineMode.ts'

// Demo routine mode: Maya (m3) has it on, and Free time needs three of her chores (Spelling
// practice only on school days) and, with School on, her Reading log. Everyone else has it off.
const policies = new Map<string, RoutinePolicy>()
const base: RoutinePolicy = { enabled: true, appMode: 'selected', cutoff: '23:59', allowedWebsitesOnly: false, allowedWebDomains: ['clever.com', 'www.clever.com', 'student.freckle.com'], schoolLinkDomains: ['clever.com'] }
export const routinePolicy = (memberId: string): RoutinePolicy => policies.get(memberId) ?? (memberId === 'm3' ? { ...base, requiredChoreIds: ['ch2', 'ch-table-maya', 'ch8'], requiredOneTimeChoreNames: ['Reading log'] } : { ...base, enabled: false })
export const saveRoutinePolicy = (memberId: string, policy: RoutinePolicy) => { policies.set(memberId, policy) }
/** Whether Free time needs this chore of its kid's, as the server picks (requiredRoutineChores). */
export function freeTimeNeeds(c: { id: string; title: string; memberId: string | null; rrule?: string | null; repeatGoal?: unknown }): boolean {
  if (!c.memberId) return false
  const p = routinePolicy(c.memberId)
  return p.enabled && (p.requiredChoreIds == null || p.requiredChoreIds.includes(c.id) || (!c.rrule && !c.repeatGoal && (p.requiredOneTimeChoreNames ?? []).some(name => routineChoreName(name) === routineChoreName(c.title))))
}
