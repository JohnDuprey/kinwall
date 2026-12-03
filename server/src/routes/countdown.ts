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
import { stored } from '../i18n.ts';
import { household, todayInTz } from './members.ts';
import { ErrorSchema } from '../schemas.ts';
import type { KinwallDb } from '../db.ts';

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

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const CountdownDaySchema = z
  .object({
    kind: z.enum(['points', 'gift']),
    points: z.number().int().min(0).max(500).optional().openapi({ description: 'points days: what it gives (0-500)' }),
    title: z.string().trim().max(120).nullish().openapi({ description: 'gift days: what the gift is' }),
    imageUrl: z.string().trim().max(2000).nullish().openapi({ description: 'gift days: a public picture address; the server fetches it' }),
    message: z.string().trim().max(200).nullish().openapi({ description: 'a short note the kid sees when they open the day' }),
  })
  .openapi('CountdownDayInput');

const CountdownInputSchema = z
  .object({
    title: z.string().trim().max(60).nullish().openapi({ description: `empty = "${DEFAULT_TITLE}"` }),
    start: z.string().nullable().openapi({ description: 'the first day, YYYY-MM-DD; null turns the countdown off' }),
    days: z.array(CountdownDaySchema).max(MAX_DAYS),
    styles: z.array(z.enum(STYLES)).min(1).max(STYLES.length).optional().openapi({ description: 'wrapping papers to use (default stripes)' }),
    styleOrder: z.enum(['rotate', 'random']).optional().openapi({ description: 'with several papers: take turns in order, or mix them up (never the same two days running)' }),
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
  })
  .openapi('Countdown');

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

async function readConfig(db: KinwallDb) {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('countdownTitle', 'countdownStart', 'countdownStyles', 'countdownStyleOrder')").all<{ key: string; value: string }>();
  const map = new Map(results.map((r) => [r.key, r.value]));
  const days = (await db.prepare('SELECT day, kind, points, title, image_url, message FROM countdown_days ORDER BY day').all<DayRow>()).results;
  const styles = (map.get('countdownStyles') ?? '').split(',').filter((v): v is WrapStyle => (STYLES as readonly string[]).includes(v));
  const styleOrder: 'rotate' | 'random' = map.get('countdownStyleOrder') === 'random' ? 'random' : 'rotate';
  return { title: map.get('countdownTitle') || DEFAULT_TITLE, start: map.get('countdownStart') || null, styles: styles.length ? styles : (['stripes'] as WrapStyle[]), styleOrder, days };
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
  const { title, start, styles, styleOrder, days } = config;
  const looks = dayStyles(styles, styleOrder, start, days.length);
  const opens = start && days.length
    ? (await db.prepare('SELECT member_id, day FROM countdown_opens WHERE date >= ? AND date <= ? ORDER BY day').bind(start, addDays(start, days.length - 1)).all<{ member_id: string; day: number }>()).results.map((r) => ({ memberId: r.member_id, day: r.day }))
    : [];
  return {
    title, start, styles, styleOrder,
    days: days.map((d, i) => ({ day: d.day, date: start ? addDays(start, d.day - 1) : null, kind: d.kind, points: d.points, title: d.title, imageUrl: d.image_url, message: d.message, style: looks[i] })),
    today: todayInTz((await household(db)).tz),
    opens,
  };
}

/** The days a kid can open on `today`, by day number: from the first day through today, until GRACE_DAYS after the last. */
export function openableDays(start: string | null, count: number, today: string): number[] {
  if (!start || !count || today < start || today > addDays(start, count - 1 + GRACE_DAYS)) return [];
  const out: number[] = [];
  for (let n = 1; n <= count && addDays(start, n - 1) <= today; n++) out.push(n);
  return out;
}

const imagePath = (day: number) => `/api/countdown/${day}/image`;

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
      db.prepare('DELETE FROM countdown_days'),
      ...body.days.map((d, i) =>
        db
          .prepare('INSERT INTO countdown_days (day, kind, points, title, image_url, message) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(i + 1, d.kind, d.kind === 'points' ? (d.points ?? 0) : 0, d.kind === 'gift' ? d.title! : null, d.kind === 'gift' ? d.imageUrl || null : null, d.message || null),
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
    summary: "A kid's holiday countdown: its title and the days waiting to be opened (today's and any missed). Never says what a day holds. Empty while the countdown is off or over, and for grown-ups.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: json(z.object({ title: z.string(), waiting: z.array(z.object({ day: z.number(), date: z.string(), style: z.enum(STYLES).openapi({ description: "the day's wrapping paper" }) })) }).openapi('CountdownWaiting')),
      404: err('member not found'),
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const db = c.env.DB;
    const member = await db.prepare('SELECT grown_up FROM members WHERE id = ?').bind(id).first<{ grown_up: number }>();
    if (!member) return c.json({ error: 'member not found' }, 404);
    const { title, start, styles, styleOrder, days } = await readConfig(db);
    if (member.grown_up || !start) return c.json({ title, waiting: [] }, 200);
    const looks = dayStyles(styles, styleOrder, start, days.length);
    const today = todayInTz((await household(db)).tz);
    const opened = new Set((await db.prepare('SELECT date FROM countdown_opens WHERE member_id = ?').bind(id).all<{ date: string }>()).results.map((r) => r.date));
    const waiting = openableDays(start, days.length, today)
      .map((day) => ({ day, date: addDays(start, day - 1), style: looks[day - 1] }))
      .filter((d) => !opened.has(d.date));
    return c.json({ title, waiting }, 200);
  },
);

countdownRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/countdown/{day}/open',
    tags: ['Chores'],
    summary: "Open a day of the holiday countdown for a kid: says what it held and adds its points, once. Opening it again shows the same and adds nothing. Days still ahead can't be opened.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string(), day: z.coerce.number().int().min(1).max(MAX_DAYS) }) },
    responses: {
      200: json(OpenedSchema),
      400: err("that day can't be opened yet (or any more), or this is a grown-up"),
      403: err('this device belongs to someone else'),
      404: err('member or day not found'),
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
    const { start, days } = await readConfig(db);
    const row = days.find((d) => d.day === day);
    if (!row || !start) return c.json({ error: 'day not found' }, 404);
    if (!openableDays(start, days.length, todayInTz((await household(db)).tz)).includes(day)) return c.json({ error: stored('error', "That day can't be opened yet.") }, 400);

    const date = addDays(start, day - 1);
    const at = new Date().toISOString();
    // The open row is the once-only guard; the ledger entry follows a new one, with an id fixed per kid and day.
    const [inserted] = await db.batch<{ day: number }>([
      db.prepare('INSERT INTO countdown_opens (member_id, date, day, opened_at) VALUES (?, ?, ?, ?) ON CONFLICT(member_id, date) DO NOTHING RETURNING day').bind(id, date, day, at),
      db
        .prepare("INSERT INTO point_entries (id, member_id, amount, reason, ref, at) SELECT ?, ?, ?, 'countdown', ?, ? WHERE ? > 0 ON CONFLICT(id) DO NOTHING")
        .bind(`countdown:${id}:${date}`, id, row.points, date, at, row.kind === 'points' ? row.points : 0),
    ]);
    const fresh = inserted.results.length > 0;
    const awarded = fresh && row.kind === 'points' ? row.points : 0;
    if (awarded) emit(c, 'points.awarded', { memberId: id, points: awarded, date, countdown: day });
    return c.json({ day, date, kind: row.kind, points: row.points, title: row.title, message: row.message, image: row.image_url ? imagePath(day) : null, awarded, balance: await balanceOf(db, id) }, 200);
  },
);

// A gift's picture, fetched by the server from the address the parent saved (never one from the request); ?key= for <img>.
countdownRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/countdown/{day}/image',
    tags: ['Chores'],
    summary: "A countdown gift's picture (its picture address, fetched by the server). Only once the day can be opened, except on parent devices.",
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
    if (!parent && !openableDays(start, days.length, todayInTz((await household(db)).tz)).includes(day)) return c.json({ error: 'no picture' }, 404);
    const result = await fetchRecipeImage(c.env, row.image_url, 'gift picture');
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.body(result.image, 200, { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=3600', ...(result.etag && { ETag: result.etag }) });
  },
);
