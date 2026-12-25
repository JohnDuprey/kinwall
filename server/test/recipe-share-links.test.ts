// Readable recipe links (/r/{name}), family-only links and the public switch (routes/recipe-share.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.ts';
import { openDb, applyMigrations } from '../src/d1-sqlite.ts';
import { slugBase } from '../src/routes/recipe-share.ts';
import type { Env } from '../src/env.ts';

function family(host = 'ourfamily.kinwall.test') {
  const db = openDb(':memory:');
  applyMigrations(db, fileURLToPath(new URL('../migrations', import.meta.url)));
  const env: Env = { DB: db, ADMIN_API_KEY: 'test-admin', ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' };
  const app = createApp();
  const request = (path: string, method = 'GET', body?: unknown, key = 'test-admin') => app.request(`https://${host}${path}`, { method, headers: { ...(key && { Authorization: `Bearer ${key}` }), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
  const json = async (path: string, method = 'GET', body?: unknown, key = 'test-admin'): Promise<any> => {
    const res = await request(path, method, body, key); const data = await res.json();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(data)}`); return data;
  };
  const recipe = (name: string) => json('/api/recipes', 'POST', { name, defaultServings: 4, imageUrl: 'https://example.com/p.jpg', ingredients: [{ name: 'Beef' }], steps: [{ text: 'Cook.' }] });
  const code = (url: string) => decodeURIComponent(new URL(url).pathname.slice(3));
  const page = async (c: string) => { const res = await request(`/r/${encodeURIComponent(c)}`, 'GET', undefined, ''); return { status: res.status, html: await res.text() }; };
  // A link-preview fetcher: no key, no cookies, its own user agent.
  const raw = (path: string, ua: string) => app.request(`https://${host}${path}`, { headers: { 'User-Agent': ua } }, env);
  return { db, request, json, recipe, code, page, raw };
}

test('slugs: accents, non-Latin names, emoji, long names, names that reduce to nothing', () => {
  assert.equal(slugBase('Baked Kofta-Style Beef Tacos & Sumac Pickles'), 'baked-kofta-style-beef-tacos-sumac-pickles');
  assert.equal(slugBase('Crème brûlée'), 'creme-brulee');
  assert.equal(slugBase("Grandma's Straße Stew"), 'grandmas-strasse-stew');
  assert.equal(slugBase('🌮 Taco Tuesday 🌮'), 'taco-tuesday');
  assert.equal(slugBase('麻婆豆腐'), '麻婆豆腐');
  assert.equal(slugBase('Борщ по-украински'), 'борщ-по-украински');
  assert.equal(slugBase('ばんごはん'), 'ばんごはん', 'kana keep their marks');
  assert.equal(slugBase('🌮🌮🌮'), 'recipe');
  assert.equal(slugBase('!!!'), 'recipe');
  const long = slugBase('The very best slow cooker pulled pork with apple cider vinegar slaw and pickled onions for a crowd');
  assert.ok([...long].length <= 60, long);
  assert.ok(!long.endsWith('-'));
  assert.match(long, /^the-very-best-slow-cooker-pulled-pork/);
});

test('links: readable by default, family-only until made public; old public links stay public', async () => {
  const f = family();
  const r = await f.recipe('Baked Kofta Tacos');
  const share = await f.json(`/api/recipes/${r.id}/share`, 'POST');
  assert.match(share.url, /^https:\/\/ourfamily\.kinwall\.test\/r\/baked-kofta-tacos\?p=[A-Za-z0-9_-]{32}$/, 'with its preview code');
  assert.equal(share.public, false, 'family-only first');
  assert.equal(share.readable, true);
  // Not public: the neutral page, the same as a link that never existed. No name, photo or preview tags.
  const priv = await f.page('baked-kofta-tacos');
  const none = await f.page('never-shared-anything');
  const badToken = await f.page('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(priv.status, 404);
  assert.equal(none.status, 404);
  assert.equal(badToken.status, 404);
  const neutral = (html: string) => html.replace(/nonce-?[a-f0-9]+|nonce="[a-f0-9]+"/g, '').replace(/data-code="[^"]*"|href="\/#\/r\/[^"]*"|href="kinwall:[^"]*"|app-argument=[^"]*/g, '');
  assert.equal(neutral(priv.html), neutral(none.html), 'private and unknown links look the same');
  assert.equal(neutral(priv.html), neutral(badToken.html));
  for (const leak of ['Kofta', 'og:', 'ld+json', '/image']) assert.ok(!priv.html.includes(leak), leak);
  assert.equal((await f.request('/r/baked-kofta-tacos/image', 'GET', undefined, '')).status, 404);
  // The family finds it.
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'baked-kofta-tacos' }), { recipeId: r.id });
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: share.token }), { recipeId: r.id });
  // Public on: the same address opens for anyone.
  const on = await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
  assert.equal(on.url, share.url.split('?')[0], 'the same address, no preview code needed');
  assert.equal(on.public, true);
  const pub = await f.page('baked-kofta-tacos');
  assert.equal(pub.status, 200);
  assert.match(pub.html, /<h1>Baked Kofta Tacos<\/h1>/);
  assert.match(pub.html, /<meta property="og:url" content="https:\/\/ourfamily\.kinwall\.test\/r\/baked-kofta-tacos">/);
  assert.equal((await f.page('BAKED-Kofta-Tacos')).status, 200, 'any case');
  // Off again: outsiders lose it, the family keeps it.
  await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: false });
  assert.equal((await f.page('baked-kofta-tacos')).status, 404);
  assert.equal((await f.page(share.token)).status, 404);
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'baked-kofta-tacos' }), { recipeId: r.id });
  assert.equal((await f.json(`/api/recipes/${r.id}`)).share.url, share.url, 'the same preview code as before');

  // A link made before readable links (public, random token, no name): still public, until the sheet opens.
  const old = await f.recipe('Tuesday Tacos');
  await f.db.prepare('INSERT INTO recipe_shares (recipe_id, token, created_at) VALUES (?, ?, ?)').bind(old.id, 'OldRandomToken_0123456789abcdef', '2026-01-01T00:00:00.000Z').run();
  assert.equal((await f.page('OldRandomToken_0123456789abcdef')).status, 200);
  assert.deepEqual((await f.json(`/api/recipes/${old.id}`)).share, { url: 'https://ourfamily.kinwall.test/r/OldRandomToken_0123456789abcdef', createdAt: '2026-01-01T00:00:00.000Z', public: true, readable: true });
  const opened = await f.json(`/api/recipes/${old.id}/share`, 'POST');
  assert.equal(opened.url, 'https://ourfamily.kinwall.test/r/tuesday-tacos', 'the sheet shows the readable one');
  assert.equal(opened.public, true, 'nothing newly private');
  assert.equal((await f.page('OldRandomToken_0123456789abcdef')).status, 200, 'the old link keeps working');
  assert.equal((await f.page('tuesday-tacos')).status, 200);
});

test('links: the hard-to-guess choice turns the readable one off for outsiders', async () => {
  const f = family();
  const r = await f.recipe('Tuesday Tacos');
  const readable = await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
  const hard = await f.json(`/api/recipes/${r.id}/share`, 'POST', { readable: false });
  assert.equal(hard.readable, false);
  assert.equal(hard.public, true);
  assert.equal(hard.url, `https://ourfamily.kinwall.test/r/${hard.token}`);
  assert.match(hard.token, /[A-Z_]/, 'a token is never all lowercase, so it never equals a readable name');
  assert.equal((await f.page(hard.token)).status, 200);
  assert.equal((await f.page('tuesday-tacos')).status, 404, 'the readable link is off');
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'tuesday-tacos' }), { recipeId: r.id }, 'the family still finds it');
  const back = await f.json(`/api/recipes/${r.id}/share`, 'POST', { readable: true });
  assert.equal(back.url, readable.url, 'the same readable name comes back');
  assert.equal((await f.page('tuesday-tacos')).status, 200);
});

test('links: same names get a suffix; renames, stops and deletes never move a link to another recipe', async () => {
  const f = family();
  const a = await f.recipe('Tacos');
  const b = await f.recipe('Tacos');
  const c = await f.recipe('🌮');
  const sa = await f.json(`/api/recipes/${a.id}/share`, 'POST', { public: true });
  const sb = await f.json(`/api/recipes/${b.id}/share`, 'POST', { public: true });
  const sc = await f.json(`/api/recipes/${c.id}/share`, 'POST', { public: true });
  assert.equal(f.code(sa.url), 'tacos');
  assert.equal(f.code(sb.url), 'tacos-2');
  assert.equal(f.code(sc.url), 'recipe');
  assert.equal(f.code((await f.json(`/api/recipes/${a.id}/share`, 'POST')).url), 'tacos', 'asking again keeps it');

  // Renaming keeps the link.
  await f.json(`/api/recipes/${a.id}`, 'PATCH', { name: 'Fish Tacos' });
  assert.equal(f.code((await f.json(`/api/recipes/${a.id}/share`, 'POST')).url), 'tacos');
  assert.match((await f.page('tacos')).html, /<h1>Fish Tacos<\/h1>/);

  // Stopping frees nothing: a new recipe with the name gets another one, and the old link stays dead.
  await f.json(`/api/recipes/${a.id}/share`, 'DELETE');
  assert.equal((await f.page('tacos')).status, 404);
  const d = await f.recipe('Tacos');
  assert.equal(f.code((await f.json(`/api/recipes/${d.id}/share`, 'POST', { public: true })).url), 'tacos-3');
  assert.equal((await f.page('tacos')).status, 404, 'tacos never points at the new recipe');
  // Nor does deleting the recipe.
  await f.json(`/api/recipes/${b.id}`, 'DELETE');
  const e = await f.recipe('Tacos');
  assert.equal(f.code((await f.json(`/api/recipes/${e.id}/share`, 'POST', { public: true })).url), 'tacos-4');
  assert.equal((await f.page('tacos-2')).status, 404);
  // Sharing the first one again after a rename gets the new name; the old one opens it too.
  const again = await f.json(`/api/recipes/${a.id}/share`, 'POST', { public: true });
  assert.equal(f.code(again.url), 'fish-tacos');
  assert.match((await f.page('tacos')).html, /Fish Tacos/);
});

test('links: archived, unknown and odd links get the same not-found; non-Latin names resolve', async () => {
  const f = family();
  const r = await f.recipe('Борщ');
  const s = await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
  assert.equal(s.url, `https://ourfamily.kinwall.test/r/${encodeURIComponent('борщ')}`);
  assert.equal((await f.page('борщ')).status, 200);
  assert.equal((await f.page('БОРЩ')).status, 200);
  await f.json(`/api/recipes/${r.id}`, 'PATCH', { archived: true });
  assert.equal((await f.page('борщ')).status, 404, 'an archived recipe is not found by its name');
  for (const odd of ['x'.repeat(300), '../etc', 'a b', 'image']) assert.equal((await f.page(odd)).status, 404, odd);
});

test('links: who can find a family link (wall, kid, outsider, another family); making one public stays a parent action', async () => {
  const f = family();
  const maya = await f.json('/api/members', 'POST', { name: 'Maya', color: '#123456', grownUp: false });
  const r = await f.recipe('Tacos');
  await f.json(`/api/recipes/${r.id}/share`, 'POST');
  const wall = await f.json('/api/keys', 'POST', { name: 'wall', scope: 'display' });
  const kid = await f.json('/api/keys', 'POST', { name: "Maya's tablet", scope: 'display', owner: maya.id });
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'tacos' }, wall.key), { recipeId: r.id });
  assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'tacos' }, kid.key), { recipeId: r.id });
  assert.equal((await f.request('/api/recipe-shares/find', 'POST', { link: 'tacos' }, '')).status, 401);
  assert.equal((await f.request('/api/recipe-shares/find', 'POST', { link: 'nope' })).status, 404);
  assert.equal((await f.request(`/api/recipes/${r.id}/share`, 'POST', { public: true }, kid.key)).status, 403);
  assert.equal((await f.request(`/api/recipes/${r.id}/share`, 'POST', { public: true }, wall.key)).status, 403);

  // Another family on another host has its own links: the same name is its own recipe or nothing.
  const other = family('smiths.kinwall.test');
  assert.equal((await other.page('tacos')).status, 404);
  assert.equal((await other.request('/api/recipe-shares/find', 'POST', { link: 'tacos' })).status, 404);
  const theirs = await other.recipe('Tacos');
  await other.json(`/api/recipes/${theirs.id}/share`, 'POST', { public: true });
  assert.match((await f.page('tacos')).html, /isn't shared|Kinwall/, 'ours stays family-only');
  assert.equal((await f.page('tacos')).status, 404);
  assert.equal((await other.page('tacos')).status, 200);
});

test('links: the page checks for the family in the browser, never in the cached page', async () => {
  const f = family();
  const r = await f.recipe('Tacos');
  await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
  const res = await f.request('/r/tacos', 'GET', undefined, 'test-admin'); // a key on the request changes nothing
  const anon = await f.request('/r/tacos', 'GET', undefined, '');
  assert.match(res.headers.get('cache-control')!, /private/);
  const strip = (s: string) => s.replace(/nonce-?[a-f0-9]+|nonce="[a-f0-9]+"/g, '');
  assert.equal(strip(await res.text()), strip(await anon.text()), 'the same page for everyone');
  assert.match(res.headers.get('content-security-policy')!, /connect-src 'self'/);
});

// The usual link-preview fetchers: no cookies, no key.
const PREVIEWERS = ['facebookexternalhit/1.1 Facebot Twitterbot/1.0', 'WhatsApp/2.23.20.0 A', 'Mozilla/5.0 (compatible; Google-PageRenderer)', 'TelegramBot (like TwitterBot)'];

test('previews: a family-only link with its code shows only the name and photo; anything else is the unknown page', async () => {
  const f = family();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]), { headers: { 'Content-Type': 'image/jpeg' } })) as typeof fetch;
  try {
    const maya = await f.json('/api/members', 'POST', { name: 'Maya', color: '#123456' });
    const r = await f.json('/api/recipes', 'POST', { name: 'Baked Kofta Tacos', description: 'Spiced beef, secret family sauce', defaultServings: 4, imageUrl: 'https://example.com/p.jpg', preparationNotes: 'Maya likes extra sumac', ingredients: [{ name: 'Sumac' }], steps: [{ text: 'Bake the kofta.', imageUrl: 'https://example.com/s.jpg' }] });
    await f.json(`/api/recipes/${r.id}/rating`, 'PUT', { memberId: maya.id, stars: 5 });
    const share = await f.json(`/api/recipes/${r.id}/share`, 'POST');
    const p = new URL(share.url).searchParams.get('p')!;
    const fetchAs = (path: string, ua: string) => createAppRequest(f, path, ua);
    for (const ua of PREVIEWERS) {
      const res = await fetchAs(`/r/baked-kofta-tacos?p=${p}`, ua);
      assert.equal(res.status, 200, ua);
      assert.match(res.html, /<meta property="og:title" content="Baked Kofta Tacos">/);
      assert.match(res.html, /<meta property="og:description" content="A recipe from our family&#39;s Kinwall">/);
      assert.match(res.html, /<meta property="og:url" content="https:\/\/ourfamily\.kinwall\.test\/r\/baked-kofta-tacos">/, 'canonical without the code');
      assert.ok(res.html.includes(`<meta property="og:image" content="https://ourfamily.kinwall.test/r/baked-kofta-tacos/image?p=${p}">`));
      for (const leak of ['Sumac', 'sumac', 'Spiced', 'secret', 'Bake the kofta', 'Maya', 'ld+json', 'kinwall-recipe', 'steps/']) assert.ok(!res.html.includes(leak), leak);
      assert.equal(res.headers.get('cache-control'), 'private,no-store');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    }
    // Without the code, a wrong one or an old one: exactly the unknown-link answer.
    const unknown = await fetchAs('/r/baked-kofta-tacos-nope', PREVIEWERS[0]);
    const same = (a: { status: number; headers: Headers; html: string }, label: string) => {
      assert.equal(a.status, unknown.status, label);
      const norm = (h: Headers) => [...h].filter(([k]) => k !== 'content-security-policy' && k !== 'content-length').map(([k, v]) => `${k}: ${v}`).join('\n');
      assert.equal(norm(a.headers), norm(unknown.headers), label);
      const body = (html: string) => html.replace(/nonce-?[a-f0-9]+|nonce="[a-f0-9]+"/g, '').replace(/data-code="[^"]*"|href="\/#\/r\/[^"]*"|href="kinwall:[^"]*"|app-argument=[^"]*/g, '');
      assert.equal(body(a.html), body(unknown.html), label);
    };
    same(await fetchAs('/r/baked-kofta-tacos', PREVIEWERS[0]), 'no code');
    same(await fetchAs(`/r/baked-kofta-tacos?p=${p.slice(0, -1)}${p.endsWith('x') ? 'y' : 'x'}`, PREVIEWERS[0]), 'wrong code');
    same(await fetchAs(`/r/baked-kofta-tacos?p=${share.token}`, PREVIEWERS[0]), 'the token is not a preview code');
    // The photo needs the code too; step photos never come through a preview.
    assert.equal((await f.request(`/r/baked-kofta-tacos/image?p=${p}`, 'GET', undefined, '')).status, 200);
    assert.equal((await f.request(`/r/baked-kofta-tacos/image?p=${p}`, 'GET', undefined, '')).headers.get('cache-control'), 'private,no-store');
    assert.equal((await f.request('/r/baked-kofta-tacos/image', 'GET', undefined, '')).status, 404);
    assert.equal((await f.request(`/r/baked-kofta-tacos/steps/1/image?p=${p}`, 'GET', undefined, '')).status, 404);
    // New link: the old code stops previewing; the family link still opens for the family.
    const fresh = await f.json(`/api/recipes/${r.id}/share`, 'POST', { newPreview: true });
    const p2 = new URL(fresh.url).searchParams.get('p')!;
    assert.notEqual(p2, p);
    same(await fetchAs(`/r/baked-kofta-tacos?p=${p}`, PREVIEWERS[0]), 'old code');
    assert.equal((await fetchAs(`/r/baked-kofta-tacos?p=${p2}`, PREVIEWERS[0])).status, 200);
    assert.deepEqual(await f.json('/api/recipe-shares/find', 'POST', { link: 'baked-kofta-tacos' }), { recipeId: r.id });
    // Public on: the full page, with or without the code; off: back to the preview.
    await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
    assert.match((await fetchAs('/r/baked-kofta-tacos', PREVIEWERS[0])).html, /Bake the kofta/);
    await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: false });
    assert.doesNotMatch((await fetchAs(`/r/baked-kofta-tacos?p=${p2}`, PREVIEWERS[0])).html, /Bake the kofta/);
    // Archiving or deleting the recipe ends its previews.
    await f.json(`/api/recipes/${r.id}`, 'PATCH', { archived: true });
    same(await fetchAs(`/r/baked-kofta-tacos?p=${p2}`, PREVIEWERS[0]), 'archived');
    await f.json(`/api/recipes/${r.id}`, 'PATCH', { archived: false });
    await f.json(`/api/recipes/${r.id}`, 'DELETE');
    same(await fetchAs(`/r/baked-kofta-tacos?p=${p2}`, PREVIEWERS[0]), 'deleted');
  } finally { globalThis.fetch = realFetch; }
});

async function createAppRequest(f: ReturnType<typeof family>, path: string, ua: string) {
  const res = await f.raw(path, ua);
  return { status: res.status, headers: res.headers, html: await res.text() };
}

test('app link: on phones the app is the first choice on every /r/ page, never followed by itself', async () => {
  const f = family();
  const r = await f.recipe('Tacos');
  const share = await f.json(`/api/recipes/${r.id}/share`, 'POST');
  const preview = (await f.request(new URL(share.url).pathname + new URL(share.url).search, 'GET', undefined, '')).text();
  const familyOnlyPages = [await preview, (await f.page('not-a-link')).html];
  await f.json(`/api/recipes/${r.id}/share`, 'POST', { public: true });
  const pub = (await f.page('tacos')).html;
  for (const html of [...familyOnlyPages, pub]) {
    assert.match(html, /<p class="app-link"><a id="app" class="btn" href="kinwall:\/\/open\?link=https%3A%2F%2Fourfamily\.kinwall\.test%2Fr%2F[^"]+">Open in the Kinwall app<\/a><\/p>/);
    assert.match(html, /\.app-link\{display:none[^}]*\}/, 'hidden unless the media query below says phone');
    assert.match(html, /@media \(pointer:coarse\) and \(max-width:700px\)[^{]*\{\.app-link\{display:block\}\.desk\{display:none\}\}/);
    // Nothing opened: where to get it, and that an old one may need an update.
    assert.match(html, /<div class="hint" id="noapp" hidden><p>Nothing opened\? The Kinwall app isn&#39;t on this phone, or it needs an update\.<\/p><p class="get"><a href="https:\/\/apps\.apple\.com\/us\/app\/kinwall\/id6825375031"[^>]*>Download on the App Store<\/a><a href="https:\/\/docs\.kinwall\.family\/getting-started\/apps#android-closed-test"[^>]*>Android: join the closed test<\/a><\/p><\/div>/);
    // iPhone: Apple's own banner, opening the same link in the app.
    assert.match(html, /<meta name="apple-itunes-app" content="app-id=6825375031, app-argument=kinwall:\/\/open\?link=https%3A%2F%2Fourfamily\.kinwall\.test%2Fr%2F[^",]+">/);
    assert.doesNotMatch(html, /location\.(href|replace)\s*=\s*['"]kinwall:|location\.assign\(['"]kinwall:/, 'only a tap opens it');
  }
  // Family-only: on phones the browser is a small second choice; computers keep signing in first.
  for (const html of familyOnlyPages) {
    assert.match(html, /<p class="desk"><a class="btn" href="\/#\/r\/[^"]+">Sign in to Kinwall<\/a><\/p><p class="app-link"><a id="app"[^]*<p class="app-link"><a href="\/#\/r\/[^"]+">Continue in the browser<\/a><\/p>/);
  }
  // Public: the app button sits above the recipe, under the family's banner, and the save form stays.
  assert.ok(pub.indexOf('id="app"') < pub.indexOf('<article>') && pub.indexOf('id="mine"') < pub.indexOf('id="app"'));
  assert.match(pub, /\.mine:not\(\[hidden\]\)~\.app-link \.btn\{[^}]*background:none/, "beside the family's banner it's a quiet link, not a second button");
  assert.match(pub, /<h2>Save to my Kinwall<\/h2>/);
});

test('app link: the banner argument is encoded, and commas never break it', async () => {
  const f = family();
  const html = (await f.request('/r/a,b%22c', 'GET', undefined, '')).text();
  const meta = /<meta name="apple-itunes-app" content="([^"]*)">/.exec(await html)![1];
  assert.equal(meta, 'app-id=6825375031, app-argument=kinwall://open?link=https%3A%2F%2Fourfamily.kinwall.test%2Fr%2Fa%252Cb%2522c');
  assert.equal(meta.split(',').length, 2);
});
