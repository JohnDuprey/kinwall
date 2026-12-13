import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freeTimeBlocker } from '../src/freeTime.ts'
import type { RoutineState } from '../src/routineMode.ts'

const base = { enabled: true, cutoff: '19:30', allowedWebsitesOnly: false, allowedWebDomains: [], date: '2026-10-22', timezone: 'UTC', locked: false, reason: 'ready', total: 1, remaining: [], validUntil: '2026-10-22T19:30:00Z', checkedAt: '2026-10-22T19:00:00Z' } satisfies RoutineState
const bonus = { active: false, until: null, grantedMinutesToday: 0, bankedMinutes: 30, usableNow: false, nextMinutes: 30, capRemaining: 60, latest: '2026-10-22T20:30:00Z', grants: [] }
test('saved Free time says why it has to wait', () => {
  assert.equal(freeTimeBlocker({ ...base, bonus: { ...bonus, usableNow: true } }), null)
  assert.equal(freeTimeBlocker({ ...base, bonus: { ...bonus, bankedMinutes: 0 } }), null)
  assert.match(freeTimeBlocker({ ...base, enabled: false, bonus })!, /off/)
  assert.match(freeTimeBlocker({ ...base, remaining: [{ id: 'c', title: 'Read', completed: false, pending: false }], bonus })!, /chores first/)
  assert.match(freeTimeBlocker({ ...base, bonus: { ...bonus, capRemaining: 15 } })!, /all the extra/)
  assert.match(freeTimeBlocker({ ...base, checkedAt: '2026-10-22T20:25:00Z', bonus: { ...bonus, nextMinutes: 60, bankedMinutes: 60 } })!, /all 60 minutes/)
  assert.match(freeTimeBlocker({ ...base, checkedAt: '2026-10-22T21:00:00Z', bonus })!, /too late/)
})
