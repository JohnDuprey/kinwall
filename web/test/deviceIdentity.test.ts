import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement, useEffect } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import { isSharedWall } from '../src/wallScreen.ts'

test('offline identity retries without reloading, becomes personal, and keeps the last answer on failure', async t => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let online = false, calls = 0, current: any, owner = 'maya'
  const { useDeviceIdentity } = loadComponent('../../src/deviceIdentity.ts', {
    './api.ts': { api: { meStrict: async (fresh: boolean) => {
      assert.equal(fresh, true, 'refreshes await the server instead of a saved response')
      calls++
      if (!online) throw Error('offline')
      return { scope: 'display', owner, locked: true }
    } } },
  })
  function Device({ revision = 0 }: { revision?: number }) {
    const state = useDeviceIdentity(true); current = state.me
    useEffect(state.refresh, [revision, state.refresh])
    return null
  }
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Device)))
    assert.equal(isSharedWall(current?.scope ?? '', current?.owner ?? null, {}), true)
    online = true
    await act(async () => t.mock.timers.tick(30_000))
    assert.ok(calls >= 2, 'retries even when the browser never reports an online event')
    assert.equal(isSharedWall(current.scope, current.owner, {}), false, 'Maya keeps her work once known')
    online = false
    await act(async () => window.dispatchEvent(new Event('online')))
    await act(async () => t.mock.timers.tick(30_000))
    assert.equal(current.owner, 'maya', 'later failures keep the known owner')
    online = true; owner = 'shared'
    await act(async () => root.render(createElement(Device, { revision: 1 })))
    await act(async () => t.mock.timers.tick(200))
    assert.equal(current.owner, 'shared', 'changing who uses this device refreshes identity immediately')
  } finally {
    await act(async () => root.unmount()); dom.window.close(); t.mock.timers.reset()
  }
})

test('a known identity sends no requests during ten idle minutes', async t => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let calls = 0
  const { useDeviceIdentity } = loadComponent('../../src/deviceIdentity.ts', {
    './api.ts': { api: { meStrict: async () => { calls++; return { scope: 'display', owner: 'maya' } } } },
  })
  function Device() { useDeviceIdentity(true); return null }
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Device)))
    const startup = calls
    for (let n = 0; n < 20; n++) await act(async () => t.mock.timers.tick(30_000))
    console.log('identity requests over ten idle minutes:', calls)
    assert.equal(calls, startup, 'success stops periodic identity requests')
  } finally {
    await act(async () => root.unmount()); dom.window.close(); t.mock.timers.reset()
  }
})

test('identity failures retry with backoff and coincident refreshes share the in-flight request', async t => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let calls = 0, finish: (me: any) => void, fail = true, current: any
  const { useDeviceIdentity } = loadComponent('../../src/deviceIdentity.ts', {
    './api.ts': { api: { meStrict: async () => {
      calls++
      if (fail) throw Error('offline')
      return new Promise(resolve => { finish = resolve })
    } } },
  })
  function Device({ revision = 0 }: { revision?: number }) {
    const { me, refresh } = useDeviceIdentity(true); current = me
    useEffect(refresh, [revision, refresh])
    return null
  }
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Device)))
    assert.equal(calls, 1)
    await act(async () => t.mock.timers.tick(30_000))
    assert.equal(calls, 2)
    await act(async () => t.mock.timers.tick(30_000))
    assert.equal(calls, 2, 'second retry backs off to sixty seconds')
    fail = false
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      root.render(createElement(Device, { revision: 1 }))
    })
    await act(async () => t.mock.timers.tick(200))
    assert.equal(calls, 3, 'the refresh burst starts one request')
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      root.render(createElement(Device, { revision: 2 }))
    })
    assert.equal(calls, 3, 'a revision change does not restart an in-flight request')
    await act(async () => finish({ scope: 'display', owner: 'maya' }))
    await act(async () => t.mock.timers.tick(10 * 60_000))
    assert.equal(calls, 4, 'a refresh requested in flight runs once after completion')
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    await act(async () => finish({ scope: 'display', owner: 'shared' }))
    assert.equal(current.owner, 'shared', 'the trailing request applies the new owner')
    await act(async () => t.mock.timers.tick(10 * 60_000))
    assert.equal(calls, 4, 'exactly one trailing request; no idle polling resumes')
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('online'))
      root.render(createElement(Device, { revision: 3 }))
    })
    await act(async () => t.mock.timers.tick(200))
    assert.equal(calls, 5, 'visible, online and reloadCore share one new request')
    await act(async () => finish({ scope: 'display', owner: 'shared' }))
  } finally {
    await act(async () => root.unmount()); dom.window.close(); t.mock.timers.reset()
  }
})

test('unknown identity retries back off to five minutes and stop when disabled', async t => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const { useDeviceIdentity } = loadComponent('../../src/deviceIdentity.ts', {
    './api.ts': { api: { meStrict: async () => { calls++; throw Error('offline') } } },
  })
  function Device({ enabled = true }: { enabled?: boolean }) { useDeviceIdentity(enabled); return null }
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(createElement(Device)))
    let expected = 1
    for (const delay of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
      await act(async () => t.mock.timers.tick(delay - 1))
      assert.equal(calls, expected)
      await act(async () => t.mock.timers.tick(1))
      assert.equal(calls, ++expected)
    }
    await act(async () => root.render(createElement(Device, { enabled: false })))
    await act(async () => t.mock.timers.tick(10 * 60_000))
    assert.equal(calls, expected, 'disabled identity cancels retries')
  } finally {
    await act(async () => root.unmount()); dom.window.close(); t.mock.timers.reset()
  }
})
