import { useEffect, useState } from 'react'
import { useKeyboard } from './keyboard.ts'

/** Live matchMedia: updates on rotation/resize, but holds still while the on-screen keyboard is up.
 * Android shrinks the page for the keyboard, and a tablet on its side would otherwise turn into a
 * "phone on its side" mid-word (the rail jumping sides, the calendar's hours shrinking). */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  const typing = useKeyboard().up
  useEffect(() => {
    if (typing) return
    const mql = matchMedia(query)
    const onChange = () => setMatches(mql.matches)
    onChange()
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [query, typing])
  return matches
}

/** True on narrow (phone) screens — mirrors the `@media (max-width: 600px)` breakpoint used
 * throughout styles.css. */
export const useIsPhone = () => useMediaQuery('(max-width: 600px)')

/** The phone's one-row header (family button, buttons, no clock): phones, and tablets standing up
 * (a 10" tablet at its Auto screen scale, an iPad in portrait), which are too narrow for the wall
 * header's clock, date, faces and buttons side by side. Landscape tablets and walls keep that one. */
export const PHONE_HEADER = '(max-width: 600px), (orientation: portrait) and (max-width: 900px)'
export const usePhoneHeader = () => useMediaQuery(PHONE_HEADER)

/** A phone on its side: too short for the bottom bar and the tall header. Mirrors the
 * `@media (max-height: 500px) and (orientation: landscape)` block in styles.css. */
export const SHORT_LANDSCAPE = '(max-height: 500px) and (orientation: landscape)'
/** A short landscape screen, a Nest Hub (600px) included: where the profile puts a kid's Free time first. */
export const SHORT_SCREEN = '(max-height: 640px) and (orientation: landscape)'

/** A tablet on its side that's short of a wall iPad (a 10" tablet at its Auto screen scale): compact
 * sizes whatever the density. Mirrors the 501-760px landscape block at the top of styles.css. */
export const SHORT_TABLET = '(orientation: landscape) and (min-width: 601px) and (min-height: 501px) and (max-height: 760px)'

/** Big screens (a TV or big monitor on the wall): how much bigger styles.css draws everything
 * (--screen-k in its "Big screens" block, whose media queries these mirror). Never on a cast screen. */
export const BIG_SCREENS: [string, number][] = [
  ['(min-width: 3200px) and (min-height: 1800px)', 2],
  ['(min-width: 2300px) and (min-height: 1250px)', 1.5],
  ['(min-width: 1700px) and (min-height: 950px)', 1.125],
  ['(min-width: 1000px) and (min-height: 1700px) and (orientation: portrait)', 1.25], // a wall in portrait
]
/** A tablet or wall in portrait wide enough for seven bottom tabs instead of four and More. */
export const WIDE_BOTTOM_BAR = '(min-width: 800px)'
export function useScreenK(cast = false): number {
  const on = [useMediaQuery(BIG_SCREENS[0][0]), useMediaQuery(BIG_SCREENS[1][0]), useMediaQuery(BIG_SCREENS[2][0]), useMediaQuery(BIG_SCREENS[3][0])]
  return cast ? 1 : BIG_SCREENS.find((_, i) => on[i])?.[1] ?? 1
}
