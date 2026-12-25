import { useId, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { LinkIcon } from './icons.tsx'
import { Segmented, Switch } from './a11y.tsx'
import type { Recipe, RecipeShare as Share } from './meal-types.ts'
import { msg, t, tm } from './i18n.ts'

const LINK_KINDS = [
  { key: 'readable', label: msg('Readable link') },
  { key: 'hard', label: msg('Hard-to-guess link') },
] as const

/** Shows a link for people as they'd type it: /r/борщ, not /r/%D0%B1…; what's copied stays the real address. */
const shown = (url: string) => { try { return decodeURI(url) } catch { return url } }

/** A parent's Share button in the recipe view. The recipe's link (its name: /r/tuesday-tacos) opens
 * for anyone signed in to the family; "Anyone with the link can see it" makes the same address public,
 * where the hard-to-guess link is the other choice. Links made before family-only links stay public. */
export default function RecipeShare({ recipe }: { recipe: Recipe }) {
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
  const start = () => { setOpen(true); void change() }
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
    {open && <Sheet title={t('Share recipe')} onClose={() => setOpen(false)} dismissable={!busy} actions={share ? <>
      <button type="button" className={`btn ${canShare ? 'btn-secondary' : 'btn-primary'}`} onClick={() => void copy()}>{t('Copy link')}</button>
      {canShare && <button type="button" className="btn btn-primary" onClick={() => void send()}>{t('Share')}</button>}
    </> : undefined}>
      {!share ? <p className="field-hint" role="status">{busy ? t('Making a link…') : t('Could not make a link.')}</p> : <>
        <div className="field">
          <label htmlFor={id}>{t('Link')}</label>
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
