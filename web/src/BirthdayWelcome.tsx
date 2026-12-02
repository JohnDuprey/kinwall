import { useEffect, useId, useState } from 'react'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { birthdayToday, welcomeMemberId } from './birthdayWelcome.ts'
import { todayKeyInTz } from './date.ts'
import { Confetti } from './Confetti.tsx'
import { Face, type FaceMember } from './Face'
import Sheet from './Sheet.tsx'
import { reducedMotion } from './a11y.tsx'
import { t } from './i18n.ts'
import type { Member } from './types.ts'

// Share an in-flight claim across StrictMode's effect remount and overlapping day sheets.
// A settled result is not replayed: the next open asks the server, which remembers the receipt.
const pending = new Map<string, ReturnType<typeof api.claimBirthdayWelcome>>()
function claim(id: string, date: string) {
  const key = `${id}:${date}`
  let request = pending.get(key)
  if (!request) {
    request = api.claimBirthdayWelcome(id).finally(() => pending.delete(key))
    pending.set(key, request)
  }
  return request
}

/** Owner: on app open. Shared display: only when the member's day is deliberately opened. */
export default function BirthdayWelcome({ openedMember }: { openedMember?: Member }) {
  const { members, meMemberId, settings, refreshTick } = useApp()
  const [returned, setReturned] = useState(0)
  const [shown, setShown] = useState<{ id: string; date: string; message: string | null } | null>(null)
  const [checked, setChecked] = useState('')
  // The app-level instance owns greetings on personal devices, even while another day is open.
  const id = openedMember && meMemberId ? null : welcomeMemberId(meMemberId, openedMember?.id ?? null)
  const member = members.find(m => m.id === id)
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const birthday = !!member && birthdayToday(member.birthday, today)
  const key = `${id}:${today}`

  useEffect(() => {
    const resume = () => { if (!document.hidden) setReturned(n => n + 1) }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    return () => { document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume) }
  }, [])
  useEffect(() => {
    if (!id || !birthday || checked === key || document.hidden || document.querySelector('.quiet-overlay')) return
    let live = true
    claim(id, today).then(result => {
      if (!live) return
      setChecked(key)
      if (result.show && result.date === today) setShown({ id, date: today, message: result.message })
    }).catch(() => { /* Keep normal startup usable. A later refresh or reconnect retries. */ })
    return () => { live = false }
  }, [id, today, birthday, key, checked, refreshTick, returned])

  if (!member || !birthday || shown?.id !== id || shown.date !== today) return null
  return <BirthdayCard member={member} message={shown.message} onClose={() => setShown(null)} />
}

export function BirthdayCard({ member, message, onClose }: { member: FaceMember; message?: string | null; onClose: () => void }) {
  const description = useId()
  const [burst, setBurst] = useState(() => !reducedMotion() && !document.documentElement.hasAttribute('data-lowstim'))
  useEffect(() => { const timer = setTimeout(() => setBurst(false), 800); return () => clearTimeout(timer) }, [])
  const title = t('Happy birthday, {name}!', { name: member.name })
  return <Sheet title={title} onClose={onClose} variant="dialog" className="birthday-sheet" describedBy={description}
    actions={<button type="button" className="btn btn-primary birthday-thanks" onClick={onClose}>{t('Thanks!')} <span aria-hidden="true">🎉</span></button>}>
    <div className="birthday-welcome">
      <div className="birthday-portrait">
        <Face m={member} className="birthday-avatar" aria-hidden="true" />
        <span className="birthday-cake" aria-hidden="true">🎂</span>
        {burst && <Confetti />}
      </div>
      <h3 aria-hidden="true">{title}</h3>
      <p id={description}>{message?.trim() || t('Hope your day is full of your favorite things.')}</p>
    </div>
  </Sheet>
}
