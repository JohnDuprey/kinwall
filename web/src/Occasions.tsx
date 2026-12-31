// Food set aside for an occasion (docs/using/lists.md "Set aside for an occasion"): the receipt
// picker on a pantry list, the occasion's chips, "Had one", and putting leftovers back after.
import { useEffect, useState } from 'react'
import { api, ApiError } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { Choose } from './PickField.tsx'
import { CheckRow } from './a11y.tsx'
import { AnyEmojiField } from './AnyEmojiField.tsx'
import { actorName } from './addedBy.ts'
import { formatDate, t, tn } from './i18n.ts'
import { expiryStatus } from './pantry.ts'
import { useKeyboard } from './keyboard.ts'
import { homePantries, isOccasion, leftoverLine, occasionDates, occasionPhase, occasionWhen, openOccasions } from './occasion.ts'
import type { List, ListItem, PantryReceipt } from './types.ts'

const at = (d: string) => new Date(`${d}T12:00:00`)
const plusDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

/** 🧾 Just put away: pick food from a recent grocery order and set it aside for an occasion. */
export function JustPutAwaySheet({ lists, today, onClose, onDone }: { lists: List[]; today: string; onClose: () => void; onDone: (occasion: List) => void }) {
  const { members, toast } = useApp()
  const [receipts, setReceipts] = useState<PantryReceipt[] | null>(null)
  const [pick, setPick] = useState(0)
  const [on, setOn] = useState<string[]>([])
  const [step, setStep] = useState<'pick' | 'where'>('pick')
  const occasions = openOccasions(lists, today)
  const [to, setTo] = useState<string>(occasions[0]?.id ?? 'new')
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('🎉')
  const [from, setFrom] = useState(today)
  const [until, setUntil] = useState(plusDays(today, 7))
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<List | null>(null)
  const keyboard = useKeyboard()
  // The choices above the name can put it below a landscape keyboard. Scroll after the sheet's
  // keyboard layout has committed, rather than before its header/body change their sizes.
  useEffect(() => {
    if (!keyboard.up || step !== 'where') return
    const timer = setTimeout(() => {
      const input = document.activeElement
      if (input instanceof HTMLElement && input.closest('.sheet')) input.scrollIntoView({ block: 'center' })
    }, 250)
    return () => clearTimeout(timer)
  }, [keyboard.up, keyboard.covered, keyboard.top, step])
  useEffect(() => {
    api.getPantryRecent(14).then(r => setReceipts(r.receipts)).catch(() => { setReceipts([]); toast(t('Could not load recent groceries'), true) })
  }, [toast])
  const receipt = receipts?.[pick]
  const label = (r: PantryReceipt) => {
    const who = actorName(r.addedBy, members)
    const day = formatDate(at(r.gotOn), { weekday: 'short', month: 'short', day: 'numeric' })
    return who ? t('{day} · {who} · {n} things', { day, who, n: r.items.length }) : t('{day} · {n} things', { day, n: r.items.length })
  }
  const aside = (i: { listId: string }) => { const l = lists.find(x => x.id === i.listId); return !!l && isOccasion(l) } // already set aside: listed last
  const chosen = receipt?.items.filter(i => on.includes(i.id)) ?? []
  const newOne = to === 'new'
  const datesOk = !!from && !!until && until >= from
  const save = async () => {
    setBusy(true)
    try {
      const occasion = newOne
        ? created ?? await api.createList({ name: name.trim(), emoji, kind: 'todo', purpose: 'pantry', groupBy: 'category', sortBy: 'due', startsOn: from, endsOn: until })
        : lists.find(l => l.id === to)!
      if (newOne) setCreated(occasion)
      const bySource = new Map<string, string[]>()
      for (const i of chosen) if (i.listId !== occasion.id) bySource.set(i.listId, [...(bySource.get(i.listId) ?? []), i.id])
      for (const [src, ids] of bySource) {
        await api.moveListItems(src, ids, occasion.id)
        setOn(selected => selected.filter(id => !ids.includes(id)))
      }
      toast(tn(chosen.length, 'Set aside {n} thing for {name}', 'Set aside {n} things for {name}', { name: occasion.name }))
      onDone(occasion)
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not set it aside'), true); setBusy(false) }
  }

  if (step === 'where') return (
    <Sheet title={t('Set aside for…')} onClose={onClose} actions={<>
      <button className="btn btn-secondary" onClick={() => setStep('pick')}>{t('Back')}</button>
      <button className="btn btn-primary" disabled={busy || (newOne && (!name.trim() || !datesOk))} onClick={save}>{t('Set aside {n}', { n: chosen.length })}</button>
    </>}>
      <div className="sheet-links">{occasions.map(o => (
        <CheckRow key={o.id} id={`aside-${o.id}`} checked={to === o.id} onChange={() => setTo(o.id)}
          label={`${o.emoji ?? '🎉'} ${o.name} · ${occasionDates(o.startsOn!, o.endsOn!)}`} />
      ))}
      <CheckRow id="aside-new" checked={newOne} onChange={() => setTo('new')} label={t('➕ A new occasion')} /></div>
      {newOne && <>
        <div className="field">
          <label htmlFor="occasion-name">{t('Name')}</label>
          <input id="occasion-name" type="text" value={name} onChange={e => setName(e.target.value)} placeholder={t('e.g. Game night')} autoComplete="off" />
        </div>
        <div className="field"><label>{t('Emoji')}</label><AnyEmojiField value={emoji} onChange={setEmoji} /></div>
        <OccasionDateFields from={from} until={until} onFrom={setFrom} onUntil={setUntil} />
      </>}
    </Sheet>
  )

  return (
    <Sheet title={t('Just put away')} onClose={onClose} actions={<>
      <button className="btn btn-secondary" onClick={onClose}>{t('Not now')}</button>
      <button className="btn btn-primary" disabled={!chosen.length} onClick={() => setStep('where')}>{chosen.length ? t('Set aside {n}…', { n: chosen.length }) : t('Set aside…')}</button>
    </>}>
      <p className="field-hint occasion-intro">{t('Tick the treats for an occasion so they don’t get forgotten.')}</p>
      {receipts === null ? <p className="field-hint">{t('Loading…')}</p>
        : !receipts.length ? <p className="field-hint">{t('No groceries put away in the last two weeks.')}</p>
        : <>
          {receipts.length > 1 && <Choose label={t('Groceries from')} value={pick} onChange={v => { setPick(v); setOn([]) }}
            options={receipts.map((r, i) => ({ value: i, label: label(r) }))} />}
          {receipts.length === 1 && <p className="field-hint">{label(receipts[0])}</p>}
          <div className="meal-actions">
            <button type="button" className="link-btn" onClick={() => setOn(receipt!.items.filter(i => !aside(i)).map(i => i.id))}>{t('Select all')}</button>
            <button type="button" className="link-btn" onClick={() => setOn([])}>{t('Clear all')}</button>
          </div>
          <div className="sheet-links">{receipt!.items.slice().sort((a, b) => +aside(a) - +aside(b)).map(i => {
            const where = aside(i) ? lists.find(l => l.id === i.listId)!.name : null
            return <CheckRow key={i.id} id={`receipt-${i.id}`} checked={on.includes(i.id)} disabled={!!where}
              label={[i.title, i.quantity, where && t('In {list}', { list: where })].filter(Boolean).join(' · ')}
              onChange={v => setOn(o => (v ? [...o, i.id] : o.filter(x => x !== i.id)))} />
          })}</div>
        </>}
    </Sheet>
  )
}

/** From / Until about: an occasion's rough dates. */
export function OccasionDateFields({ from, until, onFrom, onUntil }: { from: string; until: string; onFrom: (v: string) => void; onUntil: (v: string) => void }) {
  return <div className="occasion-dates">
    <div className="field">
      <label htmlFor="occasion-from">{t('From')}</label>
      <input id="occasion-from" type="date" value={from} onChange={e => onFrom(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="occasion-until">{t('Until about')}</label>
      <input id="occasion-until" type="date" value={until} min={from || undefined} onChange={e => onUntil(e.target.value)} aria-describedby="occasion-until-hint" />
    </div>
    <p className="field-hint" id="occasion-until-hint">{t('On the last day, grown-ups get a reminder of what’s left. Afterwards, put leftovers back with one tap.')}</p>
  </div>
}

/** An occasion's read-only chips: 📅 dates, ⏳ how far along, 🍪 what's left and what's been had. */
export function OccasionChips({ list, items, today }: { list: List; items: ListItem[]; today: string }) {
  const p = occasionPhase(list.startsOn, list.endsOn, today)
  if (!p) return null
  const left = items.filter(i => !i.done).length, had = items.length - left
  return <div className="chip-row occasion-chips">
    <span className="chip chip-static"><span aria-hidden="true">📅 </span>{occasionDates(list.startsOn!, list.endsOn!)}</span>
    <span className="chip chip-static"><span aria-hidden="true">⏳ </span>{occasionWhen(p, list.startsOn!)}</span>
    <span className="chip chip-static"><span aria-hidden="true">🍪 </span>{had ? t('{left} left, {had} had', { left, had }) : t('{n} left', { n: left })}</span>
  </div>
}

/** "Had one": takes one off a count ("2" → "1"), the last one ticks it. */
export function HadOneButton({ listId, item, onDone }: { listId: string; item: ListItem; onDone: (item: ListItem) => void }) {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  const tap = async () => {
    setBusy(true)
    try { onDone(await api.hadOne(listId, item.id, item.quantity?.trim() || null)) }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not update item'), true) }
    finally { setBusy(false) }
  }
  return <button type="button" className="btn btn-secondary had-one-btn" disabled={busy} onClick={tap} aria-label={t('Had one {item}', { item: item.title })}>{t('Had one')}</button>
}

/** After the occasion: each thing left is Gone or goes back to the pantry it came from. */
export function OccasionLeftoversSheet({ list, items, lists, today, canExtend, onClose, onDone }: {
  list: List; items: ListItem[]; lists: List[]; today: string; canExtend: boolean; onClose: () => void; onDone: () => void
}) {
  const { toast } = useApp()
  const homes = homePantries(lists)
  const home = (i: ListItem) => homes.find(l => l.id === i.fromListId) ?? homes[0]
  const open = items.filter(i => !i.done)
  const [gone, setGone] = useState<string[]>(() => open.filter(i => expiryStatus(i.dueDate, today)?.status === 'expired').map(i => i.id))
  const [busy, setBusy] = useState(false)
  const done = async () => {
    setBusy(true)
    try {
      const r = await api.finishLeftovers(list.id, gone.filter(id => open.some(i => i.id === id)), open.filter(i => !gone.includes(i.id)).map(i => i.id))
      toast(r.kept ? tn(r.kept, 'Put {n} thing back', 'Put {n} things back') : t('Done: {name}', { name: list.name }))
      onDone()
    } catch (e) { toast(e instanceof ApiError ? e.message : t('Could not put the leftovers back'), true); setBusy(false) }
  }
  const extend = async () => {
    setBusy(true)
    try { await api.updateList(list.id, { endsOn: plusDays(list.endsOn! > today ? list.endsOn! : today, 3) }); onDone() }
    catch (e) { toast(e instanceof ApiError ? e.message : t('Could not save list'), true); setBusy(false) }
  }
  return (
    <Sheet title={t('Leftovers from {name}', { name: list.name })} onClose={onClose} actions={<>
      <button className="btn btn-primary" disabled={busy || (!homes.length && open.some(i => !gone.includes(i.id)))} onClick={done}>{t('Done')}</button>
    </>}>
      <p className="field-hint occasion-intro">{t('What’s still here goes back to the pantry. Mark anything that’s gone.')}</p>
      {!homes.length && <p className="field-hint occasion-intro">{t('Make a pantry list first to keep the food that’s left.')}</p>}
      {open.map(i => {
        const back = home(i), line = leftoverLine(i, today)
        return <div key={i.id} className="field occasion-leftover">
          <label id={`left-${i.id}`}>{i.title}<small className={line.passed ? 'snap-overdue' : undefined}>{line.text}</small></label>
          <Choose<'gone' | 'keep'> hideLabel aria-labelledby={`left-${i.id}`} label={i.title} value={gone.includes(i.id) ? 'gone' : 'keep'} onChange={v => setGone(g => (v === 'gone' ? [...g, i.id] : g.filter(x => x !== i.id)))}
            options={[{ value: 'gone' as const, label: t('Gone') }, { value: 'keep' as const, label: back ? t('Keep in {list}', { list: back.name }) : t('Keep it') }]} />
        </div>
      })}
      {canExtend && <div className="sheet-danger-zone"><button className="link-btn" disabled={busy} onClick={extend}>{t('Keep it open a few more days')}</button></div>}
    </Sheet>
  )
}
