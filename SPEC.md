# Kinwall — v1 Spec

> Product name **Kinwall**. Home Assistant integration + add-on live in a separate repo: `JohnDuprey/kinwall-homeassistant`.

Self-hosted, open-source family wall calendar + chore chart, displayed full-screen on a wall-mounted iPad (Safari "Add to Home Screen"). **One codebase, two deploy targets**: Cloudflare Workers free tier (Workers + D1 + Cron Triggers + Static Assets) *and* a Docker container (Node 24 + built-in SQLite) for LAN self-hosting. **API-first**: the touch UI is just another API client, so everything it can do, automation (Home Assistant, n8n, Power Automate, Zapier, scripts) can do too.

## Scope

**In v1**
- Family members (name, color, avatar emoji/initial) — the color drives everything, Skylight-style.
- Calendars: `local`, `ics` (read-only URL subscription — works for Google "secret iCal address", Outlook "published calendar", iCloud public calendar), `google` (OAuth, two-way), `microsoft` (OAuth / Graph, two-way), `caldav` (iCloud / Fastmail / Nextcloud via app-specific password, two-way).
- Events: merged view across calendars, create/edit/delete (write-through to the provider).
- Chores: recurring or one-off, assigned to a member or anyone, points, complete/uncomplete per day.
- Lists: shopping / todo / reusable, grouped by store or category, items remember where they go, bulk add, reorder, clear-completed, reset (for reusable lists).
- API keys (bearer), OpenAPI docs at `/docs`, near-live updates via a cheap revision poll, outbound webhooks (HMAC-signed).
- Touch UI: Calendar (day / week / month / schedule), Chores, Settings.

**Since v1**: the phone/tablet apps live in kinwall-mobile (Expo React Native shell around this web app). Meals, recipes, photos, weather, rewards and much more have shipped; this spec still describes the v1 core in detail. For later areas the code, the migrations and `docs/` are the reference.

**Still out** (add when asked): multi-household, webhook retries, SSE/live-updates (would need Durable Objects on Workers; `/api/rev` polling covers it for now), editing a single occurrence of a *local* recurring event.

## Tech (fixed — don't swap)

| Concern | Choice | Why |
|---|---|---|
| HTTP | **Hono** + `@hono/zod-openapi` + `zod` + `@hono/swagger-ui` | same app runs on Workers and Node; OpenAPI from route schemas |
| Workers target | `server/src/worker.ts` → `export default { fetch, scheduled }`, root `wrangler.toml` (builds the UI via `[build]`, D1 binding `DB` auto-provisioned), cron `*/5 * * * *`, static assets from `../web/dist` (SPA fallback) | free tier |
| Node target | `server/src/node.ts` → `@hono/node-server` + `serveStatic` for `web/dist`, `setInterval` sync loop, `node:sqlite` wrapped by `server/src/d1-sqlite.ts` which implements the **D1 API subset** (`prepare().bind().all()/first()/run()`, `batch()`) | app code only ever sees `D1Database` |
| Migrations | `server/migrations/NNNN_name.sql` — applied at runtime on both targets, tracked in `_migrations`: the Node entry on boot, the Worker on its first request/cron per isolate (`server/src/migrate.ts`, files bundled via `server/src/worker-migrations.ts`) | one set of SQL |
| TS | Node runs `.ts` directly (native type stripping); wrangler bundles with esbuild. Rules: `import ... from './x.ts'` (with extension), `import type` for types, **no enums, no namespaces, no constructor parameter properties**. `tsc --noEmit` for typecheck | no build step for server |
| Runtime APIs | **Workers-compatible only** in shared code: `fetch`, Web Crypto (`crypto.subtle`, `crypto.randomUUID`), `Intl`. No `fs`, `node:crypto`, `process` outside `node.ts`/`d1-sqlite.ts`. Config comes from Hono `c.env` (Node entry passes `process.env` + adapted DB as env) | |
| Background work | `waitUntil` helper: `c.executionCtx.waitUntil` when present, else fire-and-forget | webhooks |
| ICS | `ical.js` (pure JS, has recurrence expansion) | runs on Workers |
| CalDAV | `tsdav` | |
| Google / Microsoft | plain `fetch` against REST (Calendar v3 / Graph v1.0) | no SDKs |
| Recurrence (local events/chores) | `rrule` | |
| Tests | `node:test` + `node:assert` against `app.request()` with the sqlite adapter | no framework |
| Web | Vite + React 18 + TypeScript, `date-fns`, plain CSS with custom properties | no UI kit, no state lib |

**Workers free-tier ceiling**: 10 ms CPU per request/cron (network wait doesn't count), 100k requests/day. Keep sync CPU-light (one calendar per cron tick if needed — pick the stalest). Heavy ICS feeds may need Workers Paid ($5/mo, 30 s CPU); document it.

## Layout

```
server/
  migrations/0001_init.sql
  src/
    app.ts              createApp(): Hono app, auth middleware, routes, /docs, /openapi.json
    entry.ts            createKinwall(env): the one host seam (fetch + scheduled), see "Embedding the server"
    db.ts               KinwallDb: the subset of D1Database the app uses
    worker.ts           Workers entry, thin wrapper over entry.ts (lazy migrations, cron -> scheduled)
    node.ts             Node entry (migrations, serve, static, interval) over entry.ts
    d1-sqlite.ts        node:sqlite -> KinwallDb adapter
    env.ts              Env type (DB + config vars), helpers
    auth.ts             sha256 key hashing (Web Crypto), bootstrap key
    bus.ts              emit(c, type, data): bump revision + fire webhooks
    mcp.ts              handleMcp(c, app): MCP Streamable HTTP endpoint, tools call the REST routes via app.request()
    recurrence.ts       expand(rrule, dtstart, from, to, tz)
    sync.ts             syncCalendar(env, id), syncDue(env)
    routes/*.ts         one file per resource
    providers/
      types.ts          Provider contract (exists — don't change without reason)
      index.ts          getProvider(kind)
      ics.ts google.ts microsoft.ts caldav.ts
  test/*.test.ts
web/                    Vite app; build output web/dist served by both targets at /
Dockerfile, docker-compose.yml, README.md
```

## Embedding the server

`server/src/entry.ts` is the only way the server is hosted; `worker.ts` and `node.ts` are thin
wrappers over it, and another host (e.g. one Durable Object per household, consuming this repo as a
submodule) uses it the same way:

```ts
import { createKinwall } from './server/src/entry.ts';
import { MIGRATIONS } from './server/src/worker-migrations.ts'; // bundler must load .sql as text
const kinwall = createKinwall(env, { migrations: MIGRATIONS }); // env: Env, env.DB: KinwallDb
await kinwall.fetch(request, ctx?);  // Response
await kinwall.scheduled(now?, ctx?); // one cron tick: syncDue + runNotifications
await kinwall.reminders(now?);       // medicine, school and event activities; no calendar sync
const next = await kinwall.nextReminderAt(now, nextRoutineTick); // Unix ms or null
```

- Create one per database and keep it: `migrations` are applied lazily before the first
  `fetch`/`scheduled` and memoised (retried on the next call if they fail). Omit `migrations` if the
  host migrates first (Node does, from the fs). `runMigrations(db, migrations)` is also exported.
- `fetch` serves the API only (`/api/*`, `/mcp`, `/oauth/*`, `/.well-known/*`, `/plugins/*`, `/r/*`
  (shared recipe pages), `/docs`, `/openapi.json`); everything else is a plain 404. Static web/dist serving is the host's job
  (Workers: the `[assets]` binding in front of the worker; Node: `serveStatic` on `kinwall.app`).
- `ctx` (anything with `waitUntil`) is optional: without it, background work (webhook delivery,
  sync-after-write) runs fire-and-forget with errors logged.
- `Env` is plain data (`server/src/env.ts`): the app never reads `process.env`, so the host builds
  it. `ENCRYPTION_KEY` is required for anything that stores secrets.
- A host acting on a family's behalf (restore, migration, deletion notice) logs it with
  `recordHostEvent(env.DB, action, detail?)`; the family sees it under Settings → Access →
  Hosting activity (`GET /api/host-events`). Kinwall itself never writes these. `HOST_PORTAL_URL`
  adds a "Manage or delete this family" link to the host's own page (surfaced via `/api/me`).
- Shared OAuth apps: set `GOOGLE_*`/`MS_*` plus `OAUTH_REDIRECT_URI` (one URI on the host's domain,
  registered once with Google/Microsoft). For env-sourced credentials, `/api/oauth/{kind}/start`
  then sends that `redirect_uri` and a `state` of `<hostLabel>.<kind>.<random>` (hostLabel = first
  DNS label of the request's Host, i.e. the family slug on `slug.host.example`; random is a UUID,
  no dots). The host's callback splits `state` on its first two dots to pick the family and kind,
  then redirects the browser (302) to that family's `GET /api/oauth/{kind}/callback` on the
  family's own host, with the full query string (`code`, `state`, or `error`) unchanged. It must be
  a redirect, never a server-side forward: start gave the browser a cookie on the family's host
  (see "Security") and the callback refuses a request without it, so the browser has to
  make that request itself. `state` is anyone's to write, so the host builds the redirect's host
  only from a label it knows as a family. The instance validates the full `state` against its
  single-use stored row and repeats the same `redirect_uri` in the token exchange; it answers with
  a 302 to `PUBLIC_URL/#/settings?…`. A household that configured its own app keeps its
  per-instance redirect URI.
  Rolling this out on a host (the browser binding came in three parts): first the host's callback
  redirects instead of forwarding, then the Kinwall app with the provider hand-back
  (`family.kinwall.app:/provider-return`, below) ships, then the instances that enforce the cookie
  and the POST start. In that order nothing breaks for people on a current app: a host redirect
  works with or without the cookie check, and the app's hand-back is unused until the server
  answers with it. An older app is told to update (the web app reads `window.kinwallNative.providerReturn`).

`KinwallDb` (`server/src/db.ts`) is all the app calls on `env.DB`. Results may be sync or async.

```ts
interface KinwallStatement {
  bind(...values: unknown[]): KinwallStatement;
  first<T>(): Awaitable<T | null>;
  all<T>(): Awaitable<{ results: T[] }>;
  run(): Awaitable<{ meta: { changes: number } }>;
}
interface KinwallDb {
  prepare(sql: string): KinwallStatement;
  batch<T>(statements: KinwallStatement[]): Awaitable<{ results: T[] }[]>;
}
```

An adapter must guarantee:

- SQLite dialect, positional `?` params; `bind()` returns a bound statement (the app always binds
  a fresh `prepare()`, once). Bound values are strings, numbers and null.
- Rows are plain objects keyed by column name/alias; INTEGER columns come back as JS `number`
  (not `bigint`). `first()` is the first row or `null`; `first(column)` is never used.
- `run().meta.changes` is the affected row count: routes 404 when it is 0, and list bulk
  deletes/resets return it. `last_row_id` is never read (ids are app-generated TEXT).
- `batch()` runs its statements in order in one transaction, all-or-nothing, and returns one
  `{ results }` per statement (rows for a SELECT). Migrations depend on this: each file is one
  batch, and the first call reads the SELECT result of a `CREATE TABLE IF NOT EXISTS` +
  `SELECT` batch. Per-statement `changes` from a batch are never read.
- Foreign keys enforced (`ON DELETE CASCADE` is relied on). D1 and DO SQLite do this by default;
  node:sqlite needs `PRAGMA foreign_keys = ON` (d1-sqlite.ts sets it).
- Note for a Durable Object adapter: `ctx.storage.sql.exec` can't run `BEGIN`/`COMMIT`, so implement
  `batch` with `ctx.storage.transactionSync`, and build `{ results }` from the cursor's `toArray()`.
  `meta.changes` must be the affected row count - check that `cursor.rowsWritten` matches it (it may
  also count index writes); `SELECT changes()` right after the statement is the safe fallback.

## Config (env)

Workers: `[vars]` in wrangler.toml + `wrangler secret put` for secrets. Node: process env. `PORT` (8080, Node only), `DATA_DIR` (./data, Node only), `PUBLIC_URL` (e.g. `https://cal.home.example` — used for OAuth redirects), `ADMIN_API_KEY` (optional; also the setup code — without it, a first-run setup code is printed to the log on each boot until the instance is claimed with `POST /api/setup/claim`), `SYNC_INTERVAL_MINUTES` (10; `syncDue` throttles each calendar against it on both targets, the Workers cron just ticks every 5 min), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_TENANT` (`common`), `OAUTH_REDIRECT_URI` (shared-app hosts, see "Embedding the server"). This list is not complete: `docs/self-hosting/configuration.md` is the maintained list (proxy, passkeys, encryption, push/APNs, photos, plugins, private-address opt-ins).

`PUBLIC_URL` and the Google/Microsoft OAuth credentials can also be configured from the UI
(Settings → Calendars → Calendar providers, admin only — see `GET/PUT/DELETE /api/providers*` below), stored
as `settings` rows (client secrets AES-256-GCM encrypted, AAD = the settings key). One resolver,
`providerEnv(env, db)` in `server/src/providers/config.ts` (plus its `effectivePublicUrl`), merges
the two everywhere a provider credential or `PUBLIC_URL` is read (start, callback, token refresh,
setup flags): `PUBLIC_URL` env wins; a provider's household-configured app (client id stored) wins
as a unit, else its env vars — a multi-tenant host's shared app. `PUT`/`DELETE` on a provider that
only env configures (or on an env `PUBLIC_URL`) returns 409 — the UI shows "Provided by your host".

## Data model (SQLite)

All ids are text (`crypto.randomUUID()`). Timestamps are ISO 8601 strings. Timed events stored in UTC ISO (`2026-09-24T14:00:00.000Z`); all-day events stored as `YYYY-MM-DD` dates with `end` exclusive.

```
-- v1 snapshot: later migrations added many columns and tables; server/migrations is the truth.
settings(key PK, value)                       -- familyName, timezone, weekStart (0|1), themeMode, rev
members(id, name, color, avatar, sort, created_at)
accounts(id, kind  'google'|'microsoft'|'caldav', name, config JSON, created_at)
       -- config holds tokens / creds; NEVER returned by the API
calendars(id, kind 'local'|'ics'|'google'|'microsoft'|'caldav', account_id NULL, remote_id NULL,
          name, color NULL, member_ids JSON, category_id NULL, config JSON, writable INT, enabled INT,
          last_synced_at NULL, last_error NULL)
          -- ics: config.url. remote_id = provider calendar id / caldav URL
          -- category_id = default category for events on this calendar with no override/keyword match
events(id, calendar_id, external_id NULL, title, start, end, all_day INT, location, description,
       rrule NULL, member_ids JSON '[]', category_id NULL, reminders JSON NULL, updated_at)
       -- remote kinds: rows are already-expanded instances; each sync writes only the rows that changed
       -- local kind: one row per series; rrule expanded at query time
       -- category_id is read only for local-kind rows; synced-kind category comes from the override tables below
       -- reminders = minutes-before array from the provider (Google popup / Graph / ICS VALARM), or
       -- set directly for local events; NULL = none known, falls back to settings.defaultReminderMinutes
       -- (30 when unset); '[]' = explicitly none (turned off on the event), never takes the default.
       -- API: events return `reminders` (in effect) + `reminderSource` ('event' | 'default' | null);
       -- PATCH `reminders` writes through to Google (popup overrides; null = calendar default) and
       -- Outlook (single reminder); CalDAV/ICS reminders are read-only.
categories(id, name, emoji NULL, color, keywords JSON '[]', sort, created_at)
       -- color overrides the assigned member's color; keywords = literal phrases, case-insensitive
       -- whole-word/phrase match against an event title, computed at read time (not stored)
event_category_overrides(calendar_id, external_id, category_id, updated_at, PK(calendar_id, external_id))
event_series_category_overrides(calendar_id, series_id, category_id, updated_at, PK(calendar_id, series_id))
       -- per-occurrence / per-series category override for synced events, keyed the same way (and
       -- for the same reason - deterministic ids survive re-sync) as the member-tag override tables
chores(id, title, emoji, member_id NULL, points INT, rrule NULL, due_date NULL, due_time NULL,
       active INT, sort, created_at, archived INT, library_id NULL)
       -- archived = deleted after it was done: kept (inactive, hidden) so its completions survive.
       -- rrule NULL + due_date => one-off. rrule e.g. 'FREQ=DAILY' or 'FREQ=WEEKLY;BYDAY=MO,WE,FR'
chore_completions(id, chore_id, date 'YYYY-MM-DD', member_id NULL, completed_at, UNIQUE(chore_id, date))
chore_library(id, title, emoji NULL, points INT, list_id NULL, member_id NULL, every_n NULL, every_unit NULL,
       needs_approval NULL, notes NULL, created_at)
       -- saved, unscheduled chores; "last done" is derived from completions of chores with that library_id.
lists(id, name, emoji NULL, color NULL, kind 'todo'|'shopping'|'reusable', purpose NULL|'pantry' (to-do lists, 0143), member_ids JSON '[]',
      group_by 'store'|'category'|'none', sort, archived INT, created_at)
list_items(id, list_id, title, notes NULL, quantity NULL, store NULL, category NULL, member_id NULL,
           due_date NULL, done INT, done_at NULL, done_by NULL, sort, created_at, updated_at)
task_accounts(id, kind 'todoist'|'google'|'microsoft', name, config, created_at)        -- 0120; config encrypted (AAD = id)
task_links(list_id PK -> lists, account_id NULL -> task_accounts, app, remote_id, remote_name, synced_rev NULL,
       last_synced_at, last_error, last_error_code, sync_failures, retry_after, reconnect_notified_at)
       -- account_id NULL: imported from an export (accounts never travel); the next account of that app takes it
task_link_items(list_id -> task_links, item_id, remote_id, base JSON, parent_id NULL, checked_at NULL,
       PK(list_id, item_id), UNIQUE(list_id, remote_id))
       -- to-do lists synced with an app (server/src/tasks/): base = the fields both sides last agreed;
       -- a step's row has parent_id (its item; base adds rank, its place); no FK to list_items, so a
       -- deleted item's row tells the next sync to delete the app's task
list_groups(list_id, kind 'store'|'category', name, sort, PK(list_id, kind, name))
       -- user ordering of a list's store/category groups; not every store/category needs a row
api_keys(id, name, hash, prefix, scope 'admin'|'display', created_at, last_used_at)     -- sha256 of key; key shown once
webhooks(id, url, events JSON, secret, enabled, created_at)
pairings(id, code, poll_token_hash, approved, key_id, key_name, encrypted_key, created_at, expires_at)
       -- short-lived display-pairing rows; encrypted_key is AES-256-GCM (AAD = id), deleted once the display polls it
push_subscriptions(id, api_key_id NULL, endpoint UNIQUE, p256dh, auth, device_name, member_ids JSON '[]',
       prefs JSON, created_at, last_success_at NULL)
       -- one row per device; endpoint/p256dh/auth are the browser's PushSubscription, never returned by the API
       -- prefs = {eventReminders, dailySummary, summaryTime, choreNudge, choreNudgeTime, listUpdates}
sent_notifications(key PK, sent_at)   -- dedupe rows (rem:<sub>:<event>:<occurrence>:<minutes>, sum:<sub>:<date>, ...); pruned after ~3 days
```

## API (`/api`, JSON, `Authorization: Bearer <key>`)

Every route declares a zod-openapi schema with `tags` and `summary` so `/docs` is useful. Errors: `{ error: string }` with proper status.

```
GET    /api/health                                   (no auth) {ok} — deliberately no version (fingerprinting)
GET    /api/settings            PATCH /api/settings

GET    /api/members             POST /api/members
PATCH  /api/members/:id         DELETE /api/members/:id
         member response includes pointsToday, pointsWeek

GET    /api/providers            -> { publicUrl: {value, source}, redirectUris: {google, microsoft},
         google: {configured, source: 'env'|'ui'|null, clientId, secretSet}, microsoft: {...+tenant} }
         (admin only; secrets never returned)
PUT    /api/providers/:kind      {clientId, clientSecret?, tenant?}   (omit clientSecret to keep it; 409 if env-configured)
DELETE /api/providers/:kind      (409 if env-configured)
PUT    /api/providers/public-url {value}   (absolute http(s), trailing slash stripped; 409 if PUBLIC_URL env set;
         warns on a bare-IP host or plain http on a non-localhost host)

GET    /api/accounts            DELETE /api/accounts/:id          (config stripped)
POST   /api/oauth/:kind/start       -> { url } of Google/Microsoft consent (admin, Bearer only, not connected apps; kind google|microsoft; state = random value stored in settings with 10-min expiry; sets the flow's cookie, see Security). The web app then navigates to url.
GET    /api/oauth/:kind/callback -> creates account, 302 to /#/settings?account=<id>
POST   /api/accounts/caldav     {name, serverUrl, username, password} -> account
GET    /api/accounts/:id/remote-calendars   -> [{remoteId, name, color, writable}]

GET    /api/tasks/accounts      POST /api/tasks/accounts/todoist {token}   DELETE /api/tasks/accounts/:id
POST   /api/tasks/accounts/:kind/start {loginHint?} -> {url} (google|microsoft; the tasks permission alone,
         purpose 'tasks' on the same callback, which 302s to /#/settings?tab=calendars&taskAccount=<id>|taskError=)
GET    /api/tasks/accounts/:id/lists -> [{remoteId, name}]
GET    /api/tasks/links (display keys too)   PUT /api/tasks/links/:listId {accountId, remoteId | newListName}
DELETE /api/tasks/links/:listId   POST /api/tasks/links/:listId/sync
         (sync: tasks/sync.ts, field-by-field against base; both changed -> the later updated time wins, tie Kinwall)

GET    /api/calendars           POST /api/calendars   {kind, name, color?, memberIds?, categoryId?, accountId?, remoteId?, url?}
PATCH  /api/calendars/:id       DELETE /api/calendars/:id
POST   /api/calendars/:id/sync  -> {ok, count} | 502 {error}

GET    /api/categories          -> Category[] (ordered by sort)
POST   /api/categories          {name, emoji?, color, keywords?, sort?}
PATCH  /api/categories/:id      DELETE /api/categories/:id   (clears every reference: events fall back to the next source)
POST   /api/categories/reorder  {ids} -> sort = index
         Category = {id, name, emoji, color, keywords, sort, createdAt}

GET    /api/events?from&to[&memberId][&calendarId][&includeHidden]   -> EventInstance[] (sorted by start; ranges over 400 days refused)
POST   /api/events              {calendarId, title, start, end, allDay, location?, description?, memberIds?, rrule?, categoryId?}
GET    /api/events/:id          PATCH /api/events/:id     DELETE /api/events/:id
         EventInstance = {id, calendarId, title, start, end, allDay, location, description,
                          memberIds, color, rrule, occurrenceStart, readOnly, categoryId, categorySource}
         memberIds: the event's own, else its occurrence or series override, else calendar.member_ids, else [] (memberScope says which)
         color: first member's color, else calendar.color, else '#888'
         categoryId/categorySource resolve in order: occurrence override ('event') -> series override
         ('series') -> keyword match against the title, case-insensitive whole-word/phrase ('keyword')
         -> calendar default ('calendar') -> null/null. PATCH .../categoryId accepts string|null (null
         clears the override) with the same `scope: 'occurrence'|'series'` semantics as memberIds.
         writes to remote calendars go through the provider first; failure -> 502, nothing stored

GET    /api/chores              POST /api/chores   PATCH /api/chores/:id   DELETE /api/chores/:id
GET    /api/chores/day?date=YYYY-MM-DD  -> [{...chore, completed, completedAt, completedBy}]
         (chores due that date in the household timezone, grouped client-side by member)
POST   /api/chores/:id/complete   {date, memberId?} -> {ok, pending} (pending when the chore needs a parent's OK)      DELETE /api/chores/:id/complete?date=

GET    /api/lists[?archived=true]   POST /api/lists   {name, kind, emoji?, color?, memberIds?, groupBy?}
         List = {..., memberIds, groupBy 'store'|'category'|'aisle'|'none' (default: shopping -> aisle, else none),
                 sort, archived, itemCount, openCount}   -- archived excluded unless archived=true
GET    /api/lists/:id   -> {list, items, groups, suggestions: {stores, categories}}   (shopping lists only, from that list
         type's catalog; ?suggestions=false skips them)
PATCH  /api/lists/:id       DELETE /api/lists/:id   (cascades items + groups)
POST   /api/lists/:id/items   body: ItemInput | ItemInput[] -> 201 ListItem[] (always an array)
         "Remembers where things go" (shopping lists): store/category/aisle omitted (not explicit null) -> filled
         from that list type's catalog (groceries vs shopping; plurals and spacing ignored; aisles per store;
         server/src/item-memory.ts). More list routes (remembered, aisles, stores, move, barcodes, steps): /docs
PATCH  /api/lists/:id/items/:itemId   partial; done:true sets doneAt/doneBy, done:false clears both
DELETE /api/lists/:id/items/:itemId
POST   /api/lists/:id/clear-completed -> {deleted}     POST /api/lists/:id/reset -> {reset}
POST   /api/lists/:id/reorder   {itemIds} -> sort = index      PUT /api/lists/:id/groups   {groups} -> replaces ordering

GET    /api/members/:id/stats?period=today|week|month|year|all   (profile numbers; display keys too)
GET    /api/leaderboard?period=today|week|month   (default week; household timezone, week respects settings.weekStart)
         -> [{memberId, name, color, avatar, points, completed, streak, rank}]
         sorted by points desc, then completed desc, then name; rank ties on equal points+completed.
         Members with zero activity still appear. streak = consecutive days, ending today (today
         only counts once its assigned chores are already complete), on which every chore assigned
         to the member and due that day was completed; days with nothing due are skipped, not
         broken (settings.streakGraceDays forgives that many missed days); looks back at most 60 days. Read-only, no new bus event.

GET    /api/keys   POST /api/keys {name, scope?: 'admin'|'display'} -> 201 {id, name, scope, key}   (scope defaults to display)
PATCH  /api/keys/:id {kind?, owner?}   DELETE /api/keys/:id

POST   /api/pair                        (no auth) -> {pairingId, code, pollToken, expiresAt}
POST   /api/pair/approve  {code, name, kind?: 'wall'|'kid', owner?}  (admin only) -> {keyId, name, kind}   404 if code unknown/expired; 400 for a grown-up owner
POST   /api/pair/poll     {pairingId, pollToken}   (no auth) -> {status:'pending'} | {status:'approved', key, kind} (once)
GET    /api/webhooks   POST /api/webhooks {url, events[], secret?}   PATCH/DELETE /api/webhooks/:id   POST /api/webhooks/:id/rotate

GET    /api/rev                 -> {rev, revs: {events, lists, chores}, nightScreen}  (rev bumps on every write, revs per area (bus.ts); UI polls every 30 s, a wall 10 s, and refetches what changed)

GET    /api/push/vapid-public-key   -> {publicKey}
POST   /api/push/subscriptions   {subscription: PushSubscriptionJSON, deviceName, memberIds?, prefs?} -> upsert by endpoint
PATCH  /api/push/subscriptions/:id  {deviceName?, memberIds?, prefs?}      DELETE /api/push/subscriptions/:id
         a key may only touch subscriptions it created, unless admin
GET    /api/push/subscriptions   (admin: every device; display: only its own; endpoint/keys never returned)
POST   /api/push/test/:id        -> {ok}   (sends a test push to that device)
POST   /api/notify   (admin only)   {title, body, memberIds?, url?} -> {ok, sent}
         sends now to every device following any of memberIds (device with no memberIds follows everyone;
         omitting memberIds targets every device)
```

## MCP (`/mcp`)

`POST/GET/DELETE /mcp` - MCP **Streamable HTTP** transport, stateless (no sessions/Durable Objects), same bearer keys as the REST API, or OAuth 2.1 access tokens (401 + `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource"` without one).

**OAuth** (`server/src/routes/mcp-oauth.ts`, migration 0014): Kinwall is its own authorization server per the MCP authorization spec - RFC 9728 protected-resource and RFC 8414 server metadata, RFC 7591 open dynamic registration (https, loopback-http or reverse-domain app-link redirect URIs, at most 5, exact match; unapproved registrations pruned after a day, capped at the newest 100, 20 per hour per address), authorization code with **PKCE S256 only**, public clients. `/oauth/authorize` validates client + redirect (errors shown, never redirected to an unregistered URI) and hands off to the SPA consent screen `#/authorize`, where a signed-in admin (passkey session or API key - never an OAuth token) approves *Full* (`kinwall:admin`) or *Everyday* (`kinwall:display`) access via `POST /api/authorizations/approve`. Codes live 5 min, single use; a replayed code revokes what it produced. Access tokens are `api_keys` rows (`kind='oauth'`, 1 h, linked to an `oauth_grants` row) so REST/MCP auth is unchanged; refresh tokens (90 days) rotate on every use and a reused one revokes the whole grant, except the same client reusing it within 30 s, which gets the same new pair. `POST /oauth/revoke` (RFC 7009), `GET/DELETE /api/authorizations` for Settings → Access → Connected apps. Kinwall's own app (redirect `family.kinwall.app:/oauth`, migration 0035) also gets "Whose device is this?" on the consent screen: `owner` ('shared' or a member id) is stored on the code, then the grant, and copied onto every access key it issues (so `/api/device-keys` widget/watch keys inherit it); `PATCH /api/authorizations/{id}` changes it. An owner locks the family filter only on display-scope keys (`/api/me` `locked`); on admin keys it's just personal defaults. All secrets stored as sha256 hashes. Implemented with `@modelcontextprotocol/sdk`'s `WebStandardStreamableHTTPServerTransport` (Web Standards - Request/Response/ReadableStream, no `node:*`; runs on Workers and Node unchanged). See `server/src/mcp.ts`.

Every tool is a thin wrapper that calls the REST routes above in-process via `app.request()`, forwarding the caller's `Authorization` header - so validation, scope enforcement (display vs admin), bus events/webhooks and rev bumps happen exactly as for REST. A REST 4xx/5xx becomes a tool result with `isError: true` and the route's `{error}` text. Tools: `get_household`, `list_events`, `get_event`, `get_event_items`, `create_event`, `update_event`, `delete_event`, `list_chores`, `complete_chore`, `uncomplete_chore`, `create_chore`, `update_chore`, `get_leaderboard`, `get_points`, `get_snapshot`, `get_board`, `add_member`, `update_member`, `list_lists`, `create_list`, `update_list`, `get_list`, `add_list_items`, `update_list_item`, `set_list_item_done`, `set_step_done`, `list_categories`, `update_category`, `set_event_category`, `send_notification`, `list_notifications`, `list_notes`, `add_note`, `update_note`, plus [recipes and meals](docs/using/meals.md#api-and-mcp), [tracker entries](docs/using/trackers.md#api-and-mcp) and [color schemes](docs/using/appearance.md#color-schemes) — see [docs/integrations/mcp.md](docs/integrations/mcp.md) for the maintained, complete list. Members may be referenced by name in tool args (resolved case-insensitively to id in the tool layer; ambiguous -> error listing matches); lists and categories likewise by name in `get_list`/`add_list_items` and `set_event_category`.

Bus event types (webhooks; every emit also bumps `rev`, except `calendar.synced` without an error — `events.changed` follows when a sync changed events; a background tick that changed nothing and hit no new error emits nothing at all): `member.changed`, `calendar.changed`, `calendar.synced`, `events.changed`, `chore.changed`, `chore.completed`, `chore.uncompleted`, `list.changed`, `list.item.changed`, `category.changed`, `settings.changed`, `sticker.changed`, `photo.changed`, `tracker.changed`, `recipe.changed`, `meal.changed`, `display.paired`, `display.night_screen`, and more (contacts, restaurants, chore approvals/library/suggestions, check-ins, Temp check, journal, plugin actions, rewards, points, Newscast, polls, outings): `BusEventType` in `server/src/bus.ts` and `docs/integrations/webhooks.md` have the full list. Webhooks to private addresses are refused unless `ALLOW_PRIVATE_WEBHOOK_URLS=1`; redirects aren't followed. Webhook POST body `{type, data, at}`, header `X-Kinwall-Signature: sha256=<hex hmac of body>`; sent via `waitUntil`, 5s timeout, no retries.

## Provider contract (`server/src/providers/types.ts`)

Defined in **`server/src/providers/types.ts`** (source of truth). OAuth helpers take `env` as first arg.

Sync window: now − 30 days → now + 365 days. `syncCalendar` diffs the provider's events against the stored rows (deterministic ids, provider-sourced columns compared) and writes only inserts, changed-row upserts and deletes in one `db.batch()` (atomic on D1 and in the adapter), sets `last_synced_at`/`last_error`, emits `calendar.synced` and, only if a row changed, `events.changed`. Background ticks emit `calendar.synced` only when events changed, an error was cleared, or the error is new (not the one already shown), so an idle tick sends no webhook. Chunked ticks diff each slice the same way (deletes limited to events starting in the slice). Hosted storage is billed per row written, so an unchanged tick writes only the calendars bookkeeping row. `syncDue(env)` syncs enabled non-local calendars whose `last_synced_at` is older than the interval, stalest first, stopping after ~20 s wall time (Workers cron) — called by the cron on Workers and by `setInterval` on Node.

## Notifications (Web Push)

Standard Web Push - RFC 8291 payload encryption (`aes128gcm`) + RFC 8292 VAPID auth, both via Web
Crypto (no `web-push` npm package - it's Node-only and this needs to run on the Workers free tier).
See `server/src/webpush.ts` (crypto + send), `server/src/notify.ts` (scheduling), `server/src/routes/push.ts` (API).

VAPID keys are generated once on first need and stored in `settings` (private key encrypted at rest
the same way as `accounts.config`); `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` env vars
override. `runNotifications(env, now)` runs from the Workers cron (every 5 min) and a Node
`setInterval` (~2 min), independent of `SYNC_INTERVAL_MINUTES`:

- **Event reminders**: for each event occurrence (recurring local events expanded the same way as
  `GET /api/events`) whose reminder fire time (`start - minutes`, or start-of-day-in-household-tz
  minus minutes for an all-day event) falls in `(now - 10min, now]`, notify every subscription with
  `eventReminders` on and a matching `memberIds` follow-list, deduped via `sent_notifications`.
- **Daily summary** at each subscription's `prefs.summaryTime` (household tz): event/chore counts.
- **Chore nudge** at `prefs.choreNudgeTime`: incomplete chores due today, for followed members.
- **List updates** (default off): fired inline from `POST /api/lists/:id/items` (not the periodic
  tick), debounced to one notification per list per 10 minutes.

`Notification.requestPermission()` must run from a user tap; `web/public/sw.js` handles `push` and
`notificationclick`. Its only caching is the offline app shell (see Offline below): the page is
**network-first** (the app still relies on network + `Cache-Control` for freshness; an earlier
cache-first SW left PWAs stuck on old builds), and it never touches `/api/`. iPhone needs iOS 16.4+ and the app added to the Home
Screen first — Safari tabs can't receive push at all.

## Offline

For a phone in a store with poor or no signal. Design note; user docs in `docs/using/lists.md`.

- **App shell** (`web/public/sw.js`): navigations to the app's own page are network-first with a
  5 s timeout, falling back to the last good copy; hashed `assets/` are cache-first (they never
  change). The page posts the files it loaded to the SW after load, so the first visit is enough,
  and that list prunes older builds' files. Only the SPA page itself, never other navigations.
- **Read cache** (`web/src/api.ts` + `outbox.ts`): GETs an ordinary view needs (`me`, `settings`,
  `members`, `categories`, `lists`, `board`, `snapshot`, `events`, `chores`, `meals`, `recipes`,
  `notes`, `notifications`, `leaderboard`, `appearance`, `restaurants`, `outings`, `outing-categories`, `outing-feeds`; never admin-key calls, trackers, keys or accounts) are
  network-first with a 4 s timeout, falling back to the last good response in IndexedDB. Stored per
  server by full URL; IndexedDB is per origin, and a hosted family has its own subdomain. Sign-out
  clears it (and Cache Storage), and so does start-up without a key. Each copy keeps when it was
  read (`at`), as do the in-memory copies (`readCache.ts`); while offline the header's cloud says
  "Last updated …" from the oldest copy shown, from either, or the server's last answer, whichever
  is older (`dataAge.ts`).
- **Outbox** (`web/src/outbox.ts`): list item add/edit/tick/delete and chore complete/uncomplete
  are always queued (online too: one code path), shown at once, and replayed oldest first on
  `online`, `visibilitychange`, key change, and every 15 s while any wait. Replays are idempotent:
  new items carry a client-made UUID (`POST /api/lists/{id}/items` accepts `id`), ticks send
  `done: true|false`, chore ticks are complete/undo for a date. `GET /api/lists/{id}` and
  `/api/chores/day` answers have queued changes applied on top (`applyListOps`/`applyChoreOps`),
  so a reload offline still shows them; touched items carry client-only `pending: true`.
- **Conflict rule**: last to reach the server wins, per field (a PATCH sends only changed fields,
  so other devices' edits to other fields survive). A 4xx refusal (e.g. 404: item deleted
  elsewhere) drops that change and the app says so; a DELETE that 404s counts as done. No network,
  401, 408, 429 and 5xx retry, in order, at most 20 times each; time without a network never counts.
- **Everything else** is online-only: a request that gets no response throws `ApiError(0,
  "You're offline. This will work when you're back online.")`, which every caller already toasts.
  The save pill (`saveState.ts`) shows **Not saved** after any change that fails, for 6 s or until
  the next change goes through; queued replays don't count, since they stay queued. Only saves
  count (`isSave`): sign-in steps, code and PIN checks, pairing and previews never show in the pill.
- **Degrades** without a service worker (iOS web views, private windows) to cache + outbox while the
  page is open, and without IndexedDB to an in-memory outbox (online-only plus retries). The demo
  build (`VITE_MOCK`) never uses either.
- A rejected key (`clearKey('rejected')`) keeps queued changes for the next sign-in; the app's
  short-lived keys rotate without a page sign-out, which keeps both.

## Security

**Encryption at rest**: `accounts.config`, `calendars.config`, `webhooks.secret`, push subscription keys and medication notification text are AES-256-GCM encrypted (Web Crypto) with `ENCRYPTION_KEY` (32 random bytes, base64). Stored as `v1:<iv b64>:<ciphertext b64>`; the row id is the AAD so blobs can't be swapped between rows. Health tracker entries' `title` and `data` are sealed the same way as `enc:v1:<iv b64>:<ciphertext b64>` (AAD `<id>:title` / `<id>:data`); id, kind, member, date and timestamps stay plaintext for queries. Writes fail closed without a key; `sealHealthEntries` (routes/trackers.ts) seals older plaintext rows once per instance from `createKinwall` (per-row compare-and-swap, idempotent). Key source: Workers secret; Docker `ENCRYPTION_KEY` / `ENCRYPTION_KEY_FILE`, else generated once into `$DATA_DIR/encryption.key` (0600) with a startup warning.

**Key scopes**: `admin` = everything. `display` (wall screens and kids' devices) is deny-by-default: only what `DISPLAY_ALLOWED` in `server/src/auth.ts` lists, and that list is the source of truth. In short, a display reads the family's data (members, calendars without config, events, chores, lists, meals, recipes, notes, rewards, leaderboard, settings, rev) and does the everyday things: event create/update/delete (only on calendars that allow it, `display_edit`), tick and untick chores, suggest chores, redeem rewards and pick a goal, rate and order meals, vote in polls, add and edit lists, list items, steps and groups (clear-completed, reset, reorder), notes, trackers (never health), library books, outings, Newscast posts, plugin data, and add a color scheme. On a kid's own device the routes keep it to that kid's data (their own avatar, picture, language, journal, Temp check, reward goal). It can NOT add, edit or delete chores, change family settings, edit or add members, delete lists or reorder them. Nor can it touch accounts, oauth, keys, webhooks, passkeys, displays, calendar create/delete, or member create/delete. Wall screens and kids' devices use a display key; their Settings shows Language and the "Only on this device" group (whose device it is, This screen/This phone, its own look, time cues, night screen, notifications, troubleshooting), with Members, Categories and Meals read-only. The family group (Household, weather, features, appearance, night) and the parent-only tabs (calendar accounts, devices, passkeys, API keys, webhooks) don't render at all (`web/src/Settings.tsx`). The setup wizard's display-role flow and the phone `#/pair?code=` approval screen still use a temporary in-memory/sessionStorage admin key to finish setup/pairing. `ADMIN_API_KEY` env is admin.

**OAuth**: PKCE + single-use state; Google scopes `calendar.events calendar.calendarlist.readonly openid email` (not full `calendar`); revoke Google token on account delete.

**Untrusted content**: event titles/descriptions from providers render as text only (never HTML). Server sends the Content-Security-Policy in `CSP_DEFAULT` (`server/src/app.ts`, kept in sync with `web/public/_headers`): `default-src 'self'`, scripts from 'self' plus the hashed legacy loaders, `frame-src 'self'`, `frame-ancestors 'self'` (HA ingress frames it), plus the image and connect hosts the photo frame needs. `/docs`, `/plugins/*`, `/r/*` and the OAuth callback page set their own policies. `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` are always sent. Never log tokens/keys; redact secrets from `last_error`.

**Exposure**

- Every `/api/*` route requires a valid key except `PUBLIC_PATH` in `server/src/auth.ts`: health, appearance, the OAuth callback, pairing (`/api/pair`, `/api/pair/poll`), setup and claim, the passkey register/login ceremonies and recovery-code login. Image GETs also accept a `km_` media token as `?key=`, and the photo zip a one-time `?ticket=`. Compare hashes, never plaintext.
- Account/calendar `config` (tokens, passwords, ICS URLs with secrets) is never returned by the API.
- OAuth `state` is single-use and expires; redirect URI is `PUBLIC_URL` + fixed path, or `OAUTH_REDIRECT_URI` for env (host-shared) credentials.
- An OAuth flow finishes only in the browser that started it, and starting one needs the family's key in the Authorization header, which a link or another site can't supply: `POST /api/oauth/{kind}/start` (no `?key=`, no GET; CORS never allows credentials, so a cross-origin response can't set the cookie). Start (`POST /api/oauth/{kind}/start`, and `POST /api/google-photos/connect` for the web sign-in) sets a cookie `kinwall_oauth_<first 16 hex of the hash>` = SHA-256 hex of `state`: `HttpOnly; SameSite=Lax; Max-Age=600` (the state's lifetime), `Path` = the callback's path as the browser sees it (the path of `PUBLIC_URL` + `/api/oauth/{kind}/callback`; on a shared-app host `/api/oauth/{kind}/callback`), and `Secure` with a `__Secure-` name prefix when that callback URL is https (decided from the callback URL, not the request, which a TLS-terminating proxy delivers as http). One cookie per flow, so two tabs don't clash. The callback compares it in constant time before consuming the state; on a match it clears the cookie. Without a match it leaves the state alone and, given a `code`, answers 200 with a small page (its own CSP: `default-src 'none'`, a nonce for its style, no script; `Cache-Control: no-store`; everything from the query escaped) offering **Open in the Kinwall app**, a link to `family.kinwall.app:/provider-return?kind=<google|microsoft>&state=<state>&code=<code>`, plus the wrong-browser advice and a link to Settings; without a `code` (a declined consent) it redirects to Settings with `oauthError`. The phone app starts a flow in its web view but shows the provider in the system's in-app browser, whose cookies are separate: the app takes the link, checks it, and loads `<its own server>/api/oauth/<kind>/callback?code&state` in its web view, where the cookie is (kinwall-mobile `src/providerReturn.ts`). The link is only a tap, never automatic, so a browser without the app is never left on a failed navigation. The code alone is useless: finishing needs the cookie only the starting browser holds, and the exchange needs the PKCE verifier only this server holds. Start and callback must therefore be reached at the same address: a flow started at a LAN address or through Home Assistant ingress while `PUBLIC_URL` is another host is refused with that message, and works when started from `PUBLIC_URL`.
- CORS: off by default (same origin); `CORS_ORIGINS` env to allow automation from browsers.
- The self-hosting docs (`docs/self-hosting/cloudflare.md`) recommend Cloudflare Access (free ≤ 50 users) in front of the UI as a second layer, with a service-token bypass for `/api/*`.

## Touch UI (Skylight-like)

Target: iPad landscape (1180×820 and 1024×768) first, portrait must work. Safari/WebKit only matters.

- **Look**: white/very light warm background, big rounded cards (16–20px radius), soft shadows, pastel member colors, friendly rounded sans (Nunito, bundled with the app, fallback system-ui). Events are colored rounded chips tinted by member color. Dark theme via `settings.themeMode` (light/dark/auto/scheduled; `theme` accepted as legacy).
- **Header**: family name, large clock + date, member avatar row (tap opens that member's day/week snapshot, which holds the "show only them" calendar filter).
- **Navigation**: Home, Calendar, Chores, Lists and the other areas (each behind its Settings → Features switch; `web/src/App.tsx`), with Settings last. Big icons + labels.
- **Calendar**: Week (default, 7 columns with all-day row + timed events; a 3-day window on phones), Day (time grid, a column per member), Month (grid with dots/chips), Schedule (agenda list). Segmented control to switch. Swipe left/right to page, "Today" button. Tap event → bottom sheet with details / Edit / Delete (hidden when readOnly). Floating "+" and tap-on-empty-slot → add sheet prefilled with that time.
- **Add/Edit sheet**: large inputs, native `<input type="date|time">`, all-day toggle, calendar picker (writable only), member avatars as toggle chips, repeat (none/daily/weekly/monthly).
- **Chores**: one column per member (+ "Anyone"), avatar + progress ring at top, chore cards (emoji, title, points). Tap = complete with a satisfying check + small confetti burst; tap again = undo. Date strip to look at other days. "+" to add; long-press (500ms) to edit.
- **Settings** (v1 core; it has grown since, see `docs/settings/`): family name / timezone / week start / theme; members (add/edit color from a fixed pastel palette + emoji); calendars (add ICS URL, "Connect Google", "Connect Outlook", CalDAV form → pick remote calendars → assign member(s) + color; sync now; last error shown); API keys (create shows key once); webhooks.
- **Kiosk behavior**: ≥ 48px touch targets (prefer 56+), no hover-only affordances, `touch-action: manipulation`, disable text selection & callouts & pinch zoom, no scroll bounce on the shell, pointer events for swipe (no gesture lib). Idle 2 min → return to today's calendar and close sheets. Near-live updates: poll `/api/rev` every 30 s, 10 s on a wall (and on `visibilitychange`), refetch on change. PWA manifest + `apple-mobile-web-app-capable` so it runs full-screen from the home screen.
- **Auth on the display**: a `#key=...` (or older `/?key=...`) link strips the key from the URL at once and stores it in localStorage after the person confirms the family and address (or without asking when it carries the hosted sign-in's own `&from=` marker, or is the key already stored; web/src/keyLink.ts); no key → simple "paste API key" screen.
