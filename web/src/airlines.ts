// Airlines a flight-status link can name exactly (docs/using/trips.md, Getting there). FlightAware
// wants the three-letter ICAO code: two-letter codes open the wrong page there (B6469 is an
// aircraft registration). Codes checked against each airline's Wikipedia infobox, December 2026.
// Left out on purpose: Hawaiian (now flies as Alaska, AS) and LATAM (one name, several codes).
// [ICAO, IATA, ...names as people type them]; names are matched after `airlineKey`, exactly.
const AIRLINES: [string, string, ...string[]][] = [
  ['AAL', 'AA', 'American', 'American Airlines'],
  ['DAL', 'DL', 'Delta', 'Delta Air Lines'],
  ['UAL', 'UA', 'United', 'United Airlines'],
  ['SWA', 'WN', 'Southwest'],
  ['JBU', 'B6', 'JetBlue'],
  ['ASA', 'AS', 'Alaska'],
  ['NKS', 'NK', 'Spirit'],
  ['FFT', 'F9', 'Frontier'],
  ['AAY', 'G4', 'Allegiant', 'Allegiant Air'],
  ['SCX', 'SY', 'Sun Country'],
  ['MXY', 'MX', 'Breeze'],
  ['VXP', 'XP', 'Avelo'],
  ['ACA', 'AC', 'Air Canada'],
  ['WJA', 'WS', 'WestJet'],
  ['POE', 'PD', 'Porter'],
  ['TSC', 'TS', 'Air Transat', 'Transat'],
  ['FLE', 'F8', 'Flair'],
  ['AMX', 'AM', 'Aeromexico', 'Aeroméxico'],
  ['VOI', 'Y4', 'Volaris'],
  ['BAW', 'BA', 'British Airways', 'British'],
  ['DLH', 'LH', 'Lufthansa'],
  ['AFR', 'AF', 'Air France'],
  ['KLM', 'KL', 'KLM', 'KLM Royal Dutch Airlines'],
  ['VIR', 'VS', 'Virgin Atlantic'],
  ['EIN', 'EI', 'Aer Lingus'],
  ['IBE', 'IB', 'Iberia'],
  ['UAE', 'EK', 'Emirates'],
  ['QTR', 'QR', 'Qatar', 'Qatar Airways'],
  ['ETD', 'EY', 'Etihad'],
  ['THY', 'TK', 'Turkish', 'Turkish Airlines'],
  ['SIA', 'SQ', 'Singapore', 'Singapore Airlines'],
  ['CPA', 'CX', 'Cathay Pacific', 'Cathay'],
  ['QFA', 'QF', 'Qantas'],
  ['ANZ', 'NZ', 'Air New Zealand'],
  ['JAL', 'JL', 'Japan Airlines', 'JAL'],
  ['ANA', 'NH', 'All Nippon', 'ANA'],
  ['KAL', 'KE', 'Korean Air', 'Korean'],
  ['SWR', 'LX', 'Swiss', 'Swiss International Air Lines'],
  ['TAP', 'TP', 'TAP Air Portugal', 'TAP Portugal', 'TAP'],
  ['ICE', 'FI', 'Icelandair'],
  ['RYR', 'FR', 'Ryanair'],
  ['EZY', 'U2', 'easyJet'],
  ['AVA', 'AV', 'Avianca'],
  ['CMP', 'CM', 'Copa'],
  ['SAS', 'SK', 'SAS', 'Scandinavian'],
  ['FIN', 'AY', 'Finnair'],
  ['AIC', 'AI', 'Air India'],
]

/** A name as people type it, cleaned up: case, accents, spacing, punctuation and endings like
 * "Airlines" or "Air Lines" don't count. "Delta Air Lines" and "delta" are the same. */
export function airlineKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\s+(air ?lines?|airways)$/, '')
    .replace(/\s+/g, '')
}

const BY_KEY = new Map<string, string>()
for (const [icao, , ...names] of AIRLINES) for (const n of names) BY_KEY.set(airlineKey(n), icao)
const BY_CODE = new Map<string, string>(AIRLINES.flatMap(([icao, iata]) => [[iata, icao], [icao, icao]] as [string, string][]))

/** The ICAO code for an airline's name, or its two- or three-letter code; null if it isn't one we know. */
export const icaoFor = (carrier: string): string | null => BY_CODE.get(carrier.trim().toUpperCase()) ?? BY_KEY.get(airlineKey(carrier)) ?? null

/** "JBU469" for FlightAware, from the airline and number as typed ("JetBlue" + "469", or "B6 469"
 * on its own). null when it can't be exact: an airline not in the table, a number that isn't one, or
 * an airline that disagrees with the code typed in the number. */
export function flightAwareId(carrier: string | null, number: string): string | null {
  const m = number.trim().toUpperCase().match(/^(?:([A-Z]{2,3}|[A-Z]\d|\d[A-Z])[\s-]*)?0*(\d{1,4}[A-Z]?)$/)
  if (!m) return null
  const fromNumber = m[1] ? BY_CODE.get(m[1]) ?? null : null
  if (m[1] && !fromNumber) return null
  const fromCarrier = carrier?.trim() ? icaoFor(carrier) : null
  if (carrier?.trim() && !fromCarrier) return null
  if (fromNumber && fromCarrier && fromNumber !== fromCarrier) return null
  const icao = fromNumber ?? fromCarrier
  return icao ? icao + m[2] : null
}
