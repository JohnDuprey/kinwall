import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rruleToForm, formToRrule, scheduleDates, scheduleText, scheduleBody, validSchedule } from '../src/choreSchedule.ts'

test('custom schedules round trip without dropping interval, week boundary or end condition', () => {
  for (const rule of [
    'FREQ=DAILY;INTERVAL=3;COUNT=8',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR,SA,SU;WKST=MO',
    'FREQ=MONTHLY;BYDAY=-1SU;UNTIL=20271231',
    'FREQ=MONTHLY;BYMONTHDAY=15',
    'FREQ=MONTHLY;BYMONTHDAY=1,5,24;INTERVAL=2;COUNT=8',
    'FREQ=MONTHLY;BYDAY=1MO,-1FR;UNTIL=20271231',
    'FREQ=YEARLY;INTERVAL=2',
  ]) {
    const parsed = rruleToForm(rule)
    assert.equal(parsed.custom, false, rule)
    assert.deepEqual(rruleToForm(formToRrule(parsed)), parsed, rule)
  }
})

test('monthly choices support several dates and independent weekday combinations', () => {
  const dates = rruleToForm('FREQ=MONTHLY;BYMONTHDAY=24,1,5,5')
  assert.equal(dates.custom, false)
  assert.deepEqual(dates.monthDays, [1, 5, 24])
  assert.equal(formToRrule(dates), 'FREQ=MONTHLY;BYMONTHDAY=1,5,24')
  const weekdays = rruleToForm('FREQ=MONTHLY;BYDAY=1MO,-1FR,1MO')
  assert.equal(weekdays.custom, false)
  assert.deepEqual(weekdays.monthWeekdays, ['1MO', '-1FR'])
  assert.deepEqual(scheduleDates(formToRrule(weekdays), '2026-10-01', '2026-10-01', 4), ['2026-10-05', '2026-10-30', '2026-11-02', '2026-11-27'])
  assert.match(scheduleText(formToRrule(weekdays)), /First Monday/)
  assert.match(scheduleText(formToRrule(weekdays)), /Last Friday/)
  assert.match(scheduleText(formToRrule(dates)), /1, 5, 24/)
})

test('monthly previews skip missing dates, deduplicate overlapping weekdays, and honor limits', () => {
  assert.deepEqual(scheduleDates('FREQ=MONTHLY;BYMONTHDAY=1,5,24;INTERVAL=2;COUNT=5', '2026-10-05', '2026-10-01', 8), ['2026-10-05', '2026-10-24', '2026-12-01', '2026-12-05', '2026-12-24'])
  assert.deepEqual(scheduleDates('FREQ=MONTHLY;BYMONTHDAY=29,30,31;UNTIL=20260331', '2026-01-01', '2026-02-01', 5), ['2026-03-29', '2026-03-30', '2026-03-31'])
  assert.deepEqual(scheduleDates('FREQ=MONTHLY;BYDAY=4MO,-1MO;COUNT=3', '2026-02-01', '2026-02-01', 5), ['2026-02-23', '2026-03-23', '2026-03-30'])
  assert.deepEqual(scheduleDates('FREQ=MONTHLY;BYDAY=5MO', '2026-02-01', '2026-02-01', 2), ['2026-03-30', '2026-06-29'])
})

test('empty monthly weekday choices cannot silently become a different schedule', () => {
  const monthly = rruleToForm('FREQ=MONTHLY;BYDAY=1MO')
  assert.equal(validSchedule({ ...monthly, monthWeekdays: [] }, '2026-10-01'), false)
  assert.equal(validSchedule({ ...monthly, monthWeekdays: ['0MO'] }, '2026-10-01'), false)
  assert.equal(validSchedule({ ...monthly, monthly: 'date', monthDays: [32] }, '2026-10-01'), false)
  assert.equal(validSchedule(rruleToForm('FREQ=MONTHLY'), ''), true, 'empty dates use the original start date')
  for (const rule of ['FREQ=MONTHLY;BYDAY=1MO,FR', 'FREQ=MONTHLY;BYMONTHDAY=1,32', 'FREQ=MONTHLY;BYDAY=1MO;BYMONTHDAY=5']) {
    const parsed = rruleToForm(rule)
    assert.equal(parsed.custom, true, rule)
    assert.equal(scheduleBody({ rrule: rule, dueDate: '2026-10-01' }, parsed, false, '2026-10-01').rrule, rule)
  }
})

test('unsupported rules are preserved, including timed UNTIL and daily weekday filters', () => {
  for (const rule of ['FREQ=MONTHLY;BYSETPOS=2;BYDAY=MO,TU', 'FREQ=DAILY;BYDAY=MO', 'FREQ=DAILY;UNTIL=20260601T090000Z', 'FREQ=YEARLY;BYMONTH=4', 'FREQ=WEEKLY;INTERVAL=0', 'FREQ=DAILY;COUNT=2;UNTIL=20260601']) {
    assert.equal(rruleToForm(rule).custom, true, rule)
  }
})

test('alternating daily duties cover whole weeks for Maya then Leo, including Sundays', () => {
  const rule = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR,SA,SU;WKST=MO'
  const maya = scheduleDates(rule, '2026-10-19', '2026-10-19', 14)
  const leo = scheduleDates(rule, '2026-10-26', '2026-10-19', 14)
  assert.deepEqual(maya.slice(0, 7), ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'])
  assert.equal(maya[7], '2026-11-02')
  assert.equal(leo[0], '2026-10-26')
  assert.equal(leo[6], '2026-11-01')
  assert.equal(leo[7], '2026-11-09')
})

test('previews respect month ends, ordinal weekdays, leap days, COUNT and inclusive UNTIL', () => {
  assert.deepEqual(scheduleDates('FREQ=MONTHLY', '2026-01-31', '2026-01-31', 3), ['2026-01-31', '2026-03-31', '2026-05-31'])
  assert.deepEqual(scheduleDates('FREQ=MONTHLY;BYDAY=3SU', '2026-10-01', '2026-10-01', 2), ['2026-10-18', '2026-11-15'])
  assert.deepEqual(scheduleDates('FREQ=YEARLY', '2024-02-29', '2026-01-01', 2), ['2028-02-29', '2032-02-29'])
  assert.deepEqual(scheduleDates('FREQ=DAILY;COUNT=2', '2026-10-19', '2026-10-20', 3), ['2026-10-20'])
  assert.deepEqual(scheduleDates('FREQ=DAILY;UNTIL=20261020', '2026-10-19', '2026-10-19', 3), ['2026-10-19', '2026-10-20'])
})

test('labels distinguish every other week from daily and preserve unfamiliar rules', () => {
  assert.match(scheduleText('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR,SA,SU;WKST=MO'), /Every 2 weeks/)
  assert.match(scheduleText('FREQ=MONTHLY;BYDAY=-1SU'), /last/i)
  assert.equal(scheduleText('FREQ=YEARLY;BYMONTH=4'), 'Custom schedule')
})

test('saving unrelated edits keeps both the original rule and its start date', () => {
  const original = { rrule: 'FREQ=WEEKLY;INTERVAL=2', dueDate: '2026-10-19' }
  assert.deepEqual(scheduleBody(original, rruleToForm(original.rrule), false, '2026-10-19'), original)
  assert.deepEqual(scheduleBody({ rrule: 'FREQ=WEEKLY', dueDate: null }, rruleToForm('FREQ=WEEKLY'), false, ''), { rrule: 'FREQ=WEEKLY', dueDate: null })
})

test('incomplete and invalid controls cannot save or crash the summary', () => {
  const daily = rruleToForm('FREQ=DAILY')
  for (const interval of [0, -1, 1.5, 10000]) assert.equal(validSchedule({ ...daily, interval }, '2026-10-19'), false)
  assert.equal(validSchedule({ ...daily, end: 'on', until: '' }, '2026-10-19'), false)
  assert.doesNotThrow(() => scheduleText(formToRrule({ ...daily, end: 'on', until: '' })))
  assert.equal(validSchedule({ ...daily, end: 'on', until: '2026-10-18' }, '2026-10-19'), false)
  assert.equal(validSchedule({ ...daily, end: 'after', count: 0 }, '2026-10-19'), false)
  assert.equal(validSchedule(daily, '2026-02-30'), false)
  assert.equal(validSchedule(daily, ''), true, 'legacy creation-date anchors remain valid')
})

test('a repeat said to start centuries ago has no dates, rather than walking every day since', () => {
  const began = performance.now()
  assert.deepEqual(scheduleDates('FREQ=DAILY', '0100-01-01', '2027-01-10', 1), [])
  assert.deepEqual(scheduleDates('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU', '1000-01-01', '2027-01-10', 1), [])
  assert.ok(performance.now() - began < 100, `took ${Math.round(performance.now() - began)} ms`)
  // Unusual but real: a daily reminder since 1990, a yearly one since 1900, rules with a bad INTERVAL.
  assert.deepEqual(scheduleDates('FREQ=DAILY', '1990-01-01', '2027-01-10', 1), ['2027-01-10'])
  assert.deepEqual(scheduleDates('FREQ=YEARLY', '1900-01-10', '2027-01-01', 1), ['2027-01-10'])
  for (const rule of ['FREQ=DAILY;INTERVAL=-1', 'FREQ=DAILY;INTERVAL=1.5', 'FREQ=DAILY;INTERVAL=2;INTERVAL=-1']) assert.deepEqual(scheduleDates(rule, '2027-01-01', '2027-01-10', 1), [], rule)
})
