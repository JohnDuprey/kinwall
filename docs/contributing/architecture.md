# Architecture

The full design and API contract is in [SPEC.md](../../SPEC.md). In short:

* **One codebase, two runtimes.** A single **[Hono](https://hono.dev)** app (`server/src/app.ts`) runs on Cloudflare Workers with D1, or on Node 24 with the built-in `node:sqlite`. On Node, a small adapter (`d1-sqlite.ts`) makes SQLite look like D1.
* **One host seam.** `server/src/entry.ts` exports `createKinwall(env)`, which returns `fetch` and `scheduled`. `worker.ts` and `node.ts` are thin wrappers around it. See [Embedding the server](embedding.md).
* **API-first.** The [React](https://react.dev) UI (`web/`, [Vite](https://vite.dev)) is just another API client. [`@hono/zod-openapi`](https://github.com/honojs/middleware/tree/main/packages/zod-openapi) builds `/openapi.json` and `/docs` from the route schemas. The MCP server (`mcp.ts`) calls the same routes in-process.
* **Providers.** `server/src/providers/` has one module per calendar kind (ICS via [`ical.js`](https://github.com/kewisch/ical.js), CalDAV via [`tsdav`](https://github.com/natelindev/tsdav), Google and Microsoft over plain `fetch`) behind one contract (`types.ts`).
* **Background work.** `sync.ts` (chunked calendar sync) and `notify.ts` (Web Push scheduling) run from the Workers cron or Node intervals. `webpush.ts` implements RFC 8291/8292 with Web Crypto, so it runs on Workers.
* **Change bus.** `bus.ts` `emit()` bumps the revision counter behind `/api/rev` and fires [webhooks](../integrations/webhooks.md).
* **Security.** `auth.ts` holds the key scopes, with a deny-by-default allow-list for display keys. `crypto.ts` does AES-256-GCM at rest, and `outbound.ts` has the SSRF guards.
* **Offline.** `web/public/sw.js` keeps the app shell (network-first page, cache-first hashed assets). `web/src/outbox.ts` keeps the last good copy of the app's GETs and a persistent outbox of list item and chore changes in IndexedDB, replayed in order when the connection returns (client-made item ids, `done: true/false`, last write wins per field). Details in SPEC.md, Offline.
* **Fast screen changes.** `web/src/readCache.ts` keeps the app's GETs in memory too. A screen read in the last minute draws from that copy without asking the server. An older copy (up to 10 minutes) draws at once and is checked meanwhile; if the answer differs, `usePoll` bumps the refresh ticks and the screen reads again. Any change made on the device forgets every copy, and a moved `/api/rev` has each one checked. Every screen's code chunk is fetched about 3 seconds after start-up (except with Data Saver on).
* **The phone app's bridge.** The Kinwall app ([kinwall-mobile](https://github.com/JohnDuprey/kinwall-mobile)) wraps this web app. It injects `window.kinwallNative` and adds `KinwallApp/<version>` to the user agent; the page sends it messages (`web/src/native.ts`), and it sends events back. Android's **Back** button: the app first dispatches a cancelable `kinwall:back` event on `window`. If a sheet, confirm, shopping mode, cooking mode, Get stuff done, an activity or the Night screen is open, the top one closes as its own ✕ or Escape would (a form with changes asks **Discard changes?** first), and the page cancels the event (`preventDefault`). Uncanceled, the app goes back in the web view's history, or leaves (`web/src/backStack.ts`).
* **Migrations.** `server/migrations/*.sql` are applied at runtime on both targets and tracked in `_migrations`.

```
server/src/  app.ts entry.ts worker.ts node.ts d1-sqlite.ts auth.ts bus.ts mcp.ts sync.ts notify.ts
             routes/*.ts (one file per resource)   providers/*.ts
server/migrations/NNNN_*.sql
web/src/     App.tsx Calendar.tsx Chores.tsx Lists.tsx Settings.tsx Setup.tsx …
```
