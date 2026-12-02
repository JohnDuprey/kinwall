import { useEffect, useId, useState } from 'react'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { birthdayToday, checkWelcome, checkedKey, dismissWelcome, needsCheck, shownWelcome, welcomeMemberId, welcomeScope, type WelcomeDeps } from './birthdayWelcome.ts'
import { todayKeyInTz } from './date.ts'
import { onMinute } from './minuteTick.ts'
import { Confetti } from './Confetti.tsx'
import { Face, type FaceMember } from './Face'
import Sheet from './Sheet.tsx'
import { reducedMotion } from './a11y.tsx'
import { t } from './i18n.ts'
import type { Member } from './types.ts'

const deps: WelcomeDeps = { claim: api.claimBirthdayWelcome, dismiss: api.dismissBirthdayWelcome, scope: () => welcomeScope(api.signInIdentity()) }

/** Owner: on app open. Shared screen: only when the member's day is deliberately opened. */
export default function BirthdayWelcome({ openedMember }: { openedMember?: Member }) {
  const { members, meMemberId, parentDevice, settings, refreshTick } = useApp()
  const [tick, setTick] = useState(0)
  const [checked, setChecked] = useState('')
  // The app-level instance owns greetings on personal devices, even while another day is open.
  const id = openedMember && meMemberId ? null : welcomeMemberId(meMemberId, openedMember?.id ?? null, parentDevice)
  const member = members.find(m => m.id === id)
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const birthday = !!member && birthdayToday(member.birthday, today)
  const welcome = id ? shownWelcome(deps, id, today) : null

  // Each minute, on return to the front and when back online: a long-lived app notices the new day,
  // and a check the server couldn't settle (offline, its midnight not here yet) is tried again.
  useEffect(() => {
    const again = () => setTick(n => n + 1)
    const stop = onMinute(again)
    window.addEventListener('online', again)
    return () => { stop(); window.removeEventListener('online', again) }
  }, [])
  useEffect(() => {
    // needsCheck also retries a dismissal the server hasn't heard about, without showing it again.
    if (!id || !birthday || !needsCheck(deps, id, today, checked) || document.hidden || document.querySelector('.quiet-overlay')) return
    let live = true
    const settled = checkedKey(deps, id, today)
    checkWelcome(id, today, deps).then(result => { if (live && result !== undefined) setChecked(settled) })
    return () => { live = false }
  }, [id, today, birthday, checked, refreshTick, tick])

  if (!member || !birthday || !welcome) return null
  return <BirthdayCard member={member} message={welcome.message} onClose={() => { void dismissWelcome(welcome, deps); setTick(n => n + 1) }} />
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
