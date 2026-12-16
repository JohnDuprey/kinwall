import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { AWAY_VERSION_SQL, loadAway } from '../src/away.ts';

const migrations = new URL('../migrations/', import.meta.url);
function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(migrations));
  for (const [id, name] of [['maya', 'Maya'], ['leo', 'Leo']]) db.prepare("INSERT INTO members(id,name,color,created_at) VALUES(?,?,'#123456','2026-01-01')").bind(id, name).run();
  db.prepare("INSERT INTO chores(id,title,member_id,created_at) VALUES('c','Water plants','maya','2026-01-01')").run();
  return db;
}
const version = (db: ReturnType<typeof openDb>) => db.prepare(AWAY_VERSION_SQL).first<{ version: number }>()!.version;
function period(db: ReturnType<typeof openDb>, id = 'p') {
  db.prepare("INSERT INTO away_periods(id,data,created_at,updated_at) VALUES(?,'{}','2026-01-01','2026-01-01')").bind(id).run();
}

test('away source changes on period, person and rule writes, including direct imports and cascades', () => {
  const db = fixture();
  assert.equal(version(db), 0);
  const changed = (sql: string) => {
    const before = version(db);
    db.prepare(sql).run();
    assert.ok(version(db) > before, sql);
    assert.equal(version(db), version(db), 'reading does not advance the revision');
  };
  changed("INSERT INTO away_periods(id,data,created_at,updated_at) VALUES('p','{}','2026-01-01','2026-01-01')");
  changed("UPDATE away_periods SET revision=revision+1 WHERE id='p'");
  changed("INSERT INTO away_people VALUES('p','maya','2026-12-10','2026-12-15')");
  changed("UPDATE away_people SET end_date='2026-12-16' WHERE period_id='p'");
  changed("INSERT INTO away_rules VALUES('r','p','c','maya','leo','handoff','2026-12-10','2026-12-16')");
  changed("UPDATE away_rules SET end_date='2026-12-15' WHERE id='r'");
  changed("DELETE FROM away_rules WHERE id='r'");
  changed("DELETE FROM away_people WHERE period_id='p'");
  changed("DELETE FROM away_periods WHERE id='p'");
  period(db);
  db.prepare("INSERT INTO away_people VALUES('p','maya','2026-12-10','2026-12-15')").run();
  changed("DELETE FROM members WHERE id='maya'");
  const before = version(db);
  db.prepare("UPDATE chores SET title='Water the plants' WHERE id='c'").run();
  assert.equal(version(db), before, 'unrelated writes do not invalidate away state');
});

test('away revision guards reject stale duty writes and roll back with their transaction', () => {
  const db = fixture();
  period(db);
  const before = version(db);
  assert.throws(() => db.batch([
    db.prepare("INSERT INTO away_people VALUES('p','maya','2026-12-10','2026-12-15')"),
    db.prepare("SELECT json('invalid')"),
  ]));
  assert.equal(version(db), before);
  assert.equal(db.prepare('SELECT * FROM away_people').all().results.length, 0);
  db.prepare("INSERT INTO away_people VALUES('p','maya','2026-12-10','2026-12-15')").run();
  assert.throws(() => db.batch([
    db.prepare(`SELECT json(CASE WHEN (${AWAY_VERSION_SQL}) = ? THEN 'true' ELSE 'duty_changed' END)`).bind(before),
    db.prepare("UPDATE chores SET title='Stale write' WHERE id='c'"),
  ]));
  assert.equal(db.prepare("SELECT title FROM chores WHERE id='c'").first<{ title: string }>()!.title, 'Water plants');
});

test('indexed overlap preserves inclusive boundaries, handoffs, keep rules and historical absence', async () => {
  const db = fixture();
  for (const id of ['past', 'current', 'future']) period(db, id);
  for (const [id, from, to] of [['past', '2025-01-01', '2025-01-05'], ['current', '2026-12-10', '2026-12-15'], ['future', '2027-01-01', '2027-01-05']]) db.prepare('INSERT INTO away_people VALUES(?,?,?,?)').bind(id, 'maya', from, to).run();
  db.prepare("INSERT INTO away_rules VALUES('handoff','current','c','maya','leo','handoff','2026-12-10','2026-12-15')").run();
  const current = await loadAway(db, '2026-12-15', '2026-12-15');
  assert.equal(current.people.length, 1);
  assert.equal(current.rules.length, 1);
  assert.equal(current.isAway('maya', '2026-12-15'), true);
  assert.equal(current.forMember({ id: 'c', member_id: 'maya' }, '2026-12-15', 'leo'), true);
  assert.equal(current.forMember({ id: 'c', member_id: 'maya' }, '2026-12-15', 'maya'), false);
  assert.equal((await loadAway(db, '2026-12-16', '2026-12-31')).people.length, 0);
  db.prepare("UPDATE away_rules SET kind='keep',to_member_id=NULL WHERE id='handoff'").run();
  assert.equal((await loadAway(db, '2026-12-10', '2026-12-10')).forMember({ id: 'c', member_id: 'maya' }, '2026-12-10', 'maya'), true);
  assert.equal((await loadAway(db, '2025-01-03', '2025-01-03')).isAway('maya', '2025-01-03'), true);
  assert.equal(db.prepare('SELECT * FROM away_people').all().results.length, 3, 'history remains stored');
});

test('read migration preserves existing family history and initializes only derived metadata', () => {
  const db = openDb(':memory:');
  const files = readdirSync(migrations).filter(f => f.endsWith('.sql')).sort();
  for (const file of files.filter(f => f < '0176')) db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  period(db);
  const before = db.prepare('SELECT * FROM away_periods').all().results;
  db.exec(readFileSync(new URL('0176_background_read_indexes.sql', migrations), 'utf8'));
  assert.deepEqual(db.prepare('SELECT * FROM away_periods').all().results, before);
  assert.equal(version(db), 0);
  period(db, 'imported');
  assert.ok(version(db) > 0);
});
