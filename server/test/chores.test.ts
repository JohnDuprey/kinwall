import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueOnDate } from '../src/routes/chores.ts';
import type { ChoreRow } from '../src/routes/chores.ts';

const row = (rrule: string | null, extra: Partial<ChoreRow> = {}): ChoreRow => ({
  id: 'c', title: 't', emoji: null, member_id: null, points: 1, rrule, due_date: null, due_time: null,
  active: 1, sort: 0, created_at: '2026-06-01T12:00:00Z', ...extra, // Mon 2026-06-01
});
const due = (r: ChoreRow, dates: string[], tz = 'America/New_York') => dates.map((d) => dueOnDate(r, d, tz));

test('chores: weekly BYDAY picks only those weekdays', () => {
  // Mon 1 .. Sun 7 June 2026
  const week = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-06', '2026-06-07'];
  assert.deepEqual(due(row('FREQ=WEEKLY;BYDAY=MO,WE,FR'), week), [true, false, true, false, true, false, false]);
  // Plain weekly anchors on the creation weekday.
  assert.deepEqual(due(row('FREQ=WEEKLY'), [...week, '2026-06-08']), [true, false, false, false, false, false, false, true]);
});

test('chores: date-only UNTIL is inclusive and ends the series', () => {
  assert.deepEqual(due(row('FREQ=DAILY;UNTIL=20260603'), ['2026-06-02', '2026-06-03', '2026-06-04']), [true, true, false]);
  assert.deepEqual(due(row('FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260608'), ['2026-06-08', '2026-06-10']), [true, false]);
  // West-of-UTC evening creation still anchors on the local day (2026-06-01 local), and UNTIL still holds.
  assert.deepEqual(due(row('FREQ=DAILY;UNTIL=20260601', { created_at: '2026-06-02T02:00:00Z' }), ['2026-06-01', '2026-06-02']), [true, false]);
});

test('chores: a malformed rrule is just not due, never a 500 for the whole day', () => {
  assert.equal(dueOnDate(row('FREQ=NOPE;BYDAY=XX'), '2026-06-01', 'UTC'), false);
});

test('chores: API rejects a malformed rrule with 400', async () => {
  const { createApp } = await import('../src/app.ts');
  const { openDb, applyMigrations } = await import('../src/d1-sqlite.ts');
  const path = await import('node:path');
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method: string, body: unknown) =>
    createApp().request(p, { method, body: JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  assert.equal((await req('/api/chores', 'POST', { title: 'x', rrule: 'BYDAY=MO' })).status, 400);
  // Keep the valid rule anchored before UNTIL, even when the test runs after it.
  const ok = await req('/api/chores', 'POST', { title: 'x', dueDate: '2026-06-01', rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261030' });
  assert.equal(ok.status, 201);
  const { id } = await ok.json() as any;
  assert.equal((await req(`/api/chores/${id}`, 'PATCH', { rrule: 'garbage' })).status, 400);
});

test('chores: a linked checklist gates completion (409 until every item is ticked) and a reusable one resets afterwards', async () => {
  const { createApp } = await import('../src/app.ts');
  const { openDb, applyMigrations } = await import('../src/d1-sqlite.ts');
  const path = await import('node:path');
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method: string, body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  const json = async (r: Response) => (await r.json()) as any;

  const { today } = await json(await req('/api/board', 'GET'));
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const ava = await json(await req('/api/members', 'POST', { name: 'Ava', color: '#e57' }));
  const ben = await json(await req('/api/members', 'POST', { name: 'Ben', color: '#57e' }));
  const list = await json(await req('/api/lists', 'POST', { name: 'Clean room', kind: 'reusable' }));
  // Ava's two steps, one of Ben's, one shared: Ava's chore sees three of the four.
  const items = await json(await req(`/api/lists/${list.id}/items`, 'POST', [{ title: 'Make bed', memberId: ava.id }, { title: 'Vacuum', memberId: ava.id }, { title: 'Ben bed', memberId: ben.id }, { title: 'Lights off' }]));
  const bens = items.find((i: any) => i.title === 'Ben bed');
  await req(`/api/lists/${list.id}/items/${bens.id}`, 'PATCH', { done: true });

  assert.equal((await req('/api/chores', 'POST', { title: 'x', dueDate: today, listId: 'nope' })).status, 400);
  const chore = await json(await req('/api/chores', 'POST', { title: 'Clean room', dueDate: today, points: 10, memberId: ava.id, listId: list.id }));
  assert.equal(chore.listId, list.id);
  const anyone = await json(await req('/api/chores', 'POST', { title: 'Whole room', dueDate: today, listId: list.id }));

  const day = await json(await req(`/api/chores/day?date=${today}`, 'GET'));
  assert.deepEqual(day.find((c: any) => c.id === chore.id).checklist, { listId: list.id, name: 'Clean room', total: 3, done: 0 });
  assert.deepEqual(day.find((c: any) => c.id === anyone.id).checklist, { listId: list.id, name: 'Clean room', total: 4, done: 1 });

  const blocked = await req(`/api/chores/${chore.id}/complete`, 'POST', { date: today });
  assert.equal(blocked.status, 409);
  assert.equal((await json(blocked)).remaining, 3);

  for (const it of items) if (it.title !== 'Ben bed') await req(`/api/lists/${list.id}/items/${it.id}`, 'PATCH', { done: true });
  const mine = (day: any[]) => day.find((c: any) => c.id === chore.id);
  assert.equal(mine(await json(await req(`/api/chores/day?date=${today}`, 'GET'))).checklist.done, 3);
  assert.equal((await req(`/api/chores/${chore.id}/complete`, 'POST', { date: today })).status, 200);

  // Reusable list: Ava's items and the shared one go back to unticked; Ben's stays ticked.
  const after = await json(await req(`/api/chores/day?date=${today}`, 'GET'));
  assert.equal(mine(after).completed, true);
  assert.equal(mine(after).checklist.done, 0);
  const detail = await json(await req(`/api/lists/${list.id}`, 'GET'));
  assert.equal(detail.items.find((i: any) => i.title === 'Ben bed').done, true);

  // Backfilling yesterday skips both the completion gate and the reusable reset.
  const late = await json(await req('/api/chores', 'POST', { title: 'Yesterday’s cleanup', dueDate: yesterday, points: 10, memberId: ava.id, listId: list.id }));
  const first = items.find((i: any) => i.title === 'Make bed');
  await req(`/api/lists/${list.id}/items/${first.id}`, 'PATCH', { done: true });
  assert.equal((await req(`/api/chores/${late.id}/complete`, 'POST', { date: yesterday })).status, 200);
  const past = await json(await req(`/api/chores/day?date=${yesterday}`, 'GET'));
  assert.equal(past.find((c: any) => c.id === late.id).completed, true);
  const preserved = await json(await req(`/api/lists/${list.id}`, 'GET'));
  assert.equal(preserved.items.find((i: any) => i.id === first.id).done, true);
  assert.equal(preserved.items.find((i: any) => i.title === 'Vacuum').done, false);

  // Unlink via PATCH.
  assert.equal((await json(await req(`/api/chores/${chore.id}`, 'PATCH', { listId: null }))).listId, null);
});

test('chores: a timer and a start time are saved, changed, cleared, checked, and shown on the Board on their own', async () => {
  const { createApp } = await import('../src/app.ts');
  const { openDb, applyMigrations } = await import('../src/d1-sqlite.ts');
  const path = await import('node:path');
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method: string, body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  const json = async (r: Response) => (await r.json()) as any;

  const created = await req('/api/chores', 'POST', { title: 'Practice piano', emoji: '🎹', rrule: 'FREQ=DAILY', dueTime: '16:00', timerMinutes: 20 });
  assert.equal(created.status, 201);
  const piano = await json(created);
  assert.equal(piano.timerMinutes, 20);
  assert.equal(piano.dueTime, '16:00');
  const plain = await json(await req('/api/chores', 'POST', { title: 'Make bed', rrule: 'FREQ=DAILY' }));
  assert.equal(plain.timerMinutes, null);

  // Bad values are refused.
  assert.equal((await req('/api/chores', 'POST', { title: 'x', timerMinutes: 0 })).status, 400);
  assert.equal((await req('/api/chores', 'POST', { title: 'x', timerMinutes: 241 })).status, 400);
  assert.equal((await req('/api/chores', 'POST', { title: 'x', dueTime: '4pm' })).status, 400);
  assert.equal((await req(`/api/chores/${piano.id}`, 'PATCH', { dueTime: '24:00' })).status, 400);

  // A change keeps the other field; null clears.
  const changed = await json(await req(`/api/chores/${piano.id}`, 'PATCH', { timerMinutes: 30 }));
  assert.equal(changed.timerMinutes, 30);
  assert.equal(changed.dueTime, '16:00');

  const board = await json(await req('/api/board', 'GET'));
  assert.deepEqual(board.timedChores.map((c: any) => [c.title, c.dueTime, c.timerMinutes, c.done]), [['Practice piano', '16:00', 30, false]]);
  assert.equal(board.chores.reduce((n: number, c: any) => n + c.total, 0), 2); // still counted with the rest

  const cleared = await json(await req(`/api/chores/${piano.id}`, 'PATCH', { timerMinutes: null, dueTime: null }));
  assert.equal(cleared.timerMinutes, null);
  assert.equal(cleared.dueTime, null);
  assert.deepEqual((await json(await req('/api/board', 'GET'))).timedChores, []);
});

test('board: late one-off chores from the last 7 days are listed until done', async () => {
  const { createApp } = await import('../src/app.ts');
  const { openDb, applyMigrations } = await import('../src/d1-sqlite.ts');
  const path = await import('node:path');
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method: string, body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  const json = async (r: Response) => (await r.json()) as any;
  const day = (today: string, n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

  const { today } = await json(await req('/api/board', 'GET'));
  const late = await json(await req('/api/chores', 'POST', { title: 'Clean garage', emoji: '🧹', points: 5, dueDate: day(today, -3) }));
  const done = await json(await req('/api/chores', 'POST', { title: 'Return library card', dueDate: day(today, -2) }));
  await req('/api/chores', 'POST', { title: 'Today', dueDate: today });
  const week = await json(await req('/api/chores', 'POST', { title: 'Sweep porch', dueDate: day(today, -7) }));
  await req('/api/chores', 'POST', { title: 'Too old', dueDate: day(today, -8) }); // past what a wall screen can tick
  const paused = await json(await req('/api/chores', 'POST', { title: 'Paused', dueDate: day(today, -1) }));
  await req(`/api/chores/${paused.id}`, 'PATCH', { active: false });
  assert.equal((await req(`/api/chores/${done.id}/complete`, 'POST', { date: day(today, -2) })).status, 200);

  const board = await json(await req('/api/board', 'GET'));
  assert.deepEqual(board.overdueChores, [
    { id: week.id, title: 'Sweep porch', emoji: null, memberId: null, eligibleMemberIds: null, points: 0, date: day(today, -7) },
    { id: late.id, title: 'Clean garage', emoji: '🧹', memberId: null, eligibleMemberIds: null, points: 5, date: day(today, -3) },
  ]);

  // Ticked off for its own day, it's gone.
  assert.equal((await req(`/api/chores/${late.id}/complete`, 'POST', { date: day(today, -3) })).status, 200);
  assert.deepEqual((await json(await req('/api/board', 'GET'))).overdueChores.map((c: any) => c.title), ['Sweep porch']);
});

test('board: a repeating chore shows its last time before today when that one was missed', async () => {
  const { createApp } = await import('../src/app.ts');
  const { openDb, applyMigrations } = await import('../src/d1-sqlite.ts');
  const path = await import('node:path');
  const db = openDb(':memory:');
  applyMigrations(db, path.join(import.meta.dirname, '..', 'migrations'));
  const env = { DB: db, ADMIN_API_KEY: 'k', PUBLIC_URL: 'http://localhost', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } as any;
  const req = (p: string, method: string, body?: unknown) =>
    createApp().request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' } }, env);
  const json = async (r: Response) => (await r.json()) as any;
  const day = (today: string, n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const late = async () => ((await json(await req('/api/board', 'GET'))).overdueChores as any[]).map((c) => [c.title, c.date]);

  const { today } = await json(await req('/api/board', 'GET'));
  const fish = await json(await req('/api/chores', 'POST', { title: 'Feed fish', rrule: 'FREQ=DAILY', dueDate: day(today, -5) }));
  const bed = await json(await req('/api/chores', 'POST', { title: 'Make bed', rrule: 'FREQ=DAILY', dueDate: day(today, -5) }));
  await req('/api/chores', 'POST', { title: 'Water lawn', rrule: 'FREQ=WEEKLY', dueDate: day(today, -10) }); // last time: 3 days ago
  await req('/api/chores', 'POST', { title: 'Wash sheets', rrule: 'FREQ=MONTHLY', dueDate: day(today, -20) }); // last time: past the 7 days
  await req('/api/chores', 'POST', { title: 'Read', rrule: 'FREQ=DAILY', dueDate: day(today, -5), repeatGoal: { times: 3, every: 1, unit: 'week', weekStart: 0 } }); // a goal: a day off isn't late
  const paused = await json(await req('/api/chores', 'POST', { title: 'Paused', rrule: 'FREQ=DAILY', dueDate: day(today, -5) }));
  await req(`/api/chores/${paused.id}`, 'PATCH', { active: false });
  // Make bed was done yesterday: its earlier misses don't count.
  assert.equal((await req(`/api/chores/${bed.id}/complete`, 'POST', { date: day(today, -1) })).status, 200);

  assert.deepEqual(await late(), [['Water lawn', day(today, -3)], ['Feed fish', day(today, -1)]]);

  // Only the last time shows: ticking it off doesn't bring up the day before.
  assert.equal((await req(`/api/chores/${fish.id}/complete`, 'POST', { date: day(today, -1) })).status, 200);
  assert.deepEqual(await late(), [['Water lawn', day(today, -3)]]);
});
