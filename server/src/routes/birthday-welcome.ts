import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import { isConnectedApp, ownerBlock, requestKey } from '../auth.ts';
import type { Env } from '../env.ts';
import { stored } from '../i18n.ts';
import { ErrorSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { birthdayIn } from './snapshot.ts';

/** Who may show (and so use up) someone's birthday welcome: their own device, of any access, or a
 * shared everyday-access screen (a wall), which shows it when their day is opened. A parent's
 * full-access device greets only its owner, so opening a kid's day there leaves the kid's welcome
 * for them. Widgets, connected apps and the server's admin key never do. */
async function welcomeBlock(c: Context<{ Bindings: Env }>, id: string): Promise<string | null> {
  const key = await requestKey(c);
  if (!key?.id || key.deviceKind === 'widgets' || (await isConnectedApp(c)) || (key.scope === 'admin' && key.owner !== id)) {
    return stored('error', "Birthday welcomes show on the person's own device or a shared family screen.");
  }
  return ownerBlock(c, id);
}

const refused = {
  400: { description: 'invalid date', content: { 'application/json': { schema: ErrorSchema } } },
  403: { description: 'not this member’s device or a shared screen', content: { 'application/json': { schema: ErrorSchema } } },
  404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
};

export const birthdayWelcomeRoutes = createRouter();
birthdayWelcomeRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/birthday-welcome',
    tags: ['Members'],
    summary: "Claim a member's birthday welcome once per household date across devices. Their own device, or a shared everyday-access screen when opening their day; a full-access device only for its owner. The device that claimed it gets show:true again until it dismisses it. Widgets and connected apps cannot. No points or notifications.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: 'show when this device claimed the birthday welcome today and has not dismissed it', content: { 'application/json': { schema: z.object({ show: z.boolean(), date: z.string(), message: z.string().nullable() }) } } },
      ...refused,
    },
  }),
  async c => {
    const { id } = c.req.valid('param');
    const blocked = await welcomeBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    const member = await c.env.DB.prepare('SELECT birthday, birthday_message FROM members WHERE id = ?').bind(id).first<{ birthday: string | null; birthday_message: string | null }>();
    if (!member) return c.json({ error: 'not found' }, 404);
    const { tz } = await household(c.env.DB);
    const date = todayInTz(tz);
    if (!member.birthday || birthdayIn(member.birthday, Number(date.slice(0, 4))) !== date) return c.json({ show: false, date, message: null }, 200);
    // One atomic statement on Node and D1: a new day's receipt goes to the first caller, and only the
    // device holding today's undismissed receipt matches again. Everyone else changes no row.
    const result = await c.env.DB.prepare(`INSERT INTO birthday_welcomes (member_id, date, key_id, dismissed) VALUES (?, ?, ?, 0)
      ON CONFLICT(member_id) DO UPDATE SET date = excluded.date, key_id = excluded.key_id, dismissed = 0
      WHERE birthday_welcomes.date <> excluded.date OR (birthday_welcomes.key_id = excluded.key_id AND birthday_welcomes.dismissed = 0)`)
      .bind(id, date, (await requestKey(c))!.id).run();
    const show = result.meta.changes > 0;
    return c.json({ show, date, message: show ? member.birthday_message : null }, 200);
  },
);

birthdayWelcomeRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/birthday-welcome/dismiss',
    tags: ['Members'],
    summary: "Mark the birthday welcome this device claimed on `date` as dismissed, so it is not shown again that day. Safe to repeat; another device's or another day's receipt is left alone.",
    security: [{ Bearer: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { 'application/json': { schema: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD') }) } } },
    },
    responses: {
      200: { description: 'dismissed, or nothing of this device’s to dismiss', content: { 'application/json': { schema: z.object({ ok: z.literal(true) }) } } },
      ...refused,
    },
  }),
  async c => {
    const { id } = c.req.valid('param');
    const { date } = c.req.valid('json');
    const blocked = await welcomeBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    await c.env.DB.prepare('UPDATE birthday_welcomes SET dismissed = 1 WHERE member_id = ? AND date = ? AND key_id = ?')
      .bind(id, date, (await requestKey(c))!.id).run();
    return c.json({ ok: true as const }, 200);
  },
);
