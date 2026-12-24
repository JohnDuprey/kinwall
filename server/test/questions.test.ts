// Question of the day and family trivia (routes/questions.ts, questions.ts): one question a day for
// everyone, answers by people only, kids' suggestions wait for a grown-up, trivia from Newscast-safe
// data with no score.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { BANK, buildTrivia, dayHash } from '../src/questions.ts';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ADMIN_KEY = 'fc_test_admin_key';
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const db = openDb(':memory:');
  applyMigrations(db, MIGRATIONS_DIR);
  const env: Env = { DB: db as unknown as D1Database, ADMIN_API_KEY: ADMIN_KEY, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const send = async (method: string, p: string, body?: unknown, key = ADMIN_KEY) => {
    const res = await app.request(p, { method, headers: { Authorization: `Bearer ${key}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const sql = (q: string, ...binds: unknown[]) => env.DB.prepare(q).bind(...binds).run();
  await send('PATCH', '/api/settings', { timezone: 'UTC' });
  const sam = (await send('POST', '/api/members', { name: 'Sam', color: '#993366', grownUp: true })).body;
  const maya = (await send('POST', '/api/members', { name: 'Maya', color: '#339966' })).body;
  const leo = (await send('POST', '/api/members', { name: 'Leo', color: '#996633' })).body;
  const dog = (await send('POST', '/api/members', { name: 'Biscuit', color: '#d79954', avatar: '🐕', kind: 'pet', petType: 'dog', caregiverIds: [sam.id] })).body;
  const device = async (name: string, kind: 'kid' | 'wall', owner?: string) => {
    const k = (await send('POST', '/api/keys', { name, scope: 'display' })).body;
    assert.equal((await send('PATCH', `/api/keys/${k.id}`, { kind, owner: owner ?? 'shared' })).status, 200);
    return k.key as string;
  };
  return { env, send, sql, sam, maya, leo, dog, wall: await device('Kitchen wall', 'wall'), leoKey: await device("Leo's tablet", 'kid', leo.id) };
}

test('trivia: built from books and dinners, the right answer among the choices, nothing to ask about: none', () => {
  const people = ['maya', 'leo', 'sam'];
  for (const date of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']) {
    const t = buildTrivia(date, { books: [{ memberId: 'maya', title: 'Wonder' }], dinners: [{ date: '2026-12-20', title: 'Tacos' }, { date: '2026-12-19', title: 'Soup' }], people })!;
    assert.ok(t.choices.length >= 2 && t.choices.length <= 3);
    assert.equal(t.choices[t.answer], t.kind === 'book' ? 'maya' : t.choices[t.answer]);
    if (t.kind === 'dinner') assert.ok(['Tacos', 'Soup'].includes(t.choices[t.answer]));
  }
  assert.equal(buildTrivia('2026-12-23', { books: [], dinners: [{ date: '2026-12-20', title: 'Tacos' }], people }), null, 'one dinner name: no real choice');
  assert.equal(buildTrivia('2026-12-23', { books: [{ memberId: 'gone', title: 'X' }], dinners: [], people }), null, 'not someone Newscast features');
  assert.equal(dayHash('2026-12-23'), dayHash('2026-12-23'));
});

test('question of the day: the same everywhere, people answer, pets can’t, a kid’s device answers only for them', async () => {
  const f = await setup();
  const q = (await f.send('GET', '/api/questions/today', undefined, f.wall)).body;
  assert.equal(q.date, today);
  assert.equal(q.question.key, `b:${dayHash(today) % BANK.length}`);
  assert.deepEqual((await f.send('GET', '/api/questions/today')).body.question, q.question);

  const answer = (memberId: string, key = f.wall) => f.send('PUT', '/api/questions/today/answer', q.question.choices.length ? { memberId, choice: 1 } : { memberId, text: 'Pancakes for dinner' }, key);
  assert.equal((await answer(f.maya.id)).status, 200);
  assert.equal((await answer(f.dog.id)).status, 400, 'pets never act');
  assert.equal((await answer(f.maya.id, f.leoKey)).status, 403, 'Leo’s tablet answers only for Leo');
  const r = await answer(f.leo.id, f.leoKey);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.answers.map((a: any) => a.memberId), [f.maya.id, f.leo.id]);
  if (!q.question.choices.length) assert.equal((await f.send('PUT', '/api/questions/today/answer', { memberId: f.sam.id, text: 'see www.example.com' })).status, 400, 'no links');
  if (!q.question.choices.length) assert.equal((await f.send('PUT', '/api/questions/today/answer', { memberId: f.sam.id, text: 'see example.com' })).status, 400, 'no bare domains');

  // A wall can't remove answers; Leo's tablet takes back Leo's; a grown-up removes anyone's.
  assert.equal((await f.send('DELETE', `/api/questions/today/answer/${f.maya.id}`, undefined, f.wall)).status, 403);
  assert.equal((await f.send('DELETE', `/api/questions/today/answer/${f.maya.id}`, undefined, f.leoKey)).status, 403);
  assert.deepEqual((await f.send('DELETE', `/api/questions/today/answer/${f.leo.id}`, undefined, f.leoKey)).body.answers.map((a: any) => a.memberId), [f.maya.id]);
  assert.deepEqual((await f.send('DELETE', `/api/questions/today/answer/${f.maya.id}`)).body.answers, []);
});

test('a kid’s suggested question waits for a grown-up, then comes up as the question', async () => {
  const f = await setup();
  const s = await f.send('POST', '/api/questions', { text: 'What is your favorite dinosaur?' }, f.leoKey);
  assert.equal(s.status, 201);
  assert.equal(s.body.status, 'pending');
  assert.equal((await f.send('POST', '/api/questions', { text: 'Who is the best?' }, f.wall)).status, 400, 'a wall says who is suggesting');
  assert.equal((await f.send('POST', `/api/questions/${s.body.id}/approve`, undefined, f.leoKey)).status, 403, 'only a grown-up says yes');

  const kids = (await f.send('GET', '/api/questions/today', undefined, f.leoKey)).body;
  assert.notEqual(kids.question.text, 'What is your favorite dinosaur?', 'not asked before a grown-up says yes');
  assert.deepEqual(kids.pending, [], 'kids’ devices don’t see the waiting list');
  const grown = (await f.send('GET', '/api/questions/today')).body;
  assert.deepEqual(grown.pending.map((p: any) => [p.text, p.memberId]), [['What is your favorite dinosaur?', f.leo.id]]);

  assert.equal((await f.send('POST', `/api/questions/${s.body.id}/approve`)).status, 200);
  assert.equal((await f.send('GET', '/api/questions/today')).body.question.key, grown.question.key, 'approved during the day: today’s question doesn’t change');
  const tomorrow = new Date(Date.now() + 86_400_000);
  const { readToday } = await import('../src/routes/questions.ts');
  const next = await readToday(f.env.DB, tomorrow, 'en', true);
  assert.deepEqual(next!.question, { key: `f:${s.body.id}`, text: 'What is your favorite dinosaur?', choices: [], suggestedBy: f.leo.id });
  assert.equal((await readToday(f.env.DB, tomorrow, 'en', false))!.question!.key, `f:${s.body.id}`, 'the same all day');

  // A grown-up's question goes straight in; a grown-up removes one.
  const g = await f.send('POST', '/api/questions', { text: 'Pizza or tacos?', choices: ['🍕 Pizza', '🌮 Tacos'] });
  assert.equal(g.body.status, 'approved');
  assert.equal((await f.send('POST', '/api/questions', { text: 'Only one?', choices: ['A'] })).status, 400);
  assert.equal((await f.send('DELETE', `/api/questions/${g.body.id}`, undefined, f.leoKey)).status, 403);
  assert.equal((await f.send('DELETE', `/api/questions/${g.body.id}`)).status, 200);
});

test('family trivia reads only what Newscast shows and follows the switches', async () => {
  const f = await setup();
  await f.sql("INSERT INTO tracker_entries (id, kind, member_id, date, title, data, created_at, updated_at) VALUES ('b1', 'reading', ?, ?, 'Wonder', ?, ?, ?)", f.maya.id, daysAgo(3), JSON.stringify({ status: 'finished', finishedOn: daysAgo(2) }), `${daysAgo(3)}T12:00:00Z`, `${daysAgo(3)}T12:00:00Z`);
  const t = (await f.send('GET', '/api/questions/today', undefined, f.wall)).body.trivia;
  assert.equal(t.kind, 'book');
  assert.equal(t.question, 'Who finished “Wonder” this month?');
  assert.equal(t.choices[t.answer].memberId, f.maya.id);
  assert.ok(t.choices.every((c: any) => c.memberId !== f.dog.id), 'pets are never a choice');

  await f.send('PATCH', '/api/settings', { newscastNotFeatured: [f.maya.id] });
  assert.equal((await f.send('GET', '/api/questions/today')).body.trivia, null, 'someone left out of Newscast is never asked about');
  await f.send('PATCH', '/api/settings', { newscastNotFeatured: [], familyTrivia: false });
  assert.equal((await f.send('GET', '/api/questions/today')).body.trivia, null);
  await f.send('PATCH', '/api/settings', { questionOfTheDay: false });
  assert.equal((await f.send('GET', '/api/questions/today')).status, 404, 'both off');
});

test('family trivia asks about dinners on the plan, marked cooked or not (as in Wrapped)', async () => {
  const f = await setup();
  const meal = (date: string, title: string, kind = 'freeform') => f.sql("INSERT INTO meals (id, date, slot, title, meal_kind, servings, status, created_at, updated_at) VALUES (?, ?, 'dinner', ?, ?, 4, 'planned', '', '')", crypto.randomUUID(), date, title, kind);
  await meal(daysAgo(2), 'Tacos');
  await meal(daysAgo(3), 'Soup');
  await meal(daysAgo(4), 'Pizza place', 'dining_out');
  const t = (await f.send('GET', '/api/questions/today')).body.trivia;
  assert.equal(t?.kind, 'dinner');
  assert.deepEqual(t.choices.map((c: any) => c.label).sort(), ['Soup', 'Tacos']);
});

test('no links, bare domains included, in suggested questions and Newscast posts; dotted words are fine', async () => {
  const f = await setup();
  assert.equal((await f.send('POST', '/api/questions', { text: 'Who likes example.com best?' })).status, 400);
  assert.equal((await f.send('POST', '/api/questions', { text: 'Pick one', choices: ['Pizza', 'bit.ly/x'] })).status, 400);
  assert.equal((await f.send('POST', '/api/questions', { text: 'Is 3.5 stars good for Mr.Smith?' })).body.status, 'approved');
  assert.equal((await f.send('POST', '/api/newscast/posts', { text: 'Photos at example.com' }, f.leoKey)).status, 400);
  assert.equal((await f.send('POST', '/api/newscast/posts', { text: 'Dinner at 6.30 with Mr.Smith' }, f.leoKey)).status, 201);
});
