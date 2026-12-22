import type { KinwallDb } from './db.ts';

export type StoredEvent = { id: string; title: string; start: string; end: string; all_day: number; location: string | null; description: string | null; series_id: string | null; reminders: string | null; busy: number };
type Window = { from: Date; to: Date };
const COLUMNS = 'id, title, start, end, all_day, location, description, series_id, reminders, busy';
export const EVENT_SYNC_VERSION_SQL = "SELECT version FROM read_sources WHERE id = 'events'";

/** Read each covered event once. Missing IDs include moved/out-of-window events and new IDs.
 * Each phase is transactional; a revision change retries, then falls back to one atomic SQL read. */
export async function readSyncEvents(db: KinwallDb, calendarId: string, ids: string[], window: Window | null): Promise<StoredEvent[]> {
  if (!window) return (await db.prepare(`SELECT ${COLUMNS} FROM events WHERE calendar_id = ?`).bind(calendarId).all<StoredEvent>()).results;
  // Bare all-day dates sort before that day's timestamps: a slice ending before local midnight
  // must not delete that date unless the provider explicitly returned its ID.
  const bounds = [calendarId, window.from.toISOString(), window.to.toISOString(), window.to.toISOString().slice(0, 10)];
  const range = `SELECT ${COLUMNS} FROM events WHERE calendar_id = ? AND start >= ? AND start < ? AND (all_day = 0 OR start < ?)`;
  const byIds = `SELECT ${COLUMNS} FROM events WHERE id IN (SELECT value FROM json_each(?)) AND +calendar_id = ?`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const [revision, covered] = await db.batch<unknown>([db.prepare(EVENT_SYNC_VERSION_SQL), db.prepare(range).bind(...bounds)]);
    const rows = covered.results as StoredEvent[], found = new Set(rows.map(r => r.id));
    const missing = [...new Set(ids)].filter(id => !found.has(id));
    if (!missing.length) return rows; // one atomic snapshot; no second phase needed
    const [extra, current] = await db.batch<unknown>([db.prepare(byIds).bind(JSON.stringify(missing), calendarId), db.prepare(EVENT_SYNC_VERSION_SQL)]);
    if ((revision.results[0] as { version: number }).version === (current.results[0] as { version: number }).version) return [...rows, ...extra.results as StoredEvent[]];
  }
  return (await db.prepare(range + ' UNION ' + byIds).bind(...bounds, JSON.stringify(ids), calendarId).all<StoredEvent>()).results;
}
