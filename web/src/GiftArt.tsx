// The holiday countdown's present (CountdownGift.tsx, the countdown setup's paper previews): a box
// drawn three-quarter on, in the kid's color (--m). The front, side and top faces each carry the
// paper, the side and top through a skew so the pattern turns the corner with them. Two ribbons cross
// on the lid: one down the front (.cd-rib-v), one down the side (.cd-rib-h). Underneath is a plain
// box whose lid pops when the paper's gone. Class names are what styles.css animates per tap.
import { useId, type RefObject } from 'react'
import { PAPER, RAYS, starPath, type WrapStyle } from './countdown.ts'

// A small 3D model on a 260 × 260 grid (framed a little tighter so the box fills the button): x
// right, y down, z away, drawn at (46 + x + z, y − z/2). The box is 130 wide and 28 deep (shallow,
// so the bow at the middle of the lid sits close over the front ribbon), y 118 to 230. The lid is 4
// bigger all round (x −4 to 134, z −4 to 32), y 94 to 122, so its front stands 4 proud of the box
// and its side starts at the same X as the box's but runs further back. A ribbon true to the model
// would step sideways at the lip, which reads as a mistake, so each one sits 2 off on the lid and 2
// the other way on the box and runs straight down: front x 53 to 73 on the box, 57 to 77 on the lid;
// side z 12 to 20 on the box, 8 to 16 on the lid.
const SIDE = (x: number, y: number) => `matrix(1 -0.5 0 1 ${x} ${y})` // u along z, v along y
const TOP = 'matrix(1 0 2 -1 38 96)' // the lid top: u along x from −4, v = (z + 4) / 2
const DEEP = 18 // the lid top's v depth (36 of z)
const KRAFT = { front: '#e8cc98', side: '#cfab70', lidFront: '#f1d9a8', lidSide: '#d9b77e', lidTop: '#f8e5bd', tape: '#d6b77f', edge: '#a9864f' }

/** The wrapping paper's repeating tile, on the kid's color (also the holiday shop's banner, Rewards.tsx). */
export function Paper({ id, wrap }: { id: string; wrap: WrapStyle }) {
  if (wrap === 'snow') {
    const flake = (x: number, y: number, r: number) => [0, 60, 120].map(a => {
      const dx = r * Math.cos((a * Math.PI) / 180), dy = r * Math.sin((a * Math.PI) / 180)
      const tip = (s: number) => `M${x + s * dx * 0.62 - dy * 0.22} ${y + s * dy * 0.62 + dx * 0.22} L${x + s * dx * 0.82} ${y + s * dy * 0.82} L${x + s * dx * 0.62 + dy * 0.22} ${y + s * dy * 0.62 - dx * 0.22}`
      return `M${x - dx} ${y - dy} L${x + dx} ${y + dy} ${tip(1)} ${tip(-1)}`
    }).join(' ')
    return (
      <pattern id={id} width="40" height="40" patternUnits="userSpaceOnUse">
        <rect className="cd-paper-base" width="40" height="40" />
        <path className="cd-snow" d={`${flake(11, 11, 7.5)} ${flake(31, 30, 5)}`} />
        <circle className="cd-dot" cx="31" cy="9" r="1.5" /><circle className="cd-dot" cx="9" cy="32" r="1.5" />
      </pattern>
    )
  }
  if (wrap === 'stars') return (
    <pattern id={id} width="36" height="36" patternUnits="userSpaceOnUse" patternTransform="rotate(12)">
      <rect className="cd-paper-base" width="36" height="36" />
      <path className="cd-star" d={`${starPath(10, 10, 6.5)} ${starPath(27, 26, 4.5)}`} />
      <circle className="cd-dot" cx="27" cy="8" r="1.5" /><circle className="cd-dot" cx="8" cy="28" r="1.2" />
    </pattern>
  )
  if (wrap === 'plaid') return (
    <pattern id={id} width="36" height="36" patternUnits="userSpaceOnUse">
      <rect className="cd-paper-base" width="36" height="36" />
      <rect className="cd-plaid" x="4" width="12" height="36" /><rect className="cd-plaid" y="4" width="36" height="12" />
      <rect className="cd-plaid-line" x="23" width="2" height="36" /><rect className="cd-plaid-line" y="23" width="36" height="2" />
    </pattern>
  )
  return (
    <pattern id={id} width="30" height="30" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <rect className="cd-paper-base" width="30" height="30" />
      <rect className="cd-stripe" width="9" height="30" />
      <circle className="cd-dot" cx="21" cy="8" r="2.2" />
      <circle className="cd-dot" cx="21" cy="23" r="2.2" />
    </pattern>
  )
}

/** The present. Its ids are its own, so several can share a page. */
export function Present({ wobble, wrap }: { wobble?: RefObject<SVGGElement | null>; wrap: WrapStyle }) {
  const p = `cdg${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const ref = (name: string) => `url(#${p}-${name})` // an SVG paint server of this present's own
  const paper = ref('paper')
  // A face of paper: the pattern, its light or shadow, and its outline.
  const face = (shape: 'rect' | 'path', attrs: Record<string, string | number>, light: string) => {
    const Shape = shape
    return <><Shape {...attrs} fill={paper} /><Shape {...attrs} fill={light} /><Shape {...attrs} className="cd-paper-edge" /></>
  }
  const satin = (id: string, x2: number, y2: number) => (
    <linearGradient id={`${p}-${id}`} x1="0" y1="0" x2={x2} y2={y2}>
      {['#c97d0e', '#ffcf45', '#fff4c2', '#ffcf45', '#c97d0e'].map((c, i) => <stop key={i} offset={[0, 0.3, 0.5, 0.7, 1][i]} stopColor={c} />)}
    </linearGradient>
  )
  return (
    <svg viewBox="6 22 238 238" aria-hidden="true">
      <defs>
        <Paper id={`${p}-paper`} wrap={wrap} />
        <linearGradient id={`${p}-front`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".12" />
        </linearGradient>
        <linearGradient id={`${p}-under`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".28" /><stop offset="1" stopColor="#000" stopOpacity="0" />
        </linearGradient>
        {satin('satin-v', 1, 0)}
        {satin('satin-h', 0, 1)}
        <linearGradient id={`${p}-gold`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1a8" /><stop offset=".45" stopColor="#ffc531" /><stop offset="1" stopColor="#d07f0c" />
        </linearGradient>
        <radialGradient id={`${p}-floor`}><stop offset="0" stopColor="#000" stopOpacity=".3" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${p}-glow`}><stop offset="0" stopColor="#fff6c8" stopOpacity=".95" /><stop offset="1" stopColor="#ffd65c" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="128" cy="232" rx="96" ry="14" fill={ref('floor')} />
      <g className="cd-rays">{RAYS.map((d, i) => <path key={i} d={d} />)}</g>
      <ellipse className="cd-glow" cx="125" cy="96" rx="112" ry="72" fill={ref('glow')} />
      <g className="cd-wobble" ref={wobble}>
        {/* The plain box inside. */}
        <g className="cd-inner-g">
          <g transform={SIDE(176, 118)}><rect width="28" height="112" fill={KRAFT.side} stroke={KRAFT.edge} strokeWidth="1.6" strokeLinejoin="round" /></g>
          <rect x="46" y="118" width="130" height="112" fill={KRAFT.front} stroke={KRAFT.edge} strokeWidth="1.6" strokeLinejoin="round" />
          <rect x="99" y="118" width="20" height="112" fill={KRAFT.tape} />
          <g className="cd-inner-lid-g">
            <g transform={SIDE(176, 96)}><rect width="36" height="28" fill={KRAFT.lidSide} stroke={KRAFT.edge} strokeWidth="1.6" strokeLinejoin="round" /></g>
            <g transform={TOP}><rect width="138" height={DEEP} fill={KRAFT.lidTop} stroke={KRAFT.edge} strokeWidth="1.6" strokeLinejoin="round" /><rect x="61" width="20" height={DEEP} fill={KRAFT.tape} /></g>
            <rect x="38" y="96" width="138" height="28" fill={KRAFT.lidFront} stroke={KRAFT.edge} strokeWidth="1.6" strokeLinejoin="round" />
            <rect x="99" y="96" width="20" height="28" fill={KRAFT.tape} />
          </g>
        </g>
        {/* The paper: side, top, then the front torn in two (covered whole until the tear). */}
        <g className="cd-tear cd-tear-side">
          <g transform={SIDE(176, 118)}>{face('rect', { width: 28, height: 112 }, 'rgba(0,0,0,.24)')}<rect y="4" width="28" height="12" fill={ref('under')} /></g>
          <g transform={SIDE(176, 96)}>{face('rect', { width: 36, height: 28 }, 'rgba(0,0,0,.2)')}</g>
        </g>
        <g className="cd-tear cd-tear-top"><g transform={TOP}>{face('rect', { width: 138, height: DEEP }, 'rgba(255,255,255,.2)')}</g></g>
        <g className="cd-tear cd-tear-l">{face('path', { d: PAPER.bl }, ref('front'))}{face('path', { d: PAPER.ll }, ref('front'))}</g>
        <g className="cd-tear cd-tear-r">{face('path', { d: PAPER.br }, ref('front'))}{face('path', { d: PAPER.lr }, ref('front'))}</g>
        <g className="cd-cover">
          {face('rect', { x: 46, y: 118, width: 130, height: 112 }, ref('front'))}
          <rect x="46" y="122" width="130" height="14" fill={ref('under')} />
          {face('rect', { x: 38, y: 96, width: 138, height: 28 }, ref('front'))}
          <path className="cd-glint" d="M47 101.5 H76 M56 142 V170 M56 178 V184" />
        </g>
        {/* Ribbon down the middle of the side and across the lid. */}
        <g className="cd-rib-h">
          <g transform={SIDE(176, 118)}><rect className="cd-gold-edge" x="12" width="8" height="112" fill={ref('satin-v')} /></g>
          <g transform={SIDE(176, 96)}><rect className="cd-gold-edge" x="12" width="8" height="28" fill={ref('satin-v')} /></g>
          <g transform={TOP}><rect className="cd-gold-edge" y="6" width="138" height="4" fill={ref('satin-h')} /></g>
        </g>
        {/* Ribbon down the front and over the lid, front to back. */}
        <g className="cd-rib-v">
          <g transform={TOP}><rect className="cd-gold-edge" x="61" width="20" height={DEEP} fill={ref('satin-v')} /></g>
          <rect className="cd-gold-edge" x="99" y="96" width="20" height="28" fill={ref('satin-v')} />
          <rect className="cd-gold-edge" x="99" y="124" width="20" height="106" fill={ref('satin-v')} />
          <rect x="99" y="124" width="20" height="8" fill={ref('under')} />
        </g>
        {/* The bow, where the ribbons cross on the lid. */}
        <g className="cd-bow">
          <g transform="translate(125 88) scale(1.28)">
            {[1, -1].map(s => (
              <g key={s} transform={`scale(${s} 1)`}>
                <path className="cd-gold-edge" d="M-3 4 C-8 18 -14 30 -24 42 L-15 40 L-12 50 C-4 34 0 18 4 6 Z" fill={ref('gold')} />
                <path className="cd-gold-edge" d="M0 0 C-12 -28 -50 -34 -48 -11 C-47 5 -22 9 0 0 Z" fill={ref('gold')} />
                <path d="M-3 -2 C-13 -19 -36 -22 -37 -11 C-37 -3 -19 1 -3 -2 Z" fill="#b8700a" opacity=".38" />
                <path className="cd-bow-shine" d="M-41 -18 C-35 -26 -24 -25 -16 -18" />
              </g>
            ))}
            <rect className="cd-gold-edge" x="-10" y="-9" width="20" height="18" rx="7" fill={ref('gold')} />
            <path className="cd-bow-shine" d="M-5 -4 H3" />
          </g>
        </g>
      </g>
      <path className="cd-spark" d="M26 70 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 Z" />
      <path className="cd-spark" d="M232 40 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 Z" />
      <path className="cd-spark" d="M238 168 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 Z" />
    </svg>
  )
}
