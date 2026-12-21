import type { MiddlewareHandler } from 'hono';
import type { Env } from './env.ts';
import { validIds } from './pets.ts';

/** A pet can be a subject, never a person acting, earning, voting or owning a device.
 * Keep this boundary shared by REST and MCP (which calls the same routes). */
export const petAccess: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const path = c.req.path;
  const humanPath = path.match(/^\/api\/stickers\/scrapbook\/([^/]+)/) ?? path.match(/^\/api\/school\/kids\/([^/]+)/) ?? path.match(/^\/api\/(?:routine-mode|routine-apps)\/([^/]+)/)
    ?? path.match(/^\/api\/members\/([^/]+)\/(?:points|stats|battery|temp-check|check-in|journal|day-started|reward-goal|countdown)(?:\/|$)/);
  if (humanPath && await c.env.DB.prepare("SELECT 1 FROM members WHERE id = ? AND kind = 'pet'").bind(decodeURIComponent(humanPath[1])).first()) return c.json({ error: 'Choose a person in your family.' }, 400);
  if (!['POST', 'PATCH', 'PUT'].includes(c.req.method) || !c.req.header('Content-Type')?.includes('application/json')) return next();
  // Import validates complete relationships separately before writing its transaction.
  if (path === '/api/import') return next();
  const input: unknown = await c.req.json().catch(() => null);
  const actorIds: string[] = [];
  const subjects = /^\/api\/(?:members|events|calendars|contacts|photos|medications)(?:\/|$)/.test(path);
  const tracker = /^\/api\/trackers(?:\/|$)/.test(path);
  const subjectKeys = new Set(['memberId', 'memberIds']);
  const humanKeys = new Set(['owner', 'member', 'memberId', 'memberIds', 'eligibleMemberIds', 'eaterIds', 'cookId', 'assigneeMemberId', 'doneBy', 'createdBy', 'voterId', 'fromMemberId', 'toMemberId', 'selectedMemberIds']);
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (humanKeys.has(key) && !((subjects || tracker && (input as { kind?: string })?.kind !== 'reading') && subjectKeys.has(key))) {
        for (const id of Array.isArray(item) ? item : [item]) if (typeof id === 'string' && id !== 'shared') actorIds.push(id);
      } else if (item && typeof item === 'object' && !subjectKeys.has(key)) visit(item);
    }
  };
  visit(input);
  if (actorIds.length) {
    // Existing route validation handles missing IDs; only pet identity is rejected here.
    const pet = await c.env.DB.prepare("SELECT id FROM members WHERE kind = 'pet' AND id IN (SELECT value FROM json_each(?)) LIMIT 1").bind(JSON.stringify(actorIds)).first();
    if (pet) return c.json({ error: 'Choose a person in your family.' }, 400);
  }
  const pets = (input as { petIds?: unknown } | null)?.petIds;
  if (Array.isArray(pets) && (!pets.every(id => typeof id === 'string') || !(await validIds(c.env.DB, pets, 'pet')))) return c.json({ error: 'Choose pets in your family.' }, 400);
  return next();
};
