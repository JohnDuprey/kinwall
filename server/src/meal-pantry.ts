import type { KinwallDb } from './db.ts';
import type { MealPantryFood } from './meal-schemas.ts';

// Both families of screens use the same feature flags. Missing keys default to on.
export const PANTRY_LISTS_ON = `NOT EXISTS (SELECT 1 FROM settings WHERE key = 'features'
  AND CASE WHEN json_valid(value) THEN value ->> 'lists' = 0 END)`;
export const PANTRY_LINKS_ON = `NOT EXISTS (SELECT 1 FROM settings WHERE key = 'features'
  AND CASE WHEN json_valid(value) THEN value ->> 'lists' = 0 OR value ->> 'meals' = 0 END)`;
export const OPEN_PANTRY = `/* includes food set aside for occasions */ li.done = 0 AND l.kind = 'todo' AND l.purpose = 'pantry'
  AND l.archived = 0`;
export const REGULAR_PANTRY = `${OPEN_PANTRY} AND l.starts_on IS NULL`;
export const PLANNED_FOR = `(SELECT m.date FROM meal_pantry mp JOIN meals m ON m.id = mp.meal_id
  WHERE mp.item_id = li.id AND mp.review_id IS NULL AND ${PANTRY_LINKS_ON})`;

const FOOD_FIELDS = "li.id, li.list_id AS listId, li.title, li.quantity, li.due_date AS useBy, li.member_id AS memberId, l.member_ids AS listMemberIds";
export function mealPantryFood(row: Omit<MealPantryFood, 'listMemberIds'> & { listMemberIds: string }): MealPantryFood {
  return { ...row, listMemberIds: JSON.parse(row.listMemberIds) };
}

export const mealPantryColumn = (forExport = false) => `(SELECT json_group_array(json_object(
  'id', li.id, 'listId', li.list_id, 'title', li.title, 'quantity', li.quantity, 'useBy', li.due_date,
  'memberId', li.member_id, 'listMemberIds', json(l.member_ids)))
  FROM meal_pantry mp JOIN list_items li ON li.id = mp.item_id JOIN lists l ON l.id = li.list_id
  WHERE mp.meal_id = meals.id AND mp.review_id IS NULL AND ${forExport ? '1' : PANTRY_LINKS_ON}) AS pantry_json`;

// The unique index arbitrates competing saves. A meal still saves if some food is gone or claimed.
const claimFood = (db: KinwallDb, pairs: { mealId: string; itemId: string }[], forImport = false) =>
  db.prepare(`INSERT OR IGNORE INTO meal_pantry (meal_id, item_id)
    SELECT m.id, li.id FROM json_each(?) picked
    JOIN meals m ON m.id = picked.value ->> 'mealId'
    JOIN list_items li ON li.id = picked.value ->> 'itemId' JOIN lists l ON l.id = li.list_id
    WHERE m.status = 'planned' AND m.meal_kind <> 'dining_out'
      AND ${REGULAR_PANTRY} AND ${forImport ? '1' : PANTRY_LINKS_ON}`).bind(JSON.stringify(pairs));

export function replaceMealPantry(db: KinwallDb, mealId: string, ids: string[]) {
  return [
    db.prepare("DELETE FROM meal_pantry WHERE meal_id = ? AND item_id NOT IN (SELECT value FROM json_each(?))")
      .bind(mealId, JSON.stringify(ids)),
    claimFood(db, [...new Set(ids)].map(itemId => ({ mealId, itemId }))),
  ];
}

/** Import links only for meals that actually carry this optional export field. */
export function importMealPantry(db: KinwallDb, meals: { id: string; pantryItems?: { id: string }[] }[]) {
  const carried = meals.filter(m => m.pantryItems !== undefined);
  if (!carried.length) return [];
  return [
    db.prepare("DELETE FROM meal_pantry WHERE meal_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(carried.map(m => m.id))),
    claimFood(db, carried.flatMap(m => (m.pantryItems ?? []).map(i => ({ mealId: m.id, itemId: i.id }))), true),
  ];
}

export function startPantryReview(db: KinwallDb, mealId: string, reviewId: string) {
  return db.prepare(`UPDATE meal_pantry SET review_id = ? WHERE meal_id = ? AND review_id IS NULL AND ${PANTRY_LINKS_ON}
    AND EXISTS (SELECT 1 FROM meals WHERE id = meal_id AND status = 'planned')`).bind(reviewId, mealId);
}

export function readPantryReview(db: KinwallDb, reviewId: string) {
  return db.prepare(`SELECT ${FOOD_FIELDS} FROM meal_pantry mp
    JOIN list_items li ON li.id = mp.item_id JOIN lists l ON l.id = li.list_id
    WHERE mp.review_id = ? AND ${REGULAR_PANTRY} ORDER BY li.title, li.id`).bind(reviewId);
}
