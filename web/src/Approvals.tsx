import { useEffect, useState } from 'react'
import { api, ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import type { PendingApproval, Redemption, ChoreSuggestion } from './types.ts'
import { rewardsOn } from './types.ts'
import { dateKey } from './date.ts'
import { DAY, formatDate, t, tm, tn } from './i18n.ts'
import Sheet from './Sheet.tsx'
import { SchoolworkBadge } from './SchoolworkBadge.tsx'
import { announce } from './a11y.tsx'
import { SuggestionAnswerSheet } from './ChoreSuggest.tsx'
import { NOT_NOW, suggestionDetails } from './choreSuggest.ts'
import { shareText } from './rewardSplit.ts'

export function useApprovals(only?: 'rewards') {
  const { refreshTick, settings, parentDevice } = useApp()
  const rewardsShown = rewardsOn(settings)
  const [items, setItems] = useState<PendingApproval[]>([])
  const [rewards, setRewards] = useState<Redemption[]>([])
  const [ideas, setIdeas] = useState<ChoreSuggestion[]>([]) // chores kids suggested
  const fetchItems = () => {
    if (!parentDevice) return
    if (!only) api.getPendingApprovals().then(setItems).catch(() => { /* the section just stays as it was */ })
    if (!only) api.getChoreSuggestions().then(l => setIdeas(l.filter(s => s.status === 'pending'))).catch(() => { /* likewise */ })
    if (rewardsShown) api.getRedemptions({ status: 'pending,approved' }).then(setRewards).catch(() => { /* likewise */ })
    else setRewards([]) // Rewards turned off: requests wait, out of sight
  }
  useEffect(fetchItems, [refreshTick, rewardsShown, parentDevice]) // eslint-disable-line react-hooks/exhaustive-deps
  const count = items.length + ideas.length + rewards.filter(r => r.status === 'pending').length
  return { items, setItems, rewards, setRewards, ideas, setIdeas, fetchItems, count }
}

export function ApprovalQueue({ onChanged, only }: { onChanged?: () => void; only?: 'rewards' }) {
  const queue = useApprovals(only)
  return <ApprovalContent queue={queue} onChanged={onChanged} only={only} />
}

export function ApprovalSheet({ queue, onClose, onChanged, open }: { open: boolean; queue: ReturnType<typeof useApprovals>; onClose: () => void; onChanged?: () => void }) {
  const { parentDevice } = useApp()
  if (!parentDevice || !open) return null
  return <Sheet title={t('To approve')} onClose={onClose}>
    <ApprovalContent queue={queue} onChanged={onChanged} />
    {!queue.items.length && !queue.ideas.length && !queue.rewards.length && <p className="state-card">{t('Nothing to approve')}</p>}
  </Sheet>
}

function ApprovalContent({ queue, onChanged = () => {}, only }: { queue: ReturnType<typeof useApprovals>; onChanged?: () => void; only?: 'rewards' }) {
  const { members, toast, reloadCore } = useApp()
  const { items, setItems, rewards, setRewards, ideas, setIdeas, fetchItems, count } = queue
  const [notYet, setNotYet] = useState<PendingApproval | null>(null)
  const [notThisTime, setNotThisTime] = useState<Redemption | null>(null)
  const [note, setNote] = useState('')
  const [answer, setAnswer] = useState<{ s: ChoreSuggestion; mode: 'yes' | 'no' } | null>(null)
  const name = (p: { memberId: string | null }) => members.find(m => m.id === p.memberId)?.name ?? t('Someone')
  const decide = async (r: Redemption, action: 'approve' | 'decline' | 'given', done: string, note?: string) => {
    setRewards(list => action === 'approve' ? list.map(x => x === r ? { ...x, status: 'approved' } : x) : list.filter(x => x !== r)) // optimistic
    try {
      await api.decideRedemption(r.id, action, note)
      toast(done)
      announce(done)
      reloadCore()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not update reward'), true)
      fetchItems()
    }
  }
  // A saved Free time reward starts on the child's devices (their oldest saved one), not "given" by hand.
  const startFree = async (r: Redemption) => {
    try {
      await api.useFreeTime(r.memberId)
      const said = t("{name}'s Free time started.", { name: name(r) })
      toast(said)
      announce(said)
      fetchItems()
      reloadCore()
    } catch (e) { toast(e instanceof ApiError || e instanceof Error ? e.message : t('Could not update reward'), true) }
  }
  // One tap says no; "with a note" opens the note sheet first.
  const declineReward = (r: Redemption, note?: string) =>
    decide(r, 'decline', r.shares ? t('{title}: points back to everyone', { title: r.title }) : t('{title}: points back to {name}', { title: r.title, name: name(r) }), note)
  const sendRewardBack = () => {
    const r = notThisTime!
    setNotThisTime(null)
    declineReward(r, note.trim() || undefined)
  }
  const whenR = (r: Redemption) => r.date === dateKey(new Date()) ? '' : formatDate(new Date(r.requestedAt), DAY)
  const when = (p: PendingApproval) => {
    if (p.date === dateKey(new Date())) return ''
    const [y, m, d] = p.date.split('-').map(Number)
    return formatDate(new Date(y, m - 1, d), DAY)
  }
  const act = async (p: PendingApproval, call: () => Promise<unknown>, done: string) => {
    setItems(list => list.filter(x => x !== p)) // optimistic
    try {
      await call()
      toast(done)
      announce(done)
      onChanged()
      reloadCore()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Could not update chore'), true)
      fetchItems()
    }
  }
  const reject = (p: PendingApproval, note?: string) => act(p, () => api.rejectChore(p.choreId, p.date, note), t('{title} sent back to {name}', { title: p.title, name: name(p) }))
  const sendBack = () => {
    const p = notYet!
    setNotYet(null)
    reject(p, note.trim() || undefined)
  }
  return (
    <>
      {(items.length > 0 || ideas.length > 0 || rewards.length > 0) && (
        <section className="approve-card" aria-labelledby="approve-heading">
          <h3 id="approve-heading" className="approve-heading">{only ? t('Reward requests') : t('To approve')} {count > 0 && <span className="approve-count">{only ? tn(count, '{n} to approve', '{n} to approve') : count}</span>}</h3>
          <ul className="approve-list">
            {[...items.map(p => (
              <li key={`${p.choreId}:${p.date}`} className="approve-row">
                <span className="approve-emoji" aria-hidden="true">{p.emoji}</span>
                <div className="approve-info">
                  <SchoolworkBadge kind={p.schoolKind} />
                  <div className="approve-title">{p.title}</div>
                  <div className="approve-sub">{[name(p), when(p), t('{n} pts', { n: p.points })].filter(Boolean).join(' · ')}</div>
                  <button type="button" className="link-btn approve-note" onClick={() => { setNote(''); setNotYet(p) }} aria-label={t('Not yet with a note: {title} by {name}', { title: p.title, name: name(p) })}>{t('Not yet, with a note…')}</button>
                </div>
                <div className="approve-actions">
                  <button className="btn btn-secondary" onClick={() => reject(p)} aria-label={t('Not yet: {title} by {name}', { title: p.title, name: name(p) })}>{t('Not yet')}</button>
                  <button className="btn btn-primary" onClick={() => act(p, () => api.approveChore(p.choreId, p.date), t('Approved: +{points} for {name}', { points: p.points, name: name(p) }))} aria-label={t('Approve {title} by {name}', { title: p.title, name: name(p) })}>{t('Approve')}</button>
                </div>
              </li>
            )), ...ideas.map(s => (
              <li key={s.id} className="approve-row">
                <span className="approve-emoji" aria-hidden="true">{s.emoji ?? '💡'}</span>
                <div className="approve-info">
                  <div className="approve-title">{s.title}</div>
                  <div className="approve-sub">{[t("{name}'s idea", { name: name(s) }), t('asks {n} pts', { n: s.points }), suggestionDetails(s)].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="approve-actions">
                  <button className="btn btn-secondary" onClick={() => setAnswer({ s, mode: 'no' })} aria-label={t("Not this time: {title}, {name}'s idea", { title: s.title, name: name(s) })}>{t('Not this time')}</button>
                  <button className="btn btn-primary" onClick={() => setAnswer({ s, mode: 'yes' })} aria-label={t("Say yes to {title}, {name}'s idea", { title: s.title, name: name(s) })}>{t('Say yes…')}</button>
                </div>
              </li>
            )), ...rewards.map(r => (
              <li key={r.id} className="approve-row">
                <span className="approve-emoji" aria-hidden="true">{r.emoji ?? '🎁'}</span>
                <div className="approve-info">
                  <div className="approve-title">{r.title}</div>
                  <div className="approve-sub">{[r.shares ? t('Split: {shares}', { shares: shareText(r.shares, id => name({ memberId: id })) }) : name(r), whenR(r), t('{n} pts', { n: r.cost }), r.status === 'approved' && (r.freeMinutes ? t('{n} min of Free time saved', { n: r.freeMinutes }) : t('approved, not given yet'))].filter(Boolean).join(' · ')}</div>
                  {r.status === 'pending' && <button type="button" className="link-btn approve-note" onClick={() => { setNote(''); setNotThisTime(r) }} aria-label={t('Not this time with a note: {title} for {name}', { title: r.title, name: name(r) })}>{t('Not this time, with a note…')}</button>}
                </div>
                <div className="approve-actions">
                  {r.status === 'pending' ? <>
                    <button className="btn btn-secondary" onClick={() => declineReward(r)} aria-label={t('Not this time: {title} for {name}', { title: r.title, name: name(r) })}>{t('Not this time')}</button>
                    <button className="btn btn-primary" onClick={() => decide(r, 'approve', t('Approved: {title} for {name}', { title: r.title, name: name(r) }))} aria-label={t('Approve {title} for {name}', { title: r.title, name: name(r) })}>{t('Approve')}</button>
                  </> : <>
                    <button className="btn btn-secondary" onClick={() => { setNote(''); setNotThisTime(r) }} aria-label={t('Cancel {title} for {name} and give the points back', { title: r.title, name: name(r) })}>{t('Cancel')}</button>
                    {r.freeMinutes
                      ? <button className="btn btn-primary" onClick={() => startFree(r)} aria-label={t("Start {name}'s saved Free time now", { name: name(r) })}>{t('Start now')}</button>
                      : <button className="btn btn-primary" onClick={() => decide(r, 'given', t('Given: {title} to {name}', { title: r.title, name: name(r) }))} aria-label={t('{title} given to {name}', { title: r.title, name: name(r) })}>{t('Given')}</button>}
                  </>}
                </div>
              </li>
            ))]}
          </ul>

        </section>
      )}
      {answer && (
        <SuggestionAnswerSheet s={answer.s} mode={answer.mode} onClose={() => setAnswer(null)}
          onDone={msg => { setIdeas(l => l.filter(x => x.id !== answer.s.id)); setAnswer(null); toast(msg); announce(msg); onChanged(); reloadCore() }} />
      )}
      {notThisTime && (
        <Sheet title={notThisTime.status === 'pending' ? t('Not this time') : t('Cancel reward')} onClose={() => setNotThisTime(null)} actions={<button className="btn btn-primary" onClick={sendRewardBack}>{t('Give points back')}</button>}>
          <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{notThisTime.emoji} {notThisTime.shares ? t("{title}: everyone chipping in gets their points back. They'll see your note.", { title: notThisTime.title }) : t("{title}: {name} gets their {n} points back. They'll see your note.", { title: notThisTime.title, name: name(notThisTime), n: notThisTime.cost })}</p>
          <div className="field">
            <label htmlFor="notthistime-note">{t('Note (optional)')}</label>
            <div className="chip-row suggest-praise">
              {NOT_NOW.map(p => <button key={p} type="button" className="chip" onClick={() => setNote(tm(p))}>{tm(p)}</button>)}
            </div>
            <input id="notthistime-note" type="text" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={t("Let's do it on Saturday")} autoComplete="off"
              onKeyDown={e => { if (e.key === 'Enter') sendRewardBack() }} />
          </div>
        </Sheet>
      )}
      {notYet && (
        <Sheet title={t('Not yet')} onClose={() => setNotYet(null)} actions={<button className="btn btn-primary" onClick={sendBack}>{t('Send back')}</button>}>
          <p className="settings-row-sub" style={{ margin: '0 0 12px' }}>{notYet.emoji} {t("{title} goes back to {name}, unticked. They'll see your note on the chore.", { title: notYet.title, name: name(notYet) })}</p>
          <div className="field">
            <label htmlFor="notyet-note">{t('Note (optional)')}</label>
            <input id="notyet-note" type="text" maxLength={200} value={note} onChange={e => setNote(e.target.value)} placeholder={t('Please make the bed properly')} autoComplete="off"
              onKeyDown={e => { if (e.key === 'Enter') sendBack() }} />
          </div>
        </Sheet>
      )}
    </>
  )
}

