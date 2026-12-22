import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { openDb } from '../src/d1-sqlite.ts';

test('read-source migration is additive, repeatable and keeps counter lookups indexed', () => {
  const db = openDb(':memory:'), directory = new URL('../migrations/', import.meta.url);
  const name = '0181_read_source_refinements.sql';
  for (const file of readdirSync(directory).filter(f => f.endsWith('.sql') && f < name).sort()) db.exec(readFileSync(new URL(file, directory), 'utf8'));
  db.prepare("INSERT INTO members(id,name,color,created_at) VALUES('maya','Maya','#123456','x')").run();
  db.prepare("INSERT INTO recipes(id,name,default_servings,created_at,updated_at) VALUES('meal','Rice',4,'x','x')").run();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all<{ name: string }>().results;
  const before = tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all().results);
  const migration = readFileSync(new URL(name, directory), 'utf8');
  db.exec(migration);
  assert.deepEqual(tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all().results), before);
  assert.equal(db.prepare('SELECT * FROM read_sources').all().results.length, 3);
  db.prepare("UPDATE recipes SET name='Beans' WHERE id='meal'").run();
  assert.equal(db.prepare("SELECT version FROM read_sources WHERE id='ingredients'").first<{ version: number }>()!.version, 1);
  db.exec(migration);
  assert.equal(db.prepare("SELECT version FROM read_sources WHERE id='ingredients'").first<{ version: number }>()!.version, 1);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT version FROM read_sources WHERE id='ingredients'").all<{ detail: string }>().results.map(r => r.detail).join('\n');
  assert.match(plan, /SEARCH read_sources USING PRIMARY KEY/, plan);
  assert.doesNotMatch(plan, /SCAN/, plan);
});
