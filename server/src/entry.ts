// Workers-compatible. The one way to host the server: worker.ts, node.ts and embedders (e.g. a
// Durable Object per household) all go through createKinwall. See SPEC.md "Embedding the server".
import { nextReminderAt } from './reminder-schedule.ts';
import { runEventLiveActivities } from './event-live-activities.ts';
import { createApp } from './app.ts';
import type { Env, WaitCtx } from './env.ts';
import { syncDue } from './sync.ts';
import { runNotifications, runMedicineReminders, runSchoolReminders, nextSchoolTravelAt, sealMedicationNotes } from './notify.ts';
import { runMigrations, type Migration } from './migrate.ts';
import { sealHealthEntries } from './routes/trackers.ts';
import { shelveReadingEntries } from './shelve.ts';
import { refreshDueFeeds } from './routes/outing-feeds.ts';
import { convertRefillPlaces } from './routes/medication-refills.ts';
import { flushVillage, leaveVillage, nextVillageAt } from './village.ts';

const errorName = (err: unknown) => (err instanceof Error ? err.name : 'error'); // never the message: it can carry data

export type { KinwallDb, KinwallStatement } from './db.ts';
export type { Env, WaitCtx } from './env.ts';
export { runMigrations, type Migration } from './migrate.ts';
export { isClaimed } from './routes/setup.ts';
export { finishPasskeyLogin, hasAnyPasskey as hasPasskey } from './routes/passkeys.ts';
export { recordHostEvent } from './host-events.ts';
export { recordSecurityEvent } from './routes/security-events.ts';

export type KinwallOptions = {
  /** Applied lazily before the first fetch/scheduled (e.g. MIGRATIONS from worker-migrations.ts).
   * Omit when the host migrates the DB itself before serving (node.ts does, from the fs). */
  migrations?: Migration[];
};

export function createKinwall(env: Env, opts: KinwallOptions = {}) {
  const app = createApp();

  // Once per instance; a failure is retried on the next call instead of being cached.
  let migrated: Promise<void> | undefined;
  function migrate(): Promise<void> {
    if (!opts.migrations) return Promise.resolve();
    migrated ??= runMigrations(env.DB, opts.migrations).catch((err) => {
      migrated = undefined;
      throw err;
    });
    return migrated;
  }
  // Then, once per instance (process, isolate or Durable Object), seal health entries and medicine
  // notes still in plaintext (routes/trackers.ts, notify.ts). A failure is logged and retried on the next call, never
  // served as an error: those entries still read fine, and writes are sealed regardless.
  let sealed: Promise<void> | undefined;
  async function ready(): Promise<void> {
    await migrate();
    sealed ??= Promise.all([sealHealthEntries(env), sealMedicationNotes(env)]).then(
      () => undefined,
      (err) => {
        sealed = undefined;
        console.error('sealing health entries failed', err instanceof Error ? err.name : 'error');
      },
    );
    await sealed;
    // And once: reading entries from before every book was in the library join it (shelve.ts). Like
    // sealing, a failure is logged and retried on the next call, never served as an error.
    shelved ??= shelveReadingEntries(env).then(() => undefined, (err) => { shelved = undefined; console.error('shelving reading entries failed', errorName(err)); });
    await shelved;
    // And once: refill places from before contacts held them become contacts (routes/medication-refills.ts).
    converted ??= convertRefillPlaces(env).then(() => undefined, (err) => { converted = undefined; console.error('converting refill places failed', errorName(err)); });
    await converted;
  }
  let shelved: Promise<void> | undefined;
  let converted: Promise<void> | undefined;

  return {
    /** The Hono app, for hosts that add their own routes/middleware (node.ts adds static files). */
    app,
    /** API only (/api/*, /mcp, /oauth/*, /.well-known/*, /plugins/*, /r/*, /docs, /openapi.json); anything else 404s.
     * Without ctx, background work (webhooks, sync-after-write) runs fire-and-forget. */
    async fetch(request: Request, ctx?: ExecutionContext): Promise<Response> {
      await ready();
      return app.fetch(request, env, ctx);
    },
    /** Medicine, school travel and followed-event activities at exact deadlines between routine ticks, and
     * village messages that are due. */
    async reminders(now = new Date()): Promise<void> {
      await ready();
      // A school reminder's failure is logged; a medicine failure still reaches the host, which retries.
      await runSchoolReminders(env, now).catch(e => console.error('school reminders skipped:', e instanceof Error ? e.name : 'error'));
      const village = flushVillage(env).catch((e) => console.error('village delivery failed:', errorName(e)));
      const results = await Promise.allSettled([runMedicineReminders(env, now), runEventLiveActivities(env, now),
        Promise.race([village, new Promise((done) => setTimeout(done, 15_000).unref?.())])]); // a family that doesn't answer never holds up the next medicine
      // Both run even if one fails. Propagate failures so the host schedules a retry.
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    },
    /** Earliest pending medicine, school travel, followed-event or village deadline before maintenance, or null. */
    async nextReminderAt(now: Date, before: Date): Promise<number | null> {
      await ready();
      const times = (await Promise.all([nextReminderAt(env, now, before), nextSchoolTravelAt(env, now, before).catch(() => null), nextVillageAt(env, now, before).catch(() => null)])).filter((x): x is number => x !== null);
      return times.length ? Math.min(...times) : null;
    },
    /** Before the host deletes this family for good: tells the families linked with it in the village,
     * so what it shared leaves their Kinwalls. Best effort, never throws, about 10 seconds at most. */
    async leaveVillage(): Promise<void> {
      await ready().then(() => leaveVillage(env)).catch((err) => console.error('leaving the village failed:', errorName(err)));
    },
    /** One cron tick: sync calendars that are due (self-throttled) + send due notifications + read Outings' community calendars once a day. Each
     * runs to the end whatever the other does, and a failure is logged rather than thrown: the next
     * tick retries, and a host's alarm (a Durable Object per family) isn't failed and re-run for it. */
    async scheduled(now?: Date, ctx?: WaitCtx): Promise<void> {
      await ready();
      const results = await Promise.allSettled([syncDue(env, ctx), runNotifications(env, now ?? new Date(), ctx), refreshDueFeeds(env, now ?? new Date(), ctx), flushVillage(env)]);
      results.forEach((r, i) => {
        if (r.status === 'rejected') console.error(`${['calendar sync', 'notifications', 'community calendars', 'village messages'][i]} tick failed:`, errorName(r.reason));
      });
    },
  };
}

export type Kinwall = ReturnType<typeof createKinwall>;
