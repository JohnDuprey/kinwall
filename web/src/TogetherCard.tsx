// Together goal and personal best on Chores (server routes/together.ts). The bar shows only the
// family's total; personal best puts each person beside their own best week, never anyone else.
// Points-free: meeting the goal gives nothing but the reward the family agreed on (and confetti
// once a week on each screen).
import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { Confetti } from './Confetti.tsx'
import { Face } from './Face'
import type { Together } from './types.ts'
import { bestLine, goalLine, goalPercent } from './together.ts'
import { t, tn } from './i18n.ts'

const CHEERED = 'kinwall.togetherCheered' // the week this screen last showed the confetti

export function useTogether(refreshTick: number): Together | null {
  const { settings } = useApp()
  const [together, setTogether] = useState<Together | null>(null)
  const on = settings.features.chores && (settings.togetherGoal?.on || settings.personalBest)
  useEffect(() => {
    if (!on) { setTogether(null); return }
    api.getTogether().then(setTogether, () => setTogether(null))
  }, [on, refreshTick, settings.togetherGoal, settings.personalBest])
  return on ? together : null
}

export function TogetherCard({ refreshTick }: { refreshTick: number }) {
  const { members } = useApp()
  const together = useTogether(refreshTick)
  const [burst, setBurst] = useState(false)
  const g = together?.goal
  useEffect(() => {
    if (!g?.met || !together) return
    try { if (localStorage.getItem(CHEERED) === together.from) return; localStorage.setItem(CHEERED, together.from) } catch { return }
    setBurst(true)
  }, [g?.met, together])
  if (!together || (!g && !together.best?.length)) return null
  const best = (together.best ?? []).flatMap(b => { const m = members.find(x => x.id === b.memberId); return m ? [{ ...b, m }] : [] })
  return (
    <section className="together-card" aria-labelledby="together-title">
      {g && <>
        <div className="together-head">
          <h3 id="together-title">🤝 {t('Together goal')}</h3>
          {g.streak >= 2 && <span className="chip chip-static">{tn(g.streak, '{n} week in a row', '{n} weeks in a row')}</span>}
        </div>
        <div className="together-bar" role="progressbar" aria-valuemin={0} aria-valuemax={g.chores} aria-valuenow={Math.min(g.done, g.chores)}
          aria-label={t('{done} of {goal} chores this week', { done: g.done, goal: g.chores })}>
          <div className="together-fill" style={{ width: `${goalPercent(g)}%` }} />
          {burst && <Confetti count={28} />}
        </div>
        <p className="together-line"><b>{t('{done} of {goal} chores this week', { done: g.done, goal: g.chores })}</b> · {goalLine(g)}</p>
        {g.reward && <p className="together-line">🎁 {t('When we get there: {reward}', { reward: g.reward })}</p>}
      </>}
      {best.length > 0 && <>
        <h3 id={g ? undefined : 'together-title'} className="together-best-title">🌟 {t('Personal best')}</h3>
        <ul className="together-best">
          {best.map(b => (
            <li key={b.memberId}>
              <Face m={b.m} className="member-avatar-sm" aria-hidden="true" />
              <div>
                <div><span className="together-best-name">{b.m.name}</span> {tn(b.thisWeek, '{n} this week', '{n} this week')}</div>
                {bestLine(b) && <div className={b.thisWeek > b.best ? 'together-new' : 'together-dim'}>{bestLine(b)}</div>}
              </div>
            </li>
          ))}
        </ul>
      </>}
    </section>
  )
}
