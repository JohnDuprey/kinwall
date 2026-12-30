import type { WeatherDay } from './types.ts'

/** Display the available daily temperatures without inventing a value for a missing end. */
export function temperatureRange({ high, low }: Pick<WeatherDay, 'high' | 'low'>): string {
  return [high, low].filter(t => t != null).map(t => `${t}°`).join('/')
}

/** Today's forecast. The Board's data keeps yesterday's date until it reloads after midnight, so the
    household's clock moves the day on; it never goes behind the server's day. */
export function forecastToday(days: WeatherDay[], boardDay: string, clockDay: string): WeatherDay | undefined {
  const today = clockDay > boardDay ? clockDay : boardDay
  return days.find(d => d.date === today)
}
