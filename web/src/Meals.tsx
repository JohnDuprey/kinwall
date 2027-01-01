import { useEffect, useRef, useState } from 'react'
import { pickSummary } from './pick.ts'
import { AddButton, useFabAdd } from './PageHeading.tsx'
import { Choose } from './PickField.tsx'
import { withHashParam } from './hashQuery.ts'
import { linkAnswer, mealLinkStep } from './mealLink.ts'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { filterSortLabel, LoadError, reducedMotion, Segmented } from './a11y.tsx'
import { todayKeyInTz } from './date.ts'
import { formatTime } from './timeFormat.ts'
import { ChevronLeft, ChevronRight, FilterIcon, LinkIcon, ListIcon, PlusIcon, XIcon } from './icons.tsx'
import { t, tm, tn } from './i18n.ts'
import { DAILY_SLOTS, MEAL_SLOTS, mealCooks, SLOT_LABEL, SLOT_WORD, mealDayLabel, statusLabel, mealForMember, mealWeek, mealWeekRange, minutesLabel, moveMealDate, planDay, recipeTypeLabel, servingsLabel, typeOptions } from './meal-date.ts'
import MealSheet, { EaterAvatars, type MealDraft } from './MealSheet.tsx'
import RecipeSheet, { Stars, ratingOwner } from './RecipeSheet.tsx'
import Sheet from './Sheet.tsx'
import RecipeImportSheet from './RecipeImportSheet.tsx'
import RecipePhoto from './RecipePhoto.tsx'
import { RecipeTagFilter, RecipeTagManager, type RecipeTagChange } from './RecipeTags.tsx'
import { RecipeTypeManager, type RecipeTypeChange } from './RecipeTypes.tsx'
import MealProjection from './MealProjection.tsx'
import { PlannedMealSheet } from './MealQuickSheet.tsx'
import { useMediaQuery, usePhoneHeader, SHORT_LANDSCAPE } from './useIsPhone.ts'
import { availableRecipeTagIds, browseRecipes, recipeMatches, hasType, typeValue, recipeSuggestions, type RecipeSort, type CookedFilter } from './recipe-search.ts'
import RecipeBrowseControls from './RecipeBrowseControls.tsx'
import type { MealKitDetail, Meal, MealSlot, Recipe, RecipeTag, RecipeType, Restaurant } from './meal-types.ts'
import { RestaurantBinder, RestaurantEditSheet, RestaurantSheet } from './Restaurants.tsx'
import { ORDER_TYPE_LABEL, ordersSoFar } from './orders.ts'
import { PollSheet, usePolls } from './Polls.tsx'
import { useTripLinks } from './tripLinks.tsx'
import { kitDate, kitIcon, kitUseLabel, kitLabel, kitPlanLabel, plannedMealKit, readyBadge, readyPlanDraft, readyToCook } from './meal-kits.ts'
import PrepToday from './PrepToday.tsx'
import UseItUp from './UseItUp.tsx'
import ReadyToCook from './ReadyToCook.tsx'
import type { Me } from './types.ts'
import './meals.css'

export default function Meals() {
  const { settings, members, refreshTick, reloadCore, shownMemberIds, helperDevice, toast } = useApp()
  const timezone = settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = todayKeyInTz(timezone)
  const [anchor, setAnchor] = useState(today)
  const [jumpToToday, setJumpToToday] = useState(false)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const navigationRef = useRef<HTMLDivElement>(null)
  const todayRef = useRef<HTMLElement>(null)
  const days = mealWeek(anchor, settings.weekStart)
  const from = days[0], to = days[6]
  const shortLandscape = useMediaQuery(SHORT_LANDSCAPE)
  // Phones and portrait tablets list the week day by day (like the Board's Coming up); wider screens
  // show it as day columns (like Calendar's week).
  const agenda = usePhoneHeader() || shortLandscape
  const [view, setView] = useState<'week' | 'recipes' | 'restaurants'>('week')
  const [me, setMe] = useState<Me | null>(null)
  const [authError, setAuthError] = useState('')
  const [data, setData] = useState<{ from: string; to: string; meals: Meal[]; error?: string } | null>(null)
  const [readyItems, setReadyItems] = useState<MealKitDetail[]>([])
  const [showReady, setShowReady] = useState(false)
  const [recipes, setRecipes] = useState<Recipe[]>([])
  const [recipesLoaded, setRecipesLoaded] = useState(false)
  const [recipeError, setRecipeError] = useState('')
  const [tagCatalog, setTagCatalog] = useState<RecipeTag[]>()
  const [tagError, setTagError] = useState('')
  const [tagIds, setTagIds] = useState<string[]>([])
  const [managingTags, setManagingTags] = useState(false)
  const [typeCatalog, setTypeCatalog] = useState<RecipeType[]>([])
  const [managingTypes, setManagingTypes] = useState(false)
  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [restaurantsLoaded, setRestaurantsLoaded] = useState(false)
  const [restaurantError, setRestaurantError] = useState('')
  const [place, setPlace] = useState<{ restaurant: Restaurant | null; editing: boolean } | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('active')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<RecipeSort>('name')
  const [cooked, setCooked] = useState<CookedFilter>('all')
  // '' everything, 'any' anyone's favorites, else one member's ("Sam's favorites").
  const [loved, setLoved] = useState('')
  const [kind, setKind] = useState('') // '' all, a kind, or 'type:<id>' for a family type
  const [showFilters, setShowFilters] = useState(false)
  const [restaurantSearch, setRestaurantSearch] = useState('')
  const [restaurantFilter, setRestaurantFilter] = useState('active')
  const [showRestaurantFilters, setShowRestaurantFilters] = useState(false)
  const [editing, setEditing] = useState<{ meal: Meal | null; initial: MealDraft } | null>(null)
  const [recipeSheet, setRecipeSheet] = useState<{ recipe: Recipe | null; name?: string; readOnly?: boolean } | null>(null)
  const [openMeal, setOpenMeal] = useState<Meal | null>(null)
  const [projection, setProjection] = useState(false)
  const [importing, setImporting] = useState<{ url: string } | null>(null)
  const [tick, setTick] = useState(0)
  const [pendingMeal, setPendingMeal] = useState<string | null>(null)
  const [pendingOrders, setPendingOrders] = useState(false) // #/meals?meal=<id>&orders=1: "Ask for orders" opens the order sheet
  // Each meal link, counted, so one not in this week is looked up (and its week shown) once per link.
  const [mealLinkSeq, setMealLinkSeq] = useState(0)
  const [mealLinkLooked, setMealLinkLooked] = useState(-1)
  const mealLinkFetching = useRef(-1)
  const [pendingRecipe, setPendingRecipe] = useState<string | null>(null) // #/meals?recipe=<id> (Spotlight, Siri)
  const [pendingPlan, setPendingPlan] = useState<string | null>(null) // #/meals?plan=<ready item id> (the Board's Ready to cook sheet)
  const [pendingPlace, setPendingPlace] = useState<string | null>(null) // #/meals?restaurant=<id> (the Add to Kinwall Shortcut)
  const admin = me?.scope === 'admin'
  // An open family poll about a meal shows in its cell (polls off: none come back).
  const polls = usePolls('open')
  const tripLinks = useTripLinks() // a meal planned for a trip shows the trip's name
  const [openPoll, setOpenPoll] = useState<string | null>(null)
  useEffect(() => {
    const read = () => {
      const query = new URLSearchParams(location.hash.split('?')[1] ?? '')
      // A link shared from another app: #/recipes/import?url=…
      if (location.hash.startsWith('#/recipes/import')) { setView('recipes'); setImporting({ url: query.get('url') ?? '' }); history.replaceState(history.state, '', '#/meals'); return }
      if (!location.hash.startsWith('#/meals')) return
      const date = query.get('date')
      if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date))) setAnchor(date)
      if (query.get('meal')) { setPendingMeal(query.get('meal')); setPendingOrders(query.get('orders') === '1'); setMealLinkSeq(n => n + 1); setView('week') }
      if (query.get('recipe')) setPendingRecipe(query.get('recipe'))
      if (query.get('plan')) { setPendingPlan(query.get('plan')); setView('week') }
      if (query.get('restaurant')) setPendingPlace(query.get('restaurant'))
      // cook=<id>: cooking mode was open before a reload. Its recipe opens, and the param stays for RecipeSheet to reopen it.
      const cook = query.get('cook')
      if (cook) setPendingRecipe(cook)
      if (query.toString()) history.replaceState(history.state, '', withHashParam('#/meals', 'cook', cook))
    }
    read(); window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  useEffect(() => {
    let canceled = false
    api.meStrict().then(value => { if (!canceled) { setMe(value); setAuthError('') } }).catch(() => { if (!canceled) { setMe(null); setAuthError(t('Could not verify editing access. Retry to enable editing.')) } })
    return () => { canceled = true }
  }, [tick, refreshTick])
  useEffect(() => {
    let canceled = false
    api.getMeals(from, to).then(meals => { if (!canceled) setData({ from, to, meals }) }).catch(e => { if (!canceled) setData({ from, to, meals: [], error: e instanceof Error ? e.message : t('Could not load meals.') }) })
    return () => { canceled = true }
  }, [from, to, tick, refreshTick])
  useEffect(() => {
    let canceled = false
    api.getMealKits().then(items => { if (!canceled) setReadyItems(items) }).catch(() => {})
    api.getRecipes(true).then(values => { if (!canceled) { setRecipes(values); setRecipesLoaded(true); setRecipeError('') } }).catch(e => { if (!canceled) setRecipeError(e instanceof Error ? e.message : t('Could not load recipes.')) })
    return () => { canceled = true }
  }, [tick, refreshTick])
  const needsTags = view === 'recipes' || !!importing || (!!recipeSheet && !recipeSheet.readOnly)
  useEffect(() => {
    if (!needsTags) return
    let canceled = false
    api.getRecipeTags().then(tags => {
      if (canceled) return
      setTagCatalog(tags)
      setTagIds(selected => availableRecipeTagIds(selected, tags))
      setTagError('')
    }).catch(e => { if (!canceled) setTagError(e instanceof Error ? e.message : t('Could not load recipe tags.')) })
    api.getRecipeTypes().then(types => { if (!canceled) setTypeCatalog(types) }).catch(() => {})
    return () => { canceled = true }
  }, [needsTags, tick, refreshTick])
  useEffect(() => {
    let canceled = false
    api.getRestaurants(true).then(values => { if (!canceled) { setRestaurants(values); setRestaurantsLoaded(true); setRestaurantError('') } }).catch(e => { if (!canceled) setRestaurantError(e instanceof Error ? e.message : t('Could not load restaurants.')) })
    return () => { canceled = true }
  }, [tick, refreshTick])
  // A linked recipe opens like a tap in the recipe library, once the library has loaded; an unknown id just shows Meals.
  useEffect(() => {
    if (!pendingRecipe || !recipesLoaded) return
    const recipe = recipes.find(r => r.id === pendingRecipe)
    if (recipe) { setView('recipes'); setRecipeSheet({ recipe }) }
    setPendingRecipe(null)
  }, [pendingRecipe, recipesLoaded, recipes])
  // "Plan it" from the Board: the meal sheet opens once the item and the recipes have loaded.
  useEffect(() => {
    const item = recipesLoaded && readyItems.find(k => k.id === pendingPlan)
    if (!item) return
    setEditing({ meal: null, initial: readyPlanDraft(item, recipes, today) })
    setPendingPlan(null)
  }, [pendingPlan, recipesLoaded, readyItems, recipes, today])
  useEffect(() => {
    if (!pendingPlace || !restaurantsLoaded) return
    const restaurant = restaurants.find(r => r.id === pendingPlace)
    if (restaurant) { setView('restaurants'); setPlace({ restaurant, editing: false }) }
    setPendingPlace(null)
  }, [pendingPlace, restaurantsLoaded, restaurants])
  const saved = () => { setEditing(null); setOpenMeal(null); setPendingMeal(null); setRecipeSheet(null); setTick(n => n + 1); reloadCore() }
  const meals = data?.from === from && data.to === to ? data.meals : null
  const mealError = data?.from === from && data.to === to ? data.error : undefined
  useEffect(() => {
    if (!jumpToToday) return
    if (!agenda || view !== 'week' || mealError || today < from || today > to) {
      setJumpToToday(false)
      return
    }
    if (!meals) return
    const scroller = scrollerRef.current, navigation = navigationRef.current, day = todayRef.current
    if (scroller && navigation && day) {
      // Moving the day into view through its ancestors can push the sticky controls behind the app header.
      const top = scroller.scrollTop + day.getBoundingClientRect().top - scroller.getBoundingClientRect().top - navigation.getBoundingClientRect().height
      scroller.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' })
    }
    setJumpToToday(false)
  }, [jumpToToday, agenda, view, today, from, to, meals, mealError])
  const tagChanged: RecipeTagChange = (id, tag) => {
    setTagCatalog(current => current && [...current.filter(item => item.id !== id), ...(tag ? [tag] : [])]
      .sort((a, b) => a.name.localeCompare(b.name)))
    setRecipes(current => current.map(recipe => recipe.tags?.some(item => item.id === id)
      ? { ...recipe, tags: recipe.tags.flatMap(item => item.id === id ? (tag ? [tag] : []) : [item]) } : recipe))
    if (!tag) setTagIds(ids => ids.filter(value => value !== id))
    setTick(n => n + 1)
  }
  const typeChanged: RecipeTypeChange = (id, type) => {
    setTypeCatalog(current => [...current.filter(item => item.id !== id), ...(type ? [type] : [])].sort((a, b) => a.name.localeCompare(b.name)))
    if (!type) setKind(value => value === typeValue({ kind: 'side', customTypeId: id }) ? '' : value)
    setTick(n => n + 1)
  }
  const activeTags = tagCatalog?.filter(tag => tagIds.includes(tag.id)) ?? []
  const clearTags = (keyboard = false) => {
    if (keyboard) document.getElementById('recipe-search')?.focus()
    setTagIds([])
  }
  const currentRecipe = recipeSheet?.recipe && (recipes.find(r => r.id === recipeSheet.recipe?.id) ?? recipeSheet.recipe)
  // A linked meal (#/meals?meal=: notifications, Spotlight, Siri) opens like a tap here, once access and the library are known.
  const linkedMeal = me && pendingMeal && (recipesLoaded || recipeError) ? meals?.find(meal => meal.id === pendingMeal) : null
  // Not in this week (no date in the link, or the meal moved since): read it and show its own week,
  // once. Deleted or not for this device, or no answer: say which, and stay on this week.
  const mealLink = mealLinkStep(pendingMeal, meals ?? null, mealLinkLooked === mealLinkSeq)
  const mealLinkNow = useRef({ seq: 0, id: null as string | null }) // the link being opened, for a slow answer to check against
  useEffect(() => { mealLinkNow.current = { seq: mealLinkSeq, id: pendingMeal } }, [mealLinkSeq, pendingMeal])
  useEffect(() => {
    const seq = mealLinkSeq, id = pendingMeal, shown = anchor
    if (mealLink === 'drop') { setPendingMeal(null); setPendingOrders(false) }
    if (mealLink !== 'look' || !id || mealLinkFetching.current === seq) return
    mealLinkFetching.current = seq
    const answer = (error?: unknown) => linkAnswer(mealLinkNow.current.seq === seq && mealLinkNow.current.id === id, error)
    // Its week (the one showing, if this week's list was just out of date: read it again), unless
    // someone has gone to another week meanwhile.
    api.getMeal(id).then(meal => {
      if (answer() === 'ignore') return
      if (meal.date >= from && meal.date <= to) return setTick(n => n + 1)
      setMealLinkLooked(seq)
      setAnchor(a => a === shown ? meal.date : a)
    }, (e: unknown) => {
      const a = answer(e)
      if (a === 'ignore') return
      setMealLinkLooked(seq); setPendingMeal(null); setPendingOrders(false)
      toast(a === 'gone' ? t('Couldn’t open that meal. It may have been deleted.') : t('Couldn’t open that meal. Check your connection and try again.'), true)
    })
  }, [mealLink, pendingMeal, mealLinkSeq]) // eslint-disable-line react-hooks/exhaustive-deps -- once per link step; from/to/anchor are read when it looks
  const shownMeal = openMeal ?? linkedMeal
  const bySlot = new Map<string, Meal[]>()
  for (const meal of (meals ?? []).filter(meal => mealForMember(meal, shownMemberIds, !helperDevice))) { const key = `${meal.date}:${meal.slot}`; bySlot.set(key, [...(bySlot.get(key) ?? []), meal]) }
  const categories = [...new Set(recipes.flatMap(recipe => recipe.ingredients.map(i => i.category).filter((c): c is string => !!c)))].sort()
  const shownRecipes = browseRecipes(recipes.filter(recipe => (filter === 'kits' ? !!recipe.kits?.length : filter === 'all' || recipe.archived === (filter === 'archived')) && (!kind || hasType(recipe, kind)) && (!category || recipe.ingredients.some(i => i.category === category)) && (!loved || (loved === 'any' ? !!recipe.favoritedBy?.length : !!recipe.favoritedBy?.includes(loved)))), { query: search, sort, cooked, tagIds })
  const filterCount = [kind, filter !== 'active', category, loved, cooked !== 'all', sort !== 'name', tagIds.length > 0].filter(Boolean).length
  const filters = <>
    <div className="recipe-filter-tags"><Choose label={t('Type')} id="recipe-kind" className="recipe-tag-filter" value={kind} onChange={setKind}
      options={[
        { value: '', label: t('All') },
        { value: 'meal', label: t('Main dishes') },
        { value: 'side', label: t('Sides') },
        { value: 'dessert', label: t('Desserts') },
        { value: 'basic', label: t('Basics') },
        ...typeOptions(typeCatalog).slice(4),
      ]} />
      {admin && <button type="button" className="link-btn recipe-tag-action" onClick={() => setManagingTypes(true)}>{t('Manage types')}</button>}</div>
    <div className="field"><label htmlFor="recipe-filter">{t('Show')}</label><Choose hideLabel label={t('Show')} id="recipe-filter" value={filter} onChange={setFilter}
      options={[
        { value: 'active', label: t('Active recipes') },
        { value: 'kits', label: t('Ready to cook') },
        { value: 'archived', label: t('Archived recipes') },
        { value: 'all', label: t('All recipes') },
      ]} /></div>
    <div className="field"><label htmlFor="recipe-category">{t('Ingredient category')}</label><Choose hideLabel label={t('Ingredient category')} id="recipe-category" value={category} onChange={setCategory} sheet
      options={[
        { value: '', label: t('All categories') },
        ...categories.map(c => ({ value: c, label: c })),
      ]} /></div>
    <div className="field"><label htmlFor="recipe-loved">{t('Favorites')}</label><Choose hideLabel label={t('Favorites')} id="recipe-loved" value={loved} onChange={setLoved} sheet
      options={[
        { value: '', label: t('All recipes') },
        { value: 'any', label: t("Anyone's favorites") },
        ...members.map(m => ({ value: m.id, label: t("{name}'s favorites", { name: m.name }) })),
      ]} /></div>
    <div className="recipe-filter-tags"><RecipeTagFilter tags={tagCatalog ?? []} value={tagIds} onChange={setTagIds} />
      {admin && <button type="button" className="link-btn recipe-tag-action" onClick={() => setManagingTags(true)}>{t('Manage tags')}</button>}
    </div>
    <RecipeBrowseControls sort={sort} cooked={cooked} onSort={setSort} onCooked={setCooked} />
  </>
  const freeSlot = (date: string) => ['dinner', ...DAILY_SLOTS].find(slot => !bySlot.has(`${date}:${slot}`)) as typeof MEAL_SLOTS[number] | undefined
  const planMeal = () => { const date = planDay(today, from, to); setEditing({ meal: null, initial: { date, slot: freeSlot(date) ?? 'dinner' } }) }
  const restaurantQuery = restaurantSearch.trim().toLocaleLowerCase()
  const shownRestaurants = restaurants.filter(r => (restaurantFilter === 'all' || r.archived === (restaurantFilter === 'archived'))
    && (!restaurantQuery || [r.name, r.cuisine ?? '', ...r.menu.map(i => i.name)].some(s => s.toLocaleLowerCase().includes(restaurantQuery))))
  const restaurantFilters = <div className="field"><label htmlFor="restaurant-filter">{t('Show')}</label><Choose hideLabel label={t('Show')} id="restaurant-filter" value={restaurantFilter} onChange={setRestaurantFilter}
    options={[{ value: 'active', label: t('Active') }, { value: 'archived', label: t('Archived') }, { value: 'all', label: t('All') }]} /></div>
  const restaurantSearchField = <div className="field meals-search"><label className="sr-only" htmlFor="restaurant-search">{t('Find a restaurant')}</label><input id="restaurant-search" type="search" placeholder={t('Pizza, lo mein…')} value={restaurantSearch} onChange={e => setRestaurantSearch(e.target.value)} /></div>
  // Today: this week, then (in the day-by-day list) scroll to today's meals.
  const showToday = () => { setAnchor(today); setJumpToToday(agenda) }
  // Meals ready to cook now, the Board's count; the list itself opens in a sheet. A grown-up always
  // sees the button (to add one); everyone else, once there's something on hand or on the way.
  const readyCount = readyToCook(readyItems, today)
  const readyButton = settings.features.meals && (admin || readyItems.length > 0) && <button type="button" className="btn btn-secondary meals-ready" aria-haspopup="dialog" aria-label={tn(readyCount, 'Ready to cook, {n} meal', 'Ready to cook, {n} meals')} onClick={() => setShowReady(true)}>
    <span aria-hidden="true">📦</span><span className="meals-ready-label">{t('Ready to cook')}</span>{readyCount > 0 && <span className="bell-badge inbox-badge" aria-hidden="true">{readyBadge(readyCount)}</span>}
  </button>
  const plannerControls = <>
    <div className="meal-actions"><button className="icon-btn" aria-label={t('Previous meal week')} onClick={() => setAnchor(moveMealDate(anchor, -7))}><ChevronLeft /></button><button className="btn btn-secondary" onClick={showToday}>{t('Today')}</button><button className="icon-btn" aria-label={t('Next meal week')} onClick={() => setAnchor(moveMealDate(anchor, 7))}><ChevronRight /></button></div>
  </>
  const useItUp = settings.features.meals && settings.features.lists && <UseItUp recipes={recipes} admin={admin} reload={tick} poll={refreshTick} onOpen={recipe => setRecipeSheet({ recipe })} onPlan={(pantryItems, recipe) => setEditing({ meal: null, initial: { date: today, slot: 'dinner', pantryItems, ...(recipe ? { recipe } : { title: pantryItems[0].title.slice(0, 200) }) } })} />
  // The day's meals in clock order: a 3:30 snack before a 6:00 dinner. Without a time, a meal sits
  // where its slot usually falls.
  const mealClock = (meal: Meal, slot: MealSlot) => meal.plannedTime ?? { breakfast: '08:00', brunch: '10:30', lunch: '12:00', snack: '15:00', dinner: '18:00' }[slot]
  // A meal as one row, like an event on the Board: when and which meal, the name, who's cooking.
  // Servings, eaters and notes stay in the meal's sheet.
  const mealRow = (meal: Meal, date: string, slot: MealSlot) => {
    const cooks = members.filter(member => mealCooks(meal).includes(member.id))
    const recipe = recipes.find(r => r.id === meal.recipeId)
    const trip = tripLinks.get(`meal:${meal.id}`)
    const kit = plannedMealKit(meal, meal.readyId ? readyItems : recipe?.kits)
    const meta = [meal.mealKind === 'dining_out' && meal.orderType && tm(ORDER_TYPE_LABEL[meal.orderType]), ordersSoFar(meal), meal.status !== 'planned' && `✓ ${statusLabel(meal)}`].filter(Boolean).join(' · ')
    return <button key={meal.id} type="button" className={`snap-row meal-row meal-${slot}${meal.status !== 'planned' ? ' meal-complete' : ''}`} onClick={() => setOpenMeal(meal)}
      aria-label={[tm(SLOT_LABEL[slot]), mealDayLabel(date), meal.title, trip && t('for the trip {title}', { title: trip.title }), statusLabel(meal), kit && kitPlanLabel(kit), kit && kitUseLabel(meal, kit), meal.prepOn && t('Prep {date}', { date: kitDate(meal.prepOn) }), cooks.length && t('cooked by {name}', { name: pickSummary(cooks.map(c => ({ value: c.id, label: c.name })), cooks.map(c => c.id)) }), meal.eaterIds?.length && t('for {names}', { names: members.filter(m => meal.eaterIds.includes(m.id)).map(m => m.name).join(', ') })].filter(Boolean).join(', ')}>
      {recipe?.imageUrl && <RecipePhoto id={recipe.id} className="meal-thumb" />}
      <span className="board-bar" aria-hidden="true" />
      <span className="snap-main" aria-hidden="true">
        <span className="board-when">{[meal.plannedTime && formatTime(meal.plannedTime), tm(SLOT_LABEL[slot])].filter(Boolean).join(' · ')}</span>
        <span className="snap-title">{meal.mealKind === 'dining_out' && '↗ '}{meal.title}</span>
        {meal.prepOn && <span className="kit-tag meal-kit-tag">🔪 {t('Prep {date}', { date: agenda ? kitDate(meal.prepOn) : mealDayLabel(meal.prepOn, { weekday: 'short' }) })}</span>}
        {kit && <span className="kit-tag meal-kit-tag">{kitIcon(kit)} {[agenda ? kitPlanLabel(kit) : kitLabel(kit), kitUseLabel(meal, kit)].filter(Boolean).join(' · ')}</span>}
        {meta && <span className="snap-meta">{meta}</span>}
        {trip && <span className="meal-trip-tag">{trip.emoji || '✈️'} {trip.title}</span>}
      </span>
      {cooks.length > 0 && <span className="board-avatars meal-cook" aria-hidden="true">{cooks.map(c => c.avatar).join('')}</span>}
    </button>
  }

  const fab = useFabAdd()
  const addMeal = { label: view === 'week' ? t('Plan a meal') : view === 'recipes' ? t('Add a recipe') : t('Add a restaurant'), onClick: () => view === 'week' ? planMeal() : view === 'recipes' ? setRecipeSheet({ recipe: null }) : setPlace({ restaurant: null, editing: true }) }
  return <>
    <div className="meals-view scroll-y" ref={scrollerRef}>
    <div className="meals-heading"><div><h2 className="page-title">{t('Meals')}</h2><p className="field-hint">{t('What are we eating, and what do we need to buy?')}</p></div>
      <div className="meal-actions meals-header-actions">
        {view === 'week' && readyButton}
        <div className="meal-actions meals-desktop-actions">
          {admin && view === 'recipes' && <button className="btn btn-secondary meals-import" onClick={() => setImporting({ url: '' })}><LinkIcon /> {t('Import from a link')}</button>}
          {admin && <button className="btn btn-secondary" onClick={() => setProjection(true)}><ListIcon /> {t('Groceries')}</button>}
        </div>
        {admin && <button type="button" className="icon-btn meals-phone-groceries" aria-label={t('Groceries')} onClick={() => setProjection(true)}><ListIcon /></button>}
        {admin && !fab && <AddButton fab={false} add={addMeal} />}
      </div>
    </div>
    <div className="meals-navigation" ref={navigationRef}>
      <Segmented tabs idBase="meals-tab" label={t('Meals sections')} value={view} onChange={setView} options={[{ key: 'week', label: t('Week planner') }, { key: 'recipes', label: t('Recipe library') }, { key: 'restaurants', label: t('Restaurants') }]} />
      {view === 'recipes' && <>
        <div className="field meals-search"><label className="sr-only" htmlFor="recipe-search">{t('Find a recipe')}</label><RecipeSearchField id="recipe-search" value={search} onChange={setSearch} recipes={recipes} placeholder={t('Find a recipe')} /></div>
        <button type="button" className={`btn btn-secondary filter-btn meals-filters-btn ${filterCount ? 'active' : ''}`} aria-haspopup="dialog" aria-label={filterSortLabel(filterCount)} onClick={() => setShowFilters(true)}>
          <FilterIcon width={20} height={20} /><span className="meals-filters-label">{t('Filters')}</span>{filterCount > 0 && <span className="filter-badge" aria-hidden="true">{filterCount}</span>}
        </button>
      </>}
      {view === 'week' && <div className="meals-planner-controls">
        <h2 className="meals-week-range" aria-live="polite" aria-label={mealWeekRange(from, to, today)}>
          <span className="meals-week-range-full" aria-hidden="true">{mealWeekRange(from, to, today)}</span>
          <span className="meals-week-range-compact" aria-hidden="true">{mealWeekRange(from, to, today, false)}</span>
        </h2>
        {plannerControls}
      </div>}
      {view === 'restaurants' && <>
        {restaurantSearchField}
        <button type="button" className={`btn btn-secondary filter-btn meals-filters-btn ${restaurantFilter !== 'active' ? 'active' : ''}`} aria-haspopup="dialog" aria-label={filterSortLabel(restaurantFilter !== 'active' ? 1 : 0)} onClick={() => setShowRestaurantFilters(true)}><FilterIcon width={20} height={20} /><span className="meals-filters-label">{t('Filters')}</span>{restaurantFilter !== 'active' && <span className="filter-badge" aria-hidden="true">1</span>}</button>
      </>}
    </div>
    {authError && <p role="alert" className="field-error">{authError} <button className="link-btn" onClick={() => setTick(n => n + 1)}>{t('Retry')}</button></p>}
    {me && !admin && <p className="field-hint">{t('A grown-up plans the meals. You can rate recipes, add your order on a takeout night and mark a meal you cook as done.')}</p>}
    {view === 'week' ? <section role="tabpanel" aria-labelledby="meals-tab-week">
      {recipeError && <p className="field-error" role="alert">{t('The recipe library could not refresh.')} <button className="link-btn" onClick={() => setTick(n => n + 1)}>{t('Retry')}</button></p>}
      {mealError ? <LoadError what="the meal plan" error={mealError} onRetry={() => setTick(n => n + 1)} /> : !meals ? <p role="status">{t('Loading meals…')}</p>
        : <div className={agenda ? 'meal-week meal-agenda' : 'meal-week'} role="region" aria-label={t('Weekly meal plan')}>{days.map(date => {
          const isToday = date === today
          const open = DAILY_SLOTS.filter(slot => !bySlot.has(`${date}:${slot}`) && !polls.some(p => p.date === date && p.slot === slot))
          return <section key={date} id={`meal-day-${date}`} ref={isToday ? todayRef : undefined} className={`meal-day${isToday ? ' today' : ''}`} aria-labelledby={`meal-day-${date}-name`}>
            {agenda
              ? <h3 className="meal-day-head" id={`meal-day-${date}-name`}>{mealDayLabel(date, { weekday: 'long', month: 'short', day: 'numeric' })}{isToday && <span className="meal-today-label">{t('Today')}</span>}</h3>
              : <h3 className={`week-header-cell meal-day-head${isToday ? ' today' : ''}`} id={`meal-day-${date}-name`} aria-label={[mealDayLabel(date, { weekday: 'long', month: 'short', day: 'numeric' }), isToday && t('Today')].filter(Boolean).join(', ')}>
                <span className="wd" aria-hidden="true">{mealDayLabel(date, { weekday: 'short' })}</span><span className="dn" aria-hidden="true">{mealDayLabel(date, { day: 'numeric' })}</span></h3>}
            {MEAL_SLOTS.flatMap(slot => (bySlot.get(`${date}:${slot}`) ?? []).map(meal => ({ meal, slot }))).sort((a, b) => mealClock(a.meal, a.slot).localeCompare(mealClock(b.meal, b.slot))).map(({ meal, slot }) => mealRow(meal, date, slot))}
            {polls.filter(p => p.date === date).map(p => <button key={p.id} type="button" className="meal-poll" aria-haspopup="dialog" onClick={() => setOpenPoll(p.id)}><span><span aria-hidden="true">🗳</span> {t('Vote open')}</span><small>{p.question}</small></button>)}
            {admin && (agenda
              // Each empty slot as a small chip (a full day: one "Add", for a second dish); on the week's
              // columns, one button (dinner first, the slot families plan most). Any slot can hold more than one meal.
              ? <div className="meal-add-chips">{(open.length ? open : ['dinner' as MealSlot]).map(slot => <button key={slot} type="button" className="meal-add-chip" aria-label={t('Plan {meal} for {day}', { meal: tm(SLOT_WORD[slot]), day: mealDayLabel(date) })} onClick={() => setEditing({ meal: null, initial: { date, slot } })}><PlusIcon width={14} height={14} aria-hidden="true" /> {open.length ? tm(SLOT_LABEL[slot]) : t('Add')}</button>)}</div>
              : <button type="button" className="meal-add" aria-label={t('Plan a meal for {day}', { day: mealDayLabel(date) })} onClick={() => setEditing({ meal: null, initial: { date, slot: freeSlot(date) ?? 'dinner' } })}><PlusIcon width={16} height={16} aria-hidden="true" /> {open.includes('dinner') ? tm(SLOT_LABEL.dinner) : t('Add')}</button>)}
            {!admin && open.length === DAILY_SLOTS.length && MEAL_SLOTS.every(slot => !bySlot.has(`${date}:${slot}`)) && <p className="meal-empty">{t('Nothing planned')}</p>}
          </section>
        })}</div>}
      <PrepToday date={today} />{useItUp}
      {showReady && <ReadyToCook items={readyItems} recipes={recipes} admin={admin} reload={tick + refreshTick} onChanged={() => setTick(n => n + 1)} onClose={() => setShowReady(false)}
        onOpen={recipe => setRecipeSheet({ recipe })} onPlan={item => setEditing({ meal: null, initial: readyPlanDraft(item, recipes, today) })} />}
    </section> : view === 'restaurants' ? <RestaurantBinder controls={null} restaurants={shownRestaurants} search={restaurantSearch} filter={restaurantFilter} loaded={restaurantsLoaded} error={restaurantError} onRetry={() => setTick(n => n + 1)} onOpen={restaurant => setPlace({ restaurant, editing: false })} /> : <section role="tabpanel" aria-labelledby="meals-tab-recipes">
      {showFilters && <Sheet title={t('Filter and sort')} onClose={() => setShowFilters(false)} actions={<>
        {filterCount > 0 && <button type="button" className="btn btn-secondary" onClick={() => { setKind(''); setFilter('active'); setCategory(''); setLoved(''); setCooked('all'); setSort('name'); setTagIds([]) }}>{t('Clear filters')}</button>}
        <button type="button" className="btn btn-primary" onClick={() => setShowFilters(false)}>{tn(shownRecipes.length, 'Show {n} recipe', 'Show {n} recipes')}</button>
      </>}>{filters}</Sheet>}
      {activeTags.length > 0 && <div className="chip-row recipe-tag-chips" role="group" aria-label={t('Active recipe tags')}>
        {activeTags.map(tag => <button key={tag.id} type="button" className="chip" aria-label={t('Remove tag filter: {name}', { name: tag.name })}
          onClick={event => {
            if (activeTags.length === 1) clearTags(event.detail === 0)
            else {
              (event.currentTarget.nextElementSibling as HTMLElement | null)?.focus()
              setTagIds(ids => ids.filter(id => id !== tag.id))
            }
          }}><span>{tag.name}</span><XIcon width={16} height={16} aria-hidden="true" /></button>)}
        <button type="button" className="link-btn recipe-tag-action" onClick={event => clearTags(event.detail === 0)}>{t('Clear tags')}</button>
      </div>}
      {tagError && <p role="alert" className="field-error">{tagError} <button type="button" className="link-btn recipe-tag-action" onClick={() => setTick(n => n + 1)}>{t('Retry')}</button></p>}
      {recipeError && <LoadError what="recipes" error={recipeError} onRetry={() => setTick(n => n + 1)} />}
      {!recipesLoaded && !recipeError ? <p role="status">{t('Loading recipes…')}</p> : <>
        <p className="sr-only" role="status" aria-live="polite">{tn(shownRecipes.length, '{n} recipe', '{n} recipes')}</p>
        {shownRecipes.length === 0 && !recipeError && (() => {
          // Nothing found: add it right here (named what was searched), or loosen the filters.
          const filtered = !!(category || kind || loved || cooked !== 'all' || filter !== 'active' || tagIds.length)
          const archivedMatches = filter === 'active' && search.trim() ? recipes.filter(r => r.archived && recipeMatches(r, search)).length : 0
          const clear = () => { setKind(''); setFilter('active'); setCategory(''); setLoved(''); setCooked('all'); setTagIds([]) }
          return <div className="state-card recipe-empty">
            <p>{search.trim() ? t('No recipes match “{search}”.', { search: search.trim() }) : filtered ? t('No recipes match these filters.') : t('Your recipe library is ready. Add a recipe with ingredients to start planning.')}</p>
            {(admin || filtered || archivedMatches > 0) && <div className="recipe-empty-actions">
              {admin && <button type="button" className="btn btn-primary" onClick={() => setRecipeSheet({ recipe: null, name: search.trim() || undefined })}><PlusIcon width={16} height={16} aria-hidden="true" /> {t('Add a recipe')}</button>}
              {archivedMatches > 0 && <button type="button" className="btn btn-secondary" onClick={() => setFilter('all')}>{tn(archivedMatches, 'Show {n} archived recipe', 'Show {n} archived recipes')}</button>}
              {filtered && <button type="button" className="btn btn-secondary" onClick={clear}>{t('Clear filters')}</button>}
            </div>}
          </div>
        })()}
        <div className="recipe-library">{shownRecipes.map(recipe => <button key={recipe.id} className="recipe-card" onClick={() => setRecipeSheet({ recipe })}>
          {recipe.imageUrl && <RecipePhoto id={recipe.id} className="recipe-card-photo" />}
          <strong>{recipe.name}{recipe.kind && recipe.kind !== 'meal' && <span className="kit-tag">{recipeTypeLabel(recipe.kind, recipe.customType)}</span>}</strong><span>{[recipe.kind === 'basic' ? recipe.makes && t('Makes {amount}', { amount: recipe.makes }) : servingsLabel(recipe.defaultServings), tn(recipe.ingredients.length, '{n} ingredient', '{n} ingredients'), recipe.totalMinutes && minutesLabel(recipe.totalMinutes), recipe.archived && t('Archived')].filter(Boolean).join(' · ')}</span>{!!recipe.rating?.count && <Stars average={recipe.rating.average!} count={recipe.rating.count} />}{!!recipe.favoritedBy?.length && <span className="recipe-loved"><span aria-hidden="true">♥</span><EaterAvatars ids={recipe.favoritedBy} members={members} label={t('Favorite of')} /></span>}{recipe.description && <p>{recipe.description}</p>}
        </button>)}</div>
      </>}
    </section>}
    {showRestaurantFilters && <Sheet title={t('Filters')} onClose={() => setShowRestaurantFilters(false)} actions={<>
      {restaurantFilter !== 'active' && <button type="button" className="btn btn-secondary" onClick={() => setRestaurantFilter('active')}>{t('Clear filters')}</button>}
      <button type="button" className="btn btn-primary" onClick={() => setShowRestaurantFilters(false)}>{tn(shownRestaurants.length, 'Show {n} restaurant', 'Show {n} restaurants')}</button>
    </>}>{restaurantFilters}</Sheet>}
    {shownMeal && <PlannedMealSheet key={shownMeal.id} meal={shownMeal} recipes={recipes} me={me} startOrders={pendingOrders && shownMeal.id === pendingMeal} onRated={() => setTick(n => n + 1)} onClose={() => { setOpenMeal(null); setPendingMeal(null); setPendingOrders(false) }} onSaved={saved} />}
    {editing && <MealSheet meal={editing.meal} initial={editing.initial} recipes={recipes} admin={admin} owner={me?.owner} me={me} onChanged={() => setTick(n => n + 1)} onClose={() => setEditing(null)} onSaved={saved} onRecipe={recipe => setRecipeSheet({ recipe, readOnly: true })} />}
    {recipeSheet && <RecipeSheet key={recipeSheet.recipe?.id ?? 'new'} recipe={currentRecipe ?? null} name={recipeSheet.name} library={recipes} tagCatalog={tagCatalog} onTagChanged={tagChanged} typeCatalog={typeCatalog} onTypeChanged={typeChanged} onImport={() => setImporting({ url: '' })} admin={admin && !recipeSheet.readOnly} owner={ratingOwner(me)} onRated={() => setTick(n => n + 1)} onClose={() => setRecipeSheet(null)} onSaved={saved} onPlan={recipeSheet.readOnly || !admin ? undefined : recipe => { setRecipeSheet(null); setEditing({ meal: null, initial: { date: today, slot: 'dinner', recipe } }) }} />}
    {importing && me && <RecipeImportSheet url={importing.url} admin={admin} library={recipes} tagCatalog={tagCatalog} onTagChanged={tagChanged} typeCatalog={typeCatalog} onTypeChanged={typeChanged} onClose={() => setImporting(null)} onSaved={recipe => { setImporting(null); setTick(n => n + 1); setRecipeSheet({ recipe }) }} />}
    {managingTypes && admin && <RecipeTypeManager types={typeCatalog} onChange={typeChanged} onClose={() => setManagingTypes(false)} />}
    {managingTags && admin && <RecipeTagManager tags={tagCatalog ?? []} library={recipes} onRecipesChanged={() => setTick(n => n + 1)} onChange={tagChanged} onClose={() => setManagingTags(false)} />}
    {place && !place.editing && place.restaurant && <RestaurantSheet key={place.restaurant.id} restaurant={place.restaurant} admin={admin} onClose={() => setPlace(null)} onEdit={() => setPlace({ ...place, editing: true })}
      onPlan={async restaurant => {
        // A night out is for a dinner coming up: the first one in the next two weeks with nothing planned.
        const planned = await api.getMeals(today, moveMealDate(today, 13)).catch(() => [])
        const date = Array.from({ length: 14 }, (_, i) => moveMealDate(today, i)).find(d => !planned.some(m => m.date === d && m.slot === 'dinner')) ?? today
        setPlace(null); setEditing({ meal: null, initial: { date, slot: 'dinner', restaurant } })
      }}
      onOpenMeal={(id, date) => { setPlace(null); location.hash = `#/meals?date=${date}&meal=${encodeURIComponent(id)}` }}
      onSaved={saved => { setTick(n => n + 1); setPlace(saved && !saved.archived ? { restaurant: saved, editing: false } : null) }} />}
    {place?.editing && <RestaurantEditSheet restaurant={place.restaurant} onClose={() => setPlace(place.restaurant ? { ...place, editing: false } : null)} onSaved={saved => { setTick(n => n + 1); setPlace({ restaurant: saved, editing: false }) }} />}
    {openPoll && <PollSheet id={openPoll} onClose={() => { setOpenPoll(null); setTick(n => n + 1) }} />}
    {projection && <MealProjection from={from} to={to} admin={admin} onClose={() => setProjection(false)} />}
    </div>
    {/* The current tab's add action uses the shared FAB outside the scrolling page. */}
    {admin && fab && <AddButton fab add={addMeal} />}
  </>
}

/** The library's search, finishing names from the family's recipes as you type, like the shopping
 * list's add field: ↑/↓ and Enter or a tap fill in a name, Escape closes the list. */
function RecipeSearchField({ id, value, onChange, recipes, placeholder }: { id: string; value: string; onChange: (value: string) => void; recipes: Recipe[]; placeholder: string }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const needle = value.trim().toLocaleLowerCase()
  const found = open ? recipeSuggestions(recipes, value) : []
  // Nothing left to finish once the field holds the one name it would offer.
  const matches = found.length === 1 && found[0].name.toLocaleLowerCase() === needle ? [] : found
  const listId = `${id}-suggest`
  const pick = (name: string) => { onChange(name); setOpen(false); setActive(-1) }
  const close = () => { setOpen(false); setActive(-1) }
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && matches.length) {
      e.preventDefault()
      setActive(a => (e.key === 'ArrowDown' ? (a + 1) % matches.length : (a <= 0 ? matches.length : a) - 1))
    } else if (e.key === 'Enter' && matches[active]) {
      e.preventDefault()
      pick(matches[active].name)
    } else if (e.key === 'Escape' && matches.length) {
      e.stopPropagation()
      close()
    }
  }
  // The typed letters in bold within each name.
  const marked = (name: string) => {
    const at = name.toLocaleLowerCase().indexOf(needle)
    return at < 0 ? name : <>{name.slice(0, at)}<mark>{name.slice(at, at + needle.length)}</mark>{name.slice(at + needle.length)}</>
  }
  return <div className="item-add recipe-search-field">
    <input id={id} type="search" value={value} placeholder={placeholder} autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0}
      aria-controls={matches.length ? listId : undefined} aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
      onChange={e => { onChange(e.target.value); setOpen(true); setActive(-1) }} onKeyDown={onKeyDown} onBlur={close} />
    {matches.length > 0 && <ul id={listId} role="listbox" aria-label={t('Suggestions')} className="item-suggest">
      {matches.map((recipe, i) => <li key={recipe.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'active' : undefined}
        onMouseDown={e => e.preventDefault()} onClick={() => pick(recipe.name)}>
        <span className="item-suggest-name">{marked(recipe.name)}</span>
        {recipe.kind && recipe.kind !== 'meal' && <span className="item-suggest-hint">{recipeTypeLabel(recipe.kind, recipe.customType)}</span>}
      </li>)}
    </ul>}
  </div>
}
