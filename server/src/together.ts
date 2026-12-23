// Together goal and personal best (routes/together.ts): pure week math over approved chores.
// The family works toward one number together; each person only ever sees themselves against their
// own past weeks. Nothing here ranks people or says who did least.

export const BEST_WEEKS = 12; // ponytail: personal best and the streak look back 12 weeks; a longer look needs a weekly rollup

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** The first day of `date`'s week (weekStart 0 Sunday, 1 Monday). */
export function weekOf(date: string, weekStart: number): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow - weekStart + 7) % 7));
}

/** The first day `BEST_WEEKS` weeks before this one: the oldest day progress reads. */
export const lookbackFrom = (today: string, weekStart: number) => addDays(weekOf(today, weekStart), -7 * BEST_WEEKS);

export type DayCount = { date: string; memberId: string; n: number };

export function togetherProgress(rows: DayCount[], people: string[], today: string, weekStart: number, target: number) {
  const from = weekOf(today, weekStart);
  const byWeek = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!people.includes(r.memberId)) continue;
    const w = weekOf(r.date, weekStart);
    const m = byWeek.get(w) ?? new Map<string, number>();
    m.set(r.memberId, (m.get(r.memberId) ?? 0) + r.n);
    byWeek.set(w, m);
  }
  const total = (w: string) => [...(byWeek.get(w)?.values() ?? [])].reduce((s, x) => s + x, 0);
  const done = total(from);
  const met = done >= target;
  let streak = 0;
  for (let i = 1; i <= BEST_WEEKS && total(addDays(from, -7 * i)) >= target; i++) streak++;
  if (met) streak++;
  const past = Array.from({ length: BEST_WEEKS }, (_, i) => addDays(from, -7 * (i + 1)));
  const members = people.map((id) => ({
    memberId: id,
    thisWeek: byWeek.get(from)?.get(id) ?? 0,
    best: Math.max(0, ...past.map((w) => byWeek.get(w)?.get(id) ?? 0)),
  }));
  return { from, to: addDays(from, 6), done, met, streak, members };
}
