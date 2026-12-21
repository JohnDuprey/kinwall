// Family polls (docs/using/polls.md; server: routes/polls.ts). Polls have no tab of their own: an open
// poll shows in the Board's Today card, the Polls button on Home's Board lists them all (and starts one), a
// poll tied to a meal shows in that Meals week cell, and the bell's "New poll" opens it
// (#/home?poll=<id>, handled in Calendar.tsx). Votes show who picked what, with avatars.
//
// Choices are typed ideas, or (with Meals on) recipes and restaurants from the binder.
//
// Who votes: a kid's own device only for that kid (the server checks too); a shared wall or a
// parent's device for anyone, after picking who. Parents start, close and delete polls; closing
// with Meals on offers "Plan it", which opens that meal (or a new one) with the winner filled in.
import { useCallback, useEffect, useId, useState } from 'react'
import { Choose } from './PickField.tsx'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { actingMember } from './actingAs.ts'
import { useDialog } from './dialog.tsx'
import Sheet from './Sheet.tsx'
import { Face } from './Face'
import { BookIcon, ChevronRight, MealIcon, PlusIcon, XIcon } from './icons.tsx'
import MealSheet, { RecipePicker, type MealDraft } from './MealSheet.tsx'
import { MEAL_SLOTS, SLOT_LABEL } from './meal-date.ts'
import { t, tc, tm, tn } from './i18n.ts'
import { todayKeyInTz } from './date.ts'
import { leaders, planDraft, pollWhen, suggestedWinner, votedCount, votedLabel, voteOf } from './polls.ts'
import type { Member, Poll, PollInput, PollOption } from './types.ts'
import type { Meal, MealSlot, Recipe, Restaurant } from './meal-types.ts'
import { familyOf } from './family.ts'

const CHANGED = 'kinwall:polls'
/** Tells every poll card and sheet on this screen to read again (the rev poll catches other screens). */
const changed = () => window.dispatchEvent(new Event(CHANGED))

/** Polls, kept fresh: on a change here, on the app's refresh, and never while polls are off. */
export function usePolls(status?: Poll['status']): Poll[] {
  const { settings, refreshTick } = useApp()
  const on = settings.features.polls !== false
  const [polls, setPolls] = useState<Poll[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(n => n + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    if (!on) return
    let canceled = false
    api.getPolls(status).then(p => { if (!canceled) setPolls(p) }).catch(() => { /* keep the last ones */ })
    return () => { canceled = true }
  }, [on, status, refreshTick, tick])
  return on ? polls : []
}

/** Small overlapping avatars of who picked a choice. */
function Voters({ ids, members }: { ids: string[]; members: Member[] }) {
  const who = members.filter(m => ids.includes(m.id))
  if (!who.length) return null
  return <span className="poll-voters" role="img" aria-label={t('Voted: {names}', { names: who.map(m => m.name).join(', ') })}>{who.map(m => <Face key={m.id} m={m} />)}</span>
}

/** Open polls on the Board: an item for its "in Today" slot (Board.tsx TodaySlot; Coming up or a
 * strip above the cards without Today), and the sheets it opens, which outlive it (closing a poll
 * takes it off the Board, not the sheet with Plan it). `full`: the question, the choices with who
 * voted, a tap to vote; `row`: "🗳 Where are we eating Friday? · 3 of 4 voted". Several open polls
 * are one "2 polls open" row that opens the Polls sheet. */
export function usePollSlot() {
  const { members: allMembers, helperDevice } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const polls = usePolls('open')
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const sheets = <>
    {open && <PollSheet id={open} onClose={() => setOpen(null)} />}
    {all && <PollsSheet onClose={() => setAll(false)} />}
  </>
  if (!polls.length || helperDevice) return { item: null, sheets } // polls are the family's: not on a helper's phone
  const p = polls.length === 1 ? polls[0] : null
  if (!p) {
    const row = <button type="button" className="board-slot-row attn" aria-haspopup="dialog" onClick={() => setAll(true)}>
      <span aria-hidden="true">🗳</span><span className="board-slot-row-text">{tn(polls.length, '{n} poll open', '{n} polls open')}</span><span className="board-slot-row-meta">{t('Tap to vote')}</span>
    </button>
    const chip = <button type="button" className="board-slot-chip attn" aria-haspopup="dialog" aria-label={tn(polls.length, '{n} poll open', '{n} polls open')} onClick={() => setAll(true)}><span aria-hidden="true">🗳</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{polls.length}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{tn(polls.length, '{n} poll open', '{n} polls open')}</span></button>
    return { item: { key: 'polls', full: row, row, chip }, sheets }
  }
  const top = new Set(leaders(p).map(o => o.id))
  return {
    sheets,
    item: {
      key: 'polls',
      chip: <button type="button" className="board-slot-chip attn" aria-haspopup="dialog" aria-label={t('Poll: {question}, {voted}. Tap to vote', { question: p.question, voted: votedLabel(p, members.length) })} onClick={() => setOpen(p.id)}>
        <span aria-hidden="true">🗳</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-short">{votedCount(p)}/{members.length}</span><span aria-hidden="true" className="board-slot-chip-text board-slot-chip-long">{votedLabel(p, members.length)}</span>
      </button>,
      row: <button type="button" className="board-slot-row attn" aria-haspopup="dialog" aria-label={t('Poll: {question}, {voted}. Tap to vote', { question: p.question, voted: votedLabel(p, members.length) })} onClick={() => setOpen(p.id)}>
        <span aria-hidden="true">🗳</span><span className="board-slot-row-text">{p.question}</span><span className="board-slot-row-meta">{votedLabel(p, members.length)}</span>
      </button>,
      full: <button type="button" className="board-poll-btn" aria-haspopup="dialog" aria-label={t('Poll: {question}', { question: p.question })} onClick={() => setOpen(p.id)}>
        <span className="board-poll-head"><span aria-hidden="true">🗳</span> {pollWhen(p) ? t('Poll · {when}', { when: pollWhen(p) }) : t('Family poll')}<span className="board-poll-count">{votedLabel(p, members.length)}</span></span>
        <strong className="board-poll-q">{p.question}</strong>
        <span className="board-poll-options">{p.options.map(o => <span key={o.id} className={`board-poll-option ${top.has(o.id) ? 'lead' : ''}`}>
          <span className="board-poll-label">{top.has(o.id) && <span aria-label={t('In the lead')}>⭐ </span>}{o.label}</span>
          <Voters ids={o.votes} members={members} /><span className="board-poll-n">{o.votes.length}</span>
        </span>)}</span>
        <span className="board-poll-cta">{t('Tap to vote')}</span>
      </button>,
    },
  }
}

/** Home's Polls button (Board view): every poll, and New poll for parents. */
export function PollsButton() {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="btn btn-secondary polls-btn" aria-haspopup="dialog" aria-label={t('Family polls')} onClick={() => setOpen(true)}><span aria-hidden="true">🗳</span><span className="polls-btn-label"> {t('Polls')}</span></button>
    {open && <PollsSheet onClose={() => setOpen(false)} />}
  </>
}

export function PollsSheet({ onClose }: { onClose: () => void }) {
  const { members: allMembers, parentDevice } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const polls = usePolls()
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  return <Sheet title={t('Family polls')} onClose={onClose} actions={parentDevice ? <button className="btn btn-primary" onClick={() => setCreating(true)}><PlusIcon /> {t('New poll')}</button> : undefined}>
    {!polls.length ? <p className="state-card">{parentDevice ? t('No polls yet. Ask the family something, like “Which movie tonight?”') : t('No polls yet. A parent can start one.')}</p>
      : <div className="sheet-links">{polls.map(p => {
        const winner = p.options.find(o => o.id === p.winnerOptionId)
        return <button key={p.id} type="button" className="sheet-link" aria-haspopup="dialog" onClick={() => setOpen(p.id)}>
          <span aria-hidden="true" className="poll-row-emoji">{p.status === 'open' ? '🗳' : '🏆'}</span>
          <span>{p.question}<small>{[pollWhen(p), p.status === 'open' ? `${tc('poll', 'Open')} · ${votedLabel(p, members.length)}` : `${t('Voting ended')}${winner ? ` · ${winner.label}` : ''}`].filter(Boolean).join(' · ')}</small></span>
          <ChevronRight />
        </button>
      })}</div>}
    {open && <PollSheet id={open} onClose={() => setOpen(null)} />}
    {creating && <NewPollSheet onClose={() => setCreating(false)} onCreated={p => { setCreating(false); setOpen(p.id) }} />}
  </Sheet>
}

/** One poll: vote (picking who first on a shared screen), see who picked what, and for parents
 * close it and plan the winner. */
export function PollSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { members: allMembers, parentDevice, meMemberId, actingMemberId, settings, toast, refreshTick } = useApp()
  const members = familyOf(allMembers) // not helpers (family.ts)
  const dialog = useDialog()
  const [poll, setPoll] = useState<Poll | null>(null)
  const [missing, setMissing] = useState(false)
  const [tick, setTick] = useState(0)
  // A member's own device votes only for them; a wall votes as the person picked in its header (until
  // it goes idle), else asks; a parent's device starts on its owner.
  const acting = parentDevice || !meMemberId ? actingMember(actingMemberId, members)?.id ?? null : null
  const lockedTo = !parentDevice && meMemberId ? meMemberId : acting
  const [picked, setWho] = useState<string | null>(parentDevice ? meMemberId : null)
  const who = lockedTo ?? picked
  const [busy, setBusy] = useState(false)
  const [closing, setClosing] = useState<string | null>(null) // the winner picked while closing
  const [planning, setPlanning] = useState<{ meal: Meal | null; initial: MealDraft; recipes: Recipe[] } | null>(null)
  const meals = settings.features.meals
  useEffect(() => {
    const bump = () => setTick(n => n + 1)
    window.addEventListener(CHANGED, bump)
    return () => window.removeEventListener(CHANGED, bump)
  }, [])
  useEffect(() => {
    let canceled = false
    api.getPoll(id).then(p => { if (!canceled) setPoll(p) }).catch(() => { if (!canceled) setMissing(true) })
    return () => { canceled = true }
  }, [id, refreshTick, tick])
  const fail = (e: unknown, fallback: string) => toast(e instanceof Error ? e.message : fallback, true)
  const name = (memberId: string) => members.find(m => m.id === memberId)?.name ?? t('Someone')

  if (missing) return <Sheet title={t('Family poll')} onClose={onClose}><p className="state-card">{t('This poll isn’t here anymore.')}</p></Sheet>
  if (!poll) return <Sheet title={t('Family poll')} onClose={onClose}><p role="status">{t('Loading…')}</p></Sheet>
  const open = poll.status === 'open'
  const mine = voteOf(poll, who)
  const winner = poll.options.find(o => o.id === poll.winnerOptionId)
  const lead = leaders(poll), tie = lead.length > 1
  // The winner shows in bold where the language puts {name}.
  const winnerIs = t('Winner: {name}').split('{name}')

  const vote = async (o: PollOption) => {
    if (!who || busy) return
    const optionId = mine === o.id ? null : o.id // tapping your own vote again takes it back
    setBusy(true)
    try {
      setPoll(await api.votePoll(poll.id, who, optionId)); changed()
      // A shared wall: say who voted (and get ready for the next person unless someone's picked).
      if (acting || !lockedTo && !parentDevice) toast(optionId ? t('{name} voted for {choice} ✓', { name: name(who), choice: o.label }) : t('{name} took back their vote', { name: name(who) }))
      if (!lockedTo && !parentDevice) setWho(null)
    } catch (e) { fail(e, t('Could not vote.')) } finally { setBusy(false) }
  }
  const close = async () => {
    setBusy(true)
    try { const p = await api.closePoll(poll.id, closing ?? undefined); setPoll(p); setClosing(null); changed(); const w = p.options.find(o => o.id === p.winnerOptionId)?.label; toast(w ? t('Voting ended. The winner is {name}.', { name: w }) : t('Voting ended with no winner.')) }
    catch (e) { fail(e, t('Could not end voting.')) } finally { setBusy(false) }
  }
  // Plan it: the meal it's tied to (linked before, or already planned in that slot) with the winner
  // filled in, else a new meal on the poll's day.
  const plan = async () => {
    if (!winner) return
    setBusy(true)
    try {
      const today = todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
      const [recipes, places, dayMeals] = await Promise.all([api.getRecipes(true), winner.restaurantId ? api.getRestaurants() : Promise.resolve([]), poll.date ? api.getMeals(poll.date, poll.date) : Promise.resolve([] as Meal[])])
      const meal = dayMeals.find(m => m.id === poll.mealId) ?? dayMeals.find(m => m.slot === poll.slot) ?? null
      setPlanning({ meal, initial: planDraft(poll, winner, recipes, today, places), recipes })
    } catch (e) { fail(e, t('Could not open the meal.')) } finally { setBusy(false) }
  }
  const planned = async (saved?: Meal) => {
    setPlanning(null)
    if (saved) try { setPoll(await api.updatePoll(poll.id, { mealId: saved.id })); changed() } catch (e) { fail(e, t('Could not link the meal.')) }
  }
  const more = async (action: string) => {
    if (action !== 'delete' || !await dialog.confirm({ title: t('Delete “{title}”?', { title: poll.question }), body: t('The poll and everyone’s votes go away.'), confirmLabel: t('Delete poll'), danger: true })) return
    try { await api.deletePoll(poll.id); changed(); toast(t('Poll deleted')); onClose() } catch (e) { fail(e, t('Could not delete the poll.')) }
  }

  // A trip's stay vote: the trip's people vote here, but a grown-up decides on the trip itself.
  const tripLink = poll.tripId ? `#/trips?${new URLSearchParams({ trip: poll.tripId, part: 'stays' })}` : null
  const actions = tripLink ? <a className="btn btn-primary" href={tripLink} onClick={onClose}>{t('Open the trip')}</a> : parentDevice ? open
    ? closing === null ? <button className="btn btn-secondary" disabled={busy} onClick={() => setClosing(suggestedWinner(poll)?.id ?? '')}>{t('End voting…')}</button>
      : <><button className="btn btn-secondary" disabled={busy} onClick={() => setClosing(null)}>{t('Keep voting')}</button><button className="btn btn-primary" disabled={busy || !closing} onClick={() => void close()}>{t('End voting')}</button></>
    : meals && winner ? <button className="btn btn-primary" disabled={busy} onClick={() => void plan()}>{poll.mealId ? t('Open the meal') : t('Plan it')}</button> : undefined
    : undefined
  return <Sheet title={poll.question} onClose={onClose} actions={actions}>
    <p className="poll-meta">{[pollWhen(poll), open ? votedLabel(poll, members.length) : t('Voting ended')].filter(Boolean).join(' · ')}</p>
    {open && (lockedTo ? <p className="poll-voting-as"><Face m={members.find(m => m.id === lockedTo) ?? { name: '?', color: 'var(--bg-alt)' }} /> {t('Voting as {name}', { name: name(lockedTo) })}</p>
      : <div className="poll-who">
        <p className="poll-who-label" id={`poll-who-${poll.id}`}>{who ? t('Voting as {name}', { name: name(who) }) : t('Who’s voting? Tap your name.')}</p>
        <div className="poll-who-row" role="group" aria-labelledby={`poll-who-${poll.id}`}>
          {members.map(m => <button key={m.id} type="button" className={`news-who-btn poll-who-btn ${who === m.id ? 'active' : ''}`} aria-pressed={who === m.id} onClick={() => setWho(m.id)}>
            <Face m={m} /><span>{m.name}</span>{voteOf(poll, m.id) && <span className="poll-who-done">✓ {t('voted')}</span>}
          </button>)}
        </div>
      </div>)}
    {!open && winner && <p className="poll-winner"><span aria-hidden="true">🏆</span> {winnerIs[0]}<strong>{winner.label}</strong>{winnerIs[1]}{poll.mealId && meals && <> · <a href={`#/meals?meal=${encodeURIComponent(poll.mealId)}${poll.date ? `&date=${poll.date}` : ''}`} onClick={onClose}>{t('planned')}</a></>}</p>}
    <ul className="poll-options" aria-label={t('Choices')}>
      {poll.options.map(o => {
        const picked = mine === o.id
        const body = <>
          <span className="poll-option-main">
            <span className="poll-option-label">{o.id === poll.winnerOptionId && <span aria-hidden="true">🏆 </span>}<ChoiceIcon c={o} /> {o.label}</span>
            <span className="poll-option-n">{open && lead.includes(o) && <><span aria-hidden="true">⭐</span> {tie ? t('Tied for the lead') : t('In the lead')} · </>}{tn(o.votes.length, '{n} vote', '{n} votes')}{picked && ` · ${t('Your vote')} ✓`}</span>
          </span>
          <Voters ids={o.votes} members={members} />
        </>
        return <li key={o.id}>{open && closing === null
          ? <button type="button" className="poll-option" aria-pressed={picked} disabled={!who || busy} onClick={() => void vote(o)}>{body}</button>
          : <div className={`poll-option ${o.id === poll.winnerOptionId ? 'winner' : ''}`}>{body}</div>}</li>
      })}
    </ul>
    {open && !who && !lockedTo && <p className="field-hint">{t('Pick who’s voting, then tap a choice. Tap it again to take it back.')}</p>}
    {closing !== null && <div className="field poll-close">
      <label htmlFor={`poll-winner-${poll.id}`}>{t('Winner')}</label>
      <Choose hideLabel label={t('Winner')} id={`poll-winner-${poll.id}`} value={closing} onChange={setClosing} sheet
        options={poll.options.map(o => ({ value: o.id, label: `${o.label} (${tn(o.votes.length, '{n} vote', '{n} votes')})` }))} />
      <p className="field-hint">{tie ? t('It’s a tie: pick the winner.') : t('The choice with the most votes is picked.')} {t('Nobody can vote after voting ends.')}</p>
    </div>}
    {tripLink && <p className="field-hint">{t('A vote on where to stay. Ending it never picks a winner: a grown-up chooses on the trip.')}</p>}
    {parentDevice && !tripLink && closing === null && <div className="field poll-more">
      <label htmlFor={`poll-more-${poll.id}`} className="sr-only">{t('More')}</label>
      <div className="choice-actions" role="group" aria-label={t('More')}>
        <button type="button" className="link-btn link-danger" onClick={() => void more('delete')}>{t('Delete poll')}</button>
      </div>
    </div>}
    {planning && <MealSheet meal={planning.meal} initial={planning.initial} recipes={planning.recipes} admin owner={null} onClose={() => setPlanning(null)} onSaved={saved => void planned(saved)} onRecipe={() => {}} />}
  </Sheet>
}

// A typed idea, or a recipe or restaurant (its id, with its name as the label).
type Choice = { key: string; label: string; recipeId?: string; restaurantId?: string }
const blank = (): Choice => ({ key: crypto.randomUUID(), label: '' })
const ChoiceIcon = ({ c }: { c: { recipeId?: string | null; restaurantId?: string | null } }) =>
  c.recipeId ? <BookIcon width={16} height={16} aria-label={t('Recipe')} /> : c.restaurantId ? <MealIcon width={16} height={16} aria-label={t('Restaurant')} /> : null

/** Starting a poll (parents): the question, the meal it decides (with Meals on), and the choices. */
export function NewPollSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (poll: Poll) => void }) {
  const { settings, toast } = useApp()
  const formId = useId()
  const meals = settings.features.meals
  const [question, setQuestion] = useState('')
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState<MealSlot>('dinner')
  const [choices, setChoices] = useState<Choice[]>(() => [blank(), blank()])
  const [recipes, setRecipes] = useState<Recipe[] | null>(null)
  const [places, setPlaces] = useState<Restaurant[] | null>(null)
  const [picking, setPicking] = useState<'recipe' | 'restaurant' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loadError = (e: unknown) => setError(e instanceof Error ? e.message : t('Could not load the choices.'))
  const pick = useCallback((what: 'recipe' | 'restaurant') => {
    setPicking(what)
    if (what === 'recipe' && !recipes) api.getRecipes().then(setRecipes, loadError)
    if (what === 'restaurant' && !places) api.getRestaurants().then(setPlaces, loadError)
  }, [recipes, places])
  const add = (c: Omit<Choice, 'key'>) => { setPicking(null); setChoices(cs => [...cs.filter(x => x.recipeId || x.restaurantId || x.label.trim()), { key: crypto.randomUUID(), ...c }]) }
  const filled = choices.filter(c => c.recipeId || c.restaurantId || c.label.trim())
  const save = async () => {
    if (!question.trim()) { setError(t('Ask a question.')); return }
    if (filled.length < 2) { setError(t('Add at least two choices.')); return }
    setBusy(true); setError('')
    const body: PollInput = { question: question.trim(), date: meals && date ? date : null, slot: meals && date ? slot : null, options: filled.map(c => ({ label: c.label.trim(), ...(c.recipeId ? { recipeId: c.recipeId } : {}), ...(c.restaurantId ? { restaurantId: c.restaurantId } : {}) })) }
    try { const p = await api.createPoll(body); changed(); toast(t('Poll started: everyone gets a notification')); onCreated(p) }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not start the poll.')) } finally { setBusy(false) }
  }
  const full = choices.length >= 12
  return <Sheet title={t('New poll')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={<>
    <button className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>{busy ? t('Starting…') : t('Start poll')}</button>
  </>}>
    <form id={formId} onSubmit={e => { e.preventDefault(); void save() }}>
      <fieldset className="meal-fieldset" disabled={busy}>
        <div className="field"><label htmlFor={`${formId}-q`}>{t('Question')}</label><input id={`${formId}-q`} type="text" required maxLength={200} placeholder={t('Where are we eating Friday?')} value={question} onChange={e => setQuestion(e.target.value)} /></div>
        {meals && <div className="meal-form-row">
          <div className="field"><label htmlFor={`${formId}-date`}>{t('For a meal (optional)')}</label><input id={`${formId}-date`} type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          <div className="field"><label htmlFor={`${formId}-slot`}>{t('Meal')}</label><Choose hideLabel label={t('Meal')} id={`${formId}-slot`} disabled={!date} value={slot} onChange={next => setSlot(next as MealSlot)}
            options={MEAL_SLOTS.map(s => ({ value: s, label: tm(SLOT_LABEL[s]) }))} /></div>
        </div>}
        <fieldset className="poll-choices"><legend>{t('Choices')}</legend>
          {choices.map((c, i) => <div key={c.key} className="poll-choice">
            {c.recipeId || c.restaurantId ? <span className="poll-choice-recipe"><ChoiceIcon c={c} /> {c.label}</span>
              : <input type="text" maxLength={120} aria-label={t('Choice {n}', { n: i + 1 })} placeholder={i === 0 ? t('Pizza night') : i === 1 ? t('Tacos') : t('Another idea')} value={c.label} onChange={e => setChoices(cs => cs.map(x => x.key === c.key ? { ...x, label: e.target.value } : x))} />}
            <button type="button" className="icon-btn" aria-label={c.label ? t('Remove {name}', { name: c.label }) : t('Remove choice {n}', { n: i + 1 })} disabled={choices.length <= 1} onClick={() => setChoices(cs => cs.filter(x => x.key !== c.key))}><XIcon /></button>
          </div>)}
          <div className="meal-actions poll-add">
            <button type="button" className="btn btn-secondary" disabled={full} onClick={() => setChoices(cs => [...cs, blank()])}><PlusIcon /> {t('Add an idea')}</button>
            {meals && <button type="button" className="btn btn-secondary" aria-haspopup="dialog" disabled={full} onClick={() => pick('recipe')}><BookIcon /> {t('Add a recipe')}</button>}
            {meals && <button type="button" className="btn btn-secondary" aria-haspopup="dialog" disabled={full} onClick={() => pick('restaurant')}><MealIcon /> {t('Add a restaurant')}</button>}
          </div>
        </fieldset>
        {error && <p className="field-error" role="alert">{error}</p>}
      </fieldset>
    </form>
    {picking === 'recipe' && (recipes ? <RecipePicker recipes={recipes} currentId={null} saved={null} onClose={() => setPicking(null)} onPick={r => r && add({ label: r.name, recipeId: r.id })} />
      : <Sheet title={t('Choose a recipe')} onClose={() => setPicking(null)}><p role="status">{t('Loading recipes…')}</p></Sheet>)}
    {picking === 'restaurant' && <Sheet title={t('Choose a restaurant')} onClose={() => setPicking(null)}>
      {!places ? <p role="status">{t('Loading restaurants…')}</p> : !places.length ? <p className="state-card">{t('No restaurants yet. Add the places you order from in Meals → Restaurants.')}</p>
        : <div className="sheet-links">{places.map(r => <button key={r.id} type="button" className="sheet-link" onClick={() => add({ label: r.name, restaurantId: r.id })}>
          <MealIcon /><span>{r.name}{r.cuisine && <small>{r.cuisine}</small>}</span>
        </button>)}</div>}
    </Sheet>}
  </Sheet>
}
