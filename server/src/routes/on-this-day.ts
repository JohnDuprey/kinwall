// On this day (docs/using/newscast.md#on-this-day): the family's own memories, family photos, Paint
// drawings and finished books from today's date in each of the last ten years. Shown beside the
// Newscast feed and, when a family picks it, on the Board's quote / fact card (routes/tidbits.ts).
//
// Read with Newscast's rules (deriveShared in routes/newscast.ts: the same rows, sentences and keys):
// a memory's headline, never its words; a memory's own photo only when it's also a family photo;
// people a parent left out of Newscast aren't featured; each source follows its feature switch.
// Never health, journals, check-ins or insights: they're never read here.
//
// "Don't show this again" (a grown-up's device): the item's key joins settings.onThisDayHidden, so a
// hard memory (a pet that died, a hard year) doesn't come round every year. Kept to the last 500.
//
// Rows read: per year, one index range per source for that one day (test/query-plans.test.ts).
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { hostTimezone } from '../env.ts';
import type { KinwallDb, KinwallStatement } from '../db.ts';
import { ownDevice, requestKey } from '../auth.ts';
import { emit } from '../bus.ts';
import { ErrorSchema } from '../schemas.ts';
import { todayInTz } from './members.ts';
import { parseFeatures, parseIds } from './settings.ts';
import { requestLang, words, type Lang } from '../i18n.ts';
import { deriveShared, NEWSCAST_SQL, type SharedItem } from './newscast.ts';

export const onThisDayRoutes = createRouter();

export const ON_THIS_DAY_YEARS = 10;
const HIDDEN_MAX = 500;
const KEY = /^(book|memory):[\w-]{1,64}$|^(photos|drawings):[\w-]{1,64}:\d{4}-\d{2}-\d{2}$/;

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Today's date in each of the last ten years, newest first. Feb 29 comes round on Feb 28 in the
 *  years without one, and an earlier year's Feb 29 is skipped when it has none. */
export function onThisDayDates(today: string): string[] {
  const year = Number(today.slice(0, 4));
  const md = today.slice(5);
  const out: string[] = [];
  for (let y = year - 1; y >= year - ON_THIS_DAY_YEARS; y--) {
    if (md !== '02-29' || leap(y)) out.push(`${y}-${md}`);
    if (md === '02-28' && !leap(year) && leap(y)) out.push(`${y}-02-29`);
  }
  return out;
}

const PhotoRefSchema = z.object({ id: z.string(), url: z.string() });
export const OnThisDayItemSchema = z
  .object({
    key: z.string().openapi({ description: 'Stable id, as in Newscast: memory:<id>, book:<id>, photos:<member|family>:<date>, drawings:<member|family>:<date>.' }),
    kind: z.enum(['memory', 'photos', 'drawings', 'book']),
    date: z.string().openapi({ description: 'The day it happened (YYYY-MM-DD).' }),
    yearsAgo: z.number().int().min(1),
    memberId: z.string().nullable().openapi({ description: 'Who it is about; null = the family.' }),
    emoji: z.string(),
    title: z.string().openapi({ description: 'One plain sentence, e.g. "Sam added a memory".' }),
    detail: z.string().nullable().openapi({ description: "A memory's headline, a photo's caption or a book's stars." }),
    count: z.number(),
    photos: z.array(PhotoRefSchema),
  })
  .openapi('OnThisDayItem');
export const OnThisDaySchema = z.object({ today: z.string(), items: z.array(OnThisDayItemSchema) }).openapi('OnThisDay');
export type OnThisDayItem = z.infer<typeof OnThisDayItemSchema>;

/** The family's On this day for `me`'s device (lines about them read "You…"). */
export async function onThisDay(db: KinwallDb, lang: Lang, me: string | null, now = new Date()): Promise<{ today: string; items: OnThisDayItem[] }> {
  const [setRes, memRes] = await db.batch<unknown>([
    db.prepare("SELECT key, value FROM settings WHERE key IN ('timezone', 'features', 'newscastNotFeatured', 'onThisDayHidden')"),
    db.prepare('SELECT id, name FROM members'),
  ]);
  const settings = new Map((setRes.results as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  const features = parseFeatures(settings.get('features'));
  const tz = settings.get('timezone') ?? hostTimezone();
  const today = todayInTz(tz, now);
  const notFeatured = new Set(parseIds(settings.get('newscastNotFeatured')));
  const hiddenKeys = new Set(parseIds(settings.get('onThisDayHidden')));
  const members = new Map((memRes.results as { id: string; name: string }[]).map((m) => [m.id, m]));
  const dates = onThisDayDates(today);
  const S = NEWSCAST_SQL;
  const reads: { date: string; source: string; stmt: KinwallStatement }[] = [];
  for (const d of dates) {
    if (features.photos) reads.push({ date: d, source: 'photos', stmt: db.prepare(S.photos).bind(`${addDays(d, -1)}T00:00:00.000Z`, `${addDays(d, 2)}T00:00:00.000Z`) });
    if (features.trackersReading) reads.push({ date: d, source: 'books', stmt: db.prepare(S.books).bind(d, d) });
    if (features.trackersMemories) reads.push({ date: d, source: 'memories', stmt: db.prepare(S.memories).bind(d, d) });
  }
  if (!reads.length) return { today, items: [] };
  const results = await db.batch<unknown>(reads.map((r) => r.stmt));
  const { t, tn } = words(lang);
  const name = (id: string | null) => (id && members.get(id)?.name) || null;
  const items: OnThisDayItem[] = [];
  for (const d of dates) {
    const rows: Record<string, any[]> = {};
    reads.forEach((r, i) => { if (r.date === d) rows[r.source] = results[i].results as any[]; });
    deriveShared(rows, {
      members, name, t, tn,
      shown: (id) => !id || (members.has(id) && !notFeatured.has(id)),
      you: (id) => !!me && id === me,
      quote: (text) => (text ? t('“{text}”', { text }) : null),
      dayOf: (iso) => todayInTz(tz, new Date(iso)),
      inWindow: (day) => day === d,
      paint: features.paint,
    }, (i: SharedItem) => {
      if (hiddenKeys.has(i.key)) return;
      items.push({ key: i.key, kind: i.kind as OnThisDayItem['kind'], date: i.date, yearsAgo: Number(today.slice(0, 4)) - Number(i.date.slice(0, 4)), memberId: i.memberId, emoji: i.emoji, title: i.title, detail: i.detail ?? null, count: i.count ?? 1, photos: i.photos ?? [] });
    });
  }
  const order = ['memory', 'photos', 'drawings', 'book'];
  items.sort((a, b) => a.yearsAgo - b.yearsAgo || order.indexOf(a.kind) - order.indexOf(b.kind) || a.key.localeCompare(b.key));
  return { today, items };
}



onThisDayRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/on-this-day',
    tags: ['Newscast'],
    summary: "The family's own On this day: memories (headlines only), family photos, drawings and finished books from today's date in each of the last ten years, newest year first. Follows Newscast's rules: people left out of Newscast and turned-off features stay out, and items a grown-up hid never come back. Never health, journals or check-ins.",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: OnThisDaySchema } } } },
  }),
  async (c) => c.json(await onThisDay(c.env.DB, await requestLang(c), await ownDevice(c)), 200),
);

onThisDayRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/on-this-day/hide',
    tags: ['Newscast'],
    summary: "Don't show this On this day item again (a grown-up's device). It stays hidden in every later year.",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: z.object({ key: z.string().regex(KEY).openapi({ description: "The item's key from GET /api/on-this-day." }) }) } } } },
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
      403: { description: "Not a grown-up's device", content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    if ((await requestKey(c))?.scope !== 'admin') return c.json({ error: "Only a grown-up's device can hide a memory." }, 403);
    const { key } = c.req.valid('json');
    const db = c.env.DB;
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'onThisDayHidden'").first<{ value: string }>();
    const keys = [...parseIds(row?.value).filter((k) => k !== key), key].slice(-HIDDEN_MAX);
    await db.prepare("INSERT INTO settings (key, value) VALUES ('onThisDayHidden', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(keys)).run();
    emit(c, 'settings.changed', { onThisDayHidden: true });
    return c.json({ ok: true as const }, 200);
  },
);
