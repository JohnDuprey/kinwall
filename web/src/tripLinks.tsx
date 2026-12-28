// Where a meal, outing or calendar event came from on a trip (GET /api/trips/links): the "✈️ Beach
// week" tag on a meal in Meals, and the trip block on an event. Read once per app refresh and
// shared; nothing while Trips is off or on a server without the route.
import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { useApp } from './AppContext.tsx'
import { ChevronRight } from './icons.tsx'
import { t, tn } from './i18n.ts'
import type { TripLinkLeg, TripLinkRef } from './trip-types.ts'
import { flightTrack, legClock } from './trips.ts'
import { FlightNumberText } from './tripShared.tsx'

let cache: { tick: number; links: Promise<TripLinkRef[]> } | null = null
window.addEventListener('kinwall:trips', () => { cache = null })

/** The trip links by kind and record id, e.g. links.get('meal:<id>'). */
export function useTripLinks(): Map<string, TripLinkRef> {
  const { settings, refreshTick } = useApp()
  const on = !!settings.features.trips
  const [links, setLinks] = useState<Map<string, TripLinkRef>>(new Map())
  useEffect(() => {
    if (!on) { setLinks(new Map()); return }
    let canceled = false
    if (!cache || cache.tick !== refreshTick) cache = { tick: refreshTick, links: api.getTripLinks().catch(() => []) }
    cache.links.then(list => { if (!canceled) setLinks(new Map(list.map(l => [`${l.kind}:${l.refId}`, l]))) })
    return () => { canceled = true }
  }, [on, refreshTick])
  return links
}

/** Near the top of an event a trip linked or added: for a leg (still at the event's time), when it
 * departs and arrives, each on its own place's clock, the carrier and booking, and the leg's notes;
 * then which trip, with a link back. */
export function EventTrip({ link, leg }: { link: TripLinkRef; leg: TripLinkLeg | null }) {
  const c = leg && legClock(leg)
  const label = leg && [leg.carrier, leg.number].filter(Boolean).join(' ')
  const carrier = leg && label ? <FlightNumberText n={flightTrack(leg) ?? { label, url: null }} /> : null
  const badge = !leg ? null : leg.booking === 'booked' ? t('✓ Booked') : leg.booking === 'canceled' ? t('✕ Canceled') : ['drive', 'other'].includes(leg.mode) ? null : t('Not booked yet')
  const row = <a className="sheet-link" href={`#/trips?${new URLSearchParams({ trip: link.tripId })}`}><span aria-hidden="true">{link.emoji || '🧳'}</span>
    <span>{link.title}<small>{t('Open the trip')}</small></span><ChevronRight /></a>
  if (!leg || !c) return <section className="event-trip" aria-label={t('From Trips')}>{row}</section>
  return <section className="event-trip event-trip-leg" aria-label={t('From Trips')}>
    {(c.depart || c.arrive) && <div className="event-leg-clock">
      <div><small>{t('Departs')}</small><strong>{c.depart ?? '—'}</strong>{leg.from && <small>{leg.from}</small>}</div>
      <span aria-hidden="true">→</span>
      <div><small>{t('Arrives')}</small><strong>{c.arrive ?? '—'}{c.arrive && c.plusDays > 0 && <span className="trip-plus" aria-label={tn(c.plusDays, 'the next day', '{n} days later')}> +{c.plusDays}</span>}</strong>{leg.to && <small>{leg.to}</small>}</div>
    </div>}
    {(carrier || badge || leg.notes) && <div className="event-leg-about">
      {(carrier || badge) && <strong>{carrier}{carrier && badge && ' · '}{badge}</strong>}
      {leg.notes && <p>{leg.notes}</p>}
    </div>}
    {row}
  </section>
}
