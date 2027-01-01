import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readStayLink, stayLinkUrl } from '../../server/src/stay-link-address.ts'
import { ROUTES } from '../src/shareLink.ts'
import { browserStayUrl, isOpenStay, isStayLinkPage, stayDestinationHash, stayPageLink } from '../src/stayLink.ts'

const origin = 'https://ourfamily.example'
const code = '4cd301c1-1453-4a40-99a4-94c1f83acf59'
const group = '89b40dbb-ccb6-4e9a-bba0-25ecdfa93db7'

test('a stay link carries only routing IDs and round-trips through another family’s Kinwall', () => {
  assert.ok(ROUTES.split(' ').includes('stay-link'))
  const link = stayLinkUrl(origin, code, group)
  assert.equal(new URL(link).pathname, '/stay-link')
  assert.equal(new URL(link).search, '')
  assert.ok(isStayLinkPage(new URL(link).hash))
  assert.deepEqual(readStayLink(link), { origin, code, group })
  const handoff = browserStayUrl('http://localhost:8081', link)!
  assert.equal(new URL(handoff).origin, 'http://localhost:8081')
  assert.ok(isOpenStay(new URL(handoff).hash))
  assert.equal(stayPageLink(handoff), link)
  assert.equal(browserStayUrl('https://fake@ourfamily.example', link), null)
})

test('bad stay addresses have one unavailable route and removed places open the list', () => {
  const link = stayLinkUrl(origin, code)
  for (const bad of ['javascript:alert(1)', link + '&code=' + code, link + '&name=Lake', link.replace('/stay-link#', '/stay-link?q=x#'), link.replace(code, 'invalid')]) {
    assert.equal(readStayLink(bad), null)
    assert.equal(browserStayUrl(origin, bad), origin + '/#/open-stay')
  }
  assert.equal(stayDestinationHash({ trip: 'local-trip', part: 'stays', place: null, removed: true }), '#/trips?trip=local-trip&part=stays&removed=1')
})
