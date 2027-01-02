import type { PantryItem } from './types.ts'

/** Fit the longest prefix with its own "+N more" button. The first chip can wrap if needed. */
export function chipsThatFit(widths: number[], available: number, moreWidths: number[], gap: number): number {
  let used = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * gap
  if (used <= available) return widths.length
  for (let count = widths.length - 1; count > 1; count--) {
    used -= widths[count] + gap
    if (used + gap + moreWidths[widths.length - count - 1] <= available) return count
  }
  return 1
}

/** Soonest first; food past its date stays marked as expired, as in the sheet. */
export function stripFood<T extends Pick<PantryItem, 'useBy' | 'daysLeft' | 'status'>>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.useBy ?? '').localeCompare(b.useBy ?? ''))
}
