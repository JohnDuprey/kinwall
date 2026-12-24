// node --test test/ (npm test). Which devices act as a wall screen, and when the night screen shows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deviceKindHint, deviceKindOf, deviceKindSaid, deviceKindValue, IDLE_CEILING_MS, idleWaits, idleWaitsForTyping, isNight, isSharedWall, isWallScreen, remindersHeld, widgetParent, nightScreenDue, parseDeviceKind, remoteNightAction, remoteNightKey, wallDefaultsOn, WAKE_MS } from '../src/wallScreen.ts'

test('isWallScreen: paired displays always are; other devices only with the switch on', () => {
  assert.equal(isWallScreen('display', {}), true)
  assert.equal(isWallScreen('display', { wallScreen: false }), true, 'a paired display cannot opt out')
  assert.equal(isWallScreen('admin', {}), false, 'a parent device is off by default')
  assert.equal(isWallScreen('admin', { wallScreen: true }), true)
  assert.equal(isWallScreen('', {}), false, 'scope not known yet')
})

test('device kinds: what a device is follows its owner, and round-trips through the picker', () => {
  const members = [{ id: 'alex', grownUp: true }, { id: 'leo' }]
  assert.equal(deviceKindOf({ kind: null, owner: 'shared' }, members), 'wall')
  assert.equal(deviceKindOf({ kind: null, owner: 'leo' }, members), 'kid')
  assert.equal(deviceKindOf({ owner: 'alex' }, members), 'grownup')
  assert.equal(deviceKindOf({ kind: 'kid', owner: 'leo' }, members), 'kid')
  assert.equal(deviceKindOf({ owner: null }, members), null, 'paired before owners')
  assert.equal(deviceKindValue({ owner: 'shared' }, members), 'wall')
  assert.equal(deviceKindValue({ owner: 'leo' }, members), 'kid:leo')
  assert.equal(deviceKindValue({ owner: null }, members), '')
  assert.equal(deviceKindValue({ owner: 'alex' }, members), 'grownup:alex', "a grown-up's everyday device")
  assert.equal(deviceKindValue({ kind: 'kid', owner: 'alex' }, members), 'grownup:alex', 'follows the owner once a kid becomes a grown-up')
  assert.deepEqual(parseDeviceKind('wall'), { kind: 'wall' })
  assert.deepEqual(parseDeviceKind('kid:leo'), { kind: 'kid', owner: 'leo' })
})

test('wallDefaultsOn: keep awake / idle reset default on for wall screens and kids, off for parents', () => {
  assert.equal(wallDefaultsOn(false, {}), true)
  assert.equal(wallDefaultsOn(true, {}), false)
  assert.equal(wallDefaultsOn(true, { wallScreen: true }), true)
})

const at = (h: number, m = 0) => new Date(2026, 8, 29, h, m)
const quiet = { quietFrom: '22:00', quietTo: '06:00' }

test('nightScreenDue: only on a wall screen, inside quiet hours that wrap past midnight', () => {
  for (const [h, want] of [[21, false], [22, true], [23, true], [0, true], [5, true], [6, false], [12, false]] as const) {
    assert.equal(nightScreenDue({ wall: true, ...quiet, now: at(h, h === 5 ? 59 : 0), lastActive: 0 }), want, `${h}:00`)
  }
  assert.equal(nightScreenDue({ wall: false, ...quiet, now: at(23), lastActive: 0 }), false, 'not a wall screen')
})

test('nightScreenDue: a same-day window, and quiet hours off', () => {
  assert.equal(nightScreenDue({ wall: true, quietFrom: '13:00', quietTo: '15:00', now: at(14), lastActive: 0 }), true)
  assert.equal(nightScreenDue({ wall: true, quietFrom: '13:00', quietTo: '15:00', now: at(23), lastActive: 0 }), false)
  assert.equal(nightScreenDue({ wall: true, quietFrom: null, quietTo: null, now: at(23), lastActive: 0 }), false)
})

test('nightScreenDue: a tap wakes it until WAKE_MS without a touch', () => {
  const now = at(23)
  assert.equal(nightScreenDue({ wall: true, ...quiet, now, lastActive: now.getTime() - 1000 }), false)
  assert.equal(nightScreenDue({ wall: true, ...quiet, now, lastActive: now.getTime() - WAKE_MS - 1 }), true)
})

const on = (since: string) => ({ on: true, since, until: '2099-01-01T00:00:00Z' })

test('remoteNightAction: Home Assistant starts and wakes wall screens, once per change', () => {
  assert.equal(remoteNightAction(undefined, on('a'), true), 'start', 'on when the wall loads: start')
  assert.equal(remoteNightAction(undefined, null, true), null, 'off when the wall loads: leave it alone')
  assert.equal(remoteNightAction('a', on('a'), true), null, 'still on after a local wake: no re-sleep')
  assert.equal(remoteNightAction('a', on('b'), true), 'start', 'a new "on": sleep again')
  assert.equal(remoteNightAction('a', null, true), 'stop', 'off (or run out): wake')
  assert.equal(remoteNightAction('', null, true), null)
  assert.equal(remoteNightAction(undefined, undefined, true), null, 'not polled yet')
  assert.equal(remoteNightAction(undefined, on('a'), false), null, 'not a wall screen')
  assert.equal(remoteNightKey(on('a')), 'a')
  assert.equal(remoteNightKey(null), '')
})

test('widgetParent: widgets hang under the key or app sign-in that made them; a Watch through the widgets; unknown is null', () => {
  const keys = [
    { id: 'phone', kind: null },
    { id: 'w1', kind: 'widgets', parentKeyId: 'phone' },
    { id: 'watch', kind: 'widgets', parentKeyId: 'w1' },
    { id: 'w2', kind: 'widgets', parentGrantId: 'g1' },
    { id: 'watch2', kind: 'widgets', parentKeyId: 'w2' },
    { id: 'old', kind: 'widgets' }, // made before Kinwall linked them
    { id: 'session', kind: 'widgets', parentKeyId: 'not-listed' }, // a passkey sign-in isn't in the key list
  ]
  assert.deepEqual(widgetParent(keys[1], keys), { keyId: 'phone' })
  assert.deepEqual(widgetParent(keys[2], keys), { keyId: 'phone' })
  assert.deepEqual(widgetParent(keys[3], keys), { grantId: 'g1' })
  assert.deepEqual(widgetParent(keys[4], keys), { grantId: 'g1' })
  assert.equal(widgetParent(keys[5], keys), null)
  assert.equal(widgetParent(keys[6], keys), null)
})

test('isNight: the one night-hours check, wrapping past midnight, off when unset or empty', () => {
  assert.equal(isNight(quiet, at(23)), true)
  assert.equal(isNight(quiet, at(5, 59)), true)
  assert.equal(isNight(quiet, at(6)), false)
  assert.equal(isNight({ quietFrom: null, quietTo: null }, at(23)), false)
  assert.equal(isNight({ quietFrom: '22:00', quietTo: '22:00' }, at(22)), false, 'an empty window')
})

test('nightScreenDue: walls rest only with Rest at night on (on unless turned off)', () => {
  assert.equal(nightScreenDue({ wall: true, ...quiet, nightRest: true, now: at(23), lastActive: 0 }), true)
  assert.equal(nightScreenDue({ wall: true, ...quiet, nightRest: false, now: at(23), lastActive: 0 }), false)
})

test('remindersHeld: at night while Hold reminders at night is on (on unless turned off)', () => {
  assert.equal(remindersHeld({ ...quiet }, at(23)), true)
  assert.equal(remindersHeld({ ...quiet, nightHoldReminders: false }, at(23)), false)
  assert.equal(remindersHeld({ ...quiet, nightHoldReminders: true }, at(12)), false, 'daytime')
})

test('idleWaitsForTyping: a wall waits for a focused text field up to 10 minutes; a phone always does', () => {
  assert.equal(idleWaitsForTyping(true, 2 * 60 * 1000), true)
  assert.equal(idleWaitsForTyping(true, IDLE_CEILING_MS), false, 'an abandoned form on the wall goes back Home')
  assert.equal(idleWaitsForTyping(false, 60 * 60 * 1000), true, 'a parent typing slowly never loses it')
})

test('idleWaits: unsaved changes in an open sheet hold the idle reset like typing does', () => {
  const two = 2 * 60 * 1000
  assert.equal(idleWaits({ wall: true, idleFor: two, typing: false, unsaved: false }), false, 'nothing open: back to Home')
  assert.equal(idleWaits({ wall: true, idleFor: two, typing: false, unsaved: true }), true, 'a half-made event stays put')
  assert.equal(idleWaits({ wall: false, idleFor: two, typing: false, unsaved: true }), true, "a kid's device keeps it too")
  assert.equal(idleWaits({ wall: true, idleFor: two, typing: true, unsaved: false }), true)
  assert.equal(idleWaits({ wall: true, idleFor: IDLE_CEILING_MS, typing: false, unsaved: true }), false, 'a wall lets go after 10 minutes')
  assert.equal(idleWaits({ wall: false, idleFor: 60 * 60 * 1000, typing: false, unsaved: true }), true, 'a personal device never loses it')
})

test("isSharedWall: only the family's own wall has the 10-minute ceiling, never a kid's or a grown-up's own device", () => {
  assert.equal(isSharedWall('display', null, {}), true, 'a paired wall (owner not set yet, or paired before owners)')
  assert.equal(isSharedWall('display', 'shared', {}), true, 'a paired wall')
  assert.equal(isSharedWall('display', 'leo', {}), false, "Leo's tablet")
  assert.equal(isSharedWall('display', 'alex', {}), false, "Alex's everyday device")
  assert.equal(isSharedWall('admin', 'alex', {}), false, "a parent's phone")
  assert.equal(isSharedWall('admin', null, { wallScreen: true }), true, 'a full-access device used as a wall screen')
  assert.equal(isSharedWall('display', 'leo', { cast: true }), true, 'a cast screen is on the wall')
  // Before: every paired device counted as a wall here (isWallScreen), so Leo's tablet dropped his text at 10 minutes.
  assert.equal(isWallScreen('display', {}), true, "isWallScreen still says a kid's tablet looks like a wall (night screen, polling)")
})

test("deviceKindSaid: a role change says what the device is now", () => {
  const members = [{ id: 'm3', name: 'Maya' }]
  assert.equal(deviceKindSaid('Kitchen wall', 'kid:m3', members), "Kitchen wall is now Maya's device")
  assert.equal(deviceKindSaid('Kitchen wall', 'wall', members), 'Kitchen wall is now shared by everyone')
  assert.equal(deviceKindSaid('Old tablet', 'kid:gone', members), 'Old tablet is now shared by everyone', "a member who's gone isn't named")
})

test('deviceKindHint: what the picked choice does, in words, for anyone', () => {
  const members = [{ id: 'm3', name: 'Maya' }, { id: 'm4', name: 'Leo', seesFamily: true }, { id: 'm1', name: 'Alex', seesFamily: true }, { id: 'm2', name: 'Sam' }]
  assert.equal(deviceKindHint('wall', members), 'Shows the whole family. Anyone can tick chores here.')
  assert.equal(deviceKindHint('kid:m3', members), "Maya's own device. It does things only as Maya. It shows only Maya's things.")
  assert.equal(deviceKindHint('kid:m4', members), "Leo's own device. It does things only as Leo. It shows the whole family.", 'their switch is on')
  assert.equal(deviceKindHint('grownup:m1', members), "Alex's own device. It does things only as Alex. It shows the whole family.")
  assert.equal(deviceKindHint('grownup:m2', members), "Sam's own device. It does things only as Sam. It shows only Sam's things.", 'a grown-up limited to them')
  assert.equal(deviceKindHint('kid:gone', members), '')
})

test('unknown identity uses the shared wall privacy ceiling', () => {
  assert.equal(isSharedWall('', null, {}), true)
  assert.equal(idleWaits({ wall: isSharedWall('', null, {}), idleFor: IDLE_CEILING_MS, typing: false, unsaved: true }), false)
})
