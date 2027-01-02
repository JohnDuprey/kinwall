/** An ingredient included in a meal-kit box. */
export const KIT_QUALIFIER = 'in the kit';

export function hasArrivedRecipeKit(kits: readonly { kind?: string; left: number; receivedOn: string }[] | undefined, today: string) {
  return kits?.some(kit => (kit.kind ?? 'kit') === 'kit' && kit.left > 0 && kit.receivedOn <= today);
}

/** Explicit links use their own item first. Other cooked recipes use the oldest arrived item. */
export function kitBalances<T extends { id: string; received_on: string; quantity: number; done: number; servings?: number | null; recipe_id?: string | null; kind?: string; cook_by?: string | null }>(kits: T[], meals: { date: string; status: string; servings?: number | null; meal_kind?: string; recipe_id?: string | null; ready_id?: string | null }[], days = 7) {
  const balances = [...kits].sort((a, b) => a.received_on.localeCompare(b.received_on) || a.id.localeCompare(b.id))
    .map(k => ({ ...k, cookBy: k.cook_by ?? new Date(Date.parse(k.received_on) + (k.kind === 'prepped' ? 4 : k.kind === 'frozen' ? 90 : days) * 86400000).toISOString().slice(0, 10), left: Math.max(0, k.quantity - k.done) }));
  const cooked = [...meals].filter(m => m.status === 'prepared' && m.meal_kind !== 'dining_out').sort((a, b) => a.date.localeCompare(b.date));
  // Reserve linked units before recipe fallback, including when another meal was eaten earlier.
  for (const meal of [...cooked.filter(m => m.ready_id), ...cooked.filter(m => !m.ready_id)]) {
    const kit = meal.ready_id ? balances.find(k => k.id === meal.ready_id)
      : balances.find(k => k.left > 0 && k.received_on <= meal.date && (k.recipe_id === undefined || !!meal.recipe_id && k.recipe_id === meal.recipe_id));
    if (!kit) continue;
    if (!meal.servings || !kit.servings) {
      kit.left = Math.max(0, kit.left - 1);
      continue;
    }
    let remaining = meal.servings;
    // A linked item has priority; extra servings come from arrived boxes of the same recipe.
    const stock = [kit, ...balances.filter(k => k !== kit && kit.recipe_id && k.recipe_id === kit.recipe_id && (k.kind ?? 'kit') === (kit.kind ?? 'kit') && k.received_on <= meal.date)];
    for (const item of stock) {
      if (remaining <= 0) break;
      const units = Math.min(item.left, item.servings ? Math.max(1, Math.ceil(remaining / item.servings)) : 1);
      item.left -= units;
      // Unknown-sized stock keeps the historical one-unit behavior.
      remaining = item.servings ? remaining - units * item.servings : units ? 0 : remaining;
    }
  }
  return balances;
}
