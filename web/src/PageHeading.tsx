// The pieces every page shares, so each looks and works the same: the title row (back, title, a
// short hint, actions), the back control, the add button and the empty state.
//
// The add rule, everywhere: a page with a title row puts "+ Add …" at the right of it on tablets and
// larger, and a round + button over the bottom right on phones (and phones on their side), where the
// title row has no room. Calendar and Home have no title row (their toolbar is the page), so they
// keep the round + button at every size.
import type { ReactNode } from 'react'
import { ChevronLeft, PlusIcon } from './icons.tsx'
import { SHORT_LANDSCAPE, useIsPhone, useMediaQuery } from './useIsPhone.ts'

/** Phones, and phones on their side: where the add button is the round + button. */
export function useFabAdd() {
  const phone = useIsPhone()
  const sideways = useMediaQuery(SHORT_LANDSCAPE)
  return phone || sideways
}

export type AddAction = { label: string; onClick: () => void; disabled?: boolean }

/** The one back control: a chevron and where it goes ("Trips", "Activities"), or "Back" when it
 * returns to wherever this page was opened from. A link when it has a fixed place to go. */
export function BackButton({ label, href, onClick, ariaLabel, compact }: { label: string; href?: string; onClick?: () => void; ariaLabel?: string; compact?: boolean }) {
  // compact: in a tight toolbar (Paint, the sticker book) the word shows on tablets and larger only.
  const cls = compact ? 'back-btn back-btn-compact' : 'back-btn'
  const body = <><ChevronLeft width={20} height={20} aria-hidden="true" /><span className="back-btn-word">{label}</span></>
  return href
    ? <a className={cls} href={href} aria-label={ariaLabel ?? (compact ? label : undefined)} onClick={onClick}>{body}</a>
    : <button type="button" className={cls} aria-label={ariaLabel ?? (compact ? label : undefined)} onClick={onClick}>{body}</button>
}

/** The add button (see the rule at the top): the round + on phones, a primary button otherwise. */
export function AddButton({ add, fab }: { add: AddAction; fab: boolean }) {
  return fab
    ? <button type="button" className="fab" onClick={add.onClick} disabled={add.disabled} aria-haspopup="dialog" aria-label={add.label}><PlusIcon /></button>
    : <button type="button" className="btn btn-primary" onClick={add.onClick} disabled={add.disabled} aria-haspopup="dialog"><PlusIcon /> {add.label}</button>
}

/** A page's title row: back, the visible title (an h2: the app's own h1 names the section), a
 * one-line hint (hidden on short screens), then the actions and the add button at the right. */
export function PageHeading({ title, hint, back, actions, add, className = '' }: {
  title: ReactNode
  hint?: ReactNode
  back?: ReactNode
  actions?: ReactNode
  add?: AddAction | null
  className?: string
}) {
  const fab = useFabAdd()
  return <>
    <div className={`meals-heading page-heading ${className}`}>
      {back}
      <div className="page-heading-text"><h2 className="page-title">{title}</h2>{hint && <p className="field-hint page-hint">{hint}</p>}</div>
      {(actions || (add && !fab)) && <div className="meal-actions">{actions}{add && !fab && <AddButton add={add} fab={false} />}</div>}
    </div>
    {add && fab && <AddButton add={add} fab />}
  </>
}

/** The one empty state: an emoji, one sentence, and what to do about it (usually "Add …"). */
export function EmptyState({ emoji, children, actions }: { emoji?: string; children: ReactNode; actions?: ReactNode }) {
  return <div className="empty-card empty-state">
    {emoji && <span className="emoji" aria-hidden="true">{emoji}</span>}
    <p>{children}</p>
    {actions && <div className="empty-state-actions">{actions}</div>}
  </div>
}
