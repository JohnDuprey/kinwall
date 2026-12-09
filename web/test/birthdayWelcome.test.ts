import { test } from 'node:test'
import assert from 'node:assert/strict'
import { birthdayToday, checkWelcome, checkedKey, dismissWelcome, needsCheck, shownWelcome, welcomeMemberId, welcomeScope, type WelcomeDeps } from '../src/birthdayWelcome.ts'
import { ApiError } from '../src/apiError.ts'

test('birthday: yearless, full dates, no birthday and leap-day convention', () => {
  assert.equal(birthdayToday('--12-02', '2026-12-02'), true)
  assert.equal(birthdayToday('1988-12-02', '2026-12-02'), true)
  assert.equal(birthdayToday(null, '2026-12-02'), false)
  assert.equal(birthdayToday('--12-03', '2026-12-02'), false)
  assert.equal(birthdayToday('--02-29', '2027-02-28'), true)
  assert.equal(birthdayToday('--02-29', '2028-02-28'), false)
  assert.equal(birthdayToday('--02-29', '2028-02-29'), true)
})

test('own devices greet their owner; shared screens greet whoever’s day is opened; parent devices only their owner', () => {
  assert.equal(welcomeMemberId('m1', null, false), 'm1')
  assert.equal(welcomeMemberId('m1', 'm3', false), 'm1')
  assert.equal(welcomeMemberId('m1', 'm3', true), 'm1', "a grown-up's own full-access phone greets them")
  assert.equal(welcomeMemberId(null, null, false), null)
  assert.equal(welcomeMemberId(null, 'm3', false), 'm3', 'a shared wall greets the opened day')
  assert.equal(welcomeMemberId(null, 'm3', true), null, "an unassigned parent device never uses up a kid's welcome")
})

/** One device talking to a server that behaves like routes/birthday-welcome.ts for that device. */
function device(serverDate = '2026-12-02') {
  const receipts = new Map<string, { date: string; dismissed: boolean }>()
  const calls = { claim: 0, dismiss: [] as string[] }
  const items = new Map<string, string>()
  const server = { date: serverDate, lose: false, fail: null as Error | null, dismissFails: false, scope: 'scope-a' }
  const deps: WelcomeDeps = {
    scope: () => server.scope,
    storage: { getItem: k => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v) } },
    claim: async (id) => {
      calls.claim++
      if (server.fail) throw server.fail
      const r = receipts.get(id)
      const show = !r || r.date !== server.date || !r.dismissed
      if (!r || r.date !== server.date) receipts.set(id, { date: server.date, dismissed: false })
      if (server.lose) throw new TypeError('Failed to fetch') // written on the server, the answer lost
      return { show, date: server.date, message: show ? 'Have a magical day!' : null }
    },
    dismiss: async (id, date) => {
      calls.dismiss.push(`${id}:${date}`)
      if (server.dismissFails) throw new TypeError('Failed to fetch')
      const r = receipts.get(id)
      if (r?.date === date) r.dismissed = true
    },
  }
  return { deps, calls, server, receipts, items }
}

test('a remount (language change) shows the same welcome without asking again', async () => {
  const d = device()
  const first = await checkWelcome('remount', '2026-12-02', d.deps)
  assert.deepEqual(first, { scope: 'scope-a', id: 'remount', date: '2026-12-02', message: 'Have a magical day!' })
  assert.equal(await checkWelcome('remount', '2026-12-02', d.deps), first)
  assert.equal(shownWelcome(d.deps, 'remount', '2026-12-02'), first, 'a new component reads it at once')
  assert.equal(d.calls.claim, 1)
})

test('overlapping checks share one claim', async () => {
  const d = device()
  const [a, b] = await Promise.all([checkWelcome('overlap', '2026-12-02', d.deps), checkWelcome('overlap', '2026-12-02', d.deps)])
  assert.equal(a, b)
  assert.equal(d.calls.claim, 1)
})

test('a day sheet closed while the claim was in flight shows the welcome next time it opens', async () => {
  const d = device()
  const inFlight = checkWelcome('closed', '2026-12-02', d.deps) // the sheet unmounts; nobody waits for it
  await inFlight
  assert.ok(shownWelcome(d.deps, 'closed', '2026-12-02'), 'kept for the next open')
})

test('a lost response: the server wrote the receipt, and this device gets it again', async () => {
  const d = device()
  d.server.lose = true
  assert.equal(await checkWelcome('lost', '2026-12-02', d.deps), undefined, 'retry later')
  d.server.lose = false
  assert.equal((await checkWelcome('lost', '2026-12-02', d.deps))?.message, 'Have a magical day!')
})

test("the server's day differs: nothing is settled, and it retries once the days agree", async () => {
  const d = device('2026-12-01') // this device's clock is ahead of the household's midnight
  assert.equal(await checkWelcome('midnight', '2026-12-02', d.deps), undefined)
  d.server.date = '2026-12-02'
  assert.ok(await checkWelcome('midnight', '2026-12-02', d.deps))
})

test('offline retries; a refused device (403) stops asking', async () => {
  const d = device()
  d.server.fail = new TypeError('Failed to fetch')
  assert.equal(await checkWelcome('offline', '2026-12-02', d.deps), undefined)
  d.server.fail = new ApiError(403, 'nope')
  assert.equal(await checkWelcome('offline', '2026-12-02', d.deps), null)
})

test('dismissing hides it, tells the server, and it stays shown for the day', async () => {
  const d = device()
  const w = (await checkWelcome('dismiss', '2026-12-02', d.deps))!
  const done = dismissWelcome(w, d.deps)
  assert.equal(shownWelcome(d.deps, 'dismiss', '2026-12-02'), null, 'hidden at once')
  await done
  assert.deepEqual(d.calls.dismiss, ['dismiss:2026-12-02'])
  assert.equal(await checkWelcome('dismiss', '2026-12-02', d.deps), null)
  assert.equal(d.calls.claim, 1, 'no need to ask once dismissed here')
  assert.ok(await checkWelcome('dismiss', '2027-12-02', (d.server.date = '2027-12-02', d.deps)), 'next birthday')
})

test('a failed acknowledgement keeps it dismissed here and is sent again', async () => {
  const d = device()
  const w = (await checkWelcome('ack', '2026-12-02', d.deps))!
  d.server.dismissFails = true
  await dismissWelcome(w, d.deps)
  assert.equal(d.receipts.get('ack')?.dismissed, false)
  assert.equal(await checkWelcome('ack', '2026-12-02', d.deps), null, 'not shown again on this device')
  d.server.dismissFails = false
  assert.equal(await checkWelcome('ack', '2026-12-02', d.deps), null)
  assert.equal(d.receipts.get('ack')?.dismissed, true, 'the server heard on the retry')
  const sent = d.calls.dismiss.length
  await checkWelcome('ack', '2026-12-02', d.deps)
  assert.equal(d.calls.dismiss.length, sent, 'no more acknowledgements once heard')
  assert.equal(d.calls.claim, 1)
})

test('a stale answer is kept for its own member and day, and dismissal acknowledges that one', async () => {
  const d = device()
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  const claim = d.deps.claim
  const slow = checkWelcome('stale-a', '2026-12-02', { ...d.deps, claim: async id => { await gate; return claim(id) } })
  // Meanwhile another member's day is open; the late answer for stale-a must not show as theirs.
  assert.equal(shownWelcome(d.deps, 'stale-b', '2026-12-02'), null)
  release()
  const w = (await slow)!
  assert.equal(shownWelcome(d.deps, 'stale-b', '2026-12-02'), null)
  assert.equal(shownWelcome(d.deps, 'stale-a', '2026-12-01'), null, 'nor on another day')
  await dismissWelcome(w, d.deps)
  assert.deepEqual(d.calls.dismiss, ['stale-a:2026-12-02'])
})

test('without storage (private mode) dismissal still reaches the server', async () => {
  const d = device()
  const deps = { ...d.deps, storage: null }
  const w = (await checkWelcome('private', '2026-12-02', deps))!
  await dismissWelcome(w, deps)
  assert.equal(await checkWelcome('private', '2026-12-02', deps), null)
})

/** The component's effect (BirthdayWelcome.tsx): skip unless needsCheck, then mark settled. */
function component(d: ReturnType<typeof device>, id: string, today = '2026-12-02') {
  let checked = ''
  return {
    async tick() {
      if (!needsCheck(d.deps, id, today, checked)) return 'skipped'
      const settled = checkedKey(d.deps, id, today)
      const result = await checkWelcome(id, today, d.deps)
      if (result !== undefined) checked = settled
      return result ? 'shown' : 'checked'
    },
    shown: () => shownWelcome(d.deps, id, today),
  }
}

test('component: a failed dismissal is retried on later ticks while mounted, then it stops', async () => {
  const d = device()
  const c = component(d, 'mounted')
  assert.equal(await c.tick(), 'shown')
  assert.equal(await c.tick(), 'skipped', 'settled: no more claims')
  d.server.dismissFails = true
  await dismissWelcome(c.shown()!, d.deps)
  assert.equal(c.shown(), null)
  assert.equal(await c.tick(), 'checked', 'the unacknowledged dismissal is retried (tick or online)')
  assert.equal(c.shown(), null, 'without showing it again')
  assert.equal(d.receipts.get('mounted')?.dismissed, false)
  d.server.dismissFails = false
  assert.equal(await c.tick(), 'checked')
  assert.equal(d.receipts.get('mounted')?.dismissed, true, 'the server heard')
  const sent = d.calls.dismiss.length
  assert.equal(await c.tick(), 'skipped')
  assert.equal(await c.tick(), 'skipped')
  assert.equal(d.calls.dismiss.length, sent, 'no more acknowledgements once heard')
  assert.equal(d.calls.claim, 1, 'never claimed again')
})

test('sign-in scope: a one-way hash that differs by key and by server', () => {
  const a = welcomeScope('https://kinwall.example/api/\nkw_aaaa')
  assert.match(a, /^[0-9a-f]{16}$/)
  assert.equal(a, welcomeScope('https://kinwall.example/api/\nkw_aaaa'))
  assert.notEqual(a, welcomeScope('https://kinwall.example/api/\nkw_bbbb'))
  assert.notEqual(a, welcomeScope('https://other.example/api/\nkw_aaaa'))
  assert.ok(!a.includes('kw_'))
})

test('sign-in change: a late answer stays with the old sign-in, and a new one asks for itself', async () => {
  const d = device()
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  const claim = d.deps.claim
  const old = checkWelcome('switch', '2026-12-02', { ...d.deps, claim: async id => { await gate; return claim(id) } })
  d.server.scope = 'scope-b' // signed out and in with another key (or re-paired, or another server) on this page
  release()
  assert.equal((await old)?.scope, 'scope-a')
  assert.equal(shownWelcome(d.deps, 'switch', '2026-12-02'), null, 'not shown for the new sign-in')
  const c = component(d, 'switch')
  const before = d.calls.claim
  await c.tick()
  assert.equal(d.calls.claim, before + 1, 'the new sign-in asks the server itself; no shared pending request')
})

test("sign-in change: an old sign-in's dismissal is never sent with the new key", async () => {
  const d = device()
  const w = (await checkWelcome('handoff', '2026-12-02', d.deps))!
  d.server.scope = 'scope-b'
  await dismissWelcome(w, d.deps)
  assert.deepEqual(d.calls.dismiss, [], 'not sent with the new key')
  const c = component(d, 'handoff')
  await c.tick()
  assert.deepEqual(d.calls.dismiss, [], "the new sign-in doesn't inherit the old one's dismissal")
  d.server.scope = 'scope-a'
  assert.equal(await checkWelcome('handoff', '2026-12-02', d.deps), null)
  assert.deepEqual(d.calls.dismiss, ['handoff:2026-12-02'], 'sent once the old sign-in is back')
})
