import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { applyMigrations, openDb } from '../src/d1-sqlite.ts';
import { runMigrations } from '../src/migrate.ts';
import type { Env } from '../src/env.ts';

const migrations = new URL('../migrations/', import.meta.url);
const recipeUrl = '/api/recipes';
const typeUrl = '/api/recipe-types';
const admin = 'test-local-admin';
const casserole = { name: 'Pumpkin French toast casserole', ingredients: [{ name: 'Bread' }] };

function fixture() {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(migrations));
  const app = createApp();
  const env: Env = { DB: db, ADMIN_API_KEY: admin, ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const request = (path: string, method = 'GET', body?: unknown, key = admin) => app.request(path, {
    method,
    headers: { ...(key && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }, env);
  const json = async (path: string, method = 'GET', body?: unknown) => {
    const response = await request(path, method, body);
    const data = await response.json() as any;
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
    return data;
  };
  const type = (name: string) => json(typeUrl, 'POST', { name });
  return { db, app, env, request, json, type };
}
const ids = (recipes: any[]) => recipes.map(r => r.name);

test('a family type is never a main dish, filters on its own, and a built-in kind clears it', async () => {
  const { json, request, type } = fixture();
  const breakfast = await type('  Breakfast ');
  assert.deepEqual(breakfast.name, 'Breakfast');
  assert.equal((await request(typeUrl, 'POST', { name: 'breakfast' })).status, 409);
  const recipe = await json(recipeUrl, 'POST', { ...casserole, customTypeId: breakfast.id });
  assert.deepEqual(recipe.customType, breakfast);
  assert.equal(recipe.kind, 'side');
  await json(recipeUrl, 'POST', { name: 'Green beans', kind: 'side' });
  await json(recipeUrl, 'POST', { name: 'Tacos' });
  assert.deepEqual(ids(await json(`${recipeUrl}?kind=side`)), ['Green beans']);
  assert.deepEqual(ids(await json(`${recipeUrl}?kind=meal`)), ['Tacos']);
  assert.deepEqual(ids(await json(`${recipeUrl}?customTypeId=${breakfast.id}`)), [casserole.name]);

  // Other edits keep it; a kind alone replaces it; clearing it alone makes a main dish.
  assert.deepEqual((await json(`${recipeUrl}/${recipe.id}`, 'PATCH', { description: 'Make ahead' })).customType, breakfast);
  const dessert = await json(`${recipeUrl}/${recipe.id}`, 'PATCH', { kind: 'dessert' });
  assert.equal(dessert.customType, null); assert.equal(dessert.kind, 'dessert');
  await json(`${recipeUrl}/${recipe.id}`, 'PATCH', { customTypeId: breakfast.id });
  const cleared = await json(`${recipeUrl}/${recipe.id}`, 'PATCH', { customTypeId: null });
  assert.equal(cleared.customType, null); assert.equal(cleared.kind, 'meal');
  assert.equal((await request(`${recipeUrl}/${recipe.id}`, 'PATCH', { customTypeId: crypto.randomUUID() })).status, 400);
});

test('renaming shows everywhere; removing a type makes its recipes main dishes', async () => {
  const { json, request, type } = fixture();
  const soup = await type('Soup');
  await type('Breakfast');
  const recipe = await json(recipeUrl, 'POST', { name: 'Tomato soup', customTypeId: soup.id });
  assert.equal((await request(`${typeUrl}/${soup.id}`, 'PATCH', { name: 'breakfast' })).status, 409);
  const renamed = await json(`${typeUrl}/${soup.id}`, 'PATCH', { name: 'Soups' });
  assert.deepEqual((await json(`${recipeUrl}/${recipe.id}`)).customType, renamed);
  assert.deepEqual((await json(typeUrl)).map((t: any) => t.name), ['Breakfast', 'Soups']);
  await json(`${typeUrl}/${soup.id}`, 'DELETE');
  assert.equal((await request(`${typeUrl}/${soup.id}`, 'DELETE')).status, 404);
  const after = await json(`${recipeUrl}/${recipe.id}`);
  assert.equal(after.customType, null); assert.equal(after.kind, 'meal');
});

test('only a grown-up adds, renames or removes types; a wall screen can read them', async () => {
  const { json, request, type } = fixture();
  const soup = await type('Soup');
  const { key } = await json('/api/keys', 'POST', { name: 'Kitchen wall', scope: 'display' });
  assert.deepEqual(await (await request(typeUrl, 'GET', undefined, key)).json(), [soup]);
  assert.equal((await request(typeUrl, 'POST', { name: 'Drinks' }, key)).status, 403);
  assert.equal((await request(`${typeUrl}/${soup.id}`, 'PATCH', { name: 'Drinks' }, key)).status, 403);
  assert.equal((await request(`${typeUrl}/${soup.id}`, 'DELETE', undefined, key)).status, 403);
});

test('imports keep a family type unless told otherwise', async () => {
  const { json, type } = fixture();
  const breakfast = await type('Breakfast');
  const input = { source: 'web', externalId: 'https://food.example/casserole', name: casserole.name, ingredients: ['1 loaf bread'] };
  const { recipeId } = await json(`${recipeUrl}/import`, 'POST', { ...input, customTypeId: breakfast.id });
  assert.deepEqual((await json(`${recipeUrl}/${recipeId}`)).customType, breakfast);
  await json(`${recipeUrl}/import`, 'POST', input);
  assert.deepEqual((await json(`${recipeUrl}/${recipeId}`)).customType, breakfast);
  await json(`${recipeUrl}/import`, 'POST', { ...input, kind: 'meal' });
  assert.equal((await json(`${recipeUrl}/${recipeId}`)).customType, null);
});

test('family export restores types and each recipe’s type, merging by name', async () => {
  const source = fixture();
  const destination = fixture();
  const breakfast = await source.type('Breakfast');
  const unused = await source.type('Drinks');
  const recipe = await source.json(recipeUrl, 'POST', { ...casserole, customTypeId: breakfast.id });
  const backup = await source.json('/api/export');
  assert.deepEqual(backup.recipeTypes, [breakfast, unused]);
  const local = await destination.type('breakfast');
  await destination.json('/api/import', 'POST', backup);
  await destination.json('/api/import', 'POST', backup);
  assert.deepEqual(await destination.json(typeUrl), [local, unused]);
  const restored = await destination.json(`${recipeUrl}/${recipe.id}`);
  assert.deepEqual(restored.customType, local); assert.equal(restored.kind, 'side');
});

test('the migration adds types without changing existing recipes', async () => {
  const db = openDb(':memory:');
  const all = readdirSync(migrations).filter(name => name.endsWith('.sql'))
    .map(name => ({ name, sql: readFileSync(new URL(name, migrations), 'utf8') }));
  await runMigrations(db, all.filter(m => !m.name.endsWith('_recipe_custom_types.sql')));
  db.prepare("INSERT INTO recipes(id,name,default_servings,course,created_at,updated_at) VALUES('beans','Green beans',4,'side','2026-12-01','2026-12-01')").run();
  await runMigrations(db, all);
  await runMigrations(db, all);
  assert.deepEqual({ ...db.prepare("SELECT name, course, type_id FROM recipes WHERE id='beans'").first<Record<string, unknown>>() }, { name: 'Green beans', course: 'side', type_id: null });
  assert.deepEqual(db.prepare('SELECT * FROM recipe_types').all().results, []);
});

test('MCP lists and adds types and sets them on recipes', async () => {
  const { app, env } = fixture();
  const tool = async (name: string, args: unknown) => {
    const response = await app.request('/mcp', { method: 'POST', headers: {
      Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }, env);
    const data = await response.json() as any;
    return (data.result ?? data.error).structuredContent;
  };
  const { type } = await tool('create_recipe_type', { name: 'Soup' });
  assert.deepEqual(await tool('list_recipe_types', {}), { types: [type] });
  const { recipe } = await tool('create_recipe', { name: 'Tomato soup', customTypeId: type.id });
  assert.deepEqual(recipe.customType, type);
  assert.deepEqual((await tool('list_recipes', { customTypeId: type.id })).recipes.map((r: any) => r.name), ['Tomato soup']);
});
