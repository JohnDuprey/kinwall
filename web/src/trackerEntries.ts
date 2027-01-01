import { ApiError } from './api.ts'
import { useApp } from './AppContext.tsx'
import { DAY, msg, shortDate, t, tm } from './i18n.ts'
import type { HealthType, TrackerEntry } from './types.ts'

export const HEALTH_TYPES: { key: HealthType; label: string; emoji: string }[] = [
  { key: 'checkup', label: msg('Checkup'), emoji: '🩺' }, { key: 'dentist', label: msg('Dentist'), emoji: '🦷' }, { key: 'specialist', label: msg('Specialist'), emoji: '👩‍⚕️' },
  { key: 'vaccine', label: msg('Vaccine'), emoji: '💉' }, { key: 'sick', label: msg('Sick visit'), emoji: '🤒' }, { key: 'other', label: msg('Other'), emoji: '📋' },
]

const FAMILY = { id: null as string | null, name: msg('Family'), color: '#C7B8A8', avatar: '🏠' }
/** FAMILY with its name in the current language. */
export const family = () => ({ ...FAMILY, name: tm(FAMILY.name) })

export type Who = { id: string | null; name: string; color: string; avatar: string; former?: string }
/** A removed member's entries keep their name: "Leo (removed)", in gray. */
export const formerWho = (name: string): Who => ({ id: null, name: t('{name} (removed)', { name }), color: '#B8B2AB', avatar: name[0] ?? '?', former: name })
export const isFamily = (e: TrackerEntry) => e.memberId === null && !e.formerMember

// The year only when it isn't this year (i18n.ts shortDate), the same on every tracker.
export const niceDate = (d: string) => shortDate(new Date(`${d}T12:00:00`), new Date(), DAY)
export const errMsg = (e: unknown, fallback: string) => e instanceof ApiError ? e.message : fallback

export function useWho() {
  const { members } = useApp()
  return (e: TrackerEntry): Who => members.find(m => m.id === e.memberId) ?? (e.formerMember ? formerWho(e.formerMember) : family())
}

export const eventHref = (eventId: string, date: string) => `#/calendar?event=${encodeURIComponent(eventId)}&at=${date}`
