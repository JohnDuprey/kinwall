// Kinwall Wrapped's banner on the Board, Dec 26 to Jan 15 (wrapped.ts bannerSeason), once per device:
// dismissing it keeps it away on this device for that year. Opens #/wrapped.
import { useState } from 'react'
import { useApp } from './AppContext.tsx'
import { BrandMark } from './Brand.tsx'
import { todayKeyInTz } from './date.ts'
import { t } from './i18n.ts'
import { bannerKey, bannerSeason, wrappedYear } from './wrapped.ts'

export default function WrappedBanner() {
  const { settings } = useApp()
  const today = todayKeyInTz(settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  const year = wrappedYear(today)
  const [gone, setGone] = useState(() => localStorage.getItem(bannerKey(year)) === '1')
  if (settings.wrappedEnabled === false || gone || !bannerSeason(today)) return null
  const dismiss = () => { localStorage.setItem(bannerKey(year), '1'); setGone(true) }
  return (
    <aside className="wrapped-banner" aria-label={t('Kinwall Wrapped')}>
      <BrandMark className="wrapped-mark wrapped-banner-mark" />
      <a className="wrapped-banner-text" href={`#/wrapped?year=${year}`}>
        <b>{t('Our family’s {year} is ready', { year })}</b>
        <span>{t('Chores, dinners, books and more. Tap to watch.')}</span>
      </a>
      <a className="wrapped-banner-watch" href={`#/wrapped?year=${year}`} tabIndex={-1} aria-hidden="true">{t('Watch')}</a>
      <button type="button" className="wrapped-banner-close" onClick={dismiss} aria-label={t('Not now')}>✕</button>
    </aside>
  )
}
