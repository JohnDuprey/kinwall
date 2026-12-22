import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { createApp } from '../src/app.ts';
import { childChoresOn } from '../src/routes/routine-mode.ts';
import type { Env } from '../src/env.ts';
import { traceReads } from './trace-reads.ts';
import { cachedChoreRead, CHORE_READ_VERSION_SQL } from '../src/chore-read-cache.ts';

function fixture() {
  const raw = openDb(':memory:');
  applyMigrations(raw, fileURLToPath(new URL('../migrations/', import.meta.url)));
  raw.prepare("INSERT INTO settings VALUES('timezone','UTC')").run();
  raw.prepare("INSERT INTO members(id,name,color,created_at) VALUES('maya','Maya','#123456','x')").run();
  raw.prepare("INSERT INTO chores(id,title,member_id,rrule,due_date,created_at) VALUES('chore','Water plants','maya','FREQ=DAILY','2030-03-01','x')").run();
  const { db, reads } = traceReads(raw);
  const env: Env = { DB: db, ADMIN_API_KEY: 'test-parent', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const req = async (url: string, method = 'GET', body?: unknown) => {
    const response = await app.request(url, { method, headers: { Authorization: 'Bearer test-parent', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }, env);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<any>;
  };
  return { raw, db, reads, req };
}
const expensive = (reads: { sql: string }[]) => reads.filter(r => /FROM (chores|chore_completions|chore_dismissals|away_people|away_rules|school_kids)\b/.test(r.sql));

test('unchanged routine chores reuse date inputs and isolate returned values and families', async () => {
  const f = fixture();
  const first = await childChoresOn(f.db, 'maya', '2030-03-04', 'UTC');
  const before = f.reads.length;
  f.reads.length = 0;
  assert.deepEqual(await childChoresOn(f.db, 'maya', '2030-03-04', 'UTC'), first);
  assert.equal(expensive(f.reads).length, 0);
  assert.ok(f.reads.length < before);
  first.active[0].title = 'Caller mutation';
  assert.equal((await childChoresOn(f.db, 'maya', '2030-03-04', 'UTC')).active[0].title, 'Water plants');
  const other = fixture(); other.raw.prepare("UPDATE chores SET title='Other family'").run();
  assert.equal((await childChoresOn(other.db, 'maya', '2030-03-04', 'UTC')).active[0].title, 'Other family');
  f.reads.length = 0;
  await childChoresOn(f.db, 'maya', '2030-03-05', 'UTC');
  assert.ok(expensive(f.reads).length > 0, 'midnight uses a new date snapshot');
});

test('direct writes, imports and transaction rollback keep routine inputs fresh', async () => {
  const f = fixture();
  const read = () => childChoresOn(f.db, 'maya', '2030-03-04', 'UTC');
  await read();
  f.raw.prepare("INSERT INTO chore_completions(id,chore_id,date,member_id,completed_at,status) VALUES('done','chore','2030-03-04','maya','x','pending')").run();
  assert.equal((await read()).chores[0].pending, true);
  f.raw.prepare("UPDATE chore_completions SET status='approved'").run();
  assert.equal((await read()).chores[0].completed, true);
  f.raw.prepare('DELETE FROM chore_completions').run();
  assert.equal((await read()).chores[0].completed, false);
  assert.throws(() => f.raw.batch([f.raw.prepare("UPDATE chores SET title='Rolled back'"), f.raw.prepare("SELECT json('bad')")]));
  assert.equal((await read()).active[0].title, 'Water plants');
  const backup = await f.req('/api/export');
  assert.equal(Object.hasOwn(backup, 'routine_read_source'), false);
  backup.chores[0].title = 'Imported title';
  await f.req('/api/import', 'POST', backup);
  assert.equal((await read()).active[0].title, 'Imported title');
});

test('warm routine polls still reevaluate start, cutoff and parent policy immediately', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-03-04T11:59:00Z') });
  const f = fixture();
  f.raw.prepare("INSERT INTO routine_mode(member_id,enabled,start,cutoff) VALUES('maya',1,'12:00','14:00')").run();
  f.raw.prepare("INSERT INTO chore_completions(id,chore_id,date,member_id,completed_at,status) VALUES('done','chore','2030-03-04','maya','x','approved')").run();
  const url = '/api/routine-mode/maya';
  assert.equal((await f.req(url)).reason, 'scheduled');
  f.reads.length = 0;
  t.mock.timers.tick(60000);
  assert.equal((await f.req(url)).locked, false);
  assert.equal(expensive(f.reads).length, 0, 'clock changes do not require reloading chore rows');
  t.mock.timers.tick(2 * 3600000);
  assert.equal((await f.req(url)).reason, 'bedtime');
  f.raw.prepare("UPDATE routine_mode SET enabled=0 WHERE member_id='maya'").run();
  assert.equal((await f.req(url)).reason, 'off');
});

test('warm board reads skip repeated chores/history and settings outside the board projection', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-03-04T15:00:00Z') });
  const f = fixture();
  for (let i = 0; i < 100; i++) f.raw.prepare('INSERT INTO settings VALUES(?,?)').bind(`device-extra:${i}`, 'unused').run();
  const first = await f.req('/api/board?days=2');
  f.reads.length = 0;
  const second = await f.req('/api/board?days=2');
  assert.deepEqual(second, first);
  assert.equal(expensive(f.reads).length, 0);
  assert.equal(f.reads.some(r => /SELECT key, value FROM settings UNION/.test(r.sql)), false);
  f.raw.prepare("UPDATE chores SET title='Fresh board chore'").run();
  assert.equal((await f.req('/api/board?days=2')).otherChores[0].title, 'Fresh board chore');
  f.raw.prepare("INSERT INTO settings VALUES('features','{\"chores\":false}')").run();
  f.reads.length = 0;
  const off = await f.req('/api/board?days=2');
  assert.deepEqual(off.chores, []);
  assert.deepEqual(off.overdueChores, []);
  assert.equal(expensive(f.reads).length, 0, 'disabled chores are not loaded at all');
});

test('away periods, kept duties, school-day marks and calendar edits invalidate warm routine data', async () => {
  const f = fixture(), read = () => childChoresOn(f.db, 'maya', '2030-03-04', 'UTC');
  assert.equal((await read()).chores.length, 1);
  f.raw.prepare("INSERT INTO away_periods(id,data,created_at,updated_at) VALUES('away','{}','x','x')").run();
  f.raw.prepare("INSERT INTO away_people VALUES('away','maya','2030-03-04','2030-03-04')").run();
  assert.equal((await read()).chores.length, 0);
  f.raw.prepare("INSERT INTO away_rules VALUES('keep','away','chore','maya',NULL,'keep','2030-03-04','2030-03-04')").run();
  assert.equal((await read()).chores.length, 1);
  f.raw.prepare("DELETE FROM away_periods WHERE id='away'").run();
  f.raw.prepare("INSERT INTO settings VALUES('features','{\"school\":true}')").run();
  f.raw.prepare("UPDATE chores SET school_kind='lesson',school_subject_id='ss-math'").run();
  f.raw.prepare("INSERT INTO school_kids(member_id,mode,updated_at) VALUES('maya','enrolled','x')").run();
  assert.equal((await read()).chores.length, 1);
  f.raw.prepare("INSERT INTO school_day_marks VALUES('maya','2030-03-04','off')").run();
  assert.equal((await read()).chores.length, 0);
  f.raw.prepare("DELETE FROM school_day_marks").run();
  assert.equal((await read()).chores.length, 1);
  f.raw.prepare("INSERT INTO calendars(id,kind,name,config) VALUES('school','local','School','{}')").run();
  f.raw.prepare("UPDATE school_kids SET calendar_ids='[\"school\"]'").run();
  f.raw.prepare("INSERT INTO settings VALUES('school','{\"rules\":[{\"kind\":\"off\",\"words\":\"Closed\"}]}')").run();
  f.raw.prepare("INSERT INTO events(id,calendar_id,title,start,end,all_day,updated_at) VALUES('closure','school','Closed','2030-03-04','2030-03-05',1,'x')").run();
  assert.equal((await read()).chores.length, 0);
  f.raw.prepare("UPDATE events SET title='School day' WHERE id='closure'").run();
  assert.equal((await read()).chores.length, 1);
  f.raw.prepare("DELETE FROM members WHERE id='maya'").run();
  assert.equal((await read()).active.length, 0, 'cascades and cleared assignments invalidate too');
});

test('late-board dismissals and completions are fresh after a warm read', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-03-04T15:00:00Z') });
  const f = fixture();
  assert.equal((await f.req('/api/board')).overdueChores.length, 1);
  f.raw.prepare("INSERT INTO chore_dismissals VALUES('chore','2030-03-03','x')").run();
  assert.equal((await f.req('/api/board')).overdueChores.length, 0);
  f.raw.prepare("INSERT INTO chore_completions(id,chore_id,date,member_id,completed_at,status) VALUES('done','chore','2030-03-04','maya','x','approved')").run();
  assert.equal((await f.req('/api/board')).chores[0].remaining, 0);
});

test('writes during a cache fill prevent reusing that snapshot, and failures are retryable', async () => {
  const f = fixture();
  let loads = 0;
  const load = async () => {
    loads++;
    const title = f.raw.prepare('SELECT title FROM chores').first<{ title: string }>()!.title;
    if (loads === 1) f.raw.prepare("UPDATE chores SET title='Changed during fill'").run();
    return title;
  };
  assert.equal(await cachedChoreRead(f.db, 'race', load), 'Water plants');
  assert.equal(await cachedChoreRead(f.db, 'race', load), 'Changed during fill');
  assert.equal(loads, 2);
  await assert.rejects(cachedChoreRead(f.db, 'failure', async () => { throw new Error('test failure'); }));
  assert.equal(await cachedChoreRead(f.db, 'failure', async () => 'retried'), 'retried');
});

test('read-source migration preserves existing records, remains idempotent and uses indexed metadata', () => {
  const raw = openDb(':memory:'), directory = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql') && name < '0178').sort()) raw.exec(readFileSync(new URL(name, directory), 'utf8'));
  raw.prepare("INSERT INTO members(id,name,color,created_at) VALUES('maya','Maya','#123456','x')").run();
  raw.prepare("INSERT INTO chores(id,title,member_id,created_at) VALUES('c','Water plants','maya','x')").run();
  const before = raw.prepare('SELECT * FROM chores').all().results;
  const migration = readFileSync(new URL('0178_query_read_sources.sql', directory), 'utf8');
  raw.exec(migration);
  assert.deepEqual(raw.prepare('SELECT * FROM chores').all().results, before);
  assert.equal(raw.prepare('SELECT version FROM routine_read_source').first<{ version: number }>()!.version, 0);
  raw.prepare("UPDATE chores SET title='Changed'").run();
  raw.exec(migration);
  assert.equal(raw.prepare('SELECT version FROM routine_read_source').first<{ version: number }>()!.version, 1);
  raw.exec(readFileSync(new URL('0181_read_source_refinements.sql', directory), 'utf8'));
  const plan = raw.prepare('EXPLAIN QUERY PLAN ' + CHORE_READ_VERSION_SQL).all<{ detail: string }>().results.map(r => r.detail).join('\n');
  assert.equal((plan.match(/USING INTEGER PRIMARY KEY/g) ?? []).length, 2, plan);
  assert.doesNotMatch(plan, /SCAN/, plan);
  assert.match(plan, /SEARCH e USING PRIMARY KEY/, plan);
  for (const [sql, values] of [
    ['SELECT item_id FROM task_link_items WHERE list_id=? AND parent_id IS NULL', ['list']],
    ['SELECT item_id FROM task_link_items WHERE list_id=? AND parent_id IN (SELECT value FROM json_each(?))', ['list', '["parent"]']],
  ] as const) {
    const detail = raw.prepare('EXPLAIN QUERY PLAN ' + sql).bind(...values).all<{ detail: string }>().results.map(r => r.detail).join('\n');
    assert.match(detail, /idx_task_link_items_parent.*list_id=\? AND parent_id=\?/, detail);
  }
});

test('unrelated recipe/list changes leave warm chore inputs cached', async () => {
  const f=fixture();let loads=0;const read=()=>cachedChoreRead(f.db,'dependency',async()=>++loads);
  assert.equal(await read(),1);
  f.raw.prepare("INSERT INTO recipes(id,name,default_servings,created_at,updated_at) VALUES('meal','Rice',4,'x','x')").run();
  assert.equal(await read(),1);
  f.raw.prepare("INSERT INTO lists(id,name,kind,created_at) VALUES('g','Groceries','shopping','x')").run();
  assert.equal(await read(),1);
  f.raw.prepare("UPDATE members SET name='Maya changed'").run();assert.equal(await read(),2);
  f.raw.prepare("INSERT INTO settings VALUES('weekStart','1')").run();assert.equal(await read(),3);
});
