import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routineDemoStep } from '../src/routineDemo.ts'

test('the demo walkthrough goes approve, then choose apps as the parent, then back to the child', () => {
  assert.equal(routineDemoStep(null), 'approve')
  assert.equal(routineDemoStep({ demo: true, authorized: false }), 'approve')
  assert.equal(routineDemoStep({ demo: true, authorized: true }), 'choose')
  assert.equal(routineDemoStep({ demo: true, authorized: true, hasAppChoices: true }), 'child')
})

test('a declined Apple prompt still walks through the sample preview', () => {
  assert.equal(routineDemoStep({ demo: true, authorized: false, preview: true }), 'choose')
  assert.equal(routineDemoStep({ demo: true, authorized: false, preview: true, hasAppChoices: true }), 'child')
})

test('the demo routine has the server’s shape, so the app can enforce it (start and day schedules included)', async () => {
  const { mockRoutine } = await import('../src/mock-routine.ts')
  const state = await mockRoutine('m3')
  assert.equal(state.start, '00:00')
  assert.deepEqual(state.daySchedules, Array(7).fill(null))
  assert.ok(state.cutoff && state.date && state.timezone && state.validUntil && state.checkedAt)
})

// This device's reports, as in the app's WebView (localStorage survives a relaunch; sessionStorage doesn't).
const storage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)) }, removeItem: (k: string) => { m.delete(k) }, clear: () => m.clear() } }
Object.assign(globalThis, { localStorage: storage(), sessionStorage: storage() })

test('saved app choices and the device’s own state show in Settings, though the demo has no server', async () => {
  const { demoReport, clearDemoRoutine } = await import('../src/routineDemo.ts')
  const { mockRoutineDevices } = await import('../src/mock-routine.ts')
  clearDemoRoutine()
  assert.equal((await mockRoutineDevices('m3')).selection, null)
  demoReport('m3', { demo: true, authorized: true, hasAppChoices: false, locked: false })
  demoReport('m3', { demo: true, authorized: true, selectionSaved: true, hasAppChoices: true, locked: true, selectedApps: 2, selectedCategories: 1, allowedApps: 1 })
  const saved = await mockRoutineDevices('m3')
  assert.deepEqual([saved.selection?.revision, saved.selection?.selectedApps, saved.selection?.selectedCategories], [1, 2, 1])
  assert.deepEqual([saved.devices[0]!.authorized, saved.devices[0]!.locked, saved.devices[0]!.appliedRevision], [true, true, 1], 'no longer “Waiting for app choices”')
  demoReport('m3', { demo: true, authorized: true, hasAppChoices: true, locked: false })
  assert.equal((await mockRoutineDevices('m3')).devices[0]!.locked, false, 'follows what the device reports')
  assert.equal((await mockRoutineDevices('m4')).selection, null, 'per child')
})

test('the device losing its choices (a relaunch) clears them, and Leave demo clears everything', async () => {
  const { demoReport, demoReports, clearDemoRoutine, demoChild, setDemoChild } = await import('../src/routineDemo.ts')
  clearDemoRoutine()
  demoReport('m3', { demo: true, authorized: true, selectionSaved: true, hasAppChoices: true })
  demoReport('m3', { demo: true, authorized: true, hasAppChoices: false })
  assert.equal(demoReports().m3!.selection, null)
  demoReport('m3', { demo: true, authorized: true, selectionSaved: true, hasAppChoices: true })
  demoReport('m3', { demo: true, error: 'Apple said no' })
  assert.equal(demoReports().m3!.selection?.revision, 1, 'an error report changes nothing')
  setDemoChild('m3')
  clearDemoRoutine()
  assert.deepEqual([demoReports(), demoChild()], [{}, null])
})

test('the sample app preview shows only when Apple’s picker isn’t in use (not approved yet, or declined)', async () => {
  const { demoReport, demoUsesApple, clearDemoRoutine } = await import('../src/routineDemo.ts')
  clearDemoRoutine()
  assert.equal(demoUsesApple('m3', null), false, 'browser demo or not approved yet')
  assert.equal(demoUsesApple('m3', { demo: true, authorized: false, preview: true }), false, 'declined: the fallback keeps the samples')
  assert.equal(demoUsesApple('m3', { demo: true, authorized: true, preview: false }), true)
  demoReport('m3', { demo: true, authorized: true, preview: false, hasAppChoices: true })
  assert.equal(demoUsesApple('m3', null), true, 'still hidden while the device is busy answering')
  assert.equal(demoUsesApple('m4', { demo: true, authorized: true, preview: true }), false, 'other sample children use the sample sheet')
})

test('as Maya’s own device, the demo routine pauses until her chores are done, and parent approvals unlock it', async () => {
  const { setDemoChild } = await import('../src/routineDemo.ts')
  const { mock } = await import('../src/mock.ts')
  const { mockRoutine, mockEndFreeTime } = await import('../src/mock-routine.ts')
  const bonus = await mockRoutine('m3')
  for (const g of bonus.bonus!.grants) if (Date.parse(g.endsAt) > Date.now()) await mockEndFreeTime('m3', g.id)
  setDemoChild('m3')
  const child = await mockRoutine('m3')
  assert.equal(child.locked, true, 'See it as Maya: paused')
  for (const c of child.remaining) if (!c.pending) await mock.completeChore(c.id, child.date, 'm3')
  setDemoChild(null)
  const waiting = await mockRoutine('m3')
  for (const c of waiting.remaining) await mock.approveChore(c.id, waiting.date).catch(() => mock.completeChore(c.id, waiting.date, 'm3'))
  setDemoChild('m3')
  assert.equal((await mockRoutine('m3')).locked, false, 'finished chores unlock')
  setDemoChild(null)
})
