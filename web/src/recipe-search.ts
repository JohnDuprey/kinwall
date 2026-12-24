// Finding a recipe: the Recipe library's search box and the meal sheet's recipe picker.
export type Searchable = { kits?: { receivedOn: string; cookBy: string; left: number }[]; id: string; name: string; description?: string | null; archived?: boolean; kind?: 'meal' | 'side' | 'dessert' | 'basic'; ingredients?: { name: string }[]; favoritedBy?: string[]; createdAt?: string; cookedCount?: number; lastCookedDate?: string | null; rating?: { average: number | null; count: number }; tags?: { id: string; name?: string }[]; preparationNotes?: string | null }

/** Name, description, an ingredient, a tag or the notes contain the text (any case); blank matches every recipe. */
export function recipeMatches(recipe: Searchable, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || [recipe.name, recipe.description, ...(recipe.ingredients ?? []).map(i => i.name), ...(recipe.tags ?? []).map(tag => tag.name), recipe.preparationNotes]
    .filter(Boolean).join('\n').toLocaleLowerCase().includes(needle)
}

/** Names to finish what's typed in the library's search: names that start with it, then a word that
 * starts with it, then any name containing it; archived recipes left out. */
export function recipeSuggestions<R extends Searchable>(recipes: R[], query: string, limit = 6): R[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return []
  const rank = (name: string) => name.startsWith(needle) ? 0 : name.split(/[\s,(&/-]+/).some(word => word.startsWith(needle)) ? 1 : name.includes(needle) ? 2 : 3
  return recipes.filter(r => !r.archived).map(r => ({ r, rank: rank(r.name.toLocaleLowerCase()) })).filter(x => x.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.r.name.localeCompare(b.r.name)).slice(0, limit).map(x => x.r)
}

export type RecipeSort = 'suggested' | 'name' | 'favorites' | 'rating' | 'newest' | 'oldest' | 'most-cooked' | 'last-cooked'
export type CookedFilter = 'all' | 'cooked' | 'never'
export type RecipeBrowse = { query?: string; sort?: RecipeSort; cooked?: CookedFilter; suggestedIds?: Set<string>; tagIds?: string[] }

/** Shared by the library, meal chooser and poll picker. History covers marked-cooked meals only. */
export function browseRecipes<R extends Searchable>(recipes: R[], { query = '', sort = 'name', cooked = 'all', suggestedIds, tagIds = [] }: RecipeBrowse = {}): R[] {
  return recipes.filter(r => tagIds.every(id => r.tags?.some(tag => tag.id === id)) && recipeMatches(r, query) && (cooked === 'all' || (cooked === 'cooked' ? (r.cookedCount ?? 0) > 0 : !(r.cookedCount ?? 0))))
    .sort((a, b) => {
      let order = 0
      if (sort === 'suggested') order = Number(suggestedIds?.has(b.id) ?? false) - Number(suggestedIds?.has(a.id) ?? false)
      if (sort === 'favorites') order = Number(!!b.favoritedBy?.length) - Number(!!a.favoritedBy?.length)
      if (sort === 'rating') order = (b.rating?.average ?? 0) - (a.rating?.average ?? 0) || (b.rating?.count ?? 0) - (a.rating?.count ?? 0)
      if (sort === 'newest' || sort === 'oldest') order = (a.createdAt ?? '').localeCompare(b.createdAt ?? '') * (sort === 'newest' ? -1 : 1)
      if (sort === 'most-cooked') order = (b.cookedCount ?? 0) - (a.cookedCount ?? 0)
      if (sort === 'last-cooked') order = (b.lastCookedDate ?? '').localeCompare(a.lastCookedDate ?? '')
      return order || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)
    })
}

export function availableRecipeTagIds(selected: string[], tags: { id: string }[]): string[] {
  const available = new Set(tags.map(tag => tag.id))
  const next = selected.filter(id => available.has(id))
  return next.length === selected.length ? selected : next
}

/** Archived recipes and basics stay out unless already chosen or explicitly requested. */
export function pickerRecipes<R extends Searchable>(recipes: R[], query: string, currentId?: string | null, basics = false, options: RecipeBrowse = {}): R[] {
  return browseRecipes(recipes.filter(r => (!r.archived && (basics || r.kind !== 'basic')) || r.id === currentId), { sort: 'favorites', ...options, query }).sort((a, b) => {
    const ka = a.kits?.find(k => k.left > 0), kb = b.kits?.find(k => k.left > 0)
    return ka && kb ? ka.receivedOn.localeCompare(kb.receivedOn) : Number(!!kb) - Number(!!ka)
  })
}

// Words an ingredient line adds to a basic's name without meaning another thing ("Taco seasoning blend").
const FILLER = new Set(['blend', 'mix', 'homemade'])
/** A name as basics match it: any case, punctuation and spacing, without filler words (the server's
 * rule, server/src/meals.ts basicKey, which links imported recipes the same way). */
export function basicKey(name: string): string {
  const words = name.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const kept = words.filter(w => !FILLER.has(w))
  return (kept.length ? kept : words).join(' ')
}
/** The one basic an ingredient's name matches, or null when none or several do (never `selfId`). */
export function matchBasic<B extends { id: string; name: string }>(name: string, basics: B[], selfId?: string): B | null {
  const key = basicKey(name)
  const found = key ? basics.filter(b => b.id !== selfId && basicKey(b.name) === key) : []
  return found.length === 1 ? found[0] : null
}

/** Suggestions offer main dishes only; older recipes have no explicit kind. */
export const mainDish = (recipe: { kind?: string }) => (recipe.kind ?? 'meal') === 'meal'

/** A recipe's type as the pickers hold it: a built-in kind, or one of the family's own types. */
export type TypeChoice = { kind: 'meal' | 'side' | 'dessert' | 'basic'; customTypeId: string | null }
const TYPE_PREFIX = 'type:'
/** One string per type for a pick list: the kind, or "type:<id>" for the family's own. */
export const typeValue = ({ kind, customTypeId }: TypeChoice) => customTypeId ? TYPE_PREFIX + customTypeId : kind
export const typeChoice = (value: string): TypeChoice => value.startsWith(TYPE_PREFIX)
  ? { kind: 'side', customTypeId: value.slice(TYPE_PREFIX.length) } : { kind: value as TypeChoice['kind'], customTypeId: null }
/** Does a recipe have this type? A family type is its own; a kind matches only recipes without one. */
export const hasType = (recipe: { kind?: TypeChoice['kind']; customType?: { id: string } | null }, value: string) =>
  value.startsWith(TYPE_PREFIX) ? recipe.customType?.id === value.slice(TYPE_PREFIX.length) : !recipe.customType && (recipe.kind ?? 'meal') === value
