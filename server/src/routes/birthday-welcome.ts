import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { isConnectedApp, ownerBlock, requestKey } from '../auth.ts';
import { ErrorSchema } from '../schemas.ts';
import { household, todayInTz } from './members.ts';
import { birthdayIn } from './snapshot.ts';

export const birthdayWelcomeRoutes = createRouter();
birthdayWelcomeRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/api/members/{id}/birthday-welcome',
    tags: ['Members'],
    summary: "Claim a member's birthday welcome once per household date across devices. Own devices for their owner; shared family devices when opening their day. Widgets and connected apps cannot consume it. No points or notifications.",
    security: [{ Bearer: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: 'show only when this call claimed the birthday welcome', content: { 'application/json': { schema: z.object({ show: z.boolean(), date: z.string(), message: z.string().nullable() }) } } },
      403: { description: 'not this member’s device', content: { 'application/json': { schema: ErrorSchema } } },
      404: { description: 'not found', content: { 'application/json': { schema: ErrorSchema } } },
    },
  }),
  async c => {
    const { id } = c.req.valid('param');
    const key = await requestKey(c);
    if (key?.deviceKind === 'widgets' || await isConnectedApp(c)) return c.json({ error: 'Birthday welcomes are for family devices.' }, 403);
    const blocked = await ownerBlock(c, id);
    if (blocked) return c.json({ error: blocked }, 403);
    const member = await c.env.DB.prepare('SELECT birthday, birthday_message FROM members WHERE id = ?').bind(id).first<{ birthday: string | null; birthday_message: string | null }>();
    if (!member) return c.json({ error: 'not found' }, 404);
    const { tz } = await household(c.env.DB);
    const date = todayInTz(tz);
    if (!member.birthday || birthdayIn(member.birthday, Number(date.slice(0, 4))) !== date) return c.json({ show: false, date, message: null }, 200);
    // Atomic on Node and D1: only one simultaneous open can receive show:true.
    const result = await c.env.DB.prepare(`INSERT INTO birthday_welcomes (member_id, date) VALUES (?, ?)
      ON CONFLICT(member_id) DO UPDATE SET date = excluded.date WHERE birthday_welcomes.date <> excluded.date`)
      .bind(id, date).run();
    return c.json({ show: result.meta.changes > 0, date, message: result.meta.changes > 0 ? member.birthday_message : null }, 200);
  },
);
