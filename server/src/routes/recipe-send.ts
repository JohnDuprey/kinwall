// Send a recipe to people in the family: a bell note ("Alex shared a recipe: Tuesday Tacos") on their own
// devices, tapping it opens the recipe. Anyone may send, kids too ("can we have this?"), as themselves;
// a wall screen says who's sending. An optional note follows the announcement rules (no links, short,
// and not while a parent has paused that person's posting). No thread, no replies.
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { people } from '../pets.ts';
import { changedBy, type ChangedBy } from '../auth.ts';
import { ErrorSchema } from '../schemas.ts';
import { hasLink } from '../links.ts';
import { familyLang, perLang, words } from '../i18n.ts';
import { isNight, loadSubs, notBy, recordNotification, sendToSub, type PushSubRow } from '../notify.ts';
import { parseIds, readFeatures } from './settings.ts';
import { actingMember } from './newscast.ts';
import { hostTimezone, waitUntil, type Env, type WaitCtx } from '../env.ts';
import type { KinwallDb } from '../db.ts';

export const recipeSendRoutes = createRouter();

export const NOTE_MAX = 140;
const SendInputSchema = z.object({
  to: z.array(z.string()).max(50).default([]).openapi({ description: 'Who gets it: people in the family (never pets). Empty: everyone but the sender' }),
  note: z.string().trim().max(NOTE_MAX).refine((t) => !hasLink(t), "Links can't go in a note.").optional().openapi({ description: `A short note shown with it (up to ${NOTE_MAX} characters, no links)` }),
  memberId: z.string().optional().openapi({ description: "Who's sending. A person's own device always sends as them; a wall screen must say" }),
}).openapi('RecipeSendInput');

/** The devices a sent recipe pushes to: the recipients' own (a device whose key belongs to them), never
 * the sender's, and only where "Recipes sent to you" is on. A shared wall gets it in its bell, not as a push. */
export async function recipeSendSubs(db: KinwallDb, to: string[], by: ChangedBy): Promise<PushSubRow[]> {
  const [mine, ...binds] = notBy(by);
  const subs = await loadSubs(db, 'k.owner IN (SELECT value FROM json_each(?))' + (mine ? ' AND ' + mine : ''), JSON.stringify(to), ...binds);
  return subs.filter((s) => { try { return JSON.parse(s.prefs || '{}').sharedRecipes !== false; } catch { return true; } });
}

/** Pushes after the response; during the family's night hours (when reminders are held) it waits in the bell. */
function pushSent(env: Env, ctx: WaitCtx | undefined, to: string[], by: ChangedBy, payload: (lang: Parameters<typeof words>[0]) => { title: string; body: string; url: string; tag: string }) {
  waitUntil(ctx, (async () => {
    const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('nightHoldReminders', 'quietFrom', 'quietTo', 'timezone')").all<{ key: string; value: string }>();
    const prefs = new Map(results.map((r) => [r.key, r.value]));
    if (prefs.get('nightHoldReminders') !== 'false' && isNight(prefs.get('quietFrom'), prefs.get('quietTo'), new Date(), prefs.get('timezone') ?? hostTimezone())) return;
    for (const sub of await recipeSendSubs(env.DB, to, by)) await sendToSub(env, env.DB, sub, payload);
  })());
}

recipeSendRoutes.openapi(createRoute({
  method: 'post', path: '/api/recipes/{id}/send', middleware: [people('body:to'), people('body:memberId')] as const, tags: ['Meals'],
  summary: "Send a recipe to people in the family: a note in their bell and a push on their own devices (\"Alex shared a recipe: Tuesday Tacos\"), opening the recipe. Any device of the family; a person's own device sends as them, a wall screen names who's sending",
  security: [{ Bearer: [] }],
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: SendInputSchema } } } },
  responses: {
    200: { description: 'sent', content: { 'application/json': { schema: z.object({ to: z.array(z.string()) }) } } },
    400: { description: "invalid, a pet, no one to send it to, or no one picked as the sender", content: { 'application/json': { schema: ErrorSchema } } },
    403: { description: "sending as someone else from a person's own device, or a note while their posting is paused", content: { 'application/json': { schema: ErrorSchema } } },
    404: { description: 'recipe not found, or Meals is turned off', content: { 'application/json': { schema: ErrorSchema } } },
  },
}), async (c) => {
  const db = c.env.DB;
  if (!(await readFeatures(db)).meals) return c.json({ error: 'Meals is turned off in Settings → General → Features' }, 404);
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');
  const recipe = await db.prepare('SELECT id, name FROM recipes WHERE id = ? AND archived = 0').bind(id).first<{ id: string; name: string }>();
  if (!recipe) return c.json({ error: 'recipe not found' }, 404);
  const who = await actingMember(c, body.memberId, 'sends');
  if ('error' in who) return c.json({ error: who.error }, who.status);
  const note = body.note || undefined;
  if (note) {
    const paused = parseIds((await db.prepare("SELECT value FROM settings WHERE key = 'newscastPostingPaused'").first<{ value: string }>())?.value);
    if (paused.includes(who.id)) return c.json({ error: `${who.name} is taking a break from posting for now. A parent can turn it back on in Settings.` }, 403);
  }
  // Everyone: the family's people (not pets or helpers); either way never the sender.
  const everyone = body.to.length ? body.to : (await db.prepare("SELECT id FROM members WHERE kind = 'person' AND helper = 0").all<{ id: string }>()).results.map((m) => m.id);
  const to = [...new Set(everyone)].filter((m) => m !== who.id);
  if (!to.length) return c.json({ error: 'Pick someone to send it to.' }, 400);
  const by = { ...(await changedBy(c)), memberId: who.id };
  const url = `/#/meals?recipe=${encodeURIComponent(recipe.id)}`;
  const payload = perLang((lang) => {
    const { t } = words(lang);
    return { title: t('{name} shared a recipe: {recipe}', { name: who.name, recipe: recipe.name }), body: note ?? '', url, tag: 'recipe:' + recipe.id };
  });
  const { title } = payload(await familyLang(db));
  await recordNotification(db, { kind: 'meal', title, body: note ?? null, url, memberIds: to, source: c.req.header('X-Kinwall-Source') === 'mcp' ? 'mcp' : 'api', by });
  let ctx: WaitCtx | undefined;
  try { ctx = c.executionCtx; } catch { ctx = undefined; }
  pushSent(c.env, ctx, to, by, payload);
  return c.json({ to }, 200);
});
