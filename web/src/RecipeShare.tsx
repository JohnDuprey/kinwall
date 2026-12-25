import { useId, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { LinkIcon } from './icons.tsx'
import { Segmented, Switch } from './a11y.tsx'
import type { Recipe, RecipeShare as Share } from './meal-types.ts'
import { msg, t, tm, tn } from './i18n.ts'
import { MemberPicker } from './MemberPicker.tsx'
import { Face } from './Face'
import { actingMember } from './actingAs.ts'
import { everyoneWord } from './family.ts'

const LINK_KINDS = [
  { key: 'readable', label: msg('Readable link') },
  { key: 'hard', label: msg('Hard-to-guess link') },
] as const

/** Shows a link for people as they'd type it: /r/борщ, not /r/%D0%B1…; what's copied stays the real address. */
const shown = (url: string) => { try { return decodeURI(url) } catch { return url } }

/** The recipe view's Share button. Anyone sends the recipe to people in the family (a note in their bell);
 * a parent also gets the link. The recipe's link (its name: /r/tuesday-tacos) opens for anyone signed in
 * to the family; "Anyone with the link can see it" makes the same address public, where the hard-to-guess
 * link is the other choice. Links made before family-only links stay public. */
export default function RecipeShare({ recipe, admin }: { recipe: Recipe; admin: boolean }) {
  const { toast } = useApp()
  const id = useId()
  const [share, setShare] = useState<Share | null>(recipe.share ?? null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const change = async (next?: { public?: boolean; readable?: boolean; newPreview?: boolean }) => {
    setBusy(true)
    try {
      const made = await api.shareRecipe(recipe.id, next)
      setShare({ url: made.url, createdAt: made.createdAt, public: made.public, readable: made.readable })
      if (next?.newPreview) toast(t('New link made. Links you sent before still open for your family, without the name and photo.'))
    }
    catch (e) { toast(e instanceof Error ? e.message : t('Could not make a link.'), true) }
    finally { setBusy(false) }
  }
  // Opening the sheet makes the link (family-only) or picks up the one it has, so Copy works at once.
  const start = () => { setOpen(true); if (admin) void change() }
  const copy = async () => {
    try { await navigator.clipboard.writeText(share!.url); toast(t('Link copied')) }
    catch { toast(t('Could not copy. Select the link and copy it.'), true) }
  }
  const send = () => navigator.share({ title: recipe.name, url: share!.url }).catch(() => {})
  const canShare = typeof navigator.share === 'function'
  // The recipe's name shows in bold where the language puts {name}.
  const sees = t("Anyone with this link can see {name}: its photo, ingredients and steps. Not your family's names, ratings, meals or notes.").split('{name}')
  return <>
    <button type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={start}>
      <LinkIcon width={20} height={20} /> {share?.public ? t('Shared') : t('Share')}
    </button>
    {open && <Sheet title={t('Share recipe')} onClose={() => setOpen(false)} dismissable={!busy} actions={admin && share ? <>
      <button type="button" className={`btn ${canShare ? 'btn-secondary' : 'btn-primary'}`} onClick={() => void copy()}>{t('Copy link')}</button>
      {canShare && <button type="button" className="btn btn-primary" onClick={() => void send()}>{t('Share')}</button>}
    </> : undefined}>
      {!recipe.archived && <SendToFamily recipe={recipe} onSent={() => setOpen(false)} />}
      {admin && <h3 className="recipe-share-step">{t('Link')}</h3>}
      {!admin ? null : !share ? <p className="field-hint" role="status">{busy ? t('Making a link…') : t('Could not make a link.')}</p> : <>
        <div className="field">
          <label htmlFor={id} className="sr-only">{t('Link')}</label>
          <input id={id} type="url" readOnly value={shown(share.url)} onFocus={e => e.target.select()} />
        </div>
        <p className="field-hint">{share.public ? t('They can save it to their own Kinwall from the page.') : t('The recipe’s name and photo show in the message. Only your family can open the recipe.')}</p>
        <Switch checked={share.public} disabled={busy} onChange={on => void change({ public: on })} label={t('Anyone with the link can see it')}
          hint={share.public ? <>{sees[0]}<strong>{recipe.name}</strong>{sees[1]}</> : t('Off: people outside your family see that the link isn’t shared with them.')} />
        {share.public && <div className="field">
          <label id={`${id}-kind`}>{t('Kind of link')}</label>
          <Segmented aria-labelledby={`${id}-kind`} label={t('Kind of link')} value={share.readable ? 'readable' : 'hard'} disabled={busy}
            options={LINK_KINDS.map(o => ({ key: o.key, label: tm(o.label) }))} onChange={k => void change({ readable: k === 'readable' })} />
          <p className="field-hint">{share.readable
            ? t('Uses the recipe’s name, so someone who knows the name could guess it.')
            : t('Only people you send it to can open it. The readable link no longer opens it outside your family.')}</p>
        </div>}
        {!share.public && <div className="sheet-danger-zone choice-actions">
          <button type="button" className="link-btn" disabled={busy} onClick={() => void change({ newPreview: true })}>{t('New link')}</button>
        </div>}
      </>}
    </Sheet>}
  </>
}

/** Send to family: pick people (nobody picked is everyone but you) and add a short note; they get
 * "Alex shared a recipe: Tuesday Tacos" in their bell and on their own devices. A person's own device
 * sends as them, a wall asks who's sending. No note while a parent has paused that person's posting. */
function SendToFamily({ recipe, onSent }: { recipe: Recipe; onSent: () => void }) {
  const { members, meMemberId, actingMemberId, settings, toast } = useApp()
  const people = members.filter(m => m.kind !== 'pet')
  const [picked, setFrom] = useState(meMemberId ?? actingMember(actingMemberId, people)?.id ?? '')
  const from = meMemberId ?? picked
  const [to, setTo] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const sender = people.find(m => m.id === from)
  const paused = !!sender && (settings.newscastPostingPaused ?? []).includes(sender.id)
  const send = async () => {
    setBusy(true)
    try {
      const sent = await api.sendRecipe(recipe.id, { to, ...(note.trim() && !paused ? { note: note.trim() } : {}), ...(meMemberId ? {} : { memberId: from }) })
      toast(tn(sent.to.length, 'Sent to {n} person', 'Sent to {n} people')); onSent()
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not send that'), true) } finally { setBusy(false) }
  }
  return <section className="recipe-send" aria-label={t('Send to family')}>
    <h3 className="recipe-share-step">{t('Send to family')}</h3>
    {!meMemberId && <div className="field">
      <label>{t('Who’s sending?')}</label>
      <div className="news-who news-who-row" role="group" aria-label={t('Who’s sending?')}>
        {people.map(m => <button key={m.id} type="button" className={`news-who-btn ${from === m.id ? 'active' : ''}`} aria-pressed={from === m.id} onClick={() => { setFrom(m.id); setTo(ids => ids.filter(x => x !== m.id)) }}><Face m={m} className="news-face news-face-sm" aria-hidden="true" /><span>{m.name}</span></button>)}
      </div>
    </div>}
    <MemberPicker members={people.filter(m => m.id !== from)} selected={to} onChange={setTo} label={t('Who gets it?')} noneLabel={everyoneWord(people)} />
    {paused ? <p className="field-hint">{t('{name} is taking a break from posting for now, so this goes without a note.', { name: sender!.name })}</p>
      : <div className="field">
        <label htmlFor={`send-note-${recipe.id}`}>{t('Note (optional)')}</label>
        <input id={`send-note-${recipe.id}`} type="text" maxLength={140} value={note} placeholder={t('Can we make this?')} onChange={e => setNote(e.target.value)} />
      </div>}
    <p className="field-hint">{t('They get it in their notifications. Tapping it opens the recipe.')}</p>
    <button type="button" className="btn btn-primary recipe-send-btn" disabled={busy || !from} onClick={() => void send()}>{t('Send')}</button>
  </section>
}
