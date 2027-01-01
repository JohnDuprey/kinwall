import { test } from 'node:test'
import assert from 'node:assert/strict'
import { healthAccess, healthRedirect, healthHref, medicinesNavTab } from '../src/healthNavigation.ts'
import { startHash } from '../src/calendarViews.ts'
import { trackerKinds } from '../src/types.ts'
import { helpPath } from '../src/helpPage.ts'

test('Trackers and Health each follow their own feature switches', () => {
  for (const trackersReading of [false, true]) {
    for (const trackersMemories of [false, true]) {
      for (const trackersHealth of [false, true]) {
        const settings = { features: { trackersReading, trackersMemories, trackersHealth } }
        assert.deepEqual(trackerKinds(settings), [
          ...(trackersReading ? ['reading'] : []),
          ...(trackersMemories ? ['memories'] : []),
        ])
        assert.equal(healthAccess(trackersHealth, 'admin', false), trackersHealth ? 'available' : 'unavailable')
      }
    }
  }
})

test('old Health bookmarks, notification and web-view links preserve their whole query', () => {
  for (const suffix of ['', '?visit=v1', '?visit=visit%2F1&source=calendar', '?visit=']) {
    assert.equal(healthRedirect('#/trackers/health' + suffix, 'available', '#/home'), '#/health' + suffix)
    assert.equal(healthRedirect('#/health' + suffix, 'available', '#/home'), null)
  }
  assert.equal(healthRedirect('#/trackers/health/?visit=v1', 'available', '#/home'), '#/health?visit=v1')
  assert.equal(healthHref('a/b?c'), '#/health?visit=a%2Fb%3Fc')
  assert.equal(healthRedirect('#/trackers/library?book=b1', 'available', '#/home'), null)
})

test('Health links wait for identity and stay unavailable on kid, wall and cast devices', () => {
  assert.equal(healthAccess(true, '', false), 'pending')
  for (const [scope, wall] of [['display', false], ['display', true], ['admin', true], ['', true]] as const) {
    assert.equal(healthAccess(true, scope, wall), 'unavailable')
  }
  for (const path of ['#/health', '#/trackers/health']) {
    assert.equal(healthRedirect(path + '?visit=v1', 'pending', '#/home'), null)
    assert.equal(healthRedirect(path + '?visit=v1', 'unavailable', '#/home'), '#/home')
  }
})

test('Medicines highlights Health for grown-ups and retains the profile path for personal devices', () => {
  assert.equal(healthHref(), '#/health')
  assert.equal(medicinesNavTab('available', 'alex', null), 'health')
  assert.equal(medicinesNavTab('unavailable', 'maya', 'maya'), 'profile')
  assert.equal(medicinesNavTab('unavailable', 'alex', 'maya'), '')
  assert.equal(medicinesNavTab('pending', 'alex', null), '')
})

test('saved Trackers start keeps its page if available and otherwise opens Health when allowed', () => {
  const trackers = { key: 'trackers', href: '#/trackers' }
  const health = { key: 'health', href: '#/health' }
  assert.equal(startHash('trackers', undefined, [trackers, health], true), '#/trackers')
  assert.equal(startHash('trackers', undefined, [health], true), '#/health')
  assert.equal(startHash('trackers', undefined, [], true), '#/home')
  assert.equal(startHash('health', undefined, [], true), '#/home')
  assert.equal(startHash('health', undefined, [health], true), '#/health')
})

test('Health, Trackers and Medicines each have page help', () => {
  assert.equal(helpPath('#/health?visit=v1'), 'using/health')
  assert.equal(helpPath('#/trackers/health?visit=v1'), 'using/health')
  assert.equal(helpPath('#/trackers/library'), 'using/trackers')
  assert.equal(helpPath('#/medications/alex'), 'using/medications')
})
