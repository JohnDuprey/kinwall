// Recounting the Village limits from the tables (migrations 0208, 0209). The running counts are kept by
// triggers in the same transaction as every write, and the columns they're keyed by can't change, so
// they don't drift through the app. A direct database edit (an INSERT OR REPLACE, say) could still move
// one. This puts every count back from the tables, in one batch, at a rare moment: when a Village limit
// refuses something, at most once a day. It reads every Village row once, so it never runs per message.
import type { Env } from './env.ts';

const COUNTS = [
  "SELECT 'ev_total', count(*) FROM village_events",
  "SELECT 'ev_group:' || group_id, count(*) FROM village_events GROUP BY group_id",
  "SELECT 'ev_origin:' || coalesce(owner, ''), count(*) FROM village_events GROUP BY coalesce(owner, '')",
  "SELECT 'ev_trips:' || group_id || ':' || coalesce(owner, ''), count(*) FROM village_events WHERE kind = 'trip' GROUP BY group_id, coalesce(owner, '')",
  "SELECT 'cm_total', count(*) FROM village_comments",
  "SELECT 'cm_origin:' || family, count(*) FROM village_comments GROUP BY family",
  "SELECT 'cm_group:' || v.group_id, count(*) FROM village_comments c JOIN village_events v ON v.id = c.event_id GROUP BY v.group_id",
  "SELECT 'rs_total', count(*) FROM village_rsvps",
  "SELECT 'rs_origin:' || family, count(*) FROM village_rsvps GROUP BY family",
  "SELECT 'rs_group:' || v.group_id, count(*) FROM village_rsvps r JOIN village_events v ON v.id = r.event_id GROUP BY v.group_id",
  "SELECT 'ca_total', count(*) FROM village_cancelled",
  "SELECT 'ca_group:' || v.group_id, count(*) FROM village_cancelled c JOIN village_events v ON v.event_id = c.event_id AND v.kind = 'event' GROUP BY v.group_id",
  "SELECT 'ca_origin:' || coalesce(v.owner, ''), count(*) FROM village_cancelled c JOIN village_events v ON v.event_id = c.event_id AND v.kind = 'event' GROUP BY coalesce(v.owner, '')",
  "SELECT 'tp_total', count(*) FROM village_trip_parts",
  "SELECT 'tp_origin:' || family, count(*) FROM village_trip_parts GROUP BY family",
  "SELECT 'tp_group:' || v.group_id, count(*) FROM village_trip_parts p JOIN village_events v ON v.event_id = p.trip_id AND v.kind = 'trip' GROUP BY v.group_id",
  "SELECT 'sn_total', count(*) FROM village_seen s WHERE s.link_id IS NULL OR s.link_id IN (SELECT id FROM village_links WHERE status = 'linked')",
  "SELECT 'sn_link:' || link_id, count(*) FROM village_seen WHERE link_id IN (SELECT id FROM village_links WHERE status = 'linked') GROUP BY link_id",
  "SELECT 'sn_link_origin:' || link_id || ':' || coalesce(family, ''), count(*) FROM village_seen WHERE link_id IN (SELECT id FROM village_links WHERE status = 'linked') GROUP BY link_id, coalesce(family, '')",
  "SELECT 'sn_rows', count(*) FROM village_seen",
  "SELECT 'keys', count(*) FROM village_keys",
  "SELECT 'ob_total', count(*) FROM village_outbox",
  "SELECT 'ob_total_bytes', coalesce(sum(length(CAST(message AS BLOB))), 0) FROM village_outbox",
  "SELECT 'ob_link:' || link_id, count(*) FROM village_outbox GROUP BY link_id",
  "SELECT 'ob_link_bytes:' || link_id, sum(length(CAST(message AS BLOB))) FROM village_outbox GROUP BY link_id",
  "SELECT 'ob_lg:' || link_id || ':' || coalesce(group_id, ''), count(*) FROM village_outbox GROUP BY link_id, coalesce(group_id, '')",
  "SELECT 'ob_group:' || group_id, count(*) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id",
  "SELECT 'ob_group_bytes:' || group_id, sum(length(CAST(message AS BLOB))) FROM village_outbox WHERE group_id IS NOT NULL GROUP BY group_id",
  "SELECT 'ti_total', count(*) FROM village_trip_invites",
  "SELECT 'ti_origin:' || group_id || ':' || owner, count(*) FROM village_trip_invites GROUP BY group_id, owner",
  "SELECT 'notes_total', count(*) FROM notifications WHERE kind = 'village'",
  "SELECT 'notes_group:' || village_group, count(*) FROM notifications WHERE kind = 'village' AND village_group IS NOT NULL GROUP BY village_group",
  "SELECT 'notes_origin:' || village_origin, count(*) FROM notifications WHERE kind = 'village' AND village_origin IS NOT NULL GROUP BY village_origin",
];
const KEY = 'village_recounted_at';
const DAY = 86400_000;

/** Every count, recounted in one transaction. */
export async function recountVillage(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM village_counts'),
    ...COUNTS.map((sql) => env.DB.prepare(`INSERT INTO village_counts (scope, n) ${sql}`)),
    env.DB.prepare('DELETE FROM village_counts WHERE n <= 0'),
    env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(KEY, new Date().toISOString()),
  ]);
}

/** After a Village limit refused something: recount, unless that was done in the last day. */
export async function recountAfterRefusal(env: Env): Promise<void> {
  const last = (await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(KEY).first<{ value: string }>())?.value;
  if (last && Date.now() - Date.parse(last) < DAY) return;
  await recountVillage(env);
}
