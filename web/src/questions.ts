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
