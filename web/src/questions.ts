// Question of the day (server routes/questions.ts): what an answer says, and trivia's reveal. Trivia
// keeps no score and is kind either way.
import type { QuestionsToday } from './types.ts'
import { t } from './i18n.ts'

type Q = NonNullable<QuestionsToday['question']>
type Trivia = NonNullable<QuestionsToday['trivia']>

/** A typed answer as written, or the choice it picked. */
export const answerText = (q: Q, a: QuestionsToday['answers'][number]) => a.choice !== null ? q.choices[a.choice] ?? '' : a.text ?? ''

/** After a tap: "That's it!" or, kindly, what it was. */
export function triviaReveal(tr: Trivia, picked: number): string {
  return picked === tr.answer ? t('That’s it! 🎉') : t('Good guess! It was {answer}.', { answer: tr.choices[tr.answer]?.label ?? '' })
}

/** Enter in a sheet's one text field sends it, like its button: not the repeats of a held Enter,
 * and not while a keyboard is composing a word. */
export const isSendKey = (e: { key: string; repeat: boolean; nativeEvent: { isComposing: boolean } }) =>
  e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing

/** Sends one submission at a time: another press while one is on its way is dropped, and once it's
 * done (sent or failed) the next can go. `onBusy` hears when a send starts and ends, for the button.
 * Keep one per sheet (useState(() => oneAtATime(setBusy))). */
export function oneAtATime(onBusy?: (busy: boolean) => void) {
  let busy = false
  return async (send: () => Promise<unknown>) => {
    if (busy) return
    busy = true
    onBusy?.(true)
    try { await send() } finally { busy = false; onBusy?.(false) }
  }
}
