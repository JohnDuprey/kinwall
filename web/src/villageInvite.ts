import { decodeVillageInviteName } from '../../server/src/village-invite-link.ts'

const PUBLIC_HASH = '#/village?'
export const VILLAGE_SETTINGS = '#/settings?tab=family&section=village'

export const isVillageInvitePage = (hash: string) =>
  hash.startsWith(PUBLIC_HASH) && new URLSearchParams(hash.slice(PUBLIC_HASH.length)).has('code')

export function villageInvitePage(href: string) {
  const url = new URL(href)
  const params = new URLSearchParams(url.hash.slice(PUBLIC_HASH.length))
  const names = params.getAll('name')
  const name = names.length === 1 ? decodeVillageInviteName(names[0]) : null
  const fragment = new URLSearchParams({ code: (params.get('code') ?? '').slice(0, 60) })
  if (name) fragment.set('name', names[0])
  return { invite: `${url.origin}/${PUBLIC_HASH}${fragment}`, name, address: url.origin }
}

export function httpAddress(text: string, allowBare = false): URL | null {
  const raw = text.trim()
  if (!raw || /[\\\s\p{Cc}]/u.test(raw)) return null
  const explicit = /^https?:\/\//i.test(raw)
  const authority = raw.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]
  if (!authority || authority.includes('@')) return null
  if (!explicit) {
    if (!allowBare) return null
    if (authority.includes(':') && !/^(?:localhost|[^:]+\.[^:]+|\[[\da-f:]+\])(?::\d+)?$/i.test(authority)) return null
  }
  try {
    const url = new URL(explicit ? raw : 'https://' + raw)
    return url.username || url.password ? null : url
  } catch { return null }
}

function cleanInvite(text: string): string | null {
  const url = httpAddress(text)
  return url && url.pathname === '/' && !url.search && isVillageInvitePage(url.hash)
    ? villageInvitePage(url.href).invite : null
}

export function browserInviteUrl(address: string, invite: string): string | null {
  const target = httpAddress(address, true)
  const safeInvite = cleanInvite(invite)
  if (!target || !safeInvite) return null
  return target.origin + target.pathname.replace(/\/+$/, '') + '/' + VILLAGE_SETTINGS + '&' + new URLSearchParams({ invite: safeInvite })
}

export function incomingVillageInvite(hash: string): string | null {
  if (!hash.startsWith('#/settings?')) return null
  const q = new URLSearchParams(hash.slice('#/settings?'.length))
  const invites = q.getAll('invite')
  return q.get('tab') === 'family' && q.get('section') === 'village' && invites.length === 1 ? cleanInvite(invites[0]) : null
}
