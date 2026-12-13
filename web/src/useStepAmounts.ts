import { useContext, useMemo } from 'react'
import { AppContext } from './AppContext.tsx'
import type { RecipeSnapshot, RecipeStep } from './meal-types.ts'
import { stepAmounts, type StepAmounts } from './stepAmounts.ts'

/** Each step's text and bullets with their amounts for `servings` (stepAmounts.ts), while the family has
 * "Show amounts in recipe steps" on; null when it's off, and the steps show as written (StepText.tsx). */
export function useStepAmounts(recipe: Pick<RecipeSnapshot, 'defaultServings' | 'ingredients'>, steps: RecipeStep[], servings: number): StepAmounts[] | null {
  const on = !!useContext(AppContext)?.settings.stepAmounts
  const { ingredients, defaultServings } = recipe
  return useMemo(() => on && defaultServings > 0 ? stepAmounts(steps, ingredients, servings / defaultServings) : null, [on, steps, ingredients, defaultServings, servings])
}
