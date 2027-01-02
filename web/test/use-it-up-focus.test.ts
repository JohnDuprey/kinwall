import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act, createElement as h } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import { editsText, unsavedChanges, unsavedSheets } from '../src/sheetHistory.ts'
import * as strip from '../src/pantry-strip.ts'

for (const action of ['Used it up', 'Threw it out']) for (const view of ['Ideas', 'Meals row', 'Meals row with earlier food']) test(
  `pantry ${action} keeps keyboard focus ${view} after refresh`, async () => {
  const fromIdeas = view === 'Ideas'
  const earlier = view === 'Meals row with earlier food'
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  const i18n = { t: (s: string, fields = {}) => s.replace(/\{(\w+)\}/g, (_, key) => fields[key]), tn: (n: number, one: string, many: string) => (n === 1 ? one : many).replace('{n}', String(n)) }
  const Sheet = loadComponent('../../src/Sheet.tsx', {
    './icons.tsx': { XIcon: () => null }, './a11y.tsx': { reducedMotion: () => true },
    './keyboard.ts': { useKeyboard: () => ({ up: false }) },
    './sheetHistory.ts': { editsText, unsavedChanges, unsavedSheets, sheetHistory: { opened() {}, closed(_id, gone) { queueMicrotask(gone) }, keep() {} } },
    './dialog.tsx': { useDialogMaybe: () => null }, './backStack.ts': { useBackClose() {} }, './i18n.ts': i18n,
  }).default
  Object.defineProperty(globalThis, 'ResizeObserver', { value: class { observe() {} disconnect() {} }, configurable: true })
  const food = { id: 'oats', listId: 'pantry', title: 'Oats', status: 'soon' }
  const recipes = fromIdeas ? {
    suggestions: [{ recipe: { id: 'oats', name: 'Overnight oats' }, uses: [food], missing: [] }],
    similar: [{ recipe: { id: 'porridge', name: 'Porridge' }, ingredient: 'Oats', item: food }],
  } : { suggestions: [] }
  let available = true
  let undoCount = 0
  const UseItUp = loadComponent('../../src/UseItUp.tsx', {
    './AppContext.tsx': { useApp: () => ({ parentDevice: true, toast() {} }) },
    './Sheet.tsx': { __esModule: true, default: Sheet }, './pantry-strip.ts': strip, './i18n.ts': i18n,
    './PantryReview.tsx': { PantryFoodLabel: () => 'Oats' },
    './pantry-meal-flow.ts': { canActOnPantryFood: () => true, canPlanPantryFood: () => false },
    './pantry.ts': { expiryShort: () => 'tomorrow' },
    './api.ts': { api: {
      getPantrySuggestions: async () => ({
        expiring: [...(earlier && undoCount ? [{ ...food, id: 'spinach', title: 'Spinach' }] : []), ...(available ? [food] : [])],
        ...(available ? recipes : { suggestions: [] }),
      }),
      updateListItem: async (_list, _id, { pantryAction }) => {
        available = pantryAction.action === 'undo'
        if (available) undoCount++
        return available ? {} : { pantryUndoId: 'undo' }
      },
    } },
  }).default
  const root = createRoot(document.getElementById('root')!)
  const press = async (label: string | RegExp) => act(async () => {
    const button = [...document.querySelectorAll('button')].findLast(b => typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''))
    assert.ok(button, String(label))
    button.focus()
    button.click()
  })
  try {
    await act(async () => root.render(h(UseItUp, { recipes: [], admin: true, reload: 0, poll: 0 })))
    await press(/^(⏳ )?Oats \(tomorrow\)$/)
    if (!fromIdeas) {
      await press(action)
      assert.equal(document.activeElement?.textContent, 'Undo')
      // Simulate the button click that the browser generates on Enter.
      await act(async () => (document.activeElement as HTMLButtonElement).click())
      assert.equal(undoCount, 1)
      const label = earlier ? 'Ideas' : 'Oats (tomorrow)'
      const target = [...document.querySelectorAll('.use-it-up-strip button')].find(button => button.textContent?.trim().endsWith(label))
      assert.ok(target, label)
      assert.ok(document.activeElement === target, `Restores focus to ${label}`)
      return
    }
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1, 'the strip opens the food directly')
    await act(async () => document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(document.querySelector('[role="dialog"]'), null)
    await press('Ideas (2)')
    assert.match(document.querySelector('.use-it-up-summary')?.textContent ?? '', /^1 to use soon$/)
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? '', /Overnight oats.*Similar foodPorridge/)
    await press(/^(⏳ )?Oats \(tomorrow\)$/)
    await press(action)
    assert.equal(document.activeElement?.textContent, 'Undo')
    // jsdom does not synthesize native button activation for Enter.
    await act(async () => (document.activeElement as HTMLButtonElement).click())
    assert.equal(undoCount, 1)
    await act(async () => document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(document.querySelector('[role="dialog"]'), null)
    await press('Ideas (2)')
    await press(/^(⏳ )?Oats \(tomorrow\)$/)
    await press(action)
    await act(async () => document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(document.querySelector('[role="dialog"]'), null)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})
