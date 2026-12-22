import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { hourlyCleanup } from '../src/hourly-cleanup.ts';

function fixture() { const db = openDb(':memory:'); applyMigrations(db, fileURLToPath(new URL('../migrations/', import.meta.url))); return db; }
test('cleanup progress survives a new caller and runs again after one hour', async () => {
  const db = fixture(); let calls = 0;
  await hourlyCleanup(db, new Date(0), async () => { calls++; });
  const restarted = { prepare: db.prepare.bind(db), batch: db.batch.bind(db) };
  await hourlyCleanup(restarted, new Date(5 * 60000), async () => { calls++; });
  assert.equal(calls, 1);
  await hourlyCleanup(db, new Date(3600000), async () => { calls++; });
  assert.equal(calls, 2);
});
test('failed cleanup is retryable and concurrent requests share one run', async () => {
  const db = fixture();
  await assert.rejects(hourlyCleanup(db, new Date(0), async () => { throw new Error('test failure'); }));
  let calls = 0;
  await Promise.all([hourlyCleanup(db, new Date(1), async () => { calls++; }), hourlyCleanup(db, new Date(2), async () => { calls++; })]);
  assert.equal(calls, 1);
});

test('cleanup failures leave no success marker and a later tick retries immediately', async () => {
  const db = fixture();
  await assert.rejects(hourlyCleanup(db, new Date(100), async () => { throw new Error('failed retention read'); }));
  assert.equal(db.prepare("SELECT 1 FROM maintenance_runs WHERE job='cleanup'").first(), null);
  await hourlyCleanup(db, new Date(101), async () => {});
  assert.equal(db.prepare("SELECT completed_at FROM maintenance_runs WHERE job='cleanup'").first<{ completed_at: number }>()!.completed_at, 101);
});
