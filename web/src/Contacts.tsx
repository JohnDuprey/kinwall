import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useApp } from './AppContext.tsx'
import { api, ApiError } from './api.ts'
import { Switch, announce, filterSortLabel, LoadError } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { FilterIcon, PlusIcon } from './icons.tsx'
import { SHORT_LANDSCAPE, useIsPhone, useMediaQuery } from './useIsPhone.ts'
import Sheet from './Sheet.tsx'
import { hashPath, hashQuery } from './hashQuery.ts'
import { CONTACTS_SHARED_EVENT, takeSharedContacts } from './native.ts'
import PickField, { Choose, PickSwatch, type PickOption } from './PickField.tsx'
import type { Member } from './types.ts'
import { activeContactFilters, applyContactTemplate, CONTACT_TEMPLATES, contactDate, contactFilterSummary, contactLabel, labelText, CONTACT_KIND_LABELS, CONTACT_SHOW_LABELS, CONTACT_SORT_LABELS, DEFAULT_CONTACT_FILTERS, emptyContact, formatAddress, reviewCandidates,
  type Contact, type ContactFilters, type ContactAddress, type ContactInput, type ContactMethod, type ImportCandidate, type ImportDecision } from './contact-types.ts'
import type { ContactCategory } from './contact-types.ts'
import './contacts.css'
import { Face } from './Face'
import PhoneMenuEditor from './PhoneMenu.tsx'
import { STARTER, stepsToDial, stepsToWords, telUri, usable } from './dialSteps.ts'
import { msg, t, tm, tn } from './i18n.ts'

// Choices for the category and member pickers: a category's color, a member's avatar.
const categoryOptions = (categories: ContactCategory[]): PickOption[] => categories.map(c => ({ value: c.id, label: c.name, lead: c.color ? <PickSwatch color={c.color} /> : undefined }))
const memberOptions = (members: Member[]): PickOption[] => members.map(m => ({ value: m.id, label: m.name,
  lead: <Face m={m} className="member-avatar-sm" aria-hidden="true" /> }))

type PickerContact = { name?: string[]; tel?: string[]; email?: string[]; address?: { toString(): string }[] }
type ContactPicker = { select: (properties: string[], options: { multiple: boolean }) => Promise<PickerContact[]>; getProperties?: () => Promise<string[]> }

const VISIBILITY_HINTS: Record<NonNullable<ContactInput['visibility']>, string> = {
  household: msg('Parent devices and everyone’s own devices. Wall screens too, if it’s on the wall.'),
  adults: msg('Parent devices and grown-ups’ own devices. Never wall screens or kids’ devices.'),
  selected_members: msg('Parent devices and the chosen people’s own devices. Never wall screens.'),
  private: msg('Only parent devices.'),
}
const clean = (s: string) => s.trim() || null
const errorText = (error: unknown, fallback: string) => error instanceof ApiError ? error.message : fallback
const callHref = (value: string) => {
  const phone = value.trim().replace(/[\s().-]/g, '')
  return /^\+?[0-9]{7,15}$/.test(phone) ? `tel:${phone}` : null
}
const mailHref = (value: string) => /^[^\s@<>:]+@[^\s@<>:]+\.[^\s@<>:]+$/.test(value.trim()) ? `mailto:${value.trim()}` : null
// FaceTime (video) by phone number or Apple ID email: only offered where FaceTime exists - iPhone,
// iPad (whose Safari says "Macintosh") and Mac. The iPhone app hands facetime: links to the system.
const onApple = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)
const faceTimeHref = (value: string) => { const to = callHref(value)?.slice(4) ?? mailHref(value)?.slice(7); return onApple && to ? `facetime:${to}` : null }
// Google Meet video call by phone number: only inside the Android app that says it can place one
// (window.kinwallNative.videoCall, kinwall-mobile src/links.ts), which starts Meet's call intent or
// opens Meet in the Play Store. Chrome won't start that intent from a page, so browsers don't get it.
const canMeet = typeof window !== 'undefined' && !!(window as Window & { kinwallNative?: { videoCall?: boolean } }).kinwallNative?.videoCall
const MEET = 'com.google.android.apps.tachyon'
const meetHref = (value: string) => { const to = callHref(value)?.slice(4); return canMeet && to ? `intent:tel:${to}#Intent;action=${MEET}.action.CALL;package=${MEET};end` : null }
// A website, or an app's own link ("myclinic://refills"); never one that runs code or reads files.
const webHref = (value: string) => { const v = value.trim(); return /^https?:\/\//i.test(v) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^(javascript|data|vbscript|file|blob):/i.test(v)) ? v : null }
/** Call through the number's phone menu, when it has one (the steps wait or press after it answers). */
const menuCallHref = (m: ContactMethod) => m.menu?.length && callHref(m.value) ? telUri(m.value, stepsToDial(m.menu)) : callHref(m.value)
/** A saved label in the current language: the suggested ones (and vCard types) are translated, a
 * family's own words stay as typed. Labels are saved in English, so switching languages keeps them. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map(p => Array.from(p)[0]).slice(0, 2).join('').toLocaleUpperCase()

function ContactCard({ contact, categoryNames, onOpen }: { contact: Contact; categoryNames: Map<string, string>; onOpen: () => void }) {
  const subtitle = [contact.relationship, contact.organization].filter(Boolean).join(' · ')
  return <button className="contact-card" onClick={onOpen} aria-label={t('Open {name}', { name: contact.name })}>
    <span className="contact-avatar" aria-hidden="true">{initials(contact.name)}</span>
    <span className="contact-card-copy">
      <span className="contact-card-title">{contact.name}</span>
      {subtitle && <span className="contact-card-sub">{subtitle}</span>}
      {!contact.relationship && <span className="contact-card-kind">{contact.kind === 'service' ? t('Service') : contact.kind === 'organization' ? t('Organization') : contact.kind === 'place' ? t('Place') : t('Person')}</span>}
      {contact.categoryIds?.length ? <span className="contact-card-sub">{contact.categoryIds.map(id => categoryNames.get(id)).filter(Boolean).slice(0, 2).join(' · ')}</span> : null}
      {contact.phones[0] && <span className="contact-card-phone">{contact.phones[0].value}</span>}
    </span>
    <span className="contact-card-flags" aria-label={[contact.favorite && t('Favorite'), contact.emergency && t('Emergency'), contact.wallVisible && t('On wall')].filter(Boolean).join(', ') || undefined}>
      {contact.favorite && <span title={t('Favorite')}>★</span>}
      {contact.emergency && <span title={t('Emergency')}>✚</span>}
      {contact.wallVisible && <span title={t('On wall')}>▣</span>}
    </span>
  </button>
}

/** Suggested labels (saved in English, shown with labelText); any other label can still be typed. */
const METHODS = {
  phone: { legend: msg('Phone numbers'), title: 'Phone', labelTitle: msg('Phone label'), value: msg('Number'), type: 'tel', auto: 'tel', remove: msg('Remove phone {n}'), add: msg('+ Add phone'), start: 'Mobile', labels: ['Mobile', 'Home', 'Work', 'Main', 'Office', 'Direct', 'After hours', 'Emergency', 'School', 'Text only', 'Fax', 'Other'] },
  email: { legend: msg('Email addresses'), title: 'Email', labelTitle: msg('Email label'), value: msg('Address'), type: 'email', auto: 'email', remove: msg('Remove email {n}'), add: msg('+ Add email'), start: 'Personal', labels: ['Personal', 'Work', 'School', 'Office', 'Billing', 'Other'] },
  website: { legend: msg('Websites and apps'), title: 'Website', labelTitle: msg('Website label'), value: msg('Link'), type: 'url', auto: 'url', remove: msg('Remove website or app link {n}'), add: msg('+ Add website or app link'), start: 'Website', labels: ['Website', 'App', 'Patient portal', 'Booking', 'Other'] },
} as const

/** A phone, email or website label: one of the choices, or Custom… with a text box. A label saved before (or
 *  imported) that isn't a choice opens as Custom. */
function MethodLabel({ id, title, labelTitle, choices, value, onChange }: { id: string; title: string; labelTitle: string; choices: readonly string[]; value: string; onChange: (label: string) => void }) {
  const shown = contactLabel(value)
  const [custom, setCustom] = useState(() => !choices.includes(shown))
  return <div className="field"><label htmlFor={id}>{labelTitle}</label>
    <Choose hideLabel label={labelTitle} id={id} value={custom ? '' : shown} onChange={next => { const v = next; setCustom(!v); onChange(v) }} sheet
      options={[
        ...choices.map(l => ({ value: l, label: labelText(l) })),
        { value: '', label: t('Custom…') },
      ]} />
    {custom && <input type="text" value={value} onChange={e => onChange(e.target.value)} aria-label={labelTitle} placeholder={title === 'Phone' ? t("Grandma's house…") : t('Soccer club…')} maxLength={40} autoFocus={!value} />}
  </div>
}

function Methods({ kind, methods, onChange }: { kind: keyof typeof METHODS; methods: ContactMethod[]; onChange: (methods: ContactMethod[]) => void }) {
  const id = useId()
  const k = METHODS[kind]
  const update = (index: number, patch: Partial<ContactMethod>) => onChange(methods.map((m, i) => i === index ? { ...m, ...patch } : m))
  return <fieldset className="contact-methods">
    <legend>{tm(k.legend)}</legend>
    {methods.map((method, i) => <div className="contact-method-row" key={`${id}-${i}`}>
      <MethodLabel id={`${id}-label-${i}`} title={k.title} labelTitle={tm(k.labelTitle)} choices={k.labels} value={method.label} onChange={label => update(i, { label })} />
      <div className="field"><label htmlFor={`${id}-value-${i}`}>{tm(k.value)}</label>
        <input id={`${id}-value-${i}`} type={k.type} value={method.value} onChange={e => update(i, { value: e.target.value })} autoComplete={k.auto} placeholder={kind === 'website' ? 'https://…' : undefined} /></div>
      <button type="button" className="contact-remove-method" onClick={() => onChange(methods.filter((_, n) => n !== i))} aria-label={tm(k.remove, { n: i + 1 })}>{t('Remove')}</button>
      {kind === 'phone' && (method.menu
        ? <div className="contact-phone-menu">
            <PhoneMenuEditor steps={method.menu} onChange={menu => update(i, { menu })} phone={method.value} />
            <button type="button" className="contact-inline-btn" onClick={() => update(i, { menu: undefined })}>{t('Remove phone menu')}</button>
          </div>
        : <button type="button" className="contact-inline-btn" onClick={() => update(i, { menu: STARTER })}>{t('+ Phone menu (optional)')}</button>)}
    </div>)}
    <button type="button" className="contact-inline-btn" onClick={() => onChange([...methods, { label: k.start, value: '' }])}>{tm(k.add)}</button>
    {kind === 'phone' && methods.length > 0 && <p className="field-hint">{t('A phone menu presses the keys for you when you call, like "press 2 for prescriptions".')}</p>}
  </fieldset>
}

/** `draft`: a new contact's starting fields (a school's name typed in a picker). */
export function ContactForm({ initial, draft: start, categories, members, onClose, onSaved }: { initial: Contact | null; draft?: Partial<ContactInput>; categories: ContactCategory[]; members: Member[]; onClose: () => void; onSaved: (contact: Contact) => void }) {
  const { toast } = useApp()
  const id = useId()
  const [template, setTemplate] = useState('')
  const [form, setForm] = useState<ContactInput>(() => {
    if (!initial) return { ...emptyContact(), ...start }
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...draft } = initial
    return draft
  })
  const [saving, setSaving] = useState(false)
  const [validation, setValidation] = useState('')
  const change = <K extends keyof ContactInput>(key: K, value: ContactInput[K]) => setForm(f => ({ ...f, [key]: value }))
  // The form edits the first address; any others (from an import) are kept as they are.
  const address: ContactAddress = form.addresses?.[0] ?? { label: 'Home', street: '', city: '', region: '', postalCode: '', country: '' }
  const changeAddress = (patch: Partial<ContactAddress>) => change('addresses', [{ ...address, ...patch }, ...(form.addresses ?? []).slice(1)])
  const save = async () => {
    const name = form.name.trim()
    if (!name) { setValidation(t('Add a name.')); return }
    const phones = form.phones.map(m => ({ label: m.label.trim() || 'Phone', value: m.value.trim(), ...(m.menu && usable(m.menu).length ? { menu: usable(m.menu) } : {}) })).filter(m => m.value)
    const emails = form.emails.map(m => ({ label: m.label.trim() || 'Email', value: m.value.trim() })).filter(m => m.value)
    const websites = (form.websites ?? []).map(m => ({ label: m.label.trim() || 'Website', value: m.value.trim() })).filter(m => m.value)
    if (phones.some(m => !callHref(m.value))) { setValidation(t('Enter a valid phone number or remove the empty row.')); return }
    if (emails.some(m => !mailHref(m.value))) { setValidation(t('Enter a valid email address.')); return }
    if (websites.some(m => !webHref(m.value))) { setValidation(t('Enter a link that starts with https://, or an app link.')); return }
    if (form.visibility === 'selected_members' && !form.selectedMemberIds?.length) { setValidation(t('Choose who can see it.')); return }
    const addresses = (form.addresses ?? []).map(a => ({ ...a, street: a.street.trim(), city: a.city.trim(), region: a.region.trim(), postalCode: a.postalCode.trim() })).filter(a => formatAddress(a))
    const body: ContactInput = { ...form, name, organization: clean(form.organization ?? ''), relationship: clean(form.relationship ?? ''),
      notes: clean(form.notes ?? ''), phones, emails, websites, addresses }
    setSaving(true); setValidation('')
    try { onSaved(initial ? await api.updateContact(initial.id, body) : await api.createContact(body)) }
    catch (error) { toast(errorText(error, t('Could not save contact.')), true) }
    finally { setSaving(false) }
  }
  return <Sheet title={initial ? t('Edit contact') : t('New contact')} onClose={onClose} dismissable={!saving} dirty="auto"
    actions={<><button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? t('Saving…') : initial ? t('Save') : t('Add contact')}</button></>}>
    {!initial && <div className="field"><label htmlFor={`${id}-template`}>{t('Start from a template (optional)')}</label>
      <Choose hideLabel label={t('Start from a template (optional)')} id={`${id}-template`} value={template} onChange={next => { const to = next; setForm(f => applyContactTemplate(f, template, to, categories)); setTemplate(to) }} sheet
        options={[
          { value: '', label: t('Blank contact') },
          ...CONTACT_TEMPLATES.map(x => ({ value: x.label, label: tm(x.label) })),
        ]} /></div>}
    <div className="field"><label htmlFor={`${id}-name`}>{t('Name *')}</label><input id={`${id}-name`} type="text" value={form.name} onChange={e => change('name', e.target.value)} maxLength={160} autoComplete="name" /></div>
    <div className="field"><label htmlFor={`${id}-kind`}>{t('Contact kind')}</label><Choose hideLabel label={t('Contact kind')} id={`${id}-kind`} value={form.kind ?? 'person'} onChange={next => change('kind', next as ContactInput['kind'])}
      options={[
        { value: 'person', label: t('Person') },
        { value: 'service', label: t('Service') },
        { value: 'organization', label: t('Organization') },
        { value: 'place', label: t('Place') },
      ]} /></div>
    <div className="row-2"><div className="field"><label htmlFor={`${id}-relationship`}>{t('Relationship')}</label><input id={`${id}-relationship`} type="text" value={form.relationship ?? ''} onChange={e => change('relationship', e.target.value)} placeholder={t('School, doctor, neighbor…')} maxLength={100} /></div>
      <div className="field"><label htmlFor={`${id}-org`}>{t('Organization')}</label><input id={`${id}-org`} type="text" value={form.organization ?? ''} onChange={e => change('organization', e.target.value)} maxLength={160} autoComplete="organization" /></div></div>
    <Methods kind="phone" methods={form.phones} onChange={v => change('phones', v)} />
    <Methods kind="email" methods={form.emails} onChange={v => change('emails', v)} />
    <Methods kind="website" methods={form.websites ?? []} onChange={v => change('websites', v)} />
    <fieldset className="contact-methods"><legend>{t('Address')}</legend>
      <div className="field"><label htmlFor={`${id}-street`}>{t('Street')}</label><input id={`${id}-street`} type="text" value={address.street} onChange={e => changeAddress({ street: e.target.value })} maxLength={500} autoComplete="street-address" /></div>
      <div className="row-2"><div className="field"><label htmlFor={`${id}-city`}>{t('City')}</label><input id={`${id}-city`} type="text" value={address.city} onChange={e => changeAddress({ city: e.target.value })} maxLength={200} autoComplete="address-level2" /></div>
        <div className="field"><label htmlFor={`${id}-region`}>{t('State')}</label><input id={`${id}-region`} type="text" value={address.region} onChange={e => changeAddress({ region: e.target.value })} maxLength={200} autoComplete="address-level1" /></div></div>
      <div className="field"><label htmlFor={`${id}-zip`}>{t('ZIP code')}</label><input id={`${id}-zip`} type="text" value={address.postalCode} onChange={e => changeAddress({ postalCode: e.target.value })} maxLength={50} autoComplete="postal-code" /></div>
    </fieldset>
    <div className="field"><label htmlFor={`${id}-categories`}>{t('Categories')}</label><PickField id={`${id}-categories`} label={t('Categories')} multiple options={categoryOptions(categories)} value={form.categoryIds ?? []} onChange={v => change('categoryIds', v)} /></div>
    <div className="field"><label htmlFor={`${id}-members`}>{t('Associated household members')}</label><PickField id={`${id}-members`} label={t('Associated household members')} title={t('Household members')} multiple options={memberOptions(members)} value={form.memberIds ?? []} onChange={v => change('memberIds', v)} /></div>
    {(form.kind === 'service' || form.kind === 'organization' || form.kind === 'place') && <div className="row-2"><div className="field"><label htmlFor={`${id}-hours`}>{t('Service hours')}</label><input id={`${id}-hours`} value={form.serviceHours ?? ''} onChange={e => change('serviceHours', clean(e.target.value))} placeholder={t('Mon–Fri, 8am–5pm')} /></div><div className="field"><label htmlFor={`${id}-area`}>{t('Service area')}</label><input id={`${id}-area`} value={form.serviceArea ?? ''} onChange={e => change('serviceArea', clean(e.target.value))} placeholder={t('North county')} /></div></div>}
    <div className="field"><label htmlFor={`${id}-notes`}>{t('Notes')}</label><textarea id={`${id}-notes`} value={form.notes ?? ''} onChange={e => change('notes', e.target.value)} maxLength={2000} /></div>
    <fieldset className="contact-options"><legend>{t('Directory options')}</legend>
      <Switch checked={form.favorite} onChange={next => change('favorite', next)} label={t('Favorite')} />
      <Switch checked={form.emergency} onChange={next => change('emergency', next)} label={t('Emergency contact')} />
      <Switch checked={form.alwaysOpen ?? false} onChange={next => change('alwaysOpen', next)} label={t('Available 24/7')} />
    </fieldset>
    <fieldset className="contact-options"><legend>{t('Who can see it')}</legend>
      <div className="field"><label htmlFor={`${id}-visibility`} className="sr-only">{t('Who can see it')}</label><Choose hideLabel label={t('Who can see it')} id={`${id}-visibility`} value={form.visibility ?? 'household'} onChange={next => change('visibility', next as ContactInput['visibility'])}
        options={[
          { value: 'household', label: t('Everyone in the family') },
          { value: 'adults', label: t('Grown-ups only') },
          { value: 'selected_members', label: t('Only the people I choose') },
          { value: 'private', label: t('Parent devices only') },
        ]} />
        <p className="field-hint">{tm(VISIBILITY_HINTS[form.visibility ?? 'household'])}</p></div>
      {form.visibility === 'selected_members' && <div className="field"><label htmlFor={`${id}-selected`}>{t('Who can see it on their own device')}</label><PickField id={`${id}-selected`} label={t('Who can see it on their own device')} title={t('Who can see it')} multiple none={t('Nobody yet')} options={memberOptions(members.filter(m => m.kind !== 'pet'))} value={form.selectedMemberIds ?? []} onChange={v => change('selectedMemberIds', v)} /></div>}
    </fieldset>
    <fieldset className="contact-options"><legend>{t('On the wall')}</legend>
      <p className="field-hint">{t('Wall screens show it only when everyone in the family can see it.')}</p>
      <Switch checked={form.wallVisible} onChange={next => change('wallVisible', next)} label={t('Show on wall and shared displays')} />
      {form.wallVisible && <><Switch checked={form.phoneVisibleOnWall ?? false} onChange={next => change('phoneVisibleOnWall', next)} label={t('Show permitted phone numbers on wall')} /><Switch checked={form.addressVisibleOnWall ?? false} onChange={next => change('addressVisibleOnWall', next)} label={t('Show address on wall')} /></>}
    </fieldset>
    {validation && <p className="field-error" role="alert">{validation}</p>}
  </Sheet>
}

/** Other ways to reach someone, beside the line's main action. */
function MoreWays({ label, value, ways }: { label: string; value: string; ways: [string, string | null | false][] }) {
  const links = ways.filter((w): w is [string, string] => !!w[1])
  return <span className="choice-actions" role="group" aria-label={t('More ways to reach {name}', { name: label })}>
    {links.map(([name, href]) => <a key={href} className="contact-action" href={href}>{name}</a>)}
    <button type="button" className="contact-action" onClick={() => void navigator.clipboard?.writeText(value)}>{t('Copy')}</button>
  </span>
}

function ContactDetail({ contact, categories, members, canEdit, onClose, onEdit, onDelete }: { contact: Contact; categories: ContactCategory[]; members: Member[]; canEdit: boolean; onClose: () => void; onEdit: () => void; onDelete: () => void }) {
  const categoryNames = (contact.categoryIds ?? []).map(id => categories.find(category => category.id === id)?.name).filter(Boolean)
  const memberNames = (contact.memberIds ?? []).map(id => members.find(member => member.id === id)?.name).filter(Boolean)
  return <Sheet title={contact.name} onClose={onClose} actions={canEdit ? <>

    <button className="btn btn-primary" onClick={onEdit}>{t('Edit')}</button>
  </> : undefined}>
    <div className="contact-detail-head"><span className="contact-avatar contact-avatar-large" aria-hidden="true">{initials(contact.name)}</span>
      <div><h3>{contact.name}</h3><p>{[contact.relationship, contact.organization].filter(Boolean).join(' · ') || t('Household contact')}</p></div></div>
    <div className="contact-badges">{contact.favorite && <span>★ {t('Favorite')}</span>}{contact.emergency && <span>✚ {t('Emergency')}</span>}{contact.wallVisible && <span>▣ {t('On wall')}</span>}</div>
    {contact.phones.length > 0 && <section className="contact-detail-section"><h4>{t('Phone')}</h4>{contact.phones.map((m, i) => <div className="contact-detail-line" key={i}><span>{labelText(m.label)}</span><strong>{m.value}</strong><span className="contact-line-actions">{menuCallHref(m) && <a className="contact-action primary" href={menuCallHref(m)!} aria-label={t('Call {name}, {label}', { name: contact.name, label: labelText(m.label) })}>{t('Call')}</a>}<MoreWays label={`${contact.name}, ${labelText(m.label)}`} value={m.value} ways={[[t('Text'), callHref(m.value) && `sms:${callHref(m.value)!.slice(4)}`], ['FaceTime', faceTimeHref(m.value)], [t('Video call (Google Meet)'), meetHref(m.value)]]} /></span>{m.menu?.length ? <p className="contact-phone-steps">{t('Phone menu: {steps}', { steps: stepsToWords(m.menu) })}</p> : null}</div>)}</section>}
    {contact.emails.length > 0 && <section className="contact-detail-section"><h4>{t('Email')}</h4>{contact.emails.map((m, i) => <div className="contact-detail-line" key={i}><span>{labelText(m.label)}</span><strong>{m.value}</strong><span className="contact-line-actions">{mailHref(m.value) && <a className="contact-action" href={mailHref(m.value)!} aria-label={t('Email {name}, {label}', { name: contact.name, label: labelText(m.label) })}>{t('Email')}</a>}<MoreWays label={`${contact.name}, ${labelText(m.label)}`} value={m.value} ways={[['FaceTime', faceTimeHref(m.value)]]} /></span></div>)}</section>}
    {(categoryNames.length > 0 || memberNames.length > 0 || contact.serviceHours || contact.serviceArea || contact.alwaysOpen) && <section className="contact-detail-section"><h4>{t('Directory details')}</h4>{categoryNames.length > 0 && <p>{t('Categories: {list}', { list: categoryNames.join(', ') })}</p>}{memberNames.length > 0 && <p>{t('For: {list}', { list: memberNames.join(', ') })}</p>}{contact.serviceHours && <p>{t('Hours: {hours}', { hours: contact.serviceHours })}</p>}{contact.alwaysOpen && <p>{t('Available 24/7')}</p>}{contact.serviceArea && <p>{t('Service area: {area}', { area: contact.serviceArea })}</p>}</section>}
    {contact.addresses?.length ? <section className="contact-detail-section"><h4>{t('Address')}</h4>{contact.addresses.map((a, i) => <div className="contact-detail-line" key={i}>{a.label && <span>{labelText(a.label)}</span>}<strong>{formatAddress(a)}</strong><span className="contact-line-actions"><a className="contact-action" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formatAddress(a))}`}>{t('Map')}</a><button className="contact-action" onClick={() => navigator.clipboard?.writeText(formatAddress(a))}>{t('Copy')}</button></span></div>)}</section> : null}
    {contact.websites?.length ? <section className="contact-detail-section"><h4>{t('Websites')}</h4>{contact.websites.map((site, i) => webHref(site.value) ? <p key={i}><a href={webHref(site.value)!} target="_blank" rel="noreferrer">{labelText(site.label) || site.value}</a></p> : null)}</section> : null}
    {contact.dates?.length ? <section className="contact-detail-section"><h4>{t('Dates')}</h4>{contact.dates.map((d, i) => <div className="contact-detail-line" key={i}><span>{labelText(d.label)}</span><strong>{contactDate(d.date)}</strong></div>)}</section> : null}
    {canEdit && contact.notes && <section className="contact-detail-section"><h4>{t('Notes')}</h4><p>{contact.notes}</p></section>}

    {canEdit && <div className="sheet-danger-zone choice-actions" role="group" aria-label={t('Contact actions')}>
      <button type="button" className="link-btn link-danger" onClick={() => { onDelete() }}>{t('Delete contact…')}</button>
    </div>}
  </Sheet>
}

function ImportSheet({ contacts, categories, members, shared, onClose, onImported }: { contacts: Contact[]; categories: ContactCategory[]; members: Member[]; shared?: string | null; onClose: () => void; onImported: () => void }) {
  const { toast } = useApp()
  const dialog = useDialog()
  const fileInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const [text, setText] = useState('')
  const [review, setReview] = useState<ImportCandidate[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const picker = (navigator as Navigator & { contacts?: ContactPicker }).contacts
  const [pickerAvailable, setPickerAvailable] = useState(!!picker && typeof picker.select === 'function' && window.isSecureContext && window.top === window)
  useEffect(() => {
    if (!picker?.getProperties || !pickerAvailable) return
    picker.getProperties().then(properties => { if (!properties.includes('name')) setPickerAvailable(false) }).catch(() => setPickerAvailable(false))
  }, [pickerAvailable, picker])
  // The server reads vCards and finds duplicates; nothing is saved until Import.
  const stage = async (body: { vcard: string } | { contacts: ContactInput[] }, failed: string) => {
    if ('contacts' in body && !body.contacts.length) { setMessage(t('No contacts with names were found.')); return }
    setBusy(true)
    try {
      const { entries } = await api.previewContactImport(body)
      if (entries.length > 500) { setMessage(t('Choose up to 500 contacts at a time.')); return }
      setReview(reviewCandidates(entries)); setMessage('')
    } catch (error) { setMessage(errorText(error, failed)) }
    finally { setBusy(false) }
  }
  // A contact shared from the phone's share sheet goes straight to review.
  const sharedOnce = useRef(shared)
  useEffect(() => { if (sharedOnce.current) void stage({ vcard: sharedOnce.current }, t('Could not read the shared contact.')) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const fileChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > 2_000_000) { setMessage(t('Choose a vCard file smaller than 2 MB.')); return }
    await stage({ vcard: await file.text() }, t('Could not read that vCard file.'))
  }
  const pick = async () => {
    if (!picker) return
    try {
      const selected = await picker.select(['name', 'tel', 'email', 'address'], { multiple: true })
      await stage({ contacts: selected.map(c => ({ ...emptyContact(), name: c.name?.[0]?.trim() ?? '',
        phones: (c.tel ?? []).map(value => ({ label: 'Phone', value })),
        emails: (c.email ?? []).map(value => ({ label: 'Email', value })),
        addresses: (c.address ?? []).map(a => ({ label: 'Home', street: a.toString(), city: '', region: '', postalCode: '', country: '' })) })).filter(c => c.name) }, t('Could not read those contacts.'))
    } catch (error) {
      if ((error as DOMException)?.name !== 'AbortError') setMessage(t('Contacts access was unavailable. You can choose a vCard file or paste its text instead.'))
    }
  }
  const decide = (key: string, decision: ImportDecision) => setReview(rows => rows?.map(row => row.key === key ? { ...row, decision } : row) ?? null)
  const edit = (key: string, patch: Partial<ContactInput>) => setReview(rows => rows?.map(row => row.key === key ? { ...row, input: { ...row.input, ...patch } } : row) ?? null)
  const commit = async () => {
    if (!review) return
    const merges = review.filter(row => row.decision === 'merge').length
    if (merges && !await dialog.confirm({ title: tn(merges, 'Merge {n} contact?', 'Merge {n} contacts?'), body: t('Missing details will be added to the matching saved contacts.'), confirmLabel: t('Merge and import') })) return
    setBusy(true); setMessage('')
    const creates = review.filter(row => row.decision === 'add' || row.decision === 'keep')
    const mergeRows = review.filter(row => row.decision === 'merge' && row.matchId)
    try {
      if (creates.length) await api.importContacts({ contacts: creates.map(row => row.input), strategy: 'create' })
      if (mergeRows.length) await api.importContacts({ contacts: mergeRows.map(row => row.input), strategy: 'merge', mergeTargets: mergeRows.map(row => row.matchId!), confirmMerge: true })
      onImported()
      const n = creates.length + mergeRows.length
      toast(n === 1 ? t('Saved: {title}', { title: (creates[0] ?? mergeRows[0]).input.name }) : t('Saved {n} contacts', { n }))
      onClose()
    } catch (error) {
      onImported()
      setMessage(t('Import stopped: {error}', { error: errorText(error, t('Could not save a contact.')) }))
    } finally { setBusy(false) }
  }
  const importing = review?.filter(r => r.decision !== 'skip').length ?? 0
  return <Sheet title={review ? (review.length === 1 ? t('Import contact') : t('Review contacts')) : t('Import contacts')} onClose={onClose} dismissable={!busy}
    actions={review ? <>
      <button className="btn btn-secondary" disabled={busy} onClick={() => shared ? onClose() : setReview(null)}>{shared ? t('Cancel') : t('Back')}</button>
      <button className="btn btn-primary" disabled={busy || !importing} onClick={commit}>{busy ? t('Saving…') : review.length === 1 ? (review[0].decision === 'merge' ? t('Save') : t('Add contact')) : t('Save {n}', { n: importing })}</button>
    </> : undefined}>
    {!review && shared && !message ? <p className="state-card" role="status">{t('Reading the contact…')}</p> : !review ? <div className="contact-import-options">
      <p>{t('Review every contact before it’s added. Imported contacts are for the whole family and stay off wall screens until you turn that on.')}</p>
      {pickerAvailable && <button className="contact-import-choice" onClick={pick}>{t('Choose from this device’s contacts')}<span>{t('Uses your browser’s contact picker')}</span></button>}
      <button className="contact-import-choice" onClick={() => fileInput.current?.click()}>{t('Choose a vCard file')}<span>{t('.vcf or .vcard, up to 2 MB')}</span></button>
      <input ref={fileInput} type="file" accept=".vcf,.vcard,text/vcard,text/x-vcard" onChange={fileChosen} className="sr-only" aria-label={t('vCard file')} />
      <div className="field"><label htmlFor={`${id}-paste`}>{t('Or paste vCard text')}</label><textarea id={`${id}-paste`} value={text} onChange={e => setText(e.target.value)} placeholder="BEGIN:VCARD…" rows={5} /></div>
      <button className="btn btn-secondary" onClick={() => void stage({ vcard: text }, t('Could not read that vCard text.'))} disabled={busy || !text.trim()}>{t('Review pasted contacts')}</button>
      {!pickerAvailable && <p className="field-hint">{t('To import from a phone, export or share contacts as a vCard (.vcf) file, then choose that file here.')}</p>}
      <p className="field-hint">{t('Names, phones, emails, addresses, websites, birthdays and other dates, organizations, job titles, categories and notes are read. Photos aren’t imported.')}</p>
    </div> : <div className="contact-review">
      {review.length > 1 && <p>{t('{n} contacts to review. A contact with the same phone, email or name as a saved one is marked as already in Kinwall.', { n: review.length })}</p>}
      {review.map(row => {
        const matched = contacts.find(c => c.id === row.matchId)
        const c = row.input
        const f = `${id}-${row.key}`
        const subtitle = [c.nickname && `“${c.nickname}”`, c.title, c.organization !== c.name && c.organization].filter(Boolean).join(' · ')
        return <section className="contact-review-row" key={row.key} aria-label={c.name}>
          <div className="contact-detail-head">
            <span className="contact-avatar contact-avatar-large" aria-hidden="true">{initials(c.name)}</span>
            <div><h3>{c.name}</h3>{subtitle && <p>{subtitle}</p>}
              <span className={`contact-status contact-status-${row.status}`}>{row.status === 'new' ? t('＋ New contact') : t('⚠ Already in Kinwall?')}</span></div>
          </div>
          <ContactFacts contact={c} />
          <div className="field contact-review-action"><label htmlFor={`${f}-action`}>{row.status === 'new' ? t('Add to Kinwall') : t('What to do')}</label><Choose hideLabel label={row.status === 'new' ? t('Add to Kinwall') : t('What to do')} id={`${f}-action`} value={row.decision} onChange={next => decide(row.key, next as ImportDecision)}
            options={(row.status === 'new' ? [{ value: 'add', label: t('Add this contact') }, { value: 'skip', label: t('Skip it') }] : [
              ...(matched ? [{ value: 'merge', label: t('Update {name} with new details', { name: matched.name }) }] : []), { value: 'skip', label: t('Skip it') }, { value: 'keep', label: t('Add as a separate contact') }]).map(option =>
              ({ value: option.value, label: option.label }))} />
            {matched && <p className="field-hint contact-match">{t('Looks like {name}, already saved', { name: `${matched.name}${matched.phones[0] ? ` · ${matched.phones[0].value}` : ''}` })}</p>}</div>
          {(row.decision === 'add' || row.decision === 'keep') && <section className="contact-detail-section">
            <h4>{t('In Kinwall')}</h4>
            <div className="field"><label htmlFor={`${f}-name`}>{t('Name')}</label><input id={`${f}-name`} type="text" value={c.name} maxLength={160} onChange={e => edit(row.key, { name: e.target.value })} /></div>
            <div className="row-2">
              <div className="field"><label htmlFor={`${f}-kind`}>{t('Contact kind')}</label><Choose hideLabel label={t('Contact kind')} id={`${f}-kind`} value={c.kind ?? 'person'} onChange={next => edit(row.key, { kind: next as ContactInput['kind'] })}
                options={[
                  { value: 'person', label: t('Person') },
                  { value: 'service', label: t('Service') },
                  { value: 'organization', label: t('Organization') },
                  { value: 'place', label: t('Place') },
                ]} /></div>
              <div className="field"><label htmlFor={`${f}-relationship`}>{t('Relationship')}</label><input id={`${f}-relationship`} type="text" value={c.relationship ?? ''} placeholder={t('Grandparent, doctor…')} maxLength={100} onChange={e => edit(row.key, { relationship: e.target.value || null })} /></div>
            </div>
            <div className="field"><label htmlFor={`${f}-categories`}>{t('Categories')}</label><PickField id={`${f}-categories`} label={t('Categories for {name}', { name: c.name })} title={t('Categories')} multiple options={categoryOptions(categories)} value={c.categoryIds ?? []} onChange={v => edit(row.key, { categoryIds: v })} /></div>
            <div className="field"><label htmlFor={`${f}-members`}>{t('Associated household members')}</label><PickField id={`${f}-members`} label={t('Household members for {name}', { name: c.name })} title={t('Household members')} multiple options={memberOptions(members)} value={c.memberIds ?? []} onChange={v => edit(row.key, { memberIds: v })} /></div>
            <div className="contact-options">
              <Switch checked={!!c.favorite} onChange={next => edit(row.key, { favorite: next })} label={t('Favorite')} />
              <Switch checked={!!c.emergency} onChange={next => edit(row.key, { emergency: next })} label={t('Emergency contact')} />
              <Switch checked={!!c.wallVisible} onChange={next => edit(row.key, { wallVisible: next })} label={t('Show on wall and shared displays')} />
            </div>
          </section>}
        </section>
      })}
    </div>}
    {message && <p className="field-error" role="alert">{message}</p>}
  </Sheet>
}

/** What a vCard brought in, read-only, grouped like a contact's own sheet: phones, emails,
 * addresses and websites, then dates, tags and notes (name, nickname, title and company head the row). */
function ContactFacts({ contact: c }: { contact: ContactInput }) {
  const group = (title: string, lines: { label: string; value: string }[]) => lines.length > 0 && <section className="contact-detail-section"><h4>{title}</h4>
    {lines.map((l, i) => <div className="contact-detail-line" key={i}>{contactLabel(l.label) && <span>{labelText(l.label)}</span>}<strong>{l.value}</strong></div>)}</section>
  return <>
    {group(t('Phone'), c.phones)}
    {group(t('Email'), c.emails)}
    {group(t('Address'), (c.addresses ?? []).map(a => ({ label: a.label, value: formatAddress(a) })))}
    {group(t('Websites'), c.websites ?? [])}
    {group(t('Dates'), (c.dates ?? []).map(d => ({ label: d.label, value: contactDate(d.date) })))}
    {c.tags?.length ? group(t('Tags'), [{ label: '', value: c.tags.join(', ') }]) : null}
    {c.notes && <section className="contact-detail-section"><h4>{t('Notes')}</h4><p>{c.notes}</p></section>}
  </>
}

function FiltersSheet({ filters, categories, onChange, onClose }: { filters: ContactFilters; categories: ContactCategory[]; onChange: (f: ContactFilters) => void; onClose: () => void }) {
  const id = useId()
  const set = <K extends keyof ContactFilters>(key: K, value: ContactFilters[K]) => onChange({ ...filters, [key]: value })
  const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label: tm(label) }))
  return <Sheet title={t('Filter and sort')} onClose={onClose} actions={<>
    <button className="btn btn-secondary" onClick={() => onChange(DEFAULT_CONTACT_FILTERS)} disabled={contactFilterSummary(filters, () => '') === ''}>{t('Clear filters')}</button>
    <button className="btn btn-primary" onClick={onClose}>{t('Done')}</button>
  </>}>
    <div className="field"><label htmlFor={`${id}-sort`}>{t('Sort')}</label><Choose hideLabel label={t('Sort')} id={`${id}-sort`} value={filters.sort} onChange={next => set('sort', next as ContactFilters['sort'])}
      options={options(CONTACT_SORT_LABELS)} /></div>
    <div className="field"><label htmlFor={`${id}-show`}>{t('Show')}</label><Choose hideLabel label={t('Show')} id={`${id}-show`} value={filters.show} onChange={next => set('show', next as ContactFilters['show'])} sheet
      options={options(CONTACT_SHOW_LABELS)} /></div>
    <div className="field"><label htmlFor={`${id}-kind`}>{t('Contact kind')}</label><Choose hideLabel label={t('Contact kind')} id={`${id}-kind`} value={filters.kind} onChange={next => set('kind', next as ContactFilters['kind'])} sheet
      options={options(CONTACT_KIND_LABELS)} /></div>
    <div className="field"><label htmlFor={`${id}-category`}>{t('Category')}</label><Choose hideLabel label={t('Category')} id={`${id}-category`} value={filters.category} onChange={next => set('category', next)} sheet
      options={[
        { value: 'all', label: t('All categories') },
        ...categories.map(category => ({ value: category.id, label: category.name })),
      ]} /></div>
    <p className="field-hint">{t('In the list: ★ Favorite · ✚ Emergency · ▣ On the wall')}</p>
  </Sheet>
}

export default function Contacts() {
  const { parentDevice, refreshTick, toast, members } = useApp()
  const dialog = useDialog()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [categories, setCategories] = useState<ContactCategory[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<ContactFilters>(DEFAULT_CONTACT_FILTERS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<'detail' | 'edit' | 'create' | 'import' | 'filters' | null>(null)
  const [shared, setShared] = useState<{ vcard: string; n: number } | null>(null)
  const load = async () => {
    try { setContacts(await api.getContacts()); setLoadError('') }
    catch (error) { setLoadError(errorText(error, t('Could not load contacts.'))) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load(); void api.getContactCategories().then(setCategories).catch(() => {}) }, [refreshTick])
  // #/contacts?contact=<id> (Spotlight, Siri): that contact's sheet, once loaded; an unknown id just shows Contacts.
  useEffect(() => {
    const read = () => {
      const id = hashQuery(location.hash).get('contact')
      if (!location.hash.startsWith('#/contacts') || !id) return
      setSelectedId(id); setSheet('detail')
      history.replaceState(history.state, '', hashPath(location.hash))
    }
    read(); window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  // A contact shared into the app (native.ts receiveSharedContacts): the Import sheet reviews it.
  useEffect(() => {
    const take = () => {
      const vcard = takeSharedContacts()
      if (!vcard) return
      if (!parentDevice) { toast(t('Ask a parent to add contacts to Kinwall.')); return }
      setShared(s => ({ vcard, n: (s?.n ?? 0) + 1 })); setSheet('import')
    }
    take(); window.addEventListener(CONTACTS_SHARED_EVENT, take)
    return () => window.removeEventListener(CONTACTS_SHARED_EVENT, take)
  }, [parentDevice, toast])
  const selected = contacts.find(c => c.id === selectedId) ?? null
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    const { show, kind, category, sort } = filters
    return contacts.filter(c => (show === 'all' || (show === 'favorites' && c.favorite) || (show === 'emergency' && c.emergency) || (show === 'wall' && c.wallVisible)) &&
      (kind === 'all' || c.kind === kind) &&
      (category === 'all' || c.categoryIds?.includes(category)) &&
      (!q || [c.name, c.organization, c.relationship, ...c.phones.map(p => p.value), ...(parentDevice ? c.emails.map(e => e.value) : [])]
        .some(value => value?.toLocaleLowerCase().includes(q))))
      .sort((a, b) => sort === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : sort === 'organization' ?
        (a.organization || a.name).localeCompare(b.organization || b.name) : a.name.localeCompare(b.name))
  }, [contacts, parentDevice, query, filters])
  const saved = (contact: Contact) => {
    setContacts(all => { const index = all.findIndex(c => c.id === contact.id); return index < 0 ? [...all, contact] : all.map(c => c.id === contact.id ? contact : c) })
    setSelectedId(contact.id); setSheet('detail'); announce(t('{name} saved', { name: contact.name }))
  }
  const remove = async () => {
    if (!selected || !parentDevice) return
    if (!await dialog.confirm({ title: t('Delete {name}?', { name: selected.name }), body: t('This contact will be removed from the household directory.'), confirmLabel: t('Delete contact'), danger: true })) return
    try { await api.deleteContact(selected.id); setContacts(all => all.filter(c => c.id !== selected.id)); setSheet(null); setSelectedId(null); announce(t('{name} deleted', { name: selected.name })) }
    catch (error) { toast(errorText(error, t('Could not delete contact.')), true) }
  }
  const count = contacts.length
  const categoryNames = new Map(categories.map(category => [category.id, category.name]))
  const activeFilters = activeContactFilters(filters)
  const summary = contactFilterSummary(filters, id => categoryNames.get(id))
  const addContact = () => { setSelectedId(null); setSheet('create') }
  const sideways = useMediaQuery(SHORT_LANDSCAPE)
  const phone = useIsPhone() || sideways // the add button moves to the + button
  return <div className="contacts-page scroll-y">
    <div className="contacts-inner">
      <div className="contacts-heading"><div><h2>{t('Contacts')}</h2><p>{parentDevice ? tn(count, '{n} household contact', '{n} household contacts') : tn(count, '{n} household contact available on this device', '{n} household contacts available on this device')}</p></div>
        {parentDevice && <div className="contacts-heading-actions">
          <button className="btn btn-secondary" onClick={() => setSheet('import')}>{t('Import')}</button>
          {!phone && <button className="btn btn-primary" onClick={addContact}><PlusIcon width={16} height={16} /> {t('Add')}</button>}</div>}</div>
      {parentDevice && phone && <button type="button" className="fab" onClick={addContact} aria-haspopup="dialog" aria-label={t('Add contact')}><PlusIcon /></button>}
      {count > 0 && <>
        <div className="contacts-tools">
          <input type="search" aria-label={t('Search contacts')} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search contacts')} />
          <button className={`icon-btn filter-btn contacts-filter-btn ${activeFilters ? 'active' : ''}`} onClick={() => setSheet('filters')}
            aria-label={filterSortLabel(activeFilters)}>
            <FilterIcon width={20} height={20} />
            {activeFilters > 0 && <span className="filter-badge" aria-hidden="true">{activeFilters}</span>}
          </button>
        </div>
        {summary && <button className="filter-summary contacts-filter-summary" onClick={() => setSheet('filters')} aria-label={t('Filters: {summary}. Change filters', { summary })}>{summary}</button>}
      </>}
      {loadError && <LoadError what="contacts" error={loadError} onRetry={() => { setLoading(true); void load() }} />}
      {!loadError && loading && <div className="state-card">{t('Loading contacts…')}</div>}
      {!loadError && !loading && count === 0 && <div className="empty-card"><span className="emoji" aria-hidden="true">☎️</span>
        <p>{parentDevice ? t('No contacts yet. Add the people and places your family calls: school, doctor, sitter, neighbors.') : t('No contacts here yet.')}</p></div>}
      {!loadError && !loading && count > 0 && visible.length === 0 && <div className="empty-card"><span className="emoji" aria-hidden="true">☎️</span><p>{activeFilters ? t('No contacts match these filters.') : t('No contacts match.')}</p>
        {activeFilters > 0 && <button className="btn btn-secondary" onClick={() => setFilters(DEFAULT_CONTACT_FILTERS)}>{t('Clear filters')}</button>}</div>}
      {!loadError && visible.length > 0 && <div className="contacts-grid" aria-live="polite">{visible.map(c => <ContactCard key={c.id} contact={c} categoryNames={categoryNames} onOpen={() => { setSelectedId(c.id); setSheet('detail') }} />)}</div>}
    </div>
    {sheet === 'detail' && selected && <ContactDetail contact={selected} categories={categories} members={members} canEdit={parentDevice} onClose={() => setSheet(null)} onEdit={() => setSheet('edit')} onDelete={remove} />}
    {sheet === 'edit' && selected && parentDevice && <ContactForm key={selected.id} initial={selected} categories={categories} members={members} onClose={() => setSheet('detail')} onSaved={saved} />}
    {sheet === 'create' && parentDevice && <ContactForm initial={null} categories={categories} members={members} onClose={() => setSheet(null)} onSaved={saved} />}
    {sheet === 'filters' && <FiltersSheet filters={filters} categories={categories} onChange={setFilters} onClose={() => setSheet(null)} />}
    {sheet === 'import' && parentDevice && <ImportSheet key={shared?.n ?? 0} shared={shared?.vcard} contacts={contacts} categories={categories} members={members} onClose={() => { setSheet(null); setShared(null) }} onImported={() => { void load() }} />}
  </div>
}
