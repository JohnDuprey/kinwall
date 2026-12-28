import { test } from 'node:test'
import assert from 'node:assert/strict'
import { legMatchesEvent, withoutTripLine } from '../src/eventTrip.ts'

const line = (id: string, base = 'https://kinwall.example') => `Kinwall trip: ${base}/#/trips?trip=${id}`

test('withoutTripLine: drops only the generated line for that trip', () => {
  assert.equal(withoutTripLine(line('t1'), 't1'), '')
  assert.equal(withoutTripLine(`Bring the pie dish.\n\n${line('t1')}`, 't1'), 'Bring the pie dish.')
  assert.equal(withoutTripLine(`${line('t1')}\r\nGate changes text Sam.`, 't1'), 'Gate changes text Sam.')
  assert.equal(withoutTripLine(`  ${line('t1', '')}  `, 't1'), '', 'a server without a public address writes a bare path')
  // Anything else stays as written.
  assert.equal(withoutTripLine(line('t2'), 't1'), line('t2'), 'another trip')
  assert.equal(withoutTripLine(line('t10'), 't1'), line('t10'), 'a longer id')
  assert.equal(withoutTripLine(`See ${line('t1')}`, 't1'), `See ${line('t1')}`, 'a line a person wrote around it')
  assert.equal(withoutTripLine(`${line('t1')} pack snacks`, 't1'), `${line('t1')} pack snacks`)
  assert.equal(withoutTripLine('Kinwall trip: notes about the trip', 't1'), 'Kinwall trip: notes about the trip')
  assert.equal(withoutTripLine('Line one\n\nLine two', 't1'), 'Line one\n\nLine two')
})

const leg = { departDate: '2027-03-01', departTime: '13:45', departTz: 'America/New_York' }
test('legMatchesEvent: the leg still departs when the event starts', () => {
  assert.equal(legMatchesEvent(leg, { start: '2027-03-01T18:45:00.000Z', allDay: false }), true)
  assert.equal(legMatchesEvent(leg, { start: '2027-03-01T18:45:00Z', allDay: false }), true)
  assert.equal(legMatchesEvent(leg, { start: '2027-03-01T19:45:00.000Z', allDay: false }), false, 'moved since')
  assert.equal(legMatchesEvent({ ...leg, departTime: '14:45' }, { start: '2027-03-01T18:45:00.000Z', allDay: false }), false, 'the leg changed')
  assert.equal(legMatchesEvent({ ...leg, departTz: null }, { start: '2027-03-01T18:45:00.000Z', allDay: false }), false, 'no exact moment')
  assert.equal(legMatchesEvent(leg, { start: '2027-03-01', allDay: true }), false)
})
