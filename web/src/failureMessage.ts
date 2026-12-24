import { ApiError } from './apiError.ts'
import { msg, t, tm } from './i18n.ts'

/** A server error with no words of its own (a proxy's 502 page, a bare status line): calm and plain,
 * never "Bad Gateway" or "HTTP 500". The server's own 500s already say this (server/src/redact.ts). */
export const SERVER_TROUBLE_MESSAGE = msg('Something went wrong. Please try again.')
export function failureMessage(status: number, message: string | undefined): string {
  if (status === 401 && message === 'unauthorized') return tm(REFUSED_KEY_MESSAGE) // the API's code word for a key it doesn't know
  const bare = !message || /^HTTP \d+$/.test(message) || BARE.includes(message) || message === SERVER_TROUBLE_MESSAGE
  return status >= 500 && bare ? tm(SERVER_TROUBLE_MESSAGE) : message || `HTTP ${status}`
}
const REFUSED_KEY_MESSAGE = msg("That key or sign-in didn't work. Check it and try again.")
const BARE = ['Internal Server Error', 'Bad Gateway', 'Service Unavailable', 'Gateway Timeout']

/** A screen or section that didn't load (LoadError in a11y.tsx): the same plain words everywhere,
 * never the server's own message. */
export const loadErrorText = (what: string) => LOAD_ERRORS[what] ? tm(LOAD_ERRORS[what]) : t("Couldn't load {what}. Check your connection.", { what })
// Each screen's own sentence, so a language can say it its own way (not a glued-in noun).
const LOAD_ERRORS: Record<string, string> = {
  contacts: msg("Couldn't load contacts. Check your connection."),
  events: msg("Couldn't load events. Check your connection."),
  Newscast: msg("Couldn't load Newscast. Check your connection."),
  outings: msg("Couldn't load outings. Check your connection."),
  upkeep: msg("Couldn't load home upkeep. Check your connection."),
  trips: msg("Couldn't load trips. Check your connection."),
  trip: msg("Couldn't load this trip. Check your connection."),
  away: msg("Couldn't load away days. Check your connection."),
  recipes: msg("Couldn't load recipes. Check your connection."),
  restaurants: msg("Couldn't load restaurants. Check your connection."),
  'the board': msg("Couldn't load the board. Check your connection."),
  'the meal plan': msg("Couldn't load the meal plan. Check your connection."),
}

/** Plain words for a passkey failure: the browser's own text ("The operation either timed out or was
 * not allowed…") never reaches a person. Our own server's messages are already plain. */
export function passkeyErrorText(e: unknown): string {
  if (e instanceof ApiError) return e.message
  const name = e instanceof Error ? e.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') return t('That was cancelled or timed out. Try again.')
  if (name === 'InvalidStateError') return t('This device already has a passkey for Kinwall.')
  return t("Couldn't use the passkey. Try again.")
}

/** Whether a passkey can be made at this address: browsers need a secure context (https, or
 * localhost) and a domain name for the passkey, never an IP address. */
export function passkeyAddressOk(hostname: string, secure: boolean): boolean {
  return secure && !/^(\d+\.){3}\d+$|^\[/.test(hostname)
}
