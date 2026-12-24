import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import { isSharedWall } from '../src/wallScreen.ts'

test('offline identity retries without reloading, becomes personal, and keeps the last answer on failure', async t => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  t.mock.timers.enable({ apis: ['setInterval'] })
  let online = false, calls = 0, current: any, owner = 'maya'
  const { useDeviceIdentity } = loadComponent('../../src/deviceIdentity.ts', {
    './api.ts': { api: { meStrict: async () => {
      calls++
      if (!online) throw Error('offline')
      return { scope: 'display', owner, locked: true }
    } } },
  })
  function Device({ revision = 0 }: { revision?: number }) { current = useDeviceIdentity(true, revision); return null }
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Device)))
    assert.equal(isSharedWall(current?.scope ?? '', current?.owner ?? null, {}), true)
    online = true
    await act(async () => t.mock.timers.tick(30_000))
    assert.ok(calls >= 2, 'retries even when the browser never reports an online event')
    assert.equal(isSharedWall(current.scope, current.owner, {}), false, 'Maya keeps her work once known')
    online = false
    await act(async () => t.mock.timers.tick(30_000))
    assert.equal(current.owner, 'maya', 'later failures keep the known owner')
    online = true; owner = 'shared'
    await act(async () => root.render(createElement(Device, { revision: 1 })))
    assert.equal(current.owner, 'shared', 'changing who uses this device refreshes identity immediately')
  } finally {
    await act(async () => root.unmount()); dom.window.close(); t.mock.timers.reset()
  }
})
