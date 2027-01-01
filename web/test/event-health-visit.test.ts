import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// "Make it a health visit" lives in an event's edit sheet; the event sheet keeps only the linked
// visit's row, plus the option for events Kinwall can't change (they have no edit sheet).
const calendar = readFileSync(new URL('../src/Calendar.tsx', import.meta.url), 'utf8')
const trackers = readFileSync(new URL('../src/Trackers.tsx', import.meta.url), 'utf8')

test('the edit sheet offers to make a health visit, on parents\' devices with Health on, for a saved event', () => {
  assert.match(calendar, /event && healthAvailable && <EventHealthVisit event=\{event\} show="make" \/>/)
  assert.match(calendar, /const healthAvailable = healthDevice && appSettings\.features\.trackersHealth/)
})

test('the event sheet shows the linked visit, and the make option only for events with no edit sheet (never another family\'s village event)', () => {
  assert.match(calendar, /healthAvailable && calendarEntry\?\.kind !== 'village' && <EventHealthVisit event=\{event\} show=\{canEdit && !event\.readOnly \? 'visit' : 'both'\} \/>/)
})

test('the make option is a quiet text button, not a filled one', () => {
  assert.doesNotMatch(trackers, /btn btn-secondary trk-small-btn[^\n]*Make it a health visit/)
  assert.match(trackers, /className="link-btn"[^\n]*\{t\('🩺 Make it a health visit'\)\}/)
  assert.doesNotMatch(trackers, /tap "Make it a health visit"/)
})

// Nested-sheet editing is exercised through real React portals in sheet-edits.test.ts.

test('linked event visits use the standalone Health page', () => {
  assert.match(trackers, /href=\{healthHref\(visit\.id\)\}/)
})
