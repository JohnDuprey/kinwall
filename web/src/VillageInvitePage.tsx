import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { APP_LINK_MEDIA, APP_LINK_WAIT_MS, appPageUrl } from '../../server/src/app-page-link.ts'
import { api, getKey } from './api.ts'
import { Brand } from './Brand.tsx'
import { t } from './i18n.ts'
import { useMediaQuery } from './useIsPhone.ts'
import { browserInviteUrl, villageInvitePage, VILLAGE_SETTINGS } from './villageInvite.ts'

export default function VillageInvitePage({ href }: { href: string }) {
  const { invite, name, address } = villageInvitePage(href)
  const phone = useMediaQuery(APP_LINK_MEDIA)
  const [own, setOwn] = useState(false)
  const [browser, setBrowser] = useState(false)
  const [appHint, setAppHint] = useState(false)
  const [target, setTarget] = useState('')
  const [badAddress, setBadAddress] = useState(false)
  const [copy, setCopy] = useState<'copied' | 'manual' | null>(null)
  const addressField = useRef<HTMLInputElement>(null)
  const manualField = useRef<HTMLInputElement>(null)
  const cancelLaunch = useRef<() => void>(() => {})

  useEffect(() => {
    document.title = t('Village invite · Kinwall')
    let live = true
    try {
      if (getKey()) api.meStrict(true).then(() => { if (live) setOwn(true) }).catch(() => {})
    } catch { /* Without browser storage the page still works. */ }
    return () => { live = false; cancelLaunch.current() }
  }, [])

  useLayoutEffect(() => { if (browser) addressField.current?.focus() }, [browser])
  useLayoutEffect(() => {
    if (copy === 'manual') { manualField.current?.focus(); manualField.current?.select() }
  }, [copy])

  const openApp = () => {
    cancelLaunch.current()
    const cancel = () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', cancel)
      window.removeEventListener('pagehide', cancel)
    }
    const timer = window.setTimeout(() => { cancel(); setAppHint(true) }, APP_LINK_WAIT_MS)
    cancelLaunch.current = cancel
    document.addEventListener('visibilitychange', cancel)
    window.addEventListener('pagehide', cancel)
  }

  const continueInBrowser = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const link = browserInviteUrl(target, invite)
    if (link) location.assign(link)
    else { setBadAddress(true); addressField.current?.focus() }
  }

  const copyInvite = async () => {
    try { await navigator.clipboard.writeText(invite); setCopy('copied') }
    catch { setCopy('manual'); manualField.current?.select() }
  }

  return (
    <main className="gate-screen village-invite-page" aria-labelledby="village-invite-title">
      <div className="gate-card village-invite-card">
        <Brand />
        <h1 id="village-invite-title">{t('Village invite')}</h1>
        <p>{name
          ? t('{family} invited you to link families on Kinwall.', { family: name })
          : t('You’ve been invited to link families on Kinwall.')}</p>
        {name && <p className="village-invite-address" dir="ltr">{address}</p>}
        {own ? <p role="status">{t('This is your family’s invite. Send it to the other family from here.')}</p>
          : <p>{t('The other family still needs to confirm after you join.')}</p>}
        {own && <button type="button" className="btn btn-secondary" onClick={() => window.location.replace(VILLAGE_SETTINGS)}>{t('Open my Kinwall')}</button>}

        {!own && phone && <>
          <a className="btn btn-primary" href={appPageUrl(invite)} onClick={openApp}>{t('Open in the Kinwall app')}</a>
          <button type="button" className="link-btn" aria-expanded={browser} aria-controls="village-invite-browser" onClick={() => setBrowser(!browser)}>{t('Continue in the browser')}</button>
          <div role="status">{appHint && <p>{t('If the app didn’t open the invite, continue in the browser.')}</p>}</div>
        </>}
        {!own && <form className="field village-invite-form" id="village-invite-browser" hidden={phone && !browser} onSubmit={continueInBrowser}>
          <label htmlFor="village-invite-address">{t('Your Kinwall address')}</label>
          <input ref={addressField} id="village-invite-address" value={target} required inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-invalid={badAddress || undefined} aria-describedby="village-invite-address-hint" onChange={e => { setTarget(e.target.value); setBadAddress(false) }} />
          <p id="village-invite-address-hint" role={badAddress ? 'alert' : undefined}>{badAddress
            ? t('Enter a web address like yourfamily.kinwall.family.')
            : t('Use the address you usually open for your family.')}</p>
          <button type="submit" className={phone ? 'btn btn-secondary' : 'btn btn-primary'}>{t('Open my Kinwall')}</button>
        </form>}

        <div className="village-invite-footer">
          {!own && <p>{t('You can also copy the invite and paste it into Village on your Kinwall.')}</p>}
          <button type="button" className={own ? 'btn btn-primary' : 'btn btn-secondary'} onClick={copyInvite}>{t('Copy invite')}</button>
          <div role="status">{copy === 'copied' && <p>{t('Invite copied')}</p>}</div>
          {copy === 'manual' && <div className="field">
            <label htmlFor="village-invite-copy">{t('Select and copy this invite link')}</label>
            <input ref={manualField} id="village-invite-copy" readOnly value={invite} onFocus={e => e.target.select()} />
          </div>}
          {!own && <a className="link-btn" href="https://docs.kinwall.family/getting-started/" rel="noreferrer">{t('New to Kinwall?')}</a>}
        </div>
      </div>
    </main>
  )
}
