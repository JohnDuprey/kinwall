import type { StepPiece } from './stepAmounts.ts'

/** A step's words, with its amounts (useStepAmounts.ts) in a tinted pill; one added from the ingredient
 * list is an outlined pill after the ingredient's name. Without pieces, the text as written. */
export function StepText({ text, pieces }: { text: string; pieces?: StepPiece[] }) {
  if (!pieces) return <>{text}</>
  return <>{pieces.map((piece, i) => typeof piece === 'string' ? piece : <strong key={i} className={piece.added ? 'step-amount step-amount-added' : 'step-amount'}>{piece.amount}</strong>)}</>
}
