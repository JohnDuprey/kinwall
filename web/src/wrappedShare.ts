// Kinwall Wrapped's share image, drawn in the browser on a canvas (nothing is uploaded): a story
// (1080×1920) or square (1080×1080) card in the Bold look, with the Kinwall mark. Only what
// summaryStats gives (no money, check-ins or places); a kid's name only when a grown-up turns it on.
import { BRACES, HEADS } from './Brand.tsx'
import { shareBlock, shareLines, type Stat } from './wrapped.ts'

export type ShareFormat = 'story' | 'square'
export const SHARE_SIZE: Record<ShareFormat, [number, number]> = { story: [1080, 1920], square: [1080, 1080] }
/** The app's own typeface (the family may have picked one), as a canvas font. */
const font = (weight: number, px: number) => weight + ' ' + px + 'px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif')

/** The mark, white, `w` wide with its top left at x, y (Brand.tsx's paths, viewBox 190 540 840 494). */
function mark(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const k = w / 840
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(k, k)
  ctx.translate(-190, -540)
  ctx.fillStyle = '#fff'
  ctx.save()
  ctx.translate(0, 1600)
  ctx.scale(0.1, -0.1)
  for (const d of BRACES) ctx.fill(new Path2D(d))
  ctx.restore()
  for (const [cx, cy] of HEADS) { ctx.beginPath(); ctx.arc(cx, cy, 41.6, 0, Math.PI * 2); ctx.fill() }
  ctx.restore()
}

/** Shrinks the font until `text` fits `max` wide. */
function fit(ctx: CanvasRenderingContext2D, text: string, size: number, max: number, weight = 900) {
  let s = size
  do { ctx.font = font(weight, s); s -= 4 } while (ctx.measureText(text).width > max && s > 20)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export type ShareCard = { title: string; subtitle?: string; kicker: string; avatar: string | null; stats: Stat[]; footer: string }

export function drawShareCard(canvas: HTMLCanvasElement, format: ShareFormat, card: ShareCard) {
  const [W, H] = SHARE_SIZE[format]
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, W * 0.6, H)
  g.addColorStop(0, '#5B2EFF'); g.addColorStop(0.6, '#B620E0'); g.addColorStop(1, '#FF4D8D')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = 'rgba(255,255,255,0.12)'
  ctx.beginPath(); ctx.arc(W * 0.95, H * 0.3, W * 0.42, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(-W * 0.1, H * 0.95, W * 0.36, 0, Math.PI * 2); ctx.fill()

  const story = format === 'story'
  const pad = story ? 96 : 72
  let y = story ? 140 : 72
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#fff'
  if (card.avatar) {
    ctx.font = font(400, story ? 200 : 130)
    ctx.fillText(card.avatar, pad, y)
    y += story ? 250 : 160
  } else {
    mark(ctx, pad, y, story ? 300 : 200)
    y += story ? 210 : 140
  }
  ctx.font = font(800, story ? 40 : 32)
  ctx.fillText(card.kicker.toUpperCase(), pad, y + 30)
  y += story ? 96 : 76
  fit(ctx, card.title, story ? 150 : 104, W - pad * 2)
  ctx.fillText(card.title, pad, y)
  y += story ? 170 : 116
  if (story && card.subtitle) { fit(ctx, card.subtitle, 52, W - pad * 2, 700); ctx.fillText(card.subtitle, pad, y) }

  const cols = 2
  const gap = story ? 32 : 26
  const cw = (W - pad * 2 - gap) / cols
  const ch = story ? 250 : 170
  const rows = Math.ceil(card.stats.length / cols)
  const footer = story ? 150 : 100
  let top = H - footer - rows * ch - (rows - 1) * gap
  card.stats.forEach((s, i) => {
    const x = pad + (i % cols) * (cw + gap)
    const yy = top + Math.floor(i / cols) * (ch + gap)
    ctx.fillStyle = 'rgba(255,255,255,0.18)'
    roundRect(ctx, x, yy, cw, ch, story ? 40 : 30)
    ctx.fill()
    ctx.fillStyle = '#fff'
    // A number on one big line; a long name (a dinner) on up to two smaller ones.
    const measure = (text: string, px: number) => { ctx.font = font(900, px); return ctx.measureText(text).width }
    let v = shareLines(measure, s.value, story ? 96 : 68, cw - 64, 1)
    if (measure(v.lines[0], v.size) > cw - 64 || v.size < (story ? 72 : 52)) v = shareBlock(measure, s.value, story ? 52 : 36, cw - 64, ch - (story ? 134 : 90)) // down to just above the label
    ctx.font = font(900, v.size)
    v.lines.forEach((line, k) => ctx.fillText(line, x + 32, yy + (story ? 44 : 28) + k * v.size * 1.1))
    fit(ctx, s.label, story ? 40 : 30, cw - 64, 700)
    ctx.fillText(s.label, x + 32, yy + ch - (story ? 84 : 58))
  })
  top = H - footer + (story ? 50 : 30)
  mark(ctx, pad, top, story ? 90 : 70)
  ctx.font = font(800, story ? 40 : 32)
  ctx.fillText(card.footer, pad + (story ? 112 : 86), top + (story ? 8 : 6))
}

export const canvasBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'))
