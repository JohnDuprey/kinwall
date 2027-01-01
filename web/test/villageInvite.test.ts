import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserInviteUrl, incomingVillageInvite, isVillageInvitePage, villageInvitePage } from '../src/villageInvite.ts'
import { encodeVillageInviteName } from '../../server/src/village-invite-link.ts'

const code = 'ABCDE-FGHJK-LMNPQ-RSTUV'
const invite = `https://lake.example/#/village?code=${code}`

test('only the exact Village invite fragment selects the public page', () => {
  assert.equal(isVillageInvitePage(new URL(invite).hash), true)
  assert.equal(isVillageInvitePage('#/village?code=unknown'), true)
  for (const hash of ['#/village', '#/village/extra?code=x', '#/settings?code=x', '#/pair?code=x', '#/village?other=code']) {
    assert.equal(isVillageInvitePage(hash), false, hash)
  }
})

test('legacy invites stay copyable and the optional name is plain, bounded text', () => {
  assert.deepEqual(villageInvitePage(invite), { invite, name: null, address: 'https://lake.example' })
  const name = 'Alex & Sam <img> 🏘️'
  const named = `${invite}&name=${encodeVillageInviteName(name)}`
  assert.deepEqual(villageInvitePage(named), { invite: named, name, address: 'https://lake.example' })
  for (const bad of ['x'.repeat(81), 'Alex\u0000', 'Alex\n', 'Alex\u202E', 'Alex\u2067']) {
    const unsafe = Buffer.from(bad).toString('base64url')
    assert.equal(villageInvitePage(`${invite}&name=${unsafe}`).name, null)
  }
  assert.equal(villageInvitePage(`${invite}&name=__`).name, null)
})

test('browser handoff keeps the invite in the fragment and only accepts HTTP(S) Kinwall addresses', () => {
  for (const address of [' javascript:alert(1)', 'javascript:123', 'data:text/plain,hi', 'file:///tmp', '//other.example', 'https://user:pass@other.example', 'https://user@other.example', 'https://@other.example', 'https://example.test\\@other.test', 'https://exa mple.test', 'https:///other.example']) {
    assert.equal(browserInviteUrl(address, invite), null, address)
  }
  const url = new URL(browserInviteUrl('home.example/kinwall/#/home', invite)!)
  assert.equal(url.origin, 'https://home.example')
  assert.equal(url.pathname, '/kinwall/')
  assert.equal(url.search, '')
  assert.ok(!url.href.split('#')[0].includes(code))
  assert.equal(incomingVillageInvite(url.hash), invite)
  assert.equal(new URL(browserInviteUrl('http://localhost:8821', invite)!).origin, 'http://localhost:8821')
  assert.equal(new URL(browserInviteUrl('https://[::1]:8821', invite)!).hostname, '[::1]')
  assert.equal(incomingVillageInvite('#/settings?tab=access&section=village&invite=' + encodeURIComponent(invite)), null)
  assert.equal(incomingVillageInvite(url.hash + '&invite=' + encodeURIComponent(invite)), null)
  assert.equal(incomingVillageInvite('#/settings?tab=family&section=village&invite=' + encodeURIComponent('javascript:alert(1)')), null)
  assert.equal(browserInviteUrl('home.example', 'javascript:alert(1)'), null)
})
