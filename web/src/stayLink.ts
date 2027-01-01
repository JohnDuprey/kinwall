import { OPEN_STAY_HASH, readStayLink, STAY_LINK_HASH, STAY_LINK_PATH } from '../../server/src/stay-link-address.ts'
import { httpAddress } from './villageInvite.ts'

export const isStayLinkPage = (hash: string) => hash === STAY_LINK_HASH || hash.startsWith(STAY_LINK_HASH + '?')
export const isOpenStay = (hash: string) => hash === OPEN_STAY_HASH || hash.startsWith(OPEN_STAY_HASH + '?')

export function stayPageLink(href: string) {
  const url = new URL(href)
  if (isStayLinkPage(url.hash)) return url.origin + STAY_LINK_PATH + url.hash
  if (isOpenStay(url.hash)) return new URLSearchParams(url.hash.slice(OPEN_STAY_HASH.length + 1)).get('link') ?? ''
  return ''
}

export function openStayHash(link: string) {
  return readStayLink(link) ? OPEN_STAY_HASH + '?' + new URLSearchParams({ link }) : OPEN_STAY_HASH
}

export function browserStayUrl(address: string, link: string) {
  const target = httpAddress(address, true)
  return target ? target.origin + '/' + openStayHash(link) : null
}

export type StayDestination = { trip: string; part: 'places' | 'stays'; place: string | null; removed: boolean }

export function stayDestinationHash(d: StayDestination) {
  return '#/trips?' + new URLSearchParams({ trip: d.trip, part: d.part, ...(d.place && { place: d.place }), ...(d.removed && { removed: '1' }) })
}
