import { useEffect, useState } from 'react'
import { Choose } from './PickField.tsx'
import { Switch } from './a11y.tsx'
import { api, MOCK } from './api.ts'
import { useApp } from './AppContext.tsx'
import { t } from './i18n.ts'
import type { EventInstance } from './types.ts'

/** A countdown on your own phones before and during a timed event: a personal choice, including on
 * imported read-only calendars. Off folds it to one row; on shows when it starts. */
export function EventFollow({ event }: { event: EventInstance }) {
  const { meMemberId, refreshTick } = useApp()
  const [choice, setChoice] = useState({
    enabled: false,
    minutes: 15,
    scope: 'occurrence' as 'occurrence' | 'series',
  })
  const [scope, setScope] = useState<'occurrence' | 'series'>('occurrence')
  const [shown, setShown] = useState<boolean | null>(null) // the switch while a save is on its way
  const [asking, setAsking] = useState(false) // a repeating event: which ones, before turning it on
  const [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setReady(false)
    api
      .getEventFollow(event.id, event.occurrenceStart)
      .then((c) => {
        if (active) {
          setChoice(c)
          setReady(true)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [event.id, event.occurrenceStart, refreshTick])
  if ((!meMemberId && !MOCK) || event.allDay || event.hidden || Date.parse(event.end) <= Date.now())
    return null
  const repeats = !!(event.rrule || event.seriesId)
  const save = async (enabled: boolean, showNow = false, minutes = choice.minutes, applyTo = scope) => {
    setBusy(true)
    setError('')
    setShown(enabled) // the switch moves at once, and back if saving fails
    try {
      const c = await api.setEventFollow(event.id, {
        enabled,
        minutes,
        scope: showNow ? 'occurrence' : applyTo,
        occurrenceStart: event.occurrenceStart,
        showNow,
      })
      setChoice(c)
      window.dispatchEvent(new Event('kinwalleventfollow'))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not save this choice.'))
    } finally {
      setShown(null)
      setBusy(false)
    }
  }
  const on = shown ?? choice.enabled
  // A repeating event asks which ones first, as the old Apply to did before Follow.
  const turnOn = (applyTo: 'occurrence' | 'series') => { setScope(applyTo); setAsking(false); void save(true, false, choice.minutes, applyTo) }
  const status = !ready ? t('Loading…') : !on ? t('Off') : choice.scope === 'series' ? t('On for every occurrence') : t('On for this event')
  return (
    <section className="event-follow" aria-label={t('Countdown on my phones')}>
      <Switch checked={on} disabled={busy || !ready} label={t('Countdown on my phones')} hint={<span role="status">{status}</span>}
        onChange={next => { if (!next) { setAsking(false); if (on) void save(false) } else if (repeats) setAsking(a => !a); else void save(true) }} />
      {asking && !on && (
        <div className="event-follow-more" role="group" aria-label={t('Apply to')}>
          <div className="event-follow-scope">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => turnOn('occurrence')}>{t('Just this event')}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => turnOn('series')}>{t('Every occurrence')}</button>
          </div>
          <button type="button" className="link-btn" onClick={() => setAsking(false)}>{t('Cancel')}</button>
        </div>
      )}
      {on && (
        <div className="event-follow-more">
          {repeats && (
            <label className="field">
              {t('Apply to')}
              <Choose hideLabel label={t('Apply to')} value={scope} disabled={busy} onChange={next => setScope(next as 'occurrence' | 'series')}
                options={[
                  { value: 'occurrence', label: t('Just this event') },
                  { value: 'series', label: t('Every occurrence') },
                ]} />
            </label>
          )}
          <label className="field">
            {t('Starts')}
            <Choose hideLabel label={t('Starts')} value={choice.minutes} disabled={busy || !ready} onChange={minutes => {
                setChoice({ ...choice, minutes })
                void save(true, false, minutes)
              }}
              options={[
                { value: 0, label: t('At the start') },
                { value: 5, label: t('5 minutes before') },
                { value: 15, label: t('15 minutes before') },
                { value: 30, label: t('30 minutes before') },
                { value: 60, label: t('60 minutes before') },
              ]} />
          </label>
          {scope === 'occurrence' && Date.parse(event.start) <= Date.now() + 3600000 && (
            <button type="button" className="btn btn-secondary" disabled={busy || !ready} onClick={() => void save(true, true)}>
              {t('Show now')}
            </button>
          )}
          <p className="settings-row-sub">
            {t('Starts earlier if travel or prep time is set. The title and location may show on your Lock Screen.')}
          </p>
        </div>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
    </section>
  )
}
