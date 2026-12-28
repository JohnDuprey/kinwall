import { Fragment, useEffect, useRef, useState } from 'react'
import { usePeople as useApp } from './AppContext.tsx'
import { api, ApiError } from './api.ts'
import type { Member, Note, NoteTarget } from './types.ts'
import { readableOn } from './color.ts'
import { announce } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { Face, ChipFace } from './Face'
import { formatDate, intlLocale, MONTH_DAY, t } from './i18n.ts'

const POST_AS_KEY = 'kinwall.notePostAs' // member the last note was posted as
const MAX = 2000

export function relTime(iso: string): string {
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto', style: 'short' })
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (min < 1) return t('just now')
  if (min < 60) return rtf.format(-min, 'minute')
  if (min < 24 * 60) return rtf.format(-Math.round(min / 60), 'hour')
  if (min < 7 * 24 * 60) return rtf.format(-Math.round(min / 1440), 'day')
  return formatDate(new Date(iso), MONTH_DAY)
}

// Plain text with http(s) links made clickable. React escapes the text, so nothing in a note is ever HTML.
const URL_RE = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g
export function Linkified({ text }: { text: string }) {
  return <>{text.split(URL_RE).map((part, i) => i % 2
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow">{part}</a>
    : <Fragment key={i}>{part}</Fragment>)}</>
}

function readPostAs(): string | null {
  try { return localStorage.getItem(POST_AS_KEY) } catch { return null }
}

/** The notes thread on an event or list item: who said what, in their color. Tap a note to edit or
 * delete it; "+ Add note" (folded, like "+ Add to-do") posts a new one as the chosen member (on a
 * kid's own device, always as the kid). */
export default function NotesThread({ target, title: heading }: { target: NoteTarget; title?: string }) {
  const title = heading ?? t('Notes')
  const { members, selectedMemberId, meMemberId, refreshTick, toast, parentDevice } = useApp()
  // A kid's own device posts as the kid and changes only their notes; a wall screen only Someone's (the server refuses the rest).
  const kid = !parentDevice ? meMemberId : null
  const canChange = (n: Note) => parentDevice || (n.memberId ?? null) === kid
  const dialog = useDialog()
  const [notes, setNotes] = useState<Note[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [postAs, setPostAs] = useState<string | null>(() => {
    const last = readPostAs()
    return selectedMemberId ?? (members.some(m => m.id === last) ? last : meMemberId)
  })
  const addBtnRef = useRef<HTMLButtonElement>(null)
  const byId = new Map(members.map(m => [m.id, m]))
  // Names are drawn in the member's color, darkened/lightened just enough to read on the sheet.
  const cardBg = getComputedStyle(document.documentElement).getPropertyValue('--card').trim()
  const nameInk = (m: Member | undefined) => m && /^#[0-9a-f]{6}$/i.test(cardBg) ? readableOn(m.color, cardBg) : undefined
  const who = (n: Note) => byId.get(n.memberId ?? '')?.name ?? t('Someone')

  const load = () => api.getNotes(target).then(setNotes).catch(() => setNotes([]))
  useEffect(() => { load() }, [target, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  const fail = (e: unknown, fallback: string) => toast(e instanceof ApiError ? e.message : fallback, true)
  const collapse = () => { setAdding(false); setDraft(''); setTimeout(() => addBtnRef.current?.focus()) }
  const post = async () => {
    const body = draft.trim()
    if (!body) return
    try {
      await api.addNote(target, body, kid ?? postAs)
      try { if (postAs) localStorage.setItem(POST_AS_KEY, postAs) } catch { /* private mode */ }
      collapse(); load()
      announce(!kid && postAs ? t('Note posted as {name}', { name: byId.get(postAs)?.name ?? '' }) : t('Note posted'))
    } catch (e) { fail(e, t('Could not post note')) }
  }
  const startEdit = (n: Note) => { setEditing(n.id); setEditDraft(n.body) }
  // Leaving edit mode removes the focused textarea: put focus back on that note's Edit (or, once
  // deleted, "+ Add note") so keyboard users - and the sheet's Escape - don't lose their place.
  const threadRef = useRef<HTMLElement>(null)
  const stopEdit = (id: string) => {
    setEditing(null)
    setTimeout(() => (threadRef.current?.querySelector<HTMLElement>(`[data-note="${id}"] .note-edit`) ?? addBtnRef.current)?.focus())
  }
  const saveEdit = async (n: Note) => {
    const body = editDraft.trim()
    if (!body) return
    try { await api.updateNote(n.id, body); stopEdit(n.id); load(); announce(t('Note saved')) }
    catch (e) { fail(e, t('Could not save note')) }
  }
  const remove = async (n: Note) => {
    if (!await dialog.confirm({ title: t('Delete this note?'), body: `${who(n)}: “${n.body.length > 80 ? n.body.slice(0, 80) + '…' : n.body}”`, confirmLabel: t('Delete'), danger: true })) return
    try { await api.deleteNote(n.id); stopEdit(n.id); load(); announce(t('Note deleted')) }
    catch (e) { fail(e, t('Could not delete note')) }
  }
  const escape = (fn: () => void) => (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); fn() } } // before the sheet's own Escape

  const formId = `notes-add-${target}`
  return (
    <section ref={threadRef} className={`notes-thread ${notes.length === 0 && !adding ? 'is-folded' : ''}`} aria-label={title}>
      {/* Always: so + Add note doesn't read as part of a Notes field above it. */}
      <h3 className="notes-title">{title}</h3>
      {notes.length > 0 && (
        <ul className="notes-list">
          {notes.map(n => {
            const m = byId.get(n.memberId ?? '')
            const edited = n.updatedAt > n.createdAt
            return (
              <li key={n.id} data-note={n.id} className="note" style={{ ['--note-color' as string]: m?.color ?? 'var(--border)' }}
                onClick={e => { if (canChange(n) && editing !== n.id && !(e.target as HTMLElement).closest('a, button')) startEdit(n) }}>
                <div className="note-head">
                  {m ? <Face m={m} className="note-avatar" aria-hidden="true" /> : <span className="note-avatar" aria-hidden="true">?</span>}
                  <span className="note-name" style={{ color: nameInk(m) }}>{who(n)}</span>
                  <span className="note-time"><time dateTime={n.createdAt} title={new Date(n.createdAt).toLocaleString(intlLocale())}>{relTime(n.createdAt)}</time>{edited && ` · ${t('edited')}`}</span>
                  {editing !== n.id && canChange(n) && <button type="button" className="link-btn note-edit" onClick={() => startEdit(n)} aria-label={t('Edit note by {name}', { name: who(n) })}>{t('Edit')}</button>}
                </div>
                {editing === n.id ? (
                  <div className="note-form" onKeyDownCapture={escape(() => stopEdit(n.id))}>
                    <textarea value={editDraft} onChange={e => setEditDraft(e.target.value)} maxLength={MAX} autoFocus aria-label={t('Edit note by {name}', { name: who(n) })} rows={3} />
                    <div className="note-actions">
                      <span style={{ flex: 1 }} />
                      <button type="button" className="btn btn-secondary" onClick={() => stopEdit(n.id)}>{t('Cancel')}</button>
                      <button type="button" className="btn btn-primary" onClick={() => saveEdit(n)} disabled={!editDraft.trim()}>{t('Save')}</button>
                    </div>
                    <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" onClick={() => remove(n)}>{t('Delete note…')}</button></div>
                  </div>
                ) : (
                  <div className="note-body"><Linkified text={n.body} /></div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!adding ? (
        <button ref={addBtnRef} type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} aria-expanded={false} aria-controls={formId}
          onClick={() => { setPostAs(p => selectedMemberId ?? p); setAdding(true) }}>{t('+ Add note')}</button>
      ) : (
        <div id={formId} className="note-form" onKeyDownCapture={escape(collapse)}>
          <textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={MAX} autoFocus rows={3} placeholder={t('Add a note')} aria-label={t('New note')} />
          {members.length > 0 && !kid && (
            <div className="chip-row note-post-as" role="radiogroup" aria-label={t('Post as')}>
              <span className="note-post-as-label" aria-hidden="true">{t('Post as')}</span>
              {members.map(m => (
                <button key={m.id} type="button" role="radio" aria-checked={postAs === m.id} className={`chip ${postAs === m.id ? 'active' : ''}`}
                  style={{ ['--chip-color' as string]: m.color }} onClick={() => setPostAs(m.id)}><ChipFace m={m} /> {m.name}</button>
              ))}
              <button type="button" role="radio" aria-checked={postAs === null} className={`chip ${postAs === null ? 'active' : ''}`} onClick={() => setPostAs(null)}>{t('Someone')}</button>
            </div>
          )}
          <div className="note-actions">
            <span style={{ flex: 1 }} />
            <button type="button" className="btn btn-secondary" onClick={collapse}>{t('Cancel')}</button>
            <button type="button" className="btn btn-primary" onClick={post} disabled={!draft.trim()}>{t('Post')}</button>
          </div>
        </div>
      )}
    </section>
  )
}
