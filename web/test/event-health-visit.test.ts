import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// "Make it a health visit" lives in an event's edit sheet; the event sheet keeps only the linked
// visit's row, plus the option for events Kinwall can't change (they have no edit sheet).
const calendar = readFileSync(new URL('../src/Calendar.tsx', import.meta.url), 'utf8')
const trackers = readFileSync(new URL('../src/Trackers.tsx', import.meta.url), 'utf8')

test('the edit sheet offers to make a health visit, on parents\' devices with Health on, for a saved event', () => {
  assert.match(calendar, /event && parent && trackerKinds\(appSettings\)\.includes\('health'\) && <EventHealthVisit event=\{event\} show="make" \/>/)
  assert.match(calendar, /<EventEditSheet[\s\S]*?parent=\{parentDevice\}/)
})

test('the event sheet shows the linked visit, and the make option only for events with no edit sheet', () => {
  assert.match(calendar, /parent && trackerKinds\(settings\)\.includes\('health'\) && <EventHealthVisit event=\{event\} show=\{canEdit && !event\.readOnly \? 'visit' : 'both'\} \/>/)
})

test('the make option is a quiet text button, not a filled one', () => {
  assert.doesNotMatch(trackers, /btn btn-secondary trk-small-btn[^\n]*Make it a health visit/)
  assert.match(trackers, /className="link-btn"[^\n]*\{t\('🩺 Make it a health visit'\)\}/)
  assert.doesNotMatch(trackers, /tap "Make it a health visit"/)
})

test('typing in a sheet opened from the edit sheet does not count as changing the event', () => {
  const sheet = readFileSync(new URL('../src/Sheet.tsx', import.meta.url), 'utf8')
  assert.match(sheet, /const onInput = \(e: FormEvent<HTMLDivElement>\) => \{\n    if \(!e\.currentTarget\.contains\(e\.target as Node\)\) return\n    if \(dirty === 'auto' && !typed\) setTyped\(true\)/)
})
