import type { KinwallDb } from './db.ts';

const HOUR_MS = 3600000;
const pending = new WeakMap<KinwallDb, Promise<void>>();

/** Persist only successful progress. Cleanup is idempotent: a partial failure retries next tick,
 * including after a restart. Concurrent calls in this instance share the same run. */
export function hourlyCleanup(db: KinwallDb, now: Date, work: () => Promise<void>): Promise<void> {
  const running = pending.get(db);
  if (running) return running;
  const run = (async () => {
    const last = await db.prepare("SELECT completed_at FROM maintenance_runs WHERE job = 'cleanup'").first<{ completed_at: number }>();
    const at = now.getTime();
    if (last && at >= last.completed_at && at - last.completed_at < HOUR_MS) return;
    await work();
    await db.prepare("INSERT INTO maintenance_runs(job, completed_at) VALUES('cleanup', ?) ON CONFLICT(job) DO UPDATE SET completed_at = excluded.completed_at").bind(at).run();
  })();
  const result = run.finally(() => { if (pending.get(db) === result) pending.delete(db); });
  pending.set(db, result);
  return result;
}
