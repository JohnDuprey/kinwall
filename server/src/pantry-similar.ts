import { hasArrivedRecipeKit, KIT_QUALIFIER } from './kit-balances.ts';

// Match complete names after dropping a few leading prep words. Unknown words stay, so a dish,
// a mixed pack, or an ingredient in another language cannot match just because of one shared word.
const BASE_FOODS = new Map<string, string>();
for (const names of [
  ['asparagus', 'asparagus spear', 'asparagus spears'],
  ['carrot', 'carrots', 'baby carrot', 'baby carrots'],
  ['potato', 'potatoes', 'baby potato', 'baby potatoes', 'red potato', 'red potatoes',
    'russet potato', 'russet potatoes', 'yukon gold potato', 'yukon gold potatoes'],
  ['sweet potato', 'sweet potatoes'],
  ['broccoli', 'broccoli floret', 'broccoli florets'],
  ['cauliflower', 'cauliflower floret', 'cauliflower florets'],
  ['green bean', 'green beans'],
  ['parsnip', 'parsnips'],
  ['zucchini', 'zucchinis'],
  ['salmon', 'salmon fillet', 'salmon fillets'],
  ['trout', 'trout fillet', 'trout fillets', 'steelhead trout', 'steelhead trout fillet', 'steelhead trout fillets',
    'rainbow trout', 'rainbow trout fillet', 'rainbow trout fillets'],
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

/** Return up to five recipes outside the exact results, taking one per food per pass in use-by order. */
export function similarRecipes<Item extends IdeaFood>(recipes: readonly IdeaRecipe[], eligible: readonly Item[], exactIds: ReadonlySet<string>, today: string) {
  const earliest = new Map<string, Item>();
  for (const item of eligible) {
    const base = baseFood(item.title);
    if (!base || item.daysLeft === null) continue;
    const current = earliest.get(base);
    if (!current || item.daysLeft < current.daysLeft!) earliest.set(base, item);
  }
  if (!earliest.size) return [];

  type Match = { recipe: { id: string; name: string }; item: Item; ingredient: string };
  const matches = new Map<string, Match[]>();
  for (const recipe of recipes) {
    if (recipe.archived || (recipe.kind ?? 'meal') !== 'meal' || exactIds.has(recipe.id)) continue;
    const kitOnHand = hasArrivedRecipeKit(recipe.kits, today);
    for (const ingredient of recipe.ingredients) {
      if (kitOnHand && ingredient.qualifier === KIT_QUALIFIER) continue;
      const base = baseFood(ingredient.name);
      if (!base) continue;
      const item = earliest.get(base);
      if (!item) continue;
      const match = { recipe: { id: recipe.id, name: recipe.name }, item, ingredient: ingredient.name };
      const group = matches.get(base);
      if (group) group.push(match);
      else matches.set(base, [match]);
    }
  }

  const groups = [...matches].sort(([a, first], [b, second]) =>
    first[0].item.daysLeft! - second[0].item.daysLeft! || a.localeCompare(b, 'en'));
  for (const [, group] of groups) {
    group.sort((a, b) => a.recipe.name.localeCompare(b.recipe.name, 'en', { sensitivity: 'base' })
      || a.recipe.id.localeCompare(b.recipe.id, 'en'));
  }

  const ideas: Match[] = [];
  const used = new Set<string>();
  while (ideas.length < 5) {
    const before = ideas.length;
    for (const [, group] of groups) {
      const match = group.find(({ recipe }) => !used.has(recipe.id));
      if (!match) continue;
      used.add(match.recipe.id);
      ideas.push(match);
      if (ideas.length === 5) return ideas;
    }
    if (ideas.length === before) break;
  }
  return ideas;
}
