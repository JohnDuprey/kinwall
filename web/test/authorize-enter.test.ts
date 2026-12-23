import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Approving an app (the mobile app's sign-in): Enter in the recovery code or admin API key field
// signs in, like tapping Continue, so each field and its button share a form.
const authorize = readFileSync(new URL('../src/Authorize.tsx', import.meta.url), 'utf8')

test('Enter in the recovery code field signs in with it', () => {
  assert.match(authorize, /<form onSubmit=\{e => \{ e\.preventDefault\(\); signIn\('recovery'\) \}\}>[\s\S]*?id="authorize-recovery"[\s\S]*?<button type="submit"[^>]*disabled=\{busy \|\| !recoveryValue\.trim\(\)\}[\s\S]*?<\/form>/)
})

test('Enter in the admin API key field signs in with it', () => {
  assert.match(authorize, /<form onSubmit=\{e => \{ e\.preventDefault\(\); signIn\('key'\) \}\}>[\s\S]*?id="authorize-key"[\s\S]*?<button type="submit"[^>]*disabled=\{busy \|\| !adminKeyValue\.trim\(\)\}[\s\S]*?<\/form>/)
})
