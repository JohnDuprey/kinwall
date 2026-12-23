import { useMemo } from 'react'

const CONFETTI_COLORS = ['#FF9E7A', '#FFD166', '#7ED9A6', '#7AB8FF', '#B39DFF', '#FF8FA3']

/** A burst of confetti: `count` pieces (14 for a small one, more for Kinwall Wrapped's). */
export function Confetti({ count = 14 }: { count?: number }) {
  const spread = count > 14 ? 2.6 : 1
  const pieces = useMemo(() => Array.from({ length: count }, () => ({
    dx: (Math.random() - 0.5) * 160 * spread,
    dy: (Math.random() - 0.8) * 140 * spread,
    rot: Math.random() * 360,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    delay: Math.random() * 60,
  })), [count, spread])
  return (
    <span className="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <span key={i} className="confetti-piece" style={{
          ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, ['--rot' as string]: `${p.rot}deg`,
          background: p.color, animationDelay: `${p.delay}ms`,
        }} />
      ))}
    </span>
  )
}

