import type { KinwallDb, KinwallStatement } from './db.ts';
import type { IngredientRow } from './meals.ts';

type Entry = { version: number; rows: unknown[] };
// Only these two fixed keys per database; no family data is cached in persistent storage.
const caches = new WeakMap<KinwallDb, Map<'ingredients' | 'groceries', Entry>>();
type Plan<T> = { statements: KinwallStatement[]; read: (results: { results: unknown[] }[]) => T[] };

/** Version and conditional rows join the caller's existing atomic batch. CROSS JOIN keeps the
 * revision/list guard outside the ingredient scan, including for non-grocery requests.
 * No follow-up query is needed; each result is a snapshot of that same transaction. */
function plan<T>(db: KinwallDb, key: 'ingredients' | 'groceries', revision: KinwallStatement, load: (version: number) => KinwallStatement): Plan<T> {
  const cache = caches.get(db) ?? new Map<'ingredients' | 'groceries', Entry>();
  caches.set(db, cache);
  const hit = cache.get(key);
  return {
    statements: [revision, load(hit?.version ?? -1)],
    read: ([versionRows, data]) => {
      const row = versionRows.results[0] as { version: number } | undefined;
      if (!row) return []; // absent/non-grocery list, or suggestions disabled
      if (hit?.version === row.version) return structuredClone(hit.rows) as T[];
      cache.set(key, { version: row.version, rows: structuredClone(data.results) });
      return data.results as T[];
    },
  };
}

/** Stable ingredient rows only; ratings, history, favorites and kits stay live. */
export function recipeIngredientsPlan(db: KinwallDb): Plan<IngredientRow> {
  return plan(db, 'ingredients', db.prepare("SELECT version FROM read_sources WHERE id = 'ingredients'"), version =>
    db.prepare("SELECT i.*, b.name AS basic_name FROM read_sources s CROSS JOIN recipe_ingredients i LEFT JOIN recipes b ON b.id = i.basic_id WHERE s.id = 'ingredients' AND s.version != ? ORDER BY i.sort, i.id").bind(version));
}

/** Keep list eligibility in SQL so invalid/other list types never read the ingredient collection. */
export function groceryIngredientsPlan(db: KinwallDb, id: string, want: number): Plan<{ name: string; category: string | null }> {
  const guard = "WHERE l.id = ?1 AND l.kind = 'shopping' AND ?2 AND coalesce(l.catalog, 'groceries') = 'groceries' AND s.id = 'ingredients'";
  return plan(db, 'groceries', db.prepare(`SELECT s.version FROM lists l CROSS JOIN read_sources s ${guard}`).bind(id, want), version =>
    db.prepare(`SELECT DISTINCT ri.name, ri.category FROM lists l CROSS JOIN read_sources s CROSS JOIN recipes r JOIN recipe_ingredients ri ON ri.recipe_id = r.id ${guard} AND s.version != ?3 AND r.archived = 0 ORDER BY ri.name`).bind(id, want, version));
}
