import { familyLang, stored, words, type Lang } from '../i18n.ts';
import type { KinwallDb } from '../db.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { tripChanged } from '../village-trips.ts';
import { emit } from '../bus.ts';
import { hostTimezone } from '../env.ts';
import { AvatarSchema, ErrorSchema, LanguageSchema, MemberInputSchema, MemberSchema, TEMP_CHECK_OFF, TRANSITIONS_OFF } from '../schemas.ts';
import { parseMemberIds } from '../calendar-members.ts';
import { balanceOf, pointTotalsStmt, type PointTotals } from '../stickers.ts';
import { privacyOf } from '../journal-privacy.ts';
import { actorOf, deviceOwner, isConnectedApp, ownDevice, requestKey } from '../auth.ts';
import type { Context } from 'hono';
import type { KinwallStatement } from '../db.ts';
import { recordNotification } from '../notify.ts';
import { pushGrownUps, securityEventStmts } from './security-events.ts';
import { pictureUrl } from './photos.ts';
import { holidayShop } from './countdown.ts';
import { idsOf, petInputError, type PET_TYPES } from '../pets.ts';
import { lookAfterIds } from '../family.ts';

export const membersRoutes = createRouter();

type MemberRow = { kind?: 'person' | 'pet'; pet_type?: (typeof PET_TYPES)[number] | null; caregiver_ids?: string; id: string; name: string; color: string; avatar: string | null; birthday: string | null; birthday_message?: string | null; sort: number; created_at: string; needs_approval?: number; sees_family?: number; grown_up?: number; helper?: number; looks_after?: string; transitions: string | null; reward_goal?: string | null; temp_check?: string | null; journal_private?: number | null; journal_private_allowed?: number | null; picture_id?: string | null; language?: string | null };

// The stored JSON, or off. Shared with notify.ts (which only acts on `on`).
export function parseTransitions(raw: string | null): typeof TRANSITIONS_OFF {
  if (!raw) return TRANSITIONS_OFF;
  try {
    return { ...TRANSITIONS_OFF, ...JSON.parse(raw) };
  } catch {
    return TRANSITIONS_OFF;
  }
}

/** A member's Temp check settings (members.temp_check), or off. */
export function parseTempCheck(raw: string | null | undefined): typeof TEMP_CHECK_OFF {
  if (!raw) return TEMP_CHECK_OFF;
  try {
    return { ...TEMP_CHECK_OFF, ...JSON.parse(raw) };
  } catch {
    return TEMP_CHECK_OFF;
  }
}

// Goals set around now: the household's today is within a day of UTC's, so this reads before the
// timezone is known (in the same batch), and todayGoals picks today's.
const recentGoals = (db: KinwallDb) => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return db.prepare('SELECT member_id, date, goal FROM temp_checks WHERE date BETWEEN ? AND ? AND goal IS NOT NULL').bind(day(-1), day(1));
};
type GoalRow = { member_id: string; date: string; goal: string };

/** Today's goals by member (household day): only while the member has Temp check and its goal question on. */
function todayGoals(goals: GoalRow[], today: string, rows: MemberRow[]): Map<string, string> {
  const on = new Set(rows.filter((r) => { const t = parseTempCheck(r.temp_check); return t.on && t.goal; }).map((r) => r.id));
  return new Map(goals.filter((r) => r.date === today && on.has(r.member_id)).map((r) => [r.member_id, r.goal]));
}

// 18 or older on `today` (YYYY-MM-DD), from a birthday with a year. Same rule as migration 0051;
// used to infer grown-ups in imports from before the flag existed.
export function isAdultBirthday(birthday: string | null | undefined, today: string): boolean {
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return false;
  return `${String(Number(birthday.slice(0, 4)) + 18).padStart(4, '0')}${birthday.slice(4)}` <= today;
}

// Exported for reuse by routes/leaderboard.ts (period boundaries use the same household tz/weekStart).
// Cached per timezone (a board or snapshot asks once per event).
const dayFormats = new Map<string, Intl.DateTimeFormat>();
export function todayInTz(tz: string, at = new Date()): string {
  let f = dayFormats.get(tz);
  if (!f) dayFormats.set(tz, (f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }))); // en-CA -> YYYY-MM-DD
  return f.format(at);
}

export function weekStartDate(tz: string, weekStart: 0 | 1, at = new Date()): string {
  const todayStr = todayInTz(tz, at);
  const [y, m, d] = todayStr.split('-').map(Number);
  const asUtcNoon = new Date(Date.UTC(y, m - 1, d, 12)); // noon avoids DST-edge date-shift
  const dow = asUtcNoon.getUTCDay(); // 0=Sun..6=Sat
  const diff = (dow - weekStart + 7) % 7;
  asUtcNoon.setUTCDate(asUtcNoon.getUTCDate() - diff);
  return asUtcNoon.toISOString().slice(0, 10);
}

export async function household(db: KinwallDb): Promise<{ tz: string; weekStart: 0 | 1 }> {
  const { results } = await db
    .prepare("SELECT key, value FROM settings WHERE key IN ('timezone','weekStart')")
    .all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  return { tz: map.get('timezone') ?? hostTimezone(), weekStart: (Number(map.get('weekStart') ?? 0) as 0 | 1) };
}

async function pointsFor(db: KinwallDb, memberId: string, tz: string, weekStart: 0 | 1) {
  const row = await db
    .prepare(`SELECT today, week FROM (${PERIOD_POINTS_SQL}) WHERE member_id = ?3`)
    .bind(todayInTz(tz), weekStartDate(tz, weekStart), memberId)
    .first<{ today: number; week: number }>();
  return { pointsToday: row?.today ?? 0, pointsWeek: row?.week ?? 0 };
}

// All members' today/week points in one query (grouped + conditional SUM) instead of two
// queries per member - what GET /api/members uses instead of pointsFor() in a loop. Balances ride
// the same batch, so it stays one round trip. Binds ?1 today, ?2 week start: only this week's daily
// totals are read. Chore points plus bonus points (routes/bonus-points.ts) by the day they count on,
// kept per member and day by migration 0139's triggers; check-ins and spending aren't period points.
export const PERIOD_POINTS_SQL = `SELECT member_id,
                COALESCE(SUM(CASE WHEN date = ?1 THEN points ELSE 0 END), 0) AS today,
                COALESCE(SUM(points), 0) AS week
         FROM member_daily_points WHERE date >= ?2 AND date <= ?1
         GROUP BY member_id`;

async function pointsByMember(db: KinwallDb, tz: string, weekStart: 0 | 1): Promise<Map<string, Points>> {
  const today = todayInTz(tz);
  const weekFrom = weekStartDate(tz, weekStart);
  const [periodRes, totalsRes] = await db.batch<unknown>([
    db
      .prepare(PERIOD_POINTS_SQL)
      .bind(today, weekFrom),
    pointTotalsStmt(db),
  ]);
  const period = new Map((periodRes.results as { member_id: string; today: number; week: number }[]).map((r) => [r.member_id, r]));
  return new Map(
    (totalsRes.results as PointTotals[]).map((t) => {
      const p = period.get(t.member_id);
      return [t.member_id, { pointsToday: p?.today ?? 0, pointsWeek: p?.week ?? 0, balance: t.earned - t.spent }];
    }),
  );
}

type Points = { pointsToday: number; pointsWeek: number; balance: number };
const NO_POINTS: Points = { pointsToday: 0, pointsWeek: 0, balance: 0 };

type Goal = { rewardId: string; title: string; emoji: string | null; cost: number; surprise?: true };

// Active rewards by id, for members' goals (an archived or deleted goal reads as none, and so does a
// holiday shop reward while the shop is closed: the goal comes back with the next countdown). One
// that hasn't dropped yet is a surprise to everyone here, since goals show on the Board.
type GoalRewardRow = { id: string; title: string; emoji: string | null; cost: number; holiday: number; drops_at: string | null };
const GOALS_SQL = 'SELECT id, title, emoji, cost, holiday, drops_at FROM rewards WHERE active = 1';
async function toGoals(db: KinwallDb, rows: GoalRewardRow[]): Promise<Map<string, Goal>> {
  const shopOpen = rows.some((r) => r.holiday) && (await holidayShop(db)).open; // only looked up when it matters
  return new Map(rows.filter((r) => !r.holiday || shopOpen).map((r) => [r.id, r.drops_at && new Date(r.drops_at) > new Date() ? { rewardId: r.id, title: '', emoji: null, cost: r.cost, surprise: true } : { rewardId: r.id, title: r.title, emoji: r.emoji, cost: r.cost }]));
}
const goalRewards = async (db: KinwallDb) => toGoals(db, (await db.prepare(GOALS_SQL).all<GoalRewardRow>()).results);

function toApi(row: MemberRow, points: Points, goals: Map<string, Goal> = new Map(), todays: Map<string, string> = new Map()) {
  return { kind: row.kind ?? 'person', petType: row.pet_type ?? null, caregiverIds: idsOf(row.caregiver_ids), id: row.id, name: row.name, color: row.color, avatar: row.avatar, picture: row.picture_id ? pictureUrl(row.picture_id) : null, birthday: row.birthday ?? null, birthdayMessage: row.birthday_message ?? null, sort: row.sort, grownUp: !!row.grown_up, needsApproval: !!row.needs_approval, seesFamily: !!row.sees_family, helper: !!row.helper, looksAfter: row.helper ? parseMemberIds(row.looks_after) : [], ...points, transitionReminders: parseTransitions(row.transitions), rewardGoal: (row.reward_goal && goals.get(row.reward_goal)) || null, tempCheck: parseTempCheck(row.temp_check), todayGoal: todays.get(row.id) ?? null, privateJournal: privacyOf({ grown_up: row.grown_up ?? 0, journal_private: row.journal_private ?? null, journal_private_allowed: row.journal_private_allowed ?? 0 }), language: LanguageSchema.safeParse(row.language).data ?? null };
}

membersRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/members',
    tags: ['Members'],
    summary: 'List family members',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(MemberSchema) } } } },
  }),
  async (c) => {
    // household settings + the member list are independent reads - one batch, one round trip.
    const [settingsRes, membersRes, goalsRes, recentRes] = await c.env.DB.batch<unknown>([
      c.env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('timezone','weekStart')"),
      c.env.DB.prepare('SELECT * FROM members ORDER BY sort, created_at'),
      c.env.DB.prepare(GOALS_SQL),
      recentGoals(c.env.DB),
    ]);
    const settingsMap = new Map((settingsRes.results as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const tz = settingsMap.get('timezone') ?? hostTimezone();
    const weekStart = (Number(settingsMap.get('weekStart') ?? 0) as 0 | 1);
    const results = membersRes.results as unknown as MemberRow[];

    const points = await pointsByMember(c.env.DB, tz, weekStart);
    const goals = await toGoals(c.env.DB, goalsRes.results as GoalRewardRow[]);
    const todays = todayGoals(recentRes.results as GoalRow[], todayInTz(tz), results);
    return c.json(results.map((row) => toApi(row, points.get(row.id) ?? NO_POINTS, goals, todays)), 200);
  },
);

membersRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members',
    tags: ['Members'],
    summary: 'Create a family member',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: MemberInputSchema } } } },
    responses: { 201: { description: 'created', content: { 'application/json': { schema: MemberSchema } } }, 400: { description: 'invalid pet settings', content: { 'application/json': { schema: ErrorSchema } } } },
  }),
  async (c) => {
    const body = c.req.valid('json');
    const petError = await petInputError(c.env.DB, body);
    if (petError) return c.json({ error: petError }, 400);
    const helper = !!body.helper;
    const row: MemberRow = {
      id: crypto.randomUUID(),
      kind: body.kind ?? 'person', pet_type: body.petType ?? null, caregiver_ids: JSON.stringify([...new Set(body.caregiverIds ?? [])]),
      name: body.name,
      color: body.color,
      avatar: body.avatar ?? null,
      birthday: body.birthday ?? null,
      birthday_message: body.birthdayMessage?.trim() || null,
      // New ones go last; a flat 0 made every row tie, so the saved order couldn't hold.
      sort: body.sort ?? ((await c.env.DB.prepare('SELECT MAX(sort) AS m FROM members').first<{ m: number | null }>())?.m ?? -1) + 1,
      created_at: new Date().toISOString(),
      // A grown-up's chores never wait for an OK: needsApproval is ignored for them.
      // A helper is a grown-up (family.ts) whose devices start on only them.
      grown_up: body.grownUp || helper ? 1 : 0,
      needs_approval: body.needsApproval && !body.grownUp && !helper ? 1 : 0,
      sees_family: (body.seesFamily ?? (!!body.grownUp && !helper)) ? 1 : 0, // a grown-up's devices start on the whole family, a kid's on them
      helper: helper ? 1 : 0,
      looks_after: JSON.stringify(helper ? await lookAfterIds(c.env.DB, body.looksAfter ?? []) : []),
      transitions: body.transitionReminders ? JSON.stringify(body.transitionReminders) : null,
      temp_check: body.tempCheck ? JSON.stringify(body.tempCheck) : null,
      language: body.language ?? null,
    };
    await c.env.DB.prepare('INSERT INTO members (id, name, color, avatar, birthday, sort, created_at, grown_up, needs_approval, sees_family, transitions, temp_check, language, birthday_message, helper, looks_after, kind, pet_type, caregiver_ids) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(row.id, row.name, row.color, row.avatar, row.birthday, row.sort, row.created_at, row.grown_up, row.needs_approval, row.sees_family, row.transitions, row.temp_check, row.language, row.birthday_message, row.helper, row.looks_after, row.kind, row.pet_type, row.caregiver_ids)
      .run();
    emit(c, 'member.changed', { id: row.id });
    return c.json(toApi(row, NO_POINTS), 201);
  },
);

// Who is a grown-up decides who reads their journal (journal-privacy.ts) and which devices can be
// theirs (auth.ts validOwner), so changing it is never silent and never a connected app's to do
// (PATCH below and POST /api/import, routes/data.ts). It leaves a line in Security activity, a
// privacy note for that person and a push to parent devices (while they're marked a kid, their own
// phone isn't "theirs", so the note alone would wait). Marking a grown-up as a kid is theirs alone
// (their own full-access device) once there's something of theirs to protect (kidRefusal); before
// that ("I ticked the wrong box") any parent may. Afterwards their journal follows a kid's defaults
// (not private until a parent allows it), and what they wrote in private as a grown-up opens nowhere
// until they're a grown-up again, on their own full-access device (journal-privacy.ts privateLevel).
// Who is a helper (family.ts) changes what their devices show and who "everyone" is: like grown-ups,
// never a connected app's to change, and never someone who signs in with full access.
export const APP_HELPER = { error: "Connected apps can't change who is a helper. Do this from a parent's own device." };
export const APP_GROWN_UP = { error: "Connected apps can't change who is a grown-up. Do this from a parent's own device." };
/** Why `m` (a grown-up) can't be marked as a kid by this request, or null when it can: it's their
 * own full-access device, or they have no private journal entries or goal-check days written as a
 * grown-up and no full-access sign-in (API key, passkey, app sign-in) of their own. A refusal
 * changes nothing, so it isn't logged. */
export async function kidRefusal(c: Context<{ Bindings: Env }>, m: { id: string; name: string }): Promise<string | null> {
  if ((await requestKey(c))?.scope === 'admin' && (await ownDevice(c)) === m.id) return null;
  const has = await c.env.DB.prepare(`SELECT
      EXISTS (SELECT 1 FROM journal_entries WHERE member_id = ? AND private = 2) OR EXISTS (SELECT 1 FROM temp_checks WHERE member_id = ? AND private = 2) AS journal,
      EXISTS (SELECT 1 FROM api_keys WHERE owner = ? AND scope = 'admin') OR EXISTS (SELECT 1 FROM passkeys WHERE owner = ?) OR EXISTS (SELECT 1 FROM oauth_grants WHERE owner = ? AND scope = 'admin') AS signin`)
    .bind(m.id, m.id, m.id, m.id, m.id).first<{ journal: number; signin: number }>();
  const name = m.name;
  return has?.journal ? stored('error', '{name} has a private journal, so only {name} can change this, from their own phone or computer.', { name })
    : has?.signin ? stored('error', '{name} signs in with full access, so only {name} can change this, from their own phone or computer.', { name }) : null;
}
/** Whether `id` signs in with full access of their own (an API key, a passkey, the app's sign-in). */
export async function fullAccessOf(db: KinwallDb, id: string): Promise<boolean> {
  return !!(await db.prepare("SELECT EXISTS (SELECT 1 FROM api_keys WHERE owner = ?1 AND scope = 'admin') OR EXISTS (SELECT 1 FROM passkeys WHERE owner = ?1) OR EXISTS (SELECT 1 FROM oauth_grants WHERE owner = ?1 AND scope = 'admin') AS yes").bind(id).first<{ yes: number }>())?.yes;
}
/** For the batch that changes member `id` to `grownUp`. A kid's journal starts at a kid's defaults. */
export async function grownUpChangeStmts(c: Context<{ Bindings: Env }>, id: string, grownUp: boolean, name: string): Promise<KinwallStatement[]> {
  const db = c.env.DB;
  return [
    ...(grownUp ? [] : [db.prepare('UPDATE members SET journal_private = NULL, journal_private_allowed = 0 WHERE id = ?').bind(id)]),
    ...securityEventStmts(db, { kind: 'member.grown_up', summary: grownUp ? stored('security', '{name} is now marked as a grown-up', { name }) : stored('security', '{name} is no longer marked as a grown-up', { name }), by: await actorOf(c), about: id }),
  ];
}
/** After that batch: tell them, and parent devices. */
export async function noteGrownUpChange(c: Context<{ Bindings: Env }>, id: string, name: string, grownUp: boolean): Promise<void> {
  const note = (lang: Lang) => {
    const { t } = words(lang);
    return grownUp
      ? { title: t('{name} is now marked as a grown-up', { name }), body: t("Changed on a parent's device. {name}'s private journal entries open only on {name}'s own phone or computer.", { name }) }
      : { title: t('{name} is no longer marked as a grown-up', { name }), body: t("What {name} wrote in private as a grown-up stays private. It opens again only on {name}'s own phone or computer, once {name} is a grown-up again. New entries aren't private unless a parent allows it.", { name }) };
  };
  await recordNotification(c.env.DB, { kind: 'privacy', ...note(await familyLang(c.env.DB)), url: `/#/journal/${id}`, memberIds: [id], source: 'system' });
  pushGrownUps(c, note);
}

membersRoutes.openapi(
  createRoute({
    method: 'patch',
    path: '/api/members/{id}',
    tags: ['Members'],
    summary: "Update a family member. Changing grownUp, helper or looksAfter is for the family's own devices (not connected apps); it's logged in Security activity and that person gets a privacy note. A grown-up with a private journal or a full-access sign-in of their own can be marked as a kid only from their own device.",
    security: [{ Bearer: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: MemberInputSchema.partial() } } },
    },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: MemberSchema } } },
      400: { description: 'marking someone who signs in with full access as a helper', content: { 'application/json': { schema: ErrorSchema } } },
      403: { description: "a connected app changing grownUp, helper or looksAfter, or marking a grown-up as a kid from a device that isn't theirs once they have a private journal or a full-access sign-in", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const existing = await c.env.DB.prepare('SELECT * FROM members WHERE id = ?').bind(id).first<MemberRow>();
    if (!existing) return c.json({ error: 'not found' }, 404);
    const petError = await petInputError(c.env.DB, body, existing);
    if (petError) return c.json({ error: petError }, 400);
    // A helper is always a grown-up: marking one as a kid takes the helper away, making one a helper makes them a grown-up.
    const helper = body.grownUp === false ? false : (body.helper ?? !!existing.helper);
    const helperFlipped = helper !== !!existing.helper;
    if (body.helper && !body.grownUp && body.grownUp !== undefined) return c.json({ error: 'A helper is always a grown-up.' }, 400);
    const grownUp = helper || (body.grownUp ?? !!existing.grown_up);
    const flipped = grownUp !== !!existing.grown_up;
    if (flipped && (await isConnectedApp(c))) return c.json(APP_GROWN_UP, 403);
    if ((helperFlipped || body.looksAfter !== undefined) && (await isConnectedApp(c))) return c.json(APP_HELPER, 403);
    if ((!grownUp || helper) && (await c.env.DB.prepare("SELECT 1 FROM members WHERE kind = 'pet' AND EXISTS (SELECT 1 FROM json_each(caregiver_ids) WHERE value = ?) LIMIT 1").bind(id).first())) return c.json({ error: 'Choose another grown-up caregiver for their pets first.' }, 400);
    if (helperFlipped && helper && (await fullAccessOf(c.env.DB, id))) return c.json({ error: stored('error', '{name} signs in with full access, so they can’t be a helper. Remove their full-access sign-ins first.', { name: existing.name }) }, 400);
    const refused = flipped && !grownUp && (await kidRefusal(c, existing));
    if (refused) return c.json({ error: refused }, 403);
    const updated: MemberRow = {
      ...existing,
      pet_type: body.petType !== undefined ? body.petType : existing.pet_type,
      caregiver_ids: body.caregiverIds !== undefined ? JSON.stringify([...new Set(body.caregiverIds)]) : existing.caregiver_ids,
      name: body.name ?? existing.name,
      color: body.color ?? existing.color,
      avatar: body.avatar !== undefined ? body.avatar : existing.avatar,
      birthday: body.birthday !== undefined ? body.birthday : existing.birthday,
      birthday_message: body.birthdayMessage !== undefined ? body.birthdayMessage?.trim() || null : existing.birthday_message,
      sort: body.sort ?? existing.sort,
      grown_up: grownUp ? 1 : 0,
      needs_approval: body.needsApproval !== undefined ? (body.needsApproval ? 1 : 0) : existing.needs_approval,
      // Marking someone a grown-up, a kid or a helper starts them at that side's default unless this says otherwise.
      sees_family: body.seesFamily !== undefined ? (body.seesFamily ? 1 : 0) : flipped || helperFlipped ? (grownUp && !helper ? 1 : 0) : existing.sees_family,
      helper: helper ? 1 : 0,
      looks_after: JSON.stringify(!helper ? [] : body.looksAfter !== undefined ? await lookAfterIds(c.env.DB, body.looksAfter) : parseMemberIds(existing.looks_after)),
      transitions: body.transitionReminders ? JSON.stringify(body.transitionReminders) : existing.transitions,
      temp_check: body.tempCheck ? JSON.stringify(body.tempCheck) : existing.temp_check,
      language: body.language !== undefined ? body.language : (existing.language ?? null),
    };
    if (updated.grown_up) updated.needs_approval = 0; // a grown-up's chores never wait for an OK
    const trail = [
      ...(flipped ? await grownUpChangeStmts(c, id, !!updated.grown_up, updated.name) : []),
      ...(helperFlipped ? securityEventStmts(c.env.DB, { kind: 'member.helper', summary: helper ? stored('security', '{name} is now marked as a helper', { name: updated.name }) : stored('security', '{name} is no longer marked as a helper', { name: updated.name }), by: await actorOf(c), about: id }) : []),
    ];
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE members SET name = ?, color = ?, avatar = ?, birthday = ?, sort = ?, grown_up = ?, needs_approval = ?, sees_family = ?, transitions = ?, temp_check = ?, language = ?, birthday_message = ?, helper = ?, looks_after = ?, pet_type = ?, caregiver_ids = ? WHERE id = ?')
        .bind(updated.name, updated.color, updated.avatar, updated.birthday, updated.sort, updated.grown_up ?? 0, updated.needs_approval ?? 0, updated.sees_family ?? 0, updated.transitions, updated.temp_check ?? null, updated.language ?? null, updated.birthday_message ?? null, updated.helper ?? 0, updated.looks_after ?? '[]', updated.pet_type ?? null, updated.caregiver_ids ?? '[]', id),
      ...trail,
    ]);
    if (flipped) {
      if (!updated.grown_up) Object.assign(updated, { journal_private: null, journal_private_allowed: 0 });
      await noteGrownUpChange(c, id, updated.name, !!updated.grown_up);
    }
    emit(c, 'member.changed', { id });
    const { tz, weekStart } = await household(c.env.DB);
    return c.json(toApi(updated, { ...(await pointsFor(c.env.DB, id, tz, weekStart)), balance: await balanceOf(c.env.DB, id) }, await goalRewards(c.env.DB), todayGoals((await recentGoals(c.env.DB).all<GoalRow>()).results, todayInTz(tz), [updated])), 200);
  },
);

// Like the avatar: someone picks their own language on their own device (a kid's too); parents
// pick anyone's (here or with PATCH). Wall screens, shared devices and the app's widget keys can't.
membersRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/members/{id}/language',
    tags: ['Members'],
    summary: "Set a member's language ('en', 'de', 'fr', 'es', or null to follow the device and family). Parents for anyone; a member's own device (not its widgets) only for them.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.object({ language: LanguageSchema.nullable() }) } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ language: LanguageSchema.nullable() }) } } },
      403: { description: "not this member's own device", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { language } = c.req.valid('json');
    const key = await requestKey(c);
    if (key?.scope === 'display' && (key.deviceKind === 'widgets' || (await deviceOwner(c)) !== id)) {
      return c.json({ error: "Only a parent's device or their own device can change their language." }, 403);
    }
    const res = await c.env.DB.prepare('UPDATE members SET language = ? WHERE id = ?').bind(language, id).run();
    if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
    emit(c, 'member.changed', { id });
    return c.json({ language }, 200);
  },
);

// A kid's own device picks its own avatar (the one thing about a member it may change); parents
// change it, and the rest, with PATCH above. Wall screens and the app's widget keys can't.
membersRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/members/{id}/avatar',
    tags: ['Members'],
    summary: "Set a member's avatar (an emoji or 1-2 letter initial, or null). Parents for anyone; a member's own device (not its widgets) only for them.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.object({ avatar: AvatarSchema.nullable() }) } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ avatar: z.string().nullable() }) } } },
      403: { description: "not this member's own device", content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { avatar } = c.req.valid('json');
    const key = await requestKey(c);
    if (key?.scope === 'display' && (key.deviceKind === 'widgets' || (await deviceOwner(c)) !== id)) {
      return c.json({ error: "Only a parent's device or their own device can change this avatar." }, 403);
    }
    const res = await c.env.DB.prepare('UPDATE members SET avatar = ? WHERE id = ?').bind(avatar, id).run();
    if (res.meta.changes === 0) return c.json({ error: 'not found' }, 404);
    emit(c, 'member.changed', { id });
    return c.json({ avatar }, 200);
  },
);

membersRoutes.openapi(
  createRoute({
    method: 'delete',
    path: '/api/members/{id}',
    tags: ['Members'],
    summary: 'Delete a family member',
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      400: { description: 'pet needs another caregiver first', content: { 'application/json': { schema: ErrorSchema } } },
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const exists = await c.env.DB.prepare('SELECT id FROM members WHERE id = ?').bind(id).first<{ id: string }>();
    if (!exists) return c.json({ error: 'not found' }, 404);
    if (await c.env.DB.prepare("SELECT 1 FROM members WHERE kind = 'pet' AND json_array_length(caregiver_ids) = 1 AND EXISTS (SELECT 1 FROM json_each(caregiver_ids) WHERE value = ?) LIMIT 1").bind(id).first()) return c.json({ error: 'Choose another grown-up caregiver for their pets first.' }, 400);
    // Which calendars have this member assigned - needs its own read since member_ids is JSON,
    // not something a DELETE/UPDATE WHERE clause can filter on. Batched together with the member
    // delete itself so the member row and its calendar assignments disappear atomically (the
    // adapter's batch() doesn't report per-statement changes, hence the exists check above).
    const { results: cals } = await c.env.DB.prepare('SELECT id, member_ids FROM calendars WHERE member_ids LIKE ?')
      .bind(`%${id}%`)
      .all<{ id: string; member_ids: string }>();
    const updates = cals
      .map((cal) => {
        const before = parseMemberIds(cal.member_ids);
        const after = before.filter((m) => m !== id);
        return { id: cal.id, before, after };
      })
      .filter((cal) => cal.after.length !== cal.before.length) // the LIKE above can false-positive on a substring match
      .map((cal) => c.env.DB.prepare('UPDATE calendars SET member_ids = ? WHERE id = ?').bind(JSON.stringify(cal.after), cal.id));
    // A device owned by this member becomes a shared one (still locked; an admin can re-assign it).
    // Their tracker entries and school records stay, under their name ("Leo (removed)"); the FK then clears member_id.
    await c.env.DB.batch<unknown>([
      c.env.DB.prepare('UPDATE tracker_entries SET former_member = (SELECT name FROM members WHERE id = ?) WHERE member_id = ?').bind(id, id),
      // Their school records stay the same way: logged time, grades and report cards (school.ts).
      ...['school_logs', 'school_grades', 'school_report_cards'].map((table) => c.env.DB.prepare(`UPDATE ${table} SET former_member = (SELECT name FROM members WHERE id = ?) WHERE member_id = ?`).bind(id, id)),
      c.env.DB.prepare('DELETE FROM photos WHERE avatar = 1 AND member_id = ?').bind(id), // their profile picture
      c.env.DB.prepare("UPDATE members SET caregiver_ids = (SELECT json_group_array(value) FROM json_each(members.caregiver_ids) WHERE value != ?) WHERE kind = 'pet'").bind(id),
      c.env.DB.prepare("UPDATE chores SET pet_ids = (SELECT json_group_array(value) FROM json_each(chores.pet_ids) WHERE value != ?) WHERE EXISTS (SELECT 1 FROM json_each(pet_ids) WHERE value = ?)").bind(id, id),
      c.env.DB.prepare("UPDATE upkeep_jobs SET pet_ids = (SELECT json_group_array(value) FROM json_each(upkeep_jobs.pet_ids) WHERE value != ?) WHERE EXISTS (SELECT 1 FROM json_each(pet_ids) WHERE value = ?)").bind(id, id),
      c.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(id), ...updates,
      c.env.DB.prepare('UPDATE meals SET eater_ids = (SELECT json_group_array(value) FROM json_each(meals.eater_ids) WHERE value != ?) WHERE eater_ids LIKE ?').bind(id, `%${id}%`),
      c.env.DB.prepare('UPDATE members SET looks_after = (SELECT json_group_array(value) FROM json_each(members.looks_after) WHERE value != ?) WHERE looks_after LIKE ?').bind(id, `%${id}%`), c.env.DB.prepare("UPDATE api_keys SET owner = 'shared' WHERE owner = ?").bind(id),
      c.env.DB.prepare("UPDATE oauth_grants SET owner = 'shared' WHERE owner = ?").bind(id), c.env.DB.prepare('UPDATE passkeys SET owner = NULL WHERE owner = ?').bind(id),
      // Who checked off an item (0078's added_by and the rest have an FK; done_by predates it).
      c.env.DB.prepare('UPDATE list_items SET done_by = NULL WHERE done_by = ?').bind(id)]);
    // Other families were told how many of us are coming and our average (village-places.ts): put right.
    const told = (await c.env.DB.prepare("SELECT DISTINCT trip_id FROM village_trip_parts WHERE family = '' AND kind IN ('rating', 'heads')").all<{ trip_id: string }>()).results;
    for (const t of told) await tripChanged(c.env, (() => { try { return c.executionCtx; } catch { return undefined; } })(), t.trip_id);
    emit(c, 'member.changed', { id });
    return c.json({ ok: true }, 200);
  },
);
