import type { KinwallDb } from './db.ts';

// Each counter is maintained by source-table triggers, including imports and cascades. Existing
// planning/away counters cover calendar, household, member and away changes; the new counter
// covers chore history, school days and category changes. No family rows are cached in storage.
export const CHORE_READ_VERSION_SQL = "SELECT r.version || ':' || p.version || ':' || a.version AS version FROM routine_read_source r JOIN weekly_plan_source p ON p.id = 1 JOIN away_source a ON a.id = 1 WHERE r.id = 1";
const revision = async (db: KinwallDb) => (await db.prepare(CHORE_READ_VERSION_SQL).first<{ version: string }>())!.version;
type Entry = { version: string; value?: unknown; pending?: Promise<unknown> };
const caches = new WeakMap<KinwallDb, Map<string, Entry>>();
const MAX_ENTRIES = 64;

/** Cache date-specific inputs only. Callers still evaluate permissions and live time windows.
 * Each hit checks transactional source revisions; a write during a fill prevents its reuse. */
export async function cachedChoreRead<T>(db: KinwallDb, key: string, load: () => Promise<T>): Promise<T> {
  const version = await revision(db);
  const cache = caches.get(db) ?? new Map<string, Entry>();
  caches.set(db, cache);
  const hit = cache.get(key);
  if (hit?.version === version) {
    cache.delete(key); cache.set(key, hit);
    return structuredClone(('value' in hit ? hit.value : await hit.pending) as T);
  }
  const entry: Entry = { version };
  const pending = (async () => {
    const value = await load();
    const current = await revision(db);
    if (cache.get(key) === entry) {
      if (current === version) { entry.value = structuredClone(value); delete entry.pending; }
      else cache.delete(key);
    }
    return value;
  })();
  entry.pending = pending;
  cache.delete(key); cache.set(key, entry);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  try { return structuredClone(await pending); }
  catch (error) { if (cache.get(key) === entry) cache.delete(key); throw error; }
}
