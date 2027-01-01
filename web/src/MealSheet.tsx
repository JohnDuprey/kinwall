import { useEffect, useId, useState } from 'react'
import { Switch } from './a11y.tsx'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import Sheet from './Sheet.tsx'
import { BookIcon, CalendarIcon, CheckIcon, ChevronRight } from './icons.tsx'
import { SourceLink } from './RecipeSheet.tsx'
import RecipePhoto from './RecipePhoto.tsx'
import { todayKeyInTz } from './date.ts'
import { formatTime } from './timeFormat.ts'
import MealCalendarSheet from './MealCalendarSheet.tsx'
import MealPlanFacts from './MealPlanFacts.tsx'
import { MemberPicker } from './MemberPicker.tsx'
import type { Member } from './types.ts'
import { t, tm } from './i18n.ts'
import { MEAL_SLOTS, mealCooks, SLOT_LABEL, SLOT_WORD, isOrderNight, mealDayLabel, minutesLabel, recipeTime, recipeTypeLabel, servingsLabel, startBy, statusLabel, swapCandidates, swapWindow } from './meal-date.ts'
import RecipeSelector from './RecipeSelector.tsx'
import { mainDish } from './recipe-search.ts'
import type { Meal, MealInput, MealKind, MealPantryFood, MealSlot, MealStatus, OrderType, Recipe, Restaurant } from './meal-types.ts'
import type { Me } from './types.ts'
import PickField, { Choose } from './PickField.tsx'
import { pickSummary } from './pick.ts'
import { OrderSheet, OrderSummary, useMealRestaurant } from './Orders.tsx'
import { ORDER_TYPE_LABEL } from './orders.ts'
import { Face } from './Face'
import { PantryFoodLabel, PantryReview } from './PantryReview.tsx'
import { pantryLinkEdit, reviewedPantryFood } from './pantry-meal-flow.ts'
import { everyoneWord } from './family.ts'

/** Where a new meal starts. recipe, restaurant or title (a poll's winner: Polls.tsx) also prefill an existing meal. */
export type MealDraft = { date: string; slot: MealSlot; recipe?: Recipe; restaurant?: Restaurant; title?: string; readyId?: string; pantryItems?: MealPantryFood[] }

/** Small overlapping avatars of who's eating (planner card, Board, meal sheet). */
export function EaterAvatars({ ids, members, label }: { ids: string[]; members: Member[]; label?: string }) {
  const eaters = members.filter(m => ids.includes(m.id))
  if (!eaters.length) return null
  return <span className="meal-eaters" role="img" aria-label={`${label ?? t('Eating')}: ${eaters.map(m => m.name).join(', ')}`}>
    {eaters.map(m => <Face key={m.id} m={m} />)}
  </span>
}

export default function MealSheet({ meal, initial, recipes, admin, owner, me = null, startOrders = false, onClose, onSaved, onRecipe, onChanged }: {
  meal: Meal | null; initial: MealDraft; recipes: Recipe[]; admin: boolean; owner?: string | null
  me?: Me | null; startOrders?: boolean // a link from "Ask for orders" opens the order sheet over it
  onClose: () => void; onSaved: (saved?: Meal) => void; onRecipe: (recipe: Recipe) => void; onChanged?: () => void // onChanged: orders changed (the sheet stays open)
}) {
  const { members, settings, toast, parentDevice, meMemberId, reloadCore } = useApp()
  const kid = parentDevice ? null : meMemberId
  const [removedFood, setRemovedFood] = useState<string[]>([])
  const [reviewMeal, setReviewMeal] = useState<Meal | null>(null)
  const pantryEnabled = settings.features.lists && settings.features.meals
  const dialog = useDialog()
  const formId = useId()
  const [draft, setDraft] = useState<MealInput>(() => ({
    readyId: meal?.readyId ?? initial.readyId ?? null, prepOn: meal?.prepOn ?? null,
    date: meal?.date ?? initial.date, slot: meal?.slot ?? initial.slot, title: meal?.title ?? initial.recipe?.name ?? initial.restaurant?.name ?? '',
    mealKind: meal?.mealKind ?? (initial.recipe ? 'recipe' : initial.restaurant ? 'dining_out' : 'freeform'), recipeId: meal?.recipeId ?? initial.recipe?.id ?? null,
    restaurantId: meal?.restaurantId ?? initial.restaurant?.id ?? null, orderType: meal?.orderType ?? (initial.restaurant ? 'pickup' : null),
    servings: meal?.servings ?? initial.recipe?.defaultServings ?? 4, cookIds: meal ? mealCooks(meal) : [], eaterIds: meal?.eaterIds ?? [],
    notes: meal?.notes ?? null, plannedTime: meal?.plannedTime ?? null, status: meal?.status ?? 'planned', sourceUrl: meal?.sourceUrl ?? null,
    ...(initial.recipe ? { title: initial.recipe.name, mealKind: 'recipe' as const, recipeId: initial.recipe.id, restaurantId: null }
      : initial.restaurant ? { title: initial.restaurant.name, mealKind: 'dining_out' as const, recipeId: null, restaurantId: initial.restaurant.id, orderType: meal?.orderType ?? 'pickup' as const }
      : initial.title ? { title: initial.title, mealKind: meal?.mealKind === 'dining_out' ? 'dining_out' as const : 'freeform' as const, recipeId: null, restaurantId: null } : {}),
  }))
  // A new meal starts by choosing what it is: a recipe from the library first, or something else.
  const [choosing, setChoosing] = useState(!meal && admin && !initial.recipe && !initial.restaurant && !initial.title)
  const [refreshRecipe, setRefreshRecipe] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [swapping, setSwapping] = useState(false)
  const [linkedMeal, setLinkedMeal] = useState(meal)
  const [ordering, setOrdering] = useState(false)
  // After the meal's own sheet is up, so the order sheet opens over it (portals stack in mount order).
  useEffect(() => { if (startOrders && meal?.mealKind === 'dining_out') setOrdering(true) }, [startOrders, meal?.mealKind])
  // The binder, for a dining-out night's Restaurant row (parents), and this night's restaurant.
  const [binder, setBinder] = useState<Restaurant[]>(initial.restaurant ? [initial.restaurant] : [])
  useEffect(() => {
    let canceled = false
    if (admin) api.getRestaurants(true).then(all => { if (!canceled) setBinder(all) }).catch(() => {})
    return () => { canceled = true }
  }, [admin])
  const restaurant = useMealRestaurant(linkedMeal)
  const ordersChanged = (saved: Meal) => { setLinkedMeal(saved); setDraft(d => ({ ...d, status: saved.status })); onChanged?.() }
  const assigned = !!meal && !!owner && mealCooks(meal).includes(owner)
  const canUpdate = admin || assigned
  const selectedRecipe = recipes.find(r => r.id === draft.recipeId)
  const snapshot = draft.mealKind === 'recipe'
    ? meal?.mealKind === 'recipe' && draft.recipeId === meal.recipeId && !refreshRecipe ? meal.recipeSnapshot : selectedRecipe
    : null
  // Snapshots saved before recipes had times fall back to the recipe itself.
  const timed = snapshot && 'totalMinutes' in snapshot ? snapshot : selectedRecipe
  const time = draft.mealKind === 'recipe' ? recipeTime(timed) : ''
  const start = startBy(draft.plannedTime, timed?.totalMinutes)
  // A meal whose recipe was deleted keeps its saved copy; the picker offers it back.
  const savedRecipe = meal?.mealKind === 'recipe' && meal.recipeSnapshot && !recipes.some(r => r.id === meal.recipeId) ? { id: meal.recipeId, name: meal.recipeSnapshot.name } : null
  const recipeLabel = selectedRecipe?.name ?? (snapshot ? t('{name} (saved recipe)', { name: snapshot.name }) : t('Choose a recipe'))
  const pick = (recipe: Recipe | null) => {
    setDraft(d => recipe ? { ...d, readyId: null, recipeId: recipe.id, title: recipe.name, servings: recipe.defaultServings } : { ...d, recipeId: meal!.recipeId, title: meal!.recipeSnapshot!.name, servings: meal!.servings })
    setRefreshRecipe(false); setPicking(false)
  }
  const update = <K extends keyof MealInput>(key: K, value: MealInput[K]) => setDraft(d => ({ ...d, [key]: value }))
  const changedFood = meal
    ? draft.mealKind !== meal.mealKind || draft.recipeId !== meal.recipeId || (meal.mealKind === 'freeform' && draft.title.trim() !== meal.title)
    : draft.mealKind !== (initial.recipe ? 'recipe' : 'freeform') || draft.recipeId !== (initial.recipe?.id ?? null)
  const pantryItems = pantryEnabled && !changedFood && draft.mealKind !== 'dining_out'
    ? (meal?.pantryItems ?? initial.pantryItems ?? []).filter(i => !removedFood.includes(i.id)) : []
  const finishSave = (saved: Meal) => { toast(t('Meal saved')); onSaved(saved) }
  const save = async () => {
    if (!canUpdate) return
    if (admin && (!draft.title.trim() || (draft.mealKind === 'recipe' && !snapshot))) { setError(draft.mealKind === 'recipe' && !snapshot ? t('Pick a recipe first.') : t('Give the meal a name first.')); return }
    setBusy(true); setError('')
    try {
      const linkEdit = pantryEnabled && !changedFood ? pantryLinkEdit(pantryItems, meal ? (meal.pantryItems ?? []) : undefined) : {}
      const body = { ...draft, ...linkEdit, title: draft.title.trim(), recipeId: draft.mealKind === 'recipe' ? draft.recipeId : null }
      const statusEdit = { ...(pantryItems.length && meal?.status === 'planned' && draft.status === 'prepared' ? { reviewPantry: true } : {}) }
      const saved = meal ? await api.updateMeal(meal.id, admin ? { ...body, ...statusEdit, ...(refreshRecipe ? { refreshRecipe: true } : {}) }
        : { notes: draft.notes, status: draft.status, ...statusEdit }) : await api.createMeal(body)
      if (!meal && body.pantryItemIds?.length && (saved.pantryItems?.length ?? 0) < body.pantryItemIds.length) {
        toast(t('Meal saved. Some food was no longer available to plan.'), true)
        onSaved(saved)
      } else if (saved.pantryReview && reviewedPantryFood(saved.pantryReview.items, kid).length) {
        setReviewMeal(saved)
      } else finishSave(saved)
    } catch (e) { setError(e instanceof Error ? e.message : t('Could not save meal.')) }
    finally { setBusy(false) }
  }
  const remove = async () => {
    if (!meal || !await dialog.confirm({ title: t('Delete “{title}”?', { title: meal.title }), body: t('Remove this meal from the plan? Items already added to shopping lists stay there.'), confirmLabel: t('Delete'), danger: true })) return
    setBusy(true); setError('')
    try { await api.deleteMeal(meal.id); toast(t('Meal deleted')); onSaved() }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not delete meal.')) }
    finally { setBusy(false) }
  }
  // Swap with a meal from today through the end of this meal's week (the planner's week).
  const swapRange = meal && admin ? swapWindow(meal.date, todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone), settings.weekStart) : null
  const swap = async (other: Meal) => {
    const done = t('Swapped with {day}’s {meal}', { day: mealDayLabel(other.date, { weekday: 'long' }), meal: tm(SLOT_WORD[other.slot]) })
    setSwapping(false); setBusy(true); setError('')
    try { await api.swapMeal(meal!.id, other.id); toast(done); onSaved() }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not swap meals.')) }
    finally { setBusy(false) }
  }
  const close = () => { if (!busy) onClose() }
  const showOrders = linkedMeal?.mealKind === 'dining_out' && !isOrderNight(linkedMeal)
  const pantryField = pantryItems.length > 0 && <section className="field" aria-label={t('Food from the pantry')}>
    <h3 className="meal-pantry-heading">{t('Food from the pantry')}</h3>
    <ul className="meal-pantry-food">
      {pantryItems.map(item => <li key={item.id}>
        <PantryFoodLabel item={item} />
        {admin && <button type="button" className="btn btn-secondary" disabled={busy}
          aria-label={t('Remove {item} from the meal', { item: item.title })}
          onClick={() => setRemovedFood(removed => [...removed, item.id])}>{t('Remove')}</button>}
      </li>)}
    </ul>
  </section>
  return <Sheet title={meal ? admin ? t('Edit meal') : meal.title : t('Plan a meal')} onClose={close} dismissable={!busy} dirty={canUpdate ? (removedFood.length > 0 || 'auto') : false} actions={!choosing && canUpdate ? <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>{busy ? t('Saving…') : meal ? t('Save') : t('Add meal')}</button> : undefined}>
    {choosing ? <MealChooser recipes={recipes} slot={draft.slot} date={draft.date}
      onRecipe={recipe => { setDraft(d => ({ ...d, mealKind: 'recipe', recipeId: recipe.id, title: recipe.name, servings: recipe.defaultServings })); setChoosing(false) }}
      onOther={(kind, title) => { setDraft(d => ({ ...d, mealKind: kind, recipeId: null, title })); setChoosing(false) }} /> :
    <form id={formId} onSubmit={e => { e.preventDefault(); void save() }}>
      <MealPlanFacts meal={draft} recipe={selectedRecipe} />
      {/* An order night's orders have their own view (Orders.tsx OrderNightSheet); eating out somewhere else keeps them here, on top. */}
      {/* How as picked here, so switching to or from Eating there shows straight away. */}
      {showOrders && <OrderSummary meal={admin ? { ...linkedMeal, orderType: draft.orderType ?? null } : linkedMeal} restaurant={restaurant} me={me} onChanged={ordersChanged} onOrder={() => setOrdering(true)} />}
      {admin ? <fieldset className="meal-fieldset" disabled={busy}>
        <div className="field"><label htmlFor={`${formId}-kind`}>{t('What are we eating?')}</label><Choose hideLabel label={t('What are we eating?')} id={`${formId}-kind`} value={draft.mealKind} onChange={next => setDraft(d => ({ ...d, mealKind: next as MealKind, readyId: null, ...(next === 'dining_out' ? { prepOn: null } : {}) }))}
          options={[
            { value: 'recipe', label: t('A recipe') },
            { value: 'freeform', label: t('Something else') },
            { value: 'dining_out', label: t('Eating out') },
          ]} /></div>
        {draft.mealKind === 'recipe' && <div className="field"><label htmlFor={`${formId}-recipe`}>{t('Recipe')}</label>
          <button id={`${formId}-recipe`} type="button" className="sheet-link" aria-haspopup="dialog" aria-label={t('Recipe: {name}', { name: recipeLabel })} onClick={() => setPicking(true)}>
            {selectedRecipe?.imageUrl && <RecipePhoto id={selectedRecipe.id} className="recipe-pick-thumb" />}
            <span>{recipeLabel}</span><ChevronRight />
          </button>
          {!recipes.some(r => !r.archived) && !snapshot && <p className="field-hint">{t('Create a recipe in the Recipe library first.')}</p>}
        </div>}
        {admin && draft.status === 'planned' && draft.mealKind !== 'dining_out' && <div className="field"><Switch label={t('Prep ahead')} checked={!!draft.prepOn} onChange={checked => update('prepOn', checked ? new Date(Date.parse(draft.date) - 86400000).toISOString().slice(0, 10) : null)} />{draft.prepOn && <div className="field"><label htmlFor={`${formId}-prep`}>{t('Prep on')}</label><input id={`${formId}-prep`} type="date" required max={new Date(Date.parse(draft.date) - 86400000).toISOString().slice(0, 10)} value={draft.prepOn} onChange={e => update('prepOn', e.target.value || null)} /></div>}</div>}
        {draft.mealKind === 'dining_out' && <>
          <div className="field"><label htmlFor={`${formId}-restaurant`}>{t('Restaurant')}</label>
            <PickField id={`${formId}-restaurant`} label={t('Restaurant')} title={t('Choose a restaurant')} placeholder={t('Restaurant name')}
              options={[{ value: '', label: t('Somewhere else'), detail: t('Not in the binder') }, ...binder.filter(r => !r.archived || r.id === draft.restaurantId).map(r => ({ value: r.id, label: r.name, detail: r.cuisine ?? undefined }))]}
              value={[draft.restaurantId ?? '']} onChange={v => { const r = binder.find(x => x.id === v[0]); setDraft(d => ({ ...d, restaurantId: r?.id ?? null, title: r ? r.name : d.title, orderType: r ? d.orderType ?? 'pickup' : d.orderType })) }} /></div>
          <div className="field"><label htmlFor={`${formId}-how`}>{t('How')}</label><Choose hideLabel label={t('How')} id={`${formId}-how`} value={draft.orderType ?? ''} onChange={next => update('orderType', (next || null) as OrderType | null)} sheet
            options={[
              { value: '', label: t('Not set') },
              ...Object.entries(ORDER_TYPE_LABEL).map(([k, label]) => ({ value: k, label: tm(label) })),
            ]} /></div>
        </>}
        <div className="field"><label htmlFor={`${formId}-title`}>{draft.mealKind === 'dining_out' ? t('Place or meal name') : t('Meal name')}</label><input id={`${formId}-title`} type="text" required maxLength={200} placeholder={draft.mealKind === 'dining_out' ? t('Eating out, school cafeteria…') : t('What are we eating?')} value={draft.title} onChange={e => update('title', e.target.value)} /></div>
        {pantryField}
        {/* Swapping is the usual edit, so it sits right under what the meal is. */}
        {swapRange && <div className="sheet-links"><button className="sheet-link" type="button" aria-haspopup="dialog" onClick={() => setSwapping(true)}><CalendarIcon /><span>{t('Swap with…')}<small>{t('Trade days with another meal this week')}</small></span><ChevronRight /></button></div>}
        <div className="meal-form-row">
          <div className="field"><label htmlFor={`${formId}-date`}>{t('Date')}</label><input id={`${formId}-date`} type="date" required value={draft.date} onChange={e => update('date', e.target.value)} /></div>
          <div className="field"><label htmlFor={`${formId}-slot`}>{t('Meal')}</label><Choose hideLabel label={t('Meal')} id={`${formId}-slot`} value={draft.slot} onChange={next => update('slot', next as MealSlot)}
            options={MEAL_SLOTS.map(slot => ({ value: slot, label: tm(SLOT_LABEL[slot]) }))} /></div>
        </div>
        <div className="meal-form-row">
          {/* Eating out: who's eating sets how many, and nobody cooks. */}
          {draft.mealKind !== 'dining_out' && <div className="field"><label htmlFor={`${formId}-servings`}>{t('Servings')}</label><input id={`${formId}-servings`} type="number" required min="0.01" max="10000" step="any" value={draft.servings || ''} onChange={e => update('servings', Number(e.target.value))} /></div>}
          <div className="field"><label htmlFor={`${formId}-time`}>{t('Time')}</label><input id={`${formId}-time`} type="time" placeholder={settings.mealTimes[draft.slot]} aria-describedby={`${formId}-time-hint`} value={draft.plannedTime ?? ''} onChange={e => update('plannedTime', e.target.value || null)} />
            {/* A time field can't show a placeholder, so the usual time sits under it. */}
            <p className="field-hint" id={`${formId}-time-hint`}>{draft.plannedTime ? t('Clear it to use the usual time.') : t('Usual {meal} time: {time}', { meal: tm(SLOT_WORD[draft.slot]), time: formatTime(settings.mealTimes[draft.slot]) })}</p></div>
        </div>
        {draft.mealKind !== 'dining_out' && <div className="field"><label htmlFor={`${formId}-assignee`}>{t('Cooking')}</label><PickField id={`${formId}-assignee`} label={t('Cooking')} multiple none={t('Nobody yet')} value={draft.cookIds ?? []} onChange={ids => update('cookIds', ids)}
          options={members.filter(m => m.kind !== 'pet').map(m => ({ value: m.id, label: m.name, lead: <span aria-hidden="true">{m.avatar}</span> }))} /></div>}
        <MemberPicker members={members} selected={draft.eaterIds} label={t('Who’s eating')} noneLabel={everyoneWord(members)} onChange={ids => setDraft(d => ({ ...d, eaterIds: ids, servings: ids.length || d.servings }))} />
        {draft.mealKind === 'dining_out' ? <p className="field-hint meal-eaters-hint">{t('Who’s eating is who gets asked for their order.')}</p>
          : members.length > 0 && draft.servings > 0 && <p className="field-hint meal-eaters-hint">{!draft.eaterIds.length ? (draft.servings === 1 ? t('{servings}: pick who’s eating', { servings: servingsLabel(1) }) : t('{servings}: pick {n} people', { servings: servingsLabel(draft.servings), n: draft.servings })) : draft.eaterIds.length === draft.servings ? t('{n} of {servings}', { n: draft.eaterIds.length, servings: servingsLabel(draft.servings) }) : t('{n} selected for {servings}', { n: draft.eaterIds.length, servings: servingsLabel(draft.servings) })}</p>}
        {draft.mealKind === 'dining_out' && !draft.restaurantId && <div className="field"><label htmlFor={`${formId}-url`}>{t('Website (optional)')}</label><input id={`${formId}-url`} type="url" pattern="https?://.*" maxLength={2000} value={draft.sourceUrl ?? ''} onChange={e => update('sourceUrl', e.target.value || null)} /></div>}
      </fieldset> : <>
        {pantryField}
        <p>{mealDayLabel(draft.date)} · {tm(SLOT_LABEL[draft.slot])}{draft.plannedTime ? ` · ${formatTime(draft.plannedTime)}` : ''}</p>
        <p>{draft.mealKind === 'dining_out' ? [t('Eating out'), draft.orderType && tm(ORDER_TYPE_LABEL[draft.orderType])].filter(Boolean).join(' · ') : `${servingsLabel(draft.servings)} · ${t('Cooking: {who}', { who: pickSummary(members.map(m => ({ value: m.id, label: m.name })), draft.cookIds ?? [], t('nobody yet')) })}`}</p>
        {draft.eaterIds.length > 0 && <p className="meal-eaters-row">{t('Eating')} <EaterAvatars ids={draft.eaterIds} members={members} /></p>}
      </>}
      {snapshot && (time || meal?.recipeSnapshot) && <section aria-label={t('Recipe')}>
        {time && <p className="recipe-time">⏱ {time}{start ? ` · ${t('Start by {time}', { time: formatTime(start) })}` : ''}</p>}
        {meal?.recipeSnapshot && <p className="field-hint">{t('The recipe is saved with this meal, so later recipe edits don’t change it.')}</p>}
        {admin && meal?.recipeSnapshot && selectedRecipe && !selectedRecipe.archived && draft.recipeId === meal.recipeId && <Switch checked={refreshRecipe} onChange={setRefreshRecipe} label={t('Refresh from the current recipe when saving')} disabled={busy} />}
      </section>}
      {draft.mealKind !== 'recipe' && !pantryItems.length && <p className="field-hint">{draft.mealKind === 'dining_out' ? t('Eating out doesn’t add anything to the grocery list.') : t('Only recipes add to the grocery list.')}</p>}
      {canUpdate ? <fieldset className="meal-fieldset meal-spaced" disabled={busy}>
        {/* On an order night the status locks everyone's orders: a grown-up's call (the server says so too). */}
        {(admin || draft.mealKind !== 'dining_out') && !showOrders && (meal || !initial.pantryItems?.length) && <div className="field"><label htmlFor={`${formId}-status`}>{t('Status')}</label><Choose hideLabel label={t('Status')} id={`${formId}-status`} value={draft.status} onChange={next => update('status', next as MealStatus)}
          options={(['planned', 'prepared'] as const).map(status => ({ value: status, label: statusLabel({ status, mealKind: draft.mealKind }) }))} /></div>}
        <div className="field"><label htmlFor={`${formId}-notes`}>{t('Notes')}</label><textarea id={`${formId}-notes`} maxLength={10000} value={draft.notes ?? ''} onChange={e => update('notes', e.target.value || null)} /></div>
      </fieldset> : <><p>{t('Status: {status}', { status: statusLabel(draft) })}</p>{draft.notes && <p className="meal-prose">{draft.notes}</p>}</>}
      {((snapshot && selectedRecipe) || meal?.sourceUrl || linkedMeal?.calendarEventId) && <div className="sheet-links">
        {snapshot && selectedRecipe && <button className="sheet-link" type="button" onClick={() => onRecipe(selectedRecipe)}><BookIcon /><span>{t('Open recipe')}</span><ChevronRight /></button>}
        {meal?.sourceUrl && <SourceLink url={meal.sourceUrl} pdfPath={`api/meals/${encodeURIComponent(meal.id)}/source.pdf`} title={meal.title} label={meal.mealKind === 'dining_out' ? t('Website') : t('Recipe website')} />}
        {linkedMeal?.calendarEventId && <a className="sheet-link" href={`#/calendar?at=${linkedMeal.date}&event=${encodeURIComponent(linkedMeal.calendarEventId)}`}><CalendarIcon /><span>{t('Linked calendar event')}</span><ChevronRight /></a>}
      </div>}
      {admin && linkedMeal && <div className="meal-actions">
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setCalendarOpen(true)}>{linkedMeal.calendarEventId ? t('Manage calendar event') : t('Add to calendar')}</button>
      </div>}
      {admin && !meal && <p className="field-hint">{t('Save this meal to put it on a calendar.')}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
      {meal && admin && <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" disabled={busy} onClick={remove}>{t('Delete meal…')}</button></div>}
    </form>}
    {reviewMeal?.pantryReview && <PantryReview review={reviewMeal.pantryReview} kid={kid}
      onClose={() => setReviewMeal(null)} onGone={() => finishSave(reviewMeal)} onChanged={reloadCore} />}
    {swapping && meal && swapRange && <SwapPicker meal={meal} range={swapRange} recipes={recipes} onPick={other => void swap(other)} onClose={() => setSwapping(false)} />}
    {picking && <RecipePicker recipes={recipes} currentId={draft.recipeId} saved={savedRecipe} onPick={pick} onClose={() => setPicking(false)} />}
    {ordering && linkedMeal && <OrderSheet meal={linkedMeal} restaurant={restaurant} me={me} onClose={() => setOrdering(false)} onSaved={ordersChanged} />}
    {calendarOpen && linkedMeal && <MealCalendarSheet meal={linkedMeal} onClose={() => setCalendarOpen(false)} onLinked={setLinkedMeal} />}
  </Sheet>
}

/** The first step of planning a meal: find a recipe (Enter picks the first match), or plan something
 * else by name, or eating out. */
function MealChooser({ recipes, slot, date, onRecipe, onOther }: {
  recipes: Recipe[]; slot: MealSlot; date: string; onRecipe: (recipe: Recipe) => void; onOther: (kind: 'freeform' | 'dining_out', title: string) => void
}) {
  return <RecipeSelector recipes={recipes} onPick={onRecipe} searchLabel={t('What’s for {meal} on {day}?', { meal: tm(SLOT_WORD[slot]), day: mealDayLabel(date, { weekday: 'long' }) })}
    onEmptyEnter={name => { if (name) onOther('freeform', name) }}
    beforeResults={(query, shown) => <div className="meal-actions meal-choose-other">
      <button type="button" className="btn btn-secondary" onClick={() => onOther('freeform', query.trim())}>{query.trim() && !shown.length ? t('Something else: “{name}”', { name: query.trim() }) : t('Something else')}</button>
      <button type="button" className="btn btn-secondary" onClick={() => onOther('dining_out', '')}>{t('Eating out')}</button>
    </div>}
    emptyMessage={recipes.some(r => !r.archived) ? t('No recipes match. Tap Something else to plan it by name.') : t('No recipes yet. Tap Something else to plan a meal by name.')}
    renderRecipe={r => <button key={r.id} type="button" className="sheet-link" onClick={() => onRecipe(r)}>
      {r.imageUrl ? <RecipePhoto id={r.id} className="recipe-pick-thumb" /> : <BookIcon />}
      <span><span>{r.name}{r.kind && r.kind !== 'meal' && <span className="kit-tag">{recipeTypeLabel(r.kind, r.customType)}</span>}</span>{(!!r.totalMinutes || r.rating?.average != null || !!r.favoritedBy?.length) && <small>{[r.favoritedBy?.length ? `♥ ${t('Favorite')}` : '', r.totalMinutes ? minutesLabel(r.totalMinutes) : '', r.rating?.average != null ? `★ ${r.rating.average}` : ''].filter(Boolean).join(' · ')}</small>}</span>
    </button>} />
}

/** Shared by meal editing and polls; browsing is also shared with the week planner. */
export function RecipePicker({ recipes, currentId, saved, onPick, onClose }: {
  recipes: Recipe[]; currentId: string | null; saved: { id: string | null; name: string } | null
  onPick: (recipe: Recipe | null) => void; onClose: () => void
}) {
  const [basics, setBasics] = useState(false)
  const formId = useId()
  const hasBasics = recipes.some(r => r.kind === 'basic' && !r.archived)
  return <Sheet title={t('Choose a recipe')} onClose={onClose}>
    <RecipeSelector recipes={recipes} currentId={currentId} basics={basics} onPick={onPick}
      extraControls={hasBasics && <div className="field"><label htmlFor={`${formId}-show`}>{t('Show')}</label><Choose hideLabel label={t('Show')} id={`${formId}-show`} value={basics ? 'all' : 'meals'} onChange={next => setBasics(next === 'all')}
        options={[
          { value: 'meals', label: t('Recipes') },
          { value: 'all', label: t('Recipes and basics') },
        ]} /></div>}
      savedRow={saved && <button type="button" className="sheet-link" aria-current={currentId === saved.id || undefined} onClick={() => onPick(null)}><BookIcon /><span>{t('{name} (saved recipe)', { name: saved.name })}<small>{t('Kept with this meal')}</small></span>{currentId === saved.id && <CheckIcon className="pick-check" />}</button>}
      renderRecipe={r => <button key={r.id} type="button" className="sheet-link" aria-current={r.id === currentId || undefined} onClick={() => onPick(r)}>
        {r.imageUrl ? <RecipePhoto id={r.id} className="recipe-pick-thumb" /> : <BookIcon />}
        <span><span>{r.name}{r.archived ? ` ${t('(archived)')}` : ''}{r.kind && r.kind !== 'meal' && <span className="kit-tag">{recipeTypeLabel(r.kind, r.customType)}</span>}</span>{(!!r.totalMinutes || r.rating?.average != null || !!r.favoritedBy?.length) && <small>{[r.favoritedBy?.length ? `♥ ${t('Favorite')}` : '', r.totalMinutes ? minutesLabel(r.totalMinutes) : '', r.rating?.average != null ? `★ ${r.rating.average}` : ''].filter(Boolean).join(' · ')}</small>}</span>
      {r.id === currentId && <CheckIcon className="pick-check" />}
      </button>} />
  </Sheet>
}

/** Another planned meal from today through the end of this meal's week; picking one trades their day and slot. */
function SwapPicker({ meal, range, recipes, onPick, onClose }: {
  meal: Meal; range: { from: string; to: string }; recipes: Recipe[]; onPick: (other: Meal) => void; onClose: () => void
}) {
  const [meals, setMeals] = useState<Meal[] | null>(null)
  const [error, setError] = useState('')
  const shown = meals?.filter(m => {
    const recipe = recipes.find(r => r.id === m.recipeId)
    return !recipe || mainDish(recipe)
  }).sort((a, b) => {
    const ka = recipes.find(r => r.id === a.recipeId)?.kits?.[0], kb = recipes.find(r => r.id === b.recipeId)?.kits?.[0]
    return ka && kb ? ka.receivedOn.localeCompare(kb.receivedOn) : Number(!!kb) - Number(!!ka)
  }) ?? null
  useEffect(() => {
    let canceled = false
    api.getMeals(range.from, range.to).then(all => { if (!canceled) setMeals(swapCandidates(all, meal.id)) }).catch(e => { if (!canceled) setError(e instanceof Error ? e.message : t('Could not load meals.')) })
    return () => { canceled = true }
  }, [meal.id, range.from, range.to])
  return <Sheet title={t('Swap “{title}” with…', { title: meal.title })} onClose={onClose}>
    {error ? <p className="field-error" role="alert">{error}</p> : !shown ? <p role="status">{t('Loading meals…')}</p> : !shown.length ? <p className="state-card">{t('No other meals planned for the rest of this week.')}</p> :
      <div className="sheet-links">{shown.map(m => {
        const recipe = recipes.find(r => r.id === m.recipeId)
        return <button key={m.id} type="button" className="sheet-link" onClick={() => onPick(m)}>
          {recipe?.imageUrl ? <RecipePhoto id={recipe.id} className="recipe-pick-thumb" /> : <CalendarIcon />}
          <span>{m.title}<small>{mealDayLabel(m.date, { weekday: 'long' })} · {tm(SLOT_LABEL[m.slot])}</small></span>
        </button>
      })}</div>}
  </Sheet>
}
