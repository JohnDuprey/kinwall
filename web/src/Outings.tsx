// Outings (docs/using/outings.md; server: routes/outings.ts): things to do and places to go, kept
// apart from the calendar. The tab has Upcoming and Places with filters; each outing opens a sheet
// where everyone marks interest (👀 / ⭐) and a parent can add it to the calendar. Home's Board has an
// Outings button next to Polls that opens a tray (this weekend, coming up).
//
// Who does what: a parent's device everything; a kid's own device adds outings, edits the ones it
// added and marks interest only for that kid (grown-ups-only outings aren't listed there); a shared
// wall marks interest after picking who. The server checks all of it too.
import { useEffect, useId, useLayoutEffect, useState, type ReactNode } from 'react'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { actingMember } from './actingAs.ts'
import { useDialog } from './dialog.tsx'
import { Switch, filterSortLabel, LoadError, Segmented } from './a11y.tsx'
import Sheet from './Sheet.tsx'
import PickField, { Choose } from './PickField.tsx'
import { Face } from './Face'
import { ChevronRight, FilterIcon, LinkIcon, PlusIcon } from './icons.tsx'
import { todayKeyInTz } from './date.ts'
import { formatTime } from './timeFormat.ts'
import { DAY, formatDate, MONTH_DAY, t, tn } from './i18n.ts'
import { mapHref, parsePrice } from './restaurants.ts'
import { hashQuery, withHashParam } from './hashQuery.ts'
import { tellAppHere } from './native.ts'
import { SHORT_LANDSCAPE, useIsPhone, useMediaQuery } from './useIsPhone.ts'
import { addDays, FOR_BOXES, interestOf, type ForBox } from './outing-rules.ts'
import { audienceLabel, boxLabel, filterChips, placeSections, priceLabel, reallyCount, shownOutings, startFilters, timeLabel, trayRows, upcomingSections, whenLabel, type Cost, type Filters, type When } from './outings.ts'
import type { CalendarEntry, Member, Outing, OutingAudience, OutingCategory, OutingFeed, OutingIdea, OutingIdeas, OutingInput, OutingPile } from './types.ts'
import './meals.css'
import './outings.css'

const CHANGED = 'kinwall:outings'
/** Tells every outings list, sheet and tray on this screen to read again. */
const changed = () => window.dispatchEvent(new Event(CHANGED))

/** Outings and their categories, kept fresh: on a change here, on the app's refresh, never while off. */
export function useOutings() {
  const { settings, refreshTick } = useApp()
  const on = settings.features.outings !== false
  const [data, setData] = useState<{ outings: Outing[]; categories: OutingCategory[] } | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    if (!on) return
    let canceled = false
    Promise.all([api.getOutings(), api.getOutingCategories()])
      .then(([outings, categories]) => { if (!canceled) { setData({ outings, categories }); setError('') } })
      .catch(e => { if (!canceled) setError(e instanceof Error ? e.message : t('Could not load outings.')) })
    return () => { canceled = true }
  }, [on, refreshTick, tick])
  return { outings: on ? data?.outings ?? [] : [], categories: data?.categories ?? [], loaded: !!data, error, retry: () => setTick(t => t + 1) }
}

/** Ideas (GET /api/outings/ideas): ready-made picks, fresh like the list. */
function useOutingIdeas(): OutingIdeas | null {
  const { settings, refreshTick } = useApp()
  const on = settings.features.outings !== false
  const [ideas, setIdeas] = useState<OutingIdeas | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    if (!on) return
    let canceled = false
    api.getOutingIdeas().then(x => { if (!canceled) setIdeas(x) }).catch(() => { /* keep the last ones */ })
    return () => { canceled = true }
  }, [on, refreshTick, tick])
  return on ? ideas : null
}

const EN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const weekdayName = (i: number) => formatDate(new Date(2026, 0, 4 + i), { weekday: 'long' }) // Jan 4, 2026 was a Sunday
/** An idea card's words in the current language. The cards come from outing-rules.ts (shared with
 * the server, so in English): this rebuilds each from its key, else shows the English. */
function ideaWords(i: OutingIdea, today: string): { title: string; note: string | null } {
  const range = i.note && /^(.+) to (.+)$/.exec(i.note)
  if (i.key.startsWith('open-')) {
    const day = formatDate(new Date(`${i.key.slice(5)}T12:00:00`), { weekday: 'long' })
    const part = / (morning|afternoon|evening) is open$/.exec(i.title)?.[1]
    const title = part === 'morning' ? t('{day} morning is open', { day }) : part === 'afternoon' ? t('{day} afternoon is open', { day }) : part === 'evening' ? t('{day} evening is open', { day }) : t('{day} is open', { day })
    return { title, note: range ? t('{from} to {to}', { from: range[1], to: range[2] }) : i.note }
  }
  if (i.key === 'rain') {
    const n = EN_DAYS.indexOf(/^Rain (\w+):/.exec(i.title)?.[1] ?? '')
    return { title: n < 0 ? i.title : t('Rain {day}: indoor ideas', { day: weekdayName(n) }), note: i.note }
  }
  if (i.key === 'next-month') {
    const month = new Date(`${today.slice(0, 7)}-15T12:00:00Z`); month.setUTCMonth(month.getUTCMonth() + 1)
    const need = Number(/^(\d+) need/.exec(i.note ?? '')?.[1])
    return { title: t('In {month}', { month: formatDate(month, { month: 'long' }, 'UTC') }), note: need ? tn(need, '{n} needs tickets ahead', '{n} need tickets ahead') : i.note }
  }
  const fixed: Record<string, string> = { weekend: t('This weekend'), 'next-weekend': t('Nothing planned next weekend'), free: t('Free things'), 'date-night': t('Date night'), 'a-while': t('Haven’t been in a while'), surprise: t('Surprise me') }
  return { title: fixed[i.key] ?? i.title, note: i.note === 'Places you want to go' ? t('Places you want to go') : i.note }
}

/** The idea cards: a heading per question ("Saturday is open"), and the outings that answer it. */
function IdeaCards({ data, categories, today, onOpen, max, perCard }: { data: OutingIdeas; categories: OutingCategory[]; today: string; onOpen: (o: Outing) => void; max?: number; perCard?: number }) {
  const byId = new Map(data.outings.map(o => [o.id, o]))
  const cards = data.ideas.slice(0, max)
  if (!cards.length) return <p className="state-card">{t('No ideas yet. Add a few outings and places, and mark the ones you like.')}</p>
  return <div className="outing-ideas">{cards.map(i => { const w = ideaWords(i, today); return <section key={i.key} className="outing-idea" aria-labelledby={`idea-${i.key}`}>
    <h3 id={`idea-${i.key}`}><span aria-hidden="true">{i.emoji}</span> {w.title}{w.note && <small> · {w.note}</small>}</h3>
    <div className="outing-list">{i.outingIds.slice(0, perCard).map(id => byId.get(id)).filter((o): o is Outing => !!o).map(o => <OutingRow key={o.id} o={o} categories={categories} today={today} compact onOpen={onOpen} />)}</div>
  </section> })}</div>
}

/** What this device may do: a parent everything, a kid's own device add and edit its own, a wall neither. */
function useWho() {
  const { members, parentDevice, meMemberId, settings } = useApp()
  const kidId = !parentDevice && meMemberId && members.find(m => m.id === meMemberId)?.grownUp === false ? meMemberId : null
  const today = todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { kidId, parent: parentDevice, canAdd: parentDevice || !!kidId, canEdit: (o: Outing) => parentDevice || (!!kidId && o.addedBy === kidId), today }
}

/** A PickField with its label shown above it, like the other fields. */
function LabeledPick(props: Parameters<typeof PickField>[0]) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{props.label}</label><PickField id={id} {...props} /></div>
}

const emojiOf = (o: Outing, categories: OutingCategory[]) => categories.find(c => c.id === o.categoryId)?.emoji || (o.kind === 'place' ? '📍' : '🎟')

/** Small faces of who marked it, with ⭐ / 👀 words beside them. */
function Marks({ o, members }: { o: Outing; members: Member[] }) {
  const who = o.interest.map(i => ({ m: members.find(x => x.id === i.memberId), level: i.level })).filter(x => x.m)
  if (!who.length) return null
  const stars = reallyCount(o), eyes = who.length - stars
  const words = [stars && `⭐ ${stars}`, eyes && `👀 ${eyes}`].filter(Boolean).join(' ')
  return <span className="outing-marks" role="img" aria-label={who.map(x => x.level === 'really' ? t('{name} really wants to go', { name: x.m!.name }) : t('{name} is interested', { name: x.m!.name })).join(', ')}>
    <span className="outing-faces" aria-hidden="true">{who.slice(0, 4).map(x => <Face key={x.m!.id} m={x.m!} />)}</span>
    <span aria-hidden="true" className="outing-marks-n">{words}</span>
  </span>
}

/** One outing in a list: its emoji, name, when and where, cost and who it's for, and who marked it. */
function OutingRow({ o, categories, onOpen, today, compact = false }: { o: Outing; categories: OutingCategory[]; onOpen: (o: Outing) => void; today: string; compact?: boolean }) {
  const { members } = useApp()
  const price = priceLabel(o)
  const who = audienceLabel(o, members)
  const ticket = !o.gotTickets && o.buyBy && o.buyBy >= today ? t('Get tickets by {date}', { date: formatDate(new Date(`${o.buyBy}T12:00:00`), MONTH_DAY) }) : !o.gotTickets && o.ticketsOnSaleAt && o.ticketsOnSaleAt.slice(0, 10) >= today ? t('Tickets not on sale yet') : o.gotTickets ? t('✓ We have tickets') : null
  return <button type="button" className={`outing-row ${compact ? 'outing-row-compact' : ''}`} aria-haspopup="dialog" onClick={() => onOpen(o)}>
    <span className="outing-emoji" aria-hidden="true">{emojiOf(o, categories)}</span>
    <span className="outing-row-main">
      <strong>{o.title}</strong>
      <span className="outing-row-meta">{[whenLabel(o, today), o.placeName].filter(Boolean).join(' · ')}</span>
      {o.canceled && <span className="outing-canceled">{t('Canceled')}</span>}
      {!compact && (price || who || ticket || o.calendarEventId) && <span className="outing-tags">
        {price && <span className="chip chip-static">{price}</span>}
        {who && <span className="chip chip-static">{who}</span>}
        {ticket && <span className="chip chip-static outing-ticket">🎟 {ticket}</span>}
        {o.calendarEventId && <span className="chip chip-static">{t('📅 On our calendar')}</span>}
      </span>}
    </span>
    <Marks o={o} members={members} />
    <ChevronRight />
  </button>
}

/** New items from the community calendars (grown-ups' devices only): "New from <calendar> (N)", folded
 * until opened, each with Keep (it joins the list) and Not for us (hidden for good). */
function Pile({ categories, today, onOpen }: { categories: OutingCategory[]; today: string; onOpen: (o: Outing) => void }) {
  const { refreshTick, toast } = useApp()
  const [pile, setPile] = useState<OutingPile>([])
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    let canceled = false
    api.getOutingPile().then(p => { if (!canceled) setPile(p) }).catch(() => { /* no pile shown */ })
    return () => { canceled = true }
  }, [refreshTick, tick])
  const decide = async (o: Outing, keep: boolean) => {
    setBusy(o.id)
    try { await api.decidePileItem(o.id, keep); changed(); toast(keep ? t('Kept: {title}', { title: o.title }) : t('Not for us: {title}', { title: o.title })) } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) } finally { setBusy(null) }
  }
  const toggle = (id: string) => setOpen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  return <>{pile.map(({ feed, outings }) => {
    const shown = open.has(feed.id)
    return <section key={feed.id} className="outing-pile" aria-labelledby={`pile-${feed.id}`}>
      <button type="button" id={`pile-${feed.id}`} className="outing-pile-head" aria-expanded={shown} aria-controls={`pile-list-${feed.id}`} onClick={() => toggle(feed.id)}>
        <span aria-hidden="true">📥</span><span className="outing-pile-title">{t('New from {name} ({n})', { name: feed.name, n: outings.length })}</span><ChevronRight className={shown ? 'outing-pile-open' : ''} />
      </button>
      {shown && <ul className="outing-pile-list" id={`pile-list-${feed.id}`}>
        {outings.map(o => <li key={o.id} className="outing-pile-row">
          <button type="button" className="outing-pile-item" aria-haspopup="dialog" onClick={() => onOpen(o)}>
            <span className="outing-emoji" aria-hidden="true">{emojiOf(o, categories)}</span>
            <span className="outing-row-main"><strong>{o.title}</strong><span className="outing-row-meta">{[whenLabel(o, today), o.placeName].filter(Boolean).join(' · ')}</span></span>
          </button>
          <span className="outing-pile-btns">
            <button type="button" className="btn btn-primary" disabled={busy === o.id} aria-label={t('Keep {title}', { title: o.title })} onClick={() => void decide(o, true)}>{t('Keep')}</button>
            <button type="button" className="btn btn-secondary" disabled={busy === o.id} aria-label={t('{title}: not for us', { title: o.title })} onClick={() => void decide(o, false)}>{t('Not for us')}</button>
          </span>
        </li>)}
      </ul>}
    </section>
  })}</>
}

/** The Outings tab. */
export default function Outings() {
  const { members } = useApp()
  const who = useWho()
  const { outings, categories, loaded, error, retry } = useOutings()
  const [view, setView] = useState<'upcoming' | 'place' | 'ideas'>('upcoming')
  const ideas = useOutingIdeas()
  // A kid's own device starts on "for me" (whose device it is can arrive after the first render).
  const [picked, setFilters] = useState<Filters | null>(null)
  const filters = picked ?? startFilters(who.kidId)
  const [filtering, setFiltering] = useState(false)
  const [open, openOne] = useState<string | null>(linkedOuting)
  const [editing, setEditing] = useState<Outing | 'new' | null>(null)
  const [cats, setCats] = useState(false)
  useLayoutEffect(dropOutingLink, []) // before the opened sheet's history entry (Sheet's useEffect)
  // A link while Outings is open (the bell, the Board's tray, an event) opens that outing too.
  useEffect(() => {
    const read = () => { const id = linkedOuting(); dropOutingLink(); if (id) openOne(id) }
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const linked = open ? outings.find(o => o.id === open) : null
  useEffect(() => { if (linked?.kind) setView(v => v === 'ideas' ? v : linked.kind) }, [linked?.kind])

  const kind = view === 'place' ? 'place' : 'upcoming'
  const shown = shownOutings(outings, kind, filters, members, who.today, who.kidId)
  const sections = view === 'place' ? placeSections(shown) : upcomingSections(shown, who.today)
  const chips = filterChips(kind === 'place' ? { ...filters, when: 'any' } : filters, members, categories)
  const sideways = useMediaQuery(SHORT_LANDSCAPE)
  const phone = useIsPhone() || sideways // the add button moves to the + button
  return <div className="meals-view outings-view scroll-y">
    <div className="meals-heading"><div><h1>{t('Outings')}</h1><p className="field-hint">{t('Things to do and places to go. Mark what you’d like to do.')}</p></div>
      {who.canAdd && !phone && <div className="meal-actions"><button className="btn btn-primary" onClick={() => setEditing('new')}><PlusIcon /> {t('Add')}</button></div>}
    </div>
    {who.canAdd && phone && <button type="button" className="fab" onClick={() => setEditing('new')} aria-haspopup="dialog" aria-label={t('Add an outing')}><PlusIcon /></button>}
    <div className="outings-tabs-row">
      <Segmented tabs idBase="outings-tab" label={t('Outings sections')} value={view} onChange={setView} options={[{ key: 'upcoming', label: t('Upcoming') }, { key: 'place', label: t('Places') }, { key: 'ideas', label: t('Ideas') }]} />
      {view !== 'ideas' && <button type="button" className={`icon-btn filter-btn ${chips.length ? 'active' : ''}`} aria-haspopup="dialog" aria-label={filterSortLabel(chips.length)} onClick={() => setFiltering(true)}><FilterIcon width={20} height={20} />{chips.length > 0 && <span className="filter-badge" aria-hidden="true">{chips.length}</span>}</button>}
    </div>
    {view === 'ideas' ? <section role="tabpanel" aria-labelledby="outings-tab-ideas">
      <p className="field-hint">{t('Picks from what’s saved, the family calendar’s busy times and the forecast. They change as you mark things.')}</p>
      {!ideas ? <p role="status">{t('Loading ideas…')}</p> : <IdeaCards data={ideas} categories={categories} today={who.today} onOpen={x => openOne(x.id)} />}
    </section> : <section role="tabpanel" aria-labelledby={`outings-tab-${view}`}>
      {chips.length > 0 && <div className="outing-filter-bar">
        {chips.map(c => <button key={c.label} type="button" className="btn btn-secondary outing-chip" aria-label={t('Remove filter: {label}', { label: c.label })} onClick={() => setFilters(c.without)}>{c.label} <span aria-hidden="true">✕</span></button>)}
      </div>}
      {who.parent && view === 'upcoming' && <Pile categories={categories} today={who.today} onOpen={x => openOne(x.id)} />}
      {error && <LoadError what="outings" error={error} onRetry={retry} />}
      {!loaded && !error ? <p role="status">{t('Loading outings…')}</p> : <>
        <p className="field-hint" role="status">{view === 'place' ? tn(shown.length, '{n} place', '{n} places') : tn(shown.length, '{n} outing', '{n} outings')}</p>
        {!shown.length && <p className="state-card">{chips.length ? t('Nothing matches these filters.') : view === 'place'
          ? t('Keep the places you like to go here: parks, beaches, museums. Mark the ones you want to try.')
          : t('Keep things to do here: a fair, a concert, a movie coming out, a class. Mark what you’d like to do.')}</p>}
        {sections.map(s => <section key={s.key} className="outing-section" aria-labelledby={`outing-sec-${s.key}`}>
          <h2 id={`outing-sec-${s.key}`}>{s.title}</h2>
          <div className="outing-list">{s.outings.map(o => <OutingRow key={o.id} o={o} categories={categories} today={who.today} onOpen={x => openOne(x.id)} />)}</div>
        </section>)}
      </>}
    </section>}
    {filtering && <FiltersSheet value={filters} place={view === 'place'} categories={categories} count={(f: Filters) => shownOutings(outings, kind, f, members, who.today, who.kidId).length}
      onEditCategories={who.parent ? () => { setFiltering(false); setCats(true) } : undefined} onClose={() => setFiltering(false)} onApply={f => { setFilters(f); setFiltering(false) }} />}
    {open && <OutingSheet id={open} onClose={() => openOne(null)} onEdit={o => setEditing(o)} />}
    {editing && <OutingEditSheet outing={editing === 'new' ? null : editing} kind={kind} categories={categories} onClose={() => setEditing(null)} onSaved={o => { setEditing(null); if (view !== 'ideas') setView(o.kind); openOne(o.id) }} />}
    {cats && <CategoriesSheet categories={categories} onClose={() => setCats(false)} />}
  </div>
}

/** A link into Outings (#/outings?outing=<id>): the outing it opens. */
const linkedOuting = () => (location.hash.startsWith('#/outings') ? hashQuery(location.hash).get('outing') : null)
/** Takes the link out of the address once it's read. Left in, closing the sheet steps back
 * (sheetHistory.ts) onto the entry that still has it, and the outing opens again: you could never
 * leave it. Called before the sheet's own history entry is made (a layout effect, or the
 * hashchange). A tap opens a sheet without touching the address. */
function dropOutingLink() {
  if (!linkedOuting()) return
  history.replaceState(history.state, '', withHashParam(location.hash, 'outing', null))
  tellAppHere()
}

/** Filters: when, categories, who it's for (a person's boxes), marked by, cost. */
function FiltersSheet({ value, place, categories, count, onClose, onApply, onEditCategories }: {
  value: Filters; place: boolean; categories: OutingCategory[]; count: (f: Filters) => number; onClose: () => void; onApply: (f: Filters) => void; onEditCategories?: () => void
}) {
  const { members } = useApp()
  const who = useWho()
  const id = useId()
  const [f, setF] = useState(value)
  const person = members.find(m => m.id === f.who)
  const n = count(f)
  return <Sheet title={t('Filter and sort')} onClose={onClose} actions={<>
    <button className="btn btn-secondary" onClick={() => setF({ ...startFilters(null) })}>{t('Clear')}</button>
    <button className="btn btn-primary" onClick={() => onApply(f)}>{place ? tn(n, 'Show {n} place', 'Show {n} places') : tn(n, 'Show {n} outing', 'Show {n} outings')}</button>
  </>}>
    {!place && <div className="field"><label htmlFor={`${id}-when`}>{t('When')}</label><Choose hideLabel label={t('When')} id={`${id}-when`} value={f.when} onChange={next => setF({ ...f, when: next as When })}
      options={[
        { value: 'any', label: t('Any time') },
        { value: 'weekend', label: t('This weekend') },
        { value: 'week', label: t('Next 7 days') },
        { value: 'month', label: t('Next 30 days') },
        { value: 'past', label: t('Past') },
      ]} /></div>}
    <LabeledPick label={t('Categories')} multiple none={t('Any')} value={f.categoryIds} onChange={v => setF({ ...f, categoryIds: v })} options={categories.map(c => ({ value: c.id, label: c.name, lead: <span aria-hidden="true">{c.emoji}</span> }))} />
    <div className="field"><label htmlFor={`${id}-who`}>{t('Who it’s for')}</label><Choose hideLabel label={t('Who it’s for')} id={`${id}-who`} value={f.who} onChange={next => setF({ ...f, who: next, boxes: [...FOR_BOXES] })} sheet
      options={[
        { value: '', label: t('Anyone') },
        ...members.map(m => ({ value: m.id, label: m.name })),
      ]} /></div>
    {person && <fieldset className="meal-fieldset outing-boxes chip-row"><legend className="sr-only">{t('What counts as for {name}', { name: person.name })}</legend>
      {FOR_BOXES.map(b => <button key={b} type="button" className={f.boxes.includes(b) ? 'chip active' : 'chip'} aria-pressed={f.boxes.includes(b)} onClick={() => setF({ ...f, boxes: !f.boxes.includes(b) ? FOR_BOXES.filter(x => x === b || f.boxes.includes(x)) : f.boxes.filter(x => x !== b) as ForBox[] })}>{boxLabel(b, person)}</button>)}
    </fieldset>}
    <div className="field"><label htmlFor={`${id}-marked`}>{t('Marked by')}</label><Choose hideLabel label={t('Marked by')} id={`${id}-marked`} value={f.markedBy} onChange={next => setF({ ...f, markedBy: next })} sheet
      options={[
        { value: '', label: t('Anyone or no one') },
        { value: 'any', label: t('Someone marked it') },
        { value: 'really', label: t('⭐ Really want to go') },
        ...(who.kidId ? [{ value: who.kidId, label: t('Me') }] : []),
        ...members.filter(m => m.id !== who.kidId).map(m => ({ value: m.id, label: m.name })),
      ]} /></div>
    <div className="field"><label htmlFor={`${id}-cost`}>{t('Cost')}</label><Choose hideLabel label={t('Cost')} id={`${id}-cost`} value={f.cost} onChange={next => setF({ ...f, cost: next as Cost })}
      options={[
        { value: 'any', label: t('Any cost') },
        { value: 'free', label: t('Free only') },
        { value: '10', label: t('Under ${amount}', { amount: 10 }) },
        { value: '25', label: t('Under ${amount}', { amount: 25 }) },
      ]} /></div>
    {onEditCategories && <button type="button" className="link-btn" onClick={onEditCategories}>{t('Edit categories')}</button>}
  </Sheet>
}

const longDay = (d: string) => formatDate(new Date(`${d}T12:00:00`), DAY)

/** One outing: when, where, cost, tickets, who it's for, interest marks, and (parents) Add to our calendar. */
export function OutingSheet({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit?: (o: Outing) => void }) {
  const { members, meMemberId, actingMemberId, toast, refreshTick, settings } = useApp()
  const who = useWho()
  const dialog = useDialog()
  const [o, setO] = useState<Outing | null>(null)
  const [categories, setCategories] = useState<OutingCategory[]>([])
  const [missing, setMissing] = useState(false)
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [calendar, setCalendar] = useState(false)
  const [someoneElse, setSomeoneElse] = useState(false) // a parent's own device: mark for someone else
  // A member's own device marks only for them; a wall marks for the person picked in its header
  // (until it goes idle), else asks; a parent's device starts on its owner.
  const lockedTo = !who.parent && meMemberId ? meMemberId : actingMember(actingMemberId, members)?.id ?? null
  const [picked, setMarker] = useState<string | null>(who.parent ? meMemberId : null)
  const marker = lockedTo ?? picked
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    let canceled = false
    Promise.all([api.getOuting(id), api.getOutingCategories()]).then(([x, c]) => { if (!canceled) { setO(x); setCategories(c) } }).catch(() => { if (!canceled) setMissing(true) })
    return () => { canceled = true }
  }, [id, refreshTick, tick])
  if (missing) return <Sheet title={t('Outing')} onClose={onClose}><p className="state-card">{t('This outing isn’t here anymore.')}</p></Sheet>
  if (!o) return <Sheet title={t('Outing')} onClose={onClose}><p role="status">{t('Loading…')}</p></Sheet>
  const name = (memberId: string | null) => members.find(m => m.id === memberId)?.name ?? t('Someone')
  const category = categories.find(c => c.id === o.categoryId)
  const run = async (work: () => Promise<Outing | null>, done: string | null) => {
    setBusy(true)
    try { const saved = await work(); if (saved) setO(saved); changed(); if (done) toast(done) } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) } finally { setBusy(false) }
  }
  const mark = (level: 'interested' | 'really') => {
    if (!marker) return
    const next = interestOf(o, marker) === level ? null : level // tapping your mark again clears it
    void run(() => api.markOuting(o.id, marker, next), next === 'really' ? t('{name} really wants to go', { name: name(marker) }) : next ? t('{name} is interested', { name: name(marker) }) : t('Cleared {name}’s mark', { name: name(marker) }))
    if (!lockedTo && !who.parent) setMarker(null) // a shared wall: ready for the next person
  }
  const more = async (action: string) => {
    if (action === 'edit') onEdit?.(o)
    if (action === 'archive') void run(() => api.updateOuting(o.id, { archived: !o.archived }), o.archived ? t('Back on the list') : t('Marked “Not for us”'))
    if (action === 'been') void run(() => api.updateOuting(o.id, { visitStatus: 'been', lastVisitedOn: who.today }), t('Marked as been there today'))
    if (action === 'tickets') void run(() => api.updateOuting(o.id, { gotTickets: !o.gotTickets }), o.gotTickets ? t('Tickets unmarked') : t('Marked: we have tickets'))
    if (action === 'delete' && await dialog.confirm({ title: t('Delete “{title}”?', { title: o.title }), body: t('It and everyone’s marks go away. Its calendar event stays.'), confirmLabel: t('Delete outing'), danger: true })) {
      void run(async () => { await api.deleteOuting(o.id); onClose(); return null }, t('Outing deleted'))
    }
  }
  const mine = marker ? interestOf(o, marker) : null
  const price = priceLabel(o)
  const tz = settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const canEdit = who.canEdit(o)
  const options = [
    canEdit && onEdit && ({ value: 'edit', label: t('Edit') }),
    canEdit && o.kind === 'place' && ({ value: 'been', label: t('We went today') }),
    who.parent && o.gotTickets && ({ value: 'tickets', label: t('We don’t have tickets') }),
    canEdit && ({ value: 'archive', label: o.archived ? t('Put it back on the list') : t('Not for us') }),
    who.parent && ({ value: 'delete', label: t('Delete outing…') }),
  ].filter(Boolean)
  const actions = <>
    {canEdit && onEdit && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void more('edit')}>{t('Edit')}</button>}
    {who.parent && o.kind === 'upcoming' && !o.gotTickets && (o.ticketsUrl || o.buyBy || o.ticketsOnSaleAt) && <button className="btn btn-secondary" disabled={busy} onClick={() => void more('tickets')}>{t('🎟 We have tickets')}</button>}
    {who.parent && !o.calendarEventId && <button className="btn btn-primary outing-cal-btn" disabled={busy} onClick={() => setCalendar(true)}>{t('Add to our calendar')}</button>}
  </>
  const facts: [string, ReactNode][] = [
    // One day: its date once ("Sat, Oct 17, 10 AM – 4 PM"); Today and Tomorrow keep the word and add the date.
    ['📅', o.kind === 'upcoming' && o.startsOn && !o.endsOn ? ([who.today, addDays(who.today, 1)].includes(o.startsOn) ? `${whenLabel(o, who.today)} · ${longDay(o.startsOn)}` : [longDay(o.startsOn), timeLabel(o)].filter(Boolean).join(', ')) : whenLabel(o, who.today)],
    ...(o.placeName || o.address ? [['📍', <>{[o.placeName, o.address].filter(Boolean).join(', ')}{(o.address || o.placeName) && <> <a className="btn btn-secondary outing-map-btn" href={mapHref([o.placeName, o.address].filter(Boolean).join(', '))} target="_blank" rel="noopener noreferrer" aria-label={t('Map: {place}', { place: o.placeName || o.address || '' })}>{t('Map')}</a></>}</>] as [string, ReactNode]] : []),
    ...(price || o.priceNote ? [['💵', [o.priceCents === 0 ? price : price && t('From {price}', { price }), o.priceNote].filter(Boolean).join(' · ')] as [string, ReactNode]] : []),
    ...(o.kind === 'upcoming' && (o.ticketsOnSaleAt || o.buyBy || o.ticketsUrl || o.gotTickets) ? [['🎟', <>{[
      o.gotTickets && t('✓ We have tickets'),
      !o.gotTickets && o.ticketsOnSaleAt && t('Tickets on sale {date} at {time}', { date: longDay(o.ticketsOnSaleAt.slice(0, 10)), time: formatTime(o.ticketsOnSaleAt, tz) }),
      !o.gotTickets && o.buyBy && t('Get tickets or sign up by {date}', { date: longDay(o.buyBy) }),
    ].filter(Boolean).join(' · ')}{o.ticketsUrl && <> · <a href={o.ticketsUrl} target="_blank" rel="noopener noreferrer">{t('Ticket page')}</a></>}</>] as [string, ReactNode]] : []),
    ...(o.calendarEventId && o.calendarEventStart ? [['🗓', <>{t('On our calendar: {date}', { date: longDay(o.calendarEventStart.length === 10 ? o.calendarEventStart : new Date(o.calendarEventStart).toLocaleDateString('en-CA', { timeZone: tz })) })} · <a href={`#/calendar?event=${encodeURIComponent(o.calendarEventId)}&at=${o.calendarEventStart.slice(0, 10)}`} onClick={onClose}>{t('Open the event')}</a></>] as [string, ReactNode]] : []),
    ...(o.kind === 'place' && o.visitStatus ? [['🏡', o.visitStatus === 'been' ? (o.lastVisitedOn ? t('Been there, last on {date}', { date: longDay(o.lastVisitedOn) }) : t('Been there')) : t('Want to go')] as [string, ReactNode]] : []),
  ]
  return <Sheet title={`${emojiOf(o, categories)} ${o.title}`} onClose={onClose} actions={actions}>
    {o.canceled && <p className="state-card outing-canceled-note" role="note">{t('❌ Canceled: its community calendar called it off.')}</p>}
    <p className="outing-meta">{[category?.name, audienceLabel(o, members), o.addedBy && t('Added by {name}', { name: name(o.addedBy) }), o.feedId && !o.addedBy && t('From a community calendar'), o.archived && t('Not for us')].filter(Boolean).join(' · ')}</p>
    <ul className="outing-facts">{facts.map(([icon, text], i) => <li key={i}><span aria-hidden="true">{icon}</span><span>{text}</span></li>)}</ul>
    <section className="outing-interest" aria-label={t('Who wants to go')}>
      {/* A parent's own device marks for its owner without asking; Someone else opens the names. */}
      {!lockedTo && who.parent && meMemberId && !someoneElse ? <p className="poll-voting-as"><Face m={members.find(m => m.id === marker) ?? { name: '?', color: 'var(--bg-alt)' }} /> {t('Marking for {name}', { name: name(marker) })} <button type="button" className="link-btn" onClick={() => setSomeoneElse(true)}>{t('Someone else')}</button></p>
        : lockedTo ? <p className="poll-voting-as"><Face m={members.find(m => m.id === lockedTo) ?? { name: '?', color: 'var(--bg-alt)' }} /> {t('Marking for {name}', { name: name(lockedTo) })}</p>
        : <div className="poll-who">
          <p className="poll-who-label" id={`outing-who-${o.id}`}>{marker ? t('Marking for {name}', { name: name(marker) }) : t('Who? Tap your name.')}</p>
          <div className="poll-who-row" role="group" aria-labelledby={`outing-who-${o.id}`}>
            {members.map(m => <button key={m.id} type="button" className={`news-who-btn poll-who-btn ${marker === m.id ? 'active' : ''}`} aria-pressed={marker === m.id} onClick={() => setMarker(m.id)}>
              <Face m={m} /><span>{m.name}</span>
            </button>)}
          </div>
        </div>}
      <div className="outing-interest-btns">
        <button type="button" className="btn btn-secondary outing-level" aria-pressed={mine === 'interested'} disabled={!marker || busy} onClick={() => mark('interested')}><span aria-hidden="true">👀</span> {t('Interested')}</button>
        <button type="button" className="btn btn-secondary outing-level" aria-pressed={mine === 'really'} disabled={!marker || busy} onClick={() => mark('really')}><span aria-hidden="true">⭐</span> {t('Really want to go')}</button>
      </div>
      {o.interest.length > 0 && <ul className="outing-marked">{o.interest.map(i => { const m = members.find(x => x.id === i.memberId); return m && <li key={i.memberId}><Face m={m} /> {i.level === 'really' ? t('{name} ⭐ really wants to go', { name: m.name }) : t('{name} 👀 is interested', { name: m.name })}</li> })}</ul>}
    </section>
    {o.notes && <section className="restaurant-section"><h3>{t('Details')}</h3><p className="meal-prose">{o.notes}</p></section>}
    {o.url && <p><a className="btn btn-secondary outing-link" href={o.url} target="_blank" rel="noopener noreferrer"><LinkIcon /> {t('More info')}</a></p>}
    {options.length > 0 && <div className="sheet-danger-zone choice-actions" role="group" aria-label={t('Outing actions')}>
      {options.map(option => option && option.value !== 'edit' && <button type="button" key={option.value} className={/delete|archive/.test(option.value) ? 'link-btn link-danger' : 'btn btn-secondary'} disabled={busy} onClick={() => void more(option.value)}>{option.label}</button>)}
    </div>}
    {calendar && <OutingCalendarSheet outing={o} onClose={() => setCalendar(false)} onSaved={x => { setO(x); changed(); setCalendar(false) }} />}
  </Sheet>
}

type Draft = Omit<OutingInput, 'priceCents'> & { title: string; price: string; free: boolean; run: boolean; sale: string }
const toDraft = (o: Outing | null, kind: Outing['kind']): Draft => ({
  title: o?.title ?? '', kind: o?.kind ?? kind, categoryId: o?.categoryId ?? null, startsOn: o?.startsOn ?? null, endsOn: o?.endsOn ?? null, startTime: o?.startTime ?? null, endTime: o?.endTime ?? null,
  hours: o?.hours ?? null, placeName: o?.placeName ?? null, address: o?.address ?? null, priceNote: o?.priceNote ?? null, audience: o?.audience ?? [], memberIds: o?.memberIds ?? [],
  ageMin: o?.ageMin ?? null, ageMax: o?.ageMax ?? null, url: o?.url ?? null, ticketsUrl: o?.ticketsUrl ?? null, buyBy: o?.buyBy ?? null, visitStatus: o?.visitStatus ?? (o ? null : kind === 'place' ? 'want' : null),
  lastVisitedOn: o?.lastVisitedOn ?? null, notes: o?.notes ?? null,
  price: o?.priceCents ? (o.priceCents / 100).toFixed(o.priceCents % 100 ? 2 : 0) : '', free: o?.priceCents === 0, run: !!o?.endsOn,
  sale: o?.ticketsOnSaleAt ? (() => { const d = new Date(o.ticketsOnSaleAt); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) })() : '',
})

/** Add or edit an outing or a place. */
function OutingEditSheet({ outing, kind, categories, onClose, onSaved }: { outing: Outing | null; kind: Outing['kind']; categories: OutingCategory[]; onClose: () => void; onSaved: (o: Outing) => void }) {
  const { members, toast } = useApp()
  const id = useId()
  const [d, setD] = useState<Draft>(() => toDraft(outing, kind))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(x => ({ ...x, [k]: v }))
  const text = (k: 'placeName' | 'address' | 'hours' | 'priceNote' | 'url' | 'ticketsUrl' | 'notes', v: string) => set(k, v.trim() ? v : null)
  const upcoming = d.kind === 'upcoming'
  const save = async () => {
    const cents = d.free ? 0 : d.price.trim() ? parsePrice(d.price) : null
    if (!d.title.trim()) { setError(t('Give it a name.')); return }
    if (cents === undefined) { setError(t('Check the cost: a number like 15 or 12.50.')); return }
    if (upcoming && d.run && (!d.startsOn || !d.endsOn)) { setError(t('A run needs its first and last day.')); return }
    const { price: _p, free: _f, run: _r, sale, ...rest } = d
    const body: OutingInput & { title: string } = {
      ...rest, title: d.title.trim(), priceCents: cents,
      ...(upcoming ? { endsOn: d.run ? d.endsOn : null, ticketsOnSaleAt: sale ? new Date(sale).toISOString() : null } : { startsOn: null, endsOn: null, startTime: null, endTime: null, buyBy: null, ticketsOnSaleAt: null }),
      ...(!d.audience?.includes('kids') && { ageMin: null, ageMax: null }),
    }
    setBusy(true); setError('')
    try {
      const saved = outing ? await api.updateOuting(outing.id, body) : await api.createOuting(body)
      changed(); toast(t('Saved: {title}', { title: saved.title })); onSaved(saved)
    } catch (e) { setError(e instanceof Error ? e.message : t('Could not save.')) } finally { setBusy(false) }
  }
  const close = () => { if (!busy) onClose() }
  const field = (k: 'placeName' | 'address' | 'hours' | 'priceNote' | 'url' | 'ticketsUrl', label: string, extra: Record<string, string> = {}) =>
    <div className="field"><label htmlFor={`${id}-${k}`}>{label}</label><input id={`${id}-${k}`} type={k.endsWith('rl') ? 'url' : 'text'} maxLength={k.endsWith('rl') ? 2000 : 200} {...extra} value={d[k] ?? ''} onChange={e => text(k, e.target.value)} /></div>
  const aud = (a: OutingAudience, label: string) => <button type="button" className={!!d.audience?.includes(a) ? 'chip active' : 'chip'} aria-pressed={!!d.audience?.includes(a)} onClick={() => set('audience', !d.audience?.includes(a) ? [...(d.audience ?? []), a] : (d.audience ?? []).filter(x => x !== a))}>{label}</button>
  return <Sheet title={outing ? t('Edit {title}', { title: outing.title }) : upcoming ? t('Add an outing') : t('Add a place')} onClose={close} dismissable={!busy} actions={<>
    <button className="btn btn-secondary" disabled={busy} onClick={close}>{t('Cancel')}</button>
    <button className="btn btn-primary" type="submit" form={id} disabled={busy}>{busy ? t('Saving…') : t('Save')}</button>
  </>}>
    <form id={id} onSubmit={e => { e.preventDefault(); void save() }}>
      <fieldset className="meal-fieldset" disabled={busy}>
        <div className="field"><label htmlFor={`${id}-kind`}>{t('What is it?')}</label><Choose hideLabel label={t('What is it?')} id={`${id}-kind`} value={d.kind} onChange={next => set('kind', next as Outing['kind'])}
          options={[
            { value: 'upcoming', label: t('Something happening') },
            { value: 'place', label: t('A place to visit any time') },
          ]} /></div>
        <div className="field"><label htmlFor={`${id}-title`}>{t('Name')}</label><input id={`${id}-title`} type="text" required maxLength={200} placeholder={upcoming ? t('Fall fest, kids’ sewing class…') : t('Nature preserve, the beach…')} value={d.title} onChange={e => set('title', e.target.value)} /></div>
        <LabeledPick label={t('Category')} none={t('None')} value={d.categoryId ? [d.categoryId] : []} onChange={v => set('categoryId', v[0] || null)} options={[{ value: '', label: t('None') }, ...categories.map(c => ({ value: c.id, label: c.name, lead: <span aria-hidden="true">{c.emoji}</span> }))]} />
        {upcoming && <>
          <h3>{t('When')}</h3>
          <div className="meal-form-row">
            <div className="field"><label htmlFor={`${id}-start`}>{d.run ? t('First day') : t('Day')}</label><input id={`${id}-start`} type="date" value={d.startsOn ?? ''} onChange={e => set('startsOn', e.target.value || null)} /></div>
            {d.run && <div className="field"><label htmlFor={`${id}-end`}>{t('Last day')}</label><input id={`${id}-end`} type="date" min={d.startsOn ?? undefined} value={d.endsOn ?? ''} onChange={e => set('endsOn', e.target.value || null)} /></div>}
          </div>
          {!d.startsOn && <p className="field-hint">{t('No day yet? Leave it empty: it shows as “Date not announced yet”.')}</p>}
          <Switch checked={d.run} onChange={next => set('run', next)} label={t('Runs for a while (open on several days)')} />
          <div className="meal-form-row">
            <div className="field"><label htmlFor={`${id}-t1`}>{t('Starts')}</label><input id={`${id}-t1`} type="time" value={d.startTime ?? ''} onChange={e => set('startTime', e.target.value || null)} /></div>
            <div className="field"><label htmlFor={`${id}-t2`}>{t('Ends')}</label><input id={`${id}-t2`} type="time" value={d.endTime ?? ''} onChange={e => set('endTime', e.target.value || null)} /></div>
          </div>
          {d.run && field('hours', t('Days and hours'), { placeholder: t('Fri–Sun, 9 AM to 5 PM') })}
        </>}
        <h3>{t('Where')}</h3>
        {field('placeName', t('Place'), { placeholder: t('Town Green, the library…') })}
        {field('address', t('Address'), { placeholder: t('For the Map button') })}
        <h3>{t('Cost')}</h3>
        <Switch checked={d.free} onChange={next => set('free', next)} label={t('Free')} />
        {!d.free && <div className="meal-form-row">
          <div className="field"><label htmlFor={`${id}-price`}>{t('From (per person)')}</label><input id={`${id}-price`} type="text" inputMode="decimal" maxLength={10} placeholder="15" value={d.price} onChange={e => set('price', e.target.value)} /></div>
          {field('priceNote', t('Price note'), { placeholder: t('Kids under 5 free') })}
        </div>}
        <h3>{t('Who it’s for')}</h3>
        <div className="chip-row" role="group" aria-label={t('Who it’s for')}>{aud('family', t('The whole family'))}{aud('kids', t('Kids'))}{aud('grownups', t('Grown-ups'))}</div>
        {d.audience?.includes('kids') && <div className="meal-form-row">
          <div className="field"><label htmlFor={`${id}-amin`}>{t('Youngest age')}</label><input id={`${id}-amin`} type="number" min={0} max={120} inputMode="numeric" value={d.ageMin ?? ''} onChange={e => set('ageMin', e.target.value === '' ? null : Number(e.target.value))} /></div>
          <div className="field"><label htmlFor={`${id}-amax`}>{t('Oldest age')}</label><input id={`${id}-amax`} type="number" min={0} max={120} inputMode="numeric" value={d.ageMax ?? ''} onChange={e => set('ageMax', e.target.value === '' ? null : Number(e.target.value))} /></div>
        </div>}
        <LabeledPick label={t('Just for')} multiple none={t('Nobody in particular')} value={d.memberIds ?? []} onChange={v => set('memberIds', v)} options={members.map(m => ({ value: m.id, label: m.name, lead: <Face m={m} /> }))} />
        {upcoming && <>
          <h3>{t('Tickets or sign-up')}</h3>
          {field('ticketsUrl', t('Ticket or sign-up page'))}
          <div className="meal-form-row">
            <div className="field"><label htmlFor={`${id}-sale`}>{t('Tickets go on sale')}</label><input id={`${id}-sale`} type="datetime-local" value={d.sale} onChange={e => set('sale', e.target.value)} /></div>
            <div className="field"><label htmlFor={`${id}-buy`}>{t('Get tickets by')}</label><input id={`${id}-buy`} type="date" value={d.buyBy ?? ''} onChange={e => set('buyBy', e.target.value || null)} /></div>
          </div>
        </>}
        {!upcoming && <div className="meal-form-row">
          <div className="field"><label htmlFor={`${id}-visit`}>{t('Been there?')}</label><Choose hideLabel label={t('Been there?')} id={`${id}-visit`} value={d.visitStatus ?? ''} onChange={next => set('visitStatus', (next || null) as Outing['visitStatus'])}
            options={[
              { value: 'want', label: t('Want to go') },
              { value: 'been', label: t('Been there') },
              { value: '', label: t('Not sure') },
            ]} /></div>
          {d.visitStatus === 'been' && <div className="field"><label htmlFor={`${id}-last`}>{t('Last visit')}</label><input id={`${id}-last`} type="date" value={d.lastVisitedOn ?? ''} onChange={e => set('lastVisitedOn', e.target.value || null)} /></div>}
        </div>}
        <h3>{t('Details')}</h3>
        {field('url', t('Info page'))}
        <div className="field"><label htmlFor={`${id}-notes`}>{t('Notes')}</label><textarea id={`${id}-notes`} maxLength={10000} placeholder={t('What to bring, parking, bring cash…')} value={d.notes ?? ''} onChange={e => text('notes', e.target.value)} /></div>
      </fieldset>
      {error && <p className="field-error" role="alert">{error}</p>}
    </form>
  </Sheet>
}

/** Add to our calendar: independent start/end dates, the time, calendar and who is going. */
function OutingCalendarSheet({ outing: o, onClose, onSaved }: { outing: Outing; onClose: () => void; onSaved: (o: Outing) => void }) {
  const { members, toast } = useApp()
  const who = useWho()
  const id = useId()
  const [calendars, setCalendars] = useState<CalendarEntry[] | null>(null)
  const [calendarId, setCalendarId] = useState('')
  const [date, setDate] = useState(o.endsOn ? (o.startsOn && o.startsOn > who.today ? o.startsOn : who.today) : o.startsOn ?? '')
  const [endDate, setEndDate] = useState(date)
  const [allDay, setAllDay] = useState(!o.startTime)
  const [start, setStart] = useState(o.startTime ?? '10:00')
  const [end, setEnd] = useState(o.endTime ?? '')
  const endBeforeStart = !!date && !!endDate && (endDate < date || (!allDay && !!end && `${endDate}T${end}` <= `${date}T${start}`))
  const needsEndTime = !allDay && endDate !== date && !end
  const [going, setGoing] = useState(() => [...new Set([...o.interest.filter(i => i.level === 'really').map(i => i.memberId), ...o.memberIds])])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let canceled = false
    api.getCalendars().then(cals => {
      if (canceled) return
      const writable = cals.filter(c => c.writable && c.enabled && c.canEditEvents !== false)
      setCalendars(writable); setCalendarId((writable.find(c => c.default) ?? writable[0])?.id ?? '')
    }).catch(e => { if (!canceled) setError(e instanceof Error ? e.message : t('Could not load calendars.')) })
    return () => { canceled = true }
  }, [])
  const save = async () => {
    if (!date || !endDate) { setError(t('Pick a day.')); return }
    if (endBeforeStart || needsEndTime) return
    setBusy(true); setError('')
    try {
      const saved = await api.addOutingToCalendar(o.id, { date, endDate, startTime: allDay ? null : start, endTime: allDay || !end ? null : end, ...(calendarId ? { calendarId } : {}), memberIds: going })
      toast(t('On the calendar: {title}', { title: saved.title })); onSaved(saved)
    } catch (e) { setError(e instanceof Error ? e.message : t('Could not add it to the calendar.')) } finally { setBusy(false) }
  }
  return <Sheet title={t('Add to our calendar')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={<>
    <button className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button className="btn btn-primary" disabled={busy || !calendars || !date || !endDate || endBeforeStart || needsEndTime} onClick={() => void save()}>{busy ? t('Adding…') : t('Add to calendar')}</button>
  </>}>
    <p>{o.title}{o.placeName ? ` · ${o.placeName}` : ''}</p>
    <fieldset className="meal-fieldset" disabled={busy}>
      <Switch checked={allDay} onChange={setAllDay} label={t('All day')} />
      <div className={allDay ? 'row-2' : 'row-datetime'}>
        <div className="field"><label htmlFor={`${id}-day`}>{t('Starts')}</label><input id={`${id}-day`} type="date" min={o.startsOn ?? undefined} max={o.endsOn ?? o.startsOn ?? undefined} value={date} onChange={e => {
          const next = e.target.value
          setDate(next)
          if (!endDate || endDate === date || endDate < next) setEndDate(next)
        }} /></div>
        {!allDay && <div className="field"><label htmlFor={`${id}-t1`}>{t('Start time')}</label><input id={`${id}-t1`} type="time" value={start} onChange={e => setStart(e.target.value)} /></div>}
        <div className="field"><label htmlFor={`${id}-end-day`}>{t('Ends')}</label><input id={`${id}-end-day`} type="date" min={date || o.startsOn || undefined} max={o.endsOn ?? o.startsOn ?? undefined} value={endDate} onChange={e => setEndDate(e.target.value)} aria-invalid={endBeforeStart || undefined} aria-describedby={endBeforeStart ? `${id}-end-error` : undefined} /></div>
        {!allDay && <div className="field"><label htmlFor={`${id}-t2`}>{t('End time')}</label><input id={`${id}-t2`} type="time" value={end} onChange={e => setEnd(e.target.value)} aria-invalid={endBeforeStart || needsEndTime || undefined} aria-describedby={endBeforeStart || needsEndTime ? `${id}-end-error` : undefined} /></div>}
      </div>
      {endBeforeStart && <p className="field-error" id={`${id}-end-error`} role="alert">{t('The end has to be after the start.')}</p>}
      {needsEndTime && !endBeforeStart && <p className="field-error" id={`${id}-end-error`} role="alert">{t('Pick an end time for a visit that spans days.')}</p>}
      {calendars && calendars.length > 1 && <div className="field"><label htmlFor={`${id}-cal`}>{t('Calendar')}</label><Choose hideLabel label={t('Calendar')} id={`${id}-cal`} value={calendarId} onChange={setCalendarId} sheet
        options={calendars.map(c => ({ value: c.id, label: c.name }))} /></div>}
      <LabeledPick label={t('Who’s going')} multiple none={t('Everyone')} value={going} onChange={setGoing} options={members.map(m => ({ value: m.id, label: m.name, lead: <Face m={m} /> }))} />
      <p className="field-hint">{t('It goes on the calendar as a normal event in the 🎟 Outing category, with the place, notes and links. Change it there any time.')}</p>
    </fieldset>
    {!calendars && !error && <p role="status">{t('Loading calendars…')}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </Sheet>
}

/** Parents rename, reorder, add and delete outing categories. */
function CategoriesSheet({ categories, onClose }: { categories: OutingCategory[]; onClose: () => void }) {
  const { toast } = useApp()
  const dialog = useDialog()
  const [rows, setRows] = useState(() => categories.map(c => ({ ...c, key: c.id, isNew: false })))
  const [busy, setBusy] = useState(false)
  const set = (key: string, patch: Partial<(typeof rows)[number]>) => setRows(rs => rs.map(r => r.key === key ? { ...r, ...patch } : r))
  const move = (i: number, by: number) => setRows(rs => { const next = [...rs]; const [r] = next.splice(i, 1); next.splice(i + by, 0, r); return next })
  const save = async () => {
    const gone = categories.filter(c => !rows.some(r => r.id === c.id))
    if (rows.some(r => !r.name.trim())) { toast(t('Give each category a name.'), true); return }
    if (gone.length && !await dialog.confirm({ title: t('Delete {names}?', { names: gone.map(c => c.name).join(', ') }), body: t('Their outings stay, with no category.'), confirmLabel: t('Delete'), danger: true })) return
    setBusy(true)
    try {
      for (const c of gone) await api.deleteOutingCategory(c.id)
      for (const [sort, r] of rows.entries()) {
        const was = categories.find(c => c.id === r.id)
        if (r.isNew) await api.createOutingCategory({ name: r.name.trim(), emoji: r.emoji || null }).then(c => api.updateOutingCategory(c.id, { sort }))
        else if (!was || was.name !== r.name || was.emoji !== r.emoji || was.sort !== sort) await api.updateOutingCategory(r.id, { name: r.name.trim(), emoji: r.emoji || null, sort })
      }
      changed(); toast(t('Categories saved')); onClose()
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not save the categories.'), true) } finally { setBusy(false) }
  }
  return <Sheet title={t('Outing categories')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={<>
    <button className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save')}</button>
  </>}>
    <ul className="outing-cats">{rows.map((r, i) => <li key={r.key}>
      <input aria-label={t('Emoji for {name}', { name: r.name || t('new category') })} className="outing-cat-emoji" maxLength={8} value={r.emoji ?? ''} onChange={e => set(r.key, { emoji: e.target.value })} />
      <input aria-label={t('Category name')} maxLength={60} value={r.name} onChange={e => set(r.key, { name: e.target.value })} />
      <button type="button" className="icon-btn" aria-label={t('Move {name} up', { name: r.name })} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
      <button type="button" className="icon-btn" aria-label={t('Move {name} down', { name: r.name })} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
      <button type="button" className="icon-btn" aria-label={t('Delete {name}', { name: r.name })} onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))}>✕</button>
    </li>)}</ul>
    <button type="button" className="btn btn-secondary" onClick={() => setRows(rs => [...rs, { id: '', key: crypto.randomUUID(), name: '', emoji: '', sort: rs.length, isNew: true }])}><PlusIcon /> {t('Add a category')}</button>
  </Sheet>
}

/** Home's Outings button (Board view, beside Polls): opens the tray. */
export function OutingsButton() {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="btn btn-secondary polls-btn outings-btn" aria-haspopup="dialog" aria-label={t('Outings')} onClick={() => setOpen(true)}><span aria-hidden="true">🎟</span><span className="polls-btn-label outings-btn-label"> {t('Outings')}</span></button>
    {open && <OutingsTray onClose={() => setOpen(false)} />}
  </>
}

/** The Board's Outings tray: this weekend and coming up, a tap opens an outing (marking interest
 * asks who first on a wall), See all goes to the tab. */
export function OutingsTray({ onClose }: { onClose: () => void }) {
  const who = useWho()
  const { outings, categories, loaded } = useOutings()
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { weekend, coming } = trayRows(outings, who.today, who.kidId)
  const ideas = useOutingIdeas()
  const fromIdeas = ideas && { ...ideas, ideas: ideas.ideas.filter(i => i.key !== 'weekend') } // the tray has its own This weekend
  const row = (o: Outing, note?: string | null) => <div key={o.id + (note ?? '')}>
    <OutingRow o={o} categories={categories} today={who.today} compact onOpen={x => setOpen(x.id)} />
    {note && <p className="outing-tray-note">🎟 {note}</p>}
  </div>
  return <Sheet title={`🎟 ${t('Outings')}`} onClose={onClose} actions={<>
    <a className="btn btn-secondary" href="#/outings" onClick={onClose}>{t('See all outings')}</a>
    {who.canAdd && <button className="btn btn-primary" onClick={() => setAdding(true)}><PlusIcon /> {t('Add')}</button>}
  </>}>
    {!loaded ? <p role="status">{t('Loading outings…')}</p> : <div className="outing-tray">
      <section aria-labelledby="tray-weekend"><h3 id="tray-weekend">{t('This weekend')}</h3>
        {weekend.length ? weekend.map(o => row(o)) : <p className="state-card">{t('Nothing saved for this weekend yet.')}</p>}</section>
      <section aria-labelledby="tray-coming"><h3 id="tray-coming">{t('Coming up')}</h3>
        {coming.length ? coming.map(c => row(c.outing, c.note)) : <p className="state-card">{t('Mark something ⭐ and it shows here, along with ticket dates.')}</p>}</section>
      {fromIdeas && <section aria-labelledby="tray-ideas"><h3 id="tray-ideas">{t('Ideas')}</h3>
        <IdeaCards data={fromIdeas} categories={categories} today={who.today} onOpen={x => setOpen(x.id)} max={3} perCard={2} /></section>}
    </div>}
    {open && <OutingSheet id={open} onClose={() => setOpen(null)} />}
    {adding && <OutingEditSheet outing={null} kind="upcoming" categories={categories} onClose={() => setAdding(false)} onSaved={o => { setAdding(false); setOpen(o.id) }} />}
  </Sheet>
}

/** On an event made from an outing: where it came from, with a link back. */
export function EventOuting({ eventId }: { eventId: string }) {
  const [o, setO] = useState<Outing | null>(null)
  useEffect(() => {
    let canceled = false
    api.getEventOuting(eventId).then(r => { if (!canceled) setO(r.outing) }).catch(() => {})
    return () => { canceled = true }
  }, [eventId])
  if (!o) return null
  const price = priceLabel(o)
  return <section className="event-outing" aria-label={t('From Outings')}>
    <a className="sheet-link" href={`#/outings?outing=${encodeURIComponent(o.id)}`}><span aria-hidden="true">🎟</span>
      <span>{t('From Outings: {title}', { title: o.title })}<small>{[price && (o.priceCents === 0 ? price : t('From {price}', { price })), o.gotTickets && t('✓ We have tickets'), o.ticketsUrl && t('Ticket page inside')].filter(Boolean).join(' · ') || t('Open it in Outings')}</small></span><ChevronRight /></a>
    {o.ticketsUrl && <a className="btn btn-secondary" href={o.ticketsUrl} target="_blank" rel="noopener noreferrer"><LinkIcon /> {t('Ticket page')}</a>}
  </section>
}


/** Settings → Outings → Community calendars (parents' devices): a town, library or school calendar's
 * iCal link. Its items wait in the pile at the top of Upcoming, never on the family calendar. */
export function CommunityCalendars() {
  const { toast, refreshTick } = useApp()
  const [feeds, setFeeds] = useState<OutingFeed[] | null>(null)
  const [categories, setCategories] = useState<OutingCategory[]>([])
  const [editing, setEditing] = useState<OutingFeed | 'new' | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(t => t + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    let canceled = false
    Promise.all([api.getOutingFeeds(), api.getOutingCategories()]).then(([f, c]) => { if (!canceled) { setFeeds(f); setCategories(c) } }).catch(e => { if (!canceled) toast(e instanceof Error ? e.message : t('Could not load the community calendars.'), true) })
    return () => { canceled = true }
  }, [refreshTick, tick, toast])
  const read = (f: OutingFeed) => f.lastError ? <span className="feed-error">{f.lastError}</span>
    : f.lastFetchedAt ? [f.waiting ? tn(f.waiting, '{n} new waiting in Outings', '{n} new waiting in Outings') : t('Nothing new waiting'), t('Read {when}', { when: formatDate(new Date(f.lastFetchedAt), { weekday: 'short', hour: 'numeric', minute: '2-digit' }) })].join(' · ') : t('Not read yet')
  return <>
    <h3 className="settings-row-label">{t('Community calendars')}</h3>
    <p className="settings-row-sub">{t('A town, library or school calendar’s iCal link (.ics). Kinwall reads it once a day, and its events wait at the top of Outings → Upcoming for a grown-up to keep or skip. They never go on the family calendar.')}</p>
    {feeds?.map(f => <div key={f.id} className="settings-row feed-row">
      <div className="feed-row-main"><div className="settings-row-label">{f.name}</div><div className="settings-row-sub">{read(f)}</div></div>
      <button type="button" className="btn btn-secondary" style={{ flex: 'none' }} aria-label={t('Change {name}', { name: f.name })} onClick={() => setEditing(f)}>{t('Change')}</button>
    </div>)}
    <div className="settings-row"><button type="button" className="btn btn-secondary" style={{ flex: 'none' }} onClick={() => setEditing('new')}><PlusIcon /> {t('Add a calendar link')}</button></div>
    {editing && <FeedSheet feed={editing === 'new' ? null : editing} categories={categories} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); changed() }} />}
  </>
}

function FeedSheet({ feed, categories, onClose, onSaved }: { feed: OutingFeed | null; categories: OutingCategory[]; onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp()
  const dialog = useDialog()
  const id = useId()
  const [name, setName] = useState(feed?.name ?? '')
  const [url, setUrl] = useState(feed?.url ?? '')
  const [categoryId, setCategoryId] = useState<string | null>(feed?.categoryId ?? null)
  const [audience, setAudience] = useState<OutingAudience | ''>(feed?.audience[0] ?? '')
  const [skipWords, setSkipWords] = useState(feed?.skipWords ?? 'meeting, committee, board, hearing')
  const [busy, setBusy] = useState(false)
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await work(); toast(done); onSaved() } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) } finally { setBusy(false) }
  }
  const body = { name: name.trim(), url: url.trim(), categoryId, audience: audience ? [audience] : [], skipWords }
  const save = () => void run(async () => {
    const saved = feed ? await api.updateOutingFeed(feed.id, body) : await api.createOutingFeed(body)
    if (saved.lastError) toast(saved.lastError, true)
  }, feed ? t('Saved {name}', { name: body.name }) : t('Added {name}. New events wait in Outings → Upcoming.', { name: body.name }))
  const remove = async () => {
    if (!feed || !await dialog.confirm({ title: t('Remove “{name}”?', { name: feed.name }), body: t('Its new events waiting in Outings go away. Outings you kept stay.'), confirmLabel: t('Remove calendar'), danger: true })) return
    void run(() => api.deleteOutingFeed(feed.id), t('Removed {name}', { name: feed.name }))
  }
  return <Sheet title={feed ? feed.name : t('Add a community calendar')} onClose={onClose} dismissable={!busy}
    actions={<button className="btn btn-primary" disabled={busy || !name.trim() || !/^(https?|webcal):\/\/\S+$/i.test(url.trim())} onClick={save}>{feed ? t('Save') : t('Add calendar')}</button>}>
    <div className="field"><label htmlFor={`${id}-name`}>{t('Name')}</label><input id={`${id}-name`} type="text" value={name} maxLength={80} placeholder={t('Town calendar')} onChange={e => setName(e.target.value)} /></div>
    <div className="field"><label htmlFor={`${id}-url`}>{t('Calendar link')}</label><input id={`${id}-url`} type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" value={url} placeholder={t('https://… .ics or webcal://…')} onChange={e => setUrl(e.target.value)} aria-describedby={`${id}-url-hint`} />
      <p className="field-hint" id={`${id}-url-hint`}>{t('Look for “Subscribe”, “iCal” or “Add to calendar” on the calendar’s page and copy that link.')}</p></div>
    <LabeledPick label={t('Category for its events')} none={t('None')} value={categoryId ? [categoryId] : []} onChange={v => setCategoryId(v[0] || null)} options={[{ value: '', label: t('None') }, ...categories.map(c => ({ value: c.id, label: c.name, lead: <span aria-hidden="true">{c.emoji}</span> }))]} />
    <div className="field"><label htmlFor={`${id}-aud`}>{t('Who its events are for')}</label>
      <Choose hideLabel label={t('Who its events are for')} id={`${id}-aud`} value={audience} onChange={next => setAudience(next as OutingAudience | '')}
        options={[
          { value: '', label: t('Not set') },
          { value: 'family', label: t('The whole family') },
          { value: 'kids', label: t('Kids') },
          { value: 'grownups', label: t('Grown-ups') },
        ]} /></div>
    <div className="field"><label htmlFor={`${id}-skip`}>{t('Skip events named with')}</label><input id={`${id}-skip`} type="text" value={skipWords} maxLength={500} onChange={e => setSkipWords(e.target.value)} aria-describedby={`${id}-skip-hint`} />
      <p className="field-hint" id={`${id}-skip-hint`}>{t('Words separated by commas. Events with one of these words in the name never show up, like a town’s public meetings.')}</p></div>
    {feed && <div className="feed-sheet-actions">
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(() => api.refreshOutingFeed(feed.id), t('Read {name} again', { name: feed.name }))}>{t('Read it again now')}</button>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void remove()}>{t('Remove calendar…')}</button>
    </div>}
  </Sheet>
}
