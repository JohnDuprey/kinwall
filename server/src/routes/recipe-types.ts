import { createRoute, z } from '@hono/zod-openapi';
import { emit } from '../bus.ts';
import { RecipeTagNameSchema, RecipeTypeIdSchema, RecipeTypeSchema, type Recipe, type RecipeType } from '../meal-schemas.ts';
import { recipeTagNameKey } from '../recipe-tags.ts';
import { stored } from '../i18n.ts';
import { createRouter } from '../router.ts';
import type { KinwallDb, KinwallStatement } from '../db.ts';
import { ErrorSchema } from '../schemas.ts';

/** The family's own recipe types, next to the built-in main dish, side, dessert and basic. */
export const recipeTypeRoutes = createRouter();
const tags = ['Meals'];
const security = [{ Bearer: [] }];
const params = z.object({ id: RecipeTypeIdSchema });
const body = { required: true, content: { 'application/json': { schema: z.object({ name: RecipeTagNameSchema }).strict() } } };
const entry = { description: 'Recipe type', content: { 'application/json': { schema: RecipeTypeSchema } } };
const error = (description: string) => ({ description, content: { 'application/json': { schema: ErrorSchema } } });
const invalid = error('Invalid request');
const forbidden = error('Admin required');
const missing = error('Recipe type not found');
const duplicate = error('Type name already exists');

export async function readRecipeTypes(db: KinwallDb): Promise<RecipeType[]> {
  return (await db.prepare('SELECT id, name FROM recipe_types ORDER BY name_key, id').all<RecipeType>()).results;
}

/** Restoring a backup: types match by name (the family's own names and IDs win), then each
 * recipe that says its type gets it; older backups without types leave recipes as they are. */
export function recipeTypeImportWrites(db: KinwallDb, catalog: RecipeType[], recipes: Recipe[]): KinwallStatement[] {
  const typed = recipes.filter(recipe => recipe.customType !== undefined);
  const byName = new Map<string, RecipeType>();
  for (const type of [...catalog, ...typed.flatMap(recipe => recipe.customType ? [recipe.customType] : [])]) {
    const key = recipeTagNameKey(type.name);
    if (!byName.has(key)) byName.set(key, type);
  }
  const writes: KinwallStatement[] = [];
  if (byName.size) {
    const names = JSON.stringify([...byName].map(([key, type]) => ({ ...type, key, fallbackId: crypto.randomUUID() })));
    writes.push(
      db.prepare(`INSERT INTO recipe_types (id, name, name_key)
        SELECT value->>'id', value->>'name', value->>'key' FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`).bind(names),
      db.prepare(`INSERT INTO recipe_types (id, name, name_key)
        SELECT value->>'fallbackId', value->>'name', value->>'key' FROM json_each(?) j
        WHERE NOT EXISTS (SELECT 1 FROM recipe_types WHERE name_key = j.value->>'key')`).bind(names),
    );
  }
  if (typed.length) {
    const links = JSON.stringify(typed.map(recipe => ({ id: recipe.id, key: recipe.customType ? recipeTagNameKey(recipe.customType.name) : null })));
    writes.push(db.prepare(`UPDATE recipes SET type_id = (SELECT t.id FROM json_each(?) j JOIN recipe_types t ON t.name_key = j.value->>'key' WHERE j.value->>'id' = recipes.id)
      WHERE id IN (SELECT value->>'id' FROM json_each(?))`).bind(links, links));
  }
  return writes;
}

recipeTypeRoutes.openapi(createRoute({
  method: 'get', path: '/api/recipe-types', tags, security, summary: 'List the household’s own recipe types',
  responses: { 200: { description: 'Recipe types', content: { 'application/json': { schema: z.array(RecipeTypeSchema) } } } },
}), async c => c.json(await readRecipeTypes(c.env.DB), 200));

recipeTypeRoutes.openapi(createRoute({
  method: 'post', path: '/api/recipe-types', tags, security, summary: 'Add a recipe type (admin)', request: { body },
  responses: { 201: entry, 400: invalid, 403: forbidden, 409: duplicate },
}), async c => {
  const { name } = c.req.valid('json');
  const type = await c.env.DB.prepare(`INSERT INTO recipe_types (id, name, name_key) VALUES (?, ?, ?)
    ON CONFLICT(name_key) DO NOTHING RETURNING id, name`).bind(crypto.randomUUID(), name, recipeTagNameKey(name)).first<RecipeType>();
  if (!type) return c.json({ error: stored('error', 'A recipe type with that name already exists.') }, 409);
  emit(c, 'recipe.changed', { typeId: type.id });
  return c.json(type, 201);
});

recipeTypeRoutes.openapi(createRoute({
  method: 'patch', path: '/api/recipe-types/{id}', tags, security, summary: 'Rename a recipe type (admin)', request: { params, body },
  responses: { 200: entry, 400: invalid, 403: forbidden, 404: missing, 409: duplicate },
}), async c => {
  const { id } = c.req.valid('param');
  const { name } = c.req.valid('json');
  const key = recipeTagNameKey(name);
  const db = c.env.DB;
  const [updated, existing] = await db.batch<RecipeType>([
    db.prepare(`UPDATE recipe_types SET name = ?, name_key = ? WHERE id = ? AND NOT EXISTS
      (SELECT 1 FROM recipe_types WHERE name_key = ? AND id <> ?) RETURNING id, name`).bind(name, key, id, key, id),
    db.prepare('SELECT id, name FROM recipe_types WHERE id = ?').bind(id),
  ]);
  if (!existing.results.length) return c.json({ error: 'Recipe type not found.' }, 404);
  const type = updated.results[0];
  if (!type) return c.json({ error: stored('error', 'A recipe type with that name already exists.') }, 409);
  emit(c, 'recipe.changed', { typeId: id });
  return c.json(type, 200);
});

recipeTypeRoutes.openapi(createRoute({
  method: 'delete', path: '/api/recipe-types/{id}', tags, security, summary: 'Remove a recipe type; its recipes become main dishes (admin)', request: { params },
  responses: { 200: { description: 'Deleted', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } }, 400: invalid, 403: forbidden, 404: missing },
}), async c => {
  const { id } = c.req.valid('param');
  const db = c.env.DB;
  const [, deleted] = await db.batch([
    db.prepare("UPDATE recipes SET type_id = NULL, course = NULL, updated_at = ? WHERE type_id = ?").bind(new Date().toISOString(), id),
    db.prepare('DELETE FROM recipe_types WHERE id = ? RETURNING id').bind(id),
  ]);
  if (!deleted.results.length) return c.json({ error: 'Recipe type not found.' }, 404);
  emit(c, 'recipe.changed', { typeId: id });
  return c.json({ ok: true }, 200);
});
