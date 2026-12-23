// Rewards on a parent's device, for the whole family (#/rewards; a person's own page is
// #/rewards/{id}): the holiday countdown at the top (today's day, who has opened it, what's coming behind a tap,
// and its setup a tap away), reward requests waiting for an OK, then everyone's points and what
// they're saving for. Tapping a person opens their page.
import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { ApprovalQueue } from './Approvals.tsx'
import CountdownEditSheet from './CountdownEdit.tsx'
import { Face } from './Face'
import { Meter } from './Rewards.tsx'
import { EmptyState } from './PageHeading.tsx'
import type { Countdown, CountdownDay } from './countdown.ts'
import type { Member } from './types.ts'
import { formatDate, t, tn } from './i18n.ts'

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
const rewardLabel = (r: { emoji: string | null; title: string }) => (r.emoji ? `${r.emoji} ${r.title}` : r.title)
const asDate = (key: string) => new Date(`${key}T12:00:00`)
const dayValue = (d: CountdownDay) => (d.kind === 'points' ? tn(d.points, '⭐ {n} point', '⭐ {n} points') : d.points ? t('🎁 {gift} + {n} points', { gift: d.title ?? '', n: d.points }) : `🎁 ${d.title ?? ''}`)

export default function RewardsOverview({ onManage }: { onManage: () => void }) {
  const { members, refreshTick, toast } = useApp()
  const kids = members.filter(m => !m.grownUp)
  const people = kids.length ? kids : members
  const [cd, setCd] = useState<Countdown | null>(null)
  const [editing, setEditing] = useState(false)
  const [none, setNone] = useState(false)
  const load = () => { api.getCountdown().then(setCd).catch(() => { /* the card offers the setup anyway */ }) }
  useEffect(load, [refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.getRewards({ archived: true }).then(r => setNone(r.length === 0)).catch(() => {}) }, [refreshTick])

  return (
    <div className="stickers-shop rewards rewards-overview">
      <CountdownCard cd={cd} people={kids} onManage={() => setEditing(true)}
        onApprove={m => api.approveCountdown(m.id).then(() => { toast(t('{name} can open their present', { name: m.name })); load() }).catch(() => toast(t("Couldn't say OK. Try again."), true))} />
      <ApprovalQueue only="rewards" />
      {none && <EmptyState emoji="🎁" actions={<button type="button" className="btn btn-primary" onClick={onManage}>{t('Add a reward')}</button>}>
        {t('No rewards yet. Add a few treats the family’s points can buy.')}
      </EmptyState>}
      <section className="rewards-group" aria-labelledby="rw-people">
        <h3 id="rw-people" className="snap-heading">{t("Everyone's points")}</h3>
        <ul className="rw-people">
          {people.map(m => <PersonCard key={m.id} m={m} />)}
        </ul>
      </section>
      {editing && <CountdownEditSheet onClose={() => { setEditing(false); load() }} />}
    </div>
  )
}

function PersonCard({ m }: { m: Member }) {
  const goal = m.rewardGoal
  return (
    <li>
      <a className="rw-person" href={`#/rewards/${m.id}`} style={{ ['--m' as string]: m.color }}>
        <Face m={m} className="rewards-avatar" aria-hidden="true" />
        <span className="rw-person-text">
          <span className="rw-person-name">{m.name}</span>
          <span className="rw-person-points">{tn(m.balance, '{n} point to spend', '{n} points to spend')}</span>
          {goal
            ? <>
                <span className="snap-meta">{m.balance >= goal.cost ? t('Ready for {reward}!', { reward: rewardLabel(goal) }) : t('Saving for {reward}: {n} to go', { reward: rewardLabel(goal), n: goal.cost - m.balance })}</span>
                <Meter have={m.balance} need={goal.cost} color={m.color} />
              </>
            : <span className="snap-meta">{t('Not saving for anything yet')}</span>}
        </span>
      </a>
    </li>
  )
}

/** The countdown at a glance: off (with a way to set it up), coming, running or just finished. */
function CountdownCard({ cd, people, onManage, onApprove }: { cd: Countdown | null; people: Member[]; onManage: () => void; onApprove: (m: Member) => void }) {
  // What's inside today's and the next days stays hidden until a grown-up taps: a wall with grown-up
  // access shouldn't spoil them for the kids walking by. Leaving Rewards hides them again.
  const [peek, setPeek] = useState(false)
  if (!cd) return null
  const manage = <button type="button" className="btn btn-secondary rw-cd-manage" onClick={onManage}>{cd.start ? t('Change days') : t('Set it up')}</button>
  if (!cd.start || !cd.days.length) return (
    <section className="rw-cd rw-cd-off" aria-label={t('Holiday countdown')}>
      <span className="approve-emoji" aria-hidden="true">🎁</span>
      <span className="rw-cd-text"><strong>{t('Holiday countdown')}</strong><span className="snap-meta">{t('Off · a present for the kids to open each day, with points or a gift inside')}</span></span>
      {manage}
    </section>
  )
  const total = cd.days.length
  const n = daysBetween(cd.start, cd.today) + 1 // today's day number: below 1 before it starts, above total after
  const last = cd.days[total - 1].date!
  const openUntil = asDate(cd.days[total - 1].date!).getTime() + 7 * 86_400_000
  const openable = n < 1 || Date.parse(`${cd.today}T12:00:00`) > openUntil ? 0 : Math.min(n, total)
  const today = n >= 1 && n <= total ? cd.days[n - 1] : null
  const status = n < 1 ? t('Starts {date}', { date: formatDate(asDate(cd.start), { weekday: 'long', month: 'long', day: 'numeric' }) })
    : n > total ? t('Finished {date}', { date: formatDate(asDate(last), { month: 'long', day: 'numeric' }) })
      : t('Day {n} of {total}', { n, total })
  const coming = cd.days.slice(Math.max(0, n), Math.max(0, n) + 3)
  return (
    <section className="rw-cd" aria-labelledby="rw-cd-title">
      <div className="rw-cd-head">
        <span className="approve-emoji" aria-hidden="true">🎁</span>
        <span className="rw-cd-text"><strong id="rw-cd-title">{cd.title}</strong><span className="snap-meta">{status}</span></span>
        {manage}
      </div>
      {(today || coming.length > 0) && (
        <button type="button" className="btn btn-secondary rw-cd-peek" aria-expanded={peek} onClick={() => setPeek(p => !p)}>
          {peek ? t("🙈 Hide what's coming") : t("👀 Show what's coming")}
        </button>
      )}
      {peek && today && (
        <p className="rw-cd-today">
          <span className="rw-cd-label">{t('Today')}</span> {dayValue(today)}
          {today.message && <span className="rw-cd-msg">💬 {today.message}</span>}
        </p>
      )}
      {openable > 0 && people.length > 0 && (
        <ul className="rw-cd-people" aria-label={t('Who has opened theirs')}>
          {people.map(m => {
            const opened = new Set(cd.opens.filter(o => o.memberId === m.id).map(o => o.day))
            const waiting = Array.from({ length: openable }, (_, i) => i + 1).filter(d => !opened.has(d)).length
            const doneToday = today ? opened.has(n) : waiting === 0
            const ask = cd.asks.find(a => a.memberId === m.id)
            const needsOk = cd.gate.needsOk && waiting > 0 && !ask?.approved
            return (
              <li key={m.id} className={`rw-cd-person ${waiting ? 'waiting' : 'done'} ${needsOk && ask?.asked ? 'asking' : ''}`}>
                <Face m={m} className="stickers-avatar" aria-hidden="true" />
                <span className="rw-cd-who">
                  <span className="rw-cd-name">{m.name}</span>
                  <span className="snap-meta">{needsOk && ask?.asked ? t('🙋 Asking to open') : waiting === 0 ? t('✓ All opened') : doneToday ? tn(waiting, '{n} missed day waiting', '{n} missed days waiting') : tn(waiting, '{n} to open', '{n} to open')}</span>
                </span>
                {needsOk && <button type="button" className="btn btn-primary rw-cd-ok" onClick={() => onApprove(m)} aria-label={t('OK for {name} to open their present', { name: m.name })}>{t('OK to open')}</button>}
              </li>
            )
          })}
        </ul>
      )}
      {peek && coming.length > 0 && (
        <p className="rw-cd-coming">
          <span className="rw-cd-label">{t('Coming up')}</span>
          {coming.map(d => <span key={d.day} className="rw-cd-chip">{formatDate(asDate(d.date!), { weekday: 'short' })} · {dayValue(d)}</span>)}
        </p>
      )}
    </section>
  )
}
