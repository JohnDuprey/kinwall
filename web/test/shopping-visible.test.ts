import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { act, createElement as h } from 'react'
import { installDOM } from './helpers/render.ts'

const require = createRequire(new URL('../src/Lists.tsx', import.meta.url))
for (const scenario of ['clear', 'shop', 'pantry', 'delete', 'remaining', 'reset']) test(`real list pane: ${scenario} keeps visible items and Shop in sync`, async t => {
  const dom = installDOM()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const notices: string[] = []
  const shopping = scenario === 'shop' || scenario === 'pantry'
  if (shopping) { dom.window.localStorage.setItem('kinwall.trip.g', '*'); dom.window.location.hash = '#/lists/g/shop' }
  for (const key of ['location', 'history', 'localStorage']) Object.defineProperty(globalThis, key, { value: (dom.window as any)[key], configurable: true })
  const list: any = { id: 'g', name: 'Groceries', kind: scenario === 'reset' ? 'reusable' : 'shopping', catalog: 'groceries', memberIds: [], keepChecked: true, groupBy: 'none', sortBy: 'manual', itemCount: 1, openCount: 0 }
  let data: any = { list, items: [{ id: 'milk', listId: 'g', title: 'Milk', createdAt: '2030-01-01', updatedAt: '2030-01-01', sort: 0, done: true, priority: 'normal', store: null, aisle: null, memberId: null, places: [] }], groups: [], suggestions: { stores: [], categories: [], aisles: [] }, aisleOrder: [] }
  if (scenario === 'remaining') data.items.push({ ...data.items[0], id: 'bread', title: 'Bread', done: false })
  let revision = 0
  let stall = false // the refresh after a checkout never comes back
  const api = { getList: async () => { if (stall) await new Promise(() => {}); return structuredClone(data) }, clearListCompleted: async () => { data.items = []; stall = true }, resetList: async () => {}, queueDeleteListItem: async () => {} }
  const mocks: any = {
    './api.ts': { api }, './AppContext.tsx': { usePeople: () => ({ members: [], allMembers: [], toast: (s: string) => notices.push(s), refreshTick: revision, parentDevice: true, settings: { features: { notes: false } } }) },
    './useTaskConfetti.tsx': { useTaskConfetti: () => ({ prepare: () => () => {}, confetti: null }) },
    './useEventWindow.ts': { useEventWindow: () => ({ upcoming: [], byId: new Map() }) },
    './TaskApps.tsx': { useTaskLink: () => null }, './backStack.ts': { useBackClose() {} },
    './hashQuery.ts': { ...require('./hashQuery.ts'), useHashParam: () => [null, () => {}] },
    './Sheet.tsx': { __esModule: true, default: ({children, onClose}: any) => h('div', null, children, h('button', {onClick: onClose}, 'Close offer')) },
    './shoppingLiveActivity.ts': { useShoppingActivity() {} },
  }
  const source = readFileSync(new URL('../src/Lists.tsx', import.meta.url), 'utf8')
  const code = ts.transpileModule(source + '\nexport { ListDetailPane }', { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023 } }).outputText
  const exports: any = {}
  const dummy = new Proxy({ __esModule: true, default: () => null }, { get: (o: any, k) => k in o ? o[k] : () => null })
  new Function('require', 'exports', code)((id: string) => mocks[id] ?? (id.endsWith('.tsx') || id === './Face' ? dummy : require(id)), exports)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root')!)
  const props = { listId: 'g', lists: scenario === 'pantry' ? [list, { id: 'p', kind: 'todo', purpose: 'pantry', name: 'Kitchen' }] : [list], isPhone: true, onLoaded() {} }
  const render = () => act(async () => root.render(h(exports.ListDetailPane, { ...props, shopMode: shopping && location.hash.endsWith('/shop') })))
  const onHash = () => { root.render(h(exports.ListDetailPane, { ...props, shopMode: shopping && location.hash.endsWith('/shop') })) }
  window.addEventListener('hashchange', onHash)
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.includes(text))!
  try {
    await render()
    const swipe = async () => act(async () => {
      const row = document.querySelector('.swipe-row')!
      Object.defineProperty(row, 'clientWidth', { value: 300 })
      for (const [type, x] of [['pointerdown',300],['pointermove',50],['pointerup',0]] as const) {
        const event = new Event(type, { bubbles: true }); Object.assign(event, {pointerType:'touch',pointerId:1,clientX:x,clientY:30}); row.dispatchEvent(event)
      }
    })
    const clear = async () => {
      if (scenario === 'delete') await swipe()
      else await act(async () => button(shopping ? 'Done shopping' : scenario === 'reset' ? 'Reset' : 'Clear checked').click())
      if (shopping) { await act(async () => { window.dispatchEvent(new Event('hashchange')) }) }
    }
    await clear()
    assert.ok(!notices.includes('Add something to shop for first'), 'checkout is not a rejected link')
    if (scenario === 'reset') { assert.ok(document.body.textContent?.includes('Milk')); return }
    assert.equal(button('Shop').disabled, scenario !== 'remaining')
    if (scenario === 'pantry') {
      assert.ok(button('Close offer'), 'pantry offer is open while Shop is disabled')
      await act(async () => button('Close offer').click())
    }
    if (scenario === 'clear') {
      for (const hash of ['#/lists/g/shop', '#/lists/g/shop?store=Market']) {
        location.hash = hash
        await act(async () => root.render(h(exports.ListDetailPane, { ...props, shopMode: true })))
        assert.equal(localStorage.getItem('kinwall.trip.g'), null)
        assert.ok(notices.includes('Add something to shop for first'))
        await render()
      }
    }
    await act(async () => button('Undo').click())
    if (shopping) { await act(async () => window.dispatchEvent(new Event('hashchange'))); assert.ok(document.querySelector('.shop-mode')) }
    else assert.equal(button('Shop').disabled, false)
    await clear()
    if (scenario === 'pantry') await act(async () => button('Close offer').click())
    await act(async () => t.mock.timers.tick(5100))
    // A slow post-checkout read must not resurrect confirmed removed items.
    if (scenario !== 'remaining') { assert.ok(!document.querySelector('.list-item-title')); assert.equal(button('Shop').disabled, true) }
    if (scenario === 'clear') { stall = false; data.items = [{ id: 'new', title: 'Apples', listId: 'g', done: false, priority: 'normal', places: [] }]; revision++; await render(); assert.equal(button('Shop').disabled, false) }
  } finally { window.removeEventListener('hashchange', onHash); await act(async () => root.unmount()); t.mock.timers.reset(); dom.window.close() }
})
