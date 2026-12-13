import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routineFormPolicy } from '../src/routineForm.ts'
const fields = () => { const f = new FormData(); for (const [key, value] of Object.entries({ enabled: 'true', start: '07:30', cutoff: '20:00', appMode: 'all', allowedWebDomains: 'https://clever.com, student.freckle.com', allowedWebsitesOnly: 'true', scheduleMode: 'daily', choreRequirement: 'selected' })) f.set(key, value); f.append('schoolLinkDomains', 'clever.com'); return f }
test('autosave reads the complete child policy and normalizes allowed hosts', () => {
  assert.deepEqual(routineFormPolicy(fields()), { enabled: true, start: '07:30', cutoff: '20:00', appMode: 'all', allowedWebsitesOnly: true, allowedWebDomains: ['clever.com', 'student.freckle.com'], schoolLinkDomains: ['clever.com'], daySchedules: Array(7).fill(null), requiredChoreIds: [], requiredOneTimeChoreNames: [] })
})
test('one-time name requirements survive unrelated autosaves and can be unchecked', () => {
  const f = fields(); f.append('requiredOneTimeChoreNames', 'Clean your room')
  assert.deepEqual(routineFormPolicy(f).requiredOneTimeChoreNames, ['Clean your room'])
  f.delete('requiredOneTimeChoreNames')
  assert.deepEqual(routineFormPolicy(f).requiredOneTimeChoreNames, [])
})
test('partial times and website edits remain drafts instead of saving invalid policies', () => {
  const f = fields(); f.set('start', ''); assert.throws(() => routineFormPolicy(f), /Finish entering/)
  f.set('start', '21:00'); assert.throws(() => routineFormPolicy(f), /start before/)
  f.set('start', '07:30'); f.set('allowedWebDomains', 'clever.'); assert.throws(() => routineFormPolicy(f), /valid website/)
  f.set('allowedWebDomains', ''); assert.throws(() => routineFormPolicy(f), /at least one/)
})
test('bonus Free time fields save only when the form shows them; blank means the default', () => {
  const f = fields()
  assert.equal('bonusLatest' in routineFormPolicy(f), false)
  f.set('bonusLatest', ''); f.set('bonusDailyCap', '')
  assert.deepEqual((({ bonusLatest, bonusBeforeChores, bonusDailyCapMinutes }) => ({ bonusLatest, bonusBeforeChores, bonusDailyCapMinutes }))(routineFormPolicy(f)), { bonusLatest: null, bonusBeforeChores: false, bonusDailyCapMinutes: null })
  f.set('bonusLatest', '21:00'); f.set('bonusBeforeChores', 'on'); f.set('bonusDailyCap', '45')
  assert.deepEqual((({ bonusLatest, bonusBeforeChores, bonusDailyCapMinutes }) => ({ bonusLatest, bonusBeforeChores, bonusDailyCapMinutes }))(routineFormPolicy(f)), { bonusLatest: '21:00', bonusBeforeChores: true, bonusDailyCapMinutes: 45 })
  f.set('bonusDailyCap', '2'); assert.throws(() => routineFormPolicy(f), /daily limit/)
})
