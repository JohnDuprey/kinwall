// A planned meal says whether its recipe has a photo (recipePhoto), so the Board's Today's meals card
// asks for one only then, instead of a 404 for every recipe without one on each Board load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import type { Env } from '../src/env.ts';
import { todayInTz } from '../src/routes/members.ts';

const KEY = 'kw_test_meal_photo';

test('meals: recipePhoto is true only for a recipe meal whose recipe has a photo, on the Board too', async () => {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: KEY, PUBLIC_URL: 'http://localhost:8080', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const json = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await app.request(path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: body === undefined ? undefined : JSON.stringify(body) }, env);
    assert.ok(res.status < 300, `${method} ${path}: ${res.status}`);
    return res.json();
  };
  await json('PATCH', '/api/settings', { timezone: 'America/Los_Angeles' });
  const date = todayInTz('America/Los_Angeles');
  const tacos = await json('POST', '/api/recipes', { name: 'Tacos', imageUrl: 'https://example.com/tacos.jpg', ingredients: [] });
  const soup = await json('POST', '/api/recipes', { name: 'Soup', ingredients: [] });
  await json('POST', '/api/meals', { date, slot: 'dinner', recipeId: tacos.id });
  await json('POST', '/api/meals', { date, slot: 'lunch', recipeId: soup.id });
  await json('POST', '/api/meals', { date, slot: 'breakfast', title: 'Toast' });
  const photos = (meals: any[]) => Object.fromEntries(meals.map((m) => [m.title, m.recipePhoto]));
  const want = { Toast: false, Soup: false, Tacos: true };
  assert.deepEqual(photos(await json('GET', `/api/meals?from=${date}&to=${date}`)), want);
  assert.deepEqual(photos((await json('GET', '/api/board?days=1')).meals), want);
});
