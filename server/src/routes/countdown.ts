import { people } from '../pets.ts';
// Holiday countdown (migration 0163): a family calendar of days to open, each giving points or a
// gift, the same for every kid. Parents set it up (GET/PUT /api/countdown, not in auth.ts's display
// allow-list); kids open days from walls and their own devices. A day opens from its date on, and a
// missed one waits until a week after the last day, so nobody loses a day to a busy morning. Days
// still ahead stay hidden: the kid routes never say what's coming, and a day's picture is served
// only once it can be opened (parent devices see every one, for the editor).
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { emit } from '../bus.ts';
import { ownerBlock, requestKey } from '../auth.ts';
import { balanceOf } from '../stickers.ts';
import { fetchRecipeImage, isSafeOutboundUrl } from '../outbound.ts';
import { stored, words } from '../i18n.ts';
import { notifyChoreApproval } from '../notify.ts';
import { childChoresOn } from './routine-mode.ts';
import { household, todayInTz } from './members.ts';
import { ErrorSchema } from '../schemas.ts';
import type { KinwallDb } from '../db.ts';
import type { Context } from 'hono';
import type { Env } from '../env.ts';

function execCtx(c: Context<{ Bindings: Env }>) {
  try {
    return c.executionCtx;
  } catch {
    return undefined; // Node: no ExecutionContext
  }
}

export const countdownRoutes = createRouter();

export const DEFAULT_TITLE = 'Holiday Countdown';
export const MAX_DAYS = 31;
/** Wrapping papers for the present. A parent turns on one or more; each day gets one, the same for every kid. */
export const STYLES = ['stripes', 'snow', 'stars', 'plaid'] as const;
export type WrapStyle = (typeof STYLES)[number];
/** Days after the last one that unopened days still wait. */
export const GRACE_DAYS = 7;

const json = <T extends z.ZodTypeAny>(schema: T, description = 'ok') => ({ description, content: { 'application/json': { schema } } });
const err = (description: string) => json(ErrorSchema, description);

export const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const CountdownDaySchema = z
  .object({
    kind: z.enum(['points', 'gift']),
    points: z.number().int().min(0).max(500).optional().openapi({ description: 'points it gives (0-500): on a points day, all of it; on a gift day, extra points with the gift' }),
    title: z.string().trim().max(120).nullish().openapi({ description: 'gift days: what the gift is' }),
    imageUrl: z.string().trim().max(2000).nullish().openapi({ description: 'gift days: a public picture address; the server fetches it' }),
    message: z.string().trim().max(200).nullish().openapi({ description: 'a short note the kid sees when they open the day' }),
  })
  .openapi('CountdownDayInput');

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const GateSchema = z
  .object({
    needsOk: z.boolean().openapi({ description: "a grown-up's OK, once per kid per day" }),
    afterChores: z.boolean().openapi({ description: "the kid's chores for today are done (or waiting for an OK)" }),
    opensAt: z.string().regex(TIME).nullable().openapi({ description: 'not before this household time, HH:MM; null = any time of day' }),
  })
  .openapi('CountdownGate');

const CountdownInputSchema = z
  .object({
    title: z.string().trim().max(60).nullish().openapi({ description: `empty = "${DEFAULT_TITLE}"` }),
    start: z.string().nullable().openapi({ description: 'the first day, YYYY-MM-DD; null turns the countdown off' }),
    days: z.array(CountdownDaySchema).max(MAX_DAYS),
    styles: z.array(z.enum(STYLES)).min(1).max(STYLES.length).optional().openapi({ description: 'wrapping papers to use (default stripes)' }),
    styleOrder: z.enum(['rotate', 'random']).optional().openapi({ description: 'with several papers: take turns in order, or mix them up (never the same two days running)' }),
    gate: z.lazy(() => GateSchema).optional().openapi({ description: 'what a kid needs before opening a present; all off = any time. Left out: unchanged' }),
  })
  .openapi('CountdownInput');

export const CountdownSchema = z
  .object({
    title: z.string(),
    start: z.string().nullable(),
    styles: z.array(z.enum(STYLES)),
    styleOrder: z.enum(['rotate', 'random']),
    days: z.array(z.object({ day: z.number(), date: z.string().nullable(), kind: z.enum(['points', 'gift']), points: z.number(), title: z.string().nullable(), imageUrl: z.string().nullable(), message: z.string().nullable(), style: z.enum(STYLES) })),
    today: z.string().openapi({ description: 'the household day, YYYY-MM-DD' }),
    opens: z.array(z.object({ memberId: z.string(), day: z.number() })).openapi({ description: 'which kid opened which day of this countdown' }),
    gate: GateSchema,
    asks: z.array(z.object({ memberId: z.string(), asked: z.boolean(), approved: z.boolean() })).openapi({ description: "today's asks to open and grown-ups' OKs, by kid" }),
  })
  .openapi('Countdown');

const LockSchema = z
  .object({
    kind: z.enum(['time', 'chores', 'ok']),
    opensAt: z.string().nullable().openapi({ description: 'time: when it opens, HH:MM' }),
    choresLeft: z.number().openapi({ description: 'chores: how many are still to do today' }),
    asked: z.boolean().openapi({ description: 'ok: the kid has asked today' }),
  })
  .openapi('CountdownLock');

const OpenedSchema = z
  .object({
    day: z.number(),
    date: z.string(),
    kind: z.enum(['points', 'gift']),
    points: z.number(),
    title: z.string().nullable(),
    message: z.string().nullable(),
    image: z.string().nullable().openapi({ description: "the gift's picture, /api/countdown/{day}/image" }),
    awarded: z.number().openapi({ description: 'points added by this call: 0 when the day was already open' }),
    balance: z.number(),
  })
  .openapi('CountdownOpened');

type DayRow = { day: number; kind: 'points' | 'gift'; points: number; title: string | null; image_url: string | null; message: string | null };

/** The countdown's own settings rows (export carries them with its days). */
export const COUNTDOWN_KEYS = ['countdownTitle', 'countdownStart', 'countdownStyles', 'countdownStyleOrder', 'countdownNeedsOk', 'countdownAfterChores', 'countdownOpensAt'] as const;

/** What PUT /api/countdown would store for each settings row; an import keeps only rows that pass. */
const SETTING_OK: Record<(typeof COUNTDOWN_KEYS)[number], (v: string) => boolean> = {
  countdownTitle: (v) => v.length <= 60,
  countdownStart: (v) => v === '' || isDay(v),
  countdownStyles: (v) => v.split(',').every((x) => (STYLES as readonly string[]).includes(x)),
  countdownStyleOrder: (v) => v === 'rotate' || v === 'random',
  countdownNeedsOk: (v) => v === '' || v === '1',
  countdownAfterChores: (v) => v === '' || v === '1',
  countdownOpensAt: (v) => v === '' || TIME.test(v),
};
export const isCountdownKey = (key: string): key is (typeof COUNTDOWN_KEYS)[number] => Object.hasOwn(SETTING_OK, key);
/** A countdown settings row's value as it would be stored (trimmed), or null when PUT /api/countdown wouldn't take it. */
export function countdownSettingIn(key: (typeof COUNTDOWN_KEYS)[number], value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return SETTING_OK[key](v) ? v : null;
}
export type CountdownDayIn = { day: number; kind: 'points' | 'gift'; points: number; title: string | null; imageUrl: string | null; message: string | null };
/** A day as PUT /api/countdown would store it (trimmed; points 0-500, a gift has a name, a public picture address or none),
 * numbered 1 to MAX_DAYS, or null. */
export function countdownDayIn(d: unknown): CountdownDayIn | null {
  if (!d || typeof d !== 'object') return null;
  const day = (d as { day?: unknown }).day;
  const r = CountdownDaySchema.safeParse(d);
  if (!r.success || !Number.isInteger(day) || (day as number) < 1 || (day as number) > MAX_DAYS || (r.data.kind === 'gift' && !r.data.title)) return null;
  const gift = r.data.kind === 'gift';
  return { day: day as number, kind: r.data.kind, points: r.data.points ?? 0, title: gift ? r.data.title! : null, imageUrl: gift && r.data.imageUrl && isSafeOutboundUrl(r.data.imageUrl) ? r.data.imageUrl : null, message: r.data.message || null };
}

async function readConfig(db: KinwallDb) {
  const { results } = await db.prepare(`SELECT key, value FROM settings WHERE key IN (${COUNTDOWN_KEYS.map(() => '?').join(', ')})`).bind(...COUNTDOWN_KEYS).all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  const days = (await db.prepare('SELECT day, kind, points, title, image_url, message FROM countdown_days ORDER BY day').all<DayRow>()).results;
  const styles = (map.get('countdownStyles') ?? '').split(',').filter((v): v is WrapStyle => (STYLES as readonly string[]).includes(v));
  const styleOrder: 'rotate' | 'random' = map.get('countdownStyleOrder') === 'random' ? 'random' : 'rotate';
  const opensAt = map.get('countdownOpensAt') || null;
  const gate = { needsOk: map.get('countdownNeedsOk') === '1', afterChores: map.get('countdownAfterChores') === '1', opensAt: opensAt && TIME.test(opensAt) ? opensAt : null };
  return { title: map.get('countdownTitle') || DEFAULT_TITLE, start: map.get('countdownStart') || null, styles: styles.length ? styles : (['stripes'] as WrapStyle[]), styleOrder, days, gate };
}

/** Each day's paper, in day order. Random is fixed by the first day (same on every screen and
 * reload) and never repeats the day before. */
export function dayStyles(styles: readonly WrapStyle[], order: 'rotate' | 'random', start: string | null, count: number): WrapStyle[] {
  const out: WrapStyle[] = [];
  let seed = [...(start ?? '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  for (let i = 0; i < count; i++) {
    if (order === 'rotate' || styles.length < 2) { out.push(styles[i % styles.length]); continue; }
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    let pick = styles[(seed >>> 8) % styles.length];
    if (pick === out[i - 1]) pick = styles[(styles.indexOf(pick) + 1) % styles.length];
    out.push(pick);
  }
  return out;
}

/** The setup for parent devices, with today and who has opened what (this countdown's dates only). */
async function countdownOut(db: KinwallDb, config: Awaited<ReturnType<typeof readConfig>>) {
  const { title, start, styles, styleOrder, days, gate } = config;
  const today = todayInTz((await household(db)).tz);
  const asks = (await db.prepare('SELECT member_id, asked_at, approved_at FROM countdown_asks WHERE date = ?').bind(today).all<{ member_id: string; asked_at: string | null; approved_at: string | null }>()).results
    .map((r) => ({ memberId: r.member_id, asked: !!r.asked_at, approved: !!r.approved_at }));
  const looks = dayStyles(styles, styleOrder, start, days.length);
  const opens = start && days.length
    ? (await db.prepare('SELECT member_id, day FROM countdown_opens WHERE date >= ? AND date <= ? ORDER BY day').bind(start, addDays(start, days.length - 1)).all<{ member_id: string; day: number }>()).results.map((r) => ({ memberId: r.member_id, day: r.day }))
    : [];
  return {
    title, start, styles, styleOrder,
    days: days.map((d, i) => ({ day: d.day, date: start ? addDays(start, d.day - 1) : null, kind: d.kind, points: d.points, title: d.title, imageUrl: d.image_url, message: d.message, style: looks[i] })),
    today,
    opens,
    gate,
    asks,
  };
}

const hhmm = (tz: string, at = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

/** What still stands between a kid and their waiting presents right now, in order: the time of day,
 * then today's chores, then a grown-up's OK (asked for only once the others are met). null = open. */
export async function countdownLock(db: KinwallDb, memberId: string, gate: { needsOk: boolean; afterChores: boolean; opensAt: string | null }) {
  const tz = (await household(db)).tz, today = todayInTz(tz);
  const lock = (kind: 'time' | 'chores' | 'ok', more: { opensAt?: string; choresLeft?: number; asked?: boolean } = {}) => ({ kind, opensAt: more.opensAt ?? null, choresLeft: more.choresLeft ?? 0, asked: more.asked ?? false });
  if (gate.opensAt && hhmm(tz) < gate.opensAt) return lock('time', { opensAt: gate.opensAt });
  if (gate.afterChores) {
    const left = (await childChoresOn(db, memberId, today, tz)).chores.filter((ch) => !ch.completed && !ch.pending).length;
    if (left) return lock('chores', { choresLeft: left });
  }
  if (gate.needsOk) {
    const ask = await db.prepare('SELECT asked_at, approved_at FROM countdown_asks WHERE member_id = ? AND date = ?').bind(memberId, today).first<{ asked_at: string | null; approved_at: string | null }>();
    if (!ask?.approved_at) return lock('ok', { asked: !!ask?.asked_at });
  }
  return null;
}

/** The days a kid can open on `today`, by day number: from the first day through today, until GRACE_DAYS after the last. */
export function openableDays(start: string | null, count: number, today: string): number[] {
  if (!start || !count || today < start || today > addDays(start, count - 1 + GRACE_DAYS)) return [];
  const out: number[] = [];
  for (let n = 1; n <= count && addDays(start, n - 1) <= today; n++) out.push(n);
  return out;
}

const imagePath = (day: number) => `/api/countdown/${day}/image`;
const opened = async (db: KinwallDb, memberId: string, start: string, day: number) => !!(await db.prepare('SELECT 1 FROM countdown_opens WHERE member_id = ? AND date = ?').bind(memberId, addDays(start, day - 1)).first());
/** What an opened day held, as a kid sees it. An open's date is never after the day it was opened,
 * so whatever day it maps to now is never one still ahead. */
const openedOut = (row: DayRow, start: string, awarded: number, balance: number) => ({ day: row.day, date: addDays(start, row.day - 1), kind: row.kind, points: row.points, title: row.title, message: row.message, image: row.image_url ? imagePath(row.day) : null, awarded, balance });

/** The countdown's first day (null = off): a holiday shop reward's "in total" limit counts from it. */
export const countdownStart = async (db: KinwallDb) => (await readConfig(db)).start;

/** The holiday shop (rewards marked holiday) is open from the countdown's first day until GRACE_DAYS
 * after its last, like missed days. Its look follows the countdown: its name and today's paper. */
export async function holidayShop(db: KinwallDb): Promise<{ open: boolean; title: string; until: string | null; style: WrapStyle }> {
  const { title, start, styles, styleOrder, days } = await readConfig(db);
  if (!start || !days.length) return { open: false, title, until: null, style: styles[0] };
  const until = addDays(start, days.length - 1 + GRACE_DAYS);
  const today = todayInTz((await household(db)).tz);
  const n = Math.min(Math.max(Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000), 0), days.length - 1);
  return { open: today >= start && today <= until, title, until, style: dayStyles(styles, styleOrder, start, days.length)[n] };
}

countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/countdown/shop',
    tags: ['Rewards'],
    summary: "The holiday shop: whether it's open (the countdown's first day until a week after its last), its name (the countdown's), the last day it's open and today's wrapping paper.",
    security: [{ Bearer: [] }],
    responses: { 200: json(z.object({ open: z.boolean(), title: z.string(), until: z.string().nullable(), style: z.enum(STYLES) }).openapi('HolidayShop')) },
  }),
  async (c) => c.json(await holidayShop(c.env.DB), 200),
);

countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/countdown',
    tags: ['Chores'],
    summary: 'The holiday countdown: its title, first day and every day (points or a gift). Parent devices only.',
    security: [{ Bearer: [] }],
    responses: { 200: json(CountdownSchema) },
  }),
  async (c) => {
    return c.json(await countdownOut(c.env.DB, await readConfig(c.env.DB)), 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/countdown',
    tags: ['Chores'],
    summary: 'Set up the holiday countdown: title, first day (null = off) and its days in order. Replaces every day; days kids already opened stay opened. Parent devices only.',
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: CountdownInputSchema } } } },
    responses: { 200: json(CountdownSchema), 400: err('not a real first day, a gift without a name, or a picture address that is not allowed') },
  }),
  async (c) => {
    const body = c.req.valid('json');
    if (body.start !== null && !isDay(body.start)) return c.json({ error: stored('error', 'Pick a real first day.') }, 400);
    for (const d of body.days) {
      if (d.kind === 'gift' && !d.title) return c.json({ error: stored('error', 'Every gift needs a name.') }, 400);
      if (d.imageUrl && !isSafeOutboundUrl(d.imageUrl)) return c.json({ error: stored('error', 'A picture address must be a public web address.') }, 400);
    }
    const db = c.env.DB;
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('countdownTitle', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(body.title || ''),
      db.prepare("INSERT INTO settings (key, value) VALUES ('countdownStart', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(body.start ?? ''),
      ...(body.styles ? [db.prepare("INSERT INTO settings (key, value) VALUES ('countdownStyles', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind([...new Set(body.styles)].join(','))] : []),
      ...(body.styleOrder ? [db.prepare("INSERT INTO settings (key, value) VALUES ('countdownStyleOrder', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(body.styleOrder)] : []),
      ...(body.gate
        ? ([['countdownNeedsOk', body.gate.needsOk ? '1' : ''], ['countdownAfterChores', body.gate.afterChores ? '1' : ''], ['countdownOpensAt', body.gate.opensAt ?? '']] as const).map(([k, v]) =>
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v))
        : []),
      db.prepare('DELETE FROM countdown_days'),
      ...body.days.map((d, i) =>
        db
          .prepare('INSERT INTO countdown_days (day, kind, points, title, image_url, message) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(i + 1, d.kind, d.points ?? 0, d.kind === 'gift' ? d.title! : null, d.kind === 'gift' ? d.imageUrl || null : null, d.message || null),
      ),
    ]);
    emit(c, 'settings.changed', { countdown: true });
    return c.json(await countdownOut(db, await readConfig(db)), 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/members/{id}/countdown',
    tags: ['Chores'],
    summary: "A kid's holiday countdown: its title, the days waiting to be opened (today's and any missed) and every day's state (opened, waiting or later). Never says what a day holds. Empty while the countdown is off, and for grown-ups.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: json(z.object({
        title: z.string(),
        waiting: z.array(z.object({ day: z.number(), date: z.string(), style: z.enum(STYLES).openapi({ description: "the day's wrapping paper" }) })),
        days: z.array(z.object({ day: z.number(), date: z.string(), style: z.enum(STYLES), state: z.enum(['opened', 'waiting', 'later']).openapi({ description: 'opened: they can look at it again (GET .../countdown/{day}); waiting: they can open it now; later: not yet, or missed for good' }) })).openapi({ description: 'every day of the countdown, from its first day on (empty before then)' }),
        lock: LockSchema.nullable().openapi({ description: "what they still need before opening (the countdown's gate); null = open now" }) }).openapi('CountdownWaiting')),
      404: err('member not found'),
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const db = c.env.DB;
    const member = await db.prepare('SELECT grown_up FROM members WHERE id = ?').bind(id).first<{ grown_up: number }>();
    if (!member) return c.json({ error: 'member not found' }, 404);
    const { title, start, styles, styleOrder, days, gate } = await readConfig(db);
    if (member.grown_up || !start) return c.json({ title, waiting: [], days: [], lock: null }, 200);
    const looks = dayStyles(styles, styleOrder, start, days.length);
    const today = todayInTz((await household(db)).tz);
    const opened = new Set((await db.prepare('SELECT date FROM countdown_opens WHERE member_id = ?').bind(id).all<{ date: string }>()).results.map((r) => r.date));
    const openable = new Set(openableDays(start, days.length, today));
    const all = today < start ? [] : days.map((_, i) => {
      const day = i + 1, date = addDays(start, i);
      return { day, date, style: looks[i], state: opened.has(date) ? ('opened' as const) : openable.has(day) ? ('waiting' as const) : ('later' as const) };
    });
    const waiting = all.filter((d) => d.state === 'waiting').map(({ day, date, style }) => ({ day, date, style }));
    return c.json({ title, waiting, days: all, lock: waiting.length ? await countdownLock(db, id, gate) : null }, 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/countdown/{day}/open', middleware: [people('param:id')] as const,
    tags: ['Chores'],
    summary: "Open a day of the holiday countdown for a kid: says what it held and adds its points, once. Opening it again shows the same and adds nothing. Days still ahead can't be opened.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string(), day: z.coerce.number().int().min(1).max(MAX_DAYS) }) },
    responses: {
      200: json(OpenedSchema),
      400: err("that day can't be opened yet (or any more), or this is a grown-up"),
      403: err('this device belongs to someone else'),
      404: err('member or day not found'),
      409: err("the countdown's gate isn't met yet: the time, today's chores or a grown-up's OK"),
    },
  }),
  async (c) => {
    const { id, day } = c.req.valid('param');
    const db = c.env.DB;
    const blocked = await ownerBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    const member = await db.prepare('SELECT grown_up FROM members WHERE id = ?').bind(id).first<{ grown_up: number }>();
    if (!member) return c.json({ error: 'member not found' }, 404);
    if (member.grown_up) return c.json({ error: stored('error', 'The countdown is for kids.') }, 400);
    const { start, days, gate } = await readConfig(db);
    const row = days.find((d) => d.day === day);
    if (!row || !start) return c.json({ error: 'day not found' }, 404);
    // One already open shows again, and gives nothing (even if a grown-up has changed the day since).
    if (await opened(db, id, start, day)) return c.json(openedOut(row, start, 0, await balanceOf(db, id)), 200);
    if (!openableDays(start, days.length, todayInTz((await household(db)).tz)).includes(day)) return c.json({ error: stored('error', "That day can't be opened yet.") }, 400);
    const lock = await countdownLock(db, id, gate);
    if (lock) {
      return c.json({ error: lock.kind === 'time' ? stored('error', 'It opens at {time}.', { time: lock.opensAt! }) : lock.kind === 'chores' ? stored('error', "Finish today's chores first.") : stored('error', 'A grown-up needs to say OK first.') }, 409);
    }

    const date = addDays(start, day - 1);
    const at = new Date().toISOString();
    // The open row is the once-only guard; the ledger entry follows a new one, with an id fixed per kid and day.
    const [inserted] = await db.batch<{ day: number }>([
      db.prepare('INSERT INTO countdown_opens (member_id, date, day, opened_at) VALUES (?, ?, ?, ?) ON CONFLICT(member_id, date) DO NOTHING RETURNING day').bind(id, date, day, at),
      db
        .prepare("INSERT INTO point_entries (id, member_id, amount, reason, ref, at) SELECT ?, ?, ?, 'countdown', ?, ? WHERE ? > 0 ON CONFLICT(id) DO NOTHING")
        .bind(`countdown:${id}:${date}`, id, row.points, date, at, row.points),
    ]);
    const fresh = inserted.results.length > 0;
    const awarded = fresh ? row.points : 0; // a gift day can give points too
    if (awarded) emit(c, 'points.awarded', { memberId: id, points: awarded, date, countdown: day });
    return c.json(openedOut(row, start, awarded, await balanceOf(db, id)), 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/members/{id}/countdown/{day}',
    tags: ['Chores'],
    summary: "A day a kid has already opened, to look at again: what it held, read-only (adds no points). A day they haven't opened is 404, so nothing ahead is ever shown.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string(), day: z.coerce.number().int().min(1).max(MAX_DAYS) }) },
    responses: { 200: json(OpenedSchema), 403: err('this device belongs to someone else'), 404: err('not opened by them (or no such day)') },
  }),
  async (c) => {
    const { id, day } = c.req.valid('param');
    const db = c.env.DB;
    const blocked = await ownerBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    const { start, days } = await readConfig(db);
    const row = days.find((d) => d.day === day);
    if (!row || !start || !(await opened(db, id, start, day))) return c.json({ error: 'not opened' }, 404);
    return c.json(openedOut(row, start, 0, await balanceOf(db, id)), 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/countdown/ask', middleware: [people('param:id')] as const,
    tags: ['Chores'],
    summary: "A kid asks a grown-up to open today's present (when the countdown needs a grown-up's OK): parent devices are told. Asking again the same day does nothing more.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: json(z.object({ lock: LockSchema.nullable() })), 400: err("the countdown doesn't need an OK, or this is a grown-up"), 403: err('this device belongs to someone else'), 404: err('member not found') },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const db = c.env.DB;
    const blocked = await ownerBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    const member = await db.prepare('SELECT name, grown_up FROM members WHERE id = ?').bind(id).first<{ name: string; grown_up: number }>();
    if (!member) return c.json({ error: 'member not found' }, 404);
    const { title, gate } = await readConfig(db);
    if (member.grown_up || !gate.needsOk) return c.json({ error: stored('error', "The countdown doesn't need a grown-up's OK.") }, 400);
    const today = todayInTz((await household(db)).tz), at = new Date().toISOString();
    await db.prepare('INSERT INTO countdown_asks (member_id, date, asked_at) VALUES (?, ?, ?) ON CONFLICT(member_id, date) DO UPDATE SET asked_at = COALESCE(asked_at, excluded.asked_at)').bind(id, today, at).run();
    notifyChoreApproval(c.env, execCtx(c), 'parents', `countdown-ask:${id}:${today}`, {
      text: (lang) => {
        const { t } = words(lang);
        return { title: t("{name} would like to open today's present", { name: member.name }), body: t('Open Rewards to say OK ({title}).', { title }) };
      },
      url: '/#/rewards',
      memberIds: [id],
    });
    emit(c, 'settings.changed', { countdown: true });
    return c.json({ lock: await countdownLock(db, id, gate) }, 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/countdown/approve', middleware: [people('param:id')] as const,
    tags: ['Chores'],
    summary: "A grown-up says OK to a kid opening today's presents (asked or not yet): their own devices are told. Parent devices only.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: { 200: json(z.object({ ok: z.boolean() })), 404: err('member not found') },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const db = c.env.DB;
    if (!(await db.prepare('SELECT 1 FROM members WHERE id = ? AND grown_up = 0 AND kind = \'person\'').bind(id).first())) return c.json({ error: 'member not found' }, 404);
    const today = todayInTz((await household(db)).tz), at = new Date().toISOString();
    await db.prepare('INSERT INTO countdown_asks (member_id, date, approved_at) VALUES (?, ?, ?) ON CONFLICT(member_id, date) DO UPDATE SET approved_at = COALESCE(approved_at, excluded.approved_at)').bind(id, today, at).run();
    notifyChoreApproval(c.env, execCtx(c), { owner: id }, `countdown-ok:${id}:${today}`, {
      text: (lang) => {
        const { t } = words(lang);
        return { title: t("You can open today's present!"), body: t('A grown-up said OK.') };
      },
      url: '/#/profile',
    });
    emit(c, 'settings.changed', { countdown: true });
    return c.json({ ok: true }, 200);
  },
);

// A gift's picture, fetched by the server from the address the parent saved (never one from the request); ?key= for <img>.
countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/countdown/{day}/image',
    tags: ['Chores'],
    summary: "A countdown gift's picture (its picture address, fetched by the server). Only from the day's date on, except on parent devices.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ day: z.coerce.number().int().min(1).max(MAX_DAYS) }) },
    responses: {
      200: { description: 'the image', content: { 'image/*': { schema: z.string().openapi({ format: 'binary' }) } } },
      400: err('the stored address is not allowed'),
      404: err('no picture, or not opened yet'),
      502: err('the image could not be fetched'),
    },
  }),
  async (c) => {
    const { day } = c.req.valid('param');
    const db = c.env.DB;
    const { start, days } = await readConfig(db);
    const row = days.find((d) => d.day === day);
    if (!row?.image_url) return c.json({ error: 'no picture' }, 404);
    const parent = (await requestKey(c))?.scope === 'admin';
    if (!parent && (!start || addDays(start, day - 1) > todayInTz((await household(db)).tz))) return c.json({ error: 'no picture' }, 404); // days already here only, so opened ones show again
    const result = await fetchRecipeImage(c.env, row.image_url, 'gift picture');
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.body(result.image, 200, { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=3600', ...(result.etag && { ETag: result.etag }) });
  },
);
