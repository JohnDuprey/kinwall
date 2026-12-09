import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Confetti } from './Confetti.tsx'
import { taskCompleted } from './taskConfetti.ts'
import type { ItemKind } from './listSections.ts'

/** Keep the burst outside rows that disappear or move when checked off. */
export function useTaskConfetti() {
  const [burst, setBurst] = useState<{ id: number; x: number; y: number } | null>(null)
  const sequence = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Capture the control before saving: completion may remove it or advance to the next task.
  const prepare = () => {
    const rect = document.activeElement?.getBoundingClientRect()
    const x = rect && rect.width && rect.width < window.innerWidth ? rect.left + rect.width / 2 : window.innerWidth / 2
    const y = rect && rect.height && rect.height < window.innerHeight ? rect.top + rect.height / 2 : window.innerHeight * 0.4
    return (kind: ItemKind, wasDone: boolean, done: boolean) => {
      if (!taskCompleted(kind, wasDone, done) || document.documentElement.hasAttribute('data-lowstim') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      clearTimeout(timer.current)
      setBurst({ id: ++sequence.current, x, y })
      timer.current = setTimeout(() => setBurst(null), 800)
    }
  }
  const confetti = burst && createPortal(
    <span className="task-confetti" aria-hidden="true" style={{ left: burst.x, top: burst.y }}>
      <Confetti key={burst.id} />
    </span>, document.body,
  )
  return { prepare, confetti }
}
