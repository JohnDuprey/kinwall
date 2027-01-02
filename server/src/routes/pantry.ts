// The pantry across pantry lists: what's expiring, and which recipes use it up (pantry.ts).
import { createRoute } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { ErrorSchema, PantryExpiringSchema, PantryQuerySchema, PantryRecentQuerySchema, PantryRecentSchema, PantryStockSchema, PantryStockedSchema, PantrySuggestionsQuerySchema, PantrySuggestionsSchema } from '../schemas.ts';
import { readFeatures } from './settings.ts';
import { actorOf } from '../auth.ts';
import { emit } from '../bus.ts';
import { itemKey } from '../item-memory.ts';
import { expiringWithin, expiryStatus, pantrySuggestions, readPantry, type PantryItem } from '../pantry.ts';
import { actorApi, householdToday, listItemInsert, toItemApi, type ListItemRow } from './lists.ts';

export const pantryRoutes = createRouter();
const DEFAULT_DAYS = 7;
const DEFAULT_LIMIT = 10;
const errors = {
  400: { description: 'invalid query', content: { 'application/json': { schema: ErrorSchema } } },
  404: { description: 'listId is not a pantry list', content: { 'application/json': { schema: ErrorSchema } } },
};

/** A listId the caller named must be a pantry list; null when it is (or none was named). */
async function wrongList(c: Context<{ Bindings: Env }>, listId: string | undefined) {
  if (listId === undefined) return null;
  const row = await c.env.DB.prepare("SELECT archived FROM lists WHERE id = ? AND kind = 'todo' AND purpose = 'pantry'").bind(listId).first<{ archived: number }>();
  if (!row) return c.json({ error: 'That list isn’t a pantry list.' }, 404);
  return row.archived ? c.json({ error: 'That pantry list is archived.' }, 404) : null;
}

pantryRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/pantry/expiring',
    tags: ['Lists'],
    summary: 'Food to use soon: open items on pantry lists whose use-by date is within `days` (default 7), soonest and expired first',
    security: [{ Bearer: [] }],
    request: { query: PantryQuerySchema },
    responses: { 200: { description: 'expiring food', content: { 'application/json': { schema: PantryExpiringSchema } } }, ...errors },
  }),
  async (c) => {
    const { days = DEFAULT_DAYS, listId } = c.req.valid('query');
    const refused = await wrongList(c, listId);
    if (refused) return refused;
    const today = await householdToday(c.env.DB);
    return c.json({ today, days, items: expiringWithin(await readPantry(c.env.DB, today, listId), days) }, 200);
  },
);

pantryRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/pantry/suggestions',
    tags: ['Lists'],
    summary: "What to eat to use up what's expiring: the family's meal recipes ranked by the expiring pantry items they use (soonest counts most), with what they use, what else they need, the expiring items no suggested recipe uses, and optional recipes with similar food",
    security: [{ Bearer: [] }],
    request: { query: PantrySuggestionsQuerySchema },
    responses: { 200: { description: 'suggestions', content: { 'application/json': { schema: PantrySuggestionsSchema } } }, ...errors },
  }),
  async (c) => {
    const { days = DEFAULT_DAYS, limit = DEFAULT_LIMIT, listId } = c.req.valid('query');
    const refused = await wrongList(c, listId);
    if (refused) return refused;
    const db = c.env.DB;
    const [today, features] = await Promise.all([householdToday(db), readFeatures(db)]);
    if (!features.lists) return c.json({ today, days, expiring: [], suggestions: [], unmatched: [] }, 200);
    return c.json(await pantrySuggestions(db, today, { days, limit: features.meals ? limit : 0, listId }), 200);
  },
);

pantryRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/pantry/stock',
    tags: ['Lists'],
    summary: "Put food away after a grocery trip: add bought items to a pantry list, got on today. Food already open on that list (same name) is skipped. A use-by date is filled only when the same food had both a got-on and a use-by date on a pantry list before: that shelf life again, from today.",
    security: [{ Bearer: [] }],
    request: { body: { content: { 'application/json': { schema: PantryStockSchema } } } },
    responses: { 200: { description: 'added and skipped', content: { 'application/json': { schema: PantryStockedSchema } } }, 400: errors[400], 404: errors[404] },
  }),
  async (c) => {
    const { listId, items } = c.req.valid('json');
    const refused = await wrongList(c, listId);
    if (refused) return refused;
    const db = c.env.DB;
    const keys = [...new Set(items.map((i) => itemKey(i.title)))];
    // D1 allows at most 100 bound parameters per statement, so look the names up 90 at a time.
    const chunks: string[][] = [];
    for (let n = 0; n < keys.length; n += 90) chunks.push(keys.slice(n, n + 90));
    const [max, ...found] = await db.batch<unknown>([
      db.prepare('SELECT COALESCE(MAX(sort), -1) AS m FROM list_items WHERE list_id = ?').bind(listId),
      ...chunks.flatMap((chunk) => {
        const marks = chunk.map(() => '?').join(',');
        return [
          db.prepare(`SELECT name_key FROM list_items WHERE list_id = ? AND done = 0 AND name_key IN (${marks})`).bind(listId, ...chunk),
          // The latest stay of each food on any pantry list (archived too, ticked but not cleared too).
          // A food's rows all fall in one chunk, so each chunk's order is enough.
          db.prepare(`SELECT li.name_key, li.got_on, li.due_date FROM list_items li JOIN lists l ON l.id = li.list_id
            WHERE l.purpose = 'pantry' AND li.got_on IS NOT NULL AND li.due_date >= li.got_on AND li.name_key IN (${marks}) ORDER BY li.got_on DESC`).bind(...chunk),
        ];
      }),
    ]);
    const open = found.filter((_, n) => n % 2 === 0).flatMap((r) => r.results as { name_key: string }[]);
    const past = found.filter((_, n) => n % 2 === 1).flatMap((r) => r.results as { name_key: string; got_on: string; due_date: string }[]);
    const have = new Set(open.map((r) => r.name_key));
    const days = new Map<string, number>();
    for (const r of past) {
      if (!days.has(r.name_key)) days.set(r.name_key, (Date.parse(r.due_date) - Date.parse(r.got_on)) / 86_400_000);
    }
    const today = await householdToday(db);
    const plus = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const by = await actorOf(c);
    const now = new Date().toISOString();
    let sort = (max.results as { m: number }[])[0].m + 1;
    const skipped: string[] = [];
    const rows: ListItemRow[] = [];
    for (const i of items) {
      const key = itemKey(i.title);
      if (have.has(key)) { skipped.push(i.title); continue; }
      have.add(key); // the same food twice in one trip goes in once
      const life = days.get(key);
      rows.push({
        id: crypto.randomUUID(), list_id: listId, title: i.title.trim(), notes: null, quantity: i.quantity ?? null, store: null, category: null, aisle: null,
        member_id: null, for_member_ids: '[]', on_sale: 0, due_date: life === undefined ? null : plus(life), got_on: today, event_id: null, priority: 'normal',
        done: 0, done_at: null, done_by: null, added_by: by.memberId, added_by_label: by.label, sort: sort++, created_at: now, updated_at: now,
      });
    }
    if (rows.length) {
      await db.batch(rows.map((r) => listItemInsert(db, r)));
      emit(c, 'list.changed', { id: listId });
    }
    return c.json({ added: rows.map((r) => toItemApi(r)), skipped }, 200);
  },
);

pantryRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/pantry/recent',
    tags: ['Lists'],
    summary: "Just put away: open food on the pantry lists (occasions too) got on in the last `days` (default 14), one receipt per day and who added it (a grocery order a store sync added, or what someone put away), newest first. For ticking several and setting them aside for an occasion (POST /api/lists/{id}/items/move).",
    security: [{ Bearer: [] }],
    request: { query: PantryRecentQuerySchema },
    responses: { 200: { description: 'receipts', content: { 'application/json': { schema: PantryRecentSchema } } }, 400: errors[400] },
  }),
  async (c) => {
    const { days = 14 } = c.req.valid('query');
    const db = c.env.DB;
    const today = await householdToday(db);
    const since = new Date(`${today}T12:00:00Z`);
    since.setUTCDate(since.getUTCDate() - (days - 1));
    const { results } = await db.prepare(
      `SELECT li.id, li.list_id, l.name AS list_name, li.title, li.quantity, li.category, li.due_date, li.got_on, li.added_by, li.added_by_label, li.from_list_id
         FROM list_items li JOIN lists l ON l.id = li.list_id
        WHERE l.kind = 'todo' AND l.purpose = 'pantry' AND l.archived = 0 AND li.done = 0 AND li.got_on >= ?1 AND li.got_on <= ?2
        ORDER BY li.got_on DESC, li.title COLLATE NOCASE`,
    ).bind(since.toISOString().slice(0, 10), today).all<{ id: string; list_id: string; list_name: string; title: string; quantity: string | null; category: string | null; due_date: string | null; got_on: string; added_by: string | null; added_by_label: string | null; from_list_id: string | null }>();
    const receipts: { gotOn: string; addedBy: { memberId: string } | { label: string } | null; items: (Omit<PantryItem, 'status'> & { status: PantryItem['status']; fromListId: string | null })[] }[] = [];
    const byKey = new Map<string, (typeof receipts)[number]>();
    for (const r of results) {
      const key = `${r.got_on}|${r.added_by ? `m:${r.added_by}` : r.added_by_label ? `l:${r.added_by_label}` : ''}`;
      let receipt = byKey.get(key);
      if (!receipt) { receipt = { gotOn: r.got_on, addedBy: actorApi(r.added_by, r.added_by_label), items: [] }; byKey.set(key, receipt); receipts.push(receipt); }
      const when = expiryStatus(r.due_date, today);
      receipt.items.push({ id: r.id, listId: r.list_id, listName: r.list_name, title: r.title, quantity: r.quantity, kept: r.category, useBy: r.due_date, gotOn: r.got_on, daysLeft: when?.daysLeft ?? null, status: when?.status ?? null, fromListId: r.from_list_id });
    }
    return c.json({ today, receipts }, 200);
  },
);
