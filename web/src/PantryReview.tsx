import { useState } from 'react'
import { api, ApiError } from './api.ts'
import { CheckRow } from './a11y.tsx'
import { useApp } from './AppContext.tsx'
import { todayKeyInTz } from './date.ts'
import { t } from './i18n.ts'
import type { MealPantryFood, MealPantryReview } from './meal-types.ts'
import { expiryLabel } from './pantry.ts'
import { reviewedPantryFood } from './pantry-meal-flow.ts'
import Sheet from './Sheet.tsx'

export function PantryFoodLabel({ item }: { item: MealPantryFood }) {
  const { settings } = useApp()
  const today = todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  const expiry = expiryLabel({ dueDate: item.useBy, done: false }, today)
  // Join a number and a single unit, while leaving free-text quantities free to wrap.
  const quantity = item.quantity?.replace(/^(\d+(?:[.,]\d+)?)\s+(\p{L}+)$/u, '$1\u00a0$2')
  return <span className="pantry-food-label">
    {item.title}{quantity && <> · {quantity}</>}
    {expiry && <small className={expiry.status === 'expired' ? 'pantry-food-date list-overdue' : 'pantry-food-date field-hint'}>
      {expiry.text}
    </small>}
  </span>
}

export function PantryReview({ review, kid, onClose, onGone, onChanged }: {
  review: MealPantryReview; kid: string | null; onClose: () => void; onGone?: () => void; onChanged: () => void
}) {
  const { settings } = useApp()
  const [picked, setPicked] = useState(() => new Set(reviewedPantryFood(review.items, kid).map(i => i.id)))
  const [busy, setBusy] = useState(false)
  const [closedItems, setClosedItems] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const items = reviewedPantryFood(review.items, kid).filter(i => !closedItems.includes(i.id))
  const confirm = async () => {
    setBusy(true)
    const selected = reviewedPantryFood(items, kid, picked)
    // Each item keeps the list permissions and stale-review checks of an ordinary pantry action.
    const results = await Promise.allSettled(selected.map(item =>
      api.updateListItem(item.listId, item.id, { pantryAction: { action: 'used', reviewId: review.id } })))
    onChanged()
    if (results.every(result => result.status === 'fulfilled')) {
      onClose()
      return
    }
    const retry = selected.filter((_, i) => {
      const result = results[i]
      return result.status === 'rejected' && (!(result.reason instanceof ApiError) || result.reason.status !== 409)
    })
    setClosedItems(previous => [...previous, ...selected.filter(i => !retry.includes(i)).map(i => i.id)])
    setPicked(new Set(retry.map(i => i.id)))
    setMessage(retry.length ? t('Could not check off all the food.') : t('Some food changed while you were cooking.'))
    setBusy(false)
  }
  const enabled = settings.features.lists && settings.features.meals
  return <Sheet title={t('Used these?')} className="pantry-review-sheet" variant="dialog" onClose={onClose} dismissable={!busy} onGone={onGone}
    actions={<>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Skip')}</button>
      <button type="button" className="btn btn-primary" disabled={busy || !enabled} onClick={() => void confirm()}>{t('Save')}</button>
    </>}>
    {message && <p role="status" className="field-hint">{message}</p>}
    {items.length > 0 && <p className="field-hint">{t('Leave any food you still have unticked.')}</p>}
    <div className="sheet-links">
      {items.map(item => <CheckRow key={item.id} checked={picked.has(item.id)} disabled={busy || !enabled} label={<PantryFoodLabel item={item} />}
        onChange={checked => setPicked(current => {
          const next = new Set(current)
          if (checked) next.add(item.id)
          else next.delete(item.id)
          return next
        })} />)}
    </div>
  </Sheet>
}
