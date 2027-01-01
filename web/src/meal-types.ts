// JSON shapes mirror the meal API. Dates are household calendar dates, never week ids.
export type MealSlot = 'breakfast' | 'brunch' | 'lunch' | 'dinner' | 'snack'
export type MealKind = 'recipe' | 'freeform' | 'dining_out'
export type MealStatus = 'planned' | 'prepared'
export interface IngredientInput {
  name: string
  quantity: number | null
  unit: string | null
  preparation: string | null
  qualifier: string | null
  category: string | null
  sort: number
  basicId?: string | null // the basic this line is made from (a recipe with kind 'basic')
}
export interface RecipeIngredient extends IngredientInput { id: string; normalizedName: string; scalable: boolean /* amount scales with servings */; basicName?: string | null }
/** meal: a main dish (the default); side and dessert: plannable recipes; basic: a component used inside other recipes (seasoning blend, sauce, dough). */
export type RecipeKind = 'meal' | 'side' | 'dessert' | 'basic'
/** A structured recipe step; imageUrl is shown through api.recipeStepImageUrl, never loaded directly. */
export interface StepTimer { name: string | null; minutes: number }
/** A structured recipe step; imageUrl is shown through api.recipeStepImageUrl, never loaded directly.
 * title and timers are optional: steps saved before them (and plain-text steps) have neither. */
export interface RecipeStep { text: string; bullets: string[]; imageUrl?: string | null; title?: string | null; timers?: StepTimer[] }
export interface RecipeTag { id: string; name: string }
/** One of the family's own recipe types ("Breakfast"); a recipe with one is stored as a side, never a main dish. */
export interface RecipeType { id: string; name: string }
export type ReadyKind = 'kit' | 'prepped' | 'frozen'
export interface MealKit { id: string; kind?: ReadyKind; title?: string | null; provider: string; receivedOn: string; cookBy: string; quantity: number; servings?: number | null; left: number }
export interface MealKitDetail extends MealKit { recipeId: string | null; recipeName: string; imageUrl: string | null }
export interface ReadyInput { kind: ReadyKind; recipeId?: string; title?: string; receivedOn: string; quantity: number; servings?: number | null; cookBy?: string | null; provider?: string }
export interface RecipeInput {
  tagIds?: string[]
  name: string
  description: string | null
  instructions: string | null
  steps?: RecipeStep[] | null // when set, what the view shows; instructions then mirrors them as text
  preparationNotes: string | null
  sourceUrl: string | null
  imageUrl?: string | null // shown through api.recipeImageUrl, never loaded directly
  defaultServings: number
  prepMinutes?: number | null
  totalMinutes?: number | null
  archived: boolean
  ingredients: IngredientInput[]
  kind?: RecipeKind
  customTypeId?: string | null // one of the family's own types; null clears it, a kind alone replaces it
  makes?: string | null // how much it makes, e.g. "about ½ cup" (basics)
}
export interface RecipeRating { average: number | null; count: number; byMember: Record<string, number> /* member id -> 1-5 stars */ }
/** A recipe's public link (/r/{token}); parents' devices only. */
/** A recipe's link: `public` opens it for anyone, else only for people signed in to the family;
 * `readable` makes it the recipe's name, else the hard-to-guess code. */
export interface RecipeShare { url: string; createdAt: string; public: boolean; readable: boolean }
export interface Recipe extends Omit<RecipeInput, 'ingredients' | 'tagIds' | 'customTypeId'> {
  customType?: RecipeType | null
  kits?: MealKit[]
  tags?: RecipeTag[]
  id: string
  ingredients: RecipeIngredient[]
  rating?: RecipeRating
  cookedCount?: number
  lastCookedDate?: string | null
  favoritedBy?: string[] // member ids who hearted it
  share?: RecipeShare | null
  createdAt: string
  updatedAt: string
}
/** What POST /api/recipes/import-url and /parse-text read, before anything is saved. */
export interface RecipePreview {
  recipeCategory?: string[]; keywords?: string[]; cuisine?: string[]
  name: string; description: string | null; imageUrl: string | null; sourceUrl: string | null
  servings: number | null; prepMinutes: number | null; totalMinutes: number | null
  // qualifier, preparation and category come only from a Kinwall share link; import those whole.
  ingredients: { text: string; name: string; quantity: number | null; unit: string | null; qualifier?: string | null; preparation?: string | null; category?: string | null; basic?: string | null }[]
  steps: RecipeStep[]
  kind?: RecipeKind; makes?: string | null // type detected from the page; makes from a Kinwall share link
  customTypeId?: string | null // a page already saved: that recipe's own type
}
// updates: the recipe already imported from this address, which saving replaces.
// photo: the page's photo as a data: image, when asked for (previewRecipeUrl) and it could be fetched.
export interface RecipePreviewResult { recipe: RecipePreview; warnings: string[]; updates?: { id: string; name: string }; photo?: string }
/** POST /api/recipes/import: upserts by source + externalId (a web recipe is keyed by its address). */
export interface RecipeImport {
  kit?: { receivedOn: string; quantity?: number; servings?: number; provider?: string }
  tagIds?: string[]
  source: string; externalId: string; name: string; description?: string | null; sourceUrl?: string | null; imageUrl?: string
  servings?: number; prepMinutes?: number | null; totalMinutes?: number | null; kind?: RecipeKind; customTypeId?: string | null; makes?: string | null; ingredients: (string | RecipePreview['ingredients'][number])[]; steps?: RecipeStep[]
}
export interface RecipeSnapshot { name: string; defaultServings: number; prepMinutes?: number | null; totalMinutes?: number | null; ingredients: RecipeIngredient[] }
export interface MealPantryFood {
  id: string; listId: string; title: string; quantity: string | null; useBy: string | null
  memberId?: string | null; listMemberIds?: string[]
}
export interface MealPantryReview { id: string; items: MealPantryFood[] }
export interface MealInput {
  pantryItemIds?: string[]

  readyId?: string | null
  prepOn?: string | null
  date: string
  slot: MealSlot
  title: string
  mealKind: MealKind
  recipeId: string | null
  servings: number
  assigneeMemberId?: string | null // the first cook (older servers know only this one)
  cookIds?: string[] // who's cooking (older servers leave it out)
  eaterIds: string[] // who's eating
  notes: string | null
  plannedTime: string | null
  status: MealStatus
  sourceUrl: string | null
  restaurantId?: string | null // dining out: the restaurant from the binder
  orderType?: OrderType | null
}
/** Order nights: how, and each person's order (the name travels with it, so menu edits never change it). */
export type OrderType = 'dine_in' | 'pickup' | 'delivery'
export interface OrderItem { menuItemId: string | null; name: string; qty: number; note: string | null }
export interface MealOrder { memberId: string; items: OrderItem[]; note: string | null; updatedAt: string }
export interface Meal extends MealInput {
  pantryItems?: MealPantryFood[]
  pantryReview?: MealPantryReview
  id: string
  recipeSnapshot: RecipeSnapshot | null
  calendarEventId: string | null
  recipePhoto?: boolean // its recipe has a photo (server meals.ts)
  calendarEventStart?: 'meal' | 'cooking' | null // set when Kinwall created the event (it follows the meal); null = an event you linked
  orders?: MealOrder[] // dining out (older servers leave it out)
  createdAt: string
  updatedAt: string
}
export interface ProjectionSource {
  sourceRef: string
  mealId: string
  date: string
  slot: MealSlot
  title: string
  recipeName: string
  quantity: number | null
  unit: string | null
  qualifier: string | null
  preparation: string | null
  scalable: boolean
  servings: number
  defaultServings: number
  applied: boolean
  changedSinceApplied: boolean
  basicName?: string | null // one of a basic's own ingredients: that basic
}
export interface ProjectionItem {
  key: string
  name: string
  normalizedName: string
  quantity: number | null
  unit: string | null
  qualifier: string | null
  category: string | null
  scalable: boolean
  sources: ProjectionSource[]
  matches: { id: string; title: string; quantity: string | null; done: boolean }[]
  applied: boolean
  partiallyApplied: boolean
  changedSinceApplied: boolean
  basicId?: string | null // made from this basic: ask whether it's made already
  basicName?: string | null
}
/** For lines made from a basic, by basic id: made already (skip it), or add its own ingredients. */
export type BasicChoices = Record<string, 'made' | 'ingredients'>
/** Qualifier the server gives imported meal-kit ingredients that ship in the box (server/src/meal-schemas.ts). */
export const KIT_QUALIFIER = 'in the kit'
export interface ShoppingProjection { from: string; to: string; listId: string | null; items: ProjectionItem[] }
/** The restaurant binder (Meals → Restaurants). Prices are in cents, shown but never totaled. */
export interface MenuItem { id: string; section: string | null; name: string; description: string | null; priceCents: number | null; favorite: boolean /* the family's star */; sort: number }
export type MenuItemInput = Omit<MenuItem, 'id' | 'sort'> & { id?: string } // an id keeps the item (its star and past orders)
export interface RestaurantInput {
  name: string; cuisine: string | null; phone: string | null; address: string | null
  website: string | null; orderUrl: string | null; menuUrl: string | null; notes: string | null; archived: boolean
  menu: MenuItemInput[] // sending it replaces the menu
}
export interface Restaurant extends Omit<RestaurantInput, 'menu'> {
  id: string; menu: MenuItem[]; createdAt: string; updatedAt: string
  lastOrders?: { memberId: string; mealId: string; date: string; items: OrderItem[] }[] // each person's latest, from a night already ordered: their usual
  upcoming?: { mealId: string; date: string; slot: MealSlot; plannedTime: string | null; orderType: OrderType | null; status: MealStatus; eaterIds: string[]; orderCount: number }[]
}
export type ParsedMenuItem = Pick<MenuItem, 'section' | 'name' | 'priceCents' | 'description'>
