import {loadAway,type AwayContext} from '../away.ts';
import {schoolworkOff} from '../school-days.ts';
import { schoolworkVisibleSql } from '../schoolwork.ts';
import { goalPeriod, readChoreGoal, shiftGoalDate } from '../chore-goal.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { Env } from '../env.ts';
import { household, todayInTz, weekStartDate } from './members.ts';
import { dueDates } from './chores.ts';
import type { ChoreRow } from './chores.ts';
import { LeaderboardEntrySchema } from '../schemas.ts';
import { FAMILY_SQL } from '../family.ts';

export const leaderboardRoutes = createRouter();

type MemberRow = { id: string; name: string; color: string; avatar: string | null; sort: number };
type CompletionRow = { chore_id: string; date: string; member_id: string | null; points_awarded: number | null };

// ponytail: fixed lookback cap - a streak longer than this just reports 60; page through history
// instead of widening the window if a household ever wants a longer streak to actually show.
const STREAK_LOOKBACK_DAYS = 60;

function monthStartDate(tz: string, at = new Date()): string {
  const [y, m] = todayInTz(tz, at).split('-');
  return `${y}-${m}-01`;
}

export function addDaysStr(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

// The streak (🔥) is the number of *done* days walking back from today, where:
// - a day with nothing due for this member is skipped (neither counts nor breaks);
// - a done day (every chore assigned to the member and due that day was completed, by anyone)
//   adds 1;
// - today, if not finished yet, is skipped (the day isn't over);
// - any other day with something left undone is a *missed* day. A missed day is forgiven (skipped,
//   adds nothing) when, counting it, there are at most `graceDays` missed days in the 7 calendar
//   days starting at it (it and the 6 days after). Otherwise the streak stops there.
// Checking the window that starts at each miss is the same as "no rolling 7-day window holds more
// than graceDays misses", since every window's misses fit in the window starting at its earliest one.
// graceDays = 0 is the strict rule: any missed day ends the streak.
export function computeStreak(memberChores: ChoreRow[], completedKeys: Set<string>, tz: string, today: string, graceDays = 0): number {
  return streakStats(memberChores, completedKeys, tz, today, graceDays).current;
}

// The same walk over `days` days, carried on past each miss that ends a run: `current` is the
// first run (computeStreak), `best` the longest one - so a profile's best streak follows the
// leaderboard's rule, grace days included. A run ended by a miss starts again the day before it.
export function streakStats(memberChores: ChoreRow[], completedKeys: Set<string>, tz: string, today: string, graceDays = 0, days = STREAK_LOOKBACK_DAYS, policy?:{memberId:string;away:AwayContext;schoolOff:(row:{id:string},date:string)=>boolean}) {
  const first = addDaysStr(today, 1 - days);
  // Flexible goals are judged at interval end; freely chosen rest days never break a streak.
  completedKeys = new Set(completedKeys);
  // Bridge long trips without expanding every chore's recurrence through thousands of excused
  // days. Keep-due exceptions still participate in the normal streak rules.
  const ranges: {from:string;to:string}[] = [];
  for (let date = first; date <= today; date = addDaysStr(date, 1)) {
    if (policy?.away.isAway(policy.memberId,date) && !policy.away.rules.some(r => r.kind === 'keep' && r.from_member_id === policy.memberId && r.start_date <= date && r.end_date >= date)) continue;
    const last = ranges.at(-1);
    if (last && addDaysStr(last.to,1) === date) last.to = date;
    else ranges.push({from:date,to:date});
  }
  const due = memberChores.map(c => {
    const dates = new Set(ranges.flatMap(range => [...dueDates(c, range.from, range.to, tz)]).filter(date=>!policy || (!!c.member_id&&policy.away.forMember(c,date,policy.memberId)&&!policy.schoolOff(c,date))));
    const goal = readChoreGoal(c.repeat_goal);
    if (!goal || !c.due_date) return { id: c.id, on: dates };
    const on = new Set<string>();
    for (const date of dates) {
      const period = goalPeriod(goal, c.due_date, date);
      if (date !== period.to) continue;
      if(policy && policy.away.touches(policy.memberId,period.from,period.to))continue;
      const countFrom = c.due_date > period.from ? c.due_date : period.from;
      if (countFrom < first) continue; // the streak's history window cannot judge a partial interval
      on.add(date);
      let count = 0;
      for (let day = countFrom; day <= period.to; day = shiftGoalDate(day, 1)) if (completedKeys.has(`${c.id}:${day}`)) count++;
      if (count >= goal.times) completedKeys.add(`${c.id}:${date}`);
      else completedKeys.delete(`${c.id}:${date}`);
    }
    return { id: c.id, on };
  });
  let current: number | null = null;
  let best = 0;
  let streak = 0;
  let missed: string[] = []; // forgiven misses in this run, newest first
  const dueDays = [...new Set(due.flatMap(c => [...c.on]))].sort().reverse();
  for (const date of dueDays) {
    const dueToday = due.filter((c) => c.on.has(date));
    if (dueToday.length === 0) continue;
    if (dueToday.every((c) => completedKeys.has(`${c.id}:${date}`))) streak++;
    else if (date !== today) {
      const windowEnd = addDaysStr(date, 6);
      if (missed.filter((d) => d <= windowEnd).length + 1 <= graceDays) missed.push(date);
      else {
        current ??= streak;
        best = Math.max(best, streak);
        streak = 0;
        missed = [];
      }
    }
  }
  best = Math.max(best, streak);
  return { current: current ?? streak, best };
}

leaderboardRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/leaderboard',
    tags: ['Chores'],
    summary: 'Chore leaderboard: points, completions and streaks by member',
    security: [{ Bearer: [] }],
    request: { query: z.object({ period: z.enum(['today', 'week', 'month']).optional() }) },
    responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.array(LeaderboardEntrySchema) } } } },
  }),
  async (c) => {
    const { period = 'week' } = c.req.valid('query');
    const { tz, weekStart } = await household(c.env.DB);
    const graceRow = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'streakGraceDays'").first<{ value: string }>();
    const graceDays = Number(graceRow?.value ?? 1);
    const today = todayInTz(tz);
    const periodFrom = period === 'today' ? today : period === 'week' ? weekStartDate(tz, weekStart) : monthStartDate(tz);
    const away=await loadAway(c.env.DB,addDaysStr(today,-36600),today);
    const {results:streakMembers}=await c.env.DB.prepare('SELECT id FROM members').all<{id:string}>();
    const starts=streakMembers.map(m=>away.streakStart(m.id,today));
    const windowFrom = starts.sort()[0]??addDaysStr(today,-STREAK_LOOKBACK_DAYS);

    const { results: members } = await c.env.DB.prepare(`SELECT id, name, color, avatar, sort FROM members WHERE ${FAMILY_SQL} ORDER BY sort, name`).all<MemberRow>();
    const { results: chores } = await c.env.DB.prepare(`SELECT * FROM chores WHERE ${schoolworkVisibleSql()} AND active = 1`).all<ChoreRow>();
    const { results: completions } = await c.env.DB.prepare("SELECT chore_id, date, member_id, points_awarded FROM chore_completions WHERE date >= ? AND date <= ? AND status = 'approved'")
      .bind(windowFrom, today)
      .all<CompletionRow>();
    // Bonus points a parent gave (routes/bonus-points.ts) count toward points, never completions or streaks.
    const { results: bonus } = await c.env.DB.prepare("SELECT member_id, SUM(amount) AS points FROM point_entries WHERE reason = 'bonus' AND ref >= ? AND ref <= ? GROUP BY member_id")
      .bind(periodFrom, today)
      .all<{ member_id: string; points: number }>();
    const bonusBy = new Map(bonus.map((r) => [r.member_id, Number(r.points)]));

    const choresById = new Map(chores.map((row) => [row.id, row]));
    const completedKeys = new Set(completions.map((row) => `${row.chore_id}:${row.date}`)); // any completion of that chore that day
    const choresByMember = new Map<string, ChoreRow[]>();
    for (const row of chores) {
      if (!row.member_id) continue;
      const list = choresByMember.get(row.member_id) ?? [];
      list.push(row);
      choresByMember.set(row.member_id, list);
    }

    const noSchool=await schoolworkOff(c.env.DB,windowFrom,today,chores);
    const entries = members.map((m) => {
      let points = bonusBy.get(m.id) ?? 0;
      let completed = 0;
      for (const row of completions) {
        if (row.member_id !== m.id || row.date < periodFrom || row.date > today) continue;
        if (!choresById.has(row.chore_id)) continue;
        points += row.points_awarded ?? 0;
        completed++;
      }
      const first=away.streakStart(m.id,today);
      const streak = streakStats(chores, completedKeys, tz, today, graceDays,Math.round((Date.parse(today)-Date.parse(first))/86400000)+1,{memberId:m.id,away,schoolOff:noSchool}).current;
      return { memberId: m.id, name: m.name, color: m.color, avatar: m.avatar, points, completed, streak };
    });

    entries.sort((a, b) => b.points - a.points || b.completed - a.completed || a.name.localeCompare(b.name));
    let rank = 1;
    const ranked = entries.map((e, i) => {
      if (i > 0 && !(e.points === entries[i - 1].points && e.completed === entries[i - 1].completed)) rank = i + 1;
      return { ...e, rank };
    });

    return c.json(ranked, 200);
  },
);
