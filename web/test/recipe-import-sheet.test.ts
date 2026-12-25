import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement as h } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import { httpsHref, importSources, previewIngredients, recipeTime, servingsLabel, urlHost } from '../src/meal-date.ts'

const recipe = (name: string) => ({ name, description: null, imageUrl: null, sourceUrl: 'https://another.kinwall.family/r/soup', servings: 4, prepMinutes: null, totalMinutes: null,
  ingredients: [{ text: '2 cups beans', name: 'beans', quantity: 2, unit: 'cups' }], steps: [{ text: 'Simmer.', bullets: [] }], kind: 'meal' as const })

function loadSheet(preview: unknown, importRecipe: () => Promise<unknown>) {
  return loadComponent('../../src/RecipeImportSheet.tsx', {
    './api.ts': { api: { previewRecipeUrl: async () => preview, importRecipe, getRecipe: async () => ({ name: 'x' }) } },
    './AppContext.tsx': { useApp: () => ({ toast() {} }) },
    // A long sheet: the actions sit after the body like the pinned footer.
    './Sheet.tsx': { __esModule: true, default: ({ title, children, actions }: any) => h('div', { className: 'sheet' }, h('h2', null, title), h('div', { className: 'sheet-body' }, children), h('div', { className: 'sheet-actions' }, actions)) },
    './RecipeTags.tsx': { RecipeTagField: () => null }, './RecipeTypes.tsx': { RecipeTypeField: () => null },
    './RecipeSheet.tsx': { IngredientList: () => null, StepCards: () => null },
    './meal-date.ts': { httpsHref, importSources, previewIngredients, recipeTime, servingsLabel, urlHost },
    './photos.ts': { safeImageSrc: (s: string) => s },
    './i18n.ts': { t: (s: string, v?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k])) },
  }).default
}

async function open(preview: unknown, importRecipe: () => Promise<unknown>) {
  const dom = installDOM()
  const scrolled: Element[] = []
  dom.window.HTMLElement.prototype.scrollIntoView = function (this: Element) { scrolled.push(this) }
  const { createRoot } = await import('react-dom/client')
  const Sheet = loadSheet(preview, importRecipe)
  const root = createRoot(document.getElementById('root')!)
  await act(async () => root.render(h(Sheet, { url: 'https://another.kinwall.family/r/soup', admin: true, library: [], onTagChanged() {}, onClose() {}, onSaved() {} })))
  const save = () => act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.sheet-actions button')].find(b => b.textContent === 'Save to my Kinwall')!.click() })
  return { dom, root, scrolled, save }
}

test('import sheet: a failed save scrolls its error into view, wherever the person is in a long recipe', async () => {
  const { dom, root, scrolled, save } = await open({ recipe: recipe('Black bean soup'), warnings: [] }, async () => { throw new Error('Kinwall is offline. Try again.') })
  try {
    await save()
    const error = document.querySelector('.sheet-body [role="alert"]')!
    assert.equal(error.textContent, 'Kinwall is offline. Try again.')
    assert.deepEqual(scrolled, [error])
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('import sheet: saving without a name opens Edit details and moves focus to the name, with its own error', async () => {
  const { dom, root, scrolled, save } = await open({ recipe: recipe('Black bean soup'), warnings: [] }, async () => { throw new Error('should not save') })
  try {
    const details = document.querySelector('details')!
    assert.equal(details.open, false, 'starts folded')
    const name = document.querySelector<HTMLInputElement>('input[type="text"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(name, '  ')
      name.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await save()
    assert.equal(details.open, true)
    assert.equal(document.activeElement, name)
    assert.equal(name.getAttribute('aria-invalid'), 'true')
    assert.equal(document.getElementById(name.getAttribute('aria-describedby')!)?.textContent, 'Give the recipe a name.')
    assert.deepEqual(scrolled, [], 'no general error to scroll to')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})
