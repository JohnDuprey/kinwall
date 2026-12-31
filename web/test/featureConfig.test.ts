import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FEATURE_ROWS } from '../src/featureConfig.ts'

test('feature settings include every household feature', () => {
  assert.deepEqual(FEATURE_ROWS.map(feature => feature.key), [
    'chores', 'lists', 'notes', 'messages', 'announcements', 'inbox', 'polls', 'checkIns',
    'meals', 'outings', 'trackersReading', 'trackersMemories', 'trackersHealth', 'paint', 'photos', 'contacts', 'upkeep', 'school', 'trips', 'village', 'newscast',
  ])
  assert.deepEqual([...new Set(FEATURE_ROWS.map(feature => feature.section))], ['Everyday', 'Spaces'], 'two headings, each once')
})
