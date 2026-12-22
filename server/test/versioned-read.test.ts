import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVersionedRead } from '../src/versioned-read.ts';
import { openDb } from '../src/d1-sqlite.ts';

function setup() {
  const db = openDb(':memory:');
  db.exec('CREATE TABLE revision(id INTEGER PRIMARY KEY, version INTEGER); INSERT INTO revision VALUES(1,0)');
  return { db, read: createVersionedRead('SELECT version FROM revision WHERE id=1', 2) };
}
test('simultaneous fills share work and callers receive separate mutable values', async () => {
  const { db, read } = setup(); let loads = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const load = async () => { loads++; await gate; return { values: ['fresh'] }; };
  const a = read(db, 'same', load), b = read(db, 'same', load);
  release(); const [first, second] = await Promise.all([a, b]);
  assert.equal(loads, 1); first.values.push('mutated');
  assert.deepEqual(second.values, ['fresh']);
});
test('bounded caches evict old keys, retry failures and discard fills spanning source writes', async () => {
  const { db, read } = setup(); let loads = 0;
  const load = async () => ++loads;
  await read(db, 'first', load); await read(db, 'second', load); await read(db, 'third', load);
  assert.equal(await read(db, 'first', load), 4);
  await assert.rejects(read(db, 'bad', async () => { throw new Error('failure'); }));
  assert.equal(await read(db, 'bad', async () => 'retried'), 'retried');
  let fills = 0;
  const changing = async () => { if (++fills === 1) db.prepare('UPDATE revision SET version=version+1').run(); return fills; };
  assert.equal(await read(db, 'race', changing), 1);
  assert.equal(await read(db, 'race', changing), 2);
});
