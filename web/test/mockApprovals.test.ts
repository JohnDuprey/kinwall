// node --test test/ (npm test). The demo's chore approvals behave like the server's (mock.ts): a waiting
// tick earns nothing until a grown-up approves it, and "Not yet" takes it away with no points.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const store = new Map<string, string>()
;(globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
const { mock } = await import('../src/mock.ts')
const { dateKey } = await import('../src/date.ts')
const balance = async (id: string) => (await mock.getMembers()).find(m => m.id === id)!.balance
const today = dateKey(new Date())

test('the demo opens with a chore waiting, and approving it pays its points once', async () => {
  const waiting = await mock.getPendingApprovals()
  const dog = waiting.find(p => p.choreId === 'ch2')
  assert.ok(dog, 'Feed the dog waits for an OK')
  assert.deepEqual([dog.memberId, dog.date, dog.points], ['m3', today, 5])
  assert.equal((await mock.getChoresDay(today)).find(c => c.id === 'ch2')?.pending, true)
  const maya = await balance('m3')
  assert.deepEqual(await mock.approveChore('ch2', today), { ok: true, points: 5 })
  assert.equal(await balance('m3'), maya + 5)
  assert.equal((await mock.getPendingApprovals()).some(p => p.choreId === 'ch2'), false)
  assert.equal((await mock.getChoresDay(today)).find(c => c.id === 'ch2')?.completed, true)
  await assert.rejects(mock.approveChore('ch2', today), /nothing waiting/) // a second tap pays nothing
  assert.equal(await balance('m3'), maya + 5)
})

test('Not yet unticks a waiting chore with no points and keeps the note', async () => {
  await mock.updateChore('ch4', { needsApproval: true }) // Water plants, an Anyone chore, 5 points
  store.set('kinwall.demoKid', 'm4')
  await mock.completeChore('ch4', today, 'm4')
  store.delete('kinwall.demoKid')
  const leo = await balance('m4')
  assert.equal((await mock.getPendingApprovals()).some(p => p.choreId === 'ch4'), true)
  assert.deepEqual(await mock.rejectChore('ch4', today, 'The ferns too, please'), { ok: true })
  assert.equal(await balance('m4'), leo)
  const day = (await mock.getChoresDay(today)).find(c => c.id === 'ch4')
  assert.deepEqual([day?.completed, day?.pending, day?.rejection?.note], [false, false, 'The ferns too, please'])
  await assert.rejects(mock.rejectChore('ch4', today), /nothing waiting/)
})
