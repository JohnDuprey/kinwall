import { useEffect, useRef } from 'react'
import { shoppingActivity } from './liveActivity.ts'
import { endAppActivity, tellAppActivity } from './native.ts'
import { ANY_STORE, departmentAisle } from './trip.ts'
import { aisleOrderMap, type ListDetail } from './types.ts'

/** Only the cart controls the activity; the trip and its reminders stay on when it's empty.
 * Wait for this store's list (including the other list on a combined trip) before updating it. */
export function useShoppingActivity({ listId, detail, store, loadedStore, checkout, reversed }: {
  listId: string; detail: ListDetail | null; store: string | null; loadedStore: string | null | undefined
  checkout: { ids: string[]; reset: boolean } | null; reversed: boolean
}) {
  const hadTrip = useRef<string | null>(null)
  useEffect(() => {
    if (!detail || detail.list.id !== listId || detail.list.kind !== 'shopping') return
    if (!store) { if (hadTrip.current === listId) endAppActivity('shopping'); hadTrip.current = null; return }
    if (loadedStore !== store) return
    hadTrip.current = listId
    const order = aisleOrderMap(detail)
    const aisles = (at: string | null) => detail.suggestions.aisles.filter(a => a.store === at).map(a => a.aisle)
    const walked = [...detail.items, ...(store !== ANY_STORE ? detail.alsoAtStore ?? [] : [])]
    const pending = checkout && !checkout.reset ? walked.filter(i => !checkout.ids.includes(i.id)) : walked
    const items = store !== ANY_STORE ? pending : pending.map(i => (i.aisle ? i : { ...i, aisle: departmentAisle(i.category, aisles(i.store)) }))
    const activity = shoppingActivity(listId, store, items, order, store !== ANY_STORE ? aisles(store) : [], reversed)
    // Also send the first end after a reload: the shell may still have yesterday's activity.
    if (activity) tellAppActivity('shopping', { list: detail.list.name, ...activity })
    else endAppActivity('shopping')
  }, [detail, store, loadedStore, checkout, listId, reversed])
}
