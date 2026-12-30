import { idsOf, people, petSubjects } from '../pets.ts';
import {loadAway,effectiveChore,awayStatements,awayFromResults,AWAY_VERSION_SQL} from '../away.ts';
import { schoolworkVisibleSql } from '../schoolwork.ts';
import { schoolDaysOnly, schoolworkOff } from '../school-days.ts';
import { readFeatures, parseFeatures } from './settings.ts';
import { stored, words } from '../i18n.ts';
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { hostTimezone } from '../env.ts';
import type { KinwallDb } from '../db.ts';
import { todayInTz } from './members.ts';
import { freeTimeChores, ROUTINE_ON_SQL, type RoutineOn } from './routine-mode.ts';
import { emit } from '../bus.ts';
import { expand, isValidRrule, rruleOccurs } from '../recurrence.ts';
import { goalPeriod, maxGoalTimes, readChoreGoal } from '../chore-goal.ts';
import { goalProgressFor } from '../chore-goals.ts';
import type { ChoreGoal } from '../chore-goal.ts';
import { ChoreDateCountSchema, ChoreDaySchema, ChoreInputSchema, ChoreSchema, ErrorSchema } from '../schemas.ts';
import { resetListItems } from './lists.ts';
import { actorOf, changedBy, deviceOwner, ownDevice, ownerBlock, requestKey, viewMembers } from '../auth.ts';
import { notifyChoreApproval, notifyChoreCreated } from '../notify.ts';
import { MealDateSchema } from '../meal-schemas.ts';
import { logFromChore, unlogFromChore, type DoneInput } from '../upkeep.ts';
import { schoolFromChore, unschoolFromChore } from './school.ts';

export const choresRoutes = createRouter();

export type ChoreRow = {
  pet_ids?: string;
  category?: string | null;
  ongoing?: number;
  source_id?: string | null;
  id: string;
  title: string;
  emoji: string | null;
  member_id: string | null;
  points: number;
  rrule: string | null;
  repeat_goal?: string | null;
  eligible_member_ids?: string | null; // "just one of them": JSON member ids on an Anyone chore (migration 0155)
  due_date: string | null;
  due_time: string | null;
  active: number;
  sort: number;
  created_at: string;
  list_id?: string | null; // checklist; optional so older row literals (tests) still type-check
  plugin_id?: string | null; // activity; likewise optional
  plugin_minutes?: number | null;
  needs_approval?: number | null; // null = follow the member's default
  approve_timed_play?: number;
  archived?: number; // deleted after it was done: kept for its history (migration 0050)
  library_id?: string | null; // made from a chore library item (migration 0082)
  timer_minutes?: number | null; // Start on the chore runs the app's timer this long (migration 0110)
  group_id?: string | null; // one linked copy per person of a chore for several people (migration 0142)
  school_subject_id?: string | null; // schoolwork (migration 0151): ticking it logs school time
  school_kind?: string | null;
  school_minutes?: number | null;
  school_days_off?: number | null;
  school_days_only?: number | null; // only required on school days (migration 0193)
};

export function toApi(row: ChoreRow) {
  return {
    id: row.id,
    petIds: idsOf(row.pet_ids),
    title: row.title,
    emoji: row.emoji,
    memberId: row.member_id,
    points: row.points,
    rrule: row.rrule,
    repeatGoal: readChoreGoal(row.repeat_goal),
    eligibleMemberIds: eligibleOf(row),
    dueDate: row.due_date,
    dueTime: row.due_time,
    active: !!row.active,
    sort: row.sort,
    listId: row.list_id ?? null,
    pluginId: row.plugin_id ?? null,
    pluginMinutes: row.plugin_id ? row.plugin_minutes ?? DEFAULT_ACTIVITY_MINUTES : null,
    needsApproval: row.needs_approval == null ? null : !!row.needs_approval,
    approveTimedPlay: !!row.approve_timed_play,
    libraryId: row.library_id ?? null,
    timerMinutes: row.timer_minutes ?? null,
    groupId: row.group_id ?? null,
    category: row.category ?? null,
    ongoing: !!row.ongoing,
    sourceId: row.source_id ?? null,
    schoolSubjectId: row.school_subject_id ?? null,
    schoolKind: (row.school_kind ?? null) as 'lesson' | 'homework' | 'test' | 'project' | null,
    schoolMinutes: row.school_minutes ?? null,
    schoolDaysOff: !!row.school_days_off,
    schoolDaysOnly: schoolDaysOnly(row),
  };
}

export const DEFAULT_ACTIVITY_MINUTES = 5;

// An activity must be an installed plugin (on or off: turning it off only pauses the link).
async function checkPlugin(c: { env: Env }, pluginId: string | null | undefined): Promise<string | null> {
  if (!pluginId) return null;
  const row = await c.env.DB.prepare('SELECT id FROM plugins WHERE id = ?').bind(pluginId).first();
  return row ? null : 'unknown plugin';
}

// A checklist must be a real, unarchived list. Returns an error message or null.
async function checkList(c: { env: Env }, listId: string | null | undefined): Promise<string | null> {
  if (!listId) return null;
  const row = await c.env.DB.prepare('SELECT id FROM lists WHERE id = ? AND archived = 0').bind(listId).first();
  return row ? null : 'unknown list';
}

/** "Just one of them": the people an Anyone chore is limited to, or null for anyone at all. */
export function eligibleOf(row: Pick<ChoreRow, 'member_id' | 'eligible_member_ids'>): string[] | null {
  if (row.member_id || !row.eligible_member_ids) return null;
  try { const ids = JSON.parse(row.eligible_member_ids); return Array.isArray(ids) && ids.length ? ids : null; } catch { return null; }
}

/** Splits who a chore is for into a copy each (copies) or, with oneOf and two or more people, one
 * Anyone chore limited to them (eligible, as stored JSON). */
export function splitOwners(memberIds: string[] | undefined, oneOf: boolean | undefined): { copies: string[] | undefined; eligible: string | null } {
  return oneOf && memberIds && memberIds.length > 1 ? { copies: [], eligible: JSON.stringify(memberIds) } : { copies: memberIds, eligible: null };
}

export async function checkMembers(c: { env: Env }, memberIds: string[] | undefined): Promise<string | null> {
  if (!memberIds?.length) return null;
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE kind = 'person' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(memberIds)).first<{ n: number }>();
  return row?.n === memberIds.length ? null : 'unknown member';
}

async function checkLibrary(c: { env: Env }, libraryId: string | null | undefined): Promise<string | null> {
  if (!libraryId) return null;
  const row = await c.env.DB.prepare('SELECT id FROM chore_library WHERE id = ?').bind(libraryId).first();
  return row ? null : 'unknown library chore';
}

/** Writes a new chore row (POST /api/chores, and assigning from the chore library). */
export function choreInsert(db: Env['DB'], row: ChoreRow) {
  return db
    .prepare(
      'INSERT INTO chores (id, title, emoji, member_id, points, rrule, due_date, due_time, active, sort, created_at, list_id, plugin_id, plugin_minutes, needs_approval, approve_timed_play, library_id, timer_minutes, repeat_goal, group_id, category, ongoing, source_id, school_subject_id, school_kind, school_minutes, school_days_off, school_days_only, eligible_member_ids, pet_ids) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    )
    .bind(row.id, row.title, row.emoji, row.member_id, row.points, row.rrule, row.due_date, row.due_time, row.active, row.sort, row.created_at, row.list_id ?? null, row.plugin_id ?? null, row.plugin_minutes ?? null, row.needs_approval ?? null, row.approve_timed_play ?? 0, row.library_id ?? null, row.timer_minutes ?? null, row.repeat_goal ?? null, row.group_id ?? null, row.category ?? null, row.ongoing ?? 0, row.source_id ?? null, row.school_subject_id ?? null, row.school_kind ?? null, row.school_minutes ?? null, row.school_days_off ?? 0, schoolDaysOnly(row) ? 1 : 0, row.member_id ? null : row.eligible_member_ids ?? null, row.pet_ids ?? '[]');
}

async function checkSubject(c: { env: Env }, subjectId: string | null | undefined): Promise<string | null> {
  if (!subjectId) return null;
  if (!(await readFeatures(c.env.DB)).school) return stored('error', 'School is turned off in Settings → General → Features');
  return (await c.env.DB.prepare('SELECT id FROM school_subjects WHERE id = ?').bind(subjectId).first()) ? null : 'unknown school subject';
}

export async function insertChore(db: Env['DB'], row: ChoreRow): Promise<void> {
  await choreInsert(db, row).run();
}

/** Used by direct creation, library assignments and people added to a chore; imports and other edits
 * stay silent. A chore for several people is one notification for all of them. */
export async function announceNewChore(c: Context<{ Bindings: Env }>, row: ChoreRow, memberIds?: (string | null)[]): Promise<void> {
  if (row.active) notifyChoreCreated(c.env, execCtx(c), row, await changedBy(c), memberIds);
}

/** Deletes a chore, or archives one that was ever done: it leaves every list, but its completions and
 * the points earned from them stay. False when there's no such chore. */
async function removeChore(db: KinwallDb, id: string): Promise<boolean> {
  // A tick still waiting for a parent's OK goes (nothing was earned); approved ones are history,
  // so a chore that has any is archived rather than deleted, and all-time counts don't drop.
  await db.prepare("DELETE FROM chore_completions WHERE chore_id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM chores WHERE id = ? AND archived = 0)").bind(id, id).run();
  const archived = await db.prepare('UPDATE chores SET archived = 1, active = 0 WHERE id = ? AND archived = 0 AND EXISTS (SELECT 1 FROM chore_completions WHERE chore_id = chores.id)').bind(id).run();
  const result = archived.meta.changes ? archived : await db.prepare('DELETE FROM chores WHERE id = ? AND archived = 0').bind(id).run();
  return result.meta.changes > 0;
}

/** The copies of `row`'s group (just `row` when it has none), `row` first. */
async function groupOf(db: KinwallDb, row: ChoreRow): Promise<ChoreRow[]> {
  if (!row.group_id) return [row];
  const { results } = await db.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND group_id = ? AND archived = 0 AND id <> ? ORDER BY sort, created_at`).bind(row.group_id, row.id).all<ChoreRow>();
  return [row, ...results];
}

/** Makes `row`'s group exactly `memberIds` ([] = Anyone): copies of people who stay are kept, copies of
 * people who leave go to people who join (so `row` itself always stays), then the rest are added or
 * removed. One person is a plain chore again. Returns the copies and the people added. */
async function regroup(db: KinwallDb, row: ChoreRow, memberIds: string[]): Promise<{ rows: ChoreRow[]; added: ChoreRow[] }> {
  const owners: (string | null)[] = memberIds.length ? memberIds : [null];
  const kept = new Map<string | null, ChoreRow>();
  const spare: ChoreRow[] = [];
  for (const r of await groupOf(db, row)) {
    if (owners.includes(r.member_id) && !kept.has(r.member_id)) kept.set(r.member_id, r);
    else spare.push(r);
  }
  // A spare copy is reused only for someone without one; `row` comes first, so it's the one reused.
  const groupId = owners.length > 1 ? row.group_id ?? crypto.randomUUID() : null;
  const rows: ChoreRow[] = [];
  const added: ChoreRow[] = [];
  for (const m of owners) {
    const r = kept.get(m) ?? spare.shift();
    if (r) {
      await db.prepare('UPDATE chores SET member_id = ?, group_id = ? WHERE id = ?').bind(m, groupId, r.id).run();
      rows.push({ ...r, member_id: m, group_id: groupId });
    } else {
      const n: ChoreRow = { ...row, id: crypto.randomUUID(), member_id: m, group_id: groupId, archived: 0 };
      await insertChore(db, n);
      rows.push(n);
      added.push(n);
    }
  }
  for (const r of spare) await removeChore(db, r.id);
  return { rows, added };
}

choresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/chores',
    tags: ['Chores'],
    summary: 'List chores',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(ChoreSchema) } } } },
  }),
  async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND archived = 0 AND source_id IS NULL ORDER BY sort, created_at`).all<ChoreRow>();
    return c.json(results.map(toApi), 200);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/chores', middleware: [people('body:memberId', 'body:memberIds'), petSubjects('body:petIds')] as const,
    tags: ['Chores'],
    summary: 'Create a chore',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: ChoreInputSchema } } } },
    responses: {
      201: { description: 'created', content: { 'application/json': { schema: ChoreSchema } } },
      400: { description: 'invalid rrule, unknown list, plugin, library chore or member', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const body = c.req.valid('json');
    if (body.repeatGoal) {
      const error = goalInputError(body.repeatGoal, body.rrule, body.dueDate);
      if (error) return c.json({ error }, 400);
      body.rrule ??= 'FREQ=DAILY';
    }
    if (body.rrule && !isValidRrule(body.rrule)) return c.json({ error: 'invalid rrule' }, 400);
    const neverError = await choreRepeatError(c.env.DB, body.rrule, body.dueDate);
    if (neverError) return c.json({ error: neverError }, 400);
    const memberIds = body.memberIds && [...new Set(body.memberIds)];
    const listError = (await checkList(c, body.listId)) ?? (await checkPlugin(c, body.pluginId)) ?? (await checkLibrary(c, body.libraryId)) ?? (await checkSubject(c, body.schoolSubjectId)) ?? (await checkMembers(c, memberIds ?? (body.memberId ? [body.memberId] : undefined)));
    if (listError) return c.json({ error: listError }, 400);
    const { copies, eligible } = splitOwners(memberIds, body.oneOf);
    const owners: (string | null)[] = copies ? (copies.length ? copies : [null]) : [body.memberId ?? null];
    if (body.ongoing && (owners.some(m => m !== null) || body.repeatGoal || body.pluginId || body.rrule)) return c.json({ error: 'Ongoing chores must be for Anyone, without a repeat schedule, goal or activity.' }, 400);
    const groupId = owners.length > 1 ? crypto.randomUUID() : null;
    const row: ChoreRow = {
      id: crypto.randomUUID(),
      title: body.title,
      pet_ids: JSON.stringify([...new Set(body.petIds ?? [])]),
      emoji: body.emoji ?? null,
      member_id: body.memberId ?? null,
      points: body.points ?? 0,
      rrule: body.rrule ?? null,
      repeat_goal: body.repeatGoal ? JSON.stringify(body.repeatGoal) : null,
      due_date: body.dueDate ?? null,
      due_time: body.dueTime ?? null,
      active: body.active === false ? 0 : 1,
      sort: body.sort ?? 0,
      created_at: new Date().toISOString(),
      list_id: body.listId ?? null,
      plugin_id: body.pluginId ?? null,
      plugin_minutes: body.pluginId ? body.pluginMinutes ?? DEFAULT_ACTIVITY_MINUTES : null,
      needs_approval: body.needsApproval == null ? null : body.needsApproval ? 1 : 0,
      approve_timed_play: body.approveTimedPlay ? 1 : 0,
      library_id: body.libraryId ?? null,
      timer_minutes: body.timerMinutes ?? null,
      group_id: groupId,
      eligible_member_ids: eligible,
      category: body.category ?? null,
      ongoing: body.ongoing ? 1 : 0,
      school_subject_id: body.schoolSubjectId ?? null,
      school_kind: body.schoolSubjectId ? body.schoolKind ?? 'lesson' : null,
      school_minutes: body.schoolSubjectId ? body.schoolMinutes ?? null : null,
      school_days_off: body.schoolSubjectId && body.schoolDaysOff ? 1 : 0,
      school_days_only: body.schoolDaysOnly ? 1 : 0,
    };
    const rows = owners.map((m, i) => ({ ...row, id: i ? crypto.randomUUID() : row.id, member_id: m }));
    for (const r of rows) await insertChore(c.env.DB, r);
    await announceNewChore(c, row, eligibleOf(row) ?? owners);
    emit(c, 'chore.changed', { id: row.id });
    return c.json(toApi(rows[0]), 201);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'post', path: '/api/chores/order', tags: ['Chores'],
    summary: 'Set manual order for chore definitions; linked copies keep their own order (parent devices only)',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: z.object({ ids: z.array(z.string()).min(1).max(500).refine(ids => new Set(ids).size === ids.length, 'duplicate chore ids') }) } } } },
    responses: {
      200: { description: 'ordered', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      400: { description: 'unknown or duplicate chore ids', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async c => {
    const { ids } = c.req.valid('json');
    const found = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM chores WHERE ${schoolworkVisibleSql()} AND archived = 0 AND source_id IS NULL AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).first<{ n: number }>();
    if (Number(found?.n) !== ids.length) return c.json({ error: 'unknown chore' }, 400);
    await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare('UPDATE chores SET sort = ? WHERE id = ?').bind(i + 1, id)));
    emit(c, 'chore.changed', {});
    return c.json({ ok: true }, 200);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/api/chores/{id}', middleware: [people('body:memberId', 'body:memberIds'), petSubjects('body:petIds')] as const,
    tags: ['Chores'],
    summary: 'Update a chore',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: ChoreInputSchema.omit({ libraryId: true }).partial() } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: ChoreSchema } } },
      400: { description: 'invalid rrule, unknown list, unknown plugin or unknown member', content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    if (body.rrule && !isValidRrule(body.rrule)) return c.json({ error: 'invalid rrule' }, 400);
    const memberIds = body.memberIds && [...new Set(body.memberIds)];
    const listError = (await checkList(c, body.listId)) ?? (await checkPlugin(c, body.pluginId)) ?? (await checkSubject(c, body.schoolSubjectId)) ?? (await checkMembers(c, memberIds ?? (body.memberId ? [body.memberId] : undefined)));
    if (listError) return c.json({ error: listError }, 400);
    const existing = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND id = ? AND archived = 0 AND source_id IS NULL`).bind(id).first<ChoreRow>();
    if (!existing) return c.json({ error: 'not found' }, 404);
    const goal = body.repeatGoal !== undefined ? body.repeatGoal : readChoreGoal(existing.repeat_goal);
    if (goal) {
      const error = goalInputError(goal, body.rrule !== undefined ? body.rrule : existing.rrule, body.dueDate !== undefined ? body.dueDate : existing.due_date);
      if (error) return c.json({ error }, 400);
      body.rrule ??= existing.rrule ?? 'FREQ=DAILY';
    }
    // A new start day can turn a repeat that happened into one that never does.
    const neverError = body.rrule !== undefined || body.dueDate !== undefined
      ? await choreRepeatError(c.env.DB, body.rrule !== undefined ? body.rrule : existing.rrule, body.dueDate !== undefined ? body.dueDate : existing.due_date, existing.created_at)
      : null;
    if (neverError) return c.json({ error: neverError }, 400);
    const updated: ChoreRow = {
      ...existing,
      category: body.category !== undefined ? body.category : existing.category ?? null,
      ongoing: body.ongoing !== undefined ? Number(body.ongoing) : existing.ongoing ?? 0,
      repeat_goal: goal ? JSON.stringify(goal) : null,
      pet_ids: body.petIds !== undefined ? JSON.stringify([...new Set(body.petIds)]) : existing.pet_ids,
      title: body.title ?? existing.title,
      emoji: body.emoji !== undefined ? body.emoji : existing.emoji,
      member_id: body.memberId !== undefined && !memberIds ? body.memberId : existing.member_id,
      points: body.points ?? existing.points,
      rrule: body.rrule !== undefined ? body.rrule : existing.rrule,
      due_date: body.dueDate !== undefined ? body.dueDate : existing.due_date,
      due_time: body.dueTime !== undefined ? body.dueTime : existing.due_time,
      active: body.active !== undefined ? (body.active ? 1 : 0) : existing.active,
      sort: body.sort ?? existing.sort,
      list_id: body.listId !== undefined ? body.listId : existing.list_id ?? null,
      plugin_id: body.pluginId !== undefined ? body.pluginId : existing.plugin_id ?? null,
      needs_approval: body.needsApproval !== undefined ? (body.needsApproval === null ? null : body.needsApproval ? 1 : 0) : existing.needs_approval ?? null,
      approve_timed_play: body.approveTimedPlay !== undefined ? (body.approveTimedPlay ? 1 : 0) : existing.approve_timed_play ?? 0,
      timer_minutes: body.timerMinutes !== undefined ? body.timerMinutes : existing.timer_minutes ?? null,
      school_subject_id: body.schoolSubjectId !== undefined ? body.schoolSubjectId : existing.school_subject_id ?? null,
      school_kind: body.schoolKind !== undefined ? body.schoolKind : existing.school_kind ?? null,
      school_minutes: body.schoolMinutes !== undefined ? body.schoolMinutes : existing.school_minutes ?? null,
      school_days_off: body.schoolDaysOff !== undefined ? (body.schoolDaysOff ? 1 : 0) : existing.school_days_off ?? 0,
      school_days_only: body.schoolDaysOnly !== undefined ? (body.schoolDaysOnly ? 1 : 0) : existing.school_days_only ?? 0,
    };
    if (!updated.school_subject_id) { updated.school_kind = null; updated.school_minutes = null; updated.school_days_off = 0; } else updated.school_kind ??= 'lesson';
    // Who it's for: memberIds (with oneOf) decides afresh; naming one person drops a "just one of them" limit.
    const split = memberIds ? splitOwners(memberIds, body.oneOf) : null;
    if (split) updated.eligible_member_ids = split.eligible;
    else if (body.memberId) updated.eligible_member_ids = null;
    const owners = split ? split.copies ?? [] : [updated.member_id];
    if (updated.ongoing && (owners.some(m => m !== null) || goal || updated.plugin_id || updated.rrule)) return c.json({ error: 'Ongoing chores must be for Anyone, without a repeat schedule, goal or activity.' }, 400);
    if (updated.ongoing && !existing.ongoing) {
      const { results } = await c.env.DB.prepare('SELECT date FROM chore_completions WHERE chore_id = ?').bind(id).all<{ date: string }>();
      if (results.length) await c.env.DB.batch(results.flatMap(tick => {
        const historyId = crypto.randomUUID();
        return [
          choreInsert(c.env.DB, { ...existing, id: historyId, source_id: id, group_id: null, ongoing: 0, active: 0, rrule: null, repeat_goal: null, due_date: tick.date, due_time: null, plugin_id: null, timer_minutes: null }),
          c.env.DB.prepare('UPDATE chore_completions SET chore_id = ? WHERE chore_id = ? AND date = ?').bind(historyId, id, tick.date),
        ];
      }));
    }
    updated.plugin_minutes = updated.plugin_id ? body.pluginMinutes ?? existing.plugin_minutes ?? DEFAULT_ACTIVITY_MINUTES : null;
    await c.env.DB.prepare(
      'UPDATE chores SET title=?, emoji=?, member_id=?, points=?, rrule=?, due_date=?, due_time=?, active=?, sort=?, list_id=?, plugin_id=?, plugin_minutes=?, needs_approval=?, approve_timed_play=?, timer_minutes=?, repeat_goal=?, category=?, ongoing=?, eligible_member_ids=?, pet_ids=? WHERE id=?',
    )
      .bind(updated.title, updated.emoji, updated.member_id, updated.points, updated.rrule, updated.due_date, updated.due_time, updated.active, updated.sort, updated.list_id, updated.plugin_id, updated.plugin_minutes, updated.needs_approval, updated.approve_timed_play, updated.timer_minutes, updated.repeat_goal ?? null, updated.category ?? null, updated.ongoing ?? 0, updated.eligible_member_ids ?? null, updated.pet_ids ?? '[]', id)
      .run();
    // The other copies of a chore for several people follow, keeping their own person and order.
    if (existing.group_id) {
      await c.env.DB.prepare(
        'UPDATE chores SET title=?, emoji=?, points=?, rrule=?, due_date=?, due_time=?, active=?, list_id=?, plugin_id=?, plugin_minutes=?, needs_approval=?, approve_timed_play=?, timer_minutes=?, repeat_goal=?, category=?, pet_ids=? WHERE group_id=? AND id<>? AND archived=0',
      )
        .bind(updated.title, updated.emoji, updated.points, updated.rrule, updated.due_date, updated.due_time, updated.active, updated.list_id, updated.plugin_id, updated.plugin_minutes, updated.needs_approval, updated.approve_timed_play, updated.timer_minutes, updated.repeat_goal ?? null, updated.category ?? null, updated.pet_ids ?? '[]', existing.group_id, id)
        .run();
    }
    // Schoolwork fields, for this chore and its copies (a statement of its own keeps the two above as they were).
    updated.school_days_only = schoolDaysOnly(updated) ? 1 : 0;
    await c.env.DB.prepare('UPDATE chores SET school_subject_id = ?, school_kind = ?, school_minutes = ?, school_days_off = ?, school_days_only = ? WHERE id = ? OR (group_id = ? AND archived = 0)')
      .bind(updated.school_subject_id ?? null, updated.school_kind ?? null, updated.school_minutes ?? null, updated.school_days_off ?? 0, updated.school_days_only, id, existing.group_id ?? null).run();
    let result = updated;
    if (split) {
      const { rows, added } = await regroup(c.env.DB, updated, split.copies ?? []);
      if (added.length) await announceNewChore(c, added[0], added.map((r) => r.member_id));
      result = rows.find((r) => r.id === id) ?? rows[0];
    }
    emit(c, 'chore.changed', { id });
    return c.json(toApi(result), 200);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/chores/{id}',
    tags: ['Chores'],
    summary: 'Delete a chore, and every copy of a chore for several people (groupId). One that was ever done is archived instead: it leaves every list, but its completions and the points earned from them stay.',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const row = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND id = ? AND archived = 0 AND source_id IS NULL`).bind(id).first<ChoreRow>();
    if (!row) return c.json({ error: 'not found' }, 404);
    for (const r of await groupOf(c.env.DB, row)) await removeChore(c.env.DB, r.id);
    emit(c, 'chore.changed', { id });
    return c.json({ ok: true }, 200);
  },
);

type PluginInfo = { id: string; name: string; manifest: string; enabled: number };
type PlayRow = { member_id: string; plugin_id: string; seconds: number };

/** A linked chore's activity and the day's play (`play` = that day's playtime rows). */
export function activityProgress(row: ChoreRow, plugins: Map<string, PluginInfo>, play: PlayRow[]) {
  if (!row.plugin_id) return null;
  const p = plugins.get(row.plugin_id);
  const done = play.filter((r) => r.plugin_id === row.plugin_id && (!row.member_id || r.member_id === row.member_id)).map((r) => Number(r.seconds));
  return {
    pluginId: row.plugin_id,
    name: p?.name ?? null,
    emoji: p ? ((JSON.parse(p.manifest) as { emoji?: string }).emoji ?? null) : null,
    available: !!p?.enabled,
    needSeconds: (row.plugin_minutes ?? DEFAULT_ACTIVITY_MINUTES) * 60,
    doneSeconds: Math.max(0, ...done),
  };
}

// A chore is due on `date` (household tz) if: one-off matching due_date, or its rrule
// occurs that day (anchored at due_date if set, else its creation date).
// Exported for reuse by routes/leaderboard.ts (streak calculation) - single source of truth
// for "which chores are due on date X".
export function dueOnDate(row: ChoreRow, date: string, tz: string): boolean {
  return dueDates(row, date, date, tz).has(date);
}

export function goalInputError(goal: ChoreGoal, rrule: string | null | undefined, start: string | null | undefined): string | null {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start)) || new Date(`${start}T00:00:00Z`).toISOString().slice(0, 10) !== start) return stored('error', 'Choose a valid start date for this goal.');
  if (goal.times > maxGoalTimes(goal)) return stored('error', 'This goal needs more days than the interval has. Count at most once per day.');
  if (rrule && !/^FREQ=DAILY(?:;UNTIL=\d{8})?$/.test(rrule)) return stored('error', 'A flexible goal cannot also have fixed weekdays or a scheduled occurrence count.');
  return null;
}

/** Why a chore's repeat can't be saved, or null: one that never happens (the 30th of February) would be
 * scanned to the year 9999 on every read. Anchored like dueDates: on the due date, else the creation day. */
export async function choreRepeatError(db: KinwallDb, rrule: string | null | undefined, dueDate: string | null | undefined, createdAt?: string): Promise<string | null> {
  if (!rrule || !isValidRrule(rrule) || (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))) return null;
  const tz = (await db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone();
  const anchor = dueDate ?? todayInTz(tz, createdAt ? new Date(createdAt) : new Date());
  return rruleOccurs(rrule, anchor, true, tz) ? null : stored('error', 'That repeat never happens. Check the day and month.');
}

/** The days from `from` to `to` (inclusive, YYYY-MM-DD) a chore is due, in one expansion - what
 * a scan over many days (the streak) uses instead of dueOnDate per day. */
export function dueDates(row: ChoreRow, from: string, to: string, tz: string): Set<string> {
  // Optional responsibilities do not become overdue or break a routine's streak.
  // Their history is displayed explicitly on Chores, rather than becoming new scheduled work.
  if (row.ongoing || row.source_id) return new Set();
  if (!row.rrule) return new Set(row.due_date && row.due_date >= from && row.due_date <= to ? [row.due_date] : []);
  // The creation *day* in the household tz: created_at is UTC, so an evening chore west of UTC
  // would otherwise anchor on tomorrow and not show up until then.
  const anchor = row.due_date ?? todayInTz(tz, new Date(row.created_at));
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(new Date(`${to}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000);
  try {
    return new Set(expand(row.rrule, anchor, anchor, true, tz, start, end).map((i) => i.start));
  } catch {
    return new Set(); // a bad stored rrule (pre-validation rows) hides that chore, not the whole day
  }
}

// One bounded read for the date strip. Goal progress includes the entire overlapping intervals,
// so a completion just outside the requested range can still fill a flexible goal inside it.
export const ChoreCountQuerySchema = z.object({ from: MealDateSchema, to: MealDateSchema }).refine(q => q.to >= q.from && Date.parse(q.to) - Date.parse(q.from) <= 30 * 86400000, 'choose an ordered range of at most 31 days');
choresRoutes.openapi(createRoute({
  method: 'get', path: '/api/chores/counts', tags: ['Chores'], security: [{ Bearer: [] }],
  summary: 'Chore counts by date and assignee (null for Anyone), for up to 31 inclusive dates. Pending approvals remain unfinished; a missed day a parent marked not done is not remaining. Full flexible goals only count on dates with an actual tick. A member-owned everyday device sees that member and Anyone counts, unless a parent lets their devices show the whole family (seesFamily). Schoolwork is included when School is on, skipping days off unless still due or already ticked. Chores off returns an empty list.',
  request: { query: ChoreCountQuerySchema },
  responses: { 200: { description: 'counts; dates and members with no chores are omitted', content: { 'application/json': { schema: z.array(ChoreDateCountSchema) } } }, 400: { description: 'invalid range', content: { 'application/json': { schema: ErrorSchema } } } },
}), async c => {
  const { from, to } = c.req.valid('query'), db = c.env.DB;
  const [settingsRes, choresRes,...awayRes] = await db.batch<unknown>([
    db.prepare("SELECT key, value FROM settings WHERE key IN ('timezone', 'features')"),
    // The date strip counts the same chores and schoolwork as the daily cards.
    db.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND active = 1 AND archived = 0 AND source_id IS NULL UNION ALL SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND source_id IS NOT NULL AND id IN (SELECT chore_id FROM chore_completions WHERE date BETWEEN ? AND ?) ORDER BY sort, created_at`).bind(from, to),
    ...awayStatements(db,from,to),
  ]);
  const settings = new Map((settingsRes.results as { key: string; value: string }[]).map(r => [r.key, r.value]));
  if (!parseFeatures(settings.get('features')).chores) return c.json([], 200);
  const view = await viewMembers(c), tz = settings.get('timezone') ?? hostTimezone();
  const rows = choresRes.results as ChoreRow[];
  const away=awayFromResults(awayRes);
  let completionFrom = from, completionTo = to;
  for (const row of rows) {
    const goal = readChoreGoal(row.repeat_goal);
    if (!goal || !row.due_date) continue;
    const first = goalPeriod(goal, row.due_date, from), last = goalPeriod(goal, row.due_date, to);
    if (first.from < completionFrom) completionFrom = first.from;
    if (last.to > completionTo) completionTo = last.to;
  }
  const completed = (await db.prepare('SELECT chore_id, date, status FROM chore_completions WHERE date BETWEEN ? AND ?').bind(completionFrom, completionTo).all<{ chore_id: string; date: string; status: string }>()).results;
  const dismissed = new Set((await db.prepare('SELECT chore_id, date FROM chore_dismissals WHERE date BETWEEN ? AND ?').bind(from, to).all<{ chore_id: string; date: string }>()).results.map(d => `${d.chore_id}:${d.date}`));
  const completions = new Map<string, typeof completed>();
  for (const item of completed) { const list = completions.get(item.chore_id) ?? []; list.push(item); completions.set(item.chore_id, list); }
  const off = await schoolworkOff(db, from, to, rows,away);
  const counts = new Map<string, z.infer<typeof ChoreDateCountSchema>>();
  for (const source of rows) {
    const done = completions.get(source.id) ?? [], goal = readChoreGoal(source.repeat_goal);
    const dates = source.source_id ? done.filter(d => d.date >= from && d.date <= to).map(d => d.date) : dueDates(source, from, to, tz);
    for (const date of dates) {
      const row=effectiveChore(source,date,away);
      if(view&&!view.ids.some(id=>(!view.helper||!!row.member_id||!!eligibleOf(row))&&away.forMember(source,date,id)||done.some(d=>d.date===date&&source.member_id===id)))continue;
      const completion = done.find(d => d.date === date);
      // Optional that day (only required on school days): in neither the total nor what's left, ticked or not.
      if (off.optional(row, date) || (!completion && off(row, date))) continue;
      if (goal && row.due_date && !completion) {
        const period = goalPeriod(goal, row.due_date, date);
        const countFrom = row.due_date > period.from ? row.due_date : period.from;
        if (done.filter(d => d.date >= countFrom && d.date <= period.to).length >= goal.times) continue;
      }
      const id = `${date}:${row.member_id ?? ''}`;
      const count = counts.get(id) ?? { date, memberId: row.member_id, total: 0, remaining: 0, pending: 0, dismissed: 0 };
      count.total++;
      if (!completion && dismissed.has(`${row.id}:${date}`)) count.dismissed++; // a day marked not done isn't left
      else if (completion?.status !== 'approved') count.remaining++;
      if (completion?.status === 'pending') count.pending++;
      counts.set(id, count);
    }
  }
  return c.json([...counts.values()].sort((a, b) => a.date.localeCompare(b.date) || (a.memberId ?? '').localeCompare(b.memberId ?? '')), 200);
});

choresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/chores/day',
    tags: ['Chores'],
    summary: 'Chores due on a date (household timezone), with completion state',
    security: [{ Bearer: [] }],
    request: { query: z.object({ date: z.string() }) },
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(ChoreDaySchema) } } } },
  }),
  async (c) => {
    const { date } = c.req.valid('query');

    // tz, chores and completions are all independent reads - one batch, one round trip.
    const [tzRes, featuresRes, routineRes, choresRes, completionsRes, checklistRes, pluginsRes, playRes, rejectionsRes, dismissalsRes,...awayRes] = await c.env.DB.batch<unknown>([
      c.env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'"),
      c.env.DB.prepare("SELECT value FROM settings WHERE key = 'features'"),
      c.env.DB.prepare(ROUTINE_ON_SQL),
      c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND active = 1 AND source_id IS NULL UNION ALL SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND source_id IS NOT NULL AND id IN (SELECT chore_id FROM chore_completions WHERE date = ?) ORDER BY sort, created_at`).bind(date),
      c.env.DB.prepare('SELECT * FROM chore_completions WHERE date = ?').bind(date),
      // Checklist progress per chore: the linked list's items owned by the chore's member plus
      // unassigned ones (an "anyone" chore sees the whole list), so one list can back a routine
      // for several members.
      c.env.DB.prepare(
        'SELECT ch.id AS chore_id, l.id AS list_id, l.name, COUNT(i.id) AS total, COALESCE(SUM(i.done), 0) AS done FROM chores ch JOIN lists l ON l.id = ch.list_id LEFT JOIN list_items i ON i.list_id = l.id AND (ch.member_id IS NULL OR i.member_id IS NULL OR i.member_id = ch.member_id) WHERE ch.active = 1 GROUP BY ch.id',
      ),
      c.env.DB.prepare('SELECT id, name, manifest, enabled FROM plugins'),
      c.env.DB.prepare('SELECT member_id, plugin_id, seconds FROM plugin_playtime WHERE date = ?').bind(date),
      c.env.DB.prepare('SELECT chore_id, note, rejected_at FROM chore_rejections WHERE date = ?').bind(date),
      c.env.DB.prepare('SELECT chore_id FROM chore_dismissals WHERE date = ?').bind(date),
      ...awayStatements(c.env.DB,date,date),
    ]);
    const dismissed = new Set((dismissalsRes.results as { chore_id: string }[]).map((r) => r.chore_id));
    const rejections = new Map((rejectionsRes.results as { chore_id: string; note: string | null; rejected_at: string }[]).map((r) => [r.chore_id, r]));
    const plugins = new Map((pluginsRes.results as PluginInfo[]).map((p) => [p.id, p]));
    const play = playRes.results as PlayRow[];
    const checklists = new Map((checklistRes.results as { chore_id: string; list_id: string; name: string; total: number; done: number }[]).map((r) => [r.chore_id, r]));
    const tz = (tzRes.results[0] as { value: string } | undefined)?.value ?? hostTimezone();
    const chores = choresRes.results as unknown as ChoreRow[];
    const completions = completionsRes.results as unknown as { chore_id: string; member_id: string | null; completed_at: string; status: string }[];

    const byChore = new Map(completions.map((row) => [row.chore_id, row]));
    const scheduled = chores.filter(row => row.source_id ? byChore.has(row.id) : row.ongoing ? !row.archived && date >= (row.due_date ?? todayInTz(tz, new Date(row.created_at))) : dueOnDate(row, date, tz));
    // Schoolwork on a kid's day with no school is left out, unless it was already ticked off that day.
    const away=awayFromResults(awayRes);
    const noSchool = await schoolworkOff(c.env.DB, date, date, scheduled,away);
    // An ordinary chore only required on school days stays on a day with no school, marked optional.
    const due = scheduled.filter(row => byChore.has(row.id) || !noSchool(row, date) || noSchool.optional(row, date)).map(row=>effectiveChore(row,date,away));
    const goals = await goalProgressFor(c.env.DB, due, date);
    // What Free time needs (routine mode), from today on: a kid's own device learns only its own.
    const owner = await deviceOwner(c);
    const routineKids = (routineRes.results as RoutineOn[]).filter(k => !owner || k.member_id === owner);
    const freeTime = routineKids.length && date >= todayInTz(tz) && parseFeatures((featuresRes.results[0] as { value: string } | undefined)?.value).chores ? await freeTimeChores(c.env.DB, date, tz, routineKids) : new Map<string, Set<string>>();

    return c.json(
      due.map((row) => {
        const completion = byChore.get(row.id);
        const cl = row.list_id ? checklists.get(row.id) : undefined;
        const rejection = rejections.get(row.id);
        return {
          ...toApi(row),
          handoff:row.handoff,
          goalProgress: goals.get(row.id) ?? null,
          // A completion waiting for a parent's OK isn't done yet (no points, not counted).
          completed: completion?.status === 'approved',
          pending: completion?.status === 'pending',
          rejection: rejection && !completion ? { note: rejection.note, at: rejection.rejected_at } : null,
          dismissed: dismissed.has(row.id) && !completion,
          ...(noSchool.optional(row, date) ? { optional: true } : {}),
          ...(row.member_id && freeTime.get(row.member_id)?.has(row.id) ? { freeTime: true } : {}),
          completedAt: completion?.completed_at ?? null,
          completedBy: completion?.member_id ?? null,
          checklist: cl ? { listId: cl.list_id, name: cl.name, total: Number(cl.total), done: Number(cl.done) } : null,
          activity: activityProgress(row, plugins, play),
        };
      }),
      200,
    );
  },
);

/** How far back a wall screen or a kid's device can tick a chore (it may also be a day ahead of the household's today). */
export const DISPLAY_DAYS_BACK = 7;
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// Points a completion earns: full on the day (or ahead of it), `creditPercent` of them when it's
// ticked off for a past day (never below 0).
export function lateCompletionPoints(points: number, late: boolean, creditPercent: number): number {
  return late ? Math.max(0, Math.round((points * creditPercent) / 100)) : points;
}

/**
 * Completes a chore for `date`: the checklist gate, parent approval, points (late credit), the
 * chore.completed event (webhooks, notifications) and a reusable checklist's reset. Shared by the
 * tick and by activity playtime (routes/plugins.ts), which passes `timedPlay` so a chore already
 * done that day is left alone. A wall screen or kid's device (display key) ticking a chore that
 * needs a parent's OK writes a 'pending' completion instead: no points and no chore.completed until
 * POST /api/chores/{id}/approve. Returns true for an approved completion (including a replay),
 * 'pending' for a pending one, false when timedPlay found one already, the number of open checklist items
 * when that gates it, 'not found', or { blocked } when a member's own device tries it for
 * someone else (their chore, crediting them, or taking over their completion).
 */
type CompletionResult = boolean | 'pending' | number | 'not found' | { blocked: string } | { notDue: string };
type OngoingOperation = { operationId?: string; completionId?: string };

/** A chore's checklist: its kind and the open items for `forMember` plus unassigned ones. */
async function checklistOf(c: Context<{ Bindings: Env }>, listId: string, forMember: string | null): Promise<{ kind: string; remaining: number } | null> {
  const list = await c.env.DB.prepare(
    'SELECT kind, (SELECT COUNT(*) FROM list_items WHERE list_id = lists.id AND done = 0 AND (? IS NULL OR member_id IS NULL OR member_id = ?)) AS remaining FROM lists WHERE id = ?',
  )
    .bind(forMember, forMember, listId)
    .first<{ kind: string; remaining: number }>();
  return list && { kind: list.kind, remaining: Number(list.remaining) };
}

/** Snapshot one optional responsibility tick; retries reuse the same ordinary completion. */
async function completeOngoing(c: Context<{ Bindings: Env }>, source: ChoreRow, date: string, memberId: string | undefined, operation: OngoingOperation): Promise<CompletionResult> {
  const id = source.id;
  // The queued operation keeps this id across retries. Scope it to this definition so an
  // operation cannot overwrite another responsibility's history, even with the same token.
  const completionId = `${id}:${operation.operationId ?? crypto.randomUUID()}`;
  const prior = await c.env.DB.prepare('SELECT c.id, c.due_date, cc.status, cc.member_id AS done_by FROM chores c LEFT JOIN chore_completions cc ON cc.chore_id = c.id AND cc.date = ? WHERE c.id = ?').bind(date, completionId).first<{ id: string; due_date: string; status: string | null; done_by: string | null }>();
  if (prior && prior.due_date !== date) return { notDue: stored('error', 'That tick belongs to another date.') };
  if (prior?.status) {
    const blocked = await ownerBlock(c, memberId, null, prior.done_by);
    if (blocked) return { blocked };
    operation.completionId = completionId;
    return prior.status === 'pending' ? 'pending' : true;
  }
  if (!prior) {
    // Check the checklist before writing the snapshot, so a blocked tap leaves nothing behind.
    if (source.list_id) {
      const remaining = (await checklistOf(c, source.list_id, memberId ?? (await ownDevice(c)) ?? null))?.remaining ?? 0;
      if (remaining > 0) return remaining;
    }
    // A concurrent replay can insert the same snapshot; only that id is ignored.
    await c.env.DB.prepare('INSERT OR IGNORE INTO chores (id, title, emoji, member_id, points, due_date, active, sort, created_at, list_id, needs_approval, library_id, category, source_id) VALUES (?,?,?,NULL,?,?,0,?,?,?,?,?,?,?)')
      .bind(completionId, source.title, source.emoji, source.points, date, source.sort, new Date().toISOString(), source.list_id ?? null, source.needs_approval ?? null, source.library_id ?? null, source.category ?? null, id).run();
  }
  operation.completionId = completionId;
  return completeChore(c, completionId, date, memberId);
}

export async function completeChore(c: Context<{ Bindings: Env }>, id: string, date: string, memberId: string | undefined, timedPlay = false, upkeepInput?: DoneInput, operation: OngoingOperation = {}): Promise<CompletionResult> {
  // A member's own device credits them when no one is named (an Anyone chore, like the app does).
  memberId ??= (await deviceOwner(c)) ?? undefined;
  const [choreRes, settingsRes, completionRes,...awayRes] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(
      `SELECT c.*, (SELECT needs_approval FROM members WHERE id = COALESCE(?, c.member_id)) AS member_needs_approval, (SELECT member_id FROM chore_completions WHERE chore_id = c.id AND date = ?) AS done_by, (SELECT COUNT(*) FROM chore_completions WHERE chore_id = c.id AND date != ?) AS other_days, (SELECT enabled FROM plugins WHERE id = c.plugin_id) AS plugin_enabled, (SELECT id FROM upkeep_jobs WHERE handed_chore_id = c.id) AS upkeep_job FROM chores c WHERE ${schoolworkVisibleSql("c")} AND c.id = ? AND c.archived = 0`,
    ).bind(memberId ?? null, date, date, id),
    c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('timezone', 'lateCompletionCredit')"),
    c.env.DB.prepare('SELECT status, member_id, upkeep_logged, (SELECT input FROM upkeep_pending WHERE chore_id = ? AND date = ?) AS input FROM chore_completions WHERE chore_id = ? AND date = ?').bind(id, date, id, date),
    ...awayStatements(c.env.DB,date,date),
  ]);
  const chore = choreRes.results[0] as (ChoreRow & { approve_timed_play: number; member_needs_approval: number | null; done_by: string | null; other_days: number; plugin_enabled: number | null; upkeep_job: string | null }) | undefined;
  if (!chore) return 'not found';
  const away=awayFromResults(awayRes),duty=away.duty(chore,date);
  const originalMember=chore.member_id;
  if(duty.excused&&!chore.done_by)return {notDue:stored('error','This chore is paused while away.')};
  chore.member_id=duty.memberId;
  if(!originalMember&&memberId&&!away.forMember({...chore,member_id:originalMember},date,memberId))return {notDue:stored('error','This chore is for someone at home that day.')};
  // A later handoff never transfers an already-earned completion or rewrites an offline replay.
  if(duty.handoff&&chore.done_by){
    const historyBlock=await ownerBlock(c,memberId,chore.done_by);
    if(historyBlock&&memberId!==duty.memberId)return {blocked:historyBlock};
    return false;
  }
  if(duty.handoff){
    const recipient=await c.env.DB.prepare('SELECT needs_approval FROM members WHERE id=?').bind(duty.memberId).first<{needs_approval:number}>();
    chore.member_needs_approval=recipient?.needs_approval??null;
  }
  if(duty.handoff&&memberId&&memberId!==duty.memberId)return {blocked:stored('error','This chore has been handed to someone else for that day.')};
  if(timedPlay&&(duty.excused||!away.forMember({...chore,member_id:originalMember},date,memberId??'')))return {notDue:stored('error','This chore is paused while away.')};
  const blocked = await ownerBlock(c, memberId, chore.member_id, chore.done_by);
  if (blocked) return { blocked };
  const eligible = eligibleOf(chore);
  if (eligible && memberId && !eligible.includes(memberId)) return { notDue: stored('error', 'This chore is for someone else.') };
  const settings = new Map((settingsRes.results as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  const tz = settings.get('timezone') ?? hostTimezone();
  const today = todayInTz(tz);
  const display = (await requestKey(c))?.scope === 'display';
  // Points are counted per day ticked, so a day has to be one the chore is really due on; and a
  // wall screen or kid's device only ticks around today (a parent's device can fix up older days).
  // A one-off with no day set (made through the API) is done once, on whichever day.
  const due = chore.ongoing ? date >= (chore.due_date ?? todayInTz(tz, new Date(chore.created_at))) : chore.source_id ? chore.due_date === date : chore.rrule || chore.due_date ? dueOnDate(chore, date, tz) : !Number(chore.other_days);
  if ((!chore.active && !chore.source_id) || !due) return { notDue: stored('error', "This chore isn't due on that day.") };
  if (display && (date < shiftDay(today, -DISPLAY_DAYS_BACK) || date > shiftDay(today, 1))) return { notDue: stored('error', "From this device a chore can be ticked for the last {n} days. Older days are for a parent's device.", { n: DISPLAY_DAYS_BACK }) };
  if (chore.ongoing) return completeOngoing(c, chore, date, memberId, operation);
  // So does a grown-up's own full-access device (their phone), which otherwise acts for anyone.
  if (!memberId && !chore.member_id) memberId = (await ownDevice(c)) ?? undefined;
  const who = memberId ?? chore.member_id;
  const upkeepDetails = chore.upkeep_job ? JSON.stringify({ doneOn: date, createdBy: who, createdKeyId: (await requestKey(c))?.id ?? null, ...upkeepInput }) : null;
  // A lost reply can be retried after the checklist was reset or a parent approved the tick.
  // Keep the current status and earned points. Explicit upkeep details may still be edited.
  type PriorCompletion = { status: string; member_id: string | null; input: string | null; upkeep_logged: number };
  const replay = async (fresh = false): Promise<CompletionResult | null> => {
    const prior = fresh ? await c.env.DB.prepare('SELECT status, member_id, upkeep_logged, (SELECT input FROM upkeep_pending WHERE chore_id = ? AND date = ?) AS input FROM chore_completions WHERE chore_id = ? AND date = ?')
      .bind(id, date, id, date).first<PriorCompletion>() : completionRes.results[0] as PriorCompletion | undefined;
    if (!prior || !(timedPlay || chore.source_id || (prior.member_id === who && (!upkeepInput || prior.input === upkeepDetails || (prior.status === 'approved' && !!prior.upkeep_logged))))) return null;
    await recoverLogs(prior.status, prior.member_id);
    return timedPlay ? false : prior.status === 'pending' ? 'pending' : true;
  };
  const recoverLogs = async (status: string, member: string | null) => {
    if (chore.upkeep_job && status === 'approved') await upkeepDone(c, id, date, member, upkeepInput);
    if (chore.school_subject_id) {
      if (status === 'pending') await unschoolFromChore(c, id, date);
      else await schoolFromChore(c, chore, date, member, !!(chore.needs_approval ?? chore.member_needs_approval));
    }
  };
  const existing = await replay();
  if (existing !== null) return existing;
  // A scheduled chore from a past day gets ticked without reading or resetting the current
  // checklist. Otherwise the member's items and the unassigned ones must be complete.
  const forMember = chore.member_id ?? memberId ?? null;
  let checklistKind: string | null = null;
  if (chore.list_id && (date >= today || chore.source_id)) {
    const list = await checklistOf(c, chore.list_id, forMember);
    if (list && list.remaining > 0) return (await replay(true)) ?? list.remaining;
    checklistKind = list?.kind ?? null;
  }
  // Parent devices (admin keys) are approved straight away. Timed play follows the chore's own
  // "even for timed play" switch; a tick follows the chore, else the person's default.
  // An activity chore whose activity was removed or turned off can't be played, so a tick off a
  // parent's device always waits for an OK rather than earning the points unseen.
  const activityGone = !!chore.plugin_id && !Number(chore.plugin_enabled);
  const needsOk = timedPlay ? !!chore.approve_timed_play : activityGone || !!(chore.needs_approval ?? chore.member_needs_approval);
  const pending = needsOk && display;
  const pointsAwarded = pending ? 0 : lateCompletionPoints(chore.points, date < today, Number(settings.get('lateCompletionCredit') ?? 50));
  // Re-ticking an existing completion (e.g. to change who did it) keeps the points and status it
  // already has, unless it now names someone else whose tick needs a parent's OK: that one waits.
  const waits = "excluded.status = 'pending' AND chore_completions.member_id IS NOT excluded.member_id";
  const goal = readChoreGoal(chore.repeat_goal);
  const period = goal && chore.due_date ? goalPeriod(goal, chore.due_date, date) : null;
  const capacity = period && goal ? ` WHERE EXISTS (SELECT 1 FROM chore_completions WHERE chore_id = ? AND date = ?) OR (SELECT COUNT(*) FROM chore_completions WHERE chore_id = ? AND date BETWEEN ? AND ?) < ?` : ' WHERE 1';
  const capacityArgs = period && goal ? [id, date, id, chore.due_date! > period.from ? chore.due_date! : period.from, period.to, goal.times] : [];
  const awayVersion=(awayRes[3].results[0] as {version:number}).version;
  let writeResults:{results:unknown[]}[];
  // Webhooks, pushes and checklist resets are at most once: a crash after saving may lose them.
  // Durable logs carry transactional progress and can safely recover on a replay.
  try{writeResults = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(`SELECT json(CASE WHEN (${AWAY_VERSION_SQL}) = ? AND EXISTS(SELECT 1 FROM chores WHERE id=? AND member_id IS ?) THEN 'true' ELSE 'duty_changed' END)`).bind(awayVersion,id,originalMember),
    c.env.DB.prepare(
      `INSERT INTO chore_completions (id, chore_id, date, member_id, completed_at, points_awarded, status, upkeep_logged, school_logged) SELECT ?,?,?,?,?,?,?,0,0${capacity} ON CONFLICT(chore_id, date) DO ${timedPlay || chore.source_id ? 'NOTHING' : `UPDATE SET status = CASE WHEN ${waits} THEN 'pending' ELSE status END, points_awarded = CASE WHEN ${waits} THEN 0 ELSE points_awarded END, member_id = excluded.member_id, completed_at = excluded.completed_at WHERE chore_completions.member_id IS NOT excluded.member_id OR (? IS NOT NULL AND chore_completions.upkeep_logged = 0 AND NOT EXISTS (SELECT 1 FROM upkeep_pending WHERE chore_id = ? AND date = ? AND input = ?))`} RETURNING status, points_awarded`,
    ).bind(crypto.randomUUID(), id, date, who, new Date().toISOString(), pointsAwarded, pending ? 'pending' : 'approved', ...capacityArgs, ...(!timedPlay && !chore.source_id ? [upkeepInput ? upkeepDetails : null, id, date, upkeepDetails] : [])),
    // Keep details until logging succeeds, so concurrent identical requests see the same claim.
    ...(chore.upkeep_job ? [c.env.DB.prepare("INSERT INTO upkeep_pending (chore_id, date, input) SELECT ?,?,? WHERE changes() > 0 AND EXISTS (SELECT 1 FROM chore_completions WHERE chore_id = ? AND date = ?) ON CONFLICT(chore_id, date) DO UPDATE SET input = excluded.input")
      .bind(id, date, upkeepDetails, id, date)] : []),
    c.env.DB.prepare('DELETE FROM chore_rejections WHERE chore_id = ? AND date = ? AND EXISTS (SELECT 1 FROM chore_completions WHERE chore_id = ? AND date = ?)').bind(id, date, id, date), // ticked again: the "Not yet" note goes
    c.env.DB.prepare('DELETE FROM chore_dismissals WHERE chore_id = ? AND date = ? AND EXISTS (SELECT 1 FROM chore_completions WHERE chore_id = ? AND date = ?)').bind(id, date, id, date), // ticked after all: no longer "not done"
    c.env.DB.prepare('SELECT status, member_id FROM chore_completions WHERE chore_id = ? AND date = ?').bind(id, date),
  ]);}catch(error){if(String(error).includes('malformed JSON'))return {notDue:stored('error','The chore duties changed. Refresh the plan before ticking it off.')};throw error;}
  const writtenRes=writeResults[1];
  const written = writtenRes.results[0] as { status: string; points_awarded: number } | undefined;
  if (!written) {
    const current = writeResults.at(-1)!.results[0] as { status: string; member_id: string | null } | undefined;
    if (current) {
      await recoverLogs(current.status, current.member_id);
      return timedPlay ? false : current.status === 'pending' ? 'pending' : true;
    }
    return goal && !timedPlay ? { notDue: stored('error', 'This goal is full for this interval. Undo a completion to make room.') } : false;
  }
  // A reusable checklist starts fresh for the next time the chore comes round - just this
  // member's items and the shared ones, so a sibling's ticks on the same list survive.
  if (chore.list_id && checklistKind === 'reusable') {
    await resetListItems(c.env.DB, chore.list_id, forMember, null, who ? { memberId: who, label: null } : await actorOf(c));
    emit(c, 'list.changed', { id: chore.list_id });
  }
  if (written.status === 'pending') {
    if (chore.school_subject_id) await unschoolFromChore(c, id, date);
    emit(c, 'chore.pending', { id, date, title: chore.title, memberId: who });
    const name = who ? (await c.env.DB.prepare('SELECT name FROM members WHERE id = ?').bind(who).first<{ name: string }>())?.name : null;
    notifyChoreApproval(c.env, execCtx(c), 'parents', `approve:${id}:${date}`, {
      text: (lang) => {
        const { t } = words(lang);
        return { title: t('{name} finished {chore}. Approve?', { name: name ?? t('Someone'), chore: chore.title }), body: t('Open Chores to approve it or say not yet.') };
      },
      url: '/#/chores',
      memberIds: who ? [who] : [],
    });
    return 'pending';
  }
  // Title and member ride along so a receiver (Home Assistant, n8n) can act without a lookup.
  emit(c, 'chore.completed', { id, date, title: chore.title, memberId: who, points: written.points_awarded });
  if (chore.upkeep_job) await upkeepDone(c, id, date, who, upkeepInput); // a kid's upkeep chore (upkeep.ts): logs the job
  if (chore.school_subject_id) await schoolFromChore(c, chore, date, who); // schoolwork: logs its school time
  return true;
}

/** A kid's upkeep chore ticked off and approved (upkeep.ts): the job is logged as done by them. */
async function upkeepDone(c: Context<{ Bindings: Env }>, id: string, date: string, memberId: string | null | undefined, input?: DoneInput): Promise<void> {
  const done = await logFromChore(c.env.DB, id, date, memberId ?? null, { createdKeyId: (await requestKey(c))?.id ?? null, ...input });
  if (done) emit(c, 'upkeep.done', done);
}

function execCtx(c: Context<{ Bindings: Env }>) {
  try {
    return c.executionCtx;
  } catch {
    return undefined; // Node: no ExecutionContext
  }
}

choresRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/chores/{id}/complete', middleware: [people('body:memberId')] as const,
    tags: ['Chores'],
    summary: 'Mark a chore complete for a date',
    security: [{ Bearer: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: z.object({ date: MealDateSchema, memberId: z.string().optional(), operationId: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/).optional() }) } } },
    },
    responses: {
      200: { description: 'ok; pending: true when it waits for a parent\'s OK', content: { 'application/json': { schema: z.object({ ok: z.boolean(), pending: z.boolean(), completionId: z.string().optional() }) } } },
      400: { description: "not a date, a day the chore isn't due on (or it's paused), or from a wall screen or kid's device a day more than a week back or more than a day ahead", content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "this device belongs to someone else", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
      409: { description: 'checklist not finished', content: { 'application/json': { schema: ErrorSchema.extend({ remaining: z.number() }) } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { date, memberId, operationId } = c.req.valid('json');
    const operation: OngoingOperation = { operationId };
    const r = await completeChore(c, id, date, memberId, false, undefined, operation);
    if (r === 'not found') return c.json({ error: 'not found' }, 404);
    if (typeof r === 'object') return 'blocked' in r ? c.json({ error: r.blocked }, 403) : c.json({ error: r.notDue }, 400);
    if (typeof r === 'number') return c.json({ error: `Checklist not finished (${r} left)`, remaining: r }, 409);
    return c.json({ ok: true, pending: r === 'pending', ...(operation.completionId ? { completionId: operation.completionId } : {}) }, 200);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/chores/{id}/complete',
    tags: ['Chores'],
    summary: 'Undo a chore completion for a date (schoolwork is unavailable while School is off)',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), query: z.object({ date: MealDateSchema }) },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: 'School is turned off', content: { 'application/json': { schema: ErrorSchema } } },
      400: { description: "from a wall screen or kid's device, a day more than a week back or more than a day ahead", content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: 'this device belongs to someone else', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { date } = c.req.valid('query');
    const chore = await c.env.DB.prepare(`SELECT title, member_id, ${schoolworkVisibleSql()} AS school_visible, (SELECT member_id FROM chore_completions WHERE chore_id = chores.id AND date = ?) AS done_by FROM chores WHERE id = ?`)
      .bind(date, id)
      .first<{ title: string; member_id: string | null; done_by: string | null; school_visible: number }>();
    if (chore && !chore.school_visible) return c.json({ error: 'not found' }, 404);
    // A completion belongs to whoever earned it, including a temporary handoff recipient.
    const blocked = await ownerBlock(c, chore?.done_by ?? chore?.member_id);
    if (blocked) return c.json({ error: blocked }, 403);
    // Undoing follows the tick's window: a wall screen or kid's device can't wipe older days (and their points).
    if ((await requestKey(c))?.scope === 'display') {
      const today = todayInTz((await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone());
      if (date < shiftDay(today, -DISPLAY_DAYS_BACK) || date > shiftDay(today, 1)) return c.json({ error: stored('error', "From this device a chore can be ticked for the last {n} days. Older days are for a parent's device.", { n: DISPLAY_DAYS_BACK }) }, 400);
    }
    await c.env.DB.prepare('DELETE FROM chore_completions WHERE chore_id = ? AND date = ?').bind(id, date).run();
    emit(c, 'chore.uncompleted', { id, date, title: chore?.title ?? null, memberId: chore?.member_id ?? null });
    const upkeepJob = await unlogFromChore(c.env.DB, id, date); // a kid's upkeep chore: its Done goes too
    if (upkeepJob) emit(c, 'upkeep.changed', { id: upkeepJob, kind: 'job' });
    await unschoolFromChore(c, id, date); // schoolwork: its school time goes too
    return c.json({ ok: true }, 200);
  },
);

// ---- Parent approval. Not in auth.ts's display allow-list, so only parent devices (admin keys)
// reach these; wall screens and kids' devices can tick and untick but never approve.

const PendingApprovalSchema = z
  .object({
    choreId: z.string(),
    schoolKind: z.enum(['lesson', 'homework', 'test', 'project']).nullable().openapi({ description: 'Schoolwork kind, or null for an ordinary chore.' }),
    title: z.string(),
    emoji: z.string().nullable(),
    date: z.string(),
    memberId: z.string().nullable(),
    completedAt: z.string(),
    points: z.number().openapi({ description: 'What approving awards (late credit from the day it was ticked, not today).' }),
  })
  .openapi('PendingApproval');

type PendingRow = { school_kind: 'lesson' | 'homework' | 'test' | 'project' | null; chore_id: string; title: string; emoji: string | null; date: string; member_id: string | null; completed_at: string; points: number };

async function creditSettings(c: { env: Env }) {
  const { results } = await c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('timezone', 'lateCompletionCredit')").all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  return { tz: map.get('timezone') ?? hostTimezone(), credit: Number(map.get('lateCompletionCredit') ?? 50) };
}

// Late credit is judged by when it was ticked: done on the day earns in full even if approved tomorrow.
function approvalPoints(row: PendingRow, s: { tz: string; credit: number }): number {
  return lateCompletionPoints(row.points, row.date < todayInTz(s.tz, new Date(row.completed_at)), s.credit);
}

export const PENDING_SQL =
  `SELECT cc.chore_id, c.school_kind, c.title, c.emoji, cc.date, cc.member_id, cc.completed_at, c.points FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id WHERE ${schoolworkVisibleSql('c')} AND cc.status = 'pending'`;

choresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/chores/pending',
    tags: ['Chores'],
    summary: "Chores waiting for a parent's OK, oldest first (parent devices only)",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(PendingApprovalSchema) } } } },
  }),
  async (c) => {
    const s = await creditSettings(c);
    const { results } = await c.env.DB.prepare(`${PENDING_SQL} ORDER BY cc.completed_at`).all<PendingRow>();
    return c.json(results.map((r) => ({ choreId: r.chore_id, schoolKind: r.school_kind, title: r.title, emoji: r.emoji, date: r.date, memberId: r.member_id, completedAt: r.completed_at, points: approvalPoints(r, s) })), 200);
  },
);

const DateBody = z.object({ date: z.string() });

choresRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/chores/{id}/approve',
    tags: ['Chores'],
    summary: "Approve a completion waiting for a parent's OK: awards its points and emits chore.completed (parent devices only)",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: DateBody } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean(), points: z.number() }) } } },
      404: { description: 'nothing waiting for approval', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { date } = c.req.valid('json');
    const row = await c.env.DB.prepare(`${PENDING_SQL} AND cc.chore_id = ? AND cc.date = ?`).bind(id, date).first<PendingRow>();
    if (!row) return c.json({ error: 'nothing waiting for approval' }, 404);
    const points = approvalPoints(row, await creditSettings(c));
    // Guarded on status so a double tap (two parents at once) awards once.
    const res = await c.env.DB.prepare("UPDATE chore_completions SET status = 'approved', points_awarded = ? WHERE chore_id = ? AND date = ? AND status = 'pending'").bind(points, id, date).run();
    if (res.meta.changes === 0) return c.json({ error: 'nothing waiting for approval' }, 404);
    emit(c, 'chore.completed', { id, date, title: row.title, memberId: row.member_id, points });
    await upkeepDone(c, id, date, row.member_id);
    const chore = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND id = ?`).bind(id).first<ChoreRow>();
    if (chore?.school_subject_id) await schoolFromChore(c, chore, date, row.member_id, true);
    return c.json({ ok: true, points }, 200);
  },
);

choresRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/chores/{id}/reject',
    tags: ['Chores'],
    summary: "\"Not yet\": remove a completion waiting for a parent's OK and leave an optional note on the chore until it's ticked again; tells the kid's devices (parent devices only)",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: DateBody.extend({ note: z.string().max(200).optional() }) } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: 'nothing waiting for approval', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { date, note: raw } = c.req.valid('json');
    const note = raw?.trim() || null;
    const row = await c.env.DB.prepare(`${PENDING_SQL} AND cc.chore_id = ? AND cc.date = ?`).bind(id, date).first<PendingRow>();
    if (!row) return c.json({ error: 'nothing waiting for approval' }, 404);
    const now = new Date().toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM chore_completions WHERE chore_id = ? AND date = ? AND status = 'pending'").bind(id, date),
      c.env.DB.prepare('DELETE FROM upkeep_pending WHERE chore_id = ? AND date = ?').bind(id, date),
      c.env.DB.prepare(
        'INSERT INTO chore_rejections (chore_id, date, member_id, note, rejected_at) VALUES (?,?,?,?,?) ON CONFLICT(chore_id, date) DO UPDATE SET member_id = excluded.member_id, note = excluded.note, rejected_at = excluded.rejected_at',
      ).bind(id, date, row.member_id, note, now),
    ]);
    emit(c, 'chore.rejected', { id, date, title: row.title, memberId: row.member_id, note });
    if (row.member_id) {
      notifyChoreApproval(c.env, execCtx(c), { owner: row.member_id }, `notyet:${id}:${date}:${now}`, {
        text: (lang) => {
          const { t } = words(lang);
          return { title: t('Not yet: {chore}', { chore: row.title }), body: note ?? t('Give it another go, then tick it again.') };
        },
        url: '/#/chores',
        memberIds: [row.member_id],
      });
    }
    return c.json({ ok: true }, 200);
  },
);

// Dismiss only the missed occurrence, never complete it or change its future schedule.
choresRoutes.openapi(createRoute({
  method: 'put', path: '/api/chores/{id}/dismissal', tags: ['Chores'],
  summary: 'Dismiss a late chore as not done, or undo that dismissal (parent only)',
  security: [{ Bearer: [] }],
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.object({ date: MealDateSchema, dismissed: z.boolean() }) } } } },
  responses: {
    200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
    400: { description: 'not a late occurrence', content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    409: { description: 'already completed', content: { 'application/json': { schema: ErrorSchema } } },
  },
}), async c => {
  const { id } = c.req.valid('param');
  const { date, dismissed } = c.req.valid('json');
  const chore = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND id = ?`).bind(id).first<ChoreRow>();
  if (!chore) return c.json({ error: 'not found' }, 404);
  if (dismissed) {
    const tz = (await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>())?.value ?? hostTimezone();
    const today = todayInTz(tz);
    if (!chore.active || chore.archived || chore.ongoing || chore.repeat_goal || date < shiftDay(today, -DISPLAY_DAYS_BACK) || date >= today || !dueOnDate(chore, date, tz)) {
      return c.json({ error: stored('error', 'Only a missed chore from the last seven days can be dismissed.') }, 400);
    }
    const completed = await c.env.DB.prepare('SELECT 1 FROM chore_completions WHERE chore_id = ? AND date = ?').bind(id, date).first();
    if (completed) return c.json({ error: stored('error', 'This chore has already been ticked off.') }, 409);
    await c.env.DB.prepare('INSERT OR IGNORE INTO chore_dismissals (chore_id, date, dismissed_at) VALUES (?, ?, ?)').bind(id, date, new Date().toISOString()).run();
  } else {
    await c.env.DB.prepare('DELETE FROM chore_dismissals WHERE chore_id = ? AND date = ?').bind(id, date).run();
  }
  await emit(c, 'chore.dismissal.changed', { choreId: id, date, dismissed });
  return c.json({ ok: true as const }, 200);
});
