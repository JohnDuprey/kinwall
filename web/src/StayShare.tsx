import { useId, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { LinkIcon } from './icons.tsx'
import { t } from './i18n.ts'
import Sheet from './Sheet.tsx'

export default function StayShare({ trip, place, kind }: { trip: string; place: string; kind: 'place' | 'stay' }) {
  const { toast } = useApp()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ url: string; shared: boolean } | null>(null)
  const start = async () => {
    setOpen(true)
    setBusy(true)
    setLink(null)
    try { setLink(await api.makeStayLink(trip, kind, place)) }
    catch { /* The sheet shows the same failure for any unavailable place. */ }
    finally { setBusy(false) }
  }
  const nativeShare = typeof navigator.share === 'function'
  const text = link?.shared ? t('Your family and families on this shared trip can open this link.') : t('Only your family can open this link.')
  const copy = async () => {
    if (!link) return
    try { await navigator.clipboard.writeText(link.url); toast(t('Link copied')) }
    catch { toast(t('Could not copy. Select the link and copy it.'), true) }
  }
  const send = async () => {
    if (!link) return
    try { await navigator.share({ text, url: link.url }) }
    catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) await copy() }
  }
  return <>
    <button type="button" className="btn btn-secondary trip-fit" aria-haspopup="dialog" onClick={() => void start()}><LinkIcon width={20} height={20} /> {t('Share')}</button>
    {open && <Sheet title={t('Share a place to stay')} onClose={() => setOpen(false)} dismissable={!busy} actions={link ? <>
      <button type="button" className={nativeShare ? 'btn btn-secondary' : 'btn btn-primary'} onClick={() => void copy()}>{t('Copy link')}</button>
      {nativeShare && <button type="button" className="btn btn-primary" onClick={() => void send()}>{t('Share')}</button>}
    </> : undefined}>
      {link ? <div className="field">
        <label htmlFor={id}>{t('Link')}</label>
        <input id={id} type="url" readOnly value={link.url} onFocus={e => e.target.select()} />
        <p className="field-hint">{text}</p>
      </div> : <p role="status">{busy ? t('Making a link…') : t('Could not make a link.')}</p>}
    </Sheet>}
  </>
}
