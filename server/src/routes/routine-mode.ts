import { people } from '../pets.ts';
import type { KinwallDb } from '../db.ts';
import { cachedChoreRead } from '../chore-read-cache.ts';
import {loadAway,effectiveChore} from '../away.ts';
import {zonedTimeToUtc} from '../recurrence.ts';
import {shiftGoalDate} from '../chore-goal.ts';
import { schoolworkVisibleSql } from '../schoolwork.ts';
import { schoolworkOff } from '../school-days.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Context } from 'hono';
import type { Env } from '../env.ts';
import { notifyChoreApproval } from '../notify.ts';
import { words } from '../i18n.ts';
import { deviceOwner, requestKey } from '../auth.ts';
import { ErrorSchema } from '../schemas.ts';
import { dueOnDate, type ChoreRow } from './chores.ts';
import { todayInTz } from './members.ts';
import { householdTz } from '../sync.ts';
import { readFeatures } from './settings.ts';
import { evaluateRoutine, placeGrant, requiredRoutineChores, schoolDomain } from '../routine-mode.ts';
import { stored } from '../i18n.ts';
import { emit } from '../bus.ts';
import { oneTimeRoutineChore, routineChoreNames, routineChoreSelection } from '../routine-chores.ts';

/** A child's live chores and today's completions: polled by the child's iPhone, so it reads only
 * those rows (test/query-plans.test.ts). Binds: today's date, the child. */
export const ROUTINE_CHORES_SQL = `SELECT c.*, cc.status AS completion_status, EXISTS (SELECT 1 FROM chore_completions done WHERE done.chore_id = c.id AND done.status = 'approved') AS approved_once FROM chores c LEFT JOIN chore_completions cc ON cc.chore_id = c.id AND cc.date = ? WHERE ${schoolworkVisibleSql("c")} AND c.member_id = ? AND c.active = 1 AND c.archived = 0 ORDER BY c.sort, c.created_at`;
/** The saved selection's chores by id, archived ones too (a done one-time chore becomes its name).
 * Binds: the child, the selected ids as JSON. */
export const ROUTINE_SELECTED_SQL = `SELECT c.* FROM json_each(?2) j CROSS JOIN chores c ON c.id = j.value WHERE ${schoolworkVisibleSql("c")} AND c.member_id = ?1`;
/** Today's unrevoked bonus Free time for a child. Binds: the child, today's date. */
export const ROUTINE_BONUS_SQL = 'SELECT id, source, starts_at, ends_at, minutes FROM routine_bonus_grants WHERE member_id = ? AND date = ? AND revoked_at IS NULL ORDER BY starts_at';
/** Free time rewards a child has bought and not used yet, oldest first. Binds: the child. */
export const ROUTINE_BANKED_SQL = "SELECT id, free_minutes FROM reward_redemptions WHERE member_id = ? AND status = 'approved' AND free_minutes IS NOT NULL ORDER BY requested_at";
export const routineModeRoutes = createRouter();
/** A child's chores on a day: their own and any handed to them (away days), without ones they're
 * away from, and those due that day (school-off days dropped unless already ticked, optional days
 * always). Routine mode and
 * the holiday countdown's chores gate (countdown.ts) both count these. */
export async function childChoresOn(db: KinwallDb, memberId: string, date: string, timezone: string) {
  return cachedChoreRead(db, JSON.stringify(['routine', memberId, date, timezone]), async () => {
  const { results: baseActive } = await db.prepare(ROUTINE_CHORES_SQL).bind(date, memberId).all<ChoreRow & { completion_status: string | null; approved_once: number }>();
  const away=await loadAway(db,date,date);
  const incoming=(await db.prepare(`SELECT c.*,cc.status AS completion_status,0 AS approved_once FROM chores c JOIN away_rules r ON r.chore_id=c.id LEFT JOIN chore_completions cc ON cc.chore_id=c.id AND cc.date=? WHERE r.kind='handoff' AND r.to_member_id=? AND r.start_date<=? AND r.end_date>=? AND c.active=1 AND c.archived=0`).bind(date,memberId,date,date).all<ChoreRow & {completion_status:string|null;approved_once:number}>()).results;
  const active=[...new Map([...baseActive,...incoming].map(r=>[r.id,r])).values()].filter(r=>away.forMember(r,date,memberId));
  const noSchool = await schoolworkOff(db, date, date, active, away);
  // Optional today (only required on school days): never holds Free time, ticked or not.
  const chores = active.filter(row => dueOnDate(row, date, timezone) && !noSchool.optional(row, date) && (row.completion_status === 'approved' || row.completion_status === 'pending' || !noSchool(row, date))).map(row => ({ id: row.id, title: row.title, oneTime: oneTimeRoutineChore(row), completed: row.completion_status === 'approved', pending: row.completion_status === 'pending' }));
  return { active, incoming, chores };
  });
}
type SavedSelection = { required_chore_ids: string | null; required_one_time_names: string } | null;
/** A child's saved Free time selection (null ids = every chore), with chores handed to them added. */
async function routineSelection(db: KinwallDb, memberId: string, policy: SavedSelection, incoming: { id: string }[]) {
  const ids: string[] | null = policy?.required_chore_ids == null ? null : JSON.parse(policy.required_chore_ids);
  const selected = ids?.length ? (await db.prepare(ROUTINE_SELECTED_SQL).bind(memberId, JSON.stringify(ids)).all<ChoreRow>()).results : [];
  const selection = routineChoreSelection(ids, JSON.parse(policy?.required_one_time_names ?? '[]'), selected);
  if (selection.requiredChoreIds !== null) selection.requiredChoreIds = [...new Set([...selection.requiredChoreIds, ...incoming.map(r => r.id)])];
  return selection;
}
/** Kids with routine mode on and their saved selection, for freeTimeChores. No binds. */
export const ROUTINE_ON_SQL = "SELECT r.member_id, r.required_chore_ids, r.required_one_time_names FROM routine_mode r JOIN members m ON m.id = r.member_id AND m.grown_up = 0 AND m.kind = 'person' WHERE r.enabled = 1";
export type RoutineOn = { member_id: string; required_chore_ids: string | null; required_one_time_names: string };
/** For each of these kids (ROUTINE_ON_SQL), the ids of the chores Free time needs on `date`: the
 * same ones GET /api/routine-mode counts in total and remaining. */
export async function freeTimeChores(db: KinwallDb, date: string, timezone: string, kids: RoutineOn[]): Promise<Map<string, Set<string>>> {
  return new Map(await Promise.all(kids.map(async policy => {
    const { incoming, chores } = await childChoresOn(db, policy.member_id, date, timezone);
    const selection = await routineSelection(db, policy.member_id, policy, incoming);
    return [policy.member_id, new Set(requiredRoutineChores(selection, chores).map(chore => chore.id))] as const;
  })));
}
const Domains = z.array(z.preprocess(value => typeof value === 'string' ? schoolDomain(value) : value, z.string())).max(40).transform(values => [...new Set(values)]);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const DaySchedule = z.object({ start: Time, cutoff: Time }).refine(value => value.start < value.cutoff, { message: stored('error', 'Routine mode must start before free time ends.') });
const Policy = z.object({ enabled: z.boolean(), appMode: z.enum(['selected', 'all']).default('selected'), cutoff: Time, start: Time.default('00:00'), daySchedules: z.array(DaySchedule.nullable()).length(7).optional(),
  requiredChoreIds: z.array(z.string().min(1).max(100)).max(200).nullable().default(null).transform(ids => ids === null ? null : [...new Set(ids)]),
  requiredOneTimeChoreNames: z.array(z.string().trim().min(1).max(200)).max(200).transform(routineChoreNames).optional(),
  allowedWebsitesOnly: z.boolean().default(false),
  allowedWebDomains: Domains.default([]),
  schoolLinkDomains: Domains.optional(),
  bonusLatest: Time.nullable().optional().openapi({ description: 'Free time rewards stop at this household time (HH:MM). null = an hour after the cutoff. Left out: unchanged.' }),
  bonusBeforeChores: z.boolean().optional().openapi({ description: 'Free time rewards can be used before chores are done. Left out: unchanged (default false).' }),
  bonusDailyCapMinutes: z.number().int().min(5).max(480).nullable().optional().openapi({ description: 'Most Free time reward minutes a child can use in a day; null = no cap. Left out: unchanged (default 60). Parent grants never count.' }),
});
const PolicyInput = Policy.refine(p => p.start < p.cutoff, { message: stored('error', 'Routine mode must start before free time ends.') }).refine(p => !p.schoolLinkDomains || p.schoolLinkDomains.every(domain => p.allowedWebDomains.includes(domain)), { message: stored('error', 'Website links must also be allowed websites.') }).refine(p => !p.allowedWebsitesOnly || p.allowedWebDomains.length > 0, { message: stored('error', 'Add at least one allowed website before limiting browsing.') });
const Params = z.object({ memberId: z.string() });
const BonusGrantSchema = z.object({ id: z.string(), source: z.enum(['parent', 'reward']), startsAt: z.string(), endsAt: z.string(), minutes: z.number() });
export const BonusSchema = z.object({ active: z.boolean().openapi({ description: 'Now is inside a bonus window.' }), until: z.string().nullable().openapi({ description: 'When the current Free time ends (bonus included); null while locked.' }),
  grantedMinutesToday: z.number(), bankedMinutes: z.number().openapi({ description: 'Free time reward minutes bought and not used yet.' }), usableNow: z.boolean().openapi({ description: 'A saved Free time reward can start now: the oldest one that fits whole before the latest and within the daily cap.' }), nextMinutes: z.number().nullable().openapi({ description: 'Minutes of the saved reward Use would start (the oldest saved one when none can start now).' }),
  capRemaining: z.number().nullable(), latest: z.string().openapi({ description: 'When Free time rewards stop today (ISO).' }), grants: z.array(BonusGrantSchema) }).openapi('RoutineBonus');
const State = Policy.extend({ enrolled: z.boolean(), enrollmentRevision: z.number().int().min(0), appChoicesAfterRevision: z.number().int().min(0), availableChores: z.array(z.object({ id: z.string(), title: z.string(), oneTime: z.boolean() })), effectiveStart: z.string(), effectiveCutoff: z.string(), date: z.string(), timezone: z.string(), locked: z.boolean(), reason: z.string(), total: z.number(),
  remaining: z.array(z.object({ id: z.string(), title: z.string(), completed: z.boolean(), pending: z.boolean() })), validUntil: z.string(), checkedAt: z.string(),
  bonusLatest: z.string().nullable(), bonusBeforeChores: z.boolean(), bonusDailyCapMinutes: z.number().nullable(), bonus: BonusSchema.openapi({ description: "Bonus Free time. reason 'bonus' means unlocked only because of it." }) });
const errors = { 400: { description: 'Invalid routine settings', content: { 'application/json': { schema: ErrorSchema } } }, 403: { description: 'Parent or own child device required', content: { 'application/json': { schema: ErrorSchema } } }, 404: { description: 'Child not found', content: { 'application/json': { schema: ErrorSchema } } } };
/** The decision a child's device acts on; also returned after a grant, revoke or use. */
async function decide(c: Context<{ Bindings: Env }>, memberId: string) {
  const key = await requestKey(c);
  const enrollment = key?.id && key.scope !== 'admin' ? await c.env.DB.prepare('SELECT enrolled, revision, choices_after_revision FROM routine_device_enrollments WHERE key_id = ? AND member_id = ?').bind(key.id, memberId).first<{ enrolled: number; revision: number; choices_after_revision: number }>() : null;
  const timezone = await householdTz(c.env.DB), date = todayInTz(timezone);
  const policy = await c.env.DB.prepare('SELECT enabled, app_mode, cutoff, allowed_websites_only, allowed_web_domains, school_link_domains, start, day_schedules, required_chore_ids, required_one_time_names, bonus_latest, bonus_before_chores, bonus_daily_cap FROM routine_mode WHERE member_id = ?').bind(memberId).first<{ enabled: number; app_mode: 'selected' | 'all'; cutoff: string; allowed_websites_only: number; allowed_web_domains: string; school_link_domains: string | null; start: string; day_schedules: string | null; required_chore_ids: string | null; required_one_time_names: string; bonus_latest: string | null; bonus_before_chores: number; bonus_daily_cap: number | null }>();
  const { active, incoming, chores } = await childChoresOn(c.env.DB, memberId, date, timezone);
  const selection = await routineSelection(c.env.DB, memberId, policy, incoming);
  const [grants, banked] = await c.env.DB.batch<{ id: string; source: 'parent' | 'reward'; starts_at: string; ends_at: string; minutes: number } | { id: string; free_minutes: number }>([c.env.DB.prepare(ROUTINE_BONUS_SQL).bind(memberId, date), c.env.DB.prepare(ROUTINE_BANKED_SQL).bind(memberId)]);
  const bankedRows = banked.results as { id: string; free_minutes: number }[];
  const decision = evaluateRoutine({ enabled: enrollment?.enrolled !== 0 && !!policy?.enabled && (await readFeatures(c.env.DB)).chores, ...selection, appMode: policy?.app_mode ?? 'selected', cutoff: policy?.cutoff ?? '19:30', start: policy?.start ?? '00:00', daySchedules: policy?.day_schedules ? JSON.parse(policy.day_schedules) : undefined, allowedWebsitesOnly: !!policy?.allowed_websites_only, allowedWebDomains: JSON.parse(policy?.allowed_web_domains ?? '[]') as string[], schoolLinkDomains: policy?.school_link_domains == null ? undefined : JSON.parse(policy.school_link_domains) as string[],
    bonusLatest: policy?.bonus_latest ?? null, bonusBeforeChores: !!policy?.bonus_before_chores, bonusDailyCapMinutes: policy ? policy.bonus_daily_cap : 60 }, chores, timezone, new Date(),
  { grants: (grants.results as { id: string; source: 'parent' | 'reward'; starts_at: string; ends_at: string; minutes: number }[]).map(g => ({ id: g.id, source: g.source, startsAt: g.starts_at, endsAt: g.ends_at, minutes: g.minutes })), banked: bankedRows.map(r => r.free_minutes) });
  const tomorrow=shiftGoalDate(date,1),[y,mo,d]=tomorrow.split('-').map(Number);
  const midnight=zonedTimeToUtc({y,mo:mo-1,d,h:0,mi:0,s:0},timezone);
  if(new Date(decision.validUntil)>midnight||new Date(decision.validUntil)<=new Date())decision.validUntil=midnight.toISOString();
  // Older child apps infer future schedule-only grants from an empty ID list. Name rules
  // still require a fresh server decision; parent reads retain the exact editable selection.
  const deviceRequiredIds = key?.scope === 'display' && selection.requiredOneTimeChoreNames.length ? null : decision.requiredChoreIds;
  const { midnight: _midnight, usableIndex: _usable, ...bonus } = decision.bonus;
  return { decision, banked: bankedRows, body: { ...decision, bonus, requiredChoreIds: deviceRequiredIds, enrolled: enrollment?.enrolled !== 0, enrollmentRevision: enrollment?.revision ?? 0, appChoicesAfterRevision: enrollment?.choices_after_revision ?? 0, availableChores: active.filter(chore => !oneTimeRoutineChore(chore) || !chore.approved_once).map(chore => ({ id: chore.id, title: chore.title, oneTime: oneTimeRoutineChore(chore) })) } };
}
/** What a wall screen sees (a display key nobody owns): where a kid stands with Free time and when it
 * ends, nothing that sets it up (apps, websites, enrollment, chores to pick, bonus rules). */
const Status = State.pick({ enabled: true, date: true, timezone: true, locked: true, reason: true, total: true, remaining: true, validUntil: true, checkedAt: true, effectiveStart: true, effectiveCutoff: true, start: true, cutoff: true })
  .extend({ readOnly: z.literal(true), bonus: BonusSchema.pick({ active: true, until: true, grantedMinutesToday: true }) }).openapi('RoutineStatus');
const statusOnly = (body: z.infer<typeof State>): z.infer<typeof Status> => ({ readOnly: true, enabled: body.enabled, date: body.date, timezone: body.timezone, locked: body.locked, reason: body.reason, total: body.total, remaining: body.remaining, validUntil: body.validUntil, checkedAt: body.checkedAt, effectiveStart: body.effectiveStart, effectiveCutoff: body.effectiveCutoff, start: body.start, cutoff: body.cutoff, bonus: { active: body.bonus.active, until: body.bonus.until, grantedMinutesToday: body.bonus.grantedMinutesToday } });
const isChild = (c: Context<{ Bindings: Env }>, memberId: string) => c.env.DB.prepare('SELECT id FROM members WHERE id = ? AND grown_up = 0 AND kind = \'person\'').bind(memberId).first();
routineModeRoutes.openapi(createRoute({ method: 'get', path: '/api/routine-mode/{memberId}', tags: ['Chores'], summary: "Routine mode decision for a child, using approved chores due today. A wall screen (a display key nobody owns) gets the status only (RoutineStatus, readOnly: true).", security: [{ Bearer: [] }], request: { params: Params }, responses: { 200: { description: 'Current decision', content: { 'application/json': { schema: z.union([State, Status]) } } }, ...errors } }), async c => {
  const { memberId } = c.req.valid('param');
  const scope = (await requestKey(c))?.scope, owner = await deviceOwner(c);
  const wall = scope === 'display' && !owner;
  if (scope !== 'admin' && owner !== memberId && !wall) return c.json({ error: stored('error', 'This device can only read its own routine.') }, 403);
  if (!await isChild(c, memberId)) return c.json({ error: stored('error', 'Choose a child in your family.') }, 404);
  c.header('Cache-Control', 'no-store');
  const { body } = await decide(c, memberId);
  return c.json(wall ? statusOnly(body) : body, 200);
});
routineModeRoutes.openapi(createRoute({ method: 'put', path: '/api/routine-mode/{memberId}', middleware: [people('param:memberId')] as const, tags: ['Chores'], summary: 'Parent: enable routine mode and set its household-time cutoff', security: [{ Bearer: [] }], request: { params: Params, body: { content: { 'application/json': { schema: PolicyInput } } } }, responses: { 200: { description: 'Saved policy', content: { 'application/json': { schema: Policy } } }, ...errors } }), async c => {
  if ((await requestKey(c))?.scope !== 'admin') return c.json({ error: stored('error', 'A grown-up must change routine mode.') }, 403);
  const { memberId } = c.req.valid('param');
  if (!await c.env.DB.prepare('SELECT id FROM members WHERE id = ? AND grown_up = 0 AND kind = \'person\'').bind(memberId).first()) return c.json({ error: stored('error', 'Choose a child in your family.') }, 404);
  const input = c.req.valid('json');
  const previous = input.requiredOneTimeChoreNames === undefined && input.requiredChoreIds !== null ? await c.env.DB.prepare('SELECT required_one_time_names FROM routine_mode WHERE member_id = ?').bind(memberId).first<{ required_one_time_names: string }>() : null;
  let policy = { ...input, requiredOneTimeChoreNames: input.requiredOneTimeChoreNames ?? JSON.parse(previous?.required_one_time_names ?? '[]') as string[] };
  if (policy.requiredChoreIds?.length) {
    const { results } = await c.env.DB.prepare(`SELECT id, title, rrule, repeat_goal FROM chores WHERE ${schoolworkVisibleSql()} AND member_id = ? AND active = 1 AND archived = 0 AND id IN (${policy.requiredChoreIds.map(() => '?').join(',')})`).bind(memberId, ...policy.requiredChoreIds).all<Pick<ChoreRow, 'id' | 'title' | 'rrule' | 'repeat_goal'>>();
    if (results.length !== policy.requiredChoreIds.length) return c.json({ error: stored('error', 'Choose active chores assigned to this child.') }, 400);
    policy = { ...policy, ...routineChoreSelection(policy.requiredChoreIds, policy.requiredOneTimeChoreNames, results) };
  }
  if (policy.requiredChoreIds === null) policy.requiredOneTimeChoreNames = [];
  await c.env.DB.prepare('INSERT INTO routine_mode (member_id, enabled, app_mode, cutoff, allowed_websites_only, allowed_web_domains, school_link_domains, start, day_schedules, required_chore_ids, required_one_time_names) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET enabled = excluded.enabled, app_mode = excluded.app_mode, cutoff = excluded.cutoff, allowed_websites_only = excluded.allowed_websites_only, allowed_web_domains = excluded.allowed_web_domains, school_link_domains = excluded.school_link_domains, start = excluded.start, day_schedules = excluded.day_schedules, required_chore_ids = excluded.required_chore_ids, required_one_time_names = excluded.required_one_time_names').bind(memberId, Number(policy.enabled), policy.appMode, policy.cutoff, Number(policy.allowedWebsitesOnly), JSON.stringify(policy.allowedWebDomains), policy.schoolLinkDomains === undefined ? null : JSON.stringify(policy.schoolLinkDomains), policy.start, policy.daySchedules ? JSON.stringify(policy.daySchedules) : null, policy.requiredChoreIds === null ? null : JSON.stringify(policy.requiredChoreIds), JSON.stringify(policy.requiredOneTimeChoreNames)).run();
  // Bonus fields left out keep what was saved, so older editors don't reset them.
  const bonus = ([['bonus_latest', input.bonusLatest], ['bonus_before_chores', input.bonusBeforeChores === undefined ? undefined : Number(input.bonusBeforeChores)], ['bonus_daily_cap', input.bonusDailyCapMinutes]] as const).filter(([, value]) => value !== undefined);
  if (bonus.length) await c.env.DB.prepare(`UPDATE routine_mode SET ${bonus.map(([column]) => `${column} = ?`).join(', ')} WHERE member_id = ?`).bind(...bonus.map(([, value]) => value), memberId).run();
  emit(c, 'settings.changed', { routineMemberId: memberId });
  return c.json(policy, 200);
});

const BonusOut = { 200: { description: 'The decision after the change', content: { 'application/json': { schema: State } } }, 409: { description: 'No Free time left to give today, or nothing saved to use now', content: { 'application/json': { schema: ErrorSchema } } }, ...errors };
const BonusParams = Params.extend({ grantId: z.string() });
const execCtx = (c: Context<{ Bindings: Env }>) => { try { return c.executionCtx; } catch { return undefined; } };
routineModeRoutes.openapi(createRoute({ method: 'post', path: '/api/routine-mode/{memberId}/bonus', middleware: [people('param:memberId')] as const, tags: ['Chores'], summary: 'Parent: give a child bonus Free time now, or add it to the end of the Free time they have. Ends by midnight.', security: [{ Bearer: [] }],
  request: { params: Params, body: { content: { 'application/json': { schema: z.object({ minutes: z.number().int().min(5).max(240) }) } } } }, responses: BonusOut }), async c => {
  const { memberId } = c.req.valid('param');
  const key = await requestKey(c);
  if (key?.scope !== 'admin') return c.json({ error: stored('error', 'A grown-up must give Free time.') }, 403);
  if (!await isChild(c, memberId)) return c.json({ error: stored('error', 'Choose a child in your family.') }, 404);
  const { minutes } = c.req.valid('json');
  const { decision } = await decide(c, memberId);
  if (!decision.enabled) return c.json({ error: stored('error', 'Routine mode is off for this child.') }, 409);
  const place = placeGrant(decision, minutes, 'parent');
  if (!place) return c.json({ error: stored('error', 'There is no Free time left to give today.') }, 409);
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO routine_bonus_grants (id, member_id, date, minutes, source, starts_at, ends_at, granted_by, created_at) VALUES (?, ?, ?, ?, 'parent', ?, ?, ?, ?)").bind(id, memberId, decision.date, place.minutes, place.startsAt, place.endsAt, key.id ?? null, new Date().toISOString()).run();
  emit(c, 'settings.changed', { routineMemberId: memberId });
  // A visible alert too: iOS drops some silent pushes, and opening Kinwall fetches straight away.
  notifyChoreApproval(c.env, execCtx(c), { owner: memberId }, `bonus:${id}`, { text: lang => { const { t } = words(lang); return { title: t('{n} more minutes of Free time', { n: minutes }), body: t('A grown-up gave you more Free time.') }; }, url: '/#/routine', memberIds: [memberId] });
  return c.json((await decide(c, memberId)).body, 200);
});
routineModeRoutes.openapi(createRoute({ method: 'delete', path: '/api/routine-mode/{memberId}/bonus/{grantId}', middleware: [people('param:memberId')] as const, tags: ['Chores'], summary: 'Parent: end a bonus Free time window now (or drop one that has not started). Later windows chained to it move up to start when it ended. Used reward time is not refunded.', security: [{ Bearer: [] }], request: { params: BonusParams }, responses: BonusOut }), async c => {
  const { memberId, grantId } = c.req.valid('param');
  if ((await requestKey(c))?.scope !== 'admin') return c.json({ error: stored('error', 'A grown-up must change Free time.') }, 403);
  const now = new Date().toISOString();
  const ended = await c.env.DB.prepare('SELECT date, starts_at, ends_at FROM routine_bonus_grants WHERE id = ? AND member_id = ? AND revoked_at IS NULL').bind(grantId, memberId).first<{ date: string; starts_at: string; ends_at: string }>();
  if (!ended) return c.json({ error: 'not found' }, 404);
  // Later windows chained to this one move up to start when it ended, so there's no locked gap.
  const freed = Date.parse(ended.ends_at) - Math.max(Date.parse(ended.starts_at), Date.parse(now) < Date.parse(ended.ends_at) ? Date.parse(now) : Date.parse(ended.ends_at));
  const { results: later } = await c.env.DB.prepare(ROUTINE_BONUS_SQL).bind(memberId, ended.date).all<{ id: string; starts_at: string; ends_at: string }>();
  const moves: { id: string; startsAt: string; endsAt: string }[] = [];
  let chain = Date.parse(ended.ends_at);
  for (const g of later.filter(g => g.id !== grantId && Date.parse(g.starts_at) >= Date.parse(ended.ends_at))) {
    if (freed <= 0 || Date.parse(g.starts_at) > chain) break;
    chain = Math.max(chain, Date.parse(g.ends_at));
    moves.push({ id: g.id, startsAt: new Date(Date.parse(g.starts_at) - freed).toISOString(), endsAt: new Date(Date.parse(g.ends_at) - freed).toISOString() });
  }
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE routine_bonus_grants SET revoked_at = ?, ends_at = min(ends_at, max(starts_at, ?)) WHERE id = ? AND revoked_at IS NULL').bind(now, now, grantId),
    ...moves.map(m => c.env.DB.prepare('UPDATE routine_bonus_grants SET starts_at = ?, ends_at = ? WHERE id = ? AND revoked_at IS NULL').bind(m.startsAt, m.endsAt, m.id)),
  ]);
  emit(c, 'settings.changed', { routineMemberId: memberId });
  return c.json((await decide(c, memberId)).body, 200);
});
routineModeRoutes.openapi(createRoute({ method: 'post', path: '/api/routine-mode/{memberId}/bonus/use', middleware: [people('param:memberId')] as const, tags: ['Chores'], summary: "Start the child's oldest saved Free time reward now (or after the Free time they have). The child's own device or a parent's; the reward is marked given.", security: [{ Bearer: [] }], request: { params: Params }, responses: BonusOut }), async c => {
  const { memberId } = c.req.valid('param');
  if ((await requestKey(c))?.scope !== 'admin' && await deviceOwner(c) !== memberId) return c.json({ error: stored('error', 'This device can only use its own Free time.') }, 403);
  if (!await isChild(c, memberId)) return c.json({ error: stored('error', 'Choose a child in your family.') }, 404);
  const { decision, banked } = await decide(c, memberId);
  const minutes = decision.bonus.usableNow ? banked[decision.bonus.usableIndex] : undefined;
  const place = minutes ? placeGrant(decision, minutes.free_minutes, 'reward') : null;
  if (!minutes || !place) return c.json({ error: stored('error', "Saved Free time can't be used right now.") }, 409);
  const now = new Date().toISOString(), id = crypto.randomUUID();
  // Grant + given together, only while the reward is still saved, so two taps can't use it twice.
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO routine_bonus_grants (id, member_id, date, minutes, source, redemption_id, starts_at, ends_at, granted_by, created_at) SELECT ?, ?, ?, ?, 'reward', ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM reward_redemptions WHERE id = ? AND status = 'approved') ON CONFLICT DO NOTHING")
      .bind(id, memberId, decision.date, place.minutes, minutes.id, place.startsAt, place.endsAt, (await requestKey(c))?.id ?? null, now, minutes.id),
    c.env.DB.prepare("UPDATE reward_redemptions SET status = 'given', given_at = ? WHERE id = ? AND status = 'approved' AND EXISTS (SELECT 1 FROM routine_bonus_grants WHERE id = ?)").bind(now, minutes.id, id),
  ]);
  const row = await c.env.DB.prepare('SELECT * FROM reward_redemptions WHERE id = ? AND given_at = ?').bind(minutes.id, now).first<{ reward_id: string | null; title: string; emoji: string | null; cost: number }>();
  if (!row) return c.json({ error: stored('error', "Saved Free time can't be used right now.") }, 409);
  emit(c, 'reward.given', { id: minutes.id, rewardId: row.reward_id, memberId, title: row.title, emoji: row.emoji, cost: row.cost, routineMemberId: memberId });
  return c.json((await decide(c, memberId)).body, 200);
});
