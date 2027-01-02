// Meals' "Use it up" strip: food on pantry lists that expires soon, and the family's recipes that use
// it (GET /api/pantry/suggestions). Meal kits on hand are in ReadyToCook.tsx.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { chipsThatFit, stripFood } from './pantry-strip.ts'
import { api } from './api.ts'
import { t, tn } from './i18n.ts'
import { PantryFoodLabel } from './PantryReview.tsx'
import { canActOnPantryFood, canPlanPantryFood } from './pantry-meal-flow.ts'
import { plannedForLabel, expiryShort } from './pantry.ts'
import type { PantryAction, PantryItem, PantrySuggestions } from './types.ts'
import type { MealPantryFood, Recipe } from './meal-types.ts'

/** The family-wide refresh (any change anywhere) refetches at most this often: suggestions read every recipe. */
const POLL_EVERY = 5 * 60_000

/** "Spinach (expired)", "Chicken breast (tomorrow)". */
const itemWhen = (i: Pick<PantryItem, 'title' | 'useBy' | 'daysLeft' | 'status'>) => t('{item} ({when})', { item: i.title, when: expiryShort(i) })

const moreLabel = (n: number) => tn(n, '+{n} more', '+{n} more')

function PantryStrip({ items, expired, count, onIdeas, mayAct, onFood, restoreFocus }: {
  items: PantryItem[]; expired: number; count: number; onIdeas: () => void
  restoreFocus: { id: string } | null
  mayAct: (item: PantryItem) => boolean; onFood: (id: string) => void
}) {
  const space = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLDivElement>(null)
  const rowButtons = useRef<HTMLUListElement>(null)
  const ideasButton = useRef<HTMLButtonElement>(null)
  const restored = useRef<typeof restoreFocus>(null)
  const [layout, setLayout] = useState<{ items: PantryItem[]; visible: number }>()
  const visible = layout?.visible ?? 1
  const food = stripFood(items)
  const hidden = food.length - visible
  const soon = food.length - expired
  const pastLabel = expired ? tn(expired, '{n} expired item', '{n} expired') : ''
  const soonLabel = soon ? tn(soon, '{n} to use soon', '{n} to use soon') : ''
  const summary = pastLabel && soonLabel ? t('{expired}, {soon}', { expired: pastLabel, soon: soonLabel }) : pastLabel || soonLabel
  useEffect(() => {
    const fit = () => {
      // A last resize can arrive after the strip has left the page.
      const box = measure.current, row = space.current
      if (!box || !row) return
      const widths = [...box.querySelectorAll<HTMLElement>('.use-it-up-item')].map(el => el.getBoundingClientRect().width)
      const moreWidths = [...box.querySelectorAll<HTMLElement>('.use-it-up-more')].map(el => el.getBoundingClientRect().width)
      const visible = chipsThatFit(widths, row.getBoundingClientRect().width, moreWidths, 8)
      setLayout(previous => previous?.items === items && previous.visible === visible ? previous : { items, visible })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(space.current!)
    observer.observe(measure.current!)
    return () => observer.disconnect()
  }, [items, mayAct])
  const restoreIndex = food.findIndex(item => item.id === restoreFocus?.id)
  useEffect(() => {
    if (!restoreFocus || restored.current === restoreFocus || layout?.items !== items) return
    restored.current = restoreFocus
    // Wait for the refreshed row to fit, and leave focus alone if the person already moved it.
    if (document.activeElement !== document.body) return
    const target = rowButtons.current?.children[restoreIndex]?.querySelector('button') ?? ideasButton.current
    target?.focus({ preventScroll: true })
  }, [restoreFocus, items, layout, restoreIndex])
  return <div className="use-it-up-strip">
    <div className="use-it-up-strip-heading">
      <h2 id="use-it-up-title"><span aria-hidden="true">🥫 </span>{t('Use it up')}</h2>
      {summary && <p className="use-it-up-summary">{summary}</p>}
    </div>
    <button type="button" ref={ideasButton} className="btn btn-secondary use-it-up-ideas" aria-haspopup="dialog" onClick={onIdeas}>{count ? t('Ideas ({n})', { n: count }) : t('Ideas')}</button>
    <div className="use-it-up-strip-food" ref={space}>
      <ul ref={rowButtons} className="use-it-up-strip-items" aria-label={t('Food to use soon')}>
        {food.slice(0, visible).map(i => <li key={i.id}><FoodChip item={i} onOpen={mayAct(i) ? onFood : undefined} /></li>)}
      </ul>
      {hidden > 0 && <button type="button" className="btn btn-secondary use-it-up-more" aria-haspopup="dialog" aria-label={tn(hidden, 'Show {n} more pantry item', 'Show {n} more pantry items')} onClick={onIdeas}>{moreLabel(hidden)}</button>}
      <div className="use-it-up-measure" ref={measure} aria-hidden="true">
        {food.map(i => <FoodChip key={i.id} item={i} measureButton={mayAct(i)} />)}
        {food.slice(1).map((i, index) => <span key={i.id} className="btn btn-secondary use-it-up-more">{moreLabel(index + 1)}</span>)}
      </div>
    </div>
  </div>
}

export default function UseItUp({ recipes, admin, reload, poll, onOpen, onPlan }: {
  recipes: Recipe[]; admin: boolean
  reload: number // a change made here (a meal planned, a recipe saved): refetch now
  poll: number // the app's refresh after a change anywhere: refetch, at most every POLL_EVERY
  onOpen: (recipe: Recipe) => void; onPlan: (food: MealPantryFood[], recipe?: Recipe) => void
}) {
  const { parentDevice, meMemberId, toast } = useApp()
  const kid = parentDevice ? null : meMemberId
  const mayAct = useCallback((item: PantryItem) => canActOnPantryFood(item, kid) || canPlanPantryFood(item, admin), [kid, admin])
  const [change, setChange] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const ideasList = useRef<HTMLUListElement>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  const focusUndo = useRef(false)
  const [undo, setUndo] = useState<{ item: PantryItem; id: string; message: string } | null>(null)
  const [data, setData] = useState<PantrySuggestions | null>(null)
  const pendingFocus = useRef<{ id: string } | null>(null)
  const [restoreFocus, setRestoreFocus] = useState<typeof pendingFocus.current>(null)
  const [ideas, setIdeas] = useState(false)
  const fetched = useRef<{ reload: number; change: number; at: number } | null>(null)
  useEffect(() => {
    const last = fetched.current
    if (!ideas && last && last.reload === reload && last.change === change && Date.now() - last.at < POLL_EVERY) return
    let canceled = false
    // Noted once it lands (not when asked), so a canceled request never stops the next one.
    const done = () => { fetched.current = { reload, change, at: Date.now() } }
    // An older server has no pantry: no card, nothing to report.
    api.getPantrySuggestions(7).then(d => { if (!canceled) { setData(d); setRestoreFocus(pendingFocus.current); pendingFocus.current = null; done() } }).catch(() => { if (!canceled) done() })
    return () => { canceled = true }
  }, [reload, poll, change, ideas])
  if (!data || (!data.expiring.length && !ideas && !undo && !restoreFocus)) return null
  const openFood = (id: string) => { focusUndo.current = false; setSelected(id) }
  const food = data.expiring.find(i => i.id === selected)
  const refresh = () => setChange(n => n + 1)
  const closeIdeas = () => {
    setIdeas(false); setSelected(null); setUndo(null)
    if (undo) toast(undo.message, false, { label: t('Undo'), run: () => void act(undo.item, { action: 'undo', undoId: undo.id }) })
  }
  const act = async (item: PantryItem, action: PantryAction, restoreRowFocus = false) => {
    if (action.action === 'undo') setUndo(null)
    try {
      const saved = await api.updateListItem(item.listId, item.id, { pantryAction: action })
      if (restoreRowFocus) pendingFocus.current = { id: item.id }
      const undoId = saved.pantryUndoId
      if (action.action === 'date') toast(t('Saved'))
      focusUndo.current = !!undoId
      if (undoId) setUndo({ item, id: undoId,
        message: action.action === 'tossed' ? t('Threw out {item}', { item: item.title }) : t('Used up {item}', { item: item.title }) })
      setSelected(null)
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) }
    finally { refresh() }
  }
  const undoControls = undo && <>
    <span role="status">{undo.message}</span>
    <button key={undo.id} ref={undoButton} type="button" className="btn btn-secondary" onClick={() => { ideasList.current?.focus({ preventScroll: true }); void act(undo.item, { action: 'undo', undoId: undo.id }, !ideas) }}>{t('Undo')}</button>
  </>
  const actions = food && <FoodActions key={food.id} item={food} mayEdit={canActOnPantryFood(food, kid)} mayPlan={canPlanPantryFood(food, admin)}
    returnFocus={() => focusUndo.current ? undoButton.current : null} onClose={() => setSelected(null)} onPlan={() => onPlan([food])} onAct={action => act(food, action)} />
  const expired = data.expiring.filter(i => i.status === 'expired').length
  const shown = data.suggestions
  return (
    <section className="use-it-up" aria-labelledby={data.expiring.length || restoreFocus ? 'use-it-up-title' : undefined}>
      {(data.expiring.length > 0 || restoreFocus) && <PantryStrip restoreFocus={ideas ? null : restoreFocus} items={data.expiring} expired={expired} count={shown.length + (data.similar?.length ?? 0)} onIdeas={() => setIdeas(true)} mayAct={mayAct} onFood={openFood} />}
      {!ideas && undoControls && <div className="use-it-up-undo">{undoControls}</div>}
      {ideas && <Sheet title={t('Use it up')} className="use-it-up-sheet" onClose={closeIdeas} actions={undoControls}>
        <div className="use-it-up-head">
          <p className="field-hint">
            {tn(data.expiring.length, '{n} thing in your pantry to use this week', '{n} things in your pantry to use this week')}
            {expired > 0 && <> · <span className="list-overdue">⚠ {tn(expired, '{n} past its date', '{n} past their date')}</span></>}
          </p>
        </div>
        <ul className="use-it-up-items" ref={ideasList} tabIndex={-1} aria-label={t('Food to use soon')}>
          {data.expiring.map(i => (
            <li key={i.id}><FoodChip item={i} onOpen={mayAct(i) ? openFood : undefined} /></li>
          ))}
        </ul>
        {shown.length > 0 ? (
          <ul className="use-it-up-recipes">
            {shown.map(s => {
              const recipe = recipes.find(r => r.id === s.recipe.id)
              return (
                <li key={s.recipe.id} className="use-it-up-recipe">
                  <button type="button" className="use-it-up-open" disabled={!recipe} onClick={() => { if (recipe) { closeIdeas(); onOpen(recipe) } }}>
                    <strong>{s.recipe.name}</strong>
                    <span>{t('Uses {items}', { items: s.uses.map(itemWhen).join(', ') })}</span>
                    <span className="use-it-up-missing">{s.missing.length ? t('Needs {items}', { items: s.missing.join(', ') }) : t('You have everything')}</span>
                  </button>
                  {admin && recipe && <button type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={() => onPlan(s.uses.filter(item => !item.occasion && item.listMemberIds !== undefined), recipe)}>{t('Plan it')}</button>}
                </li>
              )
            })}
          </ul>
        ) : data.expiring.some(item => !item.plannedFor) && <p className="field-hint">{t('None of your saved recipes use this food yet.')}</p>}
        {!!data.similar?.length && <section className="use-it-up-similar" aria-labelledby="use-it-up-similar-title">
          <h3 id="use-it-up-similar-title">{t('Similar food')}</h3>
          <ul className="use-it-up-recipes">
            {data.similar.map(s => {
              const recipe = recipes.find(r => r.id === s.recipe.id)
              return (
                <li key={s.recipe.id} className="use-it-up-recipe">
                  <button type="button" className="use-it-up-open" disabled={!recipe} onClick={() => { if (recipe) { closeIdeas(); onOpen(recipe) } }}>
                    <strong>{s.recipe.name}</strong>
                    <span>{t('Uses {ingredient}, like your {item}', { ingredient: s.ingredient, item: s.item.title })}</span>
                    {s.item.status === 'expired' && <span className="list-overdue">⚠ {expiryShort(s.item)}</span>}
                  </button>
                  {admin && recipe && <button type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={() => onPlan([], recipe)}>{t('Plan it')}</button>}
                </li>
              )
            })}
          </ul>
        </section>}
        {actions}
      </Sheet>}
      {!ideas && actions}
    </section>
  )
}

function FoodChip({ item, onOpen, measureButton }: { item: PantryItem; onOpen?: (id: string) => void; measureButton?: boolean }) {
  const label = <span className="use-it-up-item-label"><span aria-hidden="true">{item.status === 'expired' ? '⚠ ' : item.status === 'later' ? '' : '⏳ '}</span>
    {itemWhen(item)}{item.plannedFor && <> · <span className="pantry-food-detail">{plannedForLabel(item.plannedFor)}</span></>}
  </span>
  const className = ['use-it-up-item', item.status].filter(Boolean).join(' ')
  return onOpen
    ? <button type="button" className={`chip ${className}`} aria-haspopup="dialog" onClick={() => onOpen(item.id)}>{label}</button>
    : <span className={measureButton ? `chip ${className}` : className}>{label}</span>
}

function FoodActions({ item, mayEdit, mayPlan, onClose, onPlan, onAct, returnFocus }: {
  item: PantryItem; mayEdit: boolean; mayPlan: boolean; onClose: () => void; onPlan: () => void
  returnFocus: () => HTMLElement | null
  onAct: (action: PantryAction) => Promise<void>
}) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [date, setDate] = useState(item.useBy ?? '')
  const [busy, setBusy] = useState(false)
  const plan = useRef(false)
  const act = async (action: PantryAction) => {
    setBusy(true)
    try { await onAct(action) } finally { setBusy(false) }
  }
  return <Sheet title={<PantryFoodLabel item={item} />} variant="dialog" className="menu-sheet" returnFocus={returnFocus} onClose={onClose} dismissable={!busy}
    onGone={() => { if (plan.current) onPlan() }}>
    {item.plannedFor && <p className="field-hint">{plannedForLabel(item.plannedFor)}</p>}
    {editing && mayEdit ? <form onSubmit={e => { e.preventDefault(); void act({ action: 'date', useBy: date || null }) }}>
      <div className="field">
        <label htmlFor={id}>{t('Use by')}</label>
        <input id={id} type="date" value={date} onChange={e => setDate(e.target.value)} disabled={busy} />
      </div>
      <div className="pantry-date-actions">
        {!!date && <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => setDate('')}>{t('Clear')}</button>}
        <button type="submit" className="btn btn-primary" disabled={busy || date === (item.useBy ?? '')}>{t('Save')}</button>
      </div>
    </form> : <div className="sheet-links">
      {mayEdit && <button type="button" className="sheet-link" disabled={busy} onClick={() => void act({ action: 'used' })}><span>{t('Used it up')}</span></button>}
      {mayEdit && <button type="button" className="sheet-link" disabled={busy} onClick={() => void act({ action: 'tossed' })}><span>{t('Threw it out')}</span></button>}
      {mayPlan && <button type="button" className="sheet-link" aria-haspopup="dialog" disabled={busy} onClick={() => { plan.current = true; onClose() }}><span>{t('Plan it as a meal')}</span></button>}
      {mayEdit && <button type="button" className="sheet-link" disabled={busy} onClick={() => setEditing(true)}><span>{t('Change the date')}</span></button>}
    </div>}
  </Sheet>
}
