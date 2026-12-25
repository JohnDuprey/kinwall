// Which devices act as a wall screen, and when their Night screen shows. Pure, so node tests load it.
import { t } from './i18n.ts'

/** A tap keeps the Night screen away this long during night hours. */
export const WAKE_MS = 5 * 60 * 1000

/** Is `now` inside the [from, to) HH:MM window (device-local clock time)? Handles ranges that
 * cross midnight (e.g. 20:00 -> 07:00). Used by scheduled dark mode and the night hours (isNight). */
export function inTimeWindow(from: string, to: string, now = new Date()): boolean {
  const [fh, fm] = from.split(':').map(Number)
  const [th, tm] = to.split(':').map(Number)
  if ([fh, fm, th, tm].some(Number.isNaN)) return false
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = fh * 60 + fm
  const end = th * 60 + tm
  if (start === end) return false
  return start < end ? cur >= start && cur < end : cur >= start || cur < end
}

/** A paired display (display key) always is one; any other device when its own "Use as a wall
 * screen" switch is on, or when it's a cast screen (a Nest Hub, cast.ts). Display purposes only: it never changes what the device may do. */
export const isWallScreen = (scope: string, device: { wallScreen?: boolean; cast?: boolean }) => scope === 'display' || !!device.wallScreen || !!device.cast

/** The family's own wall: a paired display nobody owns, a cast screen, or a device whose "Use as a
 * wall screen" switch is on. Unlike isWallScreen, a kid's tablet or a grown-up's everyday device
 * (a display key with an owner) isn't one: it never drops their unsaved text (idleWaits). `owner` is
 * GET /api/me's. An unknown identity uses the wall's privacy ceiling until it loads. */
export const isSharedWall = (scope: string, owner: string | null, device: { wallScreen?: boolean; cast?: boolean }) =>
  !scope || (scope === 'display' && (!owner || owner === 'shared')) || !!device.wallScreen || !!device.cast

/** How long a wall screen waits for someone in a text field before it goes back anyway. */
export const IDLE_CEILING_MS = 10 * 60 * 1000

/** Whether an idle reset waits because a text field has focus (`idleFor`: ms since the last touch):
 * always on a personal device (a slow typist, a screen-reader user reading a form, a kid's tablet);
 * on the family's wall (isSharedWall) only up to IDLE_CEILING_MS, so one abandoned tap can't leave the kitchen screen on a form. */
export const idleWaitsForTyping = (wall: boolean, idleFor: number) => !wall || idleFor < IDLE_CEILING_MS

/** Whether an idle reset waits: while a text field has focus (`typing`) or an open sheet has
 * unsaved changes (`unsaved`, Sheet's dirty), so stepping away mid-event doesn't lose it; with the
 * same 10-minute ceiling on a wall screen as typing (idleWaitsForTyping). */
export const idleWaits = (o: { wall: boolean; idleFor: number; typing: boolean; unsaved: boolean }) =>
  (o.typing || o.unsaved) && idleWaitsForTyping(o.wall, o.idleFor)

/** Default for "Keep the screen on" and "Back to the calendar when idle" when this device hasn't
 * set them: on for wall screens and kids' devices, off for a parent's own phone or computer. */
export const wallDefaultsOn = (parentDevice: boolean, device: { wallScreen?: boolean; cast?: boolean }) => !parentDevice || !!device.wallScreen || !!device.cast

/** The family's night hours (settings quietFrom / quietTo) and what they do; each effect is on
 * unless the family turned it off (older settings don't have the switches). */
export type NightSettings = { quietFrom: string | null; quietTo: string | null; nightRest?: boolean; nightHoldReminders?: boolean }

/** Is it night (the family's night hours, on this device's clock)? The one check both night effects
 * use: walls resting (nightScreenDue) and reminders held (remindersHeld). The server's twin is
 * notify.ts isNight. */
export const isNight = (s: NightSettings, now = new Date()) => !!s.quietFrom && !!s.quietTo && inTimeWindow(s.quietFrom, s.quietTo, now)

/** Reminders wait out the night: time cues here, transition reminders and the like on the server. */
export const remindersHeld = (s: NightSettings, now = new Date()) => s.nightHoldReminders !== false && isNight(s, now)

/** Walls rest at night: the Night screen shows once nobody has touched it for WAKE_MS. (It also
 * shows when started now, from the moon button or Home Assistant, and in a preview: App.tsx.) */
export function nightScreenDue(o: NightSettings & { wall: boolean; now: Date; lastActive: number }): boolean {
  return o.wall && o.nightRest !== false && isNight(o, o.now) && o.now.getTime() - o.lastActive > WAKE_MS
}

/** The remote Night screen from GET /api/rev (Home Assistant, a parent, a connected app): on, or null. */
export type RemoteNight = { on: boolean; since: string; until: string } | null

/** What identifies one remote "on": its start time. '' = off. */
export const remoteNightKey = (remote: RemoteNight) => (remote?.on ? remote.since : '')

/** What a wall screen does when a poll brings the remote state. `seen` is the key it last acted on
 * (undefined before the first poll). It acts only on a change, so after a local tap wakes it while
 * the remote state is still on, it stays awake until the next remote change (or night hours). */
export function remoteNightAction(seen: string | undefined, remote: RemoteNight | undefined, wall: boolean): 'start' | 'stop' | null {
  if (!wall || remote === undefined) return null
  const key = remoteNightKey(remote)
  if (key === (seen ?? '')) return null
  return key ? 'start' : 'stop'
}

/** What a device is (server auth.ts deviceKindOwner): a paired device is the family's wall screen
 * or a kid's own device; 'grownup' is a parent's own full-access device. A paired device found
 * with a grown-up owner (paired before that was refused) reads 'grownup' here: it needs a fix. */
export type DeviceKind = 'wall' | 'kid' | 'grownup'

/** Where the Kinwall app's widgets and Watch key ('widgets') show in Settings → Access: under the key
 * (listed in GET /api/keys) or the app sign-in that made it, through the widgets' key for a Watch.
 * Null when that isn't known (made before Kinwall linked them, or by a passkey sign-in). */
type LinkedKey = { id: string; kind?: string | null; parentKeyId?: string | null; parentGrantId?: string | null }
export function widgetParent(key: LinkedKey, all: LinkedKey[]): { keyId: string } | { grantId: string } | null {
  let cur: LinkedKey | undefined = key
  for (let hop = 0; cur && hop < 5; hop++) {
    if (cur.parentGrantId) return { grantId: cur.parentGrantId }
    const up: LinkedKey | undefined = all.find(k => k.id === cur!.parentKeyId)
    if (up?.kind !== 'widgets') return up ? { keyId: up.id } : null
    cur = up
  }
  return null
}

/** A device's kind: whose it is when it's someone's (following their grown-up switch, which can
 * change after pairing), else the one saved on it, else 'wall' for a shared one. Null when nobody's said. */
export function deviceKindOf(key: { kind?: DeviceKind | null; owner?: string | null }, members: { id: string; grownUp?: boolean }[]): DeviceKind | null {
  const m = members.find(x => x.id === key.owner)
  if (m) return m.grownUp ? 'grownup' : 'kid'
  if (key.kind) return key.kind
  if (!key.owner) return null
  return key.owner === 'shared' ? 'wall' : 'kid'
}

/** The pairing picker's value: 'wall', kid:memberId or grownup:memberId. '' when nobody's said. */
export function deviceKindValue(key: { kind?: DeviceKind | null; owner?: string | null }, members: { id: string; grownUp?: boolean }[]): string {
  const kind = deviceKindOf(key, members)
  return kind === 'wall' ? 'wall' : (kind === 'kid' || kind === 'grownup') && members.some(m => m.id === key.owner) ? `${kind}:${key.owner}` : ''
}

export function parseDeviceKind(value: string): { kind: DeviceKind; owner?: string } {
  const [kind, owner] = value.split(':')
  return owner ? { kind: kind as DeviceKind, owner } : { kind: kind as DeviceKind }
}

/** The toast after a paired device's role changes: "Kitchen wall is now Maya's device". */
export function deviceKindSaid(name: string, value: string, members: { id: string; name: string }[]): string {
  const { kind, owner } = parseDeviceKind(value)
  const who = kind === 'kid' || kind === 'grownup' ? members.find(m => m.id === owner)?.name : undefined
  return who ? t("{name} is now {who}'s device", { name, who }) : t('{name} is now shared by everyone', { name })
}

/** Under "Who uses this device?": what the picked choice does. Someone's own device shows the whole
 * family when their switch is on (Settings → Family); '' for a member who's gone. */
export function deviceKindHint(value: string, members: { id: string; name: string; seesFamily?: boolean; helper?: boolean; looksAfter?: string[] }[]): string {
  if (value === 'wall') return t('Shows the whole family. Anyone can tick chores here.')
  const m = members.find(x => x.id === parseDeviceKind(value).owner)
  if (!m) return ''
  return m.seesFamily
    ? t("{name}'s own device. It does things only as {name}. It shows the whole family.", { name: m.name })
    : m.helper && m.looksAfter?.length ? t("{name}'s own device. It does things only as {name}. It shows only {name}'s things and the kids they look after.", { name: m.name })
    : t("{name}'s own device. It does things only as {name}. It shows only {name}'s things.", { name: m.name })
}
