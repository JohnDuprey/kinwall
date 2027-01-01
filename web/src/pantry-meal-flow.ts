import { canChangeItem } from './listSections.ts'
import type { MealPantryFood } from './meal-types.ts'

type FoodAccess = Pick<MealPantryFood, 'memberId' | 'listMemberIds'> & { occasion?: boolean; plannedFor?: string }

export const canActOnPantryFood = (food: FoodAccess, kid: string | null) =>
  food.listMemberIds !== undefined && canChangeItem({ memberId: food.memberId ?? null },
    { memberIds: food.occasion ? [] : food.listMemberIds }, kid)

export const canPlanPantryFood = (food: FoodAccess, admin: boolean) =>
  admin && food.listMemberIds !== undefined && !food.occasion && !food.plannedFor

export function pantryLinkEdit(remaining: MealPantryFood[], existing?: MealPantryFood[]) {
  if (!existing) return remaining.length ? { pantryItemIds: remaining.map(i => i.id) } : {}
  const keep = new Set(remaining.map(i => i.id))
  const removed = existing.filter(i => !keep.has(i.id))
  return removed.length ? { removePantryItemIds: removed.map(i => i.id) } : {}
}

export const reviewedPantryFood = (items: MealPantryFood[], kid: string | null, picked?: Set<string>) =>
  items.filter(i => (!picked || picked.has(i.id)) && canActOnPantryFood(i, kid))
