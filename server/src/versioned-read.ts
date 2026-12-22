import type { KinwallDb } from './db.ts';

/** Bounded per-database cache of source data; callers still evaluate live permissions/time. */
export function createVersionedRead(versionSql: string, maxEntries = 64) {
  const revision = async (db: KinwallDb) => (await db.prepare(versionSql).first<{ version: string | number }>())!.version;
  type Entry = { version: string | number; value?: unknown; pending?: Promise<unknown> };
  const caches = new WeakMap<KinwallDb, Map<string, Entry>>();

  /** Callers still evaluate permissions and live time windows.
   * Each hit checks transactional source revisions; a write during a fill prevents its reuse. */
  return async function cachedRead<T>(db: KinwallDb, key: string, load: () => Promise<T>): Promise<T> {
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
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
    try { return structuredClone(await pending); }
    catch (error) { if (cache.get(key) === entry) cache.delete(key); throw error; }
  };
}
