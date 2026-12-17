import type { RoutineAppSelection, RoutineNativeStatus } from './routineDevices.ts'

/** Try the demo in the iPhone/iPad app: one device plays both the grown-up and the sample child
 * (kinwall-mobile docs/ROUTINE-MODE.md). Which step of the walkthrough comes next. */
export function routineDemoStep(native: RoutineNativeStatus | null): 'approve' | 'choose' | 'child' {
  if (!native?.authorized && !native?.preview) return 'approve'
  return native.hasAppChoices ? 'child' : 'choose'
}

/** What this device last reported for a demo child, so Settings shows saved app choices and the
 * device's state (the demo has no server). Kept across an app relaunch; Leave demo clears it. */
export type DemoDeviceReport = { selection: RoutineAppSelection | null; authorized: boolean; locked: boolean; hasAppChoices: boolean; preview: boolean }
const REPORTS = 'kinwall.demoRoutine'
export function demoReports(): Record<string, DemoDeviceReport> {
  try { return JSON.parse(localStorage.getItem(REPORTS) ?? '{}') as Record<string, DemoDeviceReport> } catch { return {} }
}
export function demoReport(memberId: string, s: RoutineNativeStatus, now = new Date()): DemoDeviceReport | null {
  if (!s.demo || s.error) return null
  const reports = demoReports(), previous = reports[memberId]
  let selection = previous?.selection ?? null
  if (s.selectionSaved) selection = { revision: (selection?.revision ?? 0) + 1, selectedApps: s.selectedApps ?? 0, selectedCategories: s.selectedCategories ?? 0, allowedApps: s.allowedApps ?? 0, updatedAt: now.toISOString() }
  // The device no longer has the choices (a relaunch clears the demo on the device): neither do we.
  else if (s.hasAppChoices === false) selection = null
  const next = { selection, authorized: !!s.authorized, locked: !!s.locked, hasAppChoices: !!s.hasAppChoices || !!s.selectionSaved, preview: !!s.preview }
  try { localStorage.setItem(REPORTS, JSON.stringify({ ...reports, [memberId]: next })) } catch { /* private mode: this session only */ }
  return next
}
/** Apple's real picker is in use for this child: the sample app preview would contradict it. */
export const demoUsesApple = (memberId: string, native: RoutineNativeStatus | null): boolean => {
  const s = native?.demo ? native : demoReports()[memberId]
  return !!s?.authorized && !s.preview
}

/** "See it as Maya": the demo becomes the child's own device (mock.ts demoKid), without a reload,
 * so the sample chores and Free time stay as they are. */
const CHILD = 'kinwall.demoKid'
export const demoChild = (): string | null => { try { return sessionStorage.getItem(CHILD) } catch { return null } }
export function setDemoChild(memberId: string | null) {
  try { if (memberId) sessionStorage.setItem(CHILD, memberId); else sessionStorage.removeItem(CHILD) } catch { /* not kept */ }
}
/** Leave demo: nothing of the walkthrough stays on this device. */
export function clearDemoRoutine() {
  try { localStorage.removeItem(REPORTS) } catch { /* nothing kept */ }
  setDemoChild(null)
}
