// What an import of a Kinwall export left out (POST /api/import's `skipped`), as sentences for the summary.
import { t, tn } from './i18n.ts'
import type { ImportResult } from './types.ts'

export function importLeftOut(s: ImportResult['skipped']): string[] {
  const out: string[] = []
  if (s.familyQuestions) out.push(tn(s.familyQuestions, "{n} question of the day was left out: it doesn't fit the rules for questions.", "{n} questions of the day were left out: they don't fit the rules for questions."))
  // A countdown kept as it was took nothing from the file: only that sentence, not which parts were left out.
  if (s.countdownDays && !s.countdownKept) out.push(tn(s.countdownDays, "{n} countdown day was left out: the countdown can't use it.", "{n} countdown days were left out: the countdown can't use them."))
  if (s.countdownSettings && !s.countdownKept) out.push(tn(s.countdownSettings, "{n} countdown setting was left out: the countdown can't use it.", "{n} countdown settings were left out: the countdown can't use them."))
  if (s.countdownKept) out.push(t('Your holiday countdown was kept as it was, because the one in the file has parts it can’t use.'))
  if (s.countdownNeedsStart) out.push(t('The holiday countdown came in without its first day, so it’s off. Pick a first day in Rewards to turn it on.'))
  return out
}
