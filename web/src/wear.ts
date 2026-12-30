// What to wear (the Board's card): plain rules on the day's forecast. Pure, so web/test/wear.test.ts
// covers it.
import { msg } from './i18n.ts'
import type { Weather, WeatherDay } from './types.ts'

const LAYERS = {
  coat: { emoji: '🧥', label: msg('Warm coat') },
  jacket: { emoji: '🧥', label: msg('Jacket') },
  sweater: { emoji: '👕', label: msg('Sweater or long sleeves') },
  tshirt: { emoji: '👕', label: msg('T-shirt') },
  shorts: { emoji: '🩳', label: msg('Shorts and T-shirt') },
  gloves: { emoji: '🧤', label: msg('Hat and gloves') },
  umbrella: { emoji: '☂️', label: msg('Take an umbrella') },
  boots: { emoji: '🥾', label: msg('Snow boots') },
  sunhat: { emoji: '🧢', label: msg('Sun hat') },
}
export type WearId = keyof typeof LAYERS
export interface Wear { id: WearId; emoji: string; label: string }

// WMO weather codes (server/src/routes/weather.ts).
const SNOW = [71, 73, 75, 77, 85, 86]
const RAIN = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]
const SUNNY = [0, 1]

/** What to put on for a day: the main layer by its high, then what the rain, snow, cold or sun add. */
export function wearFor(day: Pick<WeatherDay, 'high' | 'low' | 'celsius' | 'code' | 'rainChance'>, unit: Weather['unit']): Wear[] {
  // An older server only sends rounded display temperatures.
  const toCelsius = (t: number | null) => t !== null && unit === 'fahrenheit' ? (t - 32) * 5 / 9 : t
  const { high, low } = day.celsius ?? { high: toCelsius(day.high), low: toCelsius(day.low) }
  const snow = SNOW.includes(day.code)
  const ids: WearId[] = []
  if (high !== null) {
    ids.push(high < 8 ? 'coat' : high < 15 ? 'jacket' : high < 21 ? 'sweater' : high < 27 ? 'tshirt' : 'shorts')
    if (high < 8 && low !== null && low <= 0) ids.push('gloves')
  }
  if (snow) ids.push('boots')
  else if (RAIN.includes(day.code) || (day.rainChance ?? 0) >= 50) ids.push('umbrella')
  if (high !== null && high >= 21 && SUNNY.includes(day.code)) ids.push('sunhat')
  return ids.map(id => ({ id, ...LAYERS[id] }))
}
