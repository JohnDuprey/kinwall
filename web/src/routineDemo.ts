import type { RoutineNativeStatus } from './routineDevices.ts'

/** Try the demo in the iPhone/iPad app: one device plays both the grown-up and the sample child
 * (kinwall-mobile docs/ROUTINE-MODE.md). Which step of the walkthrough comes next. */
export function routineDemoStep(native: RoutineNativeStatus | null): 'approve' | 'choose' | 'child' {
  if (!native?.authorized && !native?.preview) return 'approve'
  return native.hasAppChoices ? 'child' : 'choose'
}
