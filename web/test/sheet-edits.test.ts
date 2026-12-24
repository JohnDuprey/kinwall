import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement as h, useState } from 'react'
import { installDOM, loadComponent } from './helpers/render.ts'
import { editsText, unsavedChanges, unsavedSheets } from '../src/sheetHistory.ts'

function loadSheet() {
  return loadComponent('../../src/Sheet.tsx', {
    './icons.tsx': { XIcon: () => null }, './a11y.tsx': { reducedMotion: () => true },
    './keyboard.ts': { useKeyboard: () => ({ up: false }) },
    './sheetHistory.ts': { editsText, unsavedChanges, unsavedSheets, sheetHistory: { opened() {}, closed() {}, keep() {} } },
    './dialog.tsx': { useDialogMaybe: () => null }, './backStack.ts': { useBackClose() {} },
    './i18n.ts': { t: (s: string) => s },
  }).default
}

test('sheet idle holds follow current text, successful saves and nested sheets', async () => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  const Sheet = loadSheet()
  const root = createRoot(document.getElementById('root')!)
  let setNested: (v: boolean) => void, setShown: (v: boolean) => void, setValue: (v: string) => void
  function Fixture() {
    const [nested, nestedSet] = useState(false); setNested = nestedSet
    const [shown, shownSet] = useState(true); setShown = shownSet
    const [value, valueSet] = useState('Saved note'); setValue = valueSet
    return h(Sheet, { title: 'Event', dirty: 'auto', onClose() {} },
      shown && h('textarea', { value, onChange: (e: any) => valueSet(e.target.value) }),
      nested && h(Sheet, { title: 'Health visit', onClose() {} }, h('textarea', { defaultValue: '' })))
  }
  const input = async (field: HTMLTextAreaElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  try {
    await act(async () => root.render(h(Fixture)))
    assert.equal(unsavedSheets.size, 0, 'untouched saved text')
    await act(async () => setValue('Loaded note'))
    assert.equal(unsavedSheets.size, 0, 'asynchronous defaults are not typing')
    await input(document.querySelector('textarea')!, 'Changed note')
    assert.equal(unsavedSheets.size, 1, 'unsaved text holds')
    await input(document.querySelector('textarea')!, 'Loaded note')
    assert.equal(unsavedSheets.size, 0, 'returning to the starting value releases idle')
    await act(async () => setValue(''))
    await input(document.querySelector('textarea')!, 'A new note')
    assert.equal(unsavedSheets.size, 1)
    // Failed saves leave the draft mounted, unchanged.
    await act(async () => root.render(h(Fixture)))
    assert.equal(unsavedSheets.size, 1, 'a failed save keeps the draft')
    await act(async () => setShown(false))
    assert.equal(unsavedSheets.size, 0, 'successful posting removes the editor')
    await act(async () => setNested(true))
    await input(document.querySelector('textarea')!, 'Visit note')
    assert.equal(unsavedSheets.size, 1, 'only the nested sheet holds')
    await act(async () => setNested(false))
    assert.equal(unsavedSheets.size, 0, 'the event stays untouched after the nested sheet closes')
  } finally {
    await act(async () => root.unmount())
    unsavedSheets.clear(); dom.window.close()
  }
})

test('a list item note holds after a failed post and releases after a successful post or clearing', async () => {
  const dom = installDOM()
  const { createRoot } = await import('react-dom/client')
  const Sheet = loadSheet()
  let fail = true
  const notes: any[] = []
  const NotesThread = loadComponent('../../src/NotesThread.tsx', {
    './AppContext.tsx': { usePeople: () => ({ members: [], meMemberId: 'maya', parentDevice: false, refreshTick: 0, toast() {} }) },
    './api.ts': { ApiError: class extends Error {}, api: {
      getNotes: async () => notes,
      addNote: async (_target: string, body: string) => {
        if (fail) throw Error('QA failed save')
        notes.push({ id: 'note', body, memberId: 'maya', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      },
    } },
    './color.ts': { readableOn: (s: string) => s }, './a11y.tsx': { announce() {} },
    './dialog.tsx': { useDialog: () => ({}) }, './Face': { Face: () => null, ChipFace: () => null },
    './i18n.ts': { t: (s: string) => s, intlLocale: () => 'en-US', formatDate: () => '', MONTH_DAY: {} },
  }).default
  const root = createRoot(document.getElementById('root')!)
  const click = async (text: string) => act(async () => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === text)
    assert.ok(button, text); button.click()
  })
  const type = async (value: string) => act(async () => {
    const field = document.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  try {
    await act(async () => root.render(h(Sheet, { title: 'Item', onClose() {} }, h(NotesThread, { target: 'item:qa' }))))
    await click('+ Add note'); await type('Give Biscuit fresh water')
    assert.equal(unsavedSheets.size, 1)
    await click('Post')
    assert.equal(document.querySelector('textarea')!.value, 'Give Biscuit fresh water')
    assert.equal(unsavedSheets.size, 1, 'failed saves retain the hold')
    fail = false
    await click('Post')
    assert.equal(document.querySelector('textarea'), null)
    assert.equal(unsavedSheets.size, 0, 'a successful post releases idle in the still-open item sheet')
    await click('+ Add note'); await type('Another note'); await type('')
    assert.equal(unsavedSheets.size, 0, 'clearing the draft releases idle')
  } finally {
    await act(async () => root.unmount())
    unsavedSheets.clear(); dom.window.close()
  }
})
