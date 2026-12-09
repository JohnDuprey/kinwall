// Holiday countdown for a kid (countdown.ts): when their day opens (their snapshot or profile) and a
// day is waiting, a wrapped present pops up, wiggling now and then. Four taps unwrap it (the bow
// pops off, the ribbon zips away one way, then the other, the paper tears in half), the plain box
// underneath pops its lid, and the points or the gift appear. Missed days follow one by one. Closing
// it keeps the rest wrapped for next time. Shown on walls and the kid's own device, never on someone
// else's. Reduced motion and low stimulation: the layers just fade (styles.css).
import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import Sheet from './Sheet.tsx'
import { reducedMotion } from './a11y.tsx'
import { Present } from './GiftArt.tsx'
import { UNWRAP_TAPS, type CountdownLock, type CountdownOpened, type CountdownWaiting, type WrapStyle } from './countdown.ts'
import { formatTime } from './timeFormat.ts'
import { formatDate, t, tn } from './i18n.ts'
import type { Member } from './types.ts'

const calm = () => reducedMotion() || document.documentElement.hasAttribute('data-lowstim')

export default function CountdownGift({ member }: { member: Member }) {
  const { meMemberId, refreshTick } = useApp()
  const shown = !member.grownUp && (!meMemberId || meMemberId === member.id)
  const [waiting, setWaiting] = useState<CountdownWaiting | null>(null)
  const [closed, setClosed] = useState(false) // "Later": until their snapshot or profile opens again (walls rarely reload)

  useEffect(() => {
    if (!shown || closed) return
    let canceled = false
    api.getCountdownWaiting(member.id).then(w => { if (!canceled) setWaiting(w) }).catch(() => { /* no countdown today */ })
    return () => { canceled = true }
  }, [member.id, shown, closed, refreshTick])

  if (!shown || closed || !waiting?.waiting.length) return null
  const ask = () => api.askCountdown(member.id).then(r => setWaiting(w => w && { ...w, lock: r.lock }))
  return <GiftSheet key={waiting.waiting[0].day} member={member} title={waiting.title} day={waiting.waiting[0]} more={waiting.waiting.length - 1} lock={waiting.lock} onAsk={ask}
    onNext={() => setWaiting(w => w && { ...w, waiting: w.waiting.slice(1) })} onClose={() => setClosed(true)} />
}

/** What a locked present says it's waiting for (the countdown's gate, countdown.ts). */
function lockText(lock: CountdownLock): string {
  if (lock.kind === 'time') return t('It opens at {time}.', { time: formatTime(lock.opensAt!) })
  if (lock.kind === 'chores') return tn(lock.choresLeft, 'Finish your last chore for today to open it.', 'Finish your {n} chores for today to open it.')
  return lock.asked ? t('You asked a grown-up. It opens once they say OK.') : t('Ask a grown-up to open it.')
}

function GiftSheet({ member, title, day, more, lock, onAsk, onNext, onClose }: { member: Member; title: string; day: { day: number; date: string; style: WrapStyle }; more: number; lock: CountdownLock | null; onAsk: () => Promise<void>; onNext: () => void; onClose: () => void }) {
  const [taps, setTaps] = useState(0)
  const [opened, setOpened] = useState<CountdownOpened | null>(null)
  const [unwrapped, setUnwrapped] = useState(false) // the opening animation has played
  const [error, setError] = useState('')
  const lastTap = useRef(0)
  const wobble = useRef<SVGGElement>(null)
  const dateText = formatDate(new Date(`${day.date}T12:00:00`), { weekday: 'long', month: 'long', day: 'numeric' })

  const open = () => {
    setError('')
    api.openCountdownDay(member.id, day.day).then(setOpened).catch(e => setError(e instanceof ApiError ? e.message : t("Couldn't open it. Try again.")))
  }
  const [asking, setAsking] = useState(false)
  const ask = () => { setAsking(true); onAsk().catch(e => setError(e instanceof ApiError ? e.message : t("Couldn't ask. Try again."))).finally(() => setAsking(false)) }
  const tap = () => {
    if (lock) return // still wrapped until the countdown's gate is met
    const now = performance.now()
    if (taps >= UNWRAP_TAPS || now - lastTap.current < 280) return // each layer gets its moment, even when tapped fast
    lastTap.current = now
    const next = taps + 1
    setTaps(next)
    navigator.vibrate?.(next === UNWRAP_TAPS ? [20, 40, 30] : 12)
    const g = wobble.current // a squash-and-stretch bounce on every tap: restart the animation
    if (g && !calm()) { g.classList.remove('cd-boing'); void g.getBoundingClientRect(); g.classList.add('cd-boing') }
    if (next === UNWRAP_TAPS) { open(); setTimeout(() => setUnwrapped(true), calm() ? 400 : 1500) }
  }
  const hint = [t('Tap the present to open it!'), t('The bow came off! Tap again.'), t('One more ribbon!'), t('Tap to tear off the paper!')][taps] ?? ''
  const image = opened?.image ? api.countdownImageUrl(opened.day, opened.image) : null
  const revealed = opened && unwrapped

  return (
    <Sheet variant="dialog" title={title} onClose={onClose}
      actions={revealed
        ? more > 0
          ? <button className="btn btn-primary" onClick={onNext}>{tn(more, 'Open the next one ({n} waiting)', 'Open the next one ({n} waiting)')}</button>
          : <button className="btn btn-primary" onClick={onClose}>{t('Done')}</button>
        : lock?.kind === 'ok' && !lock.asked
          ? <button className="btn btn-primary" onClick={ask} disabled={asking}>{t('Ask a grown-up')}</button>
          : <button className="btn btn-secondary" onClick={onClose}>{t('Later')}</button>}>
      <p className="cd-day">{t('Day {n}: {date}', { n: day.day, date: dateText })}</p>
      {!revealed
        ? <>
            <div className="cd-stage">
              <button className={`cd-gift cd-taps-${taps} ${lock ? 'cd-locked' : ''}`} onClick={error && !lock ? open : tap} aria-disabled={lock ? true : undefined} aria-label={lock ? lockText(lock) : error ? t('Try again') : hint} style={{ ['--m' as string]: member.color }}>
                <Present wobble={wobble} wrap={day.style} />
              </button>
            </div>
            <p className={`cd-hint ${lock ? 'cd-hint-locked' : ''}`} aria-live="polite">{error || (lock ? lockText(lock) : taps >= UNWRAP_TAPS ? t('Opening…') : hint)}</p>
          </>
        : <div className="cd-reveal" aria-live="polite">
            <span className="cd-reveal-rays" aria-hidden="true" />
            {!calm() && <Burst color={member.color} />}
            {opened.kind === 'points'
              ? <>
                  <span className="cd-big" aria-hidden="true">⭐</span>
                  <p className="cd-what cd-reveal-pop">{tn(opened.points, '{n} point!', '{n} points!')}</p>
                  {opened.message && <p className="cd-note">{opened.message}</p>}
                  <p className="cd-hint">{t('You have {balance} points to spend.', { balance: opened.balance })}</p>
                </>
              : <>
                  {image ? <img className="cd-image cd-reveal-pop" src={image} alt="" /> : <span className="cd-big" aria-hidden="true">🎁</span>}
                  <p className="cd-what cd-reveal-pop">{opened.title}</p>
                  {opened.points > 0 && <p className="cd-plus cd-reveal-pop">{tn(opened.points, '⭐ And {n} point!', '⭐ And {n} points!')}</p>}
                  {opened.message && <p className="cd-note">{opened.message}</p>}
                  <p className="cd-hint">{opened.points > 0 ? t('Ask a grown-up for your gift. You have {balance} points to spend.', { balance: opened.balance }) : t('Ask a grown-up for your gift.')}</p>
                </>}
          </div>}
    </Sheet>
  )
}

/** Confetti bursting out from the middle when the present opens. */
function Burst({ color }: { color: string }) {
  const [pieces] = useState(() => {
    const colors = [color, '#ffd24d', '#7ab8ff', '#ff8fa3', '#7ed9a6', '#b39dff']
    return Array.from({ length: 36 }, (_, i) => {
      const a = Math.random() * Math.PI * 2, d = 110 + Math.random() * 120
      return { dx: Math.cos(a) * d, dy: Math.sin(a) * d - 40, rot: Math.random() * 720 - 360, color: colors[i % colors.length], delay: Math.random() * 120 }
    })
  })
  return (
    <span className="cd-burst" aria-hidden="true">
      {pieces.map((p, i) => <span key={i} style={{ ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, ['--rot' as string]: `${p.rot}deg`, background: p.color, animationDelay: `${p.delay}ms` }} />)}
    </span>
  )
}
