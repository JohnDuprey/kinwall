import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { readRecipes } from '../src/meals.ts';
import { recipeIngredientsPlan } from '../src/ingredient-read-cache.ts';
import { traceReads } from './trace-reads.ts';
import type { Env } from '../src/env.ts';

function fixture() {
  const raw=openDb(':memory:');applyMigrations(raw,fileURLToPath(new URL('../migrations/',import.meta.url)));
  raw.prepare("INSERT INTO members(id,name,color,created_at) VALUES('maya','Maya','#123456','x')").run();
  for(const id of ['meal','basic'])raw.prepare('INSERT INTO recipes(id,name,default_servings,kind,created_at,updated_at) VALUES(?,?,4,?,?,?)').bind(id,id,id==='basic'?'basic':'meal','x','x').run();
  raw.prepare("INSERT INTO recipe_ingredients(id,recipe_id,name,normalized_name,basic_id) VALUES('i','meal','Rice','rice','basic')").run();
  raw.prepare("INSERT INTO lists(id,name,kind,created_at) VALUES('g','Groceries','shopping','x'),('todo','Jobs','todo','x')").run();
  const {db,reads}=traceReads(raw),app=createApp();const env:Env={DB:db,ADMIN_API_KEY:'test-parent',ENCRYPTION_KEY:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='};
  const req=async(path:string,method='GET',body?:unknown)=>{const res=await app.request(path,{method,headers:{Authorization:'Bearer test-parent','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})},env);assert.equal(res.status,200,await res.clone().text());return res.json() as Promise<any>};
  const ingredientReads=()=>reads.filter(r=>r.rows > 0 && /FROM recipe_ingredients|JOIN recipe_ingredients/.test(r.sql));
  return {raw,db,reads,req,ingredientReads};
}
test('recipe and grocery reads reuse ingredients, isolate mutations/families and refresh basic names and archive state',async()=>{
  const f=fixture();const first=await readRecipes(f.db);await f.req('/api/lists/g');f.reads.length=0;
  assert.deepEqual(await readRecipes(f.db),first);await f.req('/api/lists/g');assert.equal(f.ingredientReads().length,0);
  first.find(r=>r.id==='meal')!.ingredients[0].name='Caller mutation';assert.equal((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients[0].name,'Rice');
  f.raw.prepare("UPDATE recipes SET name='New basic' WHERE id='basic'").run();assert.equal((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients[0].basicName,'New basic');
  f.raw.prepare("UPDATE recipes SET archived=1 WHERE id='meal'").run();assert.equal((await readRecipes(f.db)).some(r=>r.id==='meal'),false);
  assert.equal(JSON.stringify(await f.req('/api/lists/g')).includes('Rice'),false);
  const other=fixture();other.raw.prepare("UPDATE recipe_ingredients SET name='Beans'").run();assert.equal((await readRecipes(other.db)).find(r=>r.id==='meal')!.ingredients[0].name,'Beans');
});
test('ingredient edits, deletions and imports invalidate caches; rolled-back writes do not leak',async()=>{
  const f=fixture();await readRecipes(f.db);await f.req('/api/lists/g');
  f.raw.prepare("UPDATE recipe_ingredients SET name='Beans'").run();assert.equal((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients[0].name,'Beans');assert.ok(JSON.stringify(await f.req('/api/lists/g')).includes('Beans'));
  assert.throws(()=>f.raw.batch([f.raw.prepare("UPDATE recipe_ingredients SET name='Rolled back'"),f.raw.prepare("SELECT json('bad')")]));assert.equal((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients[0].name,'Beans');
  const backup=await f.req('/api/export');assert.equal(Object.hasOwn(backup,'read_sources'),false);assert.equal(Object.hasOwn(backup,'maintenance_runs'),false);
  backup.recipes.find((r:any)=>r.id==='meal').ingredients[0].name='Imported';backup.read_sources=[{id:'ingredients',version:999999}];backup.maintenance_runs=[{job:'cleanup',completed_at:9999999999999}];await f.req('/api/import','POST',backup);
  assert.equal(f.raw.prepare("SELECT 1 FROM maintenance_runs WHERE job='cleanup'").first(),null);
  assert.notEqual(f.raw.prepare("SELECT version FROM read_sources WHERE id='ingredients'").first<{version:number}>()!.version,999999);
  assert.equal((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients[0].name,'Imported');
  f.raw.prepare("DELETE FROM recipe_ingredients").run();assert.deepEqual((await readRecipes(f.db)).find(r=>r.id==='meal')!.ingredients,[]);assert.equal(JSON.stringify(await f.req('/api/lists/g')).includes('Imported'),false);
});
test('warm ingredients do not cache ratings/favorites and non-grocery reads do not fill suggestions',async()=>{
  const f=fixture();await readRecipes(f.db);
  f.raw.prepare("INSERT INTO recipe_ratings(recipe_id,member_id,stars) VALUES('meal','maya',5)").run();
  f.raw.prepare("INSERT INTO recipe_favorites(recipe_id,member_id) VALUES('meal','maya')").run();
  const meal=(await readRecipes(f.db)).find(r=>r.id==='meal')!;assert.equal(meal.rating!.average,5);assert.deepEqual(meal.favoritedBy,['maya']);
  f.reads.length=0;await f.req('/api/lists/todo');await f.req('/api/lists/g?suggestions=false');assert.equal(f.ingredientReads().length,0);
});

test('inserts and recipe cascades refresh both ingredient caches', async () => {
  const f = fixture();
  await readRecipes(f.db); await f.req('/api/lists/g');
  f.raw.prepare("INSERT INTO recipe_ingredients(id,recipe_id,name,normalized_name) VALUES('new','meal','Beans','beans')").run();
  assert.equal((await readRecipes(f.db)).find(r => r.id === 'meal')!.ingredients.length, 2);
  assert.ok(JSON.stringify(await f.req('/api/lists/g')).includes('Beans'));
  f.raw.prepare("DELETE FROM recipes WHERE id='meal'").run();
  assert.deepEqual((await readRecipes(f.db)).map(r => r.id), ['basic']);
  assert.equal(JSON.stringify(await f.req('/api/lists/g')).includes('Beans'), false);
});

test('ingredient plans use atomic snapshots and old resolutions cannot make later reads stale', async () => {
  const f = fixture();
  const earlier = recipeIngredientsPlan(f.db);
  const oldRows = await f.db.batch(earlier.statements);
  f.raw.prepare("UPDATE recipe_ingredients SET name='Fresh' WHERE id='i'").run();
  assert.equal((await readRecipes(f.db)).find(r => r.id === 'meal')!.ingredients[0].name, 'Fresh');
  assert.equal(earlier.read(oldRows)[0].name, 'Rice', 'the earlier transaction keeps its own snapshot');
  assert.equal((await readRecipes(f.db)).find(r => r.id === 'meal')!.ingredients[0].name, 'Fresh');
  const plannedBeforeWrite = recipeIngredientsPlan(f.db);
  f.raw.prepare("UPDATE recipe_ingredients SET name='Newer' WHERE id='i'").run();
  assert.equal(plannedBeforeWrite.read(await f.db.batch(plannedBeforeWrite.statements))[0].name, 'Newer');
});
