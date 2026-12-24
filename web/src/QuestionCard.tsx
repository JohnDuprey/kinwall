// Question of the day and family trivia, at the top of Newscast (server routes/questions.ts). One
// question for everyone today: tap your face (a wall) or just answer (your own device). Answers show
// under it for the day. Trivia reveals kindly and keeps no score. Kids suggest questions for a
// grown-up to OK; a grown-up's device adds them straight away and sees the suggestions waiting.
import { useEffect, useState, type KeyboardEvent } from 'react'
import { api, ApiError } from './api.ts'
import { usePeople as useApp } from './AppContext.tsx'
import { actingMember } from './actingAs.ts'
import { announce } from './a11y.tsx'
import { useDialog } from './dialog.tsx'
import { Face } from './Face'
import Sheet from './Sheet.tsx'
import type { Member, QuestionsToday } from './types.ts'
import { answerText, isSendKey, oneAtATime, triviaReveal } from './questions.ts'
import { t } from './i18n.ts'

export function QuestionCard({ refreshTick }: { refreshTick: number }) {
  const { settings, members, meMemberId, actingMemberId, parentDevice, toast } = useApp()
  const dialog = useDialog()
  const [q, setQ] = useState<QuestionsToday | null>(null)
  const [answering, setAnswering] = useState<Member | 'who' | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [tap, setTap] = useState<{ date: string; i: number } | null>(null) // trivia: this screen's tap, today only
  const on = settings.features.newscast && (settings.questionOfTheDay !== false || settings.familyTrivia !== false)
  useEffect(() => { if (on) api.getQuestionsToday().then(setQ, () => setQ(null)) }, [on, refreshTick])
  if (!on || !q || (!q.question && !q.trivia)) return null
  const picked = tap?.date === q.date ? tap.i : null
  const setPicked = (i: number) => setTap({ date: q.date, i })
  const fail = (e: unknown, fallback: string) => toast(e instanceof ApiError ? e.message : fallback, true)
  const family = members.filter(m => !m.helper)
  const byId = new Map(members.map(m => [m.id, m]))
  const me = meMemberId ? byId.get(meMemberId) : actingMember(actingMemberId, members)
  const mine = meMemberId ? q.answers.find(a => a.memberId === meMemberId) : undefined

  const answer = async (m: Member, a: { text: string } | { choice: number }) => {
    try { setQ(await api.answerQuestion(m.id, a)); setAnswering(null); announce(meMemberId ? t('Answered') : t('Answered as {name}', { name: m.name })) }
    catch (e) { fail(e, t('Could not save the answer')) }
  }
  const remove = async (m: Member) => {
    const own = m.id === meMemberId
    if (!own && !await dialog.confirm({ title: t('Remove {name}’s answer?', { name: m.name }), confirmLabel: t('Remove'), danger: true })) return
    try { setQ(await api.removeQuestionAnswer(m.id)); announce(own ? t('Answer taken back') : t('Answer removed')) } catch (e) { fail(e, t('Could not change that')) }
  }
  const decide = async (id: string, yes: boolean) => {
    try {
      if (yes) await api.approveQuestion(id); else await api.deleteQuestion(id)
      setQ(cur => cur && { ...cur, pending: cur.pending.filter(p => p.id !== id) })
      announce(yes ? t('Added to the family’s questions') : t('Suggestion declined'))
    } catch (e) { fail(e, t('Could not change that')) }
  }

  return (
    <section className="news-card news-question" aria-labelledby="news-question-title">
      {q.question && <>
        <h3 id="news-question-title">❓ {t('Question of the day')}</h3>
        <p className="news-question-text">{q.question.text}</p>
        {q.question.suggestedBy && byId.get(q.question.suggestedBy) && <p className="news-note">{t('Suggested by {name}', { name: byId.get(q.question.suggestedBy)!.name })}</p>}
        {q.answers.length > 0 && (
          <ul className="news-question-answers">
            {q.answers.map(a => {
              const m = byId.get(a.memberId)
              if (!m) return null
              const canRemove = parentDevice || a.memberId === meMemberId
              return (
                <li key={a.memberId}>
                  <Face m={m} className="member-avatar-sm" aria-hidden="true" />
                  <span className="news-question-said"><b>{m.name}</b> {answerText(q.question!, a)}</span>
                  {canRemove && <button type="button" className="link-btn" onClick={() => remove(m)}>{a.memberId === meMemberId ? t('Take back') : t('Remove')}</button>}
                </li>
              )
            })}
          </ul>
        )}
        {meMemberId
          ? !mine && me && <button type="button" className="btn btn-primary news-question-go" onClick={() => setAnswering(me)}>{t('Answer')}</button>
          : <div className="news-question-faces" role="group" aria-label={t('Who’s answering?')}>
              {family.filter(m => !q.answers.some(a => a.memberId === m.id)).map(m => (
                <button key={m.id} type="button" className="news-who-btn" onClick={() => setAnswering(m)} aria-label={t('Answer as {name}', { name: m.name })}>
                  <Face m={m} className="member-avatar-sm" aria-hidden="true" /><span>{m.name}</span>
                </button>
              ))}
            </div>}
      </>}

      {q.trivia && (
        <div className="news-question-trivia">
          <h3 id={q.question ? undefined : 'news-question-title'}>🧠 {t('Family trivia')}</h3>
          <p>{q.trivia.question}</p>
          <ul className="board-trivia-choices">
            {q.trivia.choices.map((c, i) => {
              const m = c.memberId ? byId.get(c.memberId) : undefined
              return (
                <li key={i}>
                  <button type="button" disabled={picked !== null} aria-pressed={picked === i}
                    className={picked === null ? '' : i === q.trivia!.answer ? 'correct' : i === picked ? 'wrong' : ''}
                    onClick={() => { setPicked(i); announce(triviaReveal(q.trivia!, i)) }}>
                    {m && <Face m={m} className="member-avatar-sm" aria-hidden="true" />} {c.label}
                  </button>
                </li>
              )
            })}
          </ul>
          {picked !== null && <p className="news-question-reveal" role="status">{triviaReveal(q.trivia, picked)}</p>}
        </div>
      )}

      {q.pending.length > 0 && parentDevice && (
        <ul className="news-question-pending" aria-label={t('Suggested questions')}>
          {q.pending.map(p => (
            <li key={p.id}>
              <span>{p.memberId && byId.get(p.memberId) ? t('{name} suggested: {question}', { name: byId.get(p.memberId)!.name, question: p.text }) : p.text}</span>
              <span className="news-question-pending-actions">
                <button type="button" className="btn btn-secondary" onClick={() => decide(p.id, true)}>{t('Add it')}</button>
                <button type="button" className="btn btn-secondary" onClick={() => decide(p.id, false)}>{t('No thanks')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {settings.questionOfTheDay !== false && <button type="button" className="link-btn news-question-suggest" onClick={() => setSuggesting(true)}>{parentDevice ? t('Add a question') : t('Suggest a question')}</button>}

      {answering && q.question && <AnswerSheet q={q.question} m={answering === 'who' ? null : answering} onClose={() => setAnswering(null)} onAnswer={answer} />}
      {suggesting && <SuggestSheet parent={parentDevice} me={meMemberId} family={family} onClose={() => setSuggesting(false)}
        onDone={status => { setSuggesting(false); toast(status === 'pending' ? t('Sent to a grown-up to OK') : t('Added. It comes up on a day soon.')) }} fail={fail} />}
    </section>
  )
}

/** Enter in a sheet's one text field sends it, like its button (see isSendKey). */
const onEnter = (go: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') e.preventDefault()
  if (isSendKey(e)) go()
}

function AnswerSheet({ q, m, onClose, onAnswer }: { q: NonNullable<QuestionsToday['question']>; m: Member | null; onClose: () => void; onAnswer: (m: Member, a: { text: string } | { choice: number }) => Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [once] = useState(() => oneAtATime(setBusy))
  if (!m) return null
  const share = () => { if (text.trim()) void once(() => onAnswer(m, { text: text.trim() })) }
  return (
    <Sheet title={t('{name}’s answer', { name: m.name })} variant="dialog" onClose={onClose}
      actions={q.choices.length ? undefined : <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} aria-busy={busy} onClick={share}>{busy ? t('Saving…') : t('Share')}</button>}>
      <p className="news-question-text">{q.text}</p>
      {q.choices.length
        ? <ul className="board-trivia-choices">{q.choices.map((c, i) => <li key={i}><button type="button" disabled={busy} onClick={() => void once(() => onAnswer(m, { choice: i }))}>{c}</button></li>)}</ul>
        : <div className="field"><label htmlFor="question-answer">{t('Your answer')}</label><input id="question-answer" type="text" maxLength={100} value={text} onChange={e => setText(e.target.value)} onKeyDown={onEnter(share)} autoFocus /></div>}
    </Sheet>
  )
}

function SuggestSheet({ parent, me, family, onClose, onDone, fail }: { parent: boolean; me: string | null; family: Member[]; onClose: () => void; onDone: (status: 'approved' | 'pending') => void; fail: (e: unknown, fallback: string) => void }) {
  const [text, setText] = useState('')
  const [who, setWho] = useState<string | null>(me)
  const needsWho = !parent && !me
  const ready = text.trim().length >= 3 && !(needsWho && !who)
  const [busy, setBusy] = useState(false)
  const [once] = useState(() => oneAtATime(setBusy))
  const send = () => void once(async () => {
    try { onDone((await api.addQuestion(text.trim(), who ?? undefined)).status) } catch (e) { fail(e, t('Could not send the question')) }
  })
  return (
    <Sheet title={parent ? t('Add a question') : t('Suggest a question')} variant="dialog" onClose={onClose}
      actions={<button type="button" className="btn btn-primary" disabled={busy || !ready} aria-busy={busy} onClick={send}>{busy ? (parent ? t('Adding…') : t('Sending…')) : parent ? t('Add') : t('Send')}</button>}>
      {needsWho && (
        <div className="news-who" role="group" aria-label={t('Who’s suggesting it?')}>
          {family.map(m => (
            <button key={m.id} type="button" className={`news-who-btn ${who === m.id ? 'active' : ''}`} aria-pressed={who === m.id} onClick={() => setWho(m.id)}>
              <Face m={m} className="member-avatar-sm" aria-hidden="true" /><span>{m.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="field"><label htmlFor="question-new">{t('Question')}</label><input id="question-new" type="text" maxLength={120} placeholder={t('What is your favorite dinosaur?')} value={text} onChange={e => setText(e.target.value)} onKeyDown={onEnter(() => { if (ready) send() })} /></div>
      <p className="news-note">{parent ? t('It comes up on the next day without one.') : t('A grown-up says OK before it’s asked.')}</p>
    </Sheet>
  )
}
