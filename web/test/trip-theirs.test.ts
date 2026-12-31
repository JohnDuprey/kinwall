// Another family's travel and stays on a trip they shared (village) are theirs: never Next up, a
// departure card, a calendar prompt or counted as ours (docs/using/village.md).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bookedForCalendar, dayPlan, departureCard, departureNext, nextUp, ownTravel, travelSummary } from '../src/trips.ts'
import type { StayGroup, Trip, TripLeg } from '../src/trip-types.ts'

const NY = 'America/New_York'
const counts = { stops: 0, stayGroups: 0, staysChosen: 0, staysBooked: 0, legs: 0, legsBooked: 0, openVotes: 0, planned: 0, ideas: 0 }
const leg = (p: Partial<TripLeg>): TripLeg => ({
  id: 'l', mode: 'flight', title: null, from: null, to: null, departDate: null, departTime: null, departTz: NY, arriveDate: null, arriveTime: null, arriveTz: NY,
  carrier: null, number: null, memberIds: [], booking: 'none', notes: null, sort: 0, details: null, hasDetails: false, ...p,
})
const trip = (p: Partial<Trip>): Trip => ({
  id: 't', title: 'Lake week', emoji: null, description: null, location: null, startDate: '2027-02-01', endDate: '2027-02-07', dateNote: null, status: 'planning',
  archivedAt: null, canceledAt: null, memberIds: [], detailsAudience: 'grownups', detailsOnWall: false, marks: [], counts, revision: 1, createdBy: null, updatedAt: '',
  stops: [], stayGroups: [], legs: [], items: [], packingListIds: [], calendar: { span: null, items: [] }, awayPeriodIds: [], canSeeDetails: false, ...p,
} as Trip)
// Their flight leaves first, the day before ours, and its booking isn't sent (null).
const theirs = leg({ id: 'theirs', from: 'Denver', to: 'Burlington', departDate: '2027-02-01', departTime: '07:00', booking: null, shared: true })
const ours = leg({ id: 'ours', from: 'Boston', to: 'Burlington', departDate: '2027-02-02', departTime: '09:00', booking: 'booked' })
const entriesOf = (t: Trip) => dayPlan(t).days.flatMap(d => d.entries)
const at = Date.parse('2027-01-20T12:00:00Z'), clock = { today: '2027-01-20', timeZone: NY }

test('their leg earlier than ours is never Next up or a departure card', () => {
  const entries = entriesOf(trip({ legs: [theirs, ours] }))
  assert.equal(nextUp(entries, at, clock)?.id, 'ours')
  const card = departureCard(entries, nextUp(entries, at, clock), at, clock.today)
  assert.equal(card!.title, 'Boston → Burlington')
  assert.equal(departureCard(entries, entries.find(e => e.id === 'theirs')!, at, clock.today), null)
  // On the day: their flight is under way first, still never the card.
  const day = { today: '2027-02-01', timeZone: NY }, morning = Date.parse('2027-02-01T11:00:00Z')
  assert.notEqual(departureNext(entries, morning, day)?.id, 'theirs')
})

test('with no travel of our own, Next up is the next day plan entry, not their flight', () => {
  const item = { id: 'hike', kind: 'activity' as const, title: 'Hike', date: '2027-02-03', time: null, place: null, url: null, notes: null, suggestedBy: null, marks: [], sort: 0 }
  const entries = entriesOf(trip({ legs: [theirs], items: [item] }))
  assert.equal(nextUp(entries, at, clock)?.id, 'hike')
  assert.equal(nextUp(entriesOf(trip({ legs: [theirs] })), at, clock), null)
})

test('their stay and leg never go on our calendar; ownTravel keeps their stops', () => {
  const cabin: StayGroup = { id: 'g', stopId: null, label: 'The cabin', checkIn: '2027-02-01', checkOut: '2027-02-07', poll: null, chosenOptionId: 'o', chosenBy: null, chosenAt: null, sort: 0, shared: true,
    options: [{ id: 'o', groupId: 'g', kind: 'rental', name: 'Pine Cabin', town: null, sourceUrl: null, siteName: null, imageUrl: null, cost: 'unknown', price: null, sleeps: null, notes: null, booking: null, bookedBy: null, addedBy: null, fetchedAt: null, details: null, hasDetails: false }] }
  const stop = { id: 's', label: 'Burlington', town: null, timezone: NY, arriveDate: null, leaveDate: null, notes: null, sort: 0, shared: true }
  const t1 = trip({ legs: [{ ...theirs, booking: 'booked' }, ours], stayGroups: [cabin], stops: [stop] })
  assert.deepEqual(bookedForCalendar(t1).map(c => c.key), ['leg:ours'])
  const own = ownTravel(t1)
  assert.deepEqual([own.legs.map(l => l.id), own.stayGroups.length, own.stops.length], [['ours'], 0, 1])
})

test('travelSummary counts only ours as ours and names their travel', () => {
  const c = { ...counts, legs: 1, legsBooked: 0, sharedLegs: 1 }
  assert.equal(travelSummary({ counts: c }, 'The Rivers'), '1 leg · 0 booked · The Rivers: 1 leg')
  assert.equal(travelSummary({ counts: { ...c, legs: 0, sharedLegs: 2 } }, 'The Rivers'), 'The Rivers: 2 legs')
  // Two families with the same name: the label carries the web address (villageNames.ts).
  assert.equal(travelSummary({ counts: { ...c, legs: 0 } }, 'The Rivers (rivers.example)'), 'The Rivers (rivers.example): 1 leg')
  assert.equal(travelSummary({ counts: { ...counts, legs: 2, legsBooked: 1 } }, ''), '2 legs · 1 booked')
  assert.equal(travelSummary({ counts: { ...counts, legs: 1, legsBooked: 0 } }, '', false), '1 leg', 'a drive needs no booking: no “0 booked”')
})

test('addedByText: the day plan names who added what, with the web address when two families share a name', async () => {
  const { addedByText } = await import('../src/trips.ts')
  const { familyLabel, sameNames } = await import('../src/villageNames.ts')
  const a = { url: 'https://parkers.example', name: 'The Parkers' }, b = { url: 'http://localhost:8812', name: 'the parkers' }
  const label = (f: { url: string; name: string }) => familyLabel(f, sameNames([a, b]))
  assert.equal(addedByText({ ...b, mine: false }, true, label), '🏘️ Added by the parkers (localhost:8812)')
  assert.equal(addedByText({ ...a, mine: false }, false, f => familyLabel(f, sameNames([a]))), '🏘️ Added by The Parkers')
  assert.equal(addedByText({ ...a, mine: true }, true, label), '🏘️ Added by you')
  // Ours with no day isn't sent to the group, so it isn't marked as shared.
  assert.equal(addedByText({ ...a, mine: true }, false, label), 'Stays with your family until it’s on a day')
  assert.equal(addedByText(undefined, true, label), null)
})

test('tripActions: one More menu with the same permissions as before', async () => {
  const { tripActions } = await import('../src/trips.ts')
  assert.deepEqual(tripActions(true, true), ['edit', 'share', 'cancel', 'archive', 'stop', 'delete'])
  assert.deepEqual(tripActions(true, false), ['edit', 'cancel', 'archive', 'delete']) // not shared, or not a parent's device
  assert.deepEqual(tripActions(false, false), []) // a kid's device or a wall: no menu
  assert.deepEqual(tripActions(false, false, true), ['archive', 'leave']) // another family's trip, on a parent's device: put away here, or leave
})

test('commentName: "You" for ours, the author with their family for others', async () => {
  const { commentName, familyLabel, sameNames } = await import('../src/villageNames.ts')
  const rivers = { url: 'https://rivers.example', name: 'The Rivers' }, twin = { url: 'http://localhost:8812', name: 'The Rivers' }
  const label = (f: { url: string; name: string }) => familyLabel(f, sameNames([rivers]))
  assert.equal(commentName({ mine: true, author: null, family: rivers }, label), 'You')
  assert.equal(commentName({ mine: true, author: 'Alex', family: rivers }, label), 'Alex')
  assert.equal(commentName({ mine: false, author: 'Sam', family: rivers }, label), 'Sam, The Rivers')
  assert.equal(commentName({ mine: false, author: null, family: twin }, f => familyLabel(f, sameNames([rivers, twin]))), 'The Rivers (localhost:8812)')
})
