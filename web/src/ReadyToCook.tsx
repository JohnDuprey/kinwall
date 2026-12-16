// Meals' Ready to cook sheet: meal kits, prepped and frozen meals on hand (and boxes on the way),
// opened from the Week planner's 📦 button.
import { useEffect, useState } from 'react'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { kitArriving, kitIcon, kitLabel, kitPast, kitPlannedFor, kitPlans, kitWhen } from './meal-kits.ts'
import { todayKeyInTz } from './date.ts'
import Sheet from './Sheet.tsx'
import ReadyItemSheet from './ReadyItemSheet.tsx'
import { api } from './api.ts'
import { t, tn } from './i18n.ts'
import type { Meal, MealKitDetail, Recipe } from './meal-types.ts'

export default function ReadyToCook({ items, recipes, admin, reload, onChanged, onOpen, onPlan, onClose }: {
  items: MealKitDetail[]; recipes: Recipe[]; admin: boolean
  reload: number // a change anywhere: refetch the meals planned from these items
  onChanged: () => void // an item added, edited or used up: the page refetches `items`
  onOpen: (recipe: Recipe) => void; onPlan: (item: MealKitDetail) => void; onClose: () => void
}) {
  const { settings, toast, reloadCore } = useApp()
  const dialog = useDialog()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [planned, setPlanned] = useState<Meal[]>([])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<MealKitDetail | null>(null)
  // The meals planned from these items, between the first one's arrival and the last one's date.
  const dates = items.flatMap(k => [k.receivedOn, k.cookBy]).sort()
  const from = dates[0], to = dates.at(-1)
  useEffect(() => {
    let canceled = false
    if (from && to) api.getMeals(from, to).then(meals => { if (!canceled) setPlanned(meals) }).catch(() => {})
    return () => { canceled = true }
  }, [from, to, reload])
  const today = todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  const kits = items.map(kit => ({ recipe: recipes.find(r => r.id === kit.recipeId), kit, arriving: kitArriving(kit, today), ...kitPlans(kit, planned) }))
  const markDone = async (id: string, name: string) => {
    if (!await dialog.confirm({ title: t('Done with “{name}”?', { name }), body: t('Mark the remaining food used or tossed.'), confirmLabel: t('Done') })) return
    setBusy(true); setError('')
    try { await api.markMealKitDone(id); toast(t('Saved: {name}', { name })); reloadCore(); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not save meal kit.')) }
    finally { setBusy(false) }
  }
  return <>
    {/* + Add sits beside the title on tablets and larger, in its own row on phones (ready-add-*). */}
    <Sheet title={t('Ready to cook')} onClose={onClose} className="ready-sheet" headerAction={admin && <button type="button" className="btn btn-secondary ready-add-head" onClick={() => setAdding(true)}>{t('+ Add')}</button>}>
      {admin && <div className="use-it-up-head ready-add-row"><button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>{t('+ Add')}</button></div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      {!kits.length && <p className="field-hint">{t('Nothing ready to cook. Add a meal kit, or food you prepped or froze.')}</p>}
      <ul className="use-it-up-recipes ready-list">{kits.map(({ recipe, kit, arriving, plans, units, allPlanned }) => <li key={kit.id} className={`use-it-up-recipe meal-kit-recipe${arriving ? ' meal-kit-arriving' : ''}`}>
        <button type="button" className="use-it-up-open" disabled={!recipe && !admin} onClick={() => recipe ? (onClose(), onOpen(recipe)) : setEditing(kit)}>
          <strong>{kit.recipeName}</strong>
          <span>{kitIcon(kit)} {kitLabel(kit)}{arriving && <span className="chip chip-static meal-kit-on-the-way">🚚 {t('On the way')}</span>}</span>
          <span>{kitWhen(kit, today)}</span>
          <span>{kit.kind === 'kit' ? tn(kit.left, '{n} kit left', '{n} kits left') : tn(kit.left, '{n} meal left', '{n} meals left')}</span>
          {plans.length > 0 && <span id={`${kit.id}-planned`} className="meal-kit-planned">📅 {kitPlannedFor(plans.map(m => m.date))}{kit.kind === 'kit' && units > 1 && <> · {t('Uses {n} kits', { n: units })}</>}</span>}
          {kitPast(kit, settings.timezone) && <span className="list-overdue">⚠ {t('Past its date')}</span>}
        </button>
        {admin && <div className="meal-kit-actions"><button type="button" className="btn btn-secondary" disabled={allPlanned} aria-describedby={allPlanned ? `${kit.id}-planned` : undefined} onClick={() => { onClose(); onPlan(kit) }}>{t('Plan it')}</button><button type="button" className="btn btn-secondary" onClick={() => setEditing(kit)}>{t('Edit')}</button>{!arriving && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void markDone(kit.id, kit.recipeName)}>{t('Done')}</button>}</div>}
      </li>)}</ul>
    </Sheet>
    {(adding || editing) && <ReadyItemSheet recipes={recipes} item={editing ?? undefined} onClose={() => { setAdding(false); setEditing(null) }} onSaved={() => { setAdding(false); setEditing(null); onChanged() }} />}
  </>
}

/** The Board's Ready to cook chip opens the same sheet; opening a recipe or planning a meal goes on in Meals. */
export function BoardReadyToCook({ admin, onClose }: { admin: boolean; onClose: () => void }) {
  const { refreshTick } = useApp()
  const [items, setItems] = useState<MealKitDetail[] | null>(null)
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let canceled = false
    api.getMealKits().then(list => { if (!canceled) setItems(list) }).catch(() => { if (!canceled) setItems([]) })
    return () => { canceled = true }
  }, [tick, refreshTick])
  useEffect(() => {
    let canceled = false
    api.getRecipes(true).then(list => { if (!canceled) setRecipes(list) }).catch(() => {})
    return () => { canceled = true }
  }, [])
  return items && <ReadyToCook items={items} recipes={recipes} admin={admin} reload={tick + refreshTick} onChanged={() => setTick(n => n + 1)} onClose={onClose}
    onOpen={recipe => { location.hash = `#/meals?recipe=${encodeURIComponent(recipe.id)}` }} onPlan={item => { location.hash = `#/meals?plan=${encodeURIComponent(item.id)}` }} />
}
