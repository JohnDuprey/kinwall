# Development setup

You need **Node 24**. The server is TypeScript that Node runs directly, with no build step.

```bash
cd server && npm ci && npm run dev          # API on :8080 (Node, SQLite in ./data), restarts on change
cd web && npm ci && npm run dev             # UI on :5173, proxies /api; reachable from an iPad on your LAN
VITE_MOCK=1 npm run dev                     # UI with in-memory fake data, no server needed
cd server && npm run dev:worker             # same API on the Workers runtime with local D1
                                            # (put ENCRYPTION_KEY in a .dev.vars file at the repo root)
```

Open the UI, enter the setup code from the server log, and you're in. For a populated instance, run `scripts/seed-demo.mjs`. See [Demo build](../self-hosting/demo-build.md).

## Checks

```bash
scripts/check.sh                             # everything below, plus the commit-message check
cd server && npm test && npm run typecheck   # node:test against app.request() with the SQLite adapter
cd web && npm test && npm run lint           # node:test for web logic; oxlint
cd web && npm run build && npm run build:demo   # tsc -b + vite build, normal and demo
```

CI (`.github/workflows/ci.yml`) runs the same checks on every push and pull request: the server
typecheck and tests in one job, and the web translations check, lint, tests and both builds in a
second job that runs at the same time.

When the web app imports a pure module from `server/src`, include that module in the Dockerfile's
web build stage too. Run `docker build -t kinwall:local .` to check the isolated build context;
the local web build can otherwise pass with files that are missing from the image.

To run one test file, pass it to `npm test` in `server/` or `web/`, for example
`npm test -- test/announcements.test.ts`. `npm run test:watch` reruns the tests as you save.

## Conventions

* Server code must run on **both** Workers and Node. Shared code uses only `fetch`, Web Crypto and `Intl`. No `fs`, `node:crypto` or `process` outside `node.ts` / `d1-sqlite.ts`.
* Imports include the `.ts` extension, and types use `import type`. No enums, namespaces or constructor parameter properties (Node's type stripping doesn't support them).
* Every route declares a zod-openapi schema with `tags` and `summary`, which is how `/docs` stays complete.
* New tables and columns go in a new `server/migrations/NNNN_name.sql`, which also has to be registered in `server/src/worker-migrations.ts` for the Worker bundle.
* No UI kit and no state library in `web/`: plain CSS custom properties, React and [`date-fns`](https://date-fns.org).
* The root `text-size-adjust: 100%` (including the WebKit prefix) prevents mobile browsers from inflating text after rotation across all screens and sheets. Keep text sizing in CSS and the family's Text size setting; this rule does not disable browser zoom.
* Clickable things are real buttons or links with a pointer and a hover state, from the shared "Pointer and hover" rules at the end of `web/src/styles.css`. See AGENTS.md → Design for the rest.

### Sign-in URL and language boundaries

Calendar and to-do sign-ins validate the server's consent URL with `web/src/providerConsent.ts`
before navigating. Google URLs must use `https://accounts.google.com`; Microsoft URLs must use
`https://login.microsoftonline.com`. Embedded credentials and other origins are refused. Keep
both sign-in entry points on this shared check when adding providers.

`setLang()` also validates its language at runtime, falling back to English before loading words
for an unsupported value. Its loader map has no inherited property names.

## Workflows

| Workflow | Runs on | Does |
|---|---|---|
| `ci.yml` | push, PR | Server typecheck and tests; web translations check, lint, tests, build and demo build; commit message check. |
| `release-please.yml` | push to `main` | Keeps the release PR up to date; on a release, calls the three tag workflows below. |
| `docker.yml` | push to `main`, `v*` tags, a release | Multi-arch image to `ghcr.io/<owner>/kinwall`. |
| `cloudflare.yml` | `v*` tags, a release, manual | Workers deploy (when `CLOUDFLARE_DEPLOY=true`). |
| `demo.yml` | `v*` tags, a release, manual | Demo build to Cloudflare Pages (when `DEMO_PAGES_PROJECT` is set). |
| `discord.yml` | a release, manual | Posts the release's highlights from What's new to Discord (when the `DISCORD_RELEASE_WEBHOOK` secret is set). |

Community forum synchronization is a separate service; see [Discord forum and GitHub Issues](discord-forum-sync.md).

## Releases

Releases are for self-hosters and for [What's new](../whats-new.md); the hosted service deploys from `main` on its own.

* [release-please](https://github.com/googleapis/release-please) (`release-please-config.json`, `.release-please-manifest.json`) reads the Conventional Commits on `main` since the last release and keeps one pull request open, **chore: release x.y.z**, with the next version and a new `CHANGELOG.md` section: `feat` goes under New, `fix` under Fixed, `perf` under Faster, and breaking changes on top. `docs`, `chore`, `ci`, `test`, `refactor`, `build` and `style` don't appear and don't make a release on their own.
* The version follows the commits: a breaking change bumps the major version, a `feat` the minor, a `fix` or `perf` the patch. It's bumped in `server/package.json`, `web/package.json`, both lockfiles and the bug report form.
* What's new (`docs/whats-new.md`) needs a `## X.Y.Z` section, ideally with `### Highlights`, before the release PR is merged: once the image is built, `discord.yml` posts that section's intro and Highlights to the Kinwall Discord with a link to the full notes. Preview it with `node scripts/release-discord.mjs vX.Y.Z --dry-run`; for a release made another way, run the Discord workflow by hand with the tag.
* Before merging, reword the generated notes for families if they need it. The GitHub Release text comes from the release PR's description, not from `CHANGELOG.md`: edit the description (keep its `## [X.Y.Z]` heading) and, to match, the PR's `CHANGELOG.md`, right before merging, since release-please rewrites both on the next push to `main`. Or edit the GitHub Release afterward.
* Merging the release PR (squash) tags `vX.Y.Z` and creates the GitHub Release. A tag pushed by the workflow's token starts no other workflows, so `release-please.yml` calls `docker.yml` (the image, tagged `X.Y.Z`, `X.Y` and `latest`), `cloudflare.yml` and `demo.yml` itself, on the release commit.
* A `v*` tag you push yourself runs those three workflows directly, as before.
* The repository needs **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests** turned on. Pull requests opened by the workflow don't run CI; the checks run once it's merged to `main`.

### Derived point totals and medicine counts

`member_point_totals` is derived from chore completions and point entries. Migration
0137 builds the initial totals without changing source history; SQLite triggers maintain
inserts, edits, transfers, deletes and imports in the same transaction. Do not import or
export this derived table. Recent daily goals use a partial date index.

Medicine taken counts are cached only in process memory, per database and encrypted
medicine row. `medications.log_revision` changes through triggers whenever its logs
change, including imports, so a subsequent read opens the updated history. A restart
or cache eviction rebuilds the count from encrypted logs; no health totals are stored
in plaintext. Each process retains at most 128 cached counts per database.

### Background and away reads

Migration 0176 adds range indexes for actual chore completion times, expired checked shopping
items, upkeep notification claims and away overlap windows. Away history remains stored. Routine
polls read a single `away_source` revision instead of aggregating every period; triggers advance it
on period, person and rule writes, including imports and cascades. Chore duty guards compare that
revision in the same transaction as completion writes. This derived metadata is not exported or
imported. Query-plan and behavior tests cover the bounded reads and transaction rollback.

### Read-source refinements

Migration 0181 adds three internal read revisions, hourly-cleanup progress and source triggers; it does not backfill,
change or delete existing family data. Calendar slice sync reads its stored window once and
looks up only missing provider IDs. Transactional event revisions detect writes between the
read phases; repeated conflicts fall back to one atomic read. Full sync, moved events,
all-day boundaries and deletion detection retain their existing behavior.

Recipe ingredients and grocery ingredient suggestions use bounded, per-database memory
caches. Recipe/ingredient inserts, edits, archive changes, deletes and imports invalidate
those caches in the same transaction. Ratings, favorites, cooked history and meal kits remain
live. Internal read revisions are neither exported nor imported; imports invalidate caches
through their normal source writes. Restarts and eviction rebuild the caches.

Chore input caches check dedicated chore, calendar-event and away revisions, including
calendar visibility, school, household/member and relevant settings changes.
Unrelated recipe, meal, list and upkeep writes no longer invalidate chore inputs. Permissions,
routine policy and time windows are still checked on each request.

### Recipe reads

Single-recipe reads use direct equality filters for the recipe and related rows, including tags,
so opening one recipe does not scan the library. Tag filtering starts with the reverse tag link
index and limits related recipe data to the matching IDs in one database batch. The browser
filters its existing library data as picks change. Query-plan and read-cost regression tests
cover the indexed paths.

### Home routine polling

Home checks each visible child's routine initially and after app changes. Its 15-second
poll checks enabled routines only and pauses while the page is hidden. Returning to the
page checks all visible children again; overlapping requests for a child are skipped.

Routine decisions reuse date-specific chore inputs in a bounded, per-database memory cache.
Every hit checks transactionally maintained source counters; writes during a fill prevent
that result from being reused. Existing planning/away counters cover calendar, member and away
changes. Migration 0178 adds a one-row internal counter with triggers for chores, completions,
dismissals, school days, categories and relevant settings. It does not backfill, change or delete
family records. The counter is not exported/imported. Device enrollment, permissions, policies,
bonus grants and the current time are still read/evaluated on each decision. Midnight and timezone
changes select a new snapshot; restarts rebuild from the source rows.

Board reads share the same invalidation guard for their date-specific chore counts and late
occurrences. Events, list items, weather and the response timestamp remain live. Disabled chores
and lists skip their board queries. Board settings and weather use small key projections rather
than reading every device setting. Normal settings responses keep their complete fields.

### Task sync reads

Each sync still fetches the provider and reads the linked list's item/root-pairing records, so
remote edits, reopens and deletions are detected. Step rows and step pairings load only for tasks
that can take part in reconciliation. Completed tasks absent from the provider's open list keep
the existing five-item history sweep without rereading their steps. Migration 0178 adds a parent
pairing index; the next sort position is computed from item rows already loaded. Tests cover all
three providers, remote reopens, subtask ordering, deletion and the bounded sweep.

### Calendar window details

Calendar reads fetch event rows with the household metadata in the first database batch,
then expand repeats and check overlap before reading related details in a second batch.
Notes, linked tasks, meals, overrides and hidden status use the matching event keys,
passed as JSON so each related query uses one parameter even for large calendars.
Composite indexes seek individual override and hidden keys; `idx_meals_event` finds
linked meals without reading meal history. Empty windows skip the details batch.

Near-window and older open-event queries use disjoint start ranges, so repeats and long
events are not read twice. Activity plans check personal follow rules first: no rules
means no calendar expansion. Within one notification or deadline-planning pass, devices
and people share calendar instances for the same exact window while resolving each
person's own follow choices. The next pass reads fresh data; no cache survives a request
or tick. Muted occurrence choices still suppress legacy countdowns.

Internal visibility checks omit travel, meal, note and linked-task reads; activity plans
keep travel and meal preparation but omit UI-only counts. Normal calendar responses keep
their full details. These changes need no migration or family-data backfill.

Reminder reads reuse their candidate event rows for hidden/filter resolution and limit
their own travel settings and meal links to those candidates. Query-plan and read-cost
tests cover historical rows, recurring events and windows with over 100 events.

### Deferred screens and offline files

Secondary screens load through React lazy imports. Keep small shared controls and setup
resume state outside the screen modules: importing a named export can otherwise bring
the whole screen into startup again. `screen-loading.test.ts` checks the eager dependency
graph. Navigation keeps the header and navigation visible while a screen loads.

The build embeds its modern and legacy screen-file lists in its HTML. After startup,
the service worker caches the appropriate files without executing them, preserving
unopened screens for offline use. The lists belong to that exact HTML build, so an old
open page does not fetch a newer build's files. PDF and additional language downloads
remain on demand. Shell-cache matching ignores `Vary` because these app files are the
same for every Origin; API requests never enter this cache. Native web views prepare
the deferred modules after startup with imports, since they cannot rely on a service
worker; opening one sooner still loads it immediately.

Measured with the production build and gzip across the entry, App and their static
JavaScript dependencies, startup fell from 533 KB to 378 KB (29%). Background offline
caching still downloads the deferred screens after startup; it does not evaluate them.

### Daily summary reads

Daily summaries load one data snapshot per notification tick, after finding the first
recipient whose copy has not already been sent. Events, calendar membership, chore goal
progress, linked tasks, due items and meals are reused across devices and the household
feed. Recurring event counts are computed once; member filtering and translated text
are still built separately for each recipient.

The snapshot stays inside that tick. A later recipient gets a fresh read on the next
tick, while retries skip already-sent copies before loading summary data. The regression
test covers four devices plus the feed: five meal reads and five goal reads become one
each, and twenty per-event calendar lookups become one shared calendar read.

### Weekly planning writes

Migration 0146 adds empty weekly draft/receipt tables and a one-row source counter; it does
not backfill or change family records. Source-table triggers advance the review counter in
the same transaction as relevant writes, so a source change between validation and the apply
batch cannot slip through. Event reminder-only changes and idle sync bookkeeping do not
advance it. A relevant changed source row adds one small metadata write. The counter is
conservative across weeks: unrelated calendar, meal, list or upkeep changes can require a
new review. Drafts use their own revision for compare-and-swap; a failed guard aborts the
whole Node/D1 batch. Apply receipts make lost-response retries safe.

Planning reuses `buildMeal`/`mealWrite` and `listItemInsert`, then emits ordinary domain changes
after commit. No provider events or timed alerts are created. Source counters and receipts
are not exported; shared drafts and applied item links are. Imports of older exports keep
working, and an import replaces receipts only for weeks explicitly included in that file.

### Reminder inputs and background cleanup

Regular reminders and followed-event activity planning reuse bounded per-database input windows
within each UTC hour. Personal follow rules stay live in each pass. The windows
include forward slack for later ticks; delivery still evaluates the exact clock, household
timezone, reminders, quiet hours and deduplication state each time. Event, calendar visibility,
member/category, travel and meal/recipe changes invalidate the appropriate revisions, including
imports and cascades. These caches hold no medicine or other health schedules.

Notification retention, expired checked shopping items and old upkeep claims are cleaned at
most hourly after a successful run. Progress persists across restarts and is excluded from
export/import. Failed cleanup retries on the next maintenance tick; partial cleanup is
idempotent. Existing retention cutoffs are unchanged. Security capability revocation keeps its
existing prompt retry cadence, independently of hourly retention cleanup.

Exact reminder wakes include followed-event Live Activities as well as medicine and school
travel. Planning reads far enough ahead to find pre-start activity deadlines, then chooses only
times before the next maintenance tick. An event activity failure cannot stop medicine delivery;
failures propagate after both handlers finish so the host can schedule its retry.
