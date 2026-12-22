import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { runNotifications } from '../src/notify.ts';
import { DEFAULT_FEATURES } from '../src/routes/settings.ts';
import { traceReads } from './trace-reads.ts';
import type { Env } from '../src/env.ts';

function fixture() {
  const raw = openDb(':memory:');
  applyMigrations(raw, fileURLToPath(new URL('../migrations/', import.meta.url)));
  raw.prepare("INSERT INTO settings VALUES('timezone','UTC')").run();
  raw.prepare('INSERT INTO settings VALUES(?,?)').bind('features', JSON.stringify(Object.fromEntries(Object.keys(DEFAULT_FEATURES).map(k => [k, false])))).run();
  raw.prepare("INSERT INTO calendars(id,kind,name,config) VALUES('home','google','Home','{}')").run();
  raw.prepare("INSERT INTO events(id,calendar_id,external_id,title,start,end,reminders,updated_at) VALUES('event','home','external','Practice','2030-03-04T08:59:00Z','2030-03-04T09:59:00Z','[0]','x')").run();
  const { db, reads } = traceReads(raw);
  const env: Env = { DB: db, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const tick = (time: string) => runNotifications(env, new Date(`2030-03-04T${time}Z`));
  return { raw, db, reads, env, tick };
}
const scans = (reads: { sql: string }[]) => reads.filter(r => /FROM events\b|FROM event_travel_overrides|FROM meals m/.test(r.sql));
test('unchanged alarm inputs reuse event reads while the clock advances to a reminder', async () => {
  const f = fixture(); await f.tick('08:55:00'); assert.ok(scans(f.reads).length > 0);
  f.reads.length = 0; await f.tick('08:56:00'); assert.equal(scans(f.reads).length, 0);
  await f.tick('08:59:00'); await f.tick('08:59:30');
  assert.equal(f.raw.prepare("SELECT count(*) AS n FROM notifications WHERE kind='reminder'").first<{ n: number }>()!.n, 1);
  f.reads.length = 0; await f.tick('09:01:00'); assert.ok(scans(f.reads).length > 0, 'new hour refreshes the bounded input window');
});
test('travel and event edits refresh warm inputs and retain fresh reminder text', async () => {
  const f = fixture(); await f.tick('08:55:00');
  f.raw.prepare("UPDATE events SET start='2030-03-04T09:05:00Z',title='Changed practice' WHERE id='event'").run();
  await f.tick('08:56:00');
  assert.equal(f.raw.prepare("SELECT count(*) AS n FROM notifications WHERE kind='reminder'").first<{ n: number }>()!.n, 0);
  f.raw.prepare("INSERT INTO event_travel_overrides VALUES('home','external',10,1,'x')").run();
  await f.tick('08:57:00');
  assert.equal(f.raw.prepare("SELECT title FROM notifications WHERE kind='reminder'").first<{ title: string }>()!.title, 'Changed practice');
});

test('hidden events, disabled calendars and category edits invalidate reminder inputs', async () => {
  for (const change of ['hidden', 'disabled', 'category']) {
    const f = fixture();
    f.raw.prepare("INSERT INTO categories(id,name,color,emoji,created_at) VALUES('cat','Music','#123456','🎵','x')").run();
    f.raw.prepare("UPDATE events SET category_id='cat'").run();
    await f.tick('08:55:00');
    if (change === 'hidden') f.raw.prepare("INSERT INTO event_hidden(id,calendar_id,scope,key,title,start,created_at) VALUES('hide','home','occurrence','external','Practice','2030-03-04','x')").run();
    if (change === 'disabled') f.raw.prepare("UPDATE calendars SET enabled=0 WHERE id='home'").run();
    if (change === 'category') f.raw.prepare("UPDATE categories SET emoji='🎻' WHERE id='cat'").run();
    await f.tick('08:59:00');
    const rows = f.raw.prepare("SELECT title FROM notifications WHERE kind='reminder'").all<{ title: string }>().results;
    if (change === 'category') assert.equal(rows[0].title, '🎻 Practice');
    else assert.deepEqual(rows, []);
  }
});
test('meal changes refresh metadata and unrelated chore writes keep reminder inputs warm', async () => {
  const f = fixture(); await f.tick('08:55:00');
  f.raw.prepare("INSERT INTO meals(id,date,slot,title,meal_kind,servings,calendar_event_id,created_at,updated_at) VALUES('meal','2030-03-04','dinner','Rice','freeform',4,'event','x','x')").run();
  f.reads.length = 0; await f.tick('08:56:00'); assert.ok(scans(f.reads).length > 0);
  f.raw.prepare("INSERT INTO chores(id,title,created_at) VALUES('chore','Water plants','x')").run();
  f.reads.length = 0; await f.tick('08:57:00'); assert.equal(scans(f.reads).length, 0);
});
test('cleanup keeps retention rules but runs only hourly and preserves ordinary list history', async () => {
  const f = fixture();
  f.raw.prepare("UPDATE settings SET value=json_set(value,'$.lists',json('true')) WHERE key='features'").run();
  f.raw.prepare("INSERT INTO lists(id,name,kind,created_at) VALUES('g','Groceries','shopping','x'),('t','Jobs','todo','x')").run();
  const item = (id: string, list: string) => f.raw.prepare("INSERT INTO list_items(id,list_id,title,done,done_at,created_at,updated_at) VALUES(?,?,?,1,'2020-01-01','2020-01-01','2020-01-01')").bind(id,list,id).run();
  item('old', 'g'); item('history', 't');
  await f.tick('08:55:00');
  assert.equal(f.raw.prepare("SELECT 1 FROM list_items WHERE id='old'").first(), null);
  assert.ok(f.raw.prepare("SELECT 1 FROM list_items WHERE id='history'").first());
  item('later', 'g');
  await f.tick('08:56:00'); assert.ok(f.raw.prepare("SELECT 1 FROM list_items WHERE id='later'").first());
  await f.tick('09:55:00'); assert.equal(f.raw.prepare("SELECT 1 FROM list_items WHERE id='later'").first(), null);
});
