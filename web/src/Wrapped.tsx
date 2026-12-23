// Kinwall Wrapped (#/wrapped, #/wrapped/<memberId>, ?year=): the year in review.
// - Phones, tablets and a person's own year: a full-screen flipbook in the Bold look that plays
//   itself (segmented progress at the top; tap right/left to skip or go back, press and hold to
//   pause) and ends on a summary that leads into Share image.
// - A wall screen: the family's year as a grid of Calm cards, a slow ambient loop (Play) and a QR
//   code to watch and share it on a phone.
// Motion: Web Animations only (element.animate), so pausing pauses everything. Reduced motion or the
// device's low-stimulation mode fade between slides only: numbers show at once, no confetti
// (BirthdayWelcome.tsx's check). Share images are drawn in the browser (wrappedShare.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from './AppContext.tsx'
import { api } from './api.ts'
import { BrandMark } from './Brand.tsx'
import { Confetti } from './Confetti.tsx'
import Sheet from './Sheet.tsx'
import { QrCode } from './App.tsx'
import { Segmented, Switch, reducedMotion } from './a11y.tsx'
import { todayKeyInTz } from './date.ts'
import { t } from './i18n.ts'
import type { Wrapped } from './types.ts'
import { buildSlides, summaryStats, wrappedYear, type Slide } from './wrapped.ts'
import { canvasBlob, drawShareCard, type ShareFormat } from './wrappedShare.ts'

export const motionStill = () => reducedMotion() || document.documentElement.hasAttribute('data-lowstim')
/** A name (a dinner, a chore) longer than this gets the smaller, two-line style. */
const LONG = 18
const EASE = 'cubic-bezier(.2,.8,.2,1)'
const BOUNCE = 'cubic-bezier(.34,1.56,.64,1)'
const GRADIENTS = [['#5B2EFF', '#B620E0', '#FF4D8D'], ['#0A7C66', '#12A27F', '#7FD35A'], ['#FF5E3A', '#FF2A68', '#FFB23E'], ['#1D3BFF', '#3A86FF', '#3FC8E0'], ['#2A0B5E', '#7A1FA2', '#E0559F'], ['#00494D', '#007F7A', '#C9A92E']]

function useYear(): number {
  const { settings } = useApp()
  const asked = Number(new URLSearchParams(location.hash.split('?')[1] ?? '').get('year'))
  return asked > 1999 && asked < 2101 ? asked : wrappedYear(todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone))
}

const close = () => { if (history.length > 1) history.back(); else location.hash = '#/' }

export default function WrappedPage({ memberId }: { memberId?: string }) {
  const { settings, members, wallScreen } = useApp()
  const year = useYear()
  const [w, setW] = useState<Wrapped | null>(null)
  const [error, setError] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [looping, setLooping] = useState(false)
  const member = memberId ? members.find(m => m.id === memberId) : undefined
  useEffect(() => {
    let live = true
    setW(null); setError(false)
    api.getWrapped(year, memberId).then(r => { if (live) setW(r) }).catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [year, memberId])
  const slides = useMemo(() => (w ? buildSlides(w, members) : []), [w, members])

  if (settings.wrappedEnabled === false || error || (memberId && member?.kind === 'pet'))
    return <div className="wrapped-empty board-card"><p>{t('There is no year in review to show here.')}</p><a className="btn btn-secondary" href="#/">{t('Back to the board')}</a></div>
  if (!w) return <div className="wrapped-empty" role="status">{t('Getting the year ready…')}</div>
  if (slides.length < 3) return <div className="wrapped-empty board-card"><p>{t('Not much to look back on yet. Come back after a year with Kinwall.')}</p><a className="btn btn-secondary" href="#/">{t('Back to the board')}</a></div>

  if (wallScreen && !memberId) return <>
    <WallWrapped w={w} slides={slides} onPlay={() => setLooping(true)} />
    {looping && <Flipbook slides={slides} look="calm" loop slideMs={12000} label={t('Our family’s year')} onClose={() => setLooping(false)} />}
  </>
  return <>
    <Flipbook slides={slides} look="bold" slideMs={6000} label={member ? t('{name}’s year', { name: member.name }) : t('Our family’s year')} onClose={close} onShare={() => setSharing(true)} />
    {sharing && <ShareSheet w={w} onClose={() => setSharing(false)} />}
  </>
}

// ---------- the flipbook ----------

function Lead({ slide, size }: { slide: Slide; size: 'big' | 'small' }) {
  const l = slide.lead
  if ('mark' in l) return <BrandMark className={`wrapped-mark wrapped-mark-${size}`} />
  if ('member' in l) return <span className="wrapped-emoji" aria-hidden="true">{l.member.avatar || l.member.name[0]}</span>
  return <span className="wrapped-emoji" aria-hidden="true">{l.emoji}</span>
}

function SlideBody({ slide, children }: { slide: Slide; children?: ReactNode }) {
  const max = Math.max(1, ...(slide.bars ?? []).map(b => b.count))
  const x = slide.extra
  return <>
    <Lead slide={slide} size="big" />
    <p className="wrapped-kicker">{slide.kicker}</p>
    <p className={`wrapped-big ${slide.word ? 'word' : ''} ${slide.word && slide.big.length > LONG ? 'long' : ''}`} data-count={slide.count} title={slide.word ? slide.big : undefined}>{slide.big}</p>
    <p className="wrapped-unit">{slide.unit}</p>
    {slide.line && <p className="wrapped-line">{slide.line}</p>}
    {slide.bars && <ul className="wrapped-bars">{slide.bars.map(b => <li key={b.key}>
      <span aria-hidden="true">{b.avatar}</span><span>{b.label}</span><span data-count={b.count}>{b.count.toLocaleString()}</span>
      <i className="wrapped-bar" style={{ width: `${(b.count / max) * 100}%` }} aria-hidden="true" />
    </li>)}</ul>}
    {x?.kind === 'days' && <div className="wrapped-days" aria-hidden="true">{Array.from({ length: 42 }, (_, i) => <i key={i} className={i < x.lit ? '' : 'off'} />)}</div>}
    {x?.kind === 'shelf' && <div className="wrapped-shelf" aria-hidden="true">{x.colors.map((c, i) => <i key={i} style={{ background: c, height: 26 + ((i * 37) % 17) }} />)}</div>}
    {x?.kind === 'months' && <div className="wrapped-months" aria-hidden="true">{x.values.map((v, i) => <i key={i} className={i === x.top ? 'top' : ''} data-m={x.labels[i]} style={{ height: `${(v / Math.max(1, x.values[x.top])) * 100}%` }} />)}</div>}
    {x?.kind === 'stack' && <ol className="wrapped-stack">{x.items.map(d => <li key={d.label}><span>{d.label}</span><span>{d.count}</span></li>)}</ol>}
    {x?.kind === 'summary' && <div className="wrapped-summary">{x.stats.map(s => <div key={s.label}><b className={s.value.length > 12 ? 'long' : undefined} title={s.value}>{s.value}</b><span>{s.label}</span></div>)}</div>}
    {slide.tag === 'self' && <p className="wrapped-tag">🔒 {t('Only you see this')}</p>}
    {slide.tag === 'grownups' && <p className="wrapped-tag">👤 {t('Grown-ups only')}</p>}
    {children}
  </>
}

/** Counts a number up on a Web Animations clock, so it pauses with everything else. */
function countUp(el: HTMLElement, delay: number, duration: number) {
  const target = Number(el.dataset.count)
  if (!Number.isFinite(target) || target <= 0) return
  const a = el.animate([{ opacity: 1 }, { opacity: 1 }], { duration, delay, fill: 'both' })
  const tick = () => {
    const p = a.effect?.getComputedTiming().progress ?? 1
    el.textContent = Math.round(target * (1 - Math.pow(1 - (p ?? 1), 3))).toLocaleString()
    if (a.playState !== 'finished' && el.isConnected) requestAnimationFrame(tick)
    else el.textContent = target.toLocaleString()
  }
  tick()
}

/** A slide's entrance: the lead pops, the words rise, numbers count up, bars grow, the shelf fills. */
function enter(root: HTMLElement, k: number) {
  const A = (el: Element | null, kf: Keyframe[], delay = 0, dur = 550, easing = EASE) => el?.animate(kf, { duration: dur * k, delay: delay * k, easing, fill: 'backwards' })
  const q = (s: string) => [...root.querySelectorAll<HTMLElement>(s)]
  const up = [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }]
  A(root.querySelector('.wrapped-emoji, .wrapped-mark'), [{ transform: 'scale(0)rotate(-25deg)' }, { transform: 'scale(1.2)rotate(8deg)', offset: 0.6 }, { transform: 'none' }], 100, 750)
  A(root.querySelector('.wrapped-kicker'), up, 250)
  A(root.querySelector('.wrapped-big'), [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], 330, 650, BOUNCE)
  A(root.querySelector('.wrapped-unit'), up, 650); A(root.querySelector('.wrapped-line'), up, 850); A(root.querySelector('.wrapped-tag'), up, 1000)
  const big = root.querySelector<HTMLElement>('.wrapped-big[data-count]')
  if (big) countUp(big, 330 * k, 1400 * k)
  q('.wrapped-bars li').forEach((li, i) => {
    A(li, [{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], 650 + i * 140)
    A(li.querySelector('.wrapped-bar'), [{ transform: 'scaleX(0)' }, { transform: 'none' }], 800 + i * 140, 900)
    const n = li.querySelector<HTMLElement>('[data-count]'); if (n) countUp(n, (800 + i * 140) * k, 900 * k)
  })
  const stack = q('.wrapped-stack li') // the bottom dinner lands first
  stack.forEach((li, i) => A(li, [{ opacity: 0, transform: 'translateY(-360px)rotate(-4deg)' }, { opacity: 1, transform: 'none' }], 700 + (stack.length - 1 - i) * 260, 650, BOUNCE))
  q('.wrapped-shelf i').forEach((b, i) => A(b, [{ transform: 'scaleY(0)' }, { transform: 'none' }], 900 + i * 25, 320, BOUNCE))
  q('.wrapped-days i').forEach((d, i) => A(d, [{ transform: 'scale(0)' }, { transform: 'none' }], 800 + i * 28, 300, BOUNCE))
  q('.wrapped-months i').forEach((m, i) => A(m, [{ transform: 'scaleY(0)' }, { transform: 'none' }], 800 + i * 70, 600, BOUNCE))
  q('.wrapped-summary div').forEach((c, i) => A(c, [{ opacity: 0, transform: 'perspective(700px)rotateX(-90deg)' }, { opacity: 1, transform: 'none' }], 600 + i * 180, 650, BOUNCE))
}

export function Flipbook({ slides, look, loop = false, slideMs, label, onClose, onShare }: {
  slides: Slide[]; look: 'bold' | 'calm'; loop?: boolean; slideMs: number; label: string; onClose: () => void; onShare?: () => void
}) {
  const [i, setI] = useState(0)
  const [prev, setPrev] = useState<{ i: number; dir: number } | null>(null)
  const [paused, setPaused] = useState(false)
  const [run, setRun] = useState(0) // Watch again
  const root = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const bars = useRef<(HTMLElement | null)[]>([])
  const held = useRef<Animation[]>([])
  const press = useRef<{ dir: number; held: boolean; timer: number } | null>(null)
  const still = useMemo(motionStill, [])
  const last = i === slides.length - 1

  const go = (to: number, dir: number) => {
    if (to < 0 || to >= slides.length || to === i) return
    setPrev({ i, dir }); setI(to)
  }
  const pause = (on: boolean) => {
    const el = root.current
    if (!el) return
    if (on) { held.current = el.getAnimations({ subtree: true }).filter(a => a.playState === 'running'); held.current.forEach(a => a.pause()) }
    else { held.current.forEach(a => a.playState === 'paused' && a.play()); held.current = [] }
    setPaused(on)
  }

  // The progress bar is an animation too: when it ends, the next slide (the summary waits).
  useEffect(() => {
    const bar = bars.current[i]
    if (!bar) return
    const a = bar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: slideMs, fill: 'forwards' })
    a.onfinish = () => { if (!last) go(i + 1, 1); else if (loop) go(0, 1) }
    if (paused) { a.pause(); held.current.push(a) }
    return () => a.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, run])

  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    const k = look === 'calm' ? 1.6 : 1
    // In: a fade (still), a slow rise (calm, the wall's loop) or a circle opening from the side tapped.
    const x = (prev?.dir ?? 1) > 0 ? '88%' : '12%'
    const a = still ? el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: loop ? 900 : 400 })
      : look === 'calm' ? el.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 1600, easing: EASE })
      : el.animate([{ clipPath: 'circle(0%' + ' at ' + x + ' 55%)' }, { clipPath: 'circle(150%' + ' at ' + x + ' 55%)' }], { duration: 700, easing: EASE })
    a.onfinish = () => setPrev(null)
    if (!still) enter(el, k)
    if (paused) pause(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, run])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('.sheet-backdrop')) return // the share sheet has its own keys
      if (e.key === 'ArrowRight') go(i + 1, 1)
      else if (e.key === 'ArrowLeft') go(i - 1, -1)
      else if (e.key === ' ' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); pause(!paused) }
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const down = (dir: number) => { press.current = { dir, held: false, timer: window.setTimeout(() => { if (press.current) { press.current.held = true; pause(true) } }, 220) } }
  const up = () => {
    const p = press.current
    press.current = null
    if (!p) return
    clearTimeout(p.timer)
    if (p.held) pause(false)
    else go(i + p.dir, p.dir)
  }
  const slide = slides[i]
  const style = (n: number) => look === 'bold' ? { '--wg1': GRADIENTS[n % GRADIENTS.length][0], '--wg2': GRADIENTS[n % GRADIENTS.length][1], '--wg3': GRADIENTS[n % GRADIENTS.length][2] } as CSSProperties : undefined
  const layerOf = (n: number, ref?: Ref<HTMLDivElement>, extra?: ReactNode) =>
    <div key={`${n}:${run}`} ref={ref} className="wrapped-layer" style={style(n)} aria-hidden={ref ? undefined : true}>
      {look === 'bold' && <><i className="wrapped-blob" /><i className="wrapped-blob b" /></>}
      <section className="wrapped-slide">
        <div className="wrapped-panel"><SlideBody slide={slides[n]}>{extra}</SlideBody></div>
      </section>
    </div>

  return createPortal(
    <div ref={root} className={`wrapped wrapped-${look} ${loop ? 'wrapped-loop' : ''} ${still ? 'wrapped-still' : ''}`} role="dialog" aria-modal="true" aria-roledescription={t('story')} aria-label={label}>
      <div className="wrapped-layers">
        {prev && prev.i !== i && layerOf(prev.i)}
        {layerOf(i, layer, slide.key === 'outro' && !loop && <div className="wrapped-actions">
          {onShare && <button type="button" className="wrapped-btn primary" onClick={onShare}>{t('Share image')}</button>}
          <button type="button" className="wrapped-btn" onClick={() => { setPrev(null); setI(0); setRun(r => r + 1) }}>{t('Watch again')}</button>
        </div>)}
        {slide.confetti && !still && look === 'bold' && <span key={`c${i}:${run}`} className="wrapped-confetti"><Confetti count={40} /></span>}
      </div>
      <div className="wrapped-chrome">
        <div className="wrapped-progress" aria-hidden="true">{slides.map((s, n) => <i key={s.key} className={n < i ? 'done' : ''}><b ref={el => { bars.current[n] = el }} /></i>)}</div>
        <div className="wrapped-top">
          <BrandMark className="wrapped-mark wrapped-mark-small" />
          <span className="wrapped-who">{label}</span>
          <button type="button" className="wrapped-icon" onClick={() => pause(!paused)} aria-label={paused ? t('Play') : t('Pause')}>{paused ? '▶' : '❚❚'}</button>
          <button type="button" className="wrapped-icon" onClick={onClose} aria-label={t('Close')}>✕</button>
        </div>
      </div>
      {!loop && <div className="wrapped-nav">
        <button type="button" aria-label={t('Back')} onPointerDown={() => down(-1)} onPointerUp={up} onPointerLeave={() => press.current?.held && up()} onClick={e => e.detail === 0 && go(i - 1, -1)} />
        <button type="button" aria-label={t('Next')} onPointerDown={() => down(1)} onPointerUp={up} onPointerLeave={() => press.current?.held && up()} onClick={e => e.detail === 0 && go(i + 1, 1)} />
      </div>}
      {paused && <p className="wrapped-paused" role="status">❚❚ {t('Paused')}</p>}
      <p className="sr-only" aria-live="polite">{t('{n} of {total}: {title}', { n: i + 1, total: slides.length, title: `${slide.kicker}, ${slide.big} ${slide.unit}` })}</p>
    </div>,
    document.body,
  )
}

// ---------- the wall ----------

function WallWrapped({ w, slides, onPlay }: { w: Wrapped; slides: Slide[]; onPlay: () => void }) {
  const tiles = slides.filter(s => s.key !== 'intro' && s.key !== 'outro')
  const link = new URL('#/wrapped?year=' + w.year, location.href).href
  return <div className="wrapped-wall">
    <header className="wrapped-wall-head board-card">
      <BrandMark className="wrapped-mark wrapped-mark-big" />
      <div>
        <p className="wrapped-kicker">{t('Kinwall Wrapped')}</p>
        <h2 className="wrapped-big">{w.year}</h2>
        <p className="wrapped-unit">{t('Our family’s year')}</p>
        <button type="button" className="btn btn-primary wrapped-play" onClick={onPlay}>▶ {t('Play the year')}</button>
      </div>
      <figure className="wrapped-qr">
        <QrCode value={link} size={132} />
        <figcaption>{t('Scan to watch and share it on your phone.')}</figcaption>
      </figure>
    </header>
    <div className="wrapped-tiles">{tiles.map(s => <section key={s.key} className="board-card wrapped-tile"><SlideBody slide={{ ...s, extra: s.extra?.kind === 'shelf' || s.extra?.kind === 'days' ? undefined : s.extra, bars: s.bars?.slice(0, 4) }} /></section>)}</div>
  </div>
}

// ---------- share image ----------

function ShareSheet({ w, onClose }: { w: Wrapped; onClose: () => void }) {
  const { members, parentDevice } = useApp()
  const [format, setFormat] = useState<ShareFormat>('story')
  const [showName, setShowName] = useState(false)
  const [busy, setBusy] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const member = w.memberId ? members.find(m => m.id === w.memberId) : undefined
  // A kid's name goes on the image only when a grown-up turns it on; never pets or places.
  const title = member ? (showName ? t('{name}’s {year}', { name: member.name, year: w.year }) : t('My {year}', { year: w.year })) : t('Our {year}', { year: w.year })
  const card = { title, kicker: t('Kinwall Wrapped'), subtitle: member ? t('Here’s what my year looked like.') : t('Chores, dinners, books and more.'), avatar: member ? member.avatar || '⭐' : null, stats: summaryStats(w), footer: t('Made with Kinwall') }
  useEffect(() => { if (canvas.current) drawShareCard(canvas.current, format, card) })
  const file = async () => new File([await canvasBlob(canvas.current!)], 'kinwall-wrapped-' + w.year + '.png', { type: 'image/png' })
  const canShareFiles = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'x.png', { type: 'image/png' })] })
  const share = async () => {
    setBusy(true)
    try { await navigator.share({ files: [await file()], title }) } catch { /* closed the share sheet */ } finally { setBusy(false) }
  }
  const save = async () => {
    const url = URL.createObjectURL(await file())
    const a = document.createElement('a')
    a.href = url; a.download = 'kinwall-wrapped-' + w.year + '.png'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <Sheet title={t('Share image')} onClose={onClose} className="wrapped-share"
    actions={<>
      {canShareFiles && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void share()}>{t('Share…')}</button>}
      <button type="button" className={`btn ${canShareFiles ? 'btn-secondary' : 'btn-primary'}`} onClick={() => void save()}>{t('Save image')}</button>
    </>}>
    <canvas ref={canvas} className={`wrapped-share-preview ${format}`} role="img" aria-label={t('{title}: {stats}', { title, stats: card.stats.map(s => `${s.value} ${s.label}`).join(', ') })} />
    <Segmented label={t('Size')} value={format} onChange={setFormat} options={[{ key: 'story', label: t('Story') }, { key: 'square', label: t('Square') }]} />
    {member && parentDevice && <Switch checked={showName} onChange={() => setShowName(v => !v)} label={t('Show first name')} hint={t('Off unless a grown-up turns it on.')} />}
    <p className="settings-row-sub">{t('Never on the image: pets’ names, places, check-ins, health or money.')}</p>
  </Sheet>
}
