import { createContext, useContext, useMemo } from 'react'
import type { Category, Member, Settings } from './types.ts'

export interface AppCtx {
  settings: Settings
  members: Member[]
  categories: Category[]
  selectedMemberId: string | null
  setSelectedMemberId: (id: string | null) => void
  actingMemberId: string | null // a wall screen's picked person, until it goes idle: "Who?" prompts act as them (actingAs.ts)
  focusMemberId: string | null // this display is pinned to one member (selectedMemberId is then that member)
  focusShowsShared: boolean // ...and still shows events/chores/lists assigned to nobody
  shownMemberIds: string[] // whose things show with someone picked: them, plus on a helper's own device the kids they look after (family.ts shownIds); empty = everyone
  helperDevice: boolean // a helper's own device: no points, rewards or polls; narrowed to them and their kids (shownMemberIds) unless it shows the whole family
  focusLocked: boolean // an admin set who this everyday-access device belongs to, so it can't pick its own (off when a parent lets that kid see the whole family). Whether it's a kid's own device is !parentDevice && meMemberId
  meMemberId: string | null // whose device this is (any scope), for personal defaults like "post as"; never a filter
  parentPhone: boolean // a parent device that's a phone and not a wall screen: compact by default (density.ts)
  parentDevice: boolean // full access (admin key): may add, edit and delete chores; wall screens and kids' devices only tick them off
  wallScreen: boolean // a shared display or a device explicitly in wall or cast mode
  healthDevice: boolean // this is a confirmed grown-up’s own device
  nav: { key: string; href: string; label: string }[] // this device's nav (App navItems): what it can open to (calendarViews.ts startPages)
  refreshTick: number
  reloadCore: () => void
  toast: (msg: string, persist?: boolean, action?: ToastAction) => void // persist: stays until tapped (errors, results)
}

/** A button in the toast that does one thing ("View"), e.g. open what was just saved. */
export type ToastAction = { label: string; run: () => void }

export const AppContext = createContext<AppCtx | null>(null)

export function useApp(): AppCtx {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp outside provider')
  return ctx
}

/** Human actors and participants, with pet subjects available separately for care editors. */
export function usePeople() {
  const app = useApp()
  // Stable arrays, so effects and memos that depend on them don't rerun every render.
  const [members, pets] = useMemo(() => [app.members.filter(m => m.kind !== 'pet'), app.members.filter(m => m.kind === 'pet')], [app.members])
  return { ...app, allMembers: app.members, members, pets }
}
