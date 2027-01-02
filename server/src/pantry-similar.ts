import { hasArrivedRecipeKit, KIT_QUALIFIER } from './kit-balances.ts';

// Match complete names after dropping a few leading prep words. Unknown words stay, so a dish,
// a mixed pack, or an ingredient in another language cannot match just because of one shared word.
const BASE_FOODS = new Map<string, string>();
for (const names of [
  ['asparagus', 'asparagus spears'],
  ['carrot', 'carrots', 'baby carrots'],
  ['potato', 'potatoes', 'baby potatoes', 'red potatoes', 'russet potatoes', 'yukon gold potatoes'],
  ['sweet potato', 'sweet potatoes'],
  ['broccoli', 'broccoli florets'],
  ['cauliflower', 'cauliflower florets'],
  ['green bean', 'green beans'],
  ['parsnip', 'parsnips'],
  ['zucchini', 'zucchinis'],
  ['salmon', 'salmon fillet', 'salmon fillets'],
  ['trout', 'trout fillet', 'trout fillets', 'steelhead trout', 'steelhead trout fillets', 'rainbow trout', 'rainbow trout fillets'],
]) {
  for (const name of names) BASE_FOODS.set(name, names[0]);
}
const PREP = new Set(['fresh', 'frozen', 'roasted', 'steamed', 'grilled', 'mashed', 'chopped', 'sliced', 'diced', 'lemony', 'herb', 'maple', 'truffle']);

function baseFood(name: string): string | undefined {
  const words = name.normalize('NFKC').trim().toLowerCase().split(/[\s-]+/);
  const start = words.findIndex(word => !PREP.has(word));
  return start < 0 ? undefined : BASE_FOODS.get(words.slice(start).join(' '));
}

type IdeaFood = { title: string; daysLeft: number | null };
type IdeaRecipe = {
  id: string; name: string; archived?: boolean; kind?: string;
  ingredients: readonly { name: string; qualifier?: string | null }[];
  kits?: readonly { kind?: string; left: number; receivedOn: string }[];
};

/** Return up to five recipes outside the exact results, with one reason each, oldest use-by first. */
export function similarRecipes<Item extends IdeaFood>(recipes: readonly IdeaRecipe[], eligible: readonly Item[], exactIds: ReadonlySet<string>, today: string) {
  const earliest = new Map<string, Item>();
  for (const item of eligible) {
    const base = baseFood(item.title);
    if (!base || item.daysLeft === null) continue;
    const current = earliest.get(base);
    if (!current || item.daysLeft < current.daysLeft!) earliest.set(base, item);
  }
  if (!earliest.size) return [];

  const matches: { recipe: { id: string; name: string }; item: Item; ingredient: string }[] = [];
  for (const recipe of recipes) {
    if (recipe.archived || (recipe.kind ?? 'meal') !== 'meal' || exactIds.has(recipe.id)) continue;
    const kitOnHand = hasArrivedRecipeKit(recipe.kits, today);
    let match: { item: Item; ingredient: string } | undefined;
    for (const ingredient of recipe.ingredients) {
      if (kitOnHand && ingredient.qualifier === KIT_QUALIFIER) continue;
      const base = baseFood(ingredient.name);
      const item = base && earliest.get(base);
      if (item && (!match || item.daysLeft! < match.item.daysLeft!)) match = { item, ingredient: ingredient.name };
    }
    if (match) matches.push({ recipe: { id: recipe.id, name: recipe.name }, ...match });
  }
  return matches.sort((a, b) => a.item.daysLeft! - b.item.daysLeft! || a.recipe.name.localeCompare(b.recipe.name, 'en', { sensitivity: 'base' })).slice(0, 5);
}
