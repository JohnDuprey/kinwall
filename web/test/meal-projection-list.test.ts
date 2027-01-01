import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act, createElement as h } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'

test('the grocery preview names a single list with no emoji', async () => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  const Preview = loadComponent('../../src/MealProjection.tsx', {
    './listSections.ts': { listType: () => 'groceries' },
    './a11y.tsx': {}, './PickField.tsx': {}, './meal-date.ts': {}, './RecipeSheet.tsx': {}, './meal-types.ts': {},
    './AppContext.tsx': { useApp: () => ({ refreshTick: 0 }) },
    './Sheet.tsx': { __esModule: true, default: ({ children }) => h('section', null, children) },
    './api.ts': { api: {
      getLists: async () => [{ id: 'groceries', name: 'Groceries', emoji: null }],
      getMealProjection: async () => ({ items: [] }),
    } },
    './i18n.ts': { t: (s: string, fields = {}) => s.replace(/\{(\w+)\}/g, (_, key) => fields[key] ?? `{${key}}`) },
  }).default
  const root = createRoot(document.getElementById('root')!)
  try {
    await act(async () => root.render(h(Preview, { from: '2027-01-01', to: '2027-01-01', admin: false })))
    const heading = [...document.querySelectorAll('.field-hint')].find(el => el.textContent?.startsWith('Adding to'))
    assert.equal(heading?.textContent, 'Adding to Groceries.')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})
