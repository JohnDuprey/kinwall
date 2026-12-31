import { test } from 'node:test'
import assert from 'node:assert/strict'
import { familyLabel, sameNames, villageFamilies } from '../src/villageNames.ts'

test('villageNames: two families with the same name, ignoring case and spaces, show their web addresses', () => {
  const same = sameNames(villageFamilies({
    address: 'https://lake.example', name: 'Lake Family', nameConfirmed: true,
    links: [{ url: 'https://other-lake.example', name: 'lake  family' }, { url: 'https://hill.example', name: 'Hill Family' }],
    groups: [{ families: [{ url: 'https://lake.example', name: 'Lake Family' }, { url: 'https://hill.example', name: 'Hill Family' }] }],
  }))
  assert.equal(familyLabel({ url: 'https://other-lake.example', name: 'lake  family' }, same), 'lake  family (other-lake.example)')
  assert.equal(familyLabel({ url: 'https://lake.example', name: 'Lake Family' }, same), 'Lake Family (lake.example)', 'ours too')
  assert.equal(familyLabel({ url: 'https://hill.example', name: 'Hill Family' }, same), 'Hill Family', 'one family listed twice is not two')
})

test('villageNames: before our name is confirmed, ours is our address, so it matches nobody', () => {
  const same = sameNames(villageFamilies({ address: 'https://lake.example', name: 'Hill Family', nameConfirmed: false, links: [{ url: 'https://hill.example', name: 'Hill Family' }], groups: [] }))
  assert.equal(same.size, 0)
})

test('messages: the badge and where the new ones start', async () => {
  const { unreadBadge, firstUnread } = await import('../src/villageNames.ts')
  assert.deepEqual([0, 1, 9, 10, 42].map(unreadBadge), [null, '1', '9', '9+', '9+'])
  const c = [{ mine: false, createdAt: '2027-07-01T10:00:00Z' }, { mine: true, createdAt: '2027-07-01T11:00:00Z' }, { mine: false, createdAt: '2027-07-01T12:00:00Z' }]
  assert.equal(firstUnread(c, '2027-07-01T10:30:00Z'), 2, 'after what was read')
  assert.equal(firstUnread(c, '2027-07-01T12:00:00Z'), -1, 'all read')
  assert.equal(firstUnread(c, null), -1, 'everything new: no line above the first')
  assert.equal(firstUnread([c[0], { mine: true, createdAt: '2027-07-01T13:00:00Z' }], '2027-07-01T12:30:00Z'), -1, 'our own never count')
})
