import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bookedForCalendar, calendarAsk, calendarAskOpen, flightTrack, legCalendarGap, stayCalendarGap, viewerCheck, careSummary, tripSections as sections, checkLine, clockLine, tripToday, costLabel, dayPlan, departureCard, departureNext, legClock, nextUp, nights, priceLabel, sortableByPrice, tally, tripDayLabel, tripPhase, tripSections, tripWhen, tripDraft } from '../src/trips.ts'
import type { StayGroup, StayOption, Trip, TripLeg, TripSummary } from '../src/trip-types.ts'

const TODAY = '2026-11-23'
const counts = { stops: 0, stayGroups: 0, staysChosen: 0, staysBooked: 0, legs: 0, legsBooked: 0, openVotes: 0, planned: 0, ideas: 0 }
const trip = (p: Partial<Trip>): Trip => ({
  id: p.title ?? 'x', title: 'x', emoji: null, description: null, location: null, startDate: null, endDate: null, dateNote: null, status: 'planning',
  archivedAt: null, canceledAt: null, memberIds: [], detailsAudience: 'grownups', detailsOnWall: false, marks: [], counts, revision: 1, createdBy: null, updatedAt: '',
  stops: [], stayGroups: [], legs: [], items: [], packingListIds: [], calendar: { span: null, items: [] }, awayPeriodIds: [], canSeeDetails: false, ...p,
})
const option = (p: Partial<StayOption>): StayOption => ({
  id: p.name ?? 'o', groupId: 'g', kind: 'hotel', name: 'o', town: null, sourceUrl: null, siteName: null, imageUrl: null, cost: 'unknown', price: null, sleeps: null, notes: null,
  booking: 'none', bookedBy: null, addedBy: null, fetchedAt: null, details: null, hasDetails: false, ...p,
})
const group = (p: Partial<StayGroup>): StayGroup => ({ id: 'g', stopId: null, label: 'Stay', checkIn: null, checkOut: null, poll: null, chosenOptionId: null, chosenBy: null, chosenAt: null, sort: 0, options: [], ...p })
const leg = (p: Partial<TripLeg>): TripLeg => ({
  id: 'l', mode: 'flight', title: null, from: null, to: null, departDate: null, departTime: null, departTz: null, arriveDate: null, arriveTime: null, arriveTz: null,
  carrier: null, number: null, memberIds: [], booking: 'none', notes: null, sort: 0, details: null, hasDetails: false, ...p,
})

test('tripSections: ideas, upcoming soonest first with undated last, past; closed trips left out', () => {
  const list: TripSummary[] = [
    trip({ title: 'Summer', startDate: '2027-07-10', endDate: '2027-07-17' }),
    trip({ title: 'Thanksgiving', startDate: '2026-11-25', endDate: '2026-11-29', status: 'ready' }),
    trip({ title: 'Undated plan', dateNote: 'Next spring' }),
    trip({ title: 'Ski', status: 'idea', dateNote: 'Sometime in February' }),
    trip({ title: 'Lake', startDate: '2026-08-14', endDate: '2026-08-16', status: 'ready' }),
    trip({ title: 'Old idea', status: 'idea', startDate: '2025-01-01' }),
    trip({ title: 'Gone', archivedAt: '2026-01-01T00:00:00Z' }),
    trip({ title: 'Called off', canceledAt: '2026-01-01T00:00:00Z' }),
  ]
  const s = tripSections(list, TODAY)
  assert.deepEqual(s.upcoming.map(x => x.title), ['Thanksgiving', 'Summer', 'Undated plan'])
  assert.deepEqual(s.ideas.map(x => x.title), ['Ski'])
  assert.deepEqual(s.past.map(x => x.title), ['Lake', 'Old idea'])
})

test('tripPhase: underway between the first and last day, past after, nothing without dates', () => {
  assert.equal(tripPhase(trip({ startDate: '2026-11-20', endDate: '2026-11-25' }), TODAY), 'underway')
  assert.equal(tripPhase(trip({ startDate: TODAY }), TODAY), 'underway')
  assert.equal(tripPhase(trip({ startDate: '2026-11-01', endDate: '2026-11-22' }), TODAY), 'past')
  assert.equal(tripPhase(trip({ startDate: '2026-12-01' }), TODAY), 'soon')
  assert.equal(tripPhase(trip({ dateNote: 'next summer' }), TODAY), null)
})

test('tripWhen: a range, one day, the family’s own words, or no dates', () => {
  assert.equal(tripWhen(trip({ startDate: '2027-07-10', endDate: '2027-07-17' })), 'Sat, Jul 10 – Sat, Jul 17')
  assert.equal(tripWhen(trip({ startDate: '2027-07-10' })), 'Sat, Jul 10')
  assert.equal(tripWhen(trip({ startDate: '2027-07-10', endDate: '2027-07-10' })), 'Sat, Jul 10')
  assert.equal(tripWhen(trip({ dateNote: 'Sometime in February' })), 'Sometime in February')
  assert.equal(tripWhen(trip({})), 'No dates yet')
})

test('tripDayLabel: "Day 3 of 8" while underway', () => {
  assert.equal(tripDayLabel(trip({ startDate: '2026-11-21', endDate: '2026-11-28' }), TODAY), 'Day 3 of 8')
  assert.equal(tripDayLabel(trip({ startDate: '2026-11-24', endDate: '2026-11-28' }), TODAY), null)
})

test('nights: checkout is the morning you leave; missing or backwards dates give none', () => {
  assert.equal(nights('2027-07-10', '2027-07-14'), 4)
  assert.equal(nights('2027-07-10', '2027-07-10'), 0)
  assert.equal(nights('2027-07-10', null), null)
  assert.equal(nights('2027-07-14', '2027-07-10'), null)
})

test('priceLabel: amount in the currency’s own units, with its basis and fees', () => {
  assert.equal(priceLabel({ amountMinor: 21200, currency: 'USD', basis: 'night', fees: 'unknown', observedOn: null }), '$212 a night')
  assert.equal(priceLabel({ amountMinor: 148050, currency: 'USD', basis: 'stay', fees: 'extra', observedOn: null }), '$1,480.50 for the stay, before fees')
  assert.equal(priceLabel({ amountMinor: 9000, currency: 'JPY', basis: 'person', fees: 'included', observedOn: null }), '¥9,000 a person, fees included')
  assert.equal(priceLabel({ amountMinor: 50000, currency: 'EUR', basis: null, fees: 'unknown', observedOn: null }), '€500')
})

test('costLabel: not set is never free', () => {
  assert.equal(costLabel({}), '')
  assert.equal(sortableByPrice([{}, {}]), false)
  assert.equal(costLabel(option({ cost: 'unknown' })), 'Cost not set yet')
  assert.equal(costLabel(option({ cost: 'free' })), 'Free')
  assert.equal(costLabel(option({ cost: 'contribution' })), 'We’ll offer to chip in')
  assert.equal(costLabel(option({ cost: 'price', price: { amountMinor: 17600, currency: 'USD', basis: 'night', fees: 'unknown', observedOn: null } })), '$176 a night')
  assert.equal(costLabel(option({ cost: 'price', price: null })), 'Cost not set yet')
})

test('sortableByPrice: only like with like (same currency and basis, two or more)', () => {
  const p = (amountMinor: number, basis: 'night' | 'stay', currency = 'USD') => option({ cost: 'price', price: { amountMinor, currency, basis, fees: 'unknown', observedOn: null } })
  assert.equal(sortableByPrice([p(100, 'night'), p(200, 'night')]), true)
  assert.equal(sortableByPrice([p(100, 'night'), p(200, 'stay')]), false)
  assert.equal(sortableByPrice([p(100, 'night'), p(200, 'night', 'EUR')]), false)
  assert.equal(sortableByPrice([p(100, 'night'), option({ cost: 'free' })]), false)
  assert.equal(sortableByPrice([p(100, 'night')]), false)
})

test('tally: who voted out of who can, leaders only with votes, ties named as ties', () => {
  const g = (votes: { memberId: string; optionId: string }[]) => group({ options: [option({ id: 'a' }), option({ id: 'b' })], poll: { id: 'p', status: 'open', round: 1, votes, voterIds: ['alex', 'sam', 'maya', 'leo'] } })
  assert.deepEqual(tally(g([])), { voted: 0, of: 4, counts: { a: 0, b: 0 }, leaders: [], tie: false })
  assert.deepEqual(tally(g([{ memberId: 'alex', optionId: 'a' }, { memberId: 'maya', optionId: 'a' }, { memberId: 'leo', optionId: 'b' }])), { voted: 3, of: 4, counts: { a: 2, b: 1 }, leaders: ['a'], tie: false })
  assert.deepEqual(tally(g([{ memberId: 'alex', optionId: 'a' }, { memberId: 'leo', optionId: 'b' }])).tie, true)
  // A vote from someone no longer going isn't counted.
  assert.equal(tally(g([{ memberId: 'grandma', optionId: 'a' }])).voted, 0)
  assert.equal(tally(group({})), null)
})

test('legClock: each end in its own zone, "+1" for a next-day arrival, nothing made up when unknown', () => {
  const c = legClock(leg({ departDate: '2027-07-10', departTime: '07:05', departTz: 'America/New_York', arriveDate: '2027-07-10', arriveTime: '09:12', arriveTz: 'America/Chicago' }))
  assert.equal(c.depart, '7:05 AM EDT')
  assert.equal(c.arrive, '9:12 AM CDT')
  assert.equal(c.plusDays, 0)
  const red = legClock(leg({ departDate: '2027-07-10', departTime: '22:30', departTz: 'America/Los_Angeles', arriveDate: '2027-07-11', arriveTime: '06:40', arriveTz: 'America/New_York' }))
  assert.equal(red.plusDays, 1)
  // Across the date line, arriving "before" leaving on the clock.
  const back = legClock(leg({ departDate: '2027-07-12', departTime: '10:00', departTz: 'Asia/Tokyo', arriveDate: '2027-07-12', arriveTime: '07:00', arriveTz: 'America/Los_Angeles' }))
  assert.equal(back.plusDays, 0)
  // No zone: the clock as typed, labeled so nobody reads it as home time.
  const loose = legClock(leg({ departDate: '2027-07-10', departTime: '07:05' }))
  assert.equal(loose.depart, '7:05 AM (local time)')
  assert.equal(loose.arrive, null)
  assert.equal(legClock(leg({})).depart, null)
})

test('dayPlan: one day per date with legs, check-in and -out from their records, and items; undated items set aside', () => {
  const t = trip({
    startDate: '2027-07-10', endDate: '2027-07-11',
    legs: [leg({ id: 'fly', departDate: '2027-07-10', departTime: '07:05' }), leg({ id: 'later', departDate: '2027-08-01' })],
    stayGroups: [group({ id: 'hp', label: 'Harbor Point', checkIn: '2027-07-10', checkOut: '2027-07-12', chosenOptionId: 'sea', options: [option({ id: 'sea', name: 'Seagrass Cottage' })] })],
    items: [
      { id: 'pools', kind: 'activity', title: 'Tide pools', date: '2027-07-11', time: '10:30', place: null, url: null, notes: null, suggestedBy: 'maya', marks: [], sort: 0 },
      { id: 'pan', kind: 'meal', refId: 'm1', label: 'Pancakes', date: '2027-07-11', time: '08:30', missing: false, sort: 1 },
      { id: 'golf', kind: 'activity', title: 'Mini golf', date: null, time: null, place: null, url: null, notes: null, suggestedBy: 'leo', marks: [], sort: 2 },
    ],
  })
  const plan = dayPlan(t)
  assert.deepEqual(plan.days.map(d => d.date), ['2027-07-10', '2027-07-11'])
  assert.deepEqual(plan.days[0].entries.map(e => `${e.kind}:${e.id}`), ['leg:fly', 'checkin:hp'])
  assert.deepEqual(plan.days[1].entries.map(e => `${e.kind}:${e.id}`), ['item:pan', 'item:pools'])
  assert.deepEqual(plan.ideas.map(i => i.id), ['golf'])
  // Things outside the trip's dates still show, on their own day, rather than vanish.
  assert.deepEqual(plan.outside.map(e => `${e.kind}:${e.id}`), ['checkout:hp', 'leg:later'])
})

test('stay votes: read by stay whether a vote names the poll option or the stay; write the poll option', async () => {
  const { pollOptionFor, stayOfVote } = await import('../src/trips.ts')
  const poll = { options: [{ id: 'po-a', stayId: 'a' }, { id: 'po-b', stayId: 'b' }] }
  assert.equal(stayOfVote(poll, 'po-a'), 'a')
  assert.equal(stayOfVote(poll, 'b'), 'b')
  assert.equal(pollOptionFor(poll, 'b'), 'po-b')
  const g = group({ options: [option({ id: 'a' }), option({ id: 'b' })], poll: { id: 'p', status: 'open', voterIds: ['alex', 'maya'], options: poll.options, votes: [{ memberId: 'alex', optionId: 'po-a' }, { memberId: 'maya', optionId: 'a' }] } })
  assert.deepEqual(tally(g)!.counts, { a: 2, b: 0 })
})

test('changedFields: only what differs is sent; null and missing are the same', async () => {
  const { changedFields } = await import('../src/trips.ts')
  const saved = { name: 'Seagrass', booking: 'none', price: { amountMinor: 100, currency: 'USD' }, notes: null }
  assert.deepEqual(changedFields(saved, { name: 'Seagrass', booking: 'booked', price: { amountMinor: 100, currency: 'USD' }, notes: undefined as unknown as null }), { booking: 'booked' })
  assert.deepEqual(changedFields(saved, { price: { amountMinor: 120, currency: 'USD' } }), { price: { amountMinor: 120, currency: 'USD' } })
  assert.deepEqual(changedFields(null, { name: 'x' }), { name: 'x' })
})

test('trip loads: never another trip’s data; 403/404 drop what was shown, other failures keep it stale', async () => {
  const { tripFailed, tripFor, tripLoaded } = await import('../src/trips.ts')
  const a = tripLoaded('a', { id: 'a', secret: 'door 4182' })
  assert.equal(tripFor(a, 'b').trip, null, 'a different id shows nothing of the old trip')
  assert.equal(tripFailed(a, 'a', { status: 404 }).trip, null)
  assert.equal(tripFailed(a, 'a', { status: 403 }).trip, null, 'no longer allowed: booking details go at once')
  const offline = tripFailed(a, 'a', { status: 0 })
  assert.equal(offline.trip?.id, 'a'); assert.equal(offline.stale, true)
  assert.equal(tripFailed(a, 'b', { status: 0 }).trip, null, 'a failure for another id never borrows the old trip')
  assert.equal(tripFailed(null, 'a', new Error('x')).stale, false)
})

test('legClock: the zone name is the one in effect at that local time, even on a daylight-saving day', () => {
  const at = (time: string) => legClock(leg({ departDate: '2027-03-14', departTime: time, departTz: 'America/New_York' })).depart
  assert.equal(at('01:30'), '1:30 AM EST')
  assert.equal(at('03:30'), '3:30 AM EDT')
  assert.equal(legClock(leg({ departDate: '2027-11-07', departTime: '23:00', departTz: 'America/New_York' })).depart, '11:00 PM EST')
})

test('reorderStops: swap with a neighbor and renumber only what changed; ends stay put', async () => {
  const { reorderStops } = await import('../src/trips.ts')
  const stops = [{ id: 'a', sort: 0 }, { id: 'b', sort: 0 }, { id: 'c', sort: 5 }]
  assert.deepEqual(reorderStops(stops, 'c', -1), [{ id: 'c', sort: 1 }, { id: 'b', sort: 2 }])
  assert.deepEqual(reorderStops(stops, 'a', -1), [])
  assert.deepEqual(reorderStops(stops, 'c', 1), [])
})

test('toggledAt: Not this time and Put away send the moment or null, as the API takes them', async () => {
  const { toggledAt } = await import('../src/trips.ts')
  const now = new Date('2026-11-24T10:00:00Z')
  assert.deepEqual(toggledAt('canceledAt', null, now), { canceledAt: '2026-11-24T10:00:00.000Z' })
  assert.deepEqual(toggledAt('canceledAt', '2026-11-01T00:00:00Z', now), { canceledAt: null })
  assert.deepEqual(toggledAt('archivedAt', null, now), { archivedAt: '2026-11-24T10:00:00.000Z' })
  assert.ok(!('canceled' in toggledAt('canceledAt', null, now)), 'never the old true/false field')
})

test('nextUp: exact times compare as instants in their own zones, not as clock strings', () => {
  // 8:30 in Denver (14:30 UTC) is after 9:00 in Boston (14:00 UTC), though "08:30" < "09:00".
  const t1 = trip({ startDate: '2027-07-10', endDate: '2027-07-12', legs: [
    leg({ id: 'denver', departDate: '2027-07-10', departTime: '08:30', departTz: 'America/Denver' }),
    leg({ id: 'boston', departDate: '2027-07-10', departTime: '09:00', departTz: 'America/New_York' }),
  ] })
  const entries = dayPlan(t1).days.flatMap(d => d.entries)
  const clock = { today: '2027-07-10', timeZone: 'America/New_York' }
  assert.equal(nextUp(entries, Date.parse('2027-07-10T12:00:00Z'), clock)?.id, 'boston')
  // Boston's has left (14:00 UTC); Denver's hasn't.
  assert.equal(nextUp(entries, Date.parse('2027-07-10T14:10:00Z'), clock)?.id, 'denver')
  assert.equal(nextUp(entries, Date.parse('2027-07-10T15:00:00Z'), clock), null)
})

test('nextUp: an untimed thing is ahead all of its day on the trip clock; earlier days are done', () => {
  const t1 = trip({ startDate: '2027-07-10', endDate: '2027-07-12', stayGroups: [group({ id: 'g', checkIn: '2027-07-10', checkOut: '2027-07-12' })] })
  const entries = dayPlan(t1).days.flatMap(d => d.entries)
  // Late at night in Tokyo the check-in day is still today there, though it's tomorrow in UTC.
  const tokyo = { today: '2027-07-10', timeZone: 'Asia/Tokyo' }
  assert.equal(nextUp(entries, Date.parse('2027-07-10T14:30:00Z'), tokyo)?.kind, 'checkin')
  assert.equal(nextUp(entries, Date.parse('2027-07-11T01:00:00Z'), { today: '2027-07-11', timeZone: 'Asia/Tokyo' })?.kind, 'checkout')
})

test('checkLine: gentle words from the code and the trip\'s own names, never a raw server string', () => {
  const t1 = trip({ stayGroups: [group({ id: 'g1', label: 'Harbor Point' }), group({ id: 'g2', label: 'Pine Ridge' })], legs: [leg({ id: 'l1', title: 'Fly home' })] })
  const nightsLine = checkLine({ code: 'uncovered_nights', from: '2027-07-12', to: '2027-07-14', ids: [], part: 'stays', count: 2 }, t1)
  assert.equal(nightsLine.title, 'No place to stay yet for 2 nights')
  assert.match(nightsLine.sub, /Jul 12 – .*Jul 13/) // the last night, not the morning after
  assert.match(nightsLine.sub, /red-eye/)
  assert.equal(checkLine({ code: 'overlapping_stays', from: '2027-07-12', to: '2027-07-13', ids: ['g1', 'g2'], part: 'stays' }, t1).title, 'Places to stay overlap: Harbor Point and Pine Ridge')
  assert.match(checkLine({ code: 'overlapping_stays', from: null, to: null, ids: ['g1', 'g2'], part: 'stays' }, t1).sub, /splits up/)
  assert.equal(checkLine({ code: 'travel_backwards', from: null, to: null, ids: ['l1'], part: 'travel' }, t1).title, 'Arrives before it leaves: Fly home')
  // An id this device can't name still reads as a sentence.
  assert.equal(checkLine({ code: 'outside_trip', from: '2027-08-01', to: null, ids: ['gone'], part: 'plan' }, t1).title, 'Outside the trip’s dates: something')
  // Their trip: our own leg on the move during something on their day plan.
  const t2 = { ...t1, items: [{ id: 'i1', kind: 'activity', title: 'Boat tour', label: null } as unknown as Trip['items'][number]] }
  assert.equal(checkLine({ code: 'plan_clash', from: '2027-07-12', to: null, ids: ['l1', 'i1'], part: 'travel' }, t2).title, 'On the move during Boat tour: Fly home')
  assert.equal(checkLine({ code: 'plan_clash', from: null, to: null, ids: ['gone', 'gone2'], part: 'travel' }, t1).title, 'On the move during something on the day plan: a leg')
})

test('careSummary: what\'s confirmed and what still needs someone; canceled ones don\'t count', () => {
  assert.equal(careSummary([]), 'Pets, plants and the house while you’re away')
  assert.equal(careSummary([{ status: 'confirmed' }, { status: 'asked' }, { status: 'canceled' }]), '1 confirmed · 1 still needs someone')
  assert.equal(careSummary([{ status: 'needed' }, { status: 'needed' }]), '2 still need someone')
  // Some couldn't be opened: never "nothing set up", and no count of what's missing.
  assert.equal(careSummary([], true), 'Some can’t be opened right now')
  assert.equal(careSummary([{ status: 'confirmed' }], true), 'Some can’t be opened right now · 1 confirmed')
})

test('clockLine and tripToday: a known place\'s clock by name; home time says it\'s home time and why', () => {
  const at = new Date('2027-07-11T01:30:00Z') // still Jul 10 in Denver, Jul 11 in Boston
  const stops = [{ id: 's', label: 'Pine Ridge', town: null, timezone: 'America/Denver', arriveDate: '2027-07-10', leaveDate: '2027-07-12', notes: null, sort: 0 }]
  assert.match(clockLine({ today: '2027-07-10', timeZone: 'America/Denver', source: 'stop', stopId: 's' }, { stops, legs: [] }, at, 'America/New_York'), /^Today follows Pine Ridge time · 7:30\sPM$/)
  assert.match(clockLine({ today: '2027-07-11', timeZone: 'America/New_York', source: 'home', stopId: null }, { stops, legs: [] }, at, 'America/New_York'), /^Home time \(New York.*\): the plan doesn’t say/)
  assert.match(clockLine({ today: '2027-07-11', timeZone: 'America/New_York', source: 'home', stopId: null }, { stops: [], legs: [] }, at, 'America/New_York'), /add stops with their time zones/)
  // The list and the Board use the server's travel day only when it follows a place on the trip.
  assert.equal(tripToday({ travelDay: { today: '2027-07-10', timeZone: 'America/Denver', source: 'stop', stopId: 's' } }, '2027-07-11'), '2027-07-10')
  assert.equal(tripToday({ travelDay: { today: '2027-07-09', timeZone: 'UTC', source: 'home', stopId: null } }, '2027-07-11'), '2027-07-11')
  assert.equal(tripToday({}, '2027-07-11'), '2027-07-11')
})

test('tripSections: each trip by its own today, so a trip still under way where the family is isn\'t Past', () => {
  // Home (Boston) is already Nov 25; in Honolulu it's still Nov 24, the trip's last day.
  const hawaii = trip({ title: 'Hawaii', startDate: '2026-11-20', endDate: '2026-11-24', travelDay: { today: '2026-11-24', timeZone: 'Pacific/Honolulu', source: 'stop', stopId: 's' } })
  const homeOnly = trip({ title: 'Lake', startDate: '2026-11-20', endDate: '2026-11-24', travelDay: { today: '2026-11-25', timeZone: 'America/New_York', source: 'home', stopId: null } })
  const s = sections([hawaii, homeOnly], '2026-11-25')
  assert.deepEqual(s.upcoming.map(x => x.title), ['Hawaii'])
  assert.deepEqual(s.past.map(x => x.title), ['Lake'])
})

test('viewerCheck: an answer is dropped once the sign-in changed, in this tab or another', () => {
  let key = 'grown-up', switches = 0
  const now = () => `${switches}|${key}`
  const save = viewerCheck(now)
  assert.equal(save(), true)
  key = 'kid' // signed in as a kid in this tab: no storage event, the key alone tells
  assert.equal(save(), false)
  const read = viewerCheck(now)
  switches++ // another tab: the storage event bumps the count, even if it lands on the same key again
  assert.equal(read(), false)
})

// ---- Next up: the departure card ----------------------------------------------------------------
const NY = 'America/New_York'
const uber = leg({ id: 'uber', mode: 'other', title: 'Uber to Logan', from: 'Plymouth, MA', to: 'Boston Logan', departDate: '2027-02-01', departTime: '10:30', departTz: NY, arriveDate: '2027-02-01', arriveTime: '11:30', arriveTz: NY, sort: -1 })
const jb469 = leg({ id: 'jb469', from: 'Boston (BOS)', to: 'Fort Lauderdale (FLL)', carrier: 'JetBlue', number: '469', departDate: '2027-02-01', departTime: '13:45', departTz: NY, arriveDate: '2027-02-01', arriveTime: '17:21', arriveTz: NY, sort: 0 })
const jb607 = leg({ id: 'jb607', from: 'Fort Lauderdale (FLL)', to: 'Las Vegas (LAS)', carrier: 'JetBlue', number: '607', departDate: '2027-02-01', departTime: '18:13', departTz: NY, arriveDate: '2027-02-01', arriveTime: '20:48', arriveTz: 'America/Los_Angeles', sort: 1 })
const card = (legs: TripLeg[], now: string, today: string) => {
  const entries = dayPlan(trip({ startDate: '2027-02-01', endDate: '2027-02-07', legs })).days.flatMap(d => d.entries)
  const at = Date.parse(now)
  return departureCard(entries, nextUp(entries, at, { today, timeZone: NY }), at, today)
}

test('departureCard: weeks out, the ride leads with "Leave", and the flight it connects to sits below', () => {
  const c = card([uber, jb469, jb607], '2026-12-28T12:00:00Z', '2026-12-28')!
  assert.equal(c.countdown, 'In 35 days')
  assert.equal(c.headline, 'Leave Mon, Feb 1 at 10:30 AM EST')
  assert.deepEqual([c.emoji, c.title, c.sub, c.number], ['🧭', 'Uber to Logan', 'Arrives 11:30 AM EST', null])
  assert.deepEqual(c.then, { emoji: '✈️', title: 'Flight departs 1:45 PM EST', sub: 'Boston (BOS) → Fort Lauderdale (FLL)' })
})

test('departureCard: calendar days until 24 hours out, then hours and minutes to the moment', () => {
  // 27.5 hours ahead is still "Tomorrow".
  const dayBefore = card([uber, jb469], '2027-01-31T12:00:00Z', '2027-01-31')!
  assert.equal(dayBefore.countdown, 'Tomorrow')
  assert.equal(dayBefore.headline, 'Leave tomorrow at 10:30 AM EST')
  assert.equal(card([uber, jb469], '2027-01-31T20:00:00Z', '2027-01-31')!.countdown, 'In 19 hr 30 min')
  const morning = card([uber, jb469], '2027-02-01T13:50:00Z', '2027-02-01')!
  assert.equal(morning.countdown, 'In 1 hr 40 min')
  assert.equal(morning.headline, 'Leave today at 10:30 AM EST')
  assert.equal(card([uber, jb469], '2027-02-01T14:30:00Z', '2027-02-01')!.countdown, 'In 1 hr')
  assert.equal(card([uber, jb469], '2027-02-01T15:29:30Z', '2027-02-01')!.countdown, 'In 1 min')
})

test('departureCard: once the ride leaves the flight leads, then the next flight', () => {
  const flight = card([uber, jb469, jb607], '2027-02-01T15:31:00Z', '2027-02-01')!
  assert.equal(flight.countdown, 'In 3 hr 14 min')
  assert.equal(flight.headline, 'Departs today at 1:45 PM EST')
  assert.deepEqual([flight.emoji, flight.title, flight.sub], ['✈️', 'Boston (BOS) → Fort Lauderdale (FLL)', 'Arrives 5:21 PM EST'])
  assert.deepEqual(flight.number, { label: 'JetBlue 469', url: 'https://www.flightaware.com/live/flight/JBU469' })
  assert.equal(flight.then, null)
  const second = card([uber, jb469, jb607], '2027-02-01T19:00:00Z', '2027-02-01')!
  assert.equal(second.headline, 'Departs today at 6:13 PM EST')
  assert.equal(second.sub, 'Arrives 8:48 PM PST')
  assert.equal(second.number?.label, 'JetBlue 607')
  assert.equal(card([uber, jb469, jb607], '2027-02-02T00:00:00Z', '2027-02-01'), null)
})

test('departureCard: no ride, the flight leads; a next-day arrival keeps its +1', () => {
  const c = card([jb469], '2026-12-28T12:00:00Z', '2026-12-28')!
  assert.equal(c.headline, 'Departs Mon, Feb 1 at 1:45 PM EST')
  assert.equal(c.then, null)
  const red = card([{ ...jb469, arriveDate: '2027-02-02', arriveTime: '00:20' }], '2026-12-28T12:00:00Z', '2026-12-28')!
  assert.equal(red.sub, 'Arrives 12:20 AM EST (+1)')
})

test('departureCard: a missing zone shows days only, never guessed hours', () => {
  const loose = { ...uber, departTz: null }
  const morning = card([loose, jb469], '2027-02-01T13:50:00Z', '2027-02-01')!
  assert.equal(morning.countdown, 'Today')
  assert.equal(morning.headline, 'Leave today at 10:30 AM (local time)')
  assert.equal(card([loose, jb469], '2027-01-31T20:00:00Z', '2027-01-31')!.countdown, 'Tomorrow')
})

test('departureCard: no time or no arrival still reads as a sentence', () => {
  const bare = { ...uber, departTime: null, arriveTime: null }
  const c = card([bare], '2026-12-28T12:00:00Z', '2026-12-28')!
  assert.equal(c.headline, 'Leave Mon, Feb 1')
  assert.equal(c.sub, '')
  assert.equal(card([bare], '2027-02-01T12:00:00Z', '2027-02-01')!.headline, 'Leave today')
  // An untimed ride still finds its flight, after it by the list's order.
  const entries = dayPlan(trip({ startDate: '2027-02-01', endDate: '2027-02-07', legs: [bare, jb469] })).days.flatMap(d => d.entries)
  const ride = entries.find(e => e.id === 'uber')!
  assert.equal(departureCard(entries, ride, Date.parse('2026-12-28T12:00:00Z'), '2026-12-28')!.then?.title, 'Flight departs 1:45 PM EST')
  assert.equal(card([{ ...jb469, title: null, from: null, to: null, carrier: null, number: null }], '2026-12-28T12:00:00Z', '2026-12-28')!.title, 'A leg')
})

test('departureCard: the day is the departure place\'s, wherever the viewer is', () => {
  // 04:30 UTC is Feb 1 in Tokyo but still Jan 31 in Boston.
  const c = card([uber, jb469], '2027-02-01T04:30:00Z', '2027-02-01')!
  assert.equal(c.headline, 'Leave tomorrow at 10:30 AM EST')
  assert.equal(c.countdown, 'In 11 hr')
})

test('departureCard: the flight below must share the day, come later, have someone in common and not be canceled', () => {
  const at = '2026-12-28T12:00:00Z', today = '2026-12-28'
  assert.equal(card([uber, { ...jb469, booking: 'canceled' }, jb607], at, today)!.then?.title, 'Flight departs 6:13 PM EST')
  assert.equal(card([uber, { ...jb469, departDate: '2027-02-02' }], at, today)!.then, null)
  assert.equal(card([{ ...uber, departTime: '14:00' }, jb469], at, today)!.then, null)
  assert.equal(card([{ ...uber, memberIds: ['alex'] }, { ...jb469, memberIds: ['sam'] }], at, today)!.then, null)
  assert.ok(card([{ ...uber, memberIds: ['alex', 'sam'] }, { ...jb469, memberIds: ['sam'] }], at, today)!.then)
  assert.ok(card([{ ...uber, memberIds: ['alex'] }, jb469], at, today)!.then) // nobody named on the flight: still paired
  const train = card([uber, { ...jb469, mode: 'train', from: 'Boston', to: 'New York' }], at, today)!.then
  assert.deepEqual(train, { emoji: '🚆', title: 'Train departs 1:45 PM EST', sub: 'Boston → New York' })
})

test('departureCard: nothing for a check-in or an activity', () => {
  const entries = dayPlan(trip({ startDate: '2027-02-01', endDate: '2027-02-03', stayGroups: [group({ checkIn: '2027-02-01', checkOut: '2027-02-03' })] })).days.flatMap(d => d.entries)
  assert.equal(departureCard(entries, entries[0], Date.parse('2026-12-28T12:00:00Z'), '2026-12-28'), null)
  assert.equal(departureCard(entries, null, 0, '2026-12-28'), null)
})

test('departureNext: on a travel day the next leg leads even when an untimed check-out comes first', () => {
  const LA = 'America/Los_Angeles'
  const home = leg({ id: 'home', from: 'Las Vegas (LAS)', to: 'Boston (BOS)', carrier: 'JetBlue', number: '1', departDate: '2027-02-06', departTime: '15:20', departTz: LA, arriveDate: '2027-02-06', arriveTime: '23:40', arriveTz: NY, sort: 5 })
  const ride = leg({ id: 'ride', mode: 'other', title: 'Ride to the airport', departDate: '2027-02-06', departTime: '13:00', departTz: LA, sort: 4 })
  const stay = group({ checkIn: '2027-02-01', checkOut: '2027-02-06' })
  const clock = { today: '2027-02-06', timeZone: LA }
  const at = (legs: TripLeg[], now: string) => {
    const entries = dayPlan(trip({ startDate: '2027-02-01', endDate: '2027-02-06', legs, stayGroups: [stay] })).days.flatMap(d => d.entries)
    const t0 = Date.parse(now)
    assert.equal(nextUp(entries, t0, clock)?.kind, 'checkout') // nextUp itself is unchanged
    return departureCard(entries, departureNext(entries, t0, clock), t0, clock.today)
  }
  const morning = at([home], '2027-02-06T17:00:00Z')!
  assert.equal(morning.headline, 'Departs today at 3:20 PM PST')
  assert.equal(morning.countdown, 'In 6 hr 20 min')
  assert.equal(at([home], '2027-02-06T23:30:00Z'), null)
  const withRide = at([ride, home], '2027-02-06T17:00:00Z')!
  assert.equal(withRide.headline, 'Leave today at 1:00 PM PST')
  assert.equal(withRide.then?.title, 'Flight departs 3:20 PM PST')
  assert.equal(at([ride, home], '2027-02-06T21:30:00Z')!.headline, 'Departs today at 3:20 PM PST')
})

test('departureNext: only legs leaving today; a later day stays with nextUp', () => {
  const entries = dayPlan(trip({ startDate: '2027-02-01', endDate: '2027-02-07', legs: [uber, jb469] })).days.flatMap(d => d.entries)
  assert.equal(departureNext(entries, Date.parse('2027-01-31T12:00:00Z'), { today: '2027-01-31', timeZone: NY }), null)
  assert.equal(departureNext(entries, Date.parse('2027-02-01T13:00:00Z'), { today: '2027-02-01', timeZone: NY })?.id, 'uber')
})

// ---- adding booked travel to the calendar ---------------------------------------------------------

const flight = leg({ id: 'f1', mode: 'flight', from: 'Boston', to: 'Harbor Point', departDate: '2027-02-01', departTime: '13:45', departTz: 'America/New_York', arriveDate: '2027-02-01', arriveTime: '17:21', arriveTz: 'America/New_York', booking: 'booked' })

test('legCalendarGap: both ends need a date, time and time zone, and it must arrive after it leaves', () => {
  assert.equal(legCalendarGap(flight), null)
  assert.equal(legCalendarGap({ ...flight, arriveTime: null, arriveTz: null }), 'It needs the time it arrives and the time zone it arrives in to go on the calendar.')
  assert.equal(legCalendarGap({ ...flight, departTz: null }), 'It needs the time zone it leaves from to go on the calendar.')
  assert.equal(legCalendarGap({ ...flight, arriveTime: '12:00' }), 'It arrives before it leaves. Check the times and time zones.')
})

test('stayCalendarGap: a stay needs its first and last night', () => {
  assert.equal(stayCalendarGap({ checkIn: '2027-02-01', checkOut: '2027-02-03' }), null)
  assert.equal(stayCalendarGap({ checkIn: '2027-02-01', checkOut: null }), 'It needs the day you leave to go on the calendar.')
  assert.equal(stayCalendarGap({ checkIn: null, checkOut: null }), 'It needs the day you arrive and the day you leave to go on the calendar.')
})

test('bookedForCalendar: booked legs a family books and chosen booked stays, with their calendar state', () => {
  const lodge = option({ id: 'lodge', name: 'Pine Ridge Lodge', booking: 'booked' })
  const other = option({ id: 'other', name: 'Other inn', booking: 'booked' })
  const tr = trip({
    legs: [flight, leg({ id: 'drive', mode: 'drive', booking: 'booked' }), leg({ id: 'open', mode: 'train' }), { ...flight, id: 'gone', booking: 'canceled' }, { ...flight, id: 'car', mode: 'rental', arriveTime: null }],
    stayGroups: [group({ id: 'g1', checkIn: '2027-02-01', checkOut: '2027-02-03', chosenOptionId: 'lodge', options: [lodge, other] })],
    calendar: { span: null, items: [{ kind: 'leg', id: 'f1', link: { eventId: 'e', calendarId: 'c', state: 'added', error: null } }] },
  })
  const all = bookedForCalendar(tr)
  assert.deepEqual(all.map(c => c.key), ['leg:f1', 'leg:car', 'stay:lodge'])
  assert.equal(all[0].link?.state, 'added')
  assert.ok(all[1].gap)
  assert.equal(all[2].gap, null)
})

test('calendarAsk: the one just booked first, then other booked ones not on the calendar, never pending or set aside', () => {
  const link = (state: 'added' | 'failed' | 'pending') => ({ eventId: null, calendarId: 'c', state, error: null })
  const tr = trip({
    legs: [flight, { ...flight, id: 'f2' }, { ...flight, id: 'f3' }, { ...flight, id: 'f4' }, { ...flight, id: 'f5' }],
    calendar: { span: null, items: [{ kind: 'leg', id: 'f2', link: link('added') }, { kind: 'leg', id: 'f3', link: link('pending') }, { kind: 'leg', id: 'f4', link: link('failed') }] },
  })
  assert.deepEqual(calendarAsk(tr, 'leg:f5', new Set()).map(c => c.key), ['leg:f5', 'leg:f1', 'leg:f4'])
  assert.deepEqual(calendarAsk(tr, 'leg:f5', new Set(['leg:f1'])).map(c => c.key), ['leg:f5', 'leg:f4'])
  // Set aside, already there or not sure: nothing to ask.
  assert.deepEqual(calendarAsk(tr, 'leg:f5', new Set(['leg:f5'])), [])
  assert.deepEqual(calendarAsk(tr, 'leg:f2', new Set()), [])
  assert.deepEqual(calendarAsk(tr, 'leg:f3', new Set()), [])
})

test('calendarAskOpen: not for a trip that\'s called off, put away or over', () => {
  const tr = trip({ startDate: '2027-02-01', endDate: '2027-02-07' })
  assert.equal(calendarAskOpen(tr, '2027-01-01'), true)
  assert.equal(calendarAskOpen(tr, '2027-02-07'), true)
  assert.equal(calendarAskOpen(tr, '2027-02-08'), false)
  assert.equal(calendarAskOpen({ ...tr, canceledAt: '2027-01-01T00:00:00Z' }, '2027-01-01'), false)
  assert.equal(calendarAskOpen({ ...tr, archivedAt: '2027-01-01T00:00:00Z' }, '2027-01-01'), false)
  assert.equal(calendarAskOpen(trip({}), '2027-01-01'), true) // no dates yet
})

const fa = (id: string) => `https://www.flightaware.com/live/flight/${id}`
const google = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(`${q} flight status`)}`
const track = (carrier: string | null, number: string | null, mode: TripLeg['mode'] = 'flight') => flightTrack(leg({ mode, carrier, number }))

test('flightTrack: FlightAware by the three-letter code, from the airline as people type it', () => {
  assert.deepEqual(track('JetBlue', '469'), { label: 'JetBlue 469', url: fa('JBU469') })
  assert.equal(track('jet blue airways', '469')!.url, fa('JBU469'))
  assert.equal(track('Delta Air Lines', '0042')!.url, fa('DAL42'))
  assert.equal(track('Aeroméxico', '12A')!.url, fa('AMX12A'))
  assert.equal(track('United', '1')!.url, fa('UAL1'))
  assert.equal(track('B6', '469')!.url, fa('JBU469'))
  // A code already in the number is mapped, never doubled.
  assert.deepEqual(track(null, 'B6 469'), { label: 'B6 469', url: fa('JBU469') })
  assert.equal(track(null, 'JBU469')!.url, fa('JBU469'))
  assert.equal(track('JetBlue', 'B6-469')!.url, fa('JBU469'))
  assert.equal(track(null, 'AA100')!.url, fa('AAL100'))
})

test('flightTrack: a search instead when it can\'t be exact', () => {
  assert.equal(track('Delta', 'B6 469')!.url, google('Delta B6 469')) // the airline and the code disagree
  assert.equal(track('Skyline Air', '482')!.url, google('Skyline Air 482')) // not in the table
  assert.equal(track('Jet', '469')!.url, google('Jet 469')) // never from part of a name
  assert.equal(track('JetBlue', 'about 469')!.url, google('JetBlue about 469')) // not a flight number
  assert.equal(track(null, 'ZZ 469')!.url, google('ZZ 469'))
  assert.equal(track('Aer Lingus & Co', '#12')!.url, 'https://www.google.com/search?q=Aer%20Lingus%20%26%20Co%20%2312%20flight%20status')
})

test('flightTrack: only a flight with a number and an airline, or a number with its code', () => {
  assert.equal(track(null, '469'), null)
  assert.equal(track('JetBlue', null), null)
  assert.equal(track('Amtrak', '171', 'train'), null)
})

test('tripDraft: editing keeps the trip\'s own status, audience, people and connected apps; a new trip starts as an idea for everyone', () => {
  const members = [{ id: 'alex' }, { id: 'leo' }, { id: 'nana', helper: true }]
  const d = tripDraft(trip({ status: 'ready', audience: 'people', audienceMemberIds: ['alex'], connectedApps: true, memberIds: ['alex', 'leo'] }), members)
  assert.deepEqual([d.status, d.audience, d.audienceMemberIds, d.connectedApps, d.memberIds], ['ready', 'people', ['alex'], true, ['alex', 'leo']])
  const n = tripDraft(null, members)
  assert.deepEqual([n.title, n.status, n.audience, n.audienceMemberIds, n.connectedApps, n.memberIds], ['', 'idea', 'everyone', [], false, ['alex', 'leo']])
})
