import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));

test('0215 keeps trips already shared twice and allows one share of each trip from then on', () => {
  const db = openDb(':memory:');
  applyMigrations(db, dir);
  // Back to before 0215, with one trip shared twice and another once.
  db.exec('DROP INDEX idx_village_events_one_trip_share; ALTER TABLE village_events DROP COLUMN extra_share');
  db.prepare("DELETE FROM _migrations WHERE name = '0215_village_one_trip_share.sql'").run();
  db.prepare("INSERT INTO village_groups (id, name, color, created_at) VALUES ('g1', 'Family', '#336699', '2026-12-01')").run();
  const share = db.prepare("INSERT INTO village_events (id, share_id, group_id, owner, event_id, updated_at, kind) VALUES (?, ?, 'g1', NULL, ?, '2026-12-01', 'trip')");
  share.bind('s1', 's1', 'lake').run();
  share.bind('s2', 's2', 'lake').run();
  share.bind('s3', 's3', 'beach').run();
  applyMigrations(db, dir);
  assert.deepEqual(db.prepare("SELECT id, extra_share FROM village_events ORDER BY id").all().results.map((r) => ({ ...r })),
    [{ id: 's1', extra_share: null }, { id: 's2', extra_share: 1 }, { id: 's3', extra_share: null }]);
  assert.throws(() => share.bind('s4', 's4', 'lake').run(), /UNIQUE/);
  assert.throws(() => share.bind('s5', 's5', 'beach').run(), /UNIQUE/);
});
