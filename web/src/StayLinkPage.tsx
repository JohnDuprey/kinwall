import { useEffect, useId, useState, type FormEvent } from 'react'
import { APP_LINK_MEDIA, appPageUrl } from '../../server/src/app-page-link.ts'
import { readStayLink } from '../../server/src/stay-link-address.ts'
import { api, getKey, MOCK } from './api.ts'
import { Brand } from './Brand.tsx'
import { t } from './i18n.ts'
import { useMediaQuery } from './useIsPhone.ts'
import { browserStayUrl, openStayHash, stayDestinationHash, stayPageLink } from './stayLink.ts'

function browserKey() {
  try { return getKey() } catch { return null }
}

export default function StayLinkPage({ href }: { href: string }) {
  const link = stayPageLink(href)
  const field = useId()
  const phone = useMediaQuery(APP_LINK_MEDIA)
  const [key] = useState(browserKey)
  const [loading, setLoading] = useState(() => !!readStayLink(link) && (!!key || MOCK))
  const [target, setTarget] = useState('')
  const [badAddress, setBadAddress] = useState(false)
  useEffect(() => {
    document.title = 'Kinwall'
    if (!readStayLink(link) || (!key && !MOCK)) return
    const controller = new AbortController()
    void api.openStayLink(link, controller.signal).then(({ destination }) => {
      if (controller.signal.aborted) return
      if (destination && browserKey() === key) location.replace(new URL('./' + stayDestinationHash(destination), document.baseURI))
      else setLoading(false)
    }).catch(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [key, link])

  const open = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const url = browserStayUrl(target, link)
    if (url) location.assign(url)
    else setBadAddress(true)
  }
  // The same screen and actions for every unavailable link, regardless of who made it.
  const appUrl = appPageUrl(readStayLink(link) ? link : location.origin + '/stay-link')
  return <main className="gate-screen village-invite-page" aria-labelledby="stay-link-title">
    <div className="gate-card village-invite-card">
      <Brand />
      <h1 id="stay-link-title">{t('Place to stay')}</h1>
      {loading ? <p role="status">{t('Loading…')}</p> : <>
        <p>{t('Open this link in your family’s Kinwall.')}</p>
        {phone && !MOCK && <a className="btn btn-primary" href={appUrl}>{t('Open in the Kinwall app')}</a>}
        <form className="field village-invite-form" onSubmit={open}>
          <label htmlFor={field}>{t('Your Kinwall address')}</label>
          <input id={field} type="text" value={target} required inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-invalid={badAddress || undefined} onChange={e => { setTarget(e.target.value); setBadAddress(false) }} />
          <p role={badAddress ? 'alert' : undefined}>{badAddress ? t('Enter a web address like yourfamily.kinwall.family.') : t('Use the address you usually open for your family.')}</p>
          <button type="submit" className={phone ? 'btn btn-secondary' : 'btn btn-primary'}>{t('Open my Kinwall')}</button>
        </form>
        {!(key || MOCK) && <div className="village-invite-footer">
          <a className="btn btn-secondary" href={openStayHash(link)}>{t('Sign in here')}</a>
        </div>}
      </>}
    </div>
  </main>
}
