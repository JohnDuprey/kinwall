import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement as h } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import * as activity from '../src/liveActivity.ts'
import * as native from '../src/native.ts'
import * as types from '../src/types.ts'
import * as trip from '../src/trip.ts'
import { readFileSync } from 'node:fs'

test('shopping bridge: only a loaded trip with items belonging to it has an activity', async () => {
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
    assert.equal(messages.length, ended + 1, 'starting an unticked trip starts once')
    assert.equal(last().type, 'activity')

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
      assert.equal(last().type, 'activity', 'unticking the whole cart keeps the trip activity')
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
    assert.equal(last().type, 'activity', 'a reopened unticked trip shows its next item')
    await render({ detail: detail([]) })
    assert.equal(last().type, 'activityEnd', 'a trip that runs empty clears the activity')
    await render({ detail: detail([item('Milk')]) })
    assert.equal(last().type, 'activity', 'adding an item brings the activity back')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})

test('shopping load failure uses the displayed list offline and a later success takes over', async () => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  const { useState, useEffect } = await import('react')
  // Exercise the pane's actual load closure without mounting its unrelated sheets and services.
  const source = readFileSync(new URL('../src/Lists.tsx', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('  const load = () => {', source.indexOf('function ListDetailPane')), source.indexOf('  // "Shopping at":', source.indexOf('function ListDetailPane')))
  const makeLoad = new Function('api', 'tripStore', 'ANY_STORE', 'shownList', 'listId', 'setLoadedStore', 'setDetail', 'setError', 'onLoaded', `${body}; return load`)
  const messages: any[] = []
  Object.assign(window, { webkit: { messageHandlers: { kinwall: { postMessage: (m: unknown) => messages.push(m) } } } })
  native.tellAppActivity('shopping', { listId: 'old-trip' })
  messages.length = 0 // model a shell with an activity left from a previous page
  const { useShoppingActivity } = loadComponent('../../src/shoppingLiveActivity.ts', {
    './liveActivity.ts': activity, './native.ts': native, './types.ts': types, './trip.ts': trip,
  })
  let store: string | null = null, shown = 'g', tick: (done: boolean) => void, fail: () => void, succeed: (d: any) => void
  const detail = (done = false) => ({ list: { id: 'g', name: 'Groceries', kind: 'shopping' },
    items: [{ id: 'Milk', title: 'Milk', done, store: 'Market', aisle: 'Dairy', places: [] }],
    suggestions: { aisles: [], stores: [], categories: [] }, aisleOrder: [] })
  function Pane({ revision = 0 }: { revision?: number }) {
    const [d, setDetail] = useState<any>(null)
    const [loadedStore, setLoadedStore] = useState<string | null | undefined>()
    const [, setError] = useState(false)
    const load = makeLoad({ getList: () => new Promise((resolve, reject) => { succeed = resolve; fail = () => reject(Error('offline')) }) },
      () => store, '*', { get current() { return shown } }, 'g', setLoadedStore, setDetail, setError, () => {})
    tick = done => setDetail((d: any) => ({ ...d, items: d.items.map((i: any) => ({ ...i, done })) }))
    useEffect(() => { load() }, [revision])
    useShoppingActivity({ listId: 'g', detail: d, store, loadedStore, checkout: null, reversed: false })
    return null
  }
  const root = createRoot(document.getElementById('root')!)
  const render = async (revision: number) => act(async () => root.render(h(Pane, { revision })))
  try {
    await render(0)
    await act(async () => fail())
    assert.equal(messages.length, 0, 'failed initial load must not send anything')
    await render(1)
    await act(async () => succeed(detail()))
    store = 'Market'
    await render(2)
    assert.equal(messages.length, 0, 'starting a trip waits while loading')
    await act(async () => fail())
    assert.equal(messages.at(-1)?.payload.store, 'Market', 'offline trip with unticked items starts after the load fails')
    await act(async () => tick(true))
    assert.equal(messages.at(-1)?.payload.store, 'Market', 'first offline tick updates the activity')
    const count = messages.length
    store = 'Corner store'
    await render(3)
    assert.equal(messages.length, count, 'store change waits while loading')
    await act(async () => fail())
    assert.equal(messages.at(-1)?.type, 'activityEnd', 'failed store change clears the previous store’s cart')
    store = 'Market'
    await render(4)
    await act(async () => fail())
    assert.equal(messages.at(-1)?.payload.store, 'Market')
    await act(async () => tick(false))
    assert.equal(messages.at(-1)?.type, 'activity', 'offline untick keeps the trip activity')
    await act(async () => tick(true))
    const beforeOnline = messages.length
    await render(5)
    assert.equal(messages.length, beforeOnline)
    await act(async () => succeed(detail(true)))
    assert.equal(messages.length, beforeOnline, 'matching online content takes over without flicker')
    await render(6)
    await act(async () => succeed(detail(false)))
    assert.equal(messages.at(-1)?.payload.left, 1, 'fresh online content takes over')
    await render(7)
    const beforeStale = messages.length
    shown = 'another-list'
    await act(async () => fail())
    assert.equal(messages.length, beforeStale, 'a failed load for another list is ignored')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})
