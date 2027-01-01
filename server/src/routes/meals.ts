import { people } from '../pets.ts';
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createRouter } from '../router.ts';
import { actorOf, ownerBlock, resolveKey } from '../auth.ts';
import { emit } from '../bus.ts';
import { hostTimezone } from '../env.ts';
import { zonedTimeToUtc } from '../recurrence.ts';
import { ErrorSchema } from '../schemas.ts';
import { MealDateSchema, MealPrepSchema, ReadyInputSchema, ReadyPatchSchema, MealKitDetailSchema, MealKitDoneSchema, IngredientInputSchema, MealEventStartSchema, MealOrderInputSchema, MealInputSchema, MealPatchSchema, MealRangeSchema, MealSchema, ProjectionApplySchema, ProjectionQuerySchema, ProjectionSchema, RecipeImportResultSchema, RecipeImportSchema, RecipeInputSchema, RecipeKindSchema, RecipeTagIdsSchema, RecipePreviewResultSchema, RecipeFavoriteInputSchema, RecipeRatingInputSchema, RecipeSchema, RecipeTextParseSchema, RecipeUrlImportSchema, type Meal, type Recipe } from '../meal-schemas.ts';
import { applyProjection, recipeStorageKind, importIngredient, matchBasic, mealWrite, normalizeIngredient, normalizeSteps, readMeal, readMeals, readRecipes, shoppingProjection, stepsText } from '../meals.ts';
import type { KinwallDb } from '../db.ts';
import type { Env } from '../env.ts';
import { createEvent, deleteEvent, updateEvent } from './events.ts';
import { readFeatures, readSettings } from './settings.ts';
import { pushToMembers, recordNotification } from '../notify.ts';
import { fetchRecipeImage, fetchRecipePage, fetchRecipePdf } from '../outbound.ts';
import { detectRecipeKind, parseRecipeHtml, parseRecipeText, previewWarnings, type RecipePreview } from '../recipe-web.ts';
import { withShares } from './recipe-share.ts';
import { mealPantryFood, readPantryReview, replaceMealPantry, startPantryReview } from '../meal-pantry.ts';
import { readMealKits, type KitRow } from '../meal-kits.ts';
import { checkRate } from '../ratelimit.ts';
import { bytesToBase64 } from '../crypto.ts';
import { familyLang, msg, perLang, requestLang, stored, tm, words } from '../i18n.ts';
import { FAMILY_SQL } from '../family.ts';

export const mealsRoutes = createRouter();
const params = z.object({ id: z.string() });
const errors = {
  400: { description: 'invalid request', content: { 'application/json': { schema: ErrorSchema } } },
  403: { description: 'admin or assigned device required', content: { 'application/json': { schema: ErrorSchema } } },
  404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
};
// Asking for orders notifies everyone eating; a few times an hour is plenty.
const ASK_ORDERS_PER_HOUR = 10;
const providerError = { 502: { description: 'the calendar provider refused the event change', content: { 'application/json': { schema: ErrorSchema } } } };
const ok = { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } };
const recipeTagQuery = z.string().max(50 * 37 - 1)
  .refine(value => RecipeTagIdsSchema.safeParse(value.split(',')).success, 'must be a comma-separated list of up to 50 recipe tag IDs')
  .describe('Comma-separated recipe tag IDs. Every selected tag must match.');
const recipeResponse = { description: 'recipe', content: { 'application/json': { schema: RecipeSchema } } };
const mealResponse = { description: 'meal', content: { 'application/json': { schema: MealSchema } } };
const body = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });

mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/recipes', tags: ['Meals'], summary: 'Search recipes (archived=true includes archived recipes; favoriteOf=<member id> only their favorites)', security: [{ Bearer: [] }], request: { query: z.object({ search: z.string().optional(), category: z.string().optional(), archived: z.enum(['true', 'false']).optional(), kind: RecipeKindSchema.optional(), customTypeId: z.string().uuid().optional().describe("Only recipes of this family type (GET /api/recipe-types)."), favoriteOf: z.string().optional(), tagIds: recipeTagQuery.optional() }) }, responses: { 200: { description: 'recipes', content: { 'application/json': { schema: z.array(RecipeSchema) } } }, 400: errors[400] } }), async (c) => {
  const query = c.req.valid('query');
  return c.json(await withShares(c, await readRecipes(c.env.DB, { ...query, archived: query.archived === 'true', tagIds: query.tagIds?.split(','), includeTags: true })), 200);
});
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/recipes/{id}', tags: ['Meals'], summary: 'Get a recipe', security: [{ Bearer: [] }], request: { params }, responses: { 200: recipeResponse, ...errors } }), async (c) => {
  const recipe = (await withShares(c, await readRecipes(c.env.DB, { id: c.req.valid('param').id, archived: true, includeTags: true })))[0];
  return recipe ? c.json(recipe, 200) : c.json({ error: 'recipe not found' }, 404);
});

type RecipeImportSource = Pick<z.infer<typeof RecipeImportSchema>, 'source' | 'externalId' | 'imageUrl'>;

async function saveRecipe(db: KinwallDb, input: z.infer<typeof RecipeInputSchema>, old: Recipe | undefined, createdBy: string | null, imported?: RecipeImportSource): Promise<Recipe> {
  const id = old?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  // Structured steps win: instructions follows them. Instructions sent alone replace the steps.
  const steps = input.steps !== undefined ? (input.steps?.length ? normalizeSteps(input.steps) : null) : input.instructions !== undefined ? null : old?.steps ?? null;
  const recipe = { description: null, instructions: null, preparationNotes: null, sourceUrl: null, imageUrl: null, defaultServings: 4, prepMinutes: null, totalMinutes: null, archived: false, kind: 'meal' as const, makes: null, ...old, ...input, steps: steps?.length ? steps : null, id, createdAt: old?.createdAt ?? now, updatedAt: now };
  if (recipe.steps) recipe.instructions = stepsText(recipe.steps);
  // A family's own type is stored as a side. Picking a kind alone goes back to that kind;
  // clearing the own type without a kind makes it a main dish again.
  const customTypeId = input.customTypeId !== undefined ? input.customTypeId : input.kind !== undefined ? null : old?.customType?.id ?? null;
  if (customTypeId) recipe.kind = 'side';
  else if (old?.customType && input.kind === undefined) recipe.kind = 'meal';
  if (customTypeId && customTypeId !== old?.customType?.id && !await db.prepare('SELECT 1 FROM recipe_types WHERE id = ?').bind(customTypeId).first()) {
    throw new HTTPException(400, { message: stored('error', 'That recipe type is no longer available.') });
  }
  const storedKind = recipeStorageKind(recipe.kind);
  const writes = [db.prepare(`INSERT INTO recipes (id,name,description,instructions,steps,preparation_notes,source_url,image_url,default_servings,prep_minutes,total_minutes,archived,kind,course,type_id,makes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,instructions=excluded.instructions,steps=excluded.steps,preparation_notes=excluded.preparation_notes,source_url=excluded.source_url,image_url=excluded.image_url,default_servings=excluded.default_servings,prep_minutes=excluded.prep_minutes,total_minutes=excluded.total_minutes,archived=excluded.archived,kind=excluded.kind,course=excluded.course,type_id=excluded.type_id,makes=excluded.makes,updated_at=excluded.updated_at`)
    .bind(id, recipe.name, recipe.description, recipe.instructions, recipe.steps ? JSON.stringify(recipe.steps) : null, recipe.preparationNotes, recipe.sourceUrl, recipe.imageUrl ?? null, recipe.defaultServings, recipe.prepMinutes ?? null, recipe.totalMinutes ?? null, recipe.archived ? 1 : 0, storedKind.kind, storedKind.course, customTypeId, recipe.makes || null, createdBy, recipe.createdAt, now)];
  if (imported) writes.push(db.prepare('UPDATE recipes SET source = ?, external_id = ?, image_url = coalesce(?, image_url) WHERE id = ?')
    .bind(imported.source, imported.externalId, imported.imageUrl ?? null, id));
  // No longer a basic: lines made from it keep their text, unlinked.
  if (recipe.kind !== 'basic') writes.push(db.prepare('UPDATE recipe_ingredients SET basic_id = NULL WHERE basic_id = ?').bind(id));
  if (input.ingredients !== undefined || !old) {
    const previous = [...(old?.ingredients ?? [])];
    const ingredients = (input.ingredients ?? []).map((i: z.infer<typeof IngredientInputSchema>, index) => {
      // Keep identity through ordinary edits and explicit snapshot refreshes.
      const match = previous.findIndex((p) => normalizeIngredient(p.name) === normalizeIngredient(i.name) && normalizeIngredient(p.unit ?? '') === normalizeIngredient(i.unit ?? ''));
      const same = match >= 0 ? previous.splice(match, 1)[0] : undefined;
      // A line sent without basicId keeps the link it had.
      return { id: same?.id ?? crypto.randomUUID(), name: i.name, normalized_name: normalizeIngredient(i.name), quantity: i.quantity ?? null, unit: i.unit || null, preparation: i.preparation || null, qualifier: i.qualifier || null, category: i.category || null, sort: i.sort ?? index, basic_id: i.basicId !== undefined ? i.basicId : same?.basicId ?? null };
    });
    writes.push(db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').bind(id));
    // Only a basic can be linked, never the recipe itself; anything else is dropped.
    writes.push(db.prepare(`INSERT INTO recipe_ingredients (id,recipe_id,name,normalized_name,quantity,unit,preparation,qualifier,category,sort,basic_id)
      SELECT value->>'id',?,value->>'name',value->>'normalized_name',value->>'quantity',value->>'unit',value->>'preparation',value->>'qualifier',value->>'category',value->>'sort',
        (SELECT b.id FROM recipes b WHERE b.id = value->>'basic_id' AND b.kind = 'basic' AND b.id != ?) FROM json_each(?)`).bind(id, id, JSON.stringify(ingredients)));
  }
  if (input.tagIds !== undefined) {
    writes.push(
      db.prepare('DELETE FROM recipe_tag_links WHERE recipe_id = ?').bind(id),
      db.prepare('INSERT INTO recipe_tag_links (recipe_id, tag_id) SELECT ?, value FROM json_each(?)')
        .bind(id, JSON.stringify([...new Set(input.tagIds)])),
    );
  }
  try {
    await db.batch(writes);
  } catch (error) {
    // The FK check is in the write batch, so a missing or just-deleted tag rolls back the whole save.
    if (input.tagIds?.length && error instanceof Error && /FOREIGN KEY constraint failed/i.test(error.message)) {
      throw new HTTPException(400, { message: stored('error', 'A selected recipe tag is no longer available.') });
    }
    throw error;
  }
  return (await readRecipes(db, { id, archived: true, includeTags: true }))[0];
}
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes', tags: ['Meals'], summary: 'Create a recipe (admin)', security: [{ Bearer: [] }], request: { body: body(RecipeInputSchema) }, responses: { 201: recipeResponse, ...errors } }), async (c) => {
  const recipe = await saveRecipe(c.env.DB, c.req.valid('json'), undefined, (await resolveKey(c))?.id ?? null);
  emit(c, 'recipe.changed', { id: recipe.id }); return c.json(recipe, 201);
});
/** Save an imported recipe, updating the one with the same source + externalId. */
/** detectedKind: Kinwall's guess at the type, used only for a new recipe so an import never undoes a
 * type the family picked; an explicit kind always applies. */
async function upsertImport(c: Ctx, input: Omit<z.infer<typeof RecipeImportSchema>, 'plan'> & { detectedKind?: Recipe['kind'] }): Promise<{ recipe: Recipe; created: boolean }> {
  const db = c.env.DB;
  const find = () => db.prepare('SELECT id FROM recipes WHERE source = ? AND external_id = ?').bind(input.source, input.externalId).first<{ id: string }>();
  const found = await find();
  const basics = await readRecipes(db, { kind: 'basic' });
  const save = async (existingId?: string) => {
    const old = existingId ? (await readRecipes(db, { id: existingId, archived: true }))[0] : undefined;
    // A line links to the family's basic of the same name: the basic a share link names, else its own
    // name ("Taco Seasoning Blend" is "Taco seasoning"). Otherwise it keeps the link it had.
    const ingredients = input.ingredients.map((line, sort) => {
      const { basic, ...ingredient } = importIngredient(line);
      const linked = (basic && matchBasic(basic, basics, old?.id)) || matchBasic(ingredient.name, basics, old?.id);
      return { ...ingredient, sort, ...(linked && { basicId: linked.id }) };
    });
    const recipe = await saveRecipe(db, {
      name: input.name, ingredients, tagIds: input.tagIds,
      ...(input.kind !== undefined ? { kind: input.kind } : !old && input.detectedKind ? { kind: input.detectedKind } : {}),
      ...(input.customTypeId !== undefined && { customTypeId: input.customTypeId }),
      ...(input.makes !== undefined && { makes: input.makes }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.sourceUrl !== undefined && { sourceUrl: input.sourceUrl }),
      ...(input.servings !== undefined && { defaultServings: input.servings }),
      ...(input.prepMinutes !== undefined && { prepMinutes: input.prepMinutes }),
      ...(input.totalMinutes !== undefined && { totalMinutes: input.totalMinutes }),
      ...(input.steps !== undefined && { steps: input.steps.length ? normalizeSteps(input.steps) : null, instructions: null }),
    }, old, old ? null : (await resolveKey(c))?.id ?? null, input);
    return { recipe, created: !old };
  };
  let result;
  try {
    result = await save(found?.id);
  } catch (error) {
    // A simultaneous first import may have claimed this source. The batch has rolled back,
    // so retry as an edit of the winner without leaving an extra recipe or tag links.
    if (found || !(error instanceof Error) || !/UNIQUE constraint failed: recipes.source, recipes.external_id/i.test(error.message)) throw error;
    const winner = await find();
    if (!winner) throw error;
    result = await save(winner.id);
  }
  if (input.kit) {
    const now = new Date().toISOString();
    await db.prepare('INSERT INTO meal_kits (id,recipe_id,provider,received_on,quantity,servings,done,created_at,updated_at) VALUES (?,?,?,?,?,?,0,?,?) ON CONFLICT(recipe_id,provider,received_on) DO UPDATE SET quantity=excluded.quantity,servings=coalesce(excluded.servings,meal_kits.servings),updated_at=excluded.updated_at')
      .bind(crypto.randomUUID(), result.recipe.id, input.kit.provider ?? input.source, input.kit.receivedOn, input.kit.quantity, input.kit.servings ?? null, now, now).run();
    result.recipe = (await readRecipes(db, { id: result.recipe.id, archived: true, includeTags: true }))[0];
  }
  emit(c, 'recipe.changed', { id: result.recipe.id });
  return result;
}

mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes/import', middleware: [people('body:plan.eaterIds')] as const, tags: ['Meals'], summary: 'Import a recipe from another app (e.g. a meal kit), detecting its type from the name unless kind is given, updating it when imported again, and optionally plan it and put it on a calendar (admin)', security: [{ Bearer: [] }], request: { body: body(RecipeImportSchema) }, responses: { 200: { description: 'imported', content: { 'application/json': { schema: RecipeImportResultSchema } } }, ...errors } }), async (c) => {
  const input = c.req.valid('json');
  const db = c.env.DB;
  const { recipe, created } = await upsertImport(c, { ...input, detectedKind: detectRecipeKind(undefined, undefined, input.name) });
  const result: z.infer<typeof RecipeImportResultSchema> = { recipeId: recipe.id, created, planned: false };
  if (!input.plan) return c.json(result, 200);
  const { date, slot } = input.plan;
  // Importing again (a re-run automation) finds the meal it planned before, even if moved within the week.
  const weekEnd = new Date(Date.parse(date) + 6 * 86400000).toISOString().slice(0, 10);
  // plan.calendarId also puts the meal on that calendar, unless it already has an event.
  const onCalendar = async (mealId: string): Promise<Pick<typeof result, 'calendarEventId' | 'calendarError'>> => {
    const meal = input.plan?.calendarId ? await readMeal(db, mealId) : null;
    if (!meal) return {};
    if (meal.calendarEventId) return { calendarEventId: meal.calendarEventId };
    const made = await createMealEvent(c, meal, input.plan!.calendarId, input.plan!.eventStart ?? 'meal');
    return typeof made === 'string' ? { calendarEventId: made } : { calendarError: made.error };
  };
  const mine = await db.prepare('SELECT id, date FROM meals WHERE recipe_id = ? AND COALESCE(meal_slot, slot) = ? AND date >= ? AND date <= ? ORDER BY date LIMIT 1').bind(recipe.id, slot, date, weekEnd).first<{ id: string; date: string }>();
  if (mine) return c.json({ ...result, planned: true, mealId: mine.id, reason: `already planned on ${mine.date}`, ...await onCalendar(mine.id) }, 200);
  const taken = await db.prepare('SELECT title FROM meals WHERE date = ? AND COALESCE(meal_slot, slot) = ? LIMIT 1').bind(date, slot).first<{ title: string }>();
  if (taken) return c.json({ ...result, reason: `${slot} on ${date} already has ${taken.title}` }, 200);
  const meal = await buildMeal(db, { date, slot, recipeId: recipe.id, ...(input.plan.servings !== undefined && { servings: input.plan.servings }), ...(input.plan.eaterIds && { eaterIds: input.plan.eaterIds }), sourceUrl: recipe.sourceUrl });
  if (typeof meal === 'string') return c.json({ ...result, reason: meal }, 200);
  await mealWrite(db, meal).run(); emit(c, 'meal.changed', { id: meal.id });
  return c.json({ ...result, planned: true, mealId: meal.id, ...await onCalendar(meal.id) }, 200);
});
/** Saves a recipe read off a web page (source 'web', keyed by its address, so importing it again
 * updates it). Used by import-url with save and by POST /api/share. */
/** kind: the type the person chose; otherwise the page's detected type, for a new recipe only. */
export function saveWebRecipe(c: Ctx, recipe: RecipePreview & { name: string }, kind?: Recipe['kind'], customTypeId?: string | null) {
  return upsertImport(c, {
    source: 'web', externalId: recipe.sourceUrl!, name: recipe.name, description: recipe.description, sourceUrl: recipe.sourceUrl, imageUrl: recipe.imageUrl ?? undefined,
    ...(recipe.servings !== null && { servings: recipe.servings }), prepMinutes: recipe.prepMinutes, totalMinutes: recipe.totalMinutes, kind, customTypeId, detectedKind: recipe.kind, makes: recipe.makes,
    ingredients: recipe.ingredients.map((i) => (i.qualifier !== undefined ? i : i.text)), steps: recipe.steps,
  });
}
const unprocessable = { 422: { description: 'no recipe found', content: { 'application/json': { schema: ErrorSchema } } } };
const previewResponse = { description: 'what was read (and, with save, the saved recipe)', content: { 'application/json': { schema: RecipePreviewResultSchema } } };
const upper = (s: string) => s[0].toUpperCase() + s.slice(1);
export const PREVIEW_PHOTO_BYTES = 1.5 * 1024 * 1024;
export const PREVIEW_PHOTOS_PER_MINUTE = 30;
/** A parent's preview shows the page's own photo before saving: fetched once with the same checks as
 * a saved recipe's photo (public https, redirects re-checked, JPEG/PNG/WebP/GIF by magic bytes), only
 * the address the recipe page names, and sent back inline (img-src already allows data:), so there's
 * no image route to abuse. Over the size or rate limit, or on any failure, there's simply no photo. */
async function previewPhoto(c: Ctx, url: string): Promise<string | undefined> {
  if (!(await checkRate(c.env.DB, 'recipes:preview-photo', PREVIEW_PHOTOS_PER_MINUTE, 60_000))) return undefined;
  const r = await fetchRecipeImage(c.env, url, 'recipe image', PREVIEW_PHOTO_BYTES);
  return 'error' in r ? undefined : `data:${r.type};base64,${bytesToBase64(r.image)}`;
}
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes/import-url', tags: ['Meals'], summary: 'Read a recipe from a web page (its schema.org Recipe data) to preview, or with save: true also save it; importing the same page again updates it (admin)', security: [{ Bearer: [] }], request: { body: body(RecipeUrlImportSchema) }, responses: { 200: previewResponse, ...errors, ...unprocessable, 502: { description: 'the page could not be fetched', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
  const { url, save, kind, customTypeId, photo } = c.req.valid('json');
  // https only (an http:// link is tried as https), unless a self-hoster allows private addresses.
  const page = await fetchRecipePage(c.env, c.env.ALLOW_PRIVATE_FEED_URLS === '1' ? url : url.replace(/^http:/i, 'https:'));
  if ('error' in page) return c.json({ error: `${upper(page.error)}.` }, page.status);
  const recipe = parseRecipeHtml(page.html, page.url);
  if (!recipe) return c.json({ error: 'This page has no recipe data Kinwall can read. Paste the recipe text instead.' }, 422);
  if (kind !== undefined) recipe.kind = kind;
  const warnings = previewWarnings(recipe, await requestLang(c));
  if (!save) {
    // Saving replaces the recipe already imported from this address; say so, since a page can claim any address.
    const updates = recipe.sourceUrl ? await c.env.DB.prepare("SELECT id, name, type_id, CASE WHEN kind = 'basic' THEN 'basic' ELSE coalesce(course, 'meal') END AS type FROM recipes WHERE source = 'web' AND external_id = ?").bind(recipe.sourceUrl).first<{ id: string; name: string; type_id: string | null; type: Recipe['kind'] }>() : null;
    // Updating a recipe: show the type the family has, not the page's guess.
    if (updates && kind === undefined && customTypeId === undefined) { recipe.kind = updates.type; recipe.customTypeId = updates.type_id; }
    else if (customTypeId !== undefined) recipe.customTypeId = customTypeId;
    const image = photo && recipe.imageUrl ? await previewPhoto(c, recipe.imageUrl) : undefined;
    return c.json({ recipe, warnings, ...(updates && { updates: { id: updates.id, name: updates.name } }), ...(image && { photo: image }) }, 200);
  }
  if (!recipe.name) return c.json({ error: 'This recipe has no name. Preview it, name it, then save.' }, 422);
  const saved = await saveWebRecipe(c, recipe, kind, customTypeId);
  return c.json({ recipe, warnings, recipeId: saved.recipe.id, created: saved.created }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes/parse-text', tags: ['Meals'], summary: 'Read a pasted recipe (Ingredients and Directions headings) into the same preview as import-url, without saving (admin)', security: [{ Bearer: [] }], request: { body: body(RecipeTextParseSchema) }, responses: { 200: previewResponse, ...errors, ...unprocessable } }), async (c) => {
  const { text, url } = c.req.valid('json');
  const recipe = parseRecipeText(text, url ?? null);
  if (!recipe) return c.json({ error: 'Add a line that says "Ingredients" above the ingredients and one that says "Directions" above the steps.' }, 422);
  return c.json({ recipe, warnings: previewWarnings(recipe, await requestLang(c)) }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'patch', path: '/api/recipes/{id}', tags: ['Meals'], summary: 'Edit or archive a recipe without changing planned meal snapshots (admin)', security: [{ Bearer: [] }], request: { params, body: body(RecipeInputSchema.partial()) }, responses: { 200: recipeResponse, ...errors } }), async (c) => {
  const old = (await readRecipes(c.env.DB, { id: c.req.valid('param').id, archived: true }))[0];
  if (!old) return c.json({ error: 'recipe not found' }, 404);
  const recipe = await saveRecipe(c.env.DB, { name: old.name, ...c.req.valid('json') }, old, null);
  emit(c, 'recipe.changed', { id: recipe.id }); return c.json(recipe, 200);
});
mealsRoutes.openapi(createRoute({ method: 'delete', path: '/api/recipes/{id}', tags: ['Meals'], summary: 'Delete a recipe; existing meals retain their snapshots (admin)', security: [{ Bearer: [] }], request: { params }, responses: { 200: ok, ...errors } }), async (c) => {
  const { id } = c.req.valid('param');
  // Lines made from it (a basic) keep their text, unlinked.
  await c.env.DB.prepare('UPDATE recipe_ingredients SET basic_id = NULL WHERE basic_id = ?').bind(id).run();
  const result = await c.env.DB.prepare('DELETE FROM recipes WHERE id = ?').bind(id).run();
  if (!result.meta.changes) return c.json({ error: 'recipe not found' }, 404);
  emit(c, 'recipe.changed', { id }); return c.json({ ok: true }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes/{id}/link-uses', tags: ['Meals'], summary: "Link this basic to the other recipes' ingredient lines that name it and aren't linked yet (same matching as imports; a name two basics share is skipped) (admin)", security: [{ Bearer: [] }], request: { params },
  responses: { 200: { description: 'how many lines were linked', content: { 'application/json': { schema: z.object({ linked: z.number().int() }) } } }, ...errors } }), async (c) => {
  const { id } = c.req.valid('param');
  const all = await readRecipes(c.env.DB, { archived: true });
  const basic = all.find((r) => r.id === id);
  if (!basic) return c.json({ error: 'recipe not found' }, 404);
  if (basic.kind !== 'basic') return c.json({ error: 'only a basic can be linked to recipes' }, 400);
  const basics = all.filter((r) => r.kind === 'basic' && (!r.archived || r.id === id));
  const uses = all.filter((r) => r.id !== id).flatMap((r) => r.ingredients.filter((i) => !i.basicId && matchBasic(i.name, basics)?.id === id).map((i) => ({ recipeId: r.id, id: i.id })));
  if (uses.length) await c.env.DB.prepare('UPDATE recipe_ingredients SET basic_id = ? WHERE basic_id IS NULL AND id IN (SELECT value FROM json_each(?))').bind(id, JSON.stringify(uses.map((u) => u.id))).run();
  for (const recipeId of new Set(uses.map((u) => u.recipeId))) emit(c, 'recipe.changed', { id: recipeId });
  return c.json({ linked: uses.length }, 200);
});
// Rating is a family action like ticking off a chore: wall screens and kids' devices may rate (a member's own device only for them).
mealsRoutes.openapi(createRoute({ method: 'put', path: '/api/recipes/{id}/rating', middleware: [people('body:memberId')] as const, tags: ['Meals'], summary: "Set or clear a family member's 1-5 star rating of a recipe", security: [{ Bearer: [] }], request: { params, body: body(RecipeRatingInputSchema) }, responses: { 200: recipeResponse, ...errors } }), async (c) => {
  const { id } = c.req.valid('param');
  const { memberId, stars } = c.req.valid('json');
  const blocked = await ownerBlock(c, memberId);
  if (blocked) return c.json({ error: blocked }, 403);
  const [recipe, member] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id FROM recipes WHERE id = ?').bind(id),
    c.env.DB.prepare('SELECT id FROM members WHERE id = ?').bind(memberId),
  ]);
  if (!recipe.results.length) return c.json({ error: 'recipe not found' }, 404);
  if (!member.results.length) return c.json({ error: 'member not found' }, 404);
  await (stars
    ? c.env.DB.prepare('INSERT INTO recipe_ratings (recipe_id, member_id, stars) VALUES (?, ?, ?) ON CONFLICT(recipe_id, member_id) DO UPDATE SET stars = excluded.stars').bind(id, memberId, stars)
    : c.env.DB.prepare('DELETE FROM recipe_ratings WHERE recipe_id = ? AND member_id = ?').bind(id, memberId)).run();
  emit(c, 'recipe.changed', { id });
  return c.json((await readRecipes(c.env.DB, { id, archived: true, includeTags: true }))[0], 200);
});
// A favorite (heart) is a family action like rating, with the same rule: a member's own device only for them.
mealsRoutes.openapi(createRoute({ method: 'put', path: '/api/recipes/{id}/favorite', middleware: [people('body:memberId')] as const, tags: ['Meals'], summary: "Mark or unmark a recipe as a family member's favorite", security: [{ Bearer: [] }], request: { params, body: body(RecipeFavoriteInputSchema) }, responses: { 200: recipeResponse, ...errors } }), async (c) => {
  const { id } = c.req.valid('param');
  const { memberId, favorite } = c.req.valid('json');
  const blocked = await ownerBlock(c, memberId);
  if (blocked) return c.json({ error: blocked }, 403);
  const [recipe, member] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id FROM recipes WHERE id = ?').bind(id),
    c.env.DB.prepare('SELECT id FROM members WHERE id = ?').bind(memberId),
  ]);
  if (!recipe.results.length) return c.json({ error: 'recipe not found' }, 404);
  if (!member.results.length) return c.json({ error: 'member not found' }, 404);
  await c.env.DB.prepare(favorite ? 'INSERT OR IGNORE INTO recipe_favorites (recipe_id, member_id) VALUES (?, ?)' : 'DELETE FROM recipe_favorites WHERE recipe_id = ? AND member_id = ?').bind(id, memberId).run();
  emit(c, 'recipe.changed', { id });
  return c.json((await readRecipes(c.env.DB, { id, archived: true, includeTags: true }))[0], 200);
});

mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/meals', tags: ['Meals'], summary: 'Meals in an inclusive date range', security: [{ Bearer: [] }], request: { query: MealRangeSchema }, responses: { 200: { description: 'meals', content: { 'application/json': { schema: z.array(MealSchema) } } }, ...errors } }), async (c) => {
  const { from, to } = c.req.valid('query'); return c.json(await readMeals(c.env.DB, from, to), 200);
});
// Static routes must precede /api/meals/{id}.
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/meals/projection', tags: ['Meals'], summary: 'Review scaled ingredients, sources, and existing shopping-list matches', security: [{ Bearer: [] }], request: { query: ProjectionQuerySchema }, responses: { 200: { description: 'projection', content: { 'application/json': { schema: ProjectionSchema } } }, ...errors } }), async (c) => {
  const { from, to, listId } = c.req.valid('query');
  if (listId && !await shoppingList(c.env.DB, listId)) return c.json({ error: 'active Groceries list not found' }, 400);
  return c.json(await shoppingProjection(c.env.DB, from, to, listId), 200);
});
/** Meals add ingredients to Groceries lists only (a shopping list whose catalog is groceries). */
async function shoppingList(db: KinwallDb, id: string) {
  return db.prepare("SELECT id FROM lists WHERE id = ? AND kind = 'shopping' AND coalesce(catalog, 'groceries') = 'groceries' AND archived = 0").bind(id).first();
}
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/projection/apply', tags: ['Meals'], summary: 'Explicitly add unclaimed ingredient requirements to a shopping list (admin, idempotent); meal-kit ingredients that ship in the box are skipped unless includeKitItems, and basics answers whether lines made from a basic are made already or need its ingredients', security: [{ Bearer: [] }], request: { body: body(ProjectionApplySchema) }, responses: { 200: { description: 'applied', content: { 'application/json': { schema: z.object({ added: z.number(), itemIds: z.array(z.string()), projection: ProjectionSchema }) } } }, ...errors } }), async (c) => {
  const { from, to, listId, omitKeys = [], includeNotes = false, includeKitItems = false, basics = {} } = c.req.valid('json');
  if (!await shoppingList(c.env.DB, listId)) return c.json({ error: 'active Groceries list not found' }, 400);
  const projection = await shoppingProjection(c.env.DB, from, to, listId, basics);
  const itemIds = await applyProjection(c.env.DB, projection, listId, omitKeys, includeNotes, includeKitItems, await actorOf(c), await familyLang(c.env.DB));
  if (itemIds.length) emit(c, 'list.item.changed', { listId });
  return c.json({ added: itemIds.length, itemIds, projection: await shoppingProjection(c.env.DB, from, to, listId) }, 200);
});

export async function buildMeal(db: KinwallDb, input: z.infer<typeof MealPatchSchema>, old?: Meal): Promise<Meal | string> {
  const now = new Date().toISOString();
  const meal: Meal = { id: crypto.randomUUID(), date: input.date!, slot: input.slot!, title: '', mealKind: input.recipeId ? 'recipe' : 'freeform', recipeId: null, recipeSnapshot: null, servings: 1, assigneeMemberId: null, cookIds: [], eaterIds: [], notes: null, plannedTime: null, calendarEventId: null, calendarEventStart: null, status: 'planned', sourceUrl: null, restaurantId: null, orderType: null, orders: [], createdAt: now, ...old, ...input, updatedAt: now };
  if (input.readyId) {
    const ready = (await readMealKits(db)).find(k => k.id === input.readyId) ?? (old?.readyId === input.readyId ? await db.prepare('SELECT k.recipe_id AS recipeId, coalesce(r.name,k.title) AS recipeName FROM meal_kits k LEFT JOIN recipes r ON r.id = k.recipe_id WHERE k.id = ?').bind(input.readyId).first<{ recipeId: string | null; recipeName: string }>() : null);
    if (!ready) return stored('error', 'This food has already been used or removed.');
    if (input.recipeId !== undefined && input.recipeId !== ready.recipeId) return stored('error', 'Choose the recipe for this food.');
    meal.recipeId = ready.recipeId; meal.mealKind = ready.recipeId ? 'recipe' : 'freeform';
    if (input.title === undefined) meal.title = ready.recipeName;
  } else if (old?.readyId && (input.recipeId !== undefined && input.recipeId !== old.recipeId || input.mealKind !== undefined && input.mealKind !== old.mealKind)) meal.readyId = null;
  if (meal.prepOn && (meal.prepOn >= meal.date || meal.mealKind === 'dining_out')) return stored('error', 'Choose a prep day before the meal.');
  if (input.recipeId && input.mealKind === undefined) meal.mealKind = 'recipe';
  // Cooks: cookIds when given; an older app's single assigneeMemberId replaces them. The first cook is the assignee.
  meal.cookIds = [...new Set(input.cookIds ?? (input.assigneeMemberId !== undefined ? (input.assigneeMemberId ? [input.assigneeMemberId] : []) : old?.cookIds ?? []))];
  meal.assigneeMemberId = meal.cookIds[0] ?? null;
  if (input.cookIds !== undefined || input.assigneeMemberId !== undefined) {
    const known = await db.prepare('SELECT count(*) AS n FROM members WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(meal.cookIds)).first<{ n: number }>();
    if (known?.n !== meal.cookIds.length) return 'assignee not found';
  }
  if (input.eaterIds) {
    meal.eaterIds = [...new Set(input.eaterIds)];
    const known = await db.prepare('SELECT count(*) AS n FROM members WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(meal.eaterIds)).first<{ n: number }>();
    if (known?.n !== meal.eaterIds.length) return 'eater not found';
  }
  if (meal.mealKind === 'recipe') {
    if (!meal.recipeId && !meal.recipeSnapshot) return 'recipe meals require a recipe';
    if (!old || meal.recipeId !== old.recipeId || input.refreshRecipe || !meal.recipeSnapshot) {
      if (!meal.recipeId) return 'recipe no longer exists';
      const recipe = (await readRecipes(db, { id: meal.recipeId }))[0];
      if (!recipe) return 'recipe not found or archived';
      meal.recipeSnapshot = { name: recipe.name, defaultServings: recipe.defaultServings, prepMinutes: recipe.prepMinutes ?? null, totalMinutes: recipe.totalMinutes ?? null, ingredients: recipe.ingredients };
      if (input.title === undefined) meal.title = recipe.name;
      if (input.servings === undefined && (!old || old.recipeId !== meal.recipeId)) meal.servings = recipe.defaultServings;
    }
    if (!meal.title) meal.title = meal.recipeSnapshot!.name;
  } else {
    meal.recipeId = null; meal.recipeSnapshot = null;
    // A restaurant from the binder names the night, unless a title was given.
    if (meal.mealKind === 'dining_out' && meal.restaurantId && meal.restaurantId !== old?.restaurantId) {
      const place = await db.prepare('SELECT name FROM restaurants WHERE id = ?').bind(meal.restaurantId).first<{ name: string }>();
      if (!place) return 'restaurant not found';
      if (input.title === undefined) meal.title = place.name;
    }
    if (!meal.title && meal.mealKind === 'dining_out') meal.title = 'Eating out';
  }
  if (meal.mealKind !== 'dining_out') { meal.restaurantId = null; meal.orderType = null; }
  // Picking who's eating sets servings to how many, unless servings were given too.
  if (input.eaterIds?.length && input.servings === undefined) meal.servings = meal.eaterIds.length;
  if (!meal.title) return 'a meal title is required';
  return meal;
}
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/meals/prep', tags: ['Meals'], summary: 'List planned meals to prep on a day', security: [{ Bearer: [] }], request: { query: z.object({ date: MealDateSchema }) }, responses: { 200: { description: 'meals to prep', content: { 'application/json': { schema: z.array(MealSchema) } } } } }), async c => {
  const ids = await c.env.DB.prepare("SELECT id FROM meals WHERE prep_on = ? AND ready_id IS NULL AND status = 'planned' ORDER BY date,id").bind(c.req.valid('query').date).all<{ id: string }>();
  return c.json((await Promise.all(ids.results.map(m => readMeal(c.env.DB, m.id)))).filter((m): m is Meal => !!m), 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/prep', tags: ['Meals'], summary: 'Finish prepping selected planned meals, creating linked prepped food (parent only, repeat safe)', security: [{ Bearer: [] }], request: { body: body(MealPrepSchema) }, responses: { 200: ok, ...errors } }), async c => {
  const db = c.env.DB, { date, mealIds } = c.req.valid('json');
  const selected = await Promise.all([...new Set(mealIds)].map(id => readMeal(db, id)));
  if (selected.some(m => !m || m.prepOn !== date || m.status !== 'planned' || m.mealKind === 'dining_out')) return c.json({ error: stored('error', 'Choose planned meals for this prep day.') }, 400);
  const groups = new Map<string, Meal[]>();
  for (const m of selected) if (m && !m.readyId) {
    const key = m.recipeId ?? m.id;
    groups.set(key, [...groups.get(key) ?? [], m]);
  }
  const now = new Date().toISOString(), limit = new Date(Date.parse(date) + 4 * 86400000).toISOString().slice(0, 10);
  const writes = [];
  for (const group of [...groups.values()].flatMap(meals => Array.from({ length: Math.ceil(meals.length / 20) }, (_, i) => meals.slice(i * 20, (i + 1) * 20)))) {
    // A deterministic id and conditional insert/link keep retries and simultaneous taps safe.
    const id = `prep:${group.map(m => m.id).sort().join(':')}`;
    const ids = JSON.stringify(group.map(m => m.id));
    writes.push(db.prepare("INSERT OR IGNORE INTO meal_kits (id,recipe_id,kind,title,provider,received_on,quantity,cook_by,created_at,updated_at) SELECT ?,?,'prepped',? ,?,?,count(*),min(max(date),?),?,? FROM meals WHERE id IN (SELECT value FROM json_each(?)) AND ready_id IS NULL AND prep_on = ? AND status = 'planned' AND recipe_id IS ? HAVING count(*) > 0")
      .bind(id, group[0].recipeId, group[0].recipeId ? null : group[0].title, id, date, limit, now, now, ids, date, group[0].recipeId));
    writes.push(db.prepare("UPDATE meals SET ready_id = ?,updated_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND ready_id IS NULL AND prep_on = ? AND status = 'planned' AND recipe_id IS ? AND EXISTS (SELECT 1 FROM meal_kits WHERE id = ?)").bind(id, now, ids, date, group[0].recipeId, id));
  }
  if (writes.length) await db.batch(writes);
  for (const meal of selected) if (meal) emit(c, 'meal.changed', { id: meal.id });
  return c.json({ ok: true }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals', middleware: [people('body:assigneeMemberId', 'body:cookIds', 'body:eaterIds')] as const, tags: ['Meals'], summary: 'Plan a meal and snapshot its recipe (admin)', security: [{ Bearer: [] }], request: { body: body(MealInputSchema) }, responses: { 201: mealResponse, ...errors } }), async (c) => {
  const input = c.req.valid('json');
  const meal = await buildMeal(c.env.DB, input);
  if (typeof meal === 'string') return c.json({ error: meal }, 400);
  const db = c.env.DB;
  const links = input.pantryItemIds?.length ? replaceMealPantry(db, meal.id, input.pantryItemIds) : [];
  await db.batch([mealWrite(db, meal), ...links]); emit(c, 'meal.changed', { id: meal.id });
  return c.json(await readMeal(c.env.DB, meal.id) as Meal, 201);
});
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/meals/{id}', tags: ['Meals'], summary: 'Get a planned meal', security: [{ Bearer: [] }], request: { params }, responses: { 200: mealResponse, ...errors } }), async (c) => {
  const meal = await readMeal(c.env.DB, c.req.valid('param').id);
  return meal ? c.json(meal, 200) : c.json({ error: 'meal not found' }, 404);
});
mealsRoutes.openapi(createRoute({ method: 'patch', path: '/api/meals/{id}', middleware: [people('body:assigneeMemberId', 'body:cookIds', 'body:eaterIds')] as const, tags: ['Meals'], summary: 'Edit a meal; assigned members may change only notes/status. A calendar event Kinwall created for it follows the change', security: [{ Bearer: [] }], request: { params, body: body(MealPatchSchema) }, responses: { 200: mealResponse, ...errors, ...providerError } }), async (c) => {
  const old = await readMeal(c.env.DB, c.req.valid('param').id);
  if (!old) return c.json({ error: 'meal not found' }, 404);
  const patch = c.req.valid('json');
  const key = await resolveKey(c);
  if (key?.scope !== 'admin' && (!key?.owner || !old.cookIds.includes(key.owner) || Object.keys(patch).some((k) => k !== 'notes' && k !== 'status' && k !== 'reviewPantry'))) return c.json({ error: stored('error', 'A parent changes the meal plan. The cooks can add notes and mark it cooked.') }, 403);
  // On an order night the status locks and reopens everyone's orders ("Ordered"), which is a grown-up's call.
  if (key?.scope !== 'admin' && old.mealKind === 'dining_out' && patch.status !== undefined && patch.status !== old.status) return c.json({ error: 'Only a grown-up can mark an order night ordered or reopen it' }, 403);
  const meal = await buildMeal(c.env.DB, patch, old);
  if (typeof meal === 'string') return c.json({ error: meal }, 400);
  // The event first: when a synced calendar refuses the change, the meal stays as it was so the two agree.
  const failed = await syncMealEvent(c, old, meal);
  if (failed) return c.json({ error: `Couldn't update the meal's calendar event: ${failed.error}` }, failed.status);
  const db = c.env.DB;
  const changedFood = old.mealKind !== meal.mealKind || old.recipeId !== meal.recipeId
    || (meal.mealKind === 'freeform' && old.title !== meal.title);
  const reviewId = patch.reviewPantry && !changedFood && old.status === 'planned' && meal.status === 'prepared'
    ? crypto.randomUUID() : null;
  const links = meal.status === 'planned' && patch.pantryItemIds && !changedFood
    ? replaceMealPantry(db, meal.id, patch.pantryItemIds) : [];
  const removals = patch.removePantryItemIds?.length ? [
    db.prepare('DELETE FROM meal_pantry WHERE meal_id = ? AND item_id IN (SELECT value FROM json_each(?))')
      .bind(meal.id, JSON.stringify(patch.removePantryItemIds)),
  ] : [];
  const results = await db.batch([
    ...(reviewId ? removals : []),
    ...(reviewId ? [startPantryReview(db, meal.id, reviewId)] : []),
    mealWrite(db, meal), ...links, ...(reviewId ? [] : removals),
    ...(reviewId ? [readPantryReview(db, reviewId)] : []),
  ]);
  const items = reviewId ? results.at(-1)!.results as Parameters<typeof mealPantryFood>[0][] : [];
  emit(c, 'meal.changed', { id: meal.id });
  const saved = await readMeal(db, meal.id) as Meal;
  return c.json({ ...saved, ...(reviewId && items.length ? { pantryReview: { id: reviewId, items: items.map(mealPantryFood) } } : {}) }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'delete', path: '/api/meals/{id}', tags: ['Meals'], summary: 'Remove a meal and the calendar event Kinwall created for it, on any calendar (keeps a linked event of your own and shopping items)', security: [{ Bearer: [] }], request: { params }, responses: { 200: ok, ...errors, ...providerError } }), async (c) => {
  const { id } = c.req.valid('param');
  const meal = await readMeal(c.env.DB, id);
  if (!meal) return c.json({ error: 'meal not found' }, 404);
  if (meal.calendarEventId && meal.calendarEventStart) {
    const gone = await deleteEvent(c, meal.calendarEventId);
    if ('error' in gone && gone.status !== 404) return c.json({ error: `Couldn't delete the meal's calendar event (${gone.error}). Unlink it to delete the meal and keep the event.` }, gone.status);
  }
  await c.env.DB.prepare('DELETE FROM meals WHERE id = ?').bind(id).run();
  emit(c, 'meal.changed', { id });
  return c.json({ ok: true }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/{id}/calendar-link', tags: ['Meals'], summary: 'Link an existing event without creating a duplicate; Kinwall never changes or deletes it (admin)', security: [{ Bearer: [] }], request: { params, body: body(z.object({ eventId: z.string().min(1) }).strict()) }, responses: { 200: mealResponse, ...errors } }), async (c) => {
  const meal = await readMeal(c.env.DB, c.req.valid('param').id);
  if (!meal) return c.json({ error: 'meal not found' }, 404);
  const { eventId } = c.req.valid('json');
  if (!await c.env.DB.prepare('SELECT id FROM events WHERE id = ?').bind(eventId).first()) return c.json({ error: 'event not found' }, 400);
  await c.env.DB.prepare('UPDATE meals SET calendar_event_id = ?, calendar_event_start = NULL, updated_at = ? WHERE id = ?').bind(eventId, new Date().toISOString(), meal.id).run();
  emit(c, 'meal.changed', { id: meal.id }); return c.json(await readMeal(c.env.DB, meal.id) as Meal, 200);
});
mealsRoutes.openapi(createRoute({ method: 'delete', path: '/api/meals/{id}/calendar-link', tags: ['Meals'], summary: 'Unlink a calendar event without deleting it; an event Kinwall created stays and stops following the meal (admin)', security: [{ Bearer: [] }], request: { params }, responses: { 200: mealResponse, ...errors } }), async (c) => {
  const { id } = c.req.valid('param');
  const result = await c.env.DB.prepare('UPDATE meals SET calendar_event_id = NULL, calendar_event_start = NULL, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), id).run();
  if (!result.meta.changes) return c.json({ error: 'meal not found' }, 404);
  emit(c, 'meal.changed', { id }); return c.json(await readMeal(c.env.DB, id) as Meal, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/{id}/calendar-event', tags: ['Meals'], summary: 'Create and link an event on the calendar you choose (any writable one; synced calendars get it too). Without calendarId it goes on a local calendar, never a synced one. It follows the meal from then on (admin)', security: [{ Bearer: [] }],
  request: { params, body: body(z.object({ calendarId: z.string().min(1).optional(), eventStart: MealEventStartSchema.optional().describe('At the meal time (default), or when cooking starts so it ends at the meal time.') }).strict()) }, responses: { 200: mealResponse, ...errors, ...providerError } }), async (c) => {
  const db = c.env.DB;
  const meal = await readMeal(db, c.req.valid('param').id);
  if (!meal) return c.json({ error: 'meal not found' }, 404);
  if (meal.calendarEventId) {
    if (await db.prepare('SELECT id FROM events WHERE id = ?').bind(meal.calendarEventId).first()) return c.json(meal, 200);
    meal.calendarEventId = null;
  }
  const { calendarId, eventStart = 'meal' } = c.req.valid('json');
  const made = await createMealEvent(c, meal, calendarId, eventStart);
  if (typeof made !== 'string') return c.json({ error: made.error }, made.status);
  return c.json(await readMeal(db, meal.id) as Meal, 200);
});
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/{id}/swap', tags: ['Meals'], summary: "Swap two planned meals' date and slot in one step; calendar events Kinwall created for them follow (admin)", security: [{ Bearer: [] }],
  request: { params, body: body(z.object({ otherId: z.string().min(1) }).strict()) }, responses: { 200: { description: 'both meals, this one first', content: { 'application/json': { schema: z.array(MealSchema) } } }, ...errors, ...providerError } }), async (c) => {
  const db = c.env.DB;
  const { id } = c.req.valid('param'); const { otherId } = c.req.valid('json');
  if (id === otherId) return c.json({ error: 'pick another meal to swap with' }, 400);
  const [a, b] = await Promise.all([readMeal(db, id), readMeal(db, otherId)]);
  if (!a || !b) return c.json({ error: 'meal not found' }, 404);
  const now = new Date().toISOString();
  const a2: Meal = { ...a, date: b.date, slot: b.slot, updatedAt: now };
  const b2: Meal = { ...b, date: a.date, slot: a.slot, updatedAt: now };
  if ([a2, b2].some(m => m.prepOn && m.prepOn >= m.date)) return c.json({ error: stored('error', 'Choose a prep day before the meal.') }, 400);
  // Events first, like an edit; if the second calendar refuses, the first event goes back so all four agree.
  const failed = await syncMealEvent(c, a, a2) ?? await syncMealEvent(c, b, b2).then(async (err) => { if (err) await syncMealEvent(c, a2, a); return err; });
  if (failed) return c.json({ error: `Couldn't update a meal's calendar event: ${failed.error}` }, failed.status);
  await db.batch([mealWrite(db, a2), mealWrite(db, b2)]);
  emit(c, 'meal.changed', { id: a.id }); emit(c, 'meal.changed', { id: b.id });
  return c.json([await readMeal(db, a.id) as Meal, await readMeal(db, b.id) as Meal], 200);
});

// Order nights: each person's order for a dining_out meal. Like rating dinner, wall screens and kids'
// devices may add orders (a kid's own device only theirs); once a parent marks it ordered (status
// prepared, shown "Ordered") only parents can change it.
const orderParams = params.extend({ memberId: z.string() });
async function orderBlock(c: Ctx, mealId: string, memberId: string): Promise<{ error: string; status: 400 | 403 | 404 } | { meal: Meal }> {
  const blocked = await ownerBlock(c, memberId);
  if (blocked) return { error: blocked, status: 403 };
  const meal = await readMeal(c.env.DB, mealId);
  if (!meal) return { error: 'meal not found', status: 404 };
  if (meal.mealKind !== 'dining_out') return { error: 'orders are for dining-out meals', status: 400 };
  if (meal.status !== 'planned' && (await resolveKey(c))?.scope !== 'admin') return { error: 'This order is in already. Ask a grown-up to change it.', status: 403 };
  if (!await c.env.DB.prepare("SELECT id FROM members WHERE id = ? AND kind = 'person'").bind(memberId).first()) return { error: 'member not found', status: 404 };
  return { meal };
}
mealsRoutes.openapi(createRoute({ method: 'put', path: '/api/meals/{id}/orders/{memberId}', middleware: [people('param:memberId')] as const, tags: ['Meals'], summary: "Set a family member's order for a dining-out meal (wall and member devices too; a member's own device only for them; parents only once it's marked ordered). No items and no note clears it", security: [{ Bearer: [] }],
  request: { params: orderParams, body: body(MealOrderInputSchema) }, responses: { 200: mealResponse, ...errors } }), async (c) => {
  const { id, memberId } = c.req.valid('param');
  const found = await orderBlock(c, id, memberId);
  if ('error' in found) return c.json({ error: found.error }, found.status);
  const { items, note } = c.req.valid('json');
  const db = c.env.DB;
  if (!items.length && !note) await db.prepare('DELETE FROM meal_orders WHERE meal_id = ? AND member_id = ?').bind(id, memberId).run();
  else {
    // A menu item id stays only when it's on this restaurant's menu; the name always travels with it.
    const menu = new Set(found.meal.restaurantId ? (await db.prepare('SELECT id FROM restaurant_menu_items WHERE restaurant_id = ?').bind(found.meal.restaurantId).all<{ id: string }>()).results.map((r) => r.id) : []);
    const clean = items.map((i) => ({ ...i, menuItemId: i.menuItemId && menu.has(i.menuItemId) ? i.menuItemId : null }));
    await db.prepare('INSERT INTO meal_orders (meal_id, member_id, items, note, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(meal_id, member_id) DO UPDATE SET items = excluded.items, note = excluded.note, updated_at = excluded.updated_at')
      .bind(id, memberId, JSON.stringify(clean), note || null, new Date().toISOString()).run();
  }
  emit(c, 'meal.changed', { id });
  return c.json(await readMeal(db, id) as Meal, 200);
});
mealsRoutes.openapi(createRoute({ method: 'delete', path: '/api/meals/{id}/orders/{memberId}', middleware: [people('param:memberId')] as const, tags: ['Meals'], summary: "Clear a family member's order (same rules as setting it)", security: [{ Bearer: [] }], request: { params: orderParams }, responses: { 200: mealResponse, ...errors } }), async (c) => {
  const { id, memberId } = c.req.valid('param');
  const found = await orderBlock(c, id, memberId);
  if ('error' in found) return c.json({ error: found.error }, found.status);
  await c.env.DB.prepare('DELETE FROM meal_orders WHERE meal_id = ? AND member_id = ?').bind(id, memberId).run();
  emit(c, 'meal.changed', { id });
  return c.json(await readMeal(c.env.DB, id) as Meal, 200);
});
const ORDER_HOW = { dine_in: msg('Eating there'), pickup: msg('Pickup'), delivery: msg('Delivery') } as const;
const SLOT_WORDS: Record<string, string> = { breakfast: msg('breakfast'), brunch: msg('brunch'), lunch: msg('lunch'), dinner: msg('dinner'), snack: msg('snack') };
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meals/{id}/ask-orders', tags: ['Meals'], summary: "Ask who's eating (everyone when nobody is picked) and hasn't ordered yet what they want: a bell notification and a push to their devices, opening the order sheet (admin)", security: [{ Bearer: [] }], request: { params },
  responses: { 200: { description: 'how many devices got the push', content: { 'application/json': { schema: z.object({ ok: z.boolean(), sent: z.number() }) } } }, ...errors, 429: { description: 'asked too often this hour', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
  const meal = await readMeal(c.env.DB, c.req.valid('param').id);
  if (!meal) return c.json({ error: 'meal not found' }, 404);
  if (meal.mealKind !== 'dining_out') return c.json({ error: 'orders are for dining-out meals' }, 400);
  if (!(await readFeatures(c.env.DB)).meals) return c.json({ error: 'Meals is turned off in Settings → General → Features' }, 403);
  // Only who hasn't ordered yet; nobody left means nothing to send (and no use of the hourly limit).
  const ordered = new Set((meal.orders ?? []).filter(o => o.items.length).map(o => o.memberId));
  const eating = meal.eaterIds.length || !ordered.size ? meal.eaterIds
    : (await c.env.DB.prepare(`SELECT id FROM members WHERE ${FAMILY_SQL} ORDER BY sort, created_at`).all<{ id: string }>()).results.map(r => r.id); // everyone = the family
  const ask = eating.filter(id => !ordered.has(id));
  if (eating.length && !ask.length) return c.json({ ok: true, sent: 0 }, 200);
  // Each ask notifies everyone eating, so a runaway app or script can't flood the family's phones.
  if (!(await checkRate(c.env.DB, 'meals:ask-orders', ASK_ORDERS_PER_HOUR, 3600_000))) return c.json({ error: `Everyone was already asked for their orders ${ASK_ORDERS_PER_HOUR} times this hour, so nobody was asked again. Try again in a while.` }, 429);
  const url = `/#/meals?meal=${encodeURIComponent(meal.id)}&orders=1`;
  // In each device's language; the bell's note in the family's.
  const words_ = perLang((lang) => {
    const { t, locale } = words(lang);
    const day = new Date(`${meal.date}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' });
    const slot = SLOT_WORDS[meal.slot] ? tm(lang, SLOT_WORDS[meal.slot]) : meal.slot;
    return {
      title: t('{meal}, {day} {slot}: what do you want?', { meal: meal.title ?? '', day, slot }),
      body: meal.orderType ? t('{how}. Tap to add your order.', { how: tm(lang, ORDER_HOW[meal.orderType]) }) : t('Tap to add your order.'),
    };
  });
  await recordNotification(c.env.DB, { kind: 'meal', ...words_(await familyLang(c.env.DB)), url, memberIds: ask, source: c.req.header('X-Kinwall-Source') === 'mcp' ? 'mcp' : 'api' });
  const sent = await pushToMembers(c.env, ask, (lang) => ({ ...words_(lang), url, tag: `orders:${meal.id}` }));
  return c.json({ ok: true, sent }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/events/{id}/meal', tags: ['Meals'], summary: "The planned meal linked to this calendar event, with its orders (null when there's none)", security: [{ Bearer: [] }], request: { params },
  responses: { 200: { description: 'the meal, or null', content: { 'application/json': { schema: z.object({ meal: MealSchema.nullable() }) } } } } }), async (c) => {
  const row = await c.env.DB.prepare('SELECT id FROM meals WHERE calendar_event_id = ? ORDER BY date LIMIT 1').bind(c.req.valid('param').id).first<{ id: string }>();
  return c.json({ meal: row ? await readMeal(c.env.DB, row.id) : null }, 200);
});

type Ctx = Context<{ Bindings: Env }>;
type EventStart = z.infer<typeof MealEventStartSchema>;

/** The event a meal gets: at its own time, else the family's usual time for that slot (Settings),
 * lasting as long as the recipe takes (the family's new-event length when that's unknown); people are the eaters and the cook. */
async function mealEvent(db: KinwallDb, meal: Meal, from: EventStart) {
  const settings = await readSettings(db);
  const [y, mo, d] = meal.date.split('-').map(Number);
  const [h, mi] = (meal.plannedTime ?? settings.mealTimes[meal.slot]).split(':').map(Number);
  const at = zonedTimeToUtc({ y, mo: mo - 1, d, h, mi, s: 0 }, settings.timezone || hostTimezone()).getTime();
  const recipeMinutes = meal.recipeSnapshot?.totalMinutes
    ?? (meal.recipeId ? (await db.prepare('SELECT total_minutes FROM recipes WHERE id = ?').bind(meal.recipeId).first<{ total_minutes: number | null }>())?.total_minutes : null);
  const length = (recipeMinutes || settings.defaultEventMinutes) * 60000;
  const [start, end] = from === 'cooking' ? [at - length, at] : [at, at + length];
  return {
    title: `${meal.slot[0].toUpperCase()}${meal.slot.slice(1)} · ${meal.title}`,
    start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay: false,
    memberIds: [...new Set([...meal.eaterIds, ...meal.cookIds])],
  };
}

/** Creates the meal's event through the Events API path (provider write-through, members, reminders,
 * events.changed) and links it as Kinwall's own. No calendarId: a local calendar, never a synced one. */
async function createMealEvent(c: Ctx, meal: Meal, calendarId: string | undefined, from: EventStart): Promise<string | { error: string; status: 400 | 403 | 502 }> {
  const db = c.env.DB;
  if (!calendarId) {
    calendarId = (await db.prepare("SELECT id FROM calendars WHERE kind = 'local' AND writable = 1 ORDER BY id LIMIT 1").first<{ id: string }>())?.id;
    if (!calendarId) {
      calendarId = crypto.randomUUID();
      await db.prepare("INSERT INTO calendars (id,kind,name,writable) VALUES (?, 'local', 'Meals', 1)").bind(calendarId).run();
    }
  }
  const created = await createEvent(c, { calendarId, ...await mealEvent(db, meal, from), ...(meal.notes ? { description: meal.notes } : {}) });
  if ('error' in created) return created;
  // ponytail: two simultaneous creates for one meal both make an event; the loser's stays on the calendar unlinked.
  await db.prepare('UPDATE meals SET calendar_event_id = ?, calendar_event_start = ?, updated_at = ? WHERE id = ? AND calendar_event_id IS NULL').bind(created.row.id, from, new Date().toISOString(), meal.id).run();
  emit(c, 'meal.changed', { id: meal.id });
  return created.row.id;
}

/** Keeps the event Kinwall created for a meal in step with the meal (date, time, slot, title, people,
 * notes) through the Events API path, so a synced calendar gets the change too. A linked event of
 * the family's own is never touched. Returns an error only when the calendar refused the change. */
async function syncMealEvent(c: Ctx, old: Meal, meal: Meal): Promise<{ error: string; status: 400 | 502 } | null> {
  const from = old.calendarEventStart;
  if (!old.calendarEventId || !from) return null;
  const [before, after] = await Promise.all([mealEvent(c.env.DB, old, from), mealEvent(c.env.DB, meal, from)]);
  const notesChanged = (old.notes ?? null) !== (meal.notes ?? null);
  if (JSON.stringify(before) === JSON.stringify(after) && !notesChanged) return null;
  const { memberIds, ...when } = after;
  const patch: Parameters<typeof updateEvent>[2] = when;
  if (JSON.stringify(before.memberIds) !== JSON.stringify(memberIds)) patch.memberIds = memberIds;
  if (notesChanged) {
    // Meal notes are the event's description - unless someone has written their own on the event.
    const current = await c.env.DB.prepare('SELECT description FROM events WHERE id = ?').bind(old.calendarEventId).first<{ description: string | null }>();
    if ((current?.description || null) === (old.notes || null)) patch.description = meal.notes ?? '';
  }
  const updated = await updateEvent(c, old.calendarEventId, patch);
  if (!('error' in updated)) return null;
  if (updated.status === 404) { meal.calendarEventId = null; meal.calendarEventStart = null; return null; } // deleted on the calendar
  if (updated.status === 403) return null; // ponytail: a device that can't edit that calendar (a cook updating notes) leaves the event as is
  return { error: updated.error, status: updated.status };
}

// The recipe card a meal kit links to, fetched server-side so the app can show it (a web view can't
// read another origin's PDF). Only the record's own stored sourceUrl - never a URL from the request.
for (const kind of ['recipes', 'meals'] as const) {
  mealsRoutes.openapi(createRoute({ method: 'get', path: `/api/${kind}/{id}/source.pdf`, tags: ['Meals'], summary: `The PDF recipe card at this ${kind === 'recipes' ? 'recipe' : 'meal'}'s own sourceUrl (public https, PDF only, at most 15 MB)`, security: [{ Bearer: [] }], request: { params },
    responses: { 200: { description: 'the PDF', content: { 'application/pdf': { schema: z.string().openapi({ format: 'binary' }) } } }, 400: errors[400], 404: errors[404], 502: { description: 'the source could not be fetched or is not a PDF', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
    const row = await c.env.DB.prepare(`SELECT source_url FROM ${kind} WHERE id = ?`).bind(c.req.valid('param').id).first<{ source_url: string | null }>();
    if (!row?.source_url) return c.json({ error: 'no recipe source' }, 404);
    const result = await fetchRecipePdf(c.env, row.source_url);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.body(result.pdf, 200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
  });
}

// A recipe's photo (a meal: its recipe's), fetched server-side because the CSP keeps <img> on this
// origin. Only the record's own stored imageUrl - never a URL from the request. An <img> can't send
// the Bearer header, so this path also takes a media token as ?key= (auth.ts MEDIA_PATH).
for (const kind of ['recipes', 'meals'] as const) {
  mealsRoutes.openapi(createRoute({ method: 'get', path: `/api/${kind}/{id}/image`, tags: ['Meals'], summary: `The photo at this ${kind === 'recipes' ? "recipe's" : "meal's recipe's"} imageUrl (public https, JPEG/PNG/WebP/GIF, at most 8 MB)`, security: [{ Bearer: [] }], request: { params },
    responses: { 200: { description: 'the image', content: { 'image/*': { schema: z.string().openapi({ format: 'binary' }) } } }, 400: errors[400], 404: errors[404], 502: { description: 'the image could not be fetched or is not an image', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
    const sql = kind === 'recipes' ? 'SELECT image_url FROM recipes WHERE id = ?' : 'SELECT r.image_url FROM meals m JOIN recipes r ON r.id = m.recipe_id WHERE m.id = ?';
    const row = await c.env.DB.prepare(sql).bind(c.req.valid('param').id).first<{ image_url: string | null }>();
    if (!row?.image_url) return c.json({ error: 'no recipe image' }, 404);
    const result = await fetchRecipeImage(c.env, row.image_url);
    if ('error' in result) return c.json({ error: result.error }, result.status);
    return c.body(result.image, 200, { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=604800', ...(result.etag && { ETag: result.etag }) });
  });
}

// One step's photo (steps are numbered from 1, as shown), the same way: only the step's own stored imageUrl.
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/recipes/{id}/steps/{n}/image', tags: ['Meals'], summary: "The photo at this recipe step's imageUrl (steps number from 1; public https, JPEG/PNG/WebP/GIF, at most 8 MB)", security: [{ Bearer: [] }],
  request: { params: params.extend({ n: z.coerce.number().int().min(1).max(100) }) },
  responses: { 200: { description: 'the image', content: { 'image/*': { schema: z.string().openapi({ format: 'binary' }) } } }, 400: errors[400], 404: errors[404], 502: { description: 'the image could not be fetched or is not an image', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
  const { id, n } = c.req.valid('param');
  const recipe = (await readRecipes(c.env.DB, { id, archived: true }))[0];
  const imageUrl = recipe?.steps?.[n - 1]?.imageUrl;
  if (!imageUrl) return c.json({ error: 'no step image' }, 404);
  const result = await fetchRecipeImage(c.env, imageUrl);
  if ('error' in result) return c.json({ error: result.error }, result.status);
  return c.body(result.image, 200, { 'Content-Type': result.type, 'Cache-Control': 'private, max-age=604800', ...(result.etag && { ETag: result.etag }) });
});

mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meal-kits', tags: ['Meals'], summary: 'Add ready to cook food (parent only)', security: [{ Bearer: [] }], request: { body: body(ReadyInputSchema) }, responses: { 201: { description: 'ready item', content: { 'application/json': { schema: MealKitDetailSchema } } }, ...errors } }), async c => {
  const input = c.req.valid('json'); const db = c.env.DB;
  if (input.recipeId && !await db.prepare('SELECT id FROM recipes WHERE id = ?').bind(input.recipeId).first()) return c.json({ error: 'recipe not found' }, 400);
  const id = crypto.randomUUID(), now = new Date().toISOString();
  const result = await db.prepare('INSERT OR IGNORE INTO meal_kits (id,recipe_id,kind,title,provider,received_on,quantity,servings,cook_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, input.recipeId ?? null, input.kind, input.title ?? null, input.provider ?? `manual:${id}`, input.receivedOn, input.quantity, input.servings ?? null, input.cookBy ?? null, now, now).run();
  if (!result.meta.changes) return c.json({ error: stored('error', 'This food is already recorded for that day.') }, 400);
  emit(c, 'meal.changed', { id });
  if (input.recipeId) emit(c, 'recipe.changed', { id: input.recipeId });
  return c.json((await readMealKits(db, input.recipeId, true)).find(k => k.id === id)!, 201);
});
mealsRoutes.openapi(createRoute({ method: 'patch', path: '/api/meal-kits/{id}', tags: ['Meals'], summary: 'Edit ready to cook food (parent only)', security: [{ Bearer: [] }], request: { params, body: body(ReadyPatchSchema) }, responses: { 200: ok, ...errors } }), async c => {
  const db = c.env.DB, { id } = c.req.valid('param'), input = c.req.valid('json');
  const old = await db.prepare('SELECT * FROM meal_kits WHERE id = ?').bind(id).first<KitRow>();
  if (!old) return c.json({ error: stored('error', 'This food has already been used or removed.') }, 404);
  if (input.quantity !== undefined && input.quantity < old.done) return c.json({ error: stored('error', 'Keep at least the number already used.') }, 400);
  await db.prepare('UPDATE meal_kits SET quantity=?,cook_by=?,title=?,kind=?,servings=?,updated_at=? WHERE id=?')
    .bind(input.quantity ?? old.quantity, input.cookBy === undefined ? old.cook_by : input.cookBy, input.title ?? old.title, input.kind ?? old.kind, input.servings === undefined ? old.servings : input.servings, new Date().toISOString(), id).run();
  emit(c, 'meal.changed', { id });
  if (old.recipe_id) emit(c, 'recipe.changed', { id: old.recipe_id });
  return c.json({ ok: true }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'get', path: '/api/meal-kits', tags: ['Meals'], summary: 'List ready to cook items of every kind, oldest first', security: [{ Bearer: [] }], responses: { 200: { description: 'ready to cook items', content: { 'application/json': { schema: z.array(MealKitDetailSchema) } } } } }), async c => c.json(await readMealKits(c.env.DB), 200));
mealsRoutes.openapi(createRoute({ method: 'post', path: '/api/meal-kits/{id}/done', tags: ['Meals'], summary: 'Mark meal kits used or tossed (parent only)', security: [{ Bearer: [] }], request: { params, body: body(MealKitDoneSchema) }, responses: { 200: ok, ...errors } }), async c => {
  const id = c.req.valid('param').id;
  const version = await c.env.DB.prepare('SELECT version FROM weekly_plan_source WHERE id = 1').first<{ version: number }>();
  const kit = (await readMealKits(c.env.DB)).find(k => k.id === id);
  if (!kit) return c.json({ error: stored('error', 'This meal kit has already been used or removed.') }, 404);
  const count = c.req.valid('json').count ?? kit.left;
  if (count > kit.left) return c.json({ error: stored('error', 'Choose no more than the number of meal kits left.') }, 400);
  const result = await c.env.DB.prepare('UPDATE meal_kits SET done = done + ?, updated_at = ? WHERE id = ? AND (SELECT version FROM weekly_plan_source WHERE id = 1) = ?').bind(count, new Date().toISOString(), id, version?.version).run();
  if (!result.meta.changes) return c.json({ error: stored('error', 'Meal kits changed. Refresh and try again.') }, 400);
  emit(c, 'recipe.changed', { id: kit.recipeId });
  return c.json({ ok: true }, 200);
});
mealsRoutes.openapi(createRoute({ method: 'delete', path: '/api/meal-kits/{id}', tags: ['Meals'], summary: 'Remove a mistaken meal kit (parent only)', security: [{ Bearer: [] }], request: { params }, responses: { 200: ok, ...errors } }), async c => {
  const kit = await c.env.DB.prepare('SELECT recipe_id FROM meal_kits WHERE id = ?').bind(c.req.valid('param').id).first<{ recipe_id: string | null }>();
  if (!kit) return c.json({ error: stored('error', 'This meal kit has been removed.') }, 404);
  await c.env.DB.prepare('DELETE FROM meal_kits WHERE id = ?').bind(c.req.valid('param').id).run();
  if (kit.recipe_id) emit(c, 'recipe.changed', { id: kit.recipe_id });
  emit(c, 'meal.changed', { id: c.req.valid('param').id });
  return c.json({ ok: true }, 200);
});
