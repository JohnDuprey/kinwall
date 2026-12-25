// Public recipe share links. An admin makes one per recipe (POST /api/recipes/{id}/share); anyone
// with the link gets a server-rendered page at /r/{token} with the recipe and nothing else: no
// members, ratings, meals, notes or preparation notes. The page carries schema.org Recipe JSON-LD,
// so Kinwall's own link import (recipe-web.ts) and other apps can read it back.
import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createRouter } from '../router.ts';
import { requestKey, timingSafeEqual } from '../auth.ts';
import { checkRate, clientIp } from '../ratelimit.ts';
import { fetchRecipeImage } from '../outbound.ts';
import { readRecipes } from '../meals.ts';
import { germanUnitFor } from '../recipe-units.ts';
import { ErrorSchema } from '../schemas.ts';
import { KIT_QUALIFIER, type Recipe } from '../meal-schemas.ts';
import type { Env } from '../env.ts';
import { requestLang, words, type Lang } from '../i18n.ts';

type Ctx = Context<{ Bindings: Env }>;
type ShareRow = { recipe_id: string; token: string; created_at: string; public: number; readable: number; slug: string | null; preview: string | null };

export const recipeShareRoutes = createRouter();

// Behind a TLS-terminating proxy the request says http://; PUBLIC_URL (hosted: the family's own
// https address) knows better.
const origin = (c: Ctx) => (c.env.PUBLIC_URL ? new URL(c.env.PUBLIC_URL).origin : new URL(c.req.url).origin);
const shareUrl = (c: Ctx, code: string) => `${origin(c)}/r/${encodeURIComponent(code)}`;
/** What the link is now: the recipe's name, or the token (chosen, or a link from before names that hasn't been opened since). */
const codeOf = (s: ShareRow) => (s.readable && s.slug) || s.token;
/** A family-only link carries its preview code (?p=), so a texted link shows the recipe's name and photo. */
const shareOf = (c: Ctx, s: ShareRow) => ({ url: `${shareUrl(c, codeOf(s))}${!s.public && s.preview ? `?p=${s.preview}` : ''}`, createdAt: s.created_at, public: !!s.public, readable: !!s.readable });

/** Adds `share` ({ url, createdAt, public, readable } or null) to recipes for admin keys; other keys get them as they are. */
export async function withShares(c: Ctx, recipes: Recipe[]): Promise<Recipe[]> {
  if (!recipes.length || (await requestKey(c))?.scope !== 'admin') return recipes;
  const { results } = await c.env.DB.prepare('SELECT * FROM recipe_shares WHERE recipe_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(recipes.map(recipe => recipe.id))).all<ShareRow>();
  const by = new Map(results.map((r) => [r.recipe_id, r]));
  return recipes.map((r) => {
    const s = by.get(r.id);
    return { ...r, share: s ? shareOf(c, s) : null };
  });
}

/** 192 random bits, base64url. Never all lowercase, so a token never equals a readable name (slugBase lowercases). */
function newToken(): string {
  for (;;) {
    let bin = '';
    for (const b of crypto.getRandomValues(new Uint8Array(24))) bin += String.fromCharCode(b);
    const token = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (/[A-Z_]/.test(token)) return token;
  }
}

const SLUG_MAX = 60;
const FOLD: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', þ: 'th', ð: 'd', ı: 'i' };
/** A recipe name as a link: "Crème Brûlée & Tea" → "creme-brulee-tea". Accents come off Latin letters only;
 * other scripts stay as they are (a browser shows them, and copies them %-encoded). Emoji and punctuation go,
 * long names stop at a word near 60 characters, and a name with nothing left is "recipe". */
export function slugBase(name: string): string {
  const s = name.normalize('NFKD').replace(/([a-z])\p{M}+/giu, '$1').normalize('NFC').toLowerCase()
    .replace(/[ßæœøđłþðı]/g, (ch) => FOLD[ch]).replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  const chars = [...s];
  if (chars.length <= SLUG_MAX) return s || 'recipe';
  const cut = chars.slice(0, SLUG_MAX).join('');
  const at = cut.lastIndexOf('-');
  return (at >= 20 ? cut.slice(0, at) : cut).replace(/-+$/, '');
}

/** The recipe's readable name: one it already has for this name ("tacos" or "tacos-2"), else the first
 * free one. A name is the recipe's for good (recipe_share_slugs), so it never opens another recipe. */
async function claimSlug(c: Ctx, recipeId: string, name: string): Promise<string> {
  const base = slugBase(name);
  const db = c.env.DB;
  for (;;) {
    // base has only letters, marks, digits and hyphens, so it is safe in a GLOB.
    const { results } = await db.prepare("SELECT slug, recipe_id FROM recipe_share_slugs WHERE slug = ?1 OR slug GLOB ?1 || '-[0-9]*' UNION ALL SELECT token, NULL FROM recipe_shares WHERE token = ?1")
      .bind(base).all<{ slug: string; recipe_id: string | null }>();
    const mine = results.find((r) => r.recipe_id === recipeId && (r.slug === base || /^-\d+$/.test(r.slug.slice(base.length))));
    if (mine) return mine.slug;
    const taken = new Set(results.map((r) => r.slug));
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    const made = await db.prepare('INSERT INTO recipe_share_slugs (slug, recipe_id, created_at) VALUES (?, ?, ?) ON CONFLICT(slug) DO NOTHING').bind(slug, recipeId, new Date().toISOString()).run();
    if (made.meta.changes) return slug; // else someone took it in between: look again
  }
}

const params = z.object({ id: z.string() });
const notFound = { 404: { description: 'recipe (or share) not found', content: { 'application/json': { schema: ErrorSchema } } } };
const ShareSchema = z.object({
  url: z.string().openapi({ description: "The link: /r/{the recipe's name}, or /r/{token} when readable is false" }),
  token: z.string().openapi({ description: 'The hard-to-guess code; /r/{token} opens the recipe while the link is shared' }),
  createdAt: z.string(),
  public: z.boolean().openapi({ description: 'Anyone with the link can see the recipe. Off: it opens only for people signed in to this family' }),
  readable: z.boolean().openapi({ description: "The link is the recipe's name. Off: only the token opens it for people outside the family" }),
}).openapi('RecipeShare');
const ShareInputSchema = z.object({
  public: z.boolean().optional().openapi({ description: 'Turn "anyone with the link can see it" on or off. New links start off' }),
  readable: z.boolean().optional().openapi({ description: "true (default): a link from the recipe's name; false: the hard-to-guess link" }),
  newPreview: z.boolean().optional().openapi({ description: "true: a new preview code (?p=) for the family-only link. Links sent before still open for the family, without the name and photo in a message" }),
}).openapi('RecipeShareInput');

recipeShareRoutes.openapi(createRoute({ method: 'post', path: '/api/recipes/{id}/share', tags: ['Meals'], summary: "Get this recipe's link, making one if it has none (family-only until public is on), and with an optional body { public?, readable?, newPreview? } change who it opens for or replace its preview code (admin). A public link shows just the recipe: no family, ratings, meals or notes", security: [{ Bearer: [] }],
  // The body is optional and read by hand: older apps post with none (or an empty one). Documented in the summary.
  request: { params },
  responses: { 200: { description: 'the link', content: { 'application/json': { schema: ShareSchema } } }, 400: { description: 'a body that is not { public?, readable?, newPreview? }', content: { 'application/json': { schema: ErrorSchema } } }, ...notFound } }), async (c) => {
  const { id } = c.req.valid('param');
  const text = await c.req.text();
  let raw: unknown = {};
  try { if (text.trim()) raw = JSON.parse(text); } catch { raw = null; }
  const parsed = ShareInputSchema.safeParse(raw);
  if (!parsed.success) return c.json({ error: 'Send { public?, readable?, newPreview? } or no body' }, 400);
  const body = parsed.data;
  const db = c.env.DB;
  const recipe = await db.prepare('SELECT id, name FROM recipes WHERE id = ?').bind(id).first<{ id: string; name: string }>();
  if (!recipe) return c.json({ error: 'recipe not found' }, 404);
  await db.prepare('INSERT INTO recipe_shares (recipe_id, token, created_at, public) VALUES (?, ?, ?, 0) ON CONFLICT(recipe_id) DO NOTHING').bind(id, newToken(), new Date().toISOString()).run();
  const row = (await db.prepare('SELECT * FROM recipe_shares WHERE recipe_id = ?').bind(id).first<ShareRow>())!;
  const next: ShareRow = { ...row, public: body.public === undefined ? row.public : +body.public, readable: body.readable === undefined ? row.readable : +body.readable };
  // A readable link gets the recipe's name now; turning names back on after a rename takes the new name.
  if (next.readable && (!row.slug || body.readable)) next.slug = await claimSlug(c, id, recipe.name);
  if (!row.preview || body.newPreview) next.preview = newToken();
  if (next.public !== row.public || next.readable !== row.readable || next.slug !== row.slug || next.preview !== row.preview) {
    await db.prepare('UPDATE recipe_shares SET public = ?, readable = ?, slug = ?, preview = ? WHERE recipe_id = ?').bind(next.public, next.readable, next.slug, next.preview, id).run();
  }
  return c.json({ ...shareOf(c, next), token: next.token }, 200);
});

recipeShareRoutes.openapi(createRoute({ method: 'delete', path: '/api/recipes/{id}/share', tags: ['Meals'], summary: "Stop sharing this recipe: its links stop working for everyone, the family's too (admin). To keep it in the family, POST public: false instead", security: [{ Bearer: [] }], request: { params },
  responses: { 200: { description: 'ok', content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } } }, ...notFound } }), async (c) => {
  const result = await c.env.DB.prepare('DELETE FROM recipe_shares WHERE recipe_id = ?').bind(c.req.valid('param').id).run();
  return result.meta.changes ? c.json({ ok: true }, 200) : c.json({ error: 'recipe is not shared' }, 404);
});

// Codes in /r/{code}: a token, or a name in any script. Anything else is not found, without a lookup.
const CODE = /^[\p{L}\p{M}\p{N}_-]{1,200}$/u;
/** The share a link names: its token, or any name its recipe was given (while the recipe has a link). */
async function findShare(c: Ctx, code: string): Promise<{ row: ShareRow; byName: boolean } | null> {
  if (!CODE.test(code)) return null;
  const db = c.env.DB;
  const byToken = await db.prepare('SELECT * FROM recipe_shares WHERE token = ?').bind(code).first<ShareRow>();
  if (byToken) return { row: byToken, byName: false };
  const byName = await db.prepare('SELECT r.* FROM recipe_share_slugs s JOIN recipe_shares r ON r.recipe_id = s.recipe_id WHERE s.slug = ?').bind(code.normalize('NFC').toLowerCase()).first<ShareRow>();
  return byName ? { row: byName, byName: true } : null;
}

// ---- The family's side: which of our recipes a link is (the public page asks, and the app's #/r/). ----
recipeShareRoutes.openapi(createRoute({ method: 'post', path: '/api/recipe-shares/find', tags: ['Meals'], summary: "Which of this family's recipes a /r/ link opens, for anyone signed in to the family (wall screens and kids' devices too), shared publicly or not", security: [{ Bearer: [] }],
  request: { body: { content: { 'application/json': { schema: z.object({ link: z.string().max(400).openapi({ description: 'What follows /r/ in the link' }) }) } } } },
  responses: { 200: { description: 'the recipe', content: { 'application/json': { schema: z.object({ recipeId: z.string() }) } } }, 404: { description: 'not one of our links (or stopped)', content: { 'application/json': { schema: ErrorSchema } } } } }), async (c) => {
  const found = await findShare(c, c.req.valid('json').link);
  return found ? c.json({ recipeId: found.row.recipe_id }, 200) : c.json({ error: 'not found' }, 404);
});

// ---- The public side: /r/{code}. No key; a public link is the credential. ----

/** The recipe a link shows to anyone: a public link's whole recipe (by name only while names are on and
 * the recipe isn't archived), or with `preview` (the ?p= code) a family-only link's name and photo, when
 * the code is its current one and the recipe isn't archived; `previewOnly` says that's all it may show. */
async function sharedRecipe(c: Ctx, code: string, preview?: string): Promise<{ recipe: Recipe; code: string; previewOnly: boolean } | null> {
  const found = await findShare(c, code);
  if (!found || (found.byName && !found.row.readable)) return null;
  const previewOnly = !found.row.public;
  if (previewOnly && !(preview && found.row.preview && timingSafeEqual(preview, found.row.preview))) return null;
  const recipe = (await readRecipes(c.env.DB, { id: found.row.recipe_id, archived: !found.byName && !previewOnly }))[0];
  return recipe ? { recipe, code: codeOf(found.row), previewOnly } : null;
}
// ponytail: fixed window per address in D1 (one write per request); a KV/cache limiter if views get heavy.
const limited = async (c: Ctx) => !await checkRate(c.env.DB, `share:${clientIp(c) ?? 'direct'}`, 120, 60_000);

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ENT[ch]);
// JSON inside <script>: nothing in it may close the tag or start a comment.
const jsonScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const qty = (n: number) => String(Number(n.toFixed(3)));
const ingredientLine = (i: Recipe['ingredients'][number]) =>
  [i.quantity !== null ? qty(i.quantity) : '', i.unit, i.name, i.qualifier].filter(Boolean).join(' ') + (i.preparation ? `, ${i.preparation}` : '');
// The page's own lines read like the app's (web/src/meal-date.ts): "2½ cups", "⅓ cup", "8 oz"; the data
// blocks keep ingredientLine's plain numbers for other apps.
const FRACTIONS: Record<string, string> = { '0.125': '⅛', '0.250': '¼', '0.333': '⅓', '0.375': '⅜', '0.500': '½', '0.625': '⅝', '0.667': '⅔', '0.750': '¾', '0.875': '⅞' };
const amount = (n: number) => { const whole = Math.floor(n), f = FRACTIONS[(n - whole).toFixed(3)]; return f ? `${whole || ''}${f}` : String(Number(n.toFixed(2))); };
const ABBREVIATED = /^(oz|fl\.? ?oz|tsp|tbsp|tbs|lbs?|g|kg|mg|ml|l|doz|pt|qt|gal)\.?$/i;
const unitFor = (n: number | null, unit: string) => germanUnitFor(n, unit) ?? (n === null || n <= 1 || ABBREVIATED.test(unit) || /s$/i.test(unit) ? unit : /(ch|sh|x)$/i.test(unit) ? `${unit}es` : `${unit}s`);
const shownLine = (i: Recipe['ingredients'][number]) =>
  [i.quantity !== null ? amount(i.quantity) : '', i.unit && unitFor(i.quantity, i.unit), i.name, i.qualifier].filter(Boolean).join(' ') + (i.preparation ? `, ${i.preparation}` : '');
/** A web address, or null: rows written before sources were checked can hold anything. */
const web = (url: string | null | undefined) => { try { return url && /^https?:$/.test(new URL(url).protocol) ? url : null; } catch { return null; } };
const minutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
type ShownStep = { title: string | null; text: string; bullets: string[] };
function shownSteps(r: Recipe): ShownStep[] {
  // `title` may be set by newer servers' structured steps; read it when present.
  if (r.steps?.length) return r.steps.map((s) => ({ title: (s as { title?: string | null }).title || null, text: s.text, bullets: s.bullets ?? [] }));
  return (r.instructions ?? '').split('\n').map((l) => l.replace(/^\s*\d+[.)]\s+/, '').trim()).filter(Boolean).map((text) => ({ title: null, text, bullets: [] }));
}
/** JSON-LD photos are the stored originals (https only), so a copy keeps its photos after the link is
 * stopped; the page's own <img> tags use this link's proxy routes, so a viewer never contacts that host. */
const original = (stored: string | null | undefined) => (stored && /^https:\/\//i.test(stored) ? stored : null);
/** The recipe as POST /api/recipes/import takes it, for another Kinwall to copy exactly (recipe-web.ts
 * reads it back): the same fields as the page, none of the family's (notes, ratings, meals, ids). */
const kinwallData = (r: Recipe, self: string) => ({ kinwall: 1, recipe: {
  name: r.name, description: r.description, kind: r.kind, makes: r.makes, servings: r.defaultServings, prepMinutes: r.prepMinutes ?? null, totalMinutes: r.totalMinutes ?? null,
  imageUrl: original(r.imageUrl), sourceUrl: web(r.sourceUrl) ?? self,
  ingredients: r.ingredients.map((i) => ({ text: ingredientLine(i).slice(0, 300), name: i.name, quantity: i.quantity, unit: i.unit, qualifier: i.qualifier, preparation: i.preparation, category: i.category, pantry: i.qualifier !== KIT_QUALIFIER, ...(i.basicName && { basic: i.basicName }) })),
  steps: shownSteps(r).map((s, i) => ({ text: s.text, bullets: s.bullets, title: s.title, timers: r.steps?.[i]?.timers ?? [], imageUrl: original(r.steps?.[i]?.imageUrl) })),
} });

const CSS = `
:root{--bg:#EEF3F8;--bg-alt:#DFE8F1;--card:#FAFCFE;--text:#102A43;--dim:#4A6078;--border:#C6D5E4;--accent:#123857;--ink:#fff;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0B1622;--bg-alt:#101E2D;--card:#16273A;--text:#E4ECF5;--dim:#9DB2C8;--border:#2A3F57;--accent:#6CB4EE;--ink:#0B1622}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:17px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-text-size-adjust:100%}
main{max-width:760px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.9rem;line-height:1.2;margin:8px 0 12px}h2{font-size:1.25rem;margin:32px 0 12px}h3{font-size:1rem;margin:0 0 4px}
.hero{display:block;width:100%;max-height:420px;object-fit:cover;border-radius:20px;background:var(--bg-alt)}
.facts{color:var(--dim);font-weight:600;margin:8px 0 0}.desc{margin:8px 0 0}
ul.ing,aside{background:var(--card);border:1px solid var(--border);border-radius:20px;padding:16px 20px}
ul.ing{margin:0;padding-left:2.2em}ul.ing li{padding:4px 0}
ol.steps{list-style:none;margin:0;padding:0;counter-reset:s;display:grid;gap:16px}
ol.steps>li{counter-increment:s;position:relative;padding-left:48px;min-height:36px}
ol.steps>li::before{content:counter(s);position:absolute;left:0;top:0;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--accent);color:var(--ink);font-weight:800}
ol.steps h3{margin:6px 0 4px}ol.steps p{margin:4px 0}ol.steps ul{margin:4px 0;padding-left:1.2em}.step-img{display:block;width:100%;max-width:420px;border-radius:14px;margin:8px 0}
a{color:inherit;text-underline-offset:3px}.src{margin:24px 0 0;overflow-wrap:anywhere}
form{display:grid;gap:8px;margin-top:8px}label{font-weight:700}
.row{display:flex;gap:8px;flex-wrap:wrap}input{flex:1 1 220px;min-height:48px;padding:10px 14px;font:inherit;color:var(--text);background:var(--bg);border:2px solid var(--border);border-radius:14px}
button,.btn{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;min-height:48px;padding:10px 20px;font:inherit;font-weight:800;color:var(--ink);background:var(--accent);border:0;border-radius:999px;cursor:pointer}
aside{margin-top:32px}aside h2{margin-top:0}.hint{color:var(--dim);font-size:.9rem;margin:0}footer{color:var(--dim);font-size:.9rem;margin-top:32px;text-align:center}footer a{color:inherit}
.desc,ol.steps p{white-space:pre-line}
.app-link{display:none;margin:12px 0 0}.app-link a:not(.btn),.get a,.mine:not([hidden])~.app-link .btn{display:inline-flex;align-items:center;width:auto;min-height:44px;padding:0;color:var(--dim);background:none;font-weight:600}.app-link .btn{width:100%;text-align:center}#noapp p{margin:8px 0 0}.get{display:flex;flex-wrap:wrap;gap:0 20px}
@media (pointer:coarse) and (max-width:700px),(pointer:coarse) and (max-height:500px){.app-link{display:block}.desk{display:none}}
.mine{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:0 0 20px;padding:14px 16px;background:var(--card);border:2px solid var(--accent);border-radius:20px}.mine[hidden]{display:none}.mine p{flex:1 1 260px;margin:0}.mine .btn{flex:none}
@media (hover:hover) and (pointer:fine){button:hover,.btn:hover{filter:brightness(1.12)}}
@media print{:root{--bg:#fff;--card:#fff;--text:#000;--dim:#444;--border:#ccc}body{font-size:12pt}main{max-width:none;padding:0}aside,.mine,.app-link,#noapp{display:none}.hero{max-height:240px;width:auto;max-width:100%}.step-img{max-width:200px}ul.ing li,ol.steps>li{break-inside:avoid}}`;

function page(nonce: string, title: string, body: string, head = '', lang: Lang = 'en'): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style nonce="${nonce}">${CSS}</style>${head}</head><body><main>${body}<footer>Shared from <a href="https://kinwall.family" rel="noopener">Kinwall</a></footer></main></body></html>`;
}
function send(c: Ctx, html: string, nonce: string, status: 200 | 404 | 429, store = true) {
  return c.html(html, status, {
    // connect-src: the family check below (FAMILY_JS) asks this server, never anywhere else.
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    // Never shared caches, and rechecked on every open, so turning a link off is felt at once.
    // A preview (?p=) is never stored anywhere, so it can't be served to a request without its code.
    'Cache-Control': store ? 'private,max-age=0' : 'private,no-store',
    'X-Robots-Tag': 'noindex',
  });
}
/** One page and status for a family-only, stopped, archived-by-name or unknown link: nothing about
 * the recipe (no name, photo or preview tags), so neither outsiders nor link previews learn it exists.
 * Someone signed in to this family on this device goes on to the recipe (FAMILY_JS). */
const missing = (c: Ctx, nonce: string, code: string, lang: Lang) => send(c, page(nonce, 'Kinwall', familyOnly(lang, code, shareUrl(c, code)), familyHead(nonce, smartBanner(shareUrl(c, code))), lang), nonce, 404);
/** On phones the app comes first and the browser is a small second choice; computers sign in. */
function familyOnly(lang: Lang, code: string, self: string, top?: string) {
  const { t } = words(lang);
  const web = `/#/r/${encodeURIComponent(code)}`;
  return `<div data-code="${esc(code)}" id="link">${top ?? `<h1>${esc(t('Open this in Kinwall'))}</h1>`}<p>${esc(t("This link opens for the family who shared it. If that's your family, sign in to Kinwall to see it."))}</p>`
    + `${el('p', { class: 'desk' }, el('a', { class: 'btn', href: web }, esc(t('Sign in to Kinwall'))))}${appLink(lang, self)}${el('p', { class: 'app-link' }, el('a', { href: web }, esc(t('Continue in the browser'))))}<p class="hint">${esc(t('Not your family? Ask whoever sent it to turn on sharing with anyone who has the link.'))}</p></div>`;
}
const metaTags = (rows: string[][]) => rows.map(([attr, key, value]) => `<meta ${attr}="${key}" content="${esc(value)}">`).join('');
const familyHead = (nonce: string, tags = '') => `${tags}<script nonce="${nonce}">document.addEventListener('DOMContentLoaded',function(){${FAMILY_JS}${APP_JS}})</script>`;
/** The app's link for a page here (kinwall-mobile src/links.ts schemeLink): the recipe in the app when
 * it's signed in to this family, else this page in the browser. */
const appUrl = (page: string) => 'kinwall://open?link=' + encodeURIComponent(page);
/** iPhone and iPad Safari: Apple's own banner, opening the same link. The argument is percent-encoded,
 * so no comma in it can end it early. */
const smartBanner = (page: string) => metaTags([['name', 'apple-itunes-app', ['app-id=6825375031', 'app-argument=' + appUrl(page)].join(', ')]]);
/** Phones only (CSS): a button to open this page in the Kinwall app. The page can't know whether the app
 * is there, so it's never followed by itself, and when nothing opens a hint says where to get it. */
function appLink(lang: Lang, page: string) {
  const { t } = words(lang);
  return el('p', { class: 'app-link' }, el('a', { id: 'app', class: 'btn', href: appUrl(page) }, esc(t('Open in the Kinwall app'))))
    + el('div', { class: 'hint', id: 'noapp', hidden: true }, el('p', {}, esc(t("Nothing opened? The Kinwall app isn't on this phone, or it needs an update.")))
      + el('p', { class: 'get' }, el('a', { href: 'https://apps.apple.com/us/app/kinwall/id6825375031' }, esc(t('Download on the App Store')))
        + el('a', { href: 'https://docs.kinwall.family/getting-started/apps#android-closed-test' }, esc(t('Android: join the closed test')))));
}
/** An element with escaped attributes (true: present without a value) around `inner`, which is already HTML. */
const el = (name: string, attrs: Record<string, string | true>, inner: string) =>
  `<${name}${Object.entries(attrs).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(v)}"`)).join('')}>${inner}</${name}>`;
// The app gets the whole address as the visitor has it. Still here (visible, never hidden or left) after
// a moment: no app took it.
const APP_JS = `(function(){var a=document.getElementById('app'),n=document.getElementById('noapp');if(!a||!n)return;a.href='kinwall://open?link='+encodeURIComponent(location.href);
a.addEventListener('click',function(){var left=false,f=function(){left=true};document.addEventListener('visibilitychange',f,{once:true});window.addEventListener('pagehide',f,{once:true});window.addEventListener('blur',f,{once:true});
setTimeout(function(){if(!left&&document.visibilityState==='visible')n.hidden=false},1600)})})();`;
/** A family-only link with its preview code: the same page, with only the name and photo (the owner's
 * choice, so a texted link isn't a blank card). No ingredients, steps, description, people or family. */
function previewPage(c: Ctx, nonce: string, lang: Lang, r: Recipe, code: string, preview: string, hero: boolean) {
  const { t } = words(lang);
  const self = shareUrl(c, code); // canonical: never with the code
  const img = `/r/${encodeURIComponent(code)}/image?p=${encodeURIComponent(preview)}`;
  const tags = [
    ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Kinwall'], ['property', 'og:title', r.name],
    ['property', 'og:description', t("A recipe from our family's Kinwall")], ['property', 'og:url', self],
    ...(hero ? [['property', 'og:image', `${origin(c)}${img}`]] : []),
    ['name', 'twitter:card', hero ? 'summary_large_image' : 'summary'],
  ];
  const top = (hero ? `<img class=hero alt="" src="${esc(img)}">` : '') + `<h1>${esc(r.name)}</h1>`;
  return send(c, page(nonce, r.name, familyOnly(lang, code, self, top), familyHead(nonce, metaTags(tags) + smartBanner(self)), lang), nonce, 200, false);
}

// Signed in to this family on this device (the app's key in this origin's storage): which of our
// recipes this is. A public page then shows the banner; a family-only one goes straight to the recipe.
// Done here in the browser, so the page itself is the same for everyone and nothing personal is cached.
const FAMILY_JS = `(function(){var el=document.getElementById('link'),k;try{k=localStorage.getItem('kinwall.apiKey')}catch(e){}if(!el||!k)return;
fetch('/api/recipe-shares/find',{method:'POST',headers:{Authorization:'Bearer '+k,'Content-Type':'application/json'},body:JSON.stringify({link:el.dataset.code})})
.then(function(r){return r.ok?r.json():null}).then(function(d){if(!d||!d.recipeId)return;var to='/#/meals?recipe='+encodeURIComponent(d.recipeId),b=document.getElementById('mine');
if(!b){location.replace(to);return}b.querySelector('a').href=to;b.hidden=false}).catch(function(){})})();`;

// "Save to my Kinwall": remembers the family's address on this device and opens its import sheet with this page.
const SAVE_JS = `(function(){var f=document.getElementById('save'),i=document.getElementById('addr'),k='kinwall-address';try{i.value=localStorage.getItem(k)||''}catch(e){}
f.addEventListener('submit',function(e){e.preventDefault();var a=i.value.trim().replace(/\\/+$/,'');if(!a)return;if(!/^https?:\\/\\//i.test(a))a='https://'+a;
try{var u=new URL(a)}catch(e){i.setCustomValidity('Enter an address like yourfamily.kinwall.family');i.reportValidity();return}
try{localStorage.setItem(k,a)}catch(e){}location.href=u.origin+u.pathname.replace(/\\/+$/,'')+'/#/recipes/import?url='+encodeURIComponent(f.dataset.url)});
i.addEventListener('input',function(){i.setCustomValidity('')})})();`;

const tokenParam = z.object({ token: z.string() });
const htmlResponse = (description: string) => ({ description, content: { 'text/html': { schema: z.string() } } });
const previewQuery = z.object({ p: z.string().max(100).optional().openapi({ description: "A family-only link's preview code: its name and photo only" }) });
recipeShareRoutes.openapi(createRoute({ method: 'get', path: '/r/{token}', tags: ['Meals'], summary: "A shared recipe as a web page with schema.org Recipe data (public, no key: the link is the credential). A family-only link shows a sign-in page, with the recipe's name and photo when ?p= is its preview code", request: { params: tokenParam, query: previewQuery },
  responses: { 200: htmlResponse('the recipe page'), 404: htmlResponse('one sign-in page for every link not open to anyone'), 429: htmlResponse('too many requests') } }), async (c) => {
  const nonce = crypto.randomUUID().replace(/-/g, '');
  if (await limited(c)) return send(c, page(nonce, 'Slow down', '<h1>Too many requests</h1><p>Try again in a minute.</p>'), nonce, 429);
  const { token } = c.req.valid('param');
  const { p } = c.req.valid('query');
  const shared = await sharedRecipe(c, token, p);
  const lang = await requestLang(c);
  if (!shared) return missing(c, nonce, token, lang);
  const r = shared.recipe;
  if (shared.previewOnly) return previewPage(c, nonce, lang, r, shared.code, p!, !!r.imageUrl && /^https:\/\//i.test(r.imageUrl));
  // The link as it is now (the recipe's name, or its token), whichever way the visitor came in.
  const self = shareUrl(c, shared.code);
  const at = esc(encodeURIComponent(shared.code));
  const steps = shownSteps(r);
  const source = web(r.sourceUrl);
  // Only photos the image routes can fetch (https; http too when a self-hoster allows it), so the page
  // and link previews never show a broken image.
  const photo = (url: string | null | undefined) => !!url && (/^https:\/\//i.test(url) || (c.env.ALLOW_PRIVATE_FEED_URLS === '1' && /^http:\/\//i.test(url)));
  const hero = photo(r.imageUrl);
  const ld = {
    '@context': 'https://schema.org', '@type': 'Recipe', name: r.name,
    ...(r.description && { description: r.description }),
    ...(original(r.imageUrl) && { image: original(r.imageUrl) }),
    ...(source && { url: source }),
    recipeYield: String(r.defaultServings),
    ...(r.prepMinutes && { prepTime: `PT${r.prepMinutes}M` }),
    ...(r.totalMinutes && { totalTime: `PT${r.totalMinutes}M` }),
    recipeIngredient: r.ingredients.map(ingredientLine),
    recipeInstructions: steps.map((s, i) => ({
      '@type': 'HowToStep', ...(s.title && { name: s.title }), text: [s.text, ...s.bullets].filter(Boolean).join('\n'),
      ...(original(r.steps?.[i]?.imageUrl) && { image: original(r.steps?.[i]?.imageUrl) }),
    })),
  };
  const meta = [r.kind === 'basic' && r.makes ? `Makes ${r.makes}` : `Serves ${qty(r.defaultServings)}`, r.prepMinutes && `Prep ${minutes(r.prepMinutes)}`, r.totalMinutes && `Total ${minutes(r.totalMinutes)}`].filter(Boolean).join(' · ');
  const body = [
    hero && `<img class="hero" src="/r/${at}/image" alt="${esc(r.name)}">`,
    `<h1>${esc(r.name)}</h1>`,
    r.description && `<p class="desc">${esc(r.description)}</p>`,
    `<p class="facts">${esc(meta)}</p>`,
    r.ingredients.length && `<h2>Ingredients</h2><ul class="ing">${r.ingredients.map((i) => `<li>${esc(shownLine(i))}</li>`).join('')}</ul>`,
    steps.length && `<h2>Steps</h2><ol class="steps" role="list">${steps.map((s, i) => `<li>${s.title ? `<h3>${esc(s.title)}</h3>` : ''}${photo(r.steps?.[i]?.imageUrl) ? `<img class="step-img" src="/r/${at}/steps/${i + 1}/image" alt="Step ${i + 1}" loading="lazy">` : ''}${s.text ? `<p>${esc(s.text)}</p>` : ''}${s.bullets.length ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ol>`,
    source && `<p class="src">Source: <a href="${esc(source)}" rel="noopener noreferrer nofollow">${esc(new URL(source).hostname.replace(/^www\./, ''))}</a></p>`,
  ].filter(Boolean).join('');
  const aside = `<h2>Save to my Kinwall</h2><form id="save" data-url="${esc(self)}"><label for="addr">Your Kinwall address</label><div class="row"><input id="addr" type="text" inputmode="url" autocapitalize="none" autocomplete="url" spellcheck="false" placeholder="yourfamily.kinwall.family" required><button type="submit">Save recipe</button></div><p class="hint">Opens your Kinwall to import this recipe. Remembered on this device.</p></form>`;
  // Link previews (iMessage, Discord, Slack…): the photo goes through this link like the page's own.
  const summary = r.description ? (r.description.length > 200 ? `${r.description.slice(0, 199)}…` : r.description) : meta;
  const preview = [
    ['property', 'og:type', 'article'], ['property', 'og:site_name', 'Kinwall'], ['property', 'og:title', r.name],
    ['property', 'og:description', summary], ['property', 'og:url', self],
    ...(hero ? [['property', 'og:image', `${self}/image`]] : []),
    ['name', 'twitter:card', hero ? 'summary_large_image' : 'summary'],
  ];
  const head = `${metaTags(preview)}${smartBanner(self)}<script type="application/ld+json">${jsonScript(ld)}</script><script type="application/json" id="kinwall-recipe">${jsonScript(kinwallData(r, self))}</script><script nonce="${nonce}">document.addEventListener('DOMContentLoaded',function(){${SAVE_JS}${FAMILY_JS}${APP_JS}})</script>`;
  // Hidden until FAMILY_JS finds this is one of the family's own recipes.
  const { t } = words(lang);
  const mine = `<div class="mine" id="mine" hidden><p><strong>${esc(t("This is in your family's Kinwall."))}</strong> ${esc(t('Open it there for your notes, plans and cook mode. Below is what others see.'))}</p><a class="btn" href="/">${esc(t('Open in Kinwall'))}</a></div>`;
  return send(c, page(nonce, r.name, `<div id="link" data-code="${esc(shared.code)}" hidden></div>${mine}${appLink(lang, self)}<article>${body}</article><aside>${aside}</aside>`, head), nonce, 200);
});

// Photos: only this recipe's own stored imageUrl (or a step's), fetched like /api/recipes/{id}/image.
const imageResponses = { 200: { description: 'the image', content: { 'image/*': { schema: z.string().openapi({ format: 'binary' }) } } }, 404: { description: 'not shared, or no photo', content: { 'application/json': { schema: ErrorSchema } } }, 429: { description: 'too many requests', content: { 'application/json': { schema: ErrorSchema } } }, 502: { description: 'the image could not be fetched', content: { 'application/json': { schema: ErrorSchema } } } };
async function image(c: Ctx, token: string, pick: (r: Recipe) => string | null | undefined, preview?: string) {
  if (await limited(c)) return c.json({ error: 'too many requests' }, 429);
  const shared = await sharedRecipe(c, token, preview);
  const url = shared && pick(shared.recipe);
  if (!url) return c.json({ error: 'not found' }, 404);
  const result = await fetchRecipeImage(c.env, url);
  if ('error' in result) return c.json({ error: result.error }, 502);
  return c.body(result.image, 200, { 'Content-Type': result.type, 'Cache-Control': shared.previewOnly ? 'private,no-store' : 'private, max-age=300', 'Content-Security-Policy': "default-src 'none'", 'X-Robots-Tag': 'noindex' });
}
recipeShareRoutes.openapi(createRoute({ method: 'get', path: '/r/{token}/image', tags: ['Meals'], summary: "A shared recipe's photo (public; a family-only link's with its ?p= preview code)", request: { params: tokenParam, query: previewQuery }, responses: imageResponses }),
  (c) => image(c, c.req.valid('param').token, (r) => r.imageUrl, c.req.valid('query').p));
recipeShareRoutes.openapi(createRoute({ method: 'get', path: '/r/{token}/steps/{n}/image', tags: ['Meals'], summary: "A shared recipe step's photo (steps number from 1; public links only)", request: { params: tokenParam.extend({ n: z.coerce.number().int().min(1).max(100) }) }, responses: imageResponses }),
  (c) => { const { token, n } = c.req.valid('param'); return image(c, token, (r) => r.steps?.[n - 1]?.imageUrl); });
