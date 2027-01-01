import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { act, createElement } from 'react'
import * as appPageLink from '../../server/src/app-page-link.ts'
import * as villageInvite from '../src/villageInvite.ts'
import { installDOM, loadComponent } from './helpers/render.ts'

test('opening my Kinwall from my own invite replaces it with Village settings', { timeout: 5000 }, async () => {
  const dom = installDOM()
  const { window } = dom
  window.history.pushState(null, '', '#/home')
  window.history.pushState(null, '', '#/village?code=ABCDE-FGHJK-LMNPQ-RSTUV')
  const { createRoot } = await import('react-dom/client')
  const Page = loadComponent('../../src/VillageInvitePage.tsx', {
    '../../server/src/app-page-link.ts': appPageLink,
    './api.ts': { getKey: () => 'test-key', api: { meStrict: async () => ({}) } },
    './Brand.tsx': { Brand: () => null },
    './i18n.ts': { t: (text: string) => text },
    './useIsPhone.ts': { useMediaQuery: () => true },
    './villageInvite.ts': villageInvite,
  }).default
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Page, { href: window.location.href })))
    assert.match(document.querySelector('[role="status"]')?.textContent ?? '', /This is your family’s invite/)
    const open = [...document.querySelectorAll('button')].find(button => button.textContent === 'Open my Kinwall')
    assert.ok(open)

    const changed = once(window, 'hashchange')
    open.click()
    await changed
    assert.equal(window.location.hash, '#/settings?tab=family&section=village')

    const wentBack = once(window, 'hashchange')
    window.history.back()
    await wentBack
    assert.equal(window.location.hash, '#/home')
  } finally {
    await act(async () => root.unmount())
    window.close()
  }
})
