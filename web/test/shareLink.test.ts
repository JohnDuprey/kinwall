// node --test test/ (npm test). Recipe links inside the app (shareLink.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROUTES, inAppShareHash, shareCodeOfHash } from '../src/shareLink.ts'

test('ROUTES tells the phone app #/r/ is here', () => {
  assert.ok(ROUTES.split(' ').includes('r'))
})

test('shareCodeOfHash reads #/r/{code}', () => {
  assert.equal(shareCodeOfHash('#/r/tuesday-tacos'), 'tuesday-tacos')
  assert.equal(shareCodeOfHash(`#/r/${encodeURIComponent('борщ')}?x=1`), 'борщ')
  assert.equal(shareCodeOfHash('#/r/'), null)
  assert.equal(shareCodeOfHash('#/meals?recipe=r1'), null)
  assert.equal(shareCodeOfHash('#/r/%E0%A4'), null, 'broken encoding')
})

test('inAppShareHash: only this server\u2019s recipe pages', () => {
  const here = 'https://ourfamily.kinwall.family'
  assert.equal(inAppShareHash('https://ourfamily.kinwall.family/r/tuesday-tacos', here), '#/r/tuesday-tacos')
  assert.equal(inAppShareHash('/r/AbC_123', here), '#/r/AbC_123')
  assert.equal(inAppShareHash('https://smiths.kinwall.family/r/tuesday-tacos', here), null, "another family's page stays public")
  assert.equal(inAppShareHash('https://ourfamily.kinwall.family/r/tacos/image', here), null)
  assert.equal(inAppShareHash('https://ourfamily.kinwall.family/#/meals', here), null)
})

test('a family-only link\u2019s preview code never reaches the app route', () => {
  assert.equal(inAppShareHash('https://ourfamily.kinwall.family/r/tuesday-tacos?p=AbC_123', 'https://ourfamily.kinwall.family'), '#/r/tuesday-tacos')
  assert.equal(shareCodeOfHash('#/r/tuesday-tacos?p=AbC_123'), 'tuesday-tacos')
})
