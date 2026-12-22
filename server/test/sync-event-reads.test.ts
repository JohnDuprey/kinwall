import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { KinwallDb, KinwallStatement } from '../src/db.ts';
import { readSyncEvents } from '../src/sync-event-reads.ts';
import { traceReads } from './trace-reads.ts';

const window = { from: new Date('2030-03-01T12:00:00Z'), to: new Date('2030-04-01T03:00:00Z') };
function setup() {
  const raw = openDb(':memory:');
  applyMigrations(raw, fileURLToPath(new URL('../migrations/', import.meta.url)));
  raw.prepare("INSERT INTO calendars(id,kind,name,config) VALUES('home','local','Home','{}'),('other','local','Other','{}')").run();
  const add = (id: string, start = '2030-03-04T12:00:00Z', calendar = 'home', allDay = 0) => raw.prepare('INSERT INTO events(id,calendar_id,title,start,end,all_day,updated_at) VALUES(?,?,?,?,?,?,?)').bind(id,calendar,id,start,'2030-04-02',allDay,'x').run();
  return { raw, add, ...traceReads(raw) };
}
test('slice sync reads covered IDs only once and retains missing-provider rows for deletion', async () => {
  const f = setup(); f.add('present'); f.add('deleted'); f.add('history','2020-01-01');
  assert.deepEqual((await readSyncEvents(f.db,'home',['present'],window)).map(r=>r.id).sort(),['deleted','present']);
  assert.equal(f.reads.filter(r=>/FROM events/.test(r.sql)).length,1);
  assert.equal(f.reads.some(r=>/json_each/.test(r.sql)),false);
  assert.deepEqual((await readSyncEvents(f.db,'home',[],window)).map(r=>r.id).sort(),['deleted','present']);
  assert.equal((await readSyncEvents(f.db,'home',[],null)).length,3,'full sync still reads the calendar');
});
test('slice sync preserves outside and moved IDs, all-day boundaries, duplicates and calendar isolation', async () => {
  const f=setup(); f.add('inside');f.add('outside','2029-01-01');f.add('boundary','2030-04-01','home',1);f.add('foreign','2030-03-04','other');
  const rows=await readSyncEvents(f.db,'home',['inside','outside','boundary','foreign','new','outside'],window);
  assert.deepEqual(rows.map(r=>r.id).sort(),['boundary','inside','outside']);
  f.reads.length=0;
  assert.deepEqual((await readSyncEvents(f.db,'home',['inside'],window)).map(r=>r.id),['inside'],'all-day end boundary is not deleted unless returned by the provider');
});
for (const always of [false,true]) test(`slice reads ${always?'fall back atomically':'retry'} when an event changes between phases`, async () => {
  const f=setup();f.add('inside');f.add('outside','2029-01-01');let changes=0;
  const db:KinwallDb={prepare:sql=>f.raw.prepare(sql),batch:<T>(statements:KinwallStatement[])=>{
    const rows=f.raw.batch<T>(statements as Parameters<typeof f.raw.batch>[0]);
    if(statements.length===2 && (always||changes===0))f.raw.prepare('UPDATE events SET location=? WHERE id=?').bind(`Changed ${++changes}`,'inside').run();
    return rows;
  }};
  const rows=await readSyncEvents(db,'home',['inside','outside'],window);
  assert.equal(rows.find(r=>r.id==='inside')!.location,`Changed ${changes}`);
  assert.ok(changes>0);assert.deepEqual(rows.map(r=>r.id).sort(),['inside','outside']);
});
