import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { KinwallDb, KinwallStatement } from '../src/db.ts';
import { eventInstances, eventRowsStmts, hiddenInstanceKeys } from '../src/routes/events.ts';
import * as follows from '../src/routes/event-follows.ts';
import { eventActivity, resolveFollow } from '../src/event-activity-plan.ts';

const from = new Date('2030-03-04T15:00:00Z'), to = new Date('2030-03-06T18:00:00Z');
function setup() {
  const raw = openDb(':memory:');
  applyMigrations(raw, fileURLToPath(new URL('../migrations/', import.meta.url)));
  raw.prepare("INSERT INTO settings VALUES('timezone','UTC')").run();
  raw.prepare("INSERT INTO members(id,name,color,created_at) VALUES('sam','Sam','#123456','x'),('maya','Maya','#654321','x')").run();
  raw.prepare("INSERT INTO calendars(id,kind,name,config) VALUES('home','local','Home','{}')").run();
  raw.prepare("INSERT INTO events(id,calendar_id,title,start,end,rrule,updated_at) VALUES('repeat','home','Practice','2030-03-04T16:00:00Z','2030-03-04T17:00:00Z','FREQ=DAILY;COUNT=3','x'),('long','home','Family visit','2030-02-20T16:00:00Z','2030-03-07T17:00:00Z',NULL,'x')").run();
  const queries: string[] = [];
  type Statement = ReturnType<typeof raw.prepare>;
  type Wrapped = KinwallStatement & { inner: Statement; sql: string };
  const wrap = (sql: string, inner: Statement): Wrapped => ({
    inner, sql,
    bind: (...values: unknown[]) => wrap(sql, inner.bind(...values)),
    all: <T>() => { queries.push(sql); return inner.all<T>(); },
    first: <T>() => { queries.push(sql); return inner.first<T>(); },
    run: () => { queries.push(sql); return inner.run(); },
  });
  const db = {
    prepare: (sql: string) => wrap(sql, raw.prepare(sql)),
    batch: (statements: Wrapped[]) => { queries.push(...statements.map(s => s.sql)); return raw.batch(statements.map(s => s.inner)); },
  } as unknown as KinwallDb;
  const follow = (member: string, enabled = 1) => raw.prepare("INSERT INTO event_follows(member_id,calendar_id,target,scope,enabled,minutes) VALUES(?,'home','repeat','series',?,15)").bind(member, enabled).run();
  const calendarReads = () => queries.filter(sql => /FROM events\b/.test(sql)).length;
  return { raw, db, queries, follow, calendarReads };
}

test('near-window recurring and long event candidates are each read once', async () => {
  const { db } = setup();
  const results = await db.batch(eventRowsStmts(db, '= ?', ['home'], from, to));
  const ids = results.flatMap(r => r.results as { id: string }[]).map(r => r.id);
  assert.deepEqual(ids.sort(), ['long', 'repeat']);
});

test('no personal follows means no calendar expansion or metadata reads', async t => {
  const f = setup();
  // The previous path read the whole window alongside the person's rules even when empty.
  await Promise.all([follows.followRules(f.db, 'sam'), eventInstances(f.db, from, to)]);
  const before = f.queries.length;
  f.queries.length = 0;
  assert.deepEqual(await follows.eventPlans(f.db, 'sam', from, to), []);
  assert.equal(f.calendarReads(), 0);
  assert.equal(f.queries.length, 1, 'only this person’s follow rules are needed');
  t.diagnostic(`No-follow SQL statements: ${before} before, ${f.queries.length} after`);
});

test('visibility checks do not read meal, travel, task or note details', async t => {
  const f = setup();
  const rows = f.raw.prepare('SELECT * FROM events').all().results as NonNullable<Parameters<typeof eventInstances>[4]>['rows'];
  f.raw.prepare("INSERT INTO event_hidden(id,calendar_id,scope,key,title,start,created_at) VALUES('h','home','occurrence','repeat@2030-03-05T16:00:00.000Z','Practice','x','x')").run();
  const expected = new Set((await eventInstances(f.db, from, to, undefined, { includeHidden: true, rows })).filter(e => e.hidden).map(e => `${e.id}\u0000${e.start}`));
  const before = f.queries.length;
  f.queries.length = 0;
  assert.deepEqual(await hiddenInstanceKeys(f.db, from, to, rows!), expected);
  assert.ok(expected.size > 0);
  assert.equal(f.calendarReads(), 0, 'supplied candidate rows are reused');
  assert.deepEqual(f.queries.filter(sql => /FROM (meals|event_travel_overrides|list_items|notes)\b/.test(sql)), []);
  t.diagnostic(`Visibility SQL statements: ${before} before, ${f.queries.length} after`);
});

test('activity plans preserve muted occurrences but skip UI-only counts', async () => {
  const f = setup();
  f.follow('sam');
  f.raw.prepare("INSERT INTO event_follows(member_id,calendar_id,target,scope,occurrence_start,enabled,minutes) VALUES('sam','home','repeat','occurrence','2030-03-05T16:00:00.000Z',0,15)").run();
  const rules = await follows.followRules(f.db, 'sam');
  const expected = (await eventInstances(f.db, from, to)).flatMap(e => {
    const rule = resolveFollow(e, rules), plan = rule && eventActivity(e, { ...rule, enabled: 1 });
    return plan ? [{ ...plan, muted: !rule!.enabled }] : [];
  });
  f.queries.length = 0;
  const actual = await follows.eventPlans(f.db, 'sam', from, to);
  assert.deepEqual(actual, expected);
  assert.ok(actual.some(p => p.muted));
  assert.deepEqual(f.queries.filter(sql => /FROM (list_items|notes)\b/.test(sql)), []);
});

test('one pass shares a person’s plans, isolates people/windows and refreshes next pass', async () => {
  const f = setup(); f.follow('sam'); f.follow('maya', 0);
  const read = follows.createEventPlanReader(f.db);
  const [first, second] = await Promise.all([read('sam', from, to), read('sam', new Date(from), new Date(to))]);
  assert.deepEqual(first, second);
  assert.equal(f.calendarReads(), 2, 'one calendar expansion for both consumers');
  assert.equal((await read('maya', from, to)).every(p => p.muted), true);
  assert.equal(f.calendarReads(), 2, 'people share calendar rows, but resolve their own follow choices');
  await read('sam', from, new Date('2030-03-04T18:00:00Z'));
  assert.equal(f.calendarReads(), 4, 'a different window gets its own snapshot');
  f.raw.prepare("UPDATE events SET title='Changed practice' WHERE id='repeat'").run();
  const fresh = await follows.createEventPlanReader(f.db)('sam', from, to);
  assert.ok(fresh.every(p => p.title === 'Changed practice'));
});

test('background activity readers reuse hourly inputs but keep follow rules and exact windows live', async () => {
  const f = setup(); f.follow('sam');
  const first = await follows.createEventPlanReader(f.db, true)('sam', from, to);
  f.queries.length = 0;
  const laterFrom = new Date(from.getTime() + 60000), laterTo = new Date(to.getTime() + 60000);
  const expected = await follows.createEventPlanReader(f.db)('sam', laterFrom, laterTo);
  f.queries.length = 0;
  assert.deepEqual(await follows.createEventPlanReader(f.db, true)('sam', laterFrom, laterTo), expected);
  assert.equal(f.calendarReads(), 0, 'a new background pass reuses stable hourly windows');
  f.raw.prepare("UPDATE event_follows SET enabled=0 WHERE member_id='sam'").run();
  assert.equal((await follows.createEventPlanReader(f.db, true)('sam', laterFrom, laterTo)).every(p => p.muted), true);
  assert.ok(first.some(p => !p.muted));
  f.raw.prepare("UPDATE events SET title='Changed activity' WHERE id='repeat'").run();
  assert.ok((await follows.createEventPlanReader(f.db, true)('sam', laterFrom, laterTo)).every(p => p.title === 'Changed activity'));
});
