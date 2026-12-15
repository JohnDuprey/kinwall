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
        : <Reveal opened={opened} member={member} burst />}
    </Sheet>
  )
}

/** What an opened day held: the points or the gift, its picture and its message, however long. */
function Reveal({ opened, member, burst }: { opened: CountdownOpened; member: Member; burst?: boolean }) {
  const image = opened.image ? api.countdownImageUrl(opened.day, opened.image) : null
  return (
    <div className="cd-reveal" aria-live="polite">
      <span className="cd-reveal-rays" aria-hidden="true" />
      {burst && !calm() && <Burst color={member.color} />}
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
    </div>
  )
}

const dayDate = (date: string, opts: Intl.DateTimeFormatOptions) => formatDate(new Date(`${date}T12:00:00`), opts)

/** The kid's countdown as a row of days (their Rewards page): opened ones open again to look at,
 * read-only; a waiting one unwraps like the pop-up; days still ahead stay shut and say nothing. */
export function CountdownDays({ member }: { member: Member }) {
  const { meMemberId, refreshTick, toast } = useApp()
  const shown = !member.grownUp && (!meMemberId || meMemberId === member.id)
  const [cd, setCd] = useState<CountdownWaiting | null>(null)
  const [looking, setLooking] = useState<CountdownOpened | null>(null)
  const [opening, setOpening] = useState<CountdownWaiting['waiting'][number] | null>(null)
  const load = () => { api.getCountdownWaiting(member.id).then(setCd).catch(() => setCd(null)) }
  useEffect(() => { if (shown) load() }, [member.id, shown, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!shown || !cd?.days.some(d => d.state !== 'later')) return null
  const look = (day: number) => api.getCountdownDay(member.id, day).then(setLooking).catch(() => toast(t("Couldn't open it. Try again."), true))
  const ask = () => api.askCountdown(member.id).then(r => setCd(c => c && { ...c, lock: r.lock }))
  return (
    <section className="cd-days" aria-labelledby="cd-days-h">
      <h3 id="cd-days-h" className="snap-heading">{cd.title}</h3>
      <p className="snap-meta">{t('Tap a present you opened to see it again.')}</p>
      <ol className="cd-tiles">
        {cd.days.map(d => {
          const date = dayDate(d.date, { weekday: 'short', day: 'numeric' }), long = dayDate(d.date, { weekday: 'long', month: 'long', day: 'numeric' })
          if (d.state === 'later') return (
            <li key={d.day}><span className="cd-tile later" aria-label={t('Day {n}, {date}: not yet', { n: d.day, date: long })}>
              <span className="cd-tile-date" aria-hidden="true">{date}</span><span className="cd-tile-value" aria-hidden="true">🔒 {t('Not yet')}</span>
            </span></li>
          )
          const opened = d.state === 'opened'
          return (
            <li key={d.day}><button type="button" className={`cd-tile ${d.state}`} style={{ ['--m' as string]: member.color }}
              onClick={() => (opened ? look(d.day) : setOpening(d))}
              aria-label={opened ? t('Day {n}, {date}: opened. See it again', { n: d.day, date: long }) : t('Day {n}, {date}: ready to open', { n: d.day, date: long })}>
              <span className="cd-tile-date" aria-hidden="true">{date}</span>
              <span className="cd-tile-value" aria-hidden="true">{opened ? `✓ ${t('Opened')}` : `🎁 ${t('Open it')}`}</span>
            </button></li>
          )
        })}
      </ol>
      {looking && (
        <Sheet variant="dialog" title={cd.title} onClose={() => setLooking(null)} actions={<button className="btn btn-primary" onClick={() => setLooking(null)}>{t('Done')}</button>}>
          <p className="cd-day">{t('Day {n}: {date}', { n: looking.day, date: dayDate(looking.date, { weekday: 'long', month: 'long', day: 'numeric' }) })}</p>
          <Reveal opened={looking} member={member} />
        </Sheet>
      )}
      {opening && <GiftSheet member={member} title={cd.title} day={opening} more={0} lock={cd.lock} onAsk={ask} onNext={() => {}} onClose={() => { setOpening(null); load() }} />}
    </section>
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
