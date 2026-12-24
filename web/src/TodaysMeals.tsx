import { useState } from 'react'
import { pickSummary } from './pick.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { minutesSinceMidnight } from './date.ts'
import { formatTime } from './timeFormat.ts'
import { SLOT_LABEL, mealCooks, statusLabel, todaysMealOrder, mealForMember, mealMinutes, minutesLabel } from './meal-date.ts'
import type { Meal } from './meal-types.ts'
import { EaterAvatars } from './MealSheet.tsx'
import RecipePhoto from './RecipePhoto.tsx'
import MealQuickSheet from './MealQuickSheet.tsx'
import { ORDER_TYPE_LABEL, ordersLabel } from './orders.ts'
import Sheet from './Sheet.tsx'
import { t, tc, tm, tn } from './i18n.ts'

/** The Board's Today's meals card (its rows; Board.tsx wraps them in the card), from the Board's own data. On now or next first, earlier ones behind "N meals earlier today". A tapped meal opens its sheet over the Board; planning stays in the Meals section. */
export default function TodaysMeals({ now, meals: all }: { now: Date; meals: Meal[] }) {
  const { settings, members, shownMemberIds, helperDevice } = useApp()
  const [open, setOpen] = useState<Meal | null>(null)
  const [earlierOpen, setEarlierOpen] = useState(false)
  const meals = all.filter(meal => mealForMember(meal, shownMemberIds, !helperDevice))
  const tz = settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const at = (meal: Meal) => mealMinutes(meal, settings.mealTimes)
  const minute = minutesSinceMidnight(now.toISOString(), tz)
  // What's on now or next leads; cooked meals and ones past their time fold into "earlier today", like the Today card's events.
  const { shown, earlier } = todaysMealOrder(meals, settings.mealTimes, minute)
  const next = shown.find(meal => meal.status === 'planned')
  const row = (meal: Meal, past = false) => {
    const cooks = members.filter(member => mealCooks(meal).includes(member.id))
    return <li key={meal.id}><button type="button" onClick={() => { setEarlierOpen(false); setOpen(meal) }} className={`snap-row today-meal ${meal.id === next?.id ? 'today-meal-next' : past ? 'today-meal-past' : ''}`}>
      <span className="snap-main"><span className="board-when">{tm(SLOT_LABEL[meal.slot])}{meal.plannedTime ? ` · ${formatTime(meal.plannedTime)}` : ''}{meal.id === next?.id ? ` · ${at(meal) >= minute ? tc('meal', 'Next') : tc('meal', 'Now')}` : ''}</span>
        <span className="snap-title">{meal.mealKind === 'dining_out' ? '↗ ' : ''}{meal.title}</span>
        <EaterAvatars ids={meal.eaterIds ?? []} members={members} />
        <span className="snap-meta">{[meal.mealKind === 'dining_out' ? meal.orderType ? tm(ORDER_TYPE_LABEL[meal.orderType]) : t('Eating out') : null, meal.mealKind === 'dining_out' && meal.status === 'planned' && meal.orders?.length ? ordersLabel(meal) : null, meal.recipeSnapshot?.totalMinutes ? minutesLabel(meal.recipeSnapshot.totalMinutes) : null, cooks.length ? t('Cooking: {who}', { who: pickSummary(cooks.map(c => ({ value: c.id, label: `${c.avatar ?? ''} ${c.name}` })), cooks.map(c => c.id)) }) : null, meal.status !== 'planned' ? statusLabel(meal) : null].filter(Boolean).join(' · ')}</span>
      </span>
      {meal.mealKind === 'recipe' && meal.recipeId && <RecipePhoto id={meal.recipeId} className="meal-thumb-board" />}
    </button></li>
  }
  return <>
      {meals.length === 0 ? <button className="snap-empty board-empty-tap" onClick={() => { location.hash = '#/meals' }}>{t('No meals planned today.')}</button> : <ul className="snap-list">
        {shown.map(meal => row(meal))}
        {earlier.length > 0 && <li><button type="button" className="snap-row board-earlier" aria-haspopup="dialog" onClick={() => setEarlierOpen(true)}>
          {tn(earlier.length, '{n} meal earlier today', '{n} meals earlier today')}<span aria-hidden="true"> ›</span>
        </button></li>}
      </ul>}
      {earlierOpen && <Sheet title={t('Earlier today')} onClose={() => setEarlierOpen(false)}>
        <ul className="snap-list board-sheet">{earlier.map(meal => row(meal, true))}</ul>
      </Sheet>}
      {open && <MealQuickSheet meal={open} onClose={() => setOpen(null)} />}
  </>
}
