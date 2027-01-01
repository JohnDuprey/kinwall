// The village (docs/using/village.md; server: routes/village.ts, village.ts): Settings → Family →
// Village, and the village part of an event's sheet. Parents' devices only (the server refuses the rest).
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { useDialog } from './dialog.tsx'
import Sheet from './Sheet.tsx'
import { CheckRow, Segmented, Switch, announce } from './a11y.tsx'
import PickField, { Choose } from './PickField.tsx'
import { AnyEmojiField } from './AnyEmojiField.tsx'
import { LogOutIcon, MessageIcon } from './icons.tsx'
import { CustomColorSwatch } from './ColorSwatch.tsx'
import { colorName } from './color.ts'
import { CATEGORY_EMOJI, MEMBER_PALETTE, type EventInstance, type EventVillage, type Village, type VillageAnswer, type VillageGroup, type VillageLink } from './types.ts'
import { Linkified, relTime } from './NotesThread.tsx'
import { formatDate, intlLocale, MONTH_DAY, msg, t, tm, tn } from './i18n.ts'
import { useHashParam } from './hashQuery.ts'
import { useTripsTick } from './tripShared.tsx'
import { tripWhen } from './trips.ts'
import { tripFamilies, type TripFamilyRow } from './tripFamilies.ts'
import type { Trip, TripInvite, TripInviteState, TripVillage } from './trip-types.ts'
import type { TripApi } from './Trips.tsx'
import { WhosComing } from './TripPlaces.tsx'
import { commentName, familyLabel, firstUnread, host, sameNames, unreadBadge, villageFamilies } from './villageNames.ts'
import { rememberSameNames, useFamilyLabel } from './useFamilyLabel.ts'

type Toast = (m: string, persist?: boolean) => void
const failed = (toast: Toast, fallback: string) => (e: unknown) => toast(e instanceof ApiError ? e.message : fallback, true)
const groupLabel = (g: Pick<VillageGroup, 'name' | 'emoji'>) => `${g.emoji ? g.emoji + ' ' : ''}${g.name}`
// ✖ in its text form (U+FE0E): it takes the text color, where the emoji's dark gray is lost in dark mode.
const ANSWERS: { key: VillageAnswer; emoji: string; label: string }[] = [
  { key: 'yes', emoji: '✅', label: msg('Going') },
  { key: 'maybe', emoji: '🤔', label: msg('Maybe') },
  { key: 'no', emoji: '✖︎', label: msg('Can’t go') },
]

type Family = { url: string; name: string }
type Label = (f: Family) => string
/** Settings → Family → Village: the families we're linked with, invites, and our groups. */
export function VillageSettings({ toast, initialInvite }: { toast: Toast; initialInvite: string | null }) {
  const [village, setVillage] = useState<Village | null>(null)
  const [invite, setInvite] = useState<{ invite: string; expiresAt: string } | null>(null)
  const [joinText, setJoinText] = useState(initialInvite ?? '')
  const inviteLabel = useRef<HTMLLabelElement>(null)
  const canJoin = !!village?.address
  useLayoutEffect(() => {
    if (!initialInvite || !canJoin) return
    const focused = document.activeElement
    if (focused === document.body || focused?.id === 'village-title') inviteLabel.current?.focus()
  }, [canJoin, initialInvite])
  const [blockQuestionClosed, setBlockQuestionClosed] = useState(false)
  const [openLink, setOpenLink] = useState<VillageLink | null>(null)
  const [openGroup, setOpenGroup] = useState<VillageGroup | 'new' | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [nameFirst, setNameFirst] = useState<(() => void) | null>(null) // inviting, joining or accepting waits for the name
  const dialog = useDialog()
  const [loadFailed, setLoadFailed] = useState(false)
  const load = () => api.getVillage().then(v => { setVillage(v); setNameDraft(v.name); rememberSameNames(sameNames(villageFamilies(v))) }).catch(e => {
    if (village) failed(toast, t('Could not load your village'))(e)
    else setLoadFailed(true)
  })
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!village) return loadFailed
    ? <p className="settings-row-sub" role="status">{t('Could not load your village')}</p>
    : <p className="settings-row-sub" role="status">{t('Loading…')}</p>
  if (!village.address) return <p className="settings-row-sub" role="status">{t('This Kinwall needs its public address set before it can join a village. Whoever set up the server can add it (PUBLIC_URL).')}</p>

  const same = sameNames(villageFamilies(village))
  const label: Label = f => familyLabel(f, same)
  const named = (then: () => void) => () => { if (village.nameConfirmed) then(); else { setNameDraft(village.name); setNameFirst(() => then) } }
  const saveName = (then?: () => void) => api.setVillageName(nameDraft.trim()).then(r => {
    setNameFirst(null)
    toast(t('Saved: {name}', { name: r.name }))
    load()
    then?.()
  }).catch(failed(toast, t('Could not save the name')))
  const makeInvite = () => api.createVillageInvite().then(i => { setInvite(i); load() }).catch(failed(toast, t('Could not make an invite')))
  const copy = async () => { try { await navigator.clipboard.writeText(invite!.invite); toast(t('Invite copied')) } catch { toast(t('Could not copy the invite.'), true) } }
  const join = () => api.joinVillage(joinText.trim()).then(l => { setJoinText(''); toast(t('Sent. {family} will confirm and invite you back.', { family: label(l) })); load() }).catch(failed(toast, t('Could not use that invite')))
  const accept = async (l: VillageLink) => {
    if (!await dialog.confirm({ title: t('Link with “{name}”?', { name: label(l) }), body: t('Their Kinwall is at {address}. Confirm only if you know this family and this is their address.', { address: host(l.url) }), confirmLabel: t('Confirm and invite back') })) return
    api.acceptVillageLink(l.id).then(() => { toast(t('Linked both ways with {family}', { family: label(l) })); load() }).catch(failed(toast, t('Could not confirm')))
  }
  const status = (l: VillageLink) => ({ confirm: t('Used your invite. Confirm to link both ways.'), waiting: t('Waiting for them to confirm'), linked: t('Linked both ways'), blocked: t('Blocked') })[l.status]
  const linked = village.links.filter(l => l.status === 'linked')

  const joinField = (
    <div className="field">
      <label ref={inviteLabel} htmlFor="village-join" tabIndex={initialInvite ? -1 : undefined}>{t('Got an invite from another family?')}</label>
      <input id="village-join" type="text" value={joinText} onChange={e => setJoinText(e.target.value)} placeholder={t('Paste their invite link')} autoComplete="off" spellCheck={false} enterKeyHint="go" onKeyDown={e => { if (e.key === 'Enter' && joinText.trim()) named(join)() }} />
      <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start', marginTop: 8 }} disabled={!joinText.trim()} onClick={named(join)}>{t('Join their village')}</button>
    </div>
  )

  return (
    <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}>
      {initialInvite && joinField}
      <p className="settings-row-sub">{t('Families you link with see only the events and trips you share with a group, never your calendar, your family or your kids.')}</p>
      <div className="field">
        <label htmlFor="village-name">{t('Name other families see')}</label>
        <input id="village-name" type="text" value={nameDraft} maxLength={80} onChange={e => setNameDraft(e.target.value)} enterKeyHint="done" onKeyDown={e => { if (e.key === 'Enter' && nameDraft.trim()) saveName() }} />
        <div className="settings-row-sub">{village.nameConfirmed
          ? t('Every family in your village and your groups sees this name. Changing it doesn’t change your family name on this Kinwall.')
          : t('Not confirmed yet. Other families see your web address ({address}) until you confirm a name.', { address: host(village.address) })}</div>
        <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start', marginTop: 8 }} disabled={!nameDraft.trim() || (village.nameConfirmed && nameDraft.trim() === village.name)} onClick={() => saveName()}>{village.nameConfirmed ? t('Save name') : t('Confirm name')}</button>
      </div>
      <h3 className="notes-title">{t('Families')}</h3>
      {village.links.length === 0 && <p className="settings-row-sub">{t('No families yet. Invite one, or use an invite another family sent you.')}</p>}
      <div className="sheet-links" style={{ margin: 0 }}>
        {village.links.map(l => <Fragment key={l.id}>
          <button type="button" className="sheet-link" onClick={() => setOpenLink(l)}>
            <span aria-hidden="true" style={{ flex: 'none' }}>🏠</span>
            <span><span>{label(l)}</span><span className="settings-row-sub">{status(l)} · {host(l.url)}</span></span>
          </button>
          {l.status === 'confirm' && <div className="village-confirm"><button type="button" className="btn btn-primary" style={{ flex: 'none' }} onClick={named(() => accept(l))}>{t('Confirm and invite back')}</button></div>}
        </Fragment>)}
      </div>
      <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start' }} onClick={named(makeInvite)}>{t('Invite a family')}</button>
      {invite && (
        <div className="field">
          <label htmlFor="village-invite">{t('Send this to the other family')}</label>
          <input id="village-invite" type="text" readOnly value={invite.invite} onFocus={e => e.target.select()} />
          <div className="settings-row-sub">{t('It works once, for 24 hours (until {time}). Send them the link, then confirm here after they join.', { time: new Date(invite.expiresAt).toLocaleString(intlLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }) })}</div>
          <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start', marginTop: 8 }} onClick={copy}>{t('Copy invite')}</button>
        </div>
      )}
      {!initialInvite && joinField}

      {village.blocks?.filter(b => b.choice === 'stay').map(b => <p key={`${b.groupId}:${b.family}`} className="state-card" role="note">{t('{family} is blocked. What they share in {group} is kept out of here, but they can still see what you share there.', { family: label({ url: b.family, name: b.name }), group: village.groups.find(g => g.id === b.groupId)?.name ?? '' })}</p>)}
      <h3 className="notes-title">{t('Groups')}</h3>
      <p className="settings-row-sub">{t('A group is a few families from your village, like Scouts or a class. Its events show on your calendar in its color, with its emoji, and the calendar filter can show just them.')}</p>
      <div className="sheet-links" style={{ margin: 0 }}>
        {village.groups.map(g => (
          <button key={g.id} type="button" className="sheet-link" style={{ borderLeft: `8px solid ${g.color}` }} onClick={() => setOpenGroup(g)}>
            <span aria-hidden="true" style={{ flex: 'none' }}>{g.emoji ?? '🏘️'}</span>
            <span><span>{g.name}</span><span className="settings-row-sub">{g.families.map(label).join(', ')}</span></span>
          </button>
        ))}
      </div>
      <button type="button" className="btn btn-secondary" style={{ flex: 'none', alignSelf: 'flex-start' }} onClick={() => setOpenGroup('new')}>{t('New group')}</button>

      {village.blocks?.some(b => !b.choice) && <p className="state-card">{t('These groups are hidden until you choose what to do with each one.')} <button type="button" className="btn btn-secondary" onClick={() => setBlockQuestionClosed(false)}>{t('Review')}</button></p>}
      {village.blocks?.some(b => !b.choice) && !blockQuestionClosed && <Sheet title={t('A blocked family is in a group')} onClose={() => setBlockQuestionClosed(true)}>
        <p className="settings-row-sub">{t('These groups are hidden until you choose what to do with each one.')}</p>
        {village.blocks.filter(b => !b.choice).map(b => <section key={`${b.groupId}:${b.family}`} className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}>
          <h3 className="notes-title">{village.groups.find(g => g.id === b.groupId)?.name}</h3>
          <p>{t('You blocked {family}. If you stay, their events, trips and comments in this group are removed from here and new ones are kept out. They can still see what you share in this group.', { family: label({ url: b.family, name: b.name }) })}</p>
          <button type="button" className="btn btn-secondary" onClick={() => api.chooseVillageBlock(b.groupId, b.family, 'stay').then(load).catch(failed(toast, t('Could not change the group')))}>{t('Stay in the group')}</button>
          <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" onClick={() => api.chooseVillageBlock(b.groupId, b.family, 'leave').then(load).catch(failed(toast, t('Could not change the group')))}>{t('Leave the group')}</button></div>
        </section>)}
      </Sheet>}
      {nameFirst && <Sheet title={t('Confirm the name other families see')} onClose={() => setNameFirst(null)} actions={<button type="button" className="btn btn-primary" disabled={!nameDraft.trim()} onClick={() => saveName(nameFirst)}>{t('Confirm name')}</button>}>
        <p className="settings-row-sub">{t('Every family you link with, and every family in your groups, sees this name. Pick one they’ll know you by. It doesn’t change your family name on this Kinwall.')}</p>
        <div className="field">
          <label htmlFor="village-name-first">{t('Name other families see')}</label>
          <input id="village-name-first" type="text" value={nameDraft} maxLength={80} autoFocus onChange={e => setNameDraft(e.target.value)} enterKeyHint="done" onKeyDown={e => { if (e.key === 'Enter' && nameDraft.trim()) saveName(nameFirst) }} />
        </div>
      </Sheet>}
      {openLink && <FamilySheet link={openLink} label={label} toast={toast} onClose={() => setOpenLink(null)} onChanged={() => { setOpenLink(null); load() }} />}
      {openGroup && <GroupSheet group={openGroup === 'new' ? null : openGroup} linked={linked} label={label} toast={toast} onClose={() => setOpenGroup(null)} onChanged={g => { setOpenGroup(g); load() }} />}
    </div>
  )
}

function FamilySheet({ link, label, toast, onClose, onChanged }: { link: VillageLink; label: Label; toast: Toast; onClose: () => void; onChanged: () => void }) {
  const dialog = useDialog()
  const remove = async () => {
    const ok = link.status === 'blocked'
      ? await dialog.confirm({ title: t('Remove the block on “{name}”?', { name: label(link) }), body: t('What they share in groups another family runs shows here again from now on. Groups still waiting for your answer about them open again, and what you shared there while they waited is sent. To link again, one of you sends a new invite.'), confirmLabel: t('Remove the block') })
      : await dialog.confirm({ title: t('Remove “{name}”?', { name: label(link) }), body: t('Access ends right away. The other family’s Kinwall may keep what it already received. We retry the removal notice for seven days. If you’re both in a group another family runs, they still see what you share there. Block them to hide those groups.'), confirmLabel: t('Remove'), danger: true })
    if (!ok) return
    api.removeVillageLink(link.id).then(onChanged).catch(failed(toast, t('Could not remove them')))
  }
  const block = async () => {
    if (!await dialog.confirm({ title: t('Block “{name}”?', { name: label(link) }), body: t('Access ends right away. The other family’s Kinwall may keep what it already received. We retry the removal notice for seven days.'), confirmLabel: t('Block'), danger: true })) return
    api.blockVillageLink(link.id).then(onChanged).catch(failed(toast, t('Could not block them')))
  }
  return (
    <Sheet title={label(link)} onClose={onClose}>
      <p className="settings-row-sub">{host(link.url)} · {t('Linked {date}', { date: new Date(link.createdAt).toLocaleDateString(intlLocale()) })}</p>
      <div className="sheet-danger-zone">
        {link.status === 'linked' && <p className="field-hint">{t('If you remove or block them, access ends right away. Their Kinwall may keep what it already received, and we keep sending the removal notice for seven days.')}</p>}
        <button type="button" className="link-btn link-danger" onClick={remove}>{link.status === 'blocked' ? t('Remove the block') : link.status === 'confirm' ? t('Say no') : t('Remove from your village')}</button>
        {link.status !== 'blocked' && <button type="button" className="link-btn link-danger" onClick={block}>{t('Block')}</button>}
      </div>
    </Sheet>
  )
}

function GroupSheet({ group, linked, label, toast, onClose, onChanged }: { group: VillageGroup | null; linked: VillageLink[]; label: Label; toast: Toast; onClose: () => void; onChanged: (g: VillageGroup | null) => void }) {
  const dialog = useDialog()
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('🍀')
  const [color, setColor] = useState(MEMBER_PALETTE[3])
  const create = () => api.createVillageGroup({ name: name.trim(), emoji, color }).then(g => { announce(t('Made {group}', { group: g.name })); onChanged(g) }).catch(failed(toast, t('Could not make the group')))
  if (!group) return (
    <Sheet title={t('New group')} onClose={onClose} actions={<button className="btn btn-primary" onClick={create} disabled={!name.trim()}>{t('Make group')}</button>}>
      <div className="field"><label htmlFor="village-group-name">{t('Name')}</label><input id="village-group-name" type="text" value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder={t('Scouts')} autoFocus /></div>
      <div className="field">
        <label>{t('Emoji')}</label>
        <div className="emoji-swatch-row">
          {['🍀', '⚜️', ...CATEGORY_EMOJI].map(e => <button key={e} className={`emoji-swatch ${emoji === e ? 'active' : ''}`} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>{e}</button>)}
        </div>
        <AnyEmojiField value={emoji} onChange={setEmoji} />
      </div>
      <div className="field">
        <label>{t('Color')}</label>
        <div className="color-swatch-row">
          {MEMBER_PALETTE.map(c => <button key={c} className={`color-swatch ${color === c ? 'active' : ''}`} aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} aria-label={colorName(c)} />)}
          <CustomColorSwatch value={color} presets={MEMBER_PALETTE} onChange={setColor} label={t('Custom group color')} />
        </div>
        <div className="settings-row-sub">{t('Every family in the group sees its events in this color, with this emoji.')}</div>
      </div>
    </Sheet>
  )
  const setFamilies = async (ids: string[]) => {
    try {
      let g = group
      for (const id of ids.filter(id => !group.linkIds.includes(id))) g = await api.addToVillageGroup(group.id, id)
      for (const id of group.linkIds.filter(id => !ids.includes(id))) g = await api.removeFromVillageGroup(group.id, id)
      onChanged(g)
    } catch (e) { failed(toast, t('Could not change the group'))(e) }
  }
  const end = async () => {
    const ok = await dialog.confirm(group.mine
      ? { title: t('Delete “{name}”?', { name: group.name }), body: t('It leaves every family’s calendar, with its answers and comments. Your own events stay on your calendar.'), confirmLabel: t('Delete'), danger: true }
      : { title: t('Leave “{name}”?', { name: group.name }), body: t('Its events leave your calendar. Your own events stay on your calendar.'), confirmLabel: t('Leave'), danger: true })
    if (ok) api.removeVillageGroup(group.id).then(() => onChanged(null)).catch(failed(toast, t('Could not change the group')))
  }
  return (
    <Sheet title={groupLabel(group)} onClose={onClose}>
      <div className="chip-row">{group.families.map(f => <span key={f.url} className="chip chip-static">🏠 {label(f)}</span>)}</div>
      {group.mine
        ? <PickField label={t('Families you added')} multiple value={group.linkIds} onChange={setFamilies} options={linked.map(l => ({ value: l.id, label: label(l), lead: '🏠' }))} hint={linked.length ? t('Tap to add a family you’re linked with, or take one out.') : t('Link with a family first: invite them from Village.')} />
        : <p className="settings-row-sub">{t('{family} made this group and adds the families in it.', { family: group.families[0] ? label(group.families[0]) : '' })}</p>}
      <div className="sheet-danger-zone"><button type="button" className="link-btn link-danger" onClick={end}>{group.mine ? t('Delete group') : t('Leave group')}</button></div>
    </Sheet>
  )
}

type Rsvp = EventVillage['rsvps'][number]
type Comment = EventVillage['comments'][number]

/** A group's part of a shared event or trip: its name once (with the messages button, when given),
 * one line for who shared it, then our answer with the other families' beside it. */
function GroupThread({ group, line, before, answerLabel, rsvps, onAnswer, titleAction }: {
  group: Pick<VillageGroup, 'name' | 'emoji' | 'color'>; line: ReactNode; before?: ReactNode; answerLabel: string
  rsvps: Rsvp[]; onAnswer: (a: VillageAnswer) => void; titleAction?: ReactNode
}) {
  const label = useFamilyLabel()
  const mine = rsvps.find(r => r.mine)?.answer ?? null
  const others = rsvps.filter(r => !r.mine)
  return <section className="notes-thread village-event" aria-label={group.name} style={{ ['--group-color' as string]: group.color }}>
    <div className="village-title-row"><h3 className="notes-title village-group-name">{groupLabel(group)}</h3>{titleAction}</div>
    <p className="settings-row-sub">{line}</p>
    {before}
    <div className="village-answer-row">
      <Segmented label={answerLabel} value={mine} onChange={onAnswer}
        options={ANSWERS.map(a => ({ key: a.key, label: <><span className="answer-icon" aria-hidden="true">{a.emoji}</span> {tm(a.label)}</>, ariaLabel: tm(a.label) }))} />
      {others.length > 0 && <ul className="village-answers">
        {others.map(r => { const a = ANSWERS.find(x => x.key === r.answer)!; return <li key={r.family.url}><span aria-hidden="true">{a.emoji}</span> <b>{label(r.family)}</b> · {tm(a.label)}</li> })}
      </ul>}
    </div>
  </section>
}

type Talk = { comments: Comment[]; unread: number; readAt: string | null }

/** The small button that opens a shared event's or trip's messages, with how many of the other
 * families' messages are new (9+ above nine, none at 0). */
export function MessagesButton({ unread, onClick, className = '' }: { unread: number; onClick: () => void; className?: string }) {
  return <button type="button" className={`btn btn-secondary village-msgs ${className}`} aria-haspopup="dialog" onClick={onClick}
    aria-label={unread ? tn(unread, 'Messages, {n} unread', 'Messages, {n} unread') : t('Messages')}>
    <MessageIcon width={22} height={22} />
    {unreadBadge(unread) && <span className="bell-badge" aria-hidden="true">{unreadBadge(unread)}</span>}
  </button>
}

/** A shared event's or trip's messages: oldest first, scrolled to the newest, a line where the unread
 * ones start, and the box at the bottom. Opening it marks what's shown as read, here only. */
export function MessagesSheet({ title, group, talk, onRead, onPost, onDelete, onClose }: {
  title: string; group: Pick<VillageGroup, 'name'>; talk: Talk; onRead: (at: string) => void
  onPost: (body: string) => Promise<boolean>; onDelete: (id: string) => void; onClose: () => void
}) {
  const label = useFamilyLabel()
  const [since] = useState(talk.readAt) // where unread started when it opened
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const newest = talk.comments.at(-1)?.createdAt
  useEffect(() => {
    if (newest) onRead(newest)
    list.current?.lastElementChild?.scrollIntoView({ block: 'end' })
  }, [newest]) // eslint-disable-line react-hooks/exhaustive-deps -- once per newest message
  const newFrom = firstUnread(talk.comments, since)
  const send = async () => {
    if (!draft.trim() || busy) return
    setBusy(true)
    if (await onPost(draft.trim())) setDraft('')
    setBusy(false)
  }
  // The box starts one line high and grows with what's typed, up to a few lines (then it scrolls).
  const grow = (el: HTMLTextAreaElement) => { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px` }
  return <Sheet title={t('Messages · {title}', { title })} className="village-messages" onClose={onClose} actions={
    <form className="village-compose" onSubmit={e => { e.preventDefault(); void send() }}>
      <textarea rows={1} value={draft} maxLength={2000} placeholder={t('Write to the group…')} aria-label={t('Message {group}', { group: group.name })}
        onChange={e => { setDraft(e.target.value); grow(e.target) }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      <button type="submit" className="btn btn-primary" disabled={!draft.trim() || busy} aria-label={t('Send to {group}', { group: group.name })}>{t('Send')}</button>
    </form>}>
    {talk.comments.length ? <ul className="notes-list village-comments" ref={list}>
      {talk.comments.map((m, i) => <Fragment key={m.id}>
        {i === newFrom && <li className="village-unread-line">{t('New messages')}</li>}
        <li className="note" style={{ ['--note-color' as string]: m.mine ? 'var(--accent)' : 'var(--border)' }}>
        <div className="note-head">
          <span className="note-name">{commentName(m, label)}</span>
          <span className="note-time"><time dateTime={m.createdAt}>{relTime(m.createdAt)}</time></span>
          {m.mine && <button type="button" className="link-btn" onClick={() => onDelete(m.id)}>{t('Delete')}</button>}
        </div>
        <div className="note-body"><Linkified text={m.body} /></div>
      </li></Fragment>)}
    </ul> : <p className="state-card village-no-messages">{t('No messages yet. Say hello to {group}.', { group: group.name })}</p>}
  </Sheet>
}

/** A notification link to a shared thing's messages (?messages=1): opened once its page has loaded. */
export const messagesLink = { pending: null as string | null }

const sharedLine = (shared: { by: { url: string; name: string } | null; via?: { url: string; name: string } | null }, label: (f: { url: string; name: string }) => string, ours: string) =>
  shared.by ? (shared.via ? t('Shared by {family}, passed on by {hub}', { family: label(shared.by), hub: label(shared.via) }) : t('Shared by {family}', { family: label(shared.by) })) : ours

/** An event's group (parents' devices), loaded once for its sheet: the section, and Stop sharing for
 * the sheet's own actions at the bottom. */
export function useEventVillage(event: EventInstance, on: boolean) {
  const { toast } = useApp()
  const dialog = useDialog()
  const [v, setV] = useState<EventVillage | null>(null)
  const [groups, setGroups] = useState<VillageGroup[]>([])
  const occurrence = event.rrule ? event.start : undefined // a repeating event is answered one occurrence at a time
  useEffect(() => {
    if (!on) return
    api.getEventVillage(event.id, occurrence).then(r => { setV(r); if (r.canShare) api.getVillage().then(x => setGroups(x.groups)).catch(() => {}) }).catch(() => setV(null))
  }, [event.id, occurrence, on])
  const fail = failed(toast, t('Could not save'))
  const stop = v?.shared && !v.shared.by ? async () => {
    if (!await dialog.confirm({ title: t('Stop sharing “{name}”?', { name: event.title }), body: t('It leaves the other families’ calendars, with its answers and comments.'), confirmLabel: t('Stop sharing'), danger: true })) return
    api.stopSharingEvent(event.id).then(() => api.getEventVillage(event.id, occurrence).then(setV)).catch(fail)
  } : null
  return { event, v: on ? v : null, setV, groups, occurrence, fail, stop }
}

/** In an event's sheet (parents' devices): share it with a group, or its group's answers and comments. */
export function EventVillageSection({ village: { event, v, setV, groups, occurrence, fail } }: { village: ReturnType<typeof useEventVillage> }) {
  const { toast } = useApp()
  const dialog = useDialog()
  const label = useFamilyLabel()
  const [talking, setTalking] = useState(false)
  useEffect(() => { if (v?.shared && messagesLink.pending === event.id) { messagesLink.pending = null; setTalking(true) } }, [v?.shared, event.id])
  if (!v || (!v.shared && !(v.canShare && groups.length))) return null
  const share = async (g: VillageGroup) => {
    if (!await dialog.confirm({ title: t('Share with {group}?', { group: groupLabel(g) }), body: t('Every family in it sees its title, time and place, and can answer and comment. Its notes and who’s going from your family stay here.'), confirmLabel: t('Share') })) return
    api.shareEventWithVillage(event.id, g.id).then(r => { setV(r); toast(t('Shared with {group}', { group: g.name })) }).catch(fail)
  }
  if (!v.shared) return (
    <section className="notes-thread" aria-label={t('Village')}>
      <h3 className="notes-title">{t('Share with a group')}</h3>
      <div className="chip-row">{groups.map(g => <button key={g.id} type="button" className="chip" style={{ ['--chip-color' as string]: g.color }} onClick={() => share(g)}>{groupLabel(g)}</button>)}</div>
    </section>
  )
  const { shared } = v
  const day = occurrence ? formatDate(new Date(occurrence), MONTH_DAY) : ''
  const callOff = async () => {
    if (!occurrence || !await dialog.confirm({ title: t('Call off {date}?', { date: day }), body: t('Every family in the group sees this one called off. The other dates stay on.'), confirmLabel: t('Call off'), danger: true })) return
    api.cancelVillageOccurrence(event.id, occurrence, true).then(setV).catch(fail)
  }
  // Messages are for the whole event; the answers shown stay this occurrence's.
  const keepOccurrence = (r: EventVillage) => (x: EventVillage | null) => occurrence && x ? { ...r, rsvps: x.rsvps, cancelled: x.cancelled } : r
  const remove = async (id: string) => {
    if (!await dialog.confirm({ title: t('Delete this comment?'), body: t('It goes for every family.'), confirmLabel: t('Delete'), danger: true })) return
    api.deleteVillageComment(event.id, id).then(r => setV(keepOccurrence(r))).catch(fail)
  }
  return <GroupThread group={shared.group} line={sharedLine(shared, label, t('You shared this event.'))}
    answerLabel={occurrence ? t('Your family on {date}', { date: day }) : t('Your family')}
    before={<>
      {occurrence && v.cancelled && <div className="village-called-off" role="status">
        <span>{shared.by ? t('🚫 {family} called off {date} for everyone.', { family: label(shared.by), date: day }) : t('🚫 You called off {date} for everyone.', { date: day })}</span>
        {!shared.by && <button type="button" className="btn btn-secondary" style={{ flex: 'none' }} onClick={() => api.cancelVillageOccurrence(event.id, occurrence, false).then(setV).catch(fail)}>{t('Bring it back')}</button>}
      </div>}
      {occurrence && <p className="settings-row-sub">{t('It repeats: your answer is for {date} only.', { date: day })}</p>}
      {occurrence && !shared.by && !v.cancelled && <button type="button" className="link-btn link-danger village-call-off" onClick={callOff}>{t('Call off {date} for everyone', { date: day })}</button>}
    </>}
    rsvps={v.rsvps}
    onAnswer={a => api.answerVillageEvent(event.id, a, occurrence).then(setV).catch(fail)}
    titleAction={<>
      <MessagesButton unread={v.unread} onClick={() => setTalking(true)} />
      {talking && <MessagesSheet title={event.title} group={shared.group} talk={v} onClose={() => setTalking(false)}
        onRead={at => api.readVillageEvent(event.id, at).then(() => setV(x => x && { ...x, unread: 0, readAt: at })).catch(() => {})}
        onPost={body => api.commentOnVillageEvent(event.id, body).then(r => { setV(keepOccurrence(r)); announce(t('Comment posted')); return true }).catch(e => { fail(e); return false })}
        onDelete={id => void remove(id)} />}
    </>} />
}

/** Stop sharing a trip of ours, after asking (the trip's More menu). */
export async function stopSharingTrip(trip: Trip, save: TripApi['save'], dialog: ReturnType<typeof useDialog>) {
  if (!await dialog.confirm({ title: t('Stop sharing “{name}”?', { name: trip.title }), body: t('It leaves the other families’ trips, with its answers and comments. What other families added to your day plan goes too.'), confirmLabel: t('Stop sharing'), danger: true })) return
  void save(async () => { await api.stopSharingTrip(trip.id); return api.getTrip(trip.id) }, t('Stopped sharing: {title}', { title: trip.title }))
}

const INVITE_STATES: Record<TripInviteState, { emoji: string; label: string }> = {
  invited: { emoji: '✉️', label: msg('Invited') },
  accepted: { emoji: '✅', label: msg('Accepted') },
  declined: { emoji: '✖︎', label: msg('Declined') },
  left: { emoji: '🚪', label: msg('Left') },
}

/** Pick families from a group: every row a checkable row, all ticked to start. */
function FamilyPicks({ families, picked, onChange, label }: { families: Family[]; picked: string[]; onChange: (v: string[]) => void; label: Label }) {
  const id = useId()
  if (!families.length) return <p className="settings-row-sub">{t('No other families in this group yet.')}</p>
  const all = picked.length === families.length
  return <div className="field" role="group" aria-labelledby={id}>
    <label id={id}>{tn(families.length, 'Invite: {n} of {total} family', 'Invite: {n} of {total} families', { n: picked.length, total: families.length })}</label>
    <div className="sheet-links village-picks">
      {families.length > 1 && <CheckRow checked={all} onChange={on => onChange(on ? families.map(f => f.url) : [])} label={t('Every family')} />}
      {families.map(f => <CheckRow key={f.url} checked={picked.includes(f.url)} label={label(f)}
        onChange={on => onChange(on ? [...picked, f.url] : picked.filter(u => u !== f.url))} />)}
    </div>
  </div>
}

/** Where a family stands, as its icon alone: the word is its tooltip and what a screen reader hears. */
function FamilyMark({ r }: { r: TripFamilyRow }) {
  const x = r.state === 'accepted' ? ANSWERS.find(a => a.key === r.answer) : INVITE_STATES[r.state]
  const word = x ? tm(x.label) : t('No answer yet')
  return <span className={x ? 'trip-family-mark' : 'trip-family-mark trip-family-mark-none'} role="img" aria-label={word} title={word}>{x?.emoji ?? '–'}</span>
}

/** Our family's answer to a shared trip: Going, Maybe or Can't go. */
function TripAnswer({ trip, talk, setTalk, labelledBy }: { trip: Trip; talk: TripVillage; setTalk: (v: TripVillage) => void; labelledBy: string }) {
  const { toast } = useApp()
  return <Segmented label={t('Your family')} aria-labelledby={labelledBy} value={talk.rsvps.find(r => r.mine)?.answer ?? null}
    onChange={a => api.answerVillageTrip(trip.id, a).then(setTalk).catch(failed(toast, t('Could not save')))}
    options={ANSWERS.map(a => ({ key: a.key, label: <><span className="answer-icon" aria-hidden="true">{a.emoji}</span> {tm(a.label)}</>, ariaLabel: tm(a.label) }))} />
}

/** On a shared trip's overview until our family has answered (parents' devices): the question and its three answers. */
export function TripAnswerCard({ trip, talk, setTalk }: { trip: Trip; talk: TripVillage | null; setTalk: (v: TripVillage) => void }) {
  if (!talk?.shared || talk.rsvps.some(r => r.mine)) return null
  return <section className="trip-card trip-answer" aria-labelledby="trip-answer-h">
    <h2 id="trip-answer-h">{t('Is your family going?')}</h2>
    <TripAnswer trip={trip} talk={talk} setTalk={setTalk} labelledBy="trip-answer-h" />
  </section>
}

/** A shared trip's Families page (#/trips?trip=<id>&part=families, parents' devices): our answer, then
 * the families by where they stand. On our trip, with what a parent can do about each; on theirs, only
 * the families on it, as our Kinwall already knows them. Empty groups are left out. */
export function FamiliesPage({ t_ }: { t_: TripApi }) {
  const { trip, save } = t_
  const { toast } = useApp()
  const dialog = useDialog()
  const label = useFamilyLabel()
  const [talk, setTalk] = useTripTalk(trip, true)
  const [village, setVillage] = useState<Village | null>(null)
  const [more, setMore] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [menu, setMenu] = useState<Family | null>(null)
  const [sharing, setSharing] = useState(false)
  const shared = trip.village ?? null
  const ours = !!shared && !shared.by
  useEffect(() => { if (ours) api.getVillage().then(setVillage).catch(() => {}) }, [ours, trip.revision])
  if (!shared) return <p className="state-card">{t('This trip isn’t shared with a group.')}</p>
  const heading = <header className="trip-head"><div className="trip-head-main">
    <h2 className="page-title">{t('Families')}</h2>
    <p className="trip-head-line">{ours ? t('Shared with {group}', { group: groupLabel({ ...shared.group, emoji: shared.group.emoji ?? '🏘️' }) }) : sharedLine(shared, label, '')}</p>
  </div></header>
  if (!talk) return <>{heading}<p role="status">{t('Loading…')}</p></>
  const fail = failed(toast, t('Could not save'))
  const g = tripFamilies(talk)
  const onList = new Set((talk.families ?? []).map(f => f.family.url))
  const rest = (village?.groups.find(x => x.id === shared.group.id)?.families ?? []).filter(f => f.url !== village?.address && !onList.has(f.url))
  // After an error, show the families as they are now rather than as they were.
  const refresh = () => api.getTripVillage(trip.id).then(setTalk).catch(() => {})
  const invite = (urls: string[]) => api.inviteToTrip(trip.id, urls).then(r => { setTalk(r); toast(t('Invited')) }).catch(e => { fail(e); void refresh() })
  const cancel = (f: Family) => api.uninviteFromTrip(trip.id, f.url).then(setTalk).catch(e => { fail(e); void refresh() })
  const takeOff = async (f: Family) => {
    if (!await dialog.confirm({ title: t('Take {family} off “{name}”?', { family: label(f), name: trip.title }), body: t('The trip leaves their Trips, and what they added, their answer and their comments go for everyone. You can invite them again later.'), confirmLabel: t('Take off'), danger: true })) return
    void cancel(f)
  }
  const moreButton = (f: Family) => <button type="button" className="btn btn-secondary trip-fit trip-family-more" aria-haspopup="dialog" aria-label={t('More for {family}', { family: label(f) })} onClick={() => setMenu(f)}><span aria-hidden="true">⋯</span></button>
  const list = (id: string, title: string, rows: TripFamilyRow[], action?: (r: TripFamilyRow) => ReactNode, more?: (r: TripFamilyRow) => string | null) => rows.length > 0 && <section className="trip-families-section" aria-labelledby={id}>
    <h3 id={id} className="notes-title">{title}</h3>
    <ul className="trip-families trip-families-marked">{rows.map(r => <li key={r.family.url}><FamilyMark r={r} /><div>
      <span className="trip-family-main"><strong>{label(r.family)}</strong>{more?.(r) && <span>{more(r)}</span>}</span>
      {action?.(r)}
    </div></li>)}</ul>
  </section>
  const what = shared.stays && shared.legs ? t('The plan, where you’re staying and your travel') : shared.stays ? t('The plan and where you’re staying') : shared.legs ? t('The plan and your travel') : t('The plan')
  return <>
    {heading}
    <section className="trip-families-section" aria-labelledby="trip-families-ours">
      <h3 id="trip-families-ours" className="notes-title">{t('Your family')}</h3>
      <TripAnswer trip={trip} talk={talk} setTalk={setTalk} labelledBy="trip-families-ours" />
      <WhosComing t_={t_} answer={talk.rsvps.find(r => r.mine)?.answer ?? null} />
    </section>
    {ours ? <>
      {list('trip-families-coming', t('Coming along · {n}', { n: g.coming.length }), g.coming, r => moreButton(r.family))}
      {list('trip-families-waiting', t('Waiting for an answer · {n}', { n: g.waiting.length }), g.waiting,
        r => <button type="button" className="btn btn-secondary trip-fit" aria-label={t('Cancel invitation to {family}', { family: label(r.family) })} onClick={() => void cancel(r.family)}>{t('Cancel invitation')}</button>)}
      {list('trip-families-not', t('Not coming · {n}', { n: g.notComing.length }), g.notComing,
        r => r.state === 'accepted' ? moreButton(r.family)
          : <button type="button" className="btn btn-secondary trip-fit" aria-label={t('Invite {family} again', { family: label(r.family) })} onClick={() => void invite([r.family.url])}>{t('Invite again')}</button>,
        r => r.state === 'accepted' ? t('On the trip') : tm(INVITE_STATES[r.state].label))}
      {rest.length > 0 && <button type="button" className="btn btn-primary trip-fit trip-families-invite" aria-haspopup="dialog" onClick={() => { setPicked(rest.map(f => f.url)); setMore(true) }}>{t('Invite families')}</button>}
      <section className="trip-families-section" aria-labelledby="trip-families-what">
        <h3 id="trip-families-what" className="notes-title">{t('What they see')}</h3>
        <ul className="trip-families"><li>
          <span className="trip-family-main"><strong>{what}</strong></span>
          <button type="button" className="btn btn-secondary trip-fit" aria-haspopup="dialog" aria-label={t('Change what’s shared')} onClick={() => setSharing(true)}>{t('Change')}</button>
        </li></ul>
      </section>
    </> : <>
      {list('trip-families-on', t('On this trip · {n}', { n: g.coming.length }), g.coming, undefined, r => r.family.url === shared.by?.url ? t('Shared the trip') : null)}
      <p className="field-hint">{t('Only families who accepted are listed.')}</p>
      {!shared.ownParts && <p className="field-hint">{t('You can add your own day plan entries for everyone, and your own travel, places to stay and lists, which stay with your family.')}</p>}
    </>}
    {menu && <Sheet title={label(menu)} variant="dialog" className="menu-sheet" onClose={() => setMenu(null)}>
      <div className="sheet-links">
        <button type="button" className="sheet-link sheet-link-danger" onClick={() => { const f = menu; setMenu(null); void takeOff(f) }}><LogOutIcon /><span>{t('Take off…')}</span></button>
      </div>
    </Sheet>}
    {more && <Sheet title={t('Invite to “{name}”', { name: trip.title })} onClose={() => setMore(false)} actions={<>
      <button type="button" className="btn btn-secondary" onClick={() => setMore(false)}>{t('Cancel')}</button>
      <button type="button" className="btn btn-primary" disabled={!picked.length} onClick={() => { setMore(false); void invite(picked) }}>{t('Invite')}</button>
    </>}>
      <p className="settings-row-sub">{t('They get the trip’s name, dates and place and who invited them. The rest goes to them only once they accept.')}</p>
      <FamilyPicks families={rest} picked={picked} onChange={setPicked} label={label} />
    </Sheet>}
    {sharing && <ShareTripSheet trip={trip} groups={[]} save={save} onClose={() => setSharing(false)} />}
  </>
}

/** On a trip that isn't shared (parents' devices): share it with a group. One group per trip; sharing
 * invites the families picked, and nothing reaches a family until it's invited (server:
 * village-trips.ts). Once shared, the trip's Families row leads to the families and answers, and
 * Change what's shared and Stop sharing are in the trip's More menu. */
export function TripVillageSection({ trip, save }: { trip: Trip; save: TripApi['save'] }) {
  const [village, setVillage] = useState<Village | null>(null)
  const [sharing, setSharing] = useState(false)
  const shareable = !trip.village && trip.audience === 'everyone'
  useEffect(() => { if (shareable) api.getVillage().then(setVillage).catch(() => {}) }, [trip.id, shareable, trip.revision])
  const groups = village?.groups ?? []
  if (!shareable || !groups.length) return null
  return <section className="notes-thread" aria-label={t('Village')}>
    <h3 className="notes-title">{t('Share with a group')}</h3>
    <p className="settings-row-sub">{t('Invite families from a group. Once they accept, they see the plan and can add to the day plan, answer and comment. Nothing is shared until you do.')}</p>
    <button type="button" className="btn btn-secondary trip-fit" onClick={() => setSharing(true)}>{t('Share with a group')}</button>
    {sharing && <ShareTripSheet trip={trip} groups={groups} self={village?.address ?? null} save={save} onClose={() => setSharing(false)} />}
  </section>
}

/** A shared trip's answers and messages (parents' devices), loaded for its page and kept fresh. */
export function useTripTalk(trip: Trip, on: boolean) {
  const [talk, setTalk] = useState<TripVillage | null>(null)
  const [tick] = useTripsTick()
  const shared = on ? trip.village?.id : undefined
  useEffect(() => {
    if (shared) api.getTripVillage(trip.id).then(setTalk).catch(() => setTalk(null))
  }, [trip.id, shared, trip.revision, tick])
  return [shared ? talk : null, setTalk] as const
}

/** The messages button for a shared trip's header, and its sheet (also opened by a notification). */
export function TripMessages({ trip, talk, setTalk }: { trip: Trip; talk: TripVillage; setTalk: (f: (v: TripVillage | null) => TripVillage | null) => void }) {
  const { toast } = useApp()
  const dialog = useDialog()
  const [open, setOpen] = useState(() => { const go = messagesLink.pending === trip.id; if (go) messagesLink.pending = null; return go })
  const fail = failed(toast, t('Could not save'))
  if (!talk.shared) return null
  const group = talk.shared.group
  const remove = async (id: string) => {
    if (!await dialog.confirm({ title: t('Delete this comment?'), body: t('It goes for every family.'), confirmLabel: t('Delete'), danger: true })) return
    api.deleteTripComment(trip.id, id).then(r => setTalk(() => r)).catch(fail)
  }
  return <>
    <MessagesButton className="trip-msgs" unread={talk.unread} onClick={() => setOpen(true)} />
    {open && <MessagesSheet title={trip.title} group={group} talk={talk} onClose={() => setOpen(false)}
      onRead={at => api.readVillageTrip(trip.id, at).then(() => setTalk(x => x && { ...x, unread: 0, readAt: at })).catch(() => {})}
      onPost={body => api.commentOnVillageTrip(trip.id, body).then(r => { setTalk(() => r); announce(t('Comment posted')); return true }).catch(e => { fail(e); return false })}
      onDelete={id => void remove(id)} />}
  </>
}

/** The share sheet: which group, which of its families to invite (all to start), and the two switches
 * (both off to start). Says plainly what goes. Once shared it only changes what's shared. */
export function ShareTripSheet({ trip, groups, self = null, save, onClose }: { trip: Trip; groups: VillageGroup[]; self?: string | null; save: TripApi['save']; onClose: () => void }) {
  const shared = trip.village ?? null
  const label = useFamilyLabel()
  const [groupId, setGroupId] = useState(shared?.group.id ?? groups[0]?.id ?? '')
  const families = (groups.find(g => g.id === groupId)?.families ?? []).filter(f => f.url !== self)
  const [picked, setPicked] = useState<string[] | null>(null) // null: every family in the group
  const chosen = picked ?? families.map(f => f.url)
  const [stays, setStays] = useState(shared?.stays ?? false)
  const [legs, setLegs] = useState(shared?.legs ?? false)
  const [busy, setBusy] = useState(false)
  const name = shared ? shared.group.name : groups.find(g => g.id === groupId)?.name ?? ''
  // Another family made the group: its Kinwall passes every trip message on (village.ts), so it reads them.
  const group = groups.find(g => g.id === groupId)
  const runner = group && !group.mine ? group.families[0] ?? null : null
  const submit = async () => {
    setBusy(true)
    const ok = await save(() => api.shareTrip(trip.id, { groupId, stays, legs, ...(shared ? {} : { families: chosen }) }), shared ? t('Saved') : t('Invited from {group}', { group: name }))
    setBusy(false)
    if (ok) onClose()
  }
  return <Sheet title={shared ? t('What’s shared') : t('Share with a group')} onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={<>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button type="button" className="btn btn-primary" disabled={busy || !groupId || (!shared && !chosen.length)} onClick={() => void submit()}>{busy ? t('Saving…') : shared ? t('Save') : t('Invite')}</button>
  </>}>
    {!shared && <Choose label={t('Group')} value={groupId} onChange={v => { setGroupId(v); setPicked(null) }} options={groups.map(g => ({ value: g.id, label: g.name, emoji: g.emoji ?? '🏘️' }))} />}
    {!shared && <FamilyPicks families={families} picked={chosen} onChange={setPicked} label={label} />}
    {!shared && <p className="settings-row-sub">{runner
      ? t('Until they accept, they see only the trip’s name, dates and place and who invited them. Families you don’t invite get nothing, except the family that runs this group.')
      : t('Until they accept, they see only the trip’s name, dates and place and who invited them. Families you don’t invite get nothing.')}</p>}
    <p className="share-note" role="note">{runner
      ? t('⚠️ The families you invite will see when your family may be away from home. {family} runs this group, so they can see everything about this trip, even if you don’t invite them.', { family: label(runner) })
      : t('⚠️ The families you invite will see when your family may be away from home.')}</p>
    <p className="settings-row-sub">{t('They see the trip’s name, when and where, its stops and the dated things on the day plan, and can add their own. Notes, links, prices, bookings, home and pet care, lists, away days and who’s going stay here.')}</p>
    <Switch label={t('Where we’re staying')} hint={t('The chosen place’s name, area and nights. Never the address, price or booking.')} checked={stays} onChange={setStays} />
    <Switch label={t('Our travel times')} hint={t('Each leg’s kind, from and to, times, carrier and number. Never confirmation numbers.')} checked={legs} onChange={setLegs} />
  </Sheet>
}

/** Leave another family's trip (its More menu, a parent's device): it goes from our Trips, and what we
 * added to its day plan, our answer and comments go for everyone. When we added our own travel, stays,
 * lists or care, a parent picks between keeping them as a private trip and deleting them. */
export function LeaveTripSheet({ trip, onClose, onLeft }: { trip: Trip; onClose: () => void; onLeft: (keptId: string | null) => void }) {
  const { toast } = useApp()
  const label = useFamilyLabel()
  const [keep, setKeep] = useState<'keep' | 'delete'>('keep')
  const [busy, setBusy] = useState(false)
  const own = !!trip.village?.ownParts
  const by = trip.village?.by ? label(trip.village.by) : ''
  const leave = () => {
    setBusy(true)
    api.leaveTrip(trip.id, own && keep === 'keep')
      .then(r => { toast(t('Left: {title}', { title: trip.title })); onLeft(r.tripId) })
      .catch(e => { setBusy(false); failed(toast, t('Could not save'))(e) })
  }
  return <Sheet title={t('Leave “{name}”?', { name: trip.title })} variant="dialog" onClose={() => { if (!busy) onClose() }} dismissable={!busy} actions={<>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button>
    <button type="button" className="btn btn-danger" disabled={busy} onClick={leave}>{busy ? t('Saving…') : t('Leave trip')}</button>
  </>}>
    <p>{t('It goes from your Trips. What you added to the day plan, your answer and your comments go for everyone, and {family} is told you left. You stay in the group, and only a new invitation brings it back.', { family: by })}</p>
    {own && <div className="field">
      <label id="leave-keep">{t('What your family added: travel, places to stay, lists')}</label>
      <Segmented label={t('What your family added: travel, places to stay, lists')} aria-labelledby="leave-keep" value={keep} onChange={setKeep}
        options={[{ key: 'keep', label: t('Keep as a private trip') }, { key: 'delete', label: t('Delete it') }]} />
    </div>}
  </Sheet>
}

/** Invitations to other families' trips, at the top of Trips (parents' devices): only the trip's name,
 * dates and place and who invited us. Accept brings the trip in (answered Going); Decline tells them no.
 * A notice links here with ?invite=<id>, and that one is marked. */
export function TripInvites({ tick, onAccepted }: { tick: number; onAccepted: (tripId: string) => void }) {
  const { toast } = useApp()
  const label = useFamilyLabel()
  const [invites, setInvites] = useState<TripInvite[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [linked] = useHashParam('invite')
  useEffect(() => { api.getTripInvites().then(setInvites).catch(() => {}) }, [tick])
  useEffect(() => { if (linked && invites.some(i => i.id === linked)) document.getElementById(`trip-invite-${linked}`)?.scrollIntoView({ block: 'nearest' }) }, [linked, invites])
  if (!invites.length) return null
  const fail = failed(toast, t('Could not save'))
  const answer = (i: TripInvite, yes: boolean) => {
    setBusy(i.id)
    ;(yes ? api.acceptTripInvite(i.id).then(r => { toast(t('Accepted: {title}', { title: i.trip.title })); onAccepted(r.tripId) })
      : api.declineTripInvite(i.id).then(() => toast(t('Declined: {title}', { title: i.trip.title }))))
      .then(() => setInvites(x => x.filter(y => y.id !== i.id))).catch(fail).finally(() => setBusy(null))
  }
  return <section className="outing-section trip-invites" aria-labelledby="trip-invites-h">
    <h2 id="trip-invites-h">{tn(invites.length, 'Invitation', 'Invitations')}</h2>
    <ul className="trip-invite-list">{invites.map(i => <li key={i.id} id={`trip-invite-${i.id}`} className={`trip-card trip-invite ${linked === i.id ? 'trip-invite-linked' : ''}`} style={{ ['--group-color' as string]: i.group.color }}>
      <div className="trip-invite-main">
        <strong>{i.trip.title}</strong>
        <span className="outing-row-meta">{[tripWhen(i.trip), i.trip.location].filter(Boolean).join(' · ')}</span>
        <span className="field-hint">{i.via ? t('{family} invited you, passed on by {hub} · {group}', { family: label(i.by), hub: label(i.via), group: groupLabel(i.group) }) : t('{family} invited you · {group}', { family: label(i.by), group: groupLabel(i.group) })}</span>
      </div>
      <div className="trip-invite-actions">
        <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => answer(i, false)}>{t('Decline')}</button>
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => answer(i, true)}>{busy === i.id ? t('Saving…') : t('Accept')}</button>
      </div>
    </li>)}</ul>
    <p className="field-hint">{t('Until you accept, you see only this. Accepting brings in the plan they share, and they see your answer and comments.')}</p>
  </section>
}
