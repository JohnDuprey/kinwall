import { html } from 'hono/html';
import { headerLang, words } from '../i18n.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { ErrorSchema } from '../schemas.ts';
import { makeStayLink, openStayLink, StayDestination } from '../stay-links.ts';
import { STAY_LINK_PATH } from '../stay-link-address.ts';

export const stayLinkRoutes = createRouter();
const json = (schema: z.ZodTypeAny, description: string) => ({ description, content: { 'application/json': { schema } } });
const body = <T extends z.ZodTypeAny>(schema: T) => ({ body: { content: { 'application/json': { schema } } } });

stayLinkRoutes.openapi(createRoute({
  method: 'get', path: STAY_LINK_PATH, tags: ['Trips'], summary: 'Neutral landing document for a place-to-stay link',
  responses: { 200: { description: 'The same non-indexable page for all links', content: { 'text/html': { schema: z.string() } } } },
}), c => {
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'no-store');
  const lang = headerLang(c.req.header('Accept-Language')) ?? 'en';
  const { t } = words(lang);
  c.header('Vary', 'Accept-Language');
  return c.html(html`<!doctype html>
<html lang="${lang}" style="color-scheme: light dark;"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Kinwall</title>
<script src="/stay-link.js" defer></script></head>
<body><main><h1>Kinwall</h1><p>${t('Open this link in your family’s Kinwall.')}</p></main></body></html>`);
});

stayLinkRoutes.openapi(createRoute({
  method: 'post', path: '/api/trips/{id}/stay-links', tags: ['Trips'], summary: 'Make a navigation link for a visible place to stay',
  security: [{ Bearer: [] }],
  request: { params: z.object({ id: z.string().max(100) }), ...body(z.object({ kind: z.enum(['place', 'stay']), id: z.string().max(100) })) },
  responses: {
    200: json(z.object({ url: z.string(), shared: z.boolean() }), 'The link and whether families on the trip can open it'),
    404: json(ErrorSchema, 'Trip or place unavailable'),
  },
}), async c => {
  c.header('Cache-Control', 'no-store');
  const { kind, id } = c.req.valid('json');
  const link = await makeStayLink(c, c.req.valid('param').id, kind, id);
  return link ? c.json(link, 200) : c.json({ error: 'not found' }, 404);
});

stayLinkRoutes.openapi(createRoute({
  method: 'post', path: '/api/stay-links/open', tags: ['Trips'], summary: 'With a family device key, resolve a stay link to this Kinwall’s trip and place',
  security: [{ Bearer: [] }], request: body(z.object({ link: z.string().max(1500) })),
  responses: { 200: json(z.object({ destination: StayDestination.nullable() }), 'Null for any unavailable link, including without a key') },
}), async c => {
  c.header('Cache-Control', 'no-store');
  return c.json({ destination: await openStayLink(c, c.req.valid('json').link) }, 200);
});
