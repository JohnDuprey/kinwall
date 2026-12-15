// Holiday countdown (server routes/countdown.ts): types, the unwrapping steps and a starter calendar.
export type WrapStyle = 'stripes' | 'snow' | 'stars' | 'plaid'
export type StyleOrder = 'rotate' | 'random'
export type CountdownDayInput = { kind: 'points' | 'gift'; points?: number; title?: string | null; imageUrl?: string | null; message?: string | null }
export type CountdownDay = { day: number; date: string | null; kind: 'points' | 'gift'; points: number; title: string | null; imageUrl: string | null; message: string | null; style: WrapStyle }
export type CountdownGate = { needsOk: boolean; afterChores: boolean; opensAt: string | null }
export type CountdownLock = { kind: 'time' | 'chores' | 'ok'; opensAt: string | null; choresLeft: number; asked: boolean }
export type Countdown = { title: string; start: string | null; styles: WrapStyle[]; styleOrder: StyleOrder; days: CountdownDay[]; today: string; opens: { memberId: string; day: number }[]; gate: CountdownGate; asks: { memberId: string; asked: boolean; approved: boolean }[] }
/** days: every day from the first one on, with whether this kid has opened it, can open it now, or not (yet). */
export type CountdownWaiting = { title: string; waiting: { day: number; date: string; style: WrapStyle }[]; days: { day: number; date: string; style: WrapStyle; state: 'opened' | 'waiting' | 'later' }[]; lock: CountdownLock | null }
export type HolidayShop = { open: boolean; title: string; until: string | null; style: WrapStyle }
export type CountdownOpened = { day: number; date: string; kind: 'points' | 'gift'; points: number; title: string | null; message: string | null; image: string | null; awarded: number; balance: number }

/** Taps to unwrap: the bow, the ribbon one way, the ribbon the other way, then the paper. */
export const UNWRAP_TAPS = 4

/** 24 days for a new countdown: mostly small, a few bigger, two big ones near the end, three gifts
 * for the family to name. 700 points in all. */
export function starterDays(): CountdownDayInput[] {
  const big = new Set([18, 23]), bigger = new Set([5, 10, 14, 20]), gifts = new Set([8, 16, 24])
  return Array.from({ length: 24 }, (_, i) => {
    const n = i + 1
    if (gifts.has(n)) return { kind: 'gift', title: '' }
    return { kind: 'points', points: big.has(n) ? 100 : bigger.has(n) ? 50 : 20 }
  })
}

/** The first day for a new countdown: December 1st this year (next year once December 24 has passed). */
export function defaultStart(today: string): string {
  const year = Number(today.slice(0, 4))
  return today > `${year}-12-24` ? `${year + 1}-12-01` : `${year}-12-01`
}

// The present's front paper (GiftArt.tsx), torn down the middle with a zigzag: [x, y, width, height, corner, zigzag step].
const BODY = [46, 118, 130, 112, 2, 12] as const, LID = [38, 96, 138, 28, 2, 9] as const
function zigzag(x0: number, x1: number, y0: number, y1: number, step: number): [number, number][] {
  const pts: [number, number][] = []
  let i = 0
  for (let y = y0; y < y1; y += step, i++) pts.push([i % 2 ? x1 : x0, y])
  pts.push([i % 2 ? x1 : x0, y1])
  return pts
}
function paperHalf(left: boolean, [x, y, w, h, r, step]: readonly number[]): string {
  const z = zigzag(x + w / 2, x + w / 2 - 6, y, y + h, step)
  const along = (pts: [number, number][]) => pts.map(p => `L${p[0]} ${p[1]}`).join(' ')
  if (left) return `M${x + r} ${y} L${z[0][0]} ${y} ${along(z)} L${x + r} ${y + h} Q${x} ${y + h} ${x} ${y + h - r} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} Z`
  return `M${z[0][0]} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} ${along(z.slice().reverse())} Z`
}
/** The front's torn pieces: body left and right, lid left and right. */
export const PAPER = { bl: paperHalf(true, BODY), br: paperHalf(false, BODY), ll: paperHalf(true, LID), lr: paperHalf(false, LID) }
/** Light rays behind the opened box, 12 wedges around (125, 100). */
export const RAYS = Array.from({ length: 12 }, (_, i) => {
  const a = (i * 30 * Math.PI) / 180, R = 125, pt = (t: number) => `${(125 + R * Math.cos(t)).toFixed(1)} ${(100 + R * Math.sin(t)).toFixed(1)}`
  return `M125 100 L${pt(a - 0.09)} L${pt(a + 0.18)} Z`
})
/** A five-pointed star centered on (x, y). */
export function starPath(x: number, y: number, r: number): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r
    return `${(x + rr * Math.cos(a)).toFixed(2)} ${(y + rr * Math.sin(a)).toFixed(2)}`
  })
  return `M${pts.join(' L')} Z`
}

export const WRAP_STYLES: WrapStyle[] = ['stripes', 'snow', 'stars', 'plaid']
/** Each day's paper, as the server works it out (routes/countdown.ts dayStyles): the demo uses it. */
export function dayStyles(styles: readonly WrapStyle[], order: StyleOrder, start: string | null, count: number): WrapStyle[] {
  const out: WrapStyle[] = []
  let seed = [...(start ?? '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)
  for (let i = 0; i < count; i++) {
    if (order === 'rotate' || styles.length < 2) { out.push(styles[i % styles.length]); continue }
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    let pick = styles[(seed >>> 8) % styles.length]
    if (pick === out[i - 1]) pick = styles[(styles.indexOf(pick) + 1) % styles.length]
    out.push(pick)
  }
  return out
}
