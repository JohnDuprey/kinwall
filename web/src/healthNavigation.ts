import { hashPath, withHashParam } from './hashQuery.ts'

export type HealthAccess = 'available' | 'pending' | 'unavailable'

const HEALTH_PATH = '#/health'
const OLD_HEALTH_PATH = '#/trackers/health'

export function healthAccess(enabled: boolean, scope: string, wall: boolean): HealthAccess {
  if (!enabled || wall) return 'unavailable'
  if (!scope) return 'pending'
  return scope === 'admin' ? 'available' : 'unavailable'
}

export const isHealthLink = (hash: string) => {
  const path = hashPath(hash).replace(/\/$/, '')
  return path === HEALTH_PATH || path === OLD_HEALTH_PATH
}

export const healthHref = (visitId?: string) => visitId ? withHashParam(HEALTH_PATH, 'visit', visitId) : HEALTH_PATH

export function healthRedirect(hash: string, access: HealthAccess, rest: string): string | null {
  if (!isHealthLink(hash) || access === 'pending') return null
  if (access === 'unavailable') return rest
  const path = hashPath(hash)
  return path === HEALTH_PATH ? null : HEALTH_PATH + hash.slice(path.length)
}

export const medicinesNavTab = (access: HealthAccess, memberId: string | undefined, owner: string | null) =>
  access === 'available' ? 'health' : memberId === owner ? 'profile' : ''
