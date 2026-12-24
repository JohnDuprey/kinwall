import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { Face } from './Face.tsx'
import { Choose } from './PickField.tsx'
import { CheckRow } from './a11y.tsx'
import Sheet from './Sheet.tsx'
import { todayKeyInTz } from './date.ts'
import { mayUndo } from './choreDay.ts'
import { DAY, formatDate, t } from './i18n.ts'
import { formatTime } from './timeFormat.ts'
import type { ChoreDay, Member, PetCare as Care, PetStarter } from './types.ts'

export default function PetCare({ member }: { member: Member }) {
  const { members, meMemberId, parentDevice, refreshTick, reloadCore, settings, toast, setSelectedMemberId } = useApp()
  const people = members.filter(m => m.kind !== 'pet')
  const choices = !parentDevice && meMemberId ? people.filter(m => m.id === meMemberId) : people
  const [caregiver, setCaregiver] = useState(meMemberId ?? '')
  const [care, setCare] = useState<Care | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [starters, setStarters] = useState(false)
  const date = todayKeyInTz(settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
  useEffect(() => {
    let live = true
    setCare(null); setError('')
    api.getPetCare(member.id, date).then(value => { if (live) setCare(value) }, e => { if (live) setError(e instanceof Error ? e.message : t('Could not load pet care.')) })
    return () => { live = false }
  }, [member.id, date, refreshTick, tick])
  const person = (id: string | null) => people.find(m => m.id === id)?.name ?? t('Someone')
  const done = async (chore: ChoreDay) => {
    if (busy) return
    setBusy(true)
    try {
      if (chore.completed || chore.pending) await api.uncompleteChore(chore.id, date)
      else await api.completeChore(chore.id, date, caregiver || undefined)
      setTick(n => n + 1); reloadCore()
    } catch (e) { toast(e instanceof Error ? e.message : t('Could not save.'), true) }
    finally { setBusy(false) }
  }
  const caregivers = (member.caregiverIds ?? []).map(id => people.find(m => m.id === id)?.name).filter(Boolean).join(', ')
  return <div className="profile profile-narrow scroll-y pet-care">
    <header className="pet-care-header">
      <Face m={member} className="snap-avatar" />
      <div><h2>{member.name}</h2><p className="snap-dim">{t('Pet care')}</p></div>
    </header>
    {caregivers && <p>{t('Grown-up caregivers: {names}', { names: caregivers })}</p>}
    <nav className="chip-row" aria-label={t('Pet care links')}>
      <a className="btn btn-secondary" href="#/calendar" onClick={() => setSelectedMemberId(member.id)}>{t('Calendar')}</a>
      {settings.features.contacts && <a className="btn btn-secondary" href="#/contacts">{t('Contacts')}</a>}
      {parentDevice && settings.medications && <a className="btn btn-secondary" href={`#/medications/${member.id}`}>{t('Medicines')}</a>}
      {parentDevice && settings.features.chores && <button className="btn btn-secondary" onClick={() => setStarters(true)}>{t('Add care suggestions')}</button>}
    </nav>
    <h3>{t('Today')}</h3>
    {settings.features.chores && <div className="field"><Choose label={t('Who is doing the care?')} value={caregiver} onChange={setCaregiver} options={[{ value: '', label: t('Choose a person') }, ...choices.map(m => ({ value: m.id, label: m.name, lead: <Face m={m} /> }))]} /></div>}
    {error && <p role="alert">{error} <button className="btn btn-secondary" onClick={() => setTick(n => n + 1)}>{t('Try again')}</button></p>}
    {!care && !error && <p role="status">{t('Loading…')}</p>}
    {care && !care.chores.length && <p className="snap-dim">{t('No care chores scheduled for today.')}</p>}
    {care?.chores.map(chore => <div key={chore.id} className="pet-care-row">
      <div><strong>{chore.emoji} {chore.title}</strong><p className="snap-dim">{chore.completed
        ? t('Done by {name} at {time}', { name: person(chore.completedBy), time: chore.completedAt ? formatTime(new Date(chore.completedAt), settings.timezone ?? undefined) : t('an unknown time') })
        : chore.pending ? t('Waiting for a grown-up') : chore.dueTime ? t('Due at {time}', { time: formatTime(chore.dueTime) }) : t('Not done yet')}</p></div>
      {chore.checklist && chore.checklist.done < chore.checklist.total ? <a className="btn btn-secondary" href={`#/chores?done=${chore.id}`}>{t('Open chore')}</a>
        : chore.completed || chore.pending ? mayUndo(chore, parentDevice ? null : meMemberId) && <button className="btn btn-secondary" disabled={busy} onClick={() => done(chore)}>{t('Undo')}</button>
        : <button className="btn btn-secondary" disabled={busy || !caregiver} onClick={() => done(chore)}>{t('Done')}</button>}
    </div>)}
    {!!care?.jobs.length && <><h3>{t('Upkeep')}</h3>{care.jobs.map(job => <a className="pet-care-row" key={job.id} href={`#/upkeep?job=${job.id}`}><span>{job.title}</span><span>{job.nextDue ? formatDate(new Date(`${job.nextDue}T12:00:00`), DAY) : t('Done')}</span></a>)}</>}
    {!!care?.history.length && <><h3>{t('Care history')}</h3>{care.history.map(entry => <div className="pet-care-row" key={entry.id}><span>{entry.title}</span><span>{t('{date} · {name}', { date: formatDate(new Date(`${entry.doneOn}T12:00:00`), DAY), name: person(entry.memberId) })}</span></div>)}</>}
    {parentDevice && <a className="btn btn-secondary" href="#/settings?tab=family">{t('Family settings')}</a>}
    {starters && <CareStarters pet={member} memberId={caregiver || null} onClose={() => setStarters(false)} onSaved={() => { setStarters(false); setTick(n => n + 1); reloadCore() }} />}
  </div>
}

function CareStarters({ pet, memberId, onClose, onSaved }: { pet: Member; memberId: string | null; onClose: () => void; onSaved: () => void }) {
  const [tasks, setTasks] = useState<PetStarter[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.getPetStarters(pet.id).then(setTasks).catch(e => setError(e.message)) }, [pet.id])
  const edit = (key: string, patch: Partial<PetStarter>) => setTasks(all => all.map(task => task.key === key ? { ...task, ...patch } : task))
  const save = async () => {
    setBusy(true)
    try { await api.addPetStarters(pet.id, tasks.filter(task => picked.includes(task.key)).map(task => ({ ...task, memberId, points: 0 }))); onSaved() }
    catch (e) { setError(e instanceof Error ? e.message : t('Could not save.')) }
    finally { setBusy(false) }
  }
  return <Sheet title={t('Care suggestions for {name}', { name: pet.name })} onClose={onClose} actions={<button className="btn btn-primary" disabled={busy || !picked.length || tasks.some(task => picked.includes(task.key) && !task.title.trim())} onClick={save}>{t('Add selected chores')}</button>}>
    <p>{t('Choose what fits. Set the times and repeats to match your pet’s care instructions. You can change each chore later.')}</p>
    {error && <p role="alert">{error}</p>}
    {!tasks.length && !error && <p>{t('No new care suggestions.')}</p>}
    {tasks.map(task => <div className="field" key={task.key}>
      <CheckRow checked={picked.includes(task.key)} label={<>{task.emoji} {task.title}</>} onChange={() => setPicked(keys => keys.includes(task.key) ? keys.filter(key => key !== task.key) : [...keys, task.key])} />
      {picked.includes(task.key) && <>
        <label>{t('Title')}<input value={task.title} onChange={e => edit(task.key, { title: e.target.value })} /></label>
        <label>{t('Time (optional)')}<input type="time" value={task.dueTime ?? ''} onChange={e => edit(task.key, { dueTime: e.target.value || null })} /></label>
        <Choose label={t('Repeat')} value={task.rrule} onChange={value => edit(task.key, { rrule: value })} options={[{ value: 'FREQ=DAILY', label: t('Daily') }, { value: 'FREQ=WEEKLY', label: t('Weekly') }]} />
      </>}
    </div>)}
  </Sheet>
}
