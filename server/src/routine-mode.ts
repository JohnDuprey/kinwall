import { zonedTimeToUtc } from './recurrence.ts';
import { todayInTz } from './routes/members.ts';
import { routineChoreName } from './routine-chores.ts';
import { shiftGoalDate } from './chore-goal.ts';
export type RoutinePolicy = { bonusLatest?: string | null; bonusBeforeChores?: boolean; bonusDailyCapMinutes?: number | null; enabled: boolean; appMode?: 'selected' | 'all'; cutoff: string; requiredChoreIds?: string[] | null; requiredOneTimeChoreNames?: string[]; start?: string; daySchedules?: ({ start: string; cutoff: string } | null)[]; allowedWebsitesOnly?: boolean; allowedWebDomains?: string[]; schoolLinkDomains?: string[] };
export { schoolDomain } from './routine-websites.ts';
export type RoutineChore = { id: string; title: string; completed: boolean; pending: boolean; oneTime?: boolean };
/** A window of bonus Free time, [startsAt, endsAt) in UTC, placed when it was granted or used. */
export type BonusGrant = { id: string; source: 'parent' | 'reward'; startsAt: string; endsAt: string; minutes: number };
/** Today's unrevoked grants, and the minutes of each saved Free time reward, oldest first. */
export type BonusInput = { grants: BonusGrant[]; banked: number[] };
const MINUTE = 60_000;
/** The chores Free time needs: every one when no selection is saved (null), else the selected ids
 * and one-time chores by name. Also marks them on the Chores page (GET /api/chores/day freeTime). */
export function requiredRoutineChores<T extends Pick<RoutineChore, 'id' | 'title' | 'oneTime'>>(policy: Pick<RoutinePolicy, 'requiredChoreIds' | 'requiredOneTimeChoreNames'>, chores: T[]): T[] {
  const names = new Set((policy.requiredOneTimeChoreNames ?? []).map(routineChoreName));
  return policy.requiredChoreIds == null ? chores : chores.filter(chore => policy.requiredChoreIds!.includes(chore.id) || (chore.oneTime && names.has(routineChoreName(chore.title))));
}
/** Conditions use the household clock, never a child-provided date or completion list. Free time
 * is the chain of windows (before the start, start to cutoff once chores are done, and grants)
 * that `now` is in; a grant that touches the end of the chain extends it. */
export function evaluateRoutine(policy: RoutinePolicy, chores: RoutineChore[], timezone: string, now = new Date(), bonus: BonusInput = { grants: [], banked: [] }) {
  const date = todayInTz(timezone, now);
  const [y, mo, d] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const schedule = policy.daySchedules?.[weekday] ?? { start: policy.start ?? '00:00', cutoff: policy.cutoff };
  const [h, mi] = schedule.cutoff.split(':').map(Number);
  const [sh, sm] = schedule.start.split(':').map(Number);
  const start = zonedTimeToUtc({ y, mo: mo - 1, d, h: sh, mi: sm, s: 0 }, timezone);
  const cutoff = zonedTimeToUtc({ y, mo: mo - 1, d, h, mi, s: 0 }, timezone);
  const required = requiredRoutineChores(policy, chores);
  const remaining = required.filter(chore => !chore.completed);
  const beforeStart = now < start;
  const afterCutoff = now >= cutoff;
  const baseLocked = policy.enabled && !beforeStart && (afterCutoff || remaining.length > 0);
  const [ty, tmo, td] = shiftGoalDate(date, 1).split('-').map(Number);
  const midnight = zonedTimeToUtc({ y: ty, mo: tmo - 1, d: td, h: 0, mi: 0, s: 0 }, timezone);
  const [lh, lm] = (policy.bonusLatest ?? '').split(':').map(Number);
  const latest = new Date(Math.min(midnight.getTime(), policy.bonusLatest ? zonedTimeToUtc({ y, mo: mo - 1, d, h: lh, mi: lm, s: 0 }, timezone).getTime() : cutoff.getTime() + 60 * MINUTE));
  const windows = [[0, (remaining.length ? start : cutoff).getTime()], ...bonus.grants.map(g => [Date.parse(g.startsAt), Date.parse(g.endsAt)])].filter(([a, b]) => a < b).sort((a, b) => a[0] - b[0]);
  let chainEnd: number | null = null;
  for (const [a, b] of windows) {
    if (chainEnd === null ? a <= now.getTime() && now.getTime() < b : a <= chainEnd) chainEnd = Math.max(chainEnd ?? b, b);
  }
  const locked = policy.enabled && (baseLocked && chainEnd === null);
  const cap = policy.bonusDailyCapMinutes === undefined ? 60 : policy.bonusDailyCapMinutes;
  const capRemaining = cap === null ? null : Math.max(0, cap - bonus.grants.filter(g => g.source === 'reward').reduce((n, g) => n + g.minutes, 0));
  const placeAt = locked ? now.getTime() : chainEnd ?? now.getTime();
  // Use starts the oldest saved reward that fits whole: before the latest and within today's cap.
  const fits = (minutes: number) => placeAt + minutes * MINUTE <= latest.getTime() && (capRemaining === null || capRemaining >= minutes);
  const usableIndex = policy.enabled && (remaining.length === 0 || !!policy.bonusBeforeChores) ? bonus.banked.findIndex(fits) : -1;
  const usableNow = usableIndex >= 0;
  return { ...policy, requiredOneTimeChoreNames: policy.requiredOneTimeChoreNames ?? [], requiredChoreIds: policy.requiredChoreIds ?? null, appMode: policy.appMode ?? 'selected', allowedWebsitesOnly: policy.allowedWebsitesOnly ?? false, allowedWebDomains: policy.allowedWebDomains ?? [], schoolLinkDomains: policy.schoolLinkDomains ?? policy.allowedWebDomains ?? [], start: policy.start ?? '00:00', daySchedules: policy.daySchedules ?? Array(7).fill(null), effectiveStart: schedule.start, effectiveCutoff: schedule.cutoff, date, timezone, locked,
    reason: !policy.enabled ? 'off' : beforeStart ? 'scheduled' : !baseLocked ? 'ready' : !locked ? 'bonus' : afterCutoff ? 'bedtime' : 'routine',
    remaining, total: required.length, validUntil: (policy.enabled && chainEnd !== null ? new Date(chainEnd) : beforeStart ? start : cutoff).toISOString(), checkedAt: now.toISOString(),
    bonusLatest: policy.bonusLatest ?? null, bonusBeforeChores: !!policy.bonusBeforeChores, bonusDailyCapMinutes: cap,
    bonus: { active: bonus.grants.some(g => Date.parse(g.startsAt) <= now.getTime() && now.getTime() < Date.parse(g.endsAt)), until: !locked && chainEnd !== null ? new Date(chainEnd).toISOString() : null,
      grantedMinutesToday: bonus.grants.reduce((n, g) => n + g.minutes, 0), bankedMinutes: bonus.banked.reduce((n, m) => n + m, 0), usableNow, nextMinutes: bonus.banked[Math.max(0, usableIndex)] ?? null, capRemaining, latest: latest.toISOString(), midnight: midnight.toISOString(), usableIndex,
      grants: bonus.grants.map(({ id, source, startsAt, endsAt, minutes }) => ({ id, source, startsAt, endsAt, minutes })) } };
}
export type RoutineDecision = ReturnType<typeof evaluateRoutine>;
/** Where new Free time goes: after the current chain when Free time is on, else from now. A
 * reward must fit whole before the policy's latest; a grown-up's time is cut at midnight. null when
 * it can't be placed. `minutes` is what was actually placed. */
export function placeGrant(decision: RoutineDecision, minutes: number, source: BonusGrant['source'], now = new Date()) {
  const startsAt = decision.locked || !decision.bonus.until ? now.getTime() : Date.parse(decision.bonus.until);
  const stop = Date.parse(source === 'reward' ? decision.bonus.latest : decision.bonus.midnight);
  if (startsAt >= stop || (source === 'reward' && startsAt + minutes * MINUTE > stop)) return null;
  const endsAt = Math.min(startsAt + minutes * MINUTE, stop);
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), minutes: Math.round((endsAt - startsAt) / MINUTE) };
}
