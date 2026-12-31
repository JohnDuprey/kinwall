// Telling families apart when two share a name (docs/using/village.md): each one's web address shows
// beside its name wherever a parent could confuse them. Names are compared ignoring case and spaces.
import { t } from './i18n.ts'

type Family = { url: string; name: string }
const key = (name: string) => name.toLocaleLowerCase().replace(/\s+/g, '')
export const host = (url: string) => { try { return new URL(url).host } catch { return url } }

/** The names two or more families (at different addresses) go by, of all the ones given. */
export function sameNames(families: Family[]): Set<string> {
  const urls = new Map<string, Set<string>>()
  for (const f of families) {
    const k = key(f.name)
    if (!urls.has(k)) urls.set(k, new Set())
    urls.get(k)!.add(f.url)
  }
  return new Set([...urls].filter(([, u]) => u.size > 1).map(([k]) => k))
}

/** A family's name, with its web address beside it when another family has the same name. */
export const familyLabel = (f: Family, same: Set<string>) => (same.has(key(f.name)) ? t('{family} ({address})', { family: f.name, address: host(f.url) }) : f.name)

/** Every family a parent sees in the village, ours included (by the name the others see). */
export function villageFamilies(v: { address: string | null; name: string; nameConfirmed: boolean; links: Family[]; groups: { families: Family[] }[]; blocks?: { family: string; name: string }[] }): Family[] {
  const ours = v.address ? [{ url: v.address, name: v.nameConfirmed ? v.name : host(v.address) }] : []
  return [...ours, ...v.links, ...v.groups.flatMap(g => g.families), ...(v.blocks ?? []).map(b => ({ url: b.family, name: b.name }))]
}

/** Who wrote a group comment: "You" for ours (or our author's name), else the author with their family. */
export const commentName = (m: { mine: boolean; author: string | null; family: Family }, label: (f: Family) => string) =>
  m.mine ? m.author ?? t('You') : m.author ? t('{name}, {family}', { name: m.author, family: label(m.family) }) : label(m.family)

/** The messages badge: hidden at 0, 9+ above nine. */
export const unreadBadge = (n: number) => (n <= 0 ? null : n > 9 ? '9+' : String(n))
/** Where the "New messages" line goes: before the first message from another family newer than the
 * read mark (null: nothing read yet). -1 when none is new, or when the first one shown is (no line above everything). */
export function firstUnread(comments: { mine: boolean; createdAt: string }[], since: string | null): number {
  const i = comments.findIndex(m => !m.mine && (!since || m.createdAt > since))
  return i > 0 ? i : -1
}
