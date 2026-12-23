// Demo data for Kinwall Wrapped (GET /api/wrapped/{year}): the demo family's year (Alex, Sam, Maya,
// Leo; pets Mochi and Pepper). The demo runs as a grown-up's device, so home upkeep shows; check-ins
// only on Alex's own year (the demo's own person), never someone else's.
import type { Wrapped } from './types.ts'

const PEOPLE: Record<string, { chores: number; points: number; top: [string, string, number]; streak: number; books: number; rewards: number; reward: [string, string, number] | null; free: number | null; dinner: [string, string]; upkeep: number }> = {
  m1: { chores: 258, points: 0, top: ['Take out the trash', '🗑️', 98], streak: 19, books: 8, rewards: 0, reward: null, free: null, dinner: ['demo-tacos', 'Tuesday Tacos'], upkeep: 13 },
  m2: { chores: 296, points: 0, top: ['Unload the dishwasher', '🍽️', 122], streak: 30, books: 14, rewards: 0, reward: null, free: null, dinner: ['demo-tacos', 'Tuesday Tacos'], upkeep: 18 },
  m3: { chores: 412, points: 3050, top: ['Feed Mochi', '🐕', 190], streak: 41, books: 22, rewards: 14, reward: ['Pick the movie', '🎬', 6], free: 720, dinner: ['demo-tacos', 'Tuesday Tacos'], upkeep: 0 },
  m4: { chores: 318, points: 2210, top: ['Walk Mochi', '🦮', 201], streak: 23, books: 19, rewards: 12, reward: ['Ice cream trip', '🍦', 5], free: 900, dinner: ['demo-ramen', 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon'], upkeep: 0 },
}

const empty = (year: number, memberId: string | null): Wrapped => ({
  year, memberId, computedAt: new Date().toISOString(), chores: null, topChore: null, streak: null, dinners: null, favoriteDinner: null,
  books: null, rewards: null, freeTimeMinutes: null, trips: null, calendar: null, pets: null, home: null, checkIns: null,
})

export async function mockWrapped(year: number, memberId: string | null): Promise<Wrapped> {
  const p = memberId ? PEOPLE[memberId] : null
  if (memberId && !p) throw new Error('There is no year in review for that.')
  if (p) return {
    ...empty(year, memberId),
    chores: { done: p.chores, points: p.points, members: [] },
    topChore: { title: p.top[0], emoji: p.top[1], count: p.top[2] },
    streak: { days: p.streak, from: `${year}-03-02`, to: new Date(Date.UTC(year, 2, 1 + p.streak)).toISOString().slice(0, 10) },
    books: { finished: p.books, pages: p.books * 210, members: [] },
    rewards: p.rewards ? { picked: p.rewards, top: p.reward && { title: p.reward[0], emoji: p.reward[1], count: p.reward[2] } } : null,
    freeTimeMinutes: p.free,
    favoriteDinner: { recipeId: p.dinner[0], title: p.dinner[1], count: 38 },
    trips: { trips: 2, nights: 8, outings: 9 },
    home: p.upkeep ? { jobs: p.upkeep, spentCents: p.upkeep * 4000 } : null,
    checkIns: memberId === 'm1' ? { days: 198 } : null,
  }
  return {
    ...empty(year, null),
    chores: { done: 1284, points: 9870, members: ['m1', 'm2', 'm3', 'm4'].map(id => ({ memberId: id, count: PEOPLE[id].chores })) },
    streak: { days: 64, from: `${year}-03-02`, to: `${year}-05-04` },
    // A meal-kit family: mostly one-off recipes, a few real repeats, Tex-Mex the flavor that kept coming back.
    dinners: { cooked: 286, newRecipes: 112, top: [{ title: 'Tuesday Tacos', recipeId: 'demo-tacos', count: 12 }, { title: 'Mac and cheese', recipeId: null, count: 7 }, { title: 'Sheet-pan chicken', recipeId: null, count: 4 }], flavor: { name: 'Tex-Mex', dinners: 31 }, bestNew: { title: 'Cheesy Tex-Mex Ramen Skillet with 2x Bacon', recipeId: 'demo-ramen', stars: 4.8 }, kits: 118, takeout: 41 },
    books: { finished: 63, pages: 14280, members: ['m1', 'm2', 'm3', 'm4'].map(id => ({ memberId: id, count: PEOPLE[id].books })) },
    rewards: { picked: 46, top: { title: 'Pick the movie', emoji: '🎬', count: 11 } },
    freeTimeMinutes: 2280,
    trips: { trips: 2, nights: 8, outings: 14 },
    calendar: { events: 1101, months: [74, 68, 86, 92, 99, 84, 63, 61, 95, 212, 88, 79], busiestDay: { date: `${year}-10-18`, events: 6 } },
    pets: [{ memberId: 'pet1', tasks: 702 }, { memberId: 'pet2', tasks: 365 }],
    home: { jobs: 31, spentCents: 124000 },
  }
}
