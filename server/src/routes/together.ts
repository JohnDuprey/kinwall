// Together goal and personal best (docs/using/chores.md#together-goal): one weekly goal for the whole
// family ("30 chores this week → pizza and a movie") and, for each person, this week beside their
// own best week. Counts approved chores done by people (pets never act or earn). Points-free: Kinwall
// gives nothing for meeting the goal; the reward is what the family agreed on. Never ranks anyone
// and never says who did least: the goal shows only the family's total and how many are left.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import type { KinwallDb } from '../db.ts';
import { stored } from '../i18n.ts';
import { deviceOwner } from '../auth.ts';
import { ErrorSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { readSettings } from './settings.ts';
import { lookbackFrom, togetherProgress, type DayCount } from '../together.ts';

export const togetherRoutes = createRouter();

export const TogetherSchema = z
  .object({
    from: z.string().openapi({ description: 'First day of this week (YYYY-MM-DD), in the household week.' }),
    to: z.string(),
    goal: z
      .object({
        chores: z.number().int().openapi({ description: 'The weekly goal.' }),
        reward: z.string().nullable(),
        done: z.number().int().openapi({ description: 'Chores the family has done together this week.' }),
        met: z.boolean(),
        streak: z.number().int().openapi({ description: 'Weeks in a row the family met the goal (up to 12 back, this week included once met).' }),
      })
      .nullable()
      .openapi({ description: 'null while the together goal is off.' }),
    best: z
      .array(z.object({ memberId: z.string(), thisWeek: z.number().int(), best: z.number().int().openapi({ description: 'Their own best week of the last 12 before this one.' }) }))
      .nullable()
      .openapi({ description: "Each person's own numbers, in the family's member order; null while personal best is off. A person's own device gets only theirs." }),
  })
  .openapi('Together');

/** This week's together goal and personal bests, as of `now`; null while both are off or Chores is. */
export async function readTogether(db: KinwallDb, now: Date, only: string | null = null): Promise<z.infer<typeof TogetherSchema> | null> {
  const [settings, { tz }] = await Promise.all([readSettings(db), household(db)]);
  const goal = settings.togetherGoal;
  if (!settings.features.chores || (!goal.on && !settings.personalBest)) return null;
  const today = todayInTz(tz, now);
  const [peopleRes, countsRes] = await db.batch<unknown>([
    db.prepare("SELECT id FROM members WHERE kind = 'person' ORDER BY sort, created_at"),
    db.prepare("SELECT date, member_id AS memberId, COUNT(*) AS n FROM chore_completions WHERE status = 'approved' AND member_id IS NOT NULL AND date BETWEEN ? AND ? GROUP BY date, member_id").bind(lookbackFrom(today, settings.weekStart), today),
  ]);
  const people = (peopleRes.results as { id: string }[]).map((m) => m.id);
  const p = togetherProgress(countsRes.results as DayCount[], people, today, settings.weekStart, goal.chores);
  return {
    from: p.from,
    to: p.to,
    goal: goal.on ? { chores: goal.chores, reward: goal.reward, done: p.done, met: p.met, streak: p.streak } : null,
    best: settings.personalBest ? p.members.filter((m) => !only || m.memberId === only) : null,
  };
}

togetherRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/together',
    tags: ['Chores'],
    summary: "This week's together goal and personal bests",
    description:
      "The family's weekly goal (approved chores by people, never pets) with this week's total, whether it's met and the weeks-in-a-row streak; and each person's chores this week beside their own best week. Never a ranking. A person's own device (a kid's tablet) gets only its own personal best. 404 while Chores is off or both are off. Points-free: meeting the goal gives no points.",
    security: [{ Bearer: [] }],
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema: TogetherSchema } } },
      404: { description: 'Chores, or both the together goal and personal best, are off', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async (c) => {
    const t = await readTogether(c.env.DB, new Date(), await deviceOwner(c));
    return t ? c.json(t, 200) : c.json({ error: stored('error', 'The together goal is turned off.') }, 404);
  },
);
