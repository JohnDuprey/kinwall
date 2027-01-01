// Pick a place together (docs/using/village.md): the families on a shared trip suggest places to stay
// and rate them with stars. #/trips?trip=<id>&part=places is the list, &place=<id> one place. The
// server decides what each device may do and leaves every amount out on kids' and wall devices; this
// only shows what came. Ratings never choose: a grown-up of the family that shared the trip does.
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { announce, LoadError, Segmented } from './a11y.tsx'
import { api, MOCK } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import { Face } from './Face'
import { ChevronRight, ExternalIcon, PlusIcon } from './icons.tsx'
import { t, tn } from './i18n.ts'
import PickField from './PickField.tsx'
import { capacityHint, byPrice, familiesRated, priceSortable, ratedLine, score, shareLine, splitLine, totalLine } from './places.ts'
import Sheet from './Sheet.tsx'
import StayShare from './StayShare.tsx'
import { fromMinor, KINDS, kindLabel, priceLabel, STAY_EMOJI, toMinor } from './trips.ts'
import { Choose, errText, Labeled, useActingAs, useTripsTick, useTripWho } from './tripShared.tsx'
import { tripHref, type TripApi } from './Trips.tsx'
import type { VillageAnswer } from './types.ts'
import type { PriceBasis, StayKind, Trip, VillageMine, VillagePlace, VillagePlaceInput, VillagePlaces } from './trip-types.ts'
import { useTripTalk } from './Village.tsx'
import { useFamilyLabel } from './useFamilyLabel.ts'

const placeHref = (trip: Trip, id: string) => tripHref(trip.id, 'places', id)
const familyNames = (names: string[]) => new Intl.ListFormat(undefined, { type: 'conjunction' }).format(names)

/** A shared trip's suggested places: null when it isn't shared (or Village is off), undefined until read. */
export function usePlaces(trip: Trip) {
  const { refreshTick, toast, settings } = useApp()
  const on = !!settings.features.village || (MOCK && trip.id === 'trip-road')
  const [places, setPlaces] = useState<VillagePlaces | null | undefined>(undefined)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [tick, retry] = useTripsTick()
  useEffect(() => {
    if (!on) return
    let gone = false
    api.getTripPlaces(trip.id).then(v => { if (!gone) { setPlaces(v); setError(null) } })
      .catch(e => { if (gone) return; if ((e as { status?: number })?.status === 404) { setPlaces(null); setError(null) } else setError(e ?? true) })
    return () => { gone = true }
  }, [on, trip.id, trip.revision, refreshTick, tick])
  const run = useCallback(async (work: () => Promise<VillagePlaces>, done?: string) => {
    setBusy(true)
    try { setPlaces(await work()); if (done) toast(done); return true } catch (e) { toast(errText(e, t('Could not save.')), true); return false } finally { setBusy(false) }
  }, [toast])
  return { places: on ? places : null, error, retry, busy, run }
}
type Run = ReturnType<typeof usePlaces>['run']

function useMine() {
  const label = useFamilyLabel()
  return (f: VillageMine) => f.mine ? t('Your family') : label(f)
}

/** The picture, through our server; the kind's emoji when there's none or it can't be loaded. */
function PlacePhoto({ trip, p, className }: { trip: Trip; p: VillagePlace; className: string }) {
  const src = p.image ? api.tripPlaceImageUrl(trip.id, p.id) : null
  const [failed, setFailed] = useState<string | null>(null)
  return <span className={className}>{src && failed !== src
    ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
    : <span aria-hidden="true">{STAY_EMOJI[p.kind]}</span>}</span>
}

const Score = ({ n }: { n: number | null }) => n === null ? <span className="place-score place-score-none">{t('No stars yet')}</span>
  : <span className="place-score" role="img" aria-label={t('{n} of 5 stars', { n: score(n) })}>★ {score(n)}</span>

/** Five stars: read-only, or five buttons (Tab and Enter, 44px) with Clear beside them once there's a
 * rating. While one saves they stay enabled and do nothing, so the keyboard keeps its place. */
function Stars({ value, label, onChange, disabled }: { value: number; label: string; onChange?: (n: number | null) => void; disabled?: boolean }) {
  if (!onChange) return <span className="place-stars" role="img" aria-label={value ? t('{n} of 5 stars', { n: value }) : t('Not yet')}>{'★'.repeat(value)}<span className="place-stars-off">{'☆'.repeat(5 - value)}</span></span>
  return <div className="place-stars-edit" role="group" aria-label={label}>
    {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" className={n <= value ? 'on' : ''} aria-pressed={n === value} aria-label={tn(n, '{n} star', '{n} stars')} onClick={() => { if (n !== value && !disabled) onChange(n) }}>{n <= value ? '★' : '☆'}</button>)}
    {value > 0 && <button type="button" className="link-btn place-stars-clear" onClick={e => { if (disabled) return; e.currentTarget.parentElement?.querySelector('button')?.focus(); onChange(null) }}>{t('Clear')}</button>}
  </div>
}

const starsOf = (p: VillagePlace, memberId: string | null) => p.stars.find(s => s.memberId === memberId)?.stars ?? 0
const useRate = (trip: Trip, run: Run) => {
  const { members } = useApp()
  return async (p: VillagePlace, memberId: string, n: number | null) => {
    const name = members.find(m => m.id === memberId)?.name ?? t('Someone')
    if (await run(() => api.rateTripPlace(trip.id, p.id, memberId, n))) announce(n ? tn(n, '{name} gave {place} {n} star', '{name} gave {place} {n} stars', { name, place: p.name }) : t('Cleared {name}’s stars', { name }))
  }
}

/** On Places to stay: the way to the page, its count, and the place chosen for every family. */
export function PlacesRow({ trip, v }: { trip: Trip; v: VillagePlaces }) {
  const chosen = v.places.find(p => p.id === v.chosen)
  return <section className="places-row">
    <a className="outing-row trip-part-row" href={tripHref(trip.id, 'places')}>
      <span className="outing-emoji" aria-hidden="true">⭐</span>
      <span className="outing-row-main"><strong>{t('Pick a place together')}</strong><span className="outing-row-meta">{v.places.length ? tn(v.places.length, '{n} place from the families', '{n} places from the families') : t('Suggest places and rate them with the other families')}</span></span>
      <ChevronRight />
    </a>
    {chosen && <a className="place-card is-chosen" href={placeHref(trip, chosen.id)}><PlaceBody trip={trip} p={chosen} v={v} /></a>}
  </section>
}

/** The warning chip on a place that sleeps fewer than are coming, first among its chips. Only a hint. */
function TooSmall({ p, v }: { p: VillagePlace; v: VillagePlaces }) {
  const words = capacityHint(p, v.split)
  return words && <span className="chip chip-static place-small"><span aria-hidden="true">⚠️</span> {words}</span>
}

/** A place's row: picture, name, town, sleeps, stars and, where prices show, the price and one share. */
export function PlaceBody({ trip, p, v }: { trip: Trip; p: VillagePlace; v: VillagePlaces }) {
  const mine = useMine()
  const share = v.split && shareLine(p, v.split)
  return <>
    <PlacePhoto trip={trip} p={p} className="place-thumb" />
    <span className="place-main">
      <span className="place-top"><strong>{p.name}</strong><Score n={p.overall} /></span>
      <span className="place-dim">{[p.town, p.sleeps && tn(p.sleeps, 'Sleeps {n}', 'Sleeps {n}')].filter(Boolean).join(' · ') || kindLabel(p.kind)}</span>
      {p.price && <span className="place-price">{priceLabel(p.price)}</span>}
      {share && <span className="place-dim">{share}</span>}
      <span className="outing-tags">
        <TooSmall p={p} v={v} />
        {v.chosen === p.id && <span className="chip chip-static trip-badge">{t('✓ Chosen')}</span>}
        <span className="chip chip-static">{p.addedBy.mine ? t('Added by your family') : t('Added by {family}', { family: mine(p.addedBy) })}</span>
      </span>
    </span>
  </>
}

export function PlacesPage({ t_: { trip }, placeId, removed }: { t_: TripApi; placeId: string | null; removed: boolean }) {
  const { places: v, error, retry, busy, run } = usePlaces(trip)
  const [editing, setEditing] = useState<VillagePlace | 'new' | null>(null)
  const heading = (title: string, sub?: ReactNode, actions?: ReactNode) => <><div className="meals-heading"><div><h2 className="page-title">{title}</h2></div>{actions}</div>{sub}</>
  if (error && !v) return <>{heading(t('Pick a place together'))}<LoadError what="trip" error={error} onRetry={retry} /></>
  if (v === undefined) return <>{heading(t('Pick a place together'))}<p role="status">{t('Loading…')}</p></>
  if (!v) return <>{heading(t('Pick a place together'))}<p className="state-card">{t('This trip isn’t shared with other families.')}</p></>
  const place = placeId ? v.places.find(p => p.id === placeId) : null
  const sheet = editing && <SuggestSheet trip={trip} place={editing === 'new' ? null : editing} run={run} onClose={() => setEditing(null)} />
  if (place) return <><PlacePage key={place.id} trip={trip} p={place} v={v} busy={busy} run={run} onEdit={() => setEditing(place)} />{sheet}</>
  return <>
    {heading(t('Pick a place together'),
      <p className="place-dim places-sub">{v.places.length ? <>{tn(v.places.length, '{n} place', '{n} places')} · {t('{n} of {of} families have rated', { n: familiesRated(v), of: v.families.length })}</> : t('Every family on this trip can suggest places and rate them.')}</p>,
      v.canAdd && <div className="meal-actions"><button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => setEditing('new')}><PlusIcon /> {t('Add a place')}</button></div>)}
    {(removed || placeId) && <p className="state-card" role="status">{t('This place isn’t on the list anymore.')}</p>}
    <PlacesList trip={trip} v={v} busy={busy} run={run} />
    {sheet}
  </>
}

function PlacesList({ trip, v, busy, run }: { trip: Trip; v: VillagePlaces; busy: boolean; run: Run }) {
  const who = useTripWho()
  const rate = useRate(trip, run)
  const [sort, setSort] = useState<'stars' | 'price'>('stars')
  const sortable = !!v.split && priceSortable(v.places)
  // A kid's own device rates right in the list; everyone else opens a place (a wall asks Who? there).
  const kid = who.kidId && v.raters.includes(who.kidId) && !v.closed ? who.kidId : null
  // Rating changes the order; here it stays as it was opened, so a card never moves under a finger.
  const [opened] = useState(() => v.places.map(p => p.id))
  const at = (p: VillagePlace) => opened.indexOf(p.id) < 0 ? opened.length : opened.indexOf(p.id)
  const list = sortable && sort === 'price' ? byPrice(v.places) : kid ? [...v.places].sort((a, b) => at(a) - at(b)) : v.places
  return <>
    {v.closed ? <p className="state-card" role="note">{t('Ratings are closed.')} {v.chosen ? null : t('The family that shared the trip chooses next.')}</p>
      : kid && v.places.length > 0 && <p className="place-dim places-sub">{t('Tap the stars to say how much you like each one.')}</p>}
    {!v.places.length && <p className="state-card">{v.canAdd ? t('No places yet. Paste a link or add one by hand, and every family can rate it.') : t('No places yet. Grown-ups add them, then you can rate them.')}</p>}
    {v.split && v.places.length > 0 && <SplitCard trip={trip} v={v} split={v.split} busy={busy} run={run} />}
    {sortable && <div className="field"><label>{t('Sort places')}</label><Segmented label={t('Sort places')} value={sort} onChange={setSort} options={[{ key: 'stars', label: t('Best rated') }, { key: 'price', label: t('Lowest price') }]} /></div>}
    <ul className="place-list">{list.map(p => <li key={p.id} className={`place-card ${v.chosen === p.id ? 'is-chosen' : ''}`}>
      <a className="place-link" href={placeHref(trip, p.id)}><PlaceBody trip={trip} p={p} v={v} /></a>
      {kid && <div className="place-kid">
        <Stars value={starsOf(p, kid)} label={t('Your stars for {place}', { place: p.name })} disabled={busy} onChange={n => void rate(p, kid, n)} />
        {p.url && <OpenListing url={p.url} name={p.name} />}
      </div>}
    </li>)}</ul>
    {v.canManage && v.places.length > 0 && <div className="places-close">
      <button type="button" className="btn btn-secondary trip-fit" disabled={busy} onClick={() => void run(() => api.decideTripPlaces(trip.id, { closed: !v.closed }), v.closed ? t('Ratings are open again') : t('Ratings closed'))}>{v.closed ? t('Open ratings again') : t('Close ratings')}</button>
      <p className="field-hint">{t('Ratings help, but never choose. Open a place to choose it for every family.')}</p>
    </div>}
  </>
}

const OpenListing = ({ url, name }: { url: string; name: string }) => <a className="btn btn-secondary trip-fit" href={url} target="_blank" rel="noopener noreferrer" aria-label={t('Open the listing for {place}', { place: name })}><ExternalIcon width={18} height={18} /> {t('Open listing')}</a>

/** How the price is split, for grown-ups: the sharing family picks, everyone sees the same, and it
 * says what it counts and who hasn't said how many are coming. */
export function SplitCard({ trip, v, split, busy, run }: { trip: Trip; v: VillagePlaces; split: NonNullable<VillagePlaces['split']>; busy: boolean; run: Run }) {
  const mine = useMine()
  const [talk] = useTripTalk(trip, true)
  if (!split.ways) return null
  const line = splitLine(split)
  const excluded = v.families.some(f => talk?.rsvps.some(r => r.answer === 'no' && (f.mine ? r.mine : !r.mine && r.family.url === f.url)))
  const person = split.mode === 'person'
  // Who's coming matters to a split by person, and to any price listed by the person.
  const byHead = person || v.places.some(p => p.price?.basis === 'person')
  const missing = split.missing.filter(f => !f.mine)
  return <section className="trip-card places-split" aria-labelledby="places-split-h">
    <h2 id="places-split-h">{t('Splitting the cost')}</h2>
    {v.canManage ? <Segmented label={t('Splitting the cost')} value={split.mode} disabled={busy} onChange={mode => void run(() => api.decideTripPlaces(trip.id, { split: mode }))}
      options={[{ key: 'family', label: t('Split by family') }, { key: 'person', label: t('Split by person') }]} /> : null}
    {line && <p className="field-hint">{line}</p>}
    {excluded && <p className="field-hint">{t("Families who can't go aren't counted.")}</p>}
    {byHead && missing.length > 0 && <p className="places-missing">{person ? t('Not in the split yet: {families}. They haven’t said how many are coming.', { families: familyNames(missing.map(mine)) }) : t('Still to say how many are coming: {families}. Prices by the person can’t be split until then.', { families: familyNames(missing.map(mine)) })}</p>}
    {byHead && split.missing.some(f => f.mine) && <p className="places-missing"><span>{t('We don’t know how many of you are coming yet. Answer Going or Maybe, then pick who’s coming.')}</span> <a className="btn btn-primary trip-fit" href={tripHref(trip.id, 'families')}>{t('Say who’s coming')}</a></p>}
    {split.nights === null && v.places.some(p => p.price && (p.price.basis === 'night' || p.price.basis === 'week')) && <p className="field-hint">{t('This trip has no dates yet, so prices by the night or week show as listed.')}</p>}
    {v.canManage && <p className="field-hint">{t('Every family sees the same split. Only grown-ups see prices.')}</p>}
  </section>
}

function PlacePage({ trip, p, v, busy, run, onEdit }: { trip: Trip; p: VillagePlace; v: VillagePlaces; busy: boolean; run: Run; onEdit: () => void }) {
  const { members } = useApp()
  const dialog = useDialog()
  const mine = useMine()
  const rate = useRate(trip, run)
  const acting = useActingAs(v.raters)
  const who = acting.who && v.raters.includes(acting.who) ? acting.who : null
  const chosen = v.chosen === p.id
  const total = v.split && totalLine(p, v.split), share = v.split && shareLine(p, v.split)
  const remove = async () => {
    const ok = p.addedBy.mine ? await dialog.confirm({ title: t('Delete “{name}”?', { name: p.name }), body: t('It goes for every family, with its stars.'), confirmLabel: t('Delete'), danger: true })
      : await dialog.confirm({ title: t('Take “{name}” off the trip?', { name: p.name }), body: t('{family} added it. It goes for every family, with its stars.', { family: mine(p.addedBy) }), confirmLabel: t('Take off'), danger: true })
    if (ok && await run(() => api.removeTripPlace(trip.id, p.id), p.addedBy.mine ? t('Deleted: {name}', { name: p.name }) : t('Taken off: {name}', { name: p.name }))) location.hash = tripHref(trip.id, 'places')
  }
  return <div className="place-page">
    <div className="meals-heading"><div><h2 className="page-title">{p.name}</h2></div>
      {p.addedBy.mine && v.canAdd && <div className="meal-actions"><button type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={onEdit}>{t('Edit')}</button></div>}
    </div>
    <p className="place-dim">{[kindLabel(p.kind), p.town, p.sleeps && tn(p.sleeps, 'Sleeps {n}', 'Sleeps {n}')].filter(Boolean).join(' · ')}</p>
    <PlacePhoto trip={trip} p={p} className="place-photo" />
    {p.price && <p className="place-price">{priceLabel(p.price)}</p>}
    {(total || share) && <p className="place-dim">{[total, share].filter(Boolean).map((x, i) => <span key={i} className="place-line">{x}</span>)}</p>}
    {v.split?.mode === 'person' && p.price && v.split.missing.length > 0 && <p className="place-dim">{t('Not in the split yet: {families}', { families: familyNames(v.split.missing.map(mine)) })}</p>}
    <p className="outing-tags">
      <TooSmall p={p} v={v} />
      {chosen && <span className="chip chip-static trip-badge">{t('✓ Chosen')}</span>}
      <span className="chip chip-static">{p.addedBy.mine ? t('Added by your family') : t('Added by {family}', { family: mine(p.addedBy) })}</span>
    </p>
    <div className="trip-stay-btns">
      <StayShare trip={trip.id} place={p.id} kind="place" />
      {p.url && <OpenListing url={p.url} name={p.name} />}
      {v.canManage && (chosen ? <button type="button" className="btn btn-secondary trip-fit" disabled={busy} onClick={() => void run(() => api.decideTripPlaces(trip.id, { chosen: null }), t('Choice cleared'))}>{t('Undo choice')}</button>
        : <button type="button" className="btn btn-primary trip-fit" disabled={busy} onClick={() => void run(() => api.decideTripPlaces(trip.id, { chosen: p.id }), t('Chosen: {name}', { name: p.name }))}>{t('Choose this one')}</button>)}
    </div>
    {v.canManage && !chosen && <p className="field-hint">{t('Choosing it shows every family where you’re staying. Ratings never choose.')}</p>}

    <section aria-labelledby="place-ours"><h3 id="place-ours" className="notes-title">{t('Your family')}</h3>
      {v.closed ? <p className="field-hint">{t('Ratings are closed.')}</p> : <div className="trip-vote">
        {acting.picker('rate')}
        {who ? <Stars value={starsOf(p, who)} label={t('{name}’s stars', { name: acting.name(who) })} disabled={busy} onChange={async n => { await rate(p, who, n); acting.done() }} />
          : acting.who && <p className="field-hint">{t('Only people going on this trip can rate its places.')}</p>}
      </div>}
      <ul className="trip-families">{v.raters.map(id => { const m = members.find(x => x.id === id); return m && <li key={id}>
        <Face m={m} /><span className="trip-family-main"><strong>{m.name}</strong></span>{starsOf(p, id) ? <Stars value={starsOf(p, id)} label={m.name} /> : <span className="place-dim">{t('Not yet')}</span>}
      </li> })}</ul>
      <p className="field-hint">{t('Other families see your family’s average and how many have rated, never who gave what. While only one of you has rated, the average is that rating.')}</p>
    </section>

    <section aria-labelledby="place-all"><h3 id="place-all" className="notes-title">{t('Every family')}</h3>
      <ul className="trip-families">{p.ratings.map(r => <li key={r.family.url || 'ours'}>
        <span className="trip-family-main"><strong>{mine(r.family)}</strong>{r.rated > 0 && <span>{ratedLine(r)}</span>}</span>
        {r.average === null ? <span className="place-dim">{t('Not yet')}</span> : <Score n={r.average} />}
      </li>)}</ul>
      {p.overall !== null && <p className="place-overall"><strong>{t('Overall ★ {score}', { score: score(p.overall) })}</strong> <span className="place-dim">{t('Each family counts the same, big or small.')}</span></p>}
    </section>
    {(p.addedBy.mine ? v.canAdd : v.canManage) && <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" disabled={busy} onClick={() => void remove()}>{p.addedBy.mine ? t('Delete place…') : t('Take off the trip…')}</button></div>}
  </div>
}

/** Who's coming from our family: the trip's own people. The other families get only how many. */
export function WhosComing({ t_: { trip, save, busy }, answer, overview = false }: { t_: TripApi; answer: VillageAnswer | null; overview?: boolean }) {
  const { members } = useApp()
  if (overview && (answer === 'no' || (answer && trip.memberIds.length > 0))) return null
  return <div className={overview ? 'trip-card trip-coming' : 'trip-coming'}>
    <Labeled label={t('Who’s coming from your family')}>{id => <PickField id={id} label={t('Who’s coming from your family')} multiple none={t('Nobody yet')} disabled={busy} value={trip.memberIds}
      onChange={memberIds => void save(revision => api.updateTrip(trip.id, { revision, memberIds }))} options={members.map(m => ({ value: m.id, label: m.name, lead: <Face m={m} /> }))} />}</Labeled>
    <p className="field-hint">{answer === 'yes' || answer === 'maybe' ? t('Other families see how many of you are coming, never who.') : t('Once you answer Going or Maybe, other families see how many of you are coming, never who.')}</p>
  </div>
}

/** Suggest a place, or change one we added. It says what every family will see before anything is sent. */
function SuggestSheet({ trip, place, run, onClose }: { trip: Trip; place: VillagePlace | null; run: Run; onClose: () => void }) {
  const { settings } = useApp()
  const id = useId()
  const [d, setD] = useState(() => ({
    kind: place?.kind ?? 'rental' as StayKind, name: place?.name ?? '', town: place?.town ?? '', url: place?.url ?? '', image: place?.image ?? '', sleeps: place?.sleeps ? String(place.sleeps) : '',
    amount: fromMinor(place?.price ?? null), currency: place?.price?.currency ?? settings.currency ?? 'USD', basis: (place ? place.price?.basis ?? '' : 'stay') as PriceBasis | '', fees: place?.price?.fees ?? 'unknown' as 'included' | 'extra' | 'unknown',
  }))
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null)
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD(x => ({ ...x, [k]: v }))
  const https = (s: string) => /^https:\/\//i.test(s.trim())
  const readLink = async () => {
    if (!https(d.url)) { setError(t('Paste a link that starts with https://')); return }
    setBusy('reading'); setError('')
    try {
      const r = await api.previewStayLink(d.url.trim())
      // Fills only what's empty, so nothing typed is lost.
      setD(x => ({ ...x, url: r.sourceUrl, name: x.name || r.name || '', town: x.town || r.town || '', image: x.image || r.imageUrl || '', sleeps: x.sleeps || (r.sleeps ? String(r.sleeps) : ''),
        ...(r.price && !x.amount && { amount: fromMinor(r.price), currency: r.price.currency, basis: r.price.basis ?? '', fees: r.price.fees }) }))
      setNote(r.ok && r.name ? t('Read from {site}. Check each field before adding: listings change.', { site: r.siteName ?? t('the page') }) : t('Couldn’t read that page. The link still saves; fill in the rest.'))
    } catch (e) { setError(errText(e, t('Could not read that link.'))) } finally { setBusy(null) }
  }
  const submit = async () => {
    const sleeps = d.sleeps.trim() ? Number(d.sleeps) : null, minor = d.amount.trim() ? toMinor(d.amount, d.currency) : null
    const wrong = !d.name.trim() ? t('Give it a name.')
      : d.url.trim() && !https(d.url) ? t('Paste a link that starts with https://')
      : d.image.trim() && !https(d.image) ? t('A picture link starts with https://')
      : sleeps !== null && (!Number.isInteger(sleeps) || sleeps < 1) ? t('Sleeps is a whole number, like 6.')
      : minor === undefined ? t('Check the price: a number like 212 or 1,480.50, and a currency like USD.') : ''
    setError(wrong)
    if (wrong) return
    const body: VillagePlaceInput = { kind: d.kind, name: d.name.trim(), town: d.town.trim() || null, url: d.url.trim() || null, image: d.image.trim() || null, sleeps, price: minor == null ? null : { amountMinor: minor, currency: d.currency, basis: d.basis || null, fees: d.fees } }
    setBusy('saving')
    const ok = await run(() => place ? api.updateTripPlace(trip.id, place.id, body) : api.addTripPlace(trip.id, body), t('Saved: {name}', { name: body.name }))
    setBusy(null)
    if (ok) onClose()
  }
  const field = (k: 'name' | 'town' | 'image' | 'sleeps' | 'amount', label: string, extra: Record<string, string | number | boolean> = {}) =>
    <div className="field"><label htmlFor={`${id}-${k}`}>{label}</label><input id={`${id}-${k}`} type={k === 'image' ? 'url' : 'text'} maxLength={k === 'image' ? 2000 : 200} value={d[k]} onChange={e => set(k, e.target.value)} {...extra} /></div>
  return <Sheet title={place ? t('Edit {name}', { name: place.name }) : t('Add a place')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} dirty="auto" actions={<>
    <button className="btn btn-secondary" disabled={!!busy} onClick={onClose}>{t('Cancel')}</button>
    <button className="btn btn-primary" type="submit" form={id} disabled={!!busy}>{busy === 'saving' ? t('Saving…') : place ? t('Save') : t('Share place')}</button>
  </>}>
    <form id={id} noValidate onSubmit={e => { e.preventDefault(); void submit() }}><fieldset className="meal-fieldset" disabled={!!busy}>
      <p className="places-told">{t('Every family on this trip will see its name, town, picture, link and how many it sleeps. Only their grown-ups see the price. Your notes and booking details aren’t sent.')}</p>
      <div className="field"><label htmlFor={`${id}-url`}>{t('Link (optional)')}</label>
        <div className="trip-link-row"><input id={`${id}-url`} type="url" inputMode="url" maxLength={2000} value={d.url} onChange={e => { set('url', e.target.value); setNote('') }} />
          <button type="button" className="btn btn-secondary trip-fit" disabled={!d.url.trim()} onClick={() => void readLink()}>{busy === 'reading' ? t('Reading…') : t('Read the page')}</button></div>
        <p className="field-hint" role="status">{note || t('The link goes to every family as you paste it, so leave out one that opens your own booking.')}</p></div>
      {field('name', t('Name'), { required: true, placeholder: t('Seagrass Cottage') })}
      {field('town', t('Town (optional)'))}
      <Choose label={t('Kind of place')} value={d.kind} onChange={v => set('kind', v)} options={KINDS.map(k => ({ value: k, emoji: STAY_EMOJI[k], label: kindLabel(k) }))} />
      {field('sleeps', t('Sleeps (optional)'), { inputMode: 'numeric', maxLength: 3 })}
      {field('image', t('Picture link (optional)'), { inputMode: 'url', placeholder: 'https://' })}
      <div className="meal-form-row">
        {field('amount', t('Price (optional)'), { inputMode: 'decimal', maxLength: 14, placeholder: '1,480' })}
        <div className="field trip-currency"><label htmlFor={`${id}-cur`}>{t('Currency')}</label><input id={`${id}-cur`} type="text" maxLength={3} autoCapitalize="characters" value={d.currency} onChange={e => set('currency', e.target.value.toUpperCase())} /></div>
      </div>
      {d.amount.trim() && <div className="meal-form-row">
        <Choose label={t('For')} value={d.basis} onChange={v => set('basis', v)} options={[{ value: 'stay', label: t('The whole stay') }, { value: 'night', label: t('A night') }, { value: 'week', label: t('A week') }, { value: 'person', label: t('A person') }, { value: '', label: t('Not sure') }]} />
        <Choose label={t('Fees and taxes')} value={d.fees} onChange={v => set('fees', v)} options={[{ value: 'unknown', label: t('Not sure') }, { value: 'included', label: t('Included') }, { value: 'extra', label: t('Extra') }]} />
      </div>}
    </fieldset>{error && <p className="field-error" role="alert">{error}</p>}</form>
  </Sheet>
}
