// Kinwall Wrapped's pure parts (routes/wrapped.ts does the reading): the longest run of days in a
// row, nights away on a trip, and narrowing a year's numbers to who's looking.
import type { z } from '@hono/zod-openapi';
import type { WrappedSchema } from './schemas.ts';

export type Wrapped = z.infer<typeof WrappedSchema>;

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY_MS;

/** The longest run of consecutive days among `dates` (household days, any order, repeats fine). */
export function longestRun(dates: string[]): { days: number; from: string; to: string } | null {
  const sorted = [...new Set(dates)].sort();
  if (!sorted.length) return null;
  let best = { days: 1, from: sorted[0], to: sorted[0] };
  let start = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (dayNum(sorted[i]) - dayNum(sorted[i - 1]) !== 1) start = sorted[i];
    const days = dayNum(sorted[i]) - dayNum(start) + 1;
    if (days > best.days) best = { days, from: start, to: sorted[i] };
  }
  return best;
}

/** Nights of a trip (startDate..endDate) that fall in `year`: the night of each day before the end. */
export function nightsIn(year: number, startDate: string, endDate: string): number {
  const from = Math.max(dayNum(startDate), dayNum(`${year}-01-01`));
  const to = Math.min(dayNum(endDate), dayNum(`${year + 1}-01-01`));
  return Math.max(0, Math.round(to - from));
}

export type Viewer = {
  /** A grown-up's device (full access, or a grown-up's own paired device): may see what things cost. */
  grownUp: boolean;
  /** The person whose year it is, on their own device: may see their check-ins. */
  self: boolean;
};

/** What the one asking may see. Money (home upkeep) is for grown-ups only, so never on a wall or a
 * kid's device; check-ins are for the person themself only, even from a parent's device. */
export function forViewer(w: Wrapped, viewer: Viewer): Wrapped {
  return { ...w, home: viewer.grownUp ? w.home : null, checkIns: viewer.self ? w.checkIns : null };
}

/** How long a year's numbers are kept before they're worked out again. Once worked out a month
 * after the year ended (late entries for December are in by then), they're kept for good. */
export const FRESH_MS = 6 * 60 * 60 * 1000;
export const cacheFresh = (year: number, computedAt: string, now: Date) =>
  computedAt >= `${year + 1}-02-01` || now.getTime() - Date.parse(computedAt) < FRESH_MS;

type Features = { chores: boolean; meals: boolean; trackersReading: boolean; outings: boolean; trips: boolean; upkeep: boolean; checkIns: boolean };

/** Leaves out the parts of a year whose feature is off now (the kept numbers don't change). */
export function forSettings(w: Wrapped, f: Features, rewardsEnabled: boolean): Wrapped {
  const trips = w.trips && (f.trips || f.outings) ? { trips: f.trips ? w.trips.trips : 0, nights: f.trips ? w.trips.nights : 0, outings: f.outings ? w.trips.outings : 0 } : null;
  return {
    ...w,
    chores: f.chores ? w.chores : null, topChore: f.chores ? w.topChore : null, streak: f.chores ? w.streak : null, freeTimeMinutes: f.chores ? w.freeTimeMinutes : null,
    rewards: f.chores && rewardsEnabled ? w.rewards : null,
    dinners: f.meals ? w.dinners : null, favoriteDinner: f.meals ? w.favoriteDinner : null,
    books: f.trackersReading ? w.books : null,
    trips: trips && (trips.trips || trips.outings) ? trips : null,
    pets: f.chores || f.upkeep ? w.pets : null,
    home: f.upkeep ? w.home : null,
    checkIns: f.checkIns ? w.checkIns : null,
  };
}

/** The year a Wrapped is about on `today` (a household day): this year from Dec 20 (while the
 * year finishes; the cache keeps it current), else last year. */
export function wrappedYear(today: string): number {
  const y = Number(today.slice(0, 4));
  return today.slice(5) >= '12-20' ? y : y - 1;
}
