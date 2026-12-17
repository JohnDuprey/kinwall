import { routineChoreName } from './routineChores.ts'
import { schoolDomain } from './routineWebsites.ts'
import { mock } from './mock.ts'
import { demoReports } from './routineDemo.ts'
import { todayKeyInTz } from './date.ts'
import type { RoutineBonusGrant, RoutinePolicy, RoutineState } from './routineMode.ts'
const policies = new Map<string, RoutinePolicy>()
// Demo bonus Free time: Maya (m3) got 30 minutes from a grown-up ten minutes ago.
const grants = new Map<string, RoutineBonusGrant[]>([['m3', [{ id: 'demo-grant', source: 'parent', startsAt: new Date(Date.now() - 10 * 60_000).toISOString(), endsAt: new Date(Date.now() + 20 * 60_000).toISOString(), minutes: 30 }]]])
export async function mockRoutine(memberId: string, policy?: RoutinePolicy): Promise<RoutineState> {
  if (policy) {
    if ((policy.start ?? '00:00') >= policy.cutoff || policy.daySchedules?.some(day => day && day.start >= day.cutoff)) throw new Error('Routine mode must start before free time ends.')
    const domains = policy.allowedWebDomains.map(schoolDomain)
    if (domains.some(d => !d) || (policy.allowedWebsitesOnly && !domains.length)) throw new Error('Choose valid allowed websites before limiting browsing.')
    if (policy.schoolLinkDomains?.some(domain => !domains.includes(domain))) throw new Error('Website links must also be allowed websites.')
    const available = await mock.getRoutineChores(memberId)
    if (policy.requiredChoreIds?.some(id => !available.some(chore => chore.id === id))) throw new Error('Choose active chores assigned to this child.')
    policies.set(memberId, { ...policy, allowedWebDomains: [...new Set(domains as string[])] })
  }
  const settings = await mock.getSettings(), timezone = settings.timezone ?? 'America/New_York'
  const p = policies.get(memberId) ?? { enabled: true, appMode: 'selected' as const, cutoff: '23:59', allowedWebsitesOnly: false, allowedWebDomains: ['clever.com', 'www.clever.com', 'student.freckle.com'], schoolLinkDomains: ['clever.com'] }
  const date = todayKeyInTz(timezone)
  const chores = (await mock.getChoresDay(date)).filter(c => c.memberId === memberId)
  const required = p.requiredChoreIds == null ? chores : chores.filter(chore => p.requiredChoreIds!.includes(chore.id) || (!chore.rrule && !chore.repeatGoal && (p.requiredOneTimeChoreNames ?? []).some(name => routineChoreName(name) === routineChoreName(chore.title))))
  const remaining = required.filter(c => !c.completed).map(c => ({ id: c.id, title: c.title, completed: c.completed, pending: c.pending ?? false }))
  // Preview only: the production decision and absolute cutoff are computed on the server. Same
  // shape as the server (server/src/routine-mode.ts), so the app can enforce the demo's decisions.
  const now = new Date()
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  const schedule = p.daySchedules?.[weekday] ?? { start: p.start ?? '00:00', cutoff: p.cutoff }
  const [h, m] = schedule.cutoff.split(':').map(Number)
  const [sh, sm] = schedule.start.split(':').map(Number)
  const start = new Date(now); start.setHours(sh, sm, 0, 0)
  const before = now < start
  const cutoff = new Date(now); cutoff.setHours(h, m, 0, 0)
  const late = now >= cutoff
  // Bonus Free time, as the server merges it: the chain of free windows that now is in.
  const own = (grants.get(memberId) ?? []).filter(g => dateKeyOf(g.startsAt, timezone) === date)
  const midnight = new Date(now); midnight.setHours(24, 0, 0, 0)
  const latest = new Date(Math.min(midnight.getTime(), p.bonusLatest ? new Date(now).setHours(+p.bonusLatest.slice(0, 2), +p.bonusLatest.slice(3), 0, 0) : cutoff.getTime() + 3_600_000))
  let chainEnd: number | null = null
  for (const [a, b] of [[0, (remaining.length ? start : cutoff).getTime()], ...own.map(g => [Date.parse(g.startsAt), Date.parse(g.endsAt)])].filter(([a, b]) => a < b).sort((x, y) => x[0] - y[0]))
    if (chainEnd === null ? a <= +now && +now < b : a <= chainEnd) chainEnd = Math.max(chainEnd ?? b, b)
  const baseLocked = p.enabled && !before && (late || remaining.length > 0)
  const locked = p.enabled && baseLocked && chainEnd === null
  const saved = mock.savedFreeTime(memberId).map(r => r.freeMinutes!)
  const cap = p.bonusDailyCapMinutes === undefined ? 60 : p.bonusDailyCapMinutes
  const capRemaining = cap === null ? null : Math.max(0, cap - own.filter(g => g.source === 'reward').reduce((n, g) => n + g.minutes, 0))
  const placeAt = locked ? +now : chainEnd ?? +now
  const usableIndex = p.enabled && (!remaining.length || !!p.bonusBeforeChores) ? saved.findIndex(m => placeAt + m * 60_000 <= +latest && (capRemaining === null || capRemaining >= m)) : -1, usableNow = usableIndex >= 0
  return { ...p, start: p.start ?? '00:00', daySchedules: p.daySchedules ?? Array(7).fill(null), availableChores: await mock.getRoutineChores(memberId), effectiveStart: schedule.start, effectiveCutoff: schedule.cutoff, date, timezone, locked, reason: !p.enabled ? 'off' : before ? 'scheduled' : !baseLocked ? 'ready' : !locked ? 'bonus' : late ? 'bedtime' : 'routine', total: required.length, remaining, validUntil: (p.enabled && chainEnd !== null ? new Date(chainEnd) : before ? start : cutoff).toISOString(), checkedAt: now.toISOString(),
    bonus: { active: own.some(g => Date.parse(g.startsAt) <= +now && +now < Date.parse(g.endsAt)), until: !locked && chainEnd !== null ? new Date(chainEnd).toISOString() : null, grantedMinutesToday: own.reduce((n, g) => n + g.minutes, 0), bankedMinutes: saved.reduce((n, m) => n + m, 0), usableNow, nextMinutes: saved[Math.max(0, usableIndex)] ?? null, capRemaining, latest: latest.toISOString(), grants: own } }
}
const dateKeyOf = (iso: string, timezone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(iso))
const place = (state: RoutineState, minutes: number, stop: number) => {
  const startsAt = state.locked || !state.bonus?.until ? Date.now() : Date.parse(state.bonus.until)
  if (startsAt >= stop) throw new Error('There is no Free time left to give today.')
  const endsAt = Math.min(startsAt + minutes * 60_000, stop)
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), minutes: Math.round((endsAt - startsAt) / 60_000) }
}
export async function mockGrantFreeTime(memberId: string, minutes: number) {
  const state = await mockRoutine(memberId)
  if (!state.enabled) throw new Error('Routine mode is off for this child.')
  const midnight = new Date(); midnight.setHours(24, 0, 0, 0)
  grants.set(memberId, [...(grants.get(memberId) ?? []), { id: `demo-${Date.now()}`, source: 'parent', ...place(state, minutes, +midnight) }])
  return mockRoutine(memberId)
}
export async function mockEndFreeTime(memberId: string, grantId: string) {
  const now = Date.now(), list = [...(grants.get(memberId) ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const ended = list.find(g => g.id === grantId)
  if (!ended) throw new Error('not found')
  // As the server: later windows chained to this one move up to start when it ended.
  const end = Date.parse(ended.endsAt), freed = end - Math.max(Date.parse(ended.startsAt), Math.min(now, end))
  let chain = end
  grants.set(memberId, list.filter(g => g.id !== grantId).map(g => {
    if (freed <= 0 || Date.parse(g.startsAt) < end || Date.parse(g.startsAt) > chain) return g
    chain = Math.max(chain, Date.parse(g.endsAt))
    return { ...g, startsAt: new Date(Date.parse(g.startsAt) - freed).toISOString(), endsAt: new Date(Date.parse(g.endsAt) - freed).toISOString() }
  }))
  return mockRoutine(memberId)
}
export async function mockUseFreeTime(memberId: string) {
  const state = await mockRoutine(memberId), next = mock.savedFreeTime(memberId).find(r => r.freeMinutes === state.bonus?.nextMinutes)
  if (!next || !state.bonus?.usableNow) throw new Error("Saved Free time can't be used right now.")
  grants.set(memberId, [...(grants.get(memberId) ?? []), { id: `demo-${Date.now()}`, source: 'reward', ...place(state, next.freeMinutes!, Date.parse(state.bonus.latest)) }])
  mock.startSavedFreeTime(next.id)
  return mockRoutine(memberId)
}

// Fictional enrollment controls for the demo. In the iPhone/iPad app, the child's device is this
// one: its app choices and state are what it last reported (routineDemo.ts demoReport).
const enrolledDevices = new Map<string, boolean>()
export async function mockRoutineDevices(memberId: string): Promise<import('./routineDevices.ts').RoutineDevices> {
  const child = (await mock.getMembers()).find(member => member.id === memberId && !member.grownUp)
  if (!child) return { selection: null, devices: [] }
  const enrolled = enrolledDevices.get(memberId) !== false, report = demoReports()[memberId]
  const selection = report?.selection ?? null
  return { selection, devices: [{ id: `demo-ipad-${memberId}`, name: `${child.name} iPad`, enrolled, lastSeenAt: new Date().toISOString(),
    ...(report ? { platform: 'ios' as const, authorized: enrolled && report.authorized, appliedRevision: report.hasAppChoices ? selection?.revision ?? 0 : 0, locked: enrolled && report.locked } : { authorized: enrolled, appliedRevision: 0, locked: enrolled }) }] }
}
export async function mockRoutineEnrollment(memberId: string, deviceId: string, enrolled: boolean) {
  if (deviceId !== `demo-ipad-${memberId}`) throw new Error('Choose a child in your family.')
  enrolledDevices.set(memberId, enrolled)
  return { enrolled }
}
