import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement as h } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import * as activity from '../src/liveActivity.ts'
import * as native from '../src/native.ts'
import * as types from '../src/types.ts'
import * as trip from '../src/trip.ts'

test('shopping bridge: only a loaded trip with items in its cart has an activity', async () => {
  const dom = installDOM()
  const messages: any[] = []
  Object.assign(window, { webkit: { messageHandlers: { kinwall: { postMessage: (m: unknown) => messages.push(m) } } } })
  const { useShoppingActivity } = loadComponent('../../src/shoppingLiveActivity.ts', {
    './liveActivity.ts': activity, './native.ts': native, './types.ts': types, './trip.ts': trip,
  })
  const { createRoot } = await import('react-dom/client')
  let root = createRoot(document.getElementById('root')!)
  const item = (id: string, done = false, store: string | null = 'Supercenter') => ({ id, title: id, done, store, aisle: 'Dairy', places: [] })
  const detail = (items: any[], alsoAtStore: any[] = []) => ({ list: { id: 'g', name: 'Groceries', kind: 'shopping' }, items, alsoAtStore,
    suggestions: { aisles: [], stores: [], categories: [] }, aisleOrder: [] })
  let props: any = { listId: 'g', detail: null, store: 'Supercenter', loadedStore: undefined, checkout: null, reversed: false }
  function Pane() { useShoppingActivity(props); return null }
  const render = async (patch: any) => { props = { ...props, ...patch }; await act(async () => root.render(h(Pane))) }
  const last = () => messages.at(-1)
  try {
    await render({})
    assert.deepEqual(messages, [], 'a restored trip sends nothing before its list loads')
    await render({ detail: detail([]), loadedStore: 'Supercenter' })
    assert.deepEqual(last(), { type: 'activityEnd', kind: 'shopping' }, 'empty list clears a stale activity after reload')
    const ended = messages.length
    await render({ detail: detail([item('Milk')]) })
    await render({ detail: detail([item('Milk')]) })
    assert.equal(messages.length, ended, 'starting an unticked trip does not start or repeatedly end an activity')

    for (const source of ['tap', 'barcode scan', 'another device', 'watch']) {
      // Taps/scans arrive through the optimistic detail; remote/watch ticks through a refreshed detail.
      await render({ detail: detail([item('Milk', true), item('Bread')]) })
      assert.equal(last().type, 'activity', source)
      assert.deepEqual(last().payload, { list: 'Groceries', listId: 'g', store: 'Supercenter', left: 1,
        next: { id: 'Bread', title: 'Bread', aisle: 'Dairy' }, upcoming: [{ id: 'Bread', title: 'Bread', aisle: 'Dairy' }] })
      const started = messages.length
      await render({ detail: detail([item('Milk', true), item('Bread')]) })
      assert.equal(messages.length, started, 'unchanged refresh does not flicker')
      await render({ detail: detail([item('Milk'), item('Bread')]) })
      assert.equal(last().type, 'activityEnd', 'unticking the whole cart ends it')
    }
    await render({ detail: detail([item('Milk', true)]) })
    assert.equal(last().payload.left, 0, 'all ticked stays active')
    assert.equal(last().payload.next, null)
    await render({ store: null, checkout: { ids: ['Milk'], reset: false } })
    assert.equal(last().type, 'activityEnd', 'Done shopping ends it immediately')
    await render({ store: 'Supercenter', checkout: null })
    assert.equal(last().type, 'activity', 'Undo checkout restores it')
    await render({ store: null })
    assert.equal(last().type, 'activityEnd', 'End ends it')
    await render({ store: 'Supercenter' })
    assert.equal(last().type, 'activity', 'Undo End restores it')

    const beforeStore = messages.length
    await render({ store: 'Corner store' })
    assert.equal(messages.length, beforeStore, 'changing store waits for that store’s combined list')
    await render({ loadedStore: 'Corner store', detail: detail([item('Milk', true)]) })
    assert.equal(last().type, 'activityEnd', 'ticks for another store do not count')
    await render({ detail: detail([item('Bread', false, 'Corner store')], [{ ...item('Batteries', true, 'Corner store'), listId: 's' }]) })
    assert.equal(last().type, 'activity', 'a tick on the other list starts the combined trip')
    await render({ detail: detail([item('Bread', true, 'Corner store')], [{ ...item('Batteries', false, 'Corner store'), listId: 's' }]) })
    assert.equal(last().payload.next.listId, 's', 'combined trip keeps the other list’s action target')
    await render({ store: '*', loadedStore: '*', detail: detail([item('Milk', true, null), item('Bread')]) })
    assert.equal(last().payload.store, 'Any store')

    await act(async () => root.unmount())
    root = createRoot(document.getElementById('root')!)
    await render({ detail: null, loadedStore: undefined })
    assert.equal(last().type, 'activity', 'reopening waits without briefly ending an existing activity')
    await render({ detail: detail([item('Milk')]), loadedStore: '*' })
    assert.equal(last().type, 'activityEnd', 'a reopened unticked trip clears the old activity without starting one')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})
