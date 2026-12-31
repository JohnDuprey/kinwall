# Embedding the server

Kinwall's server can be hosted by something other than the bundled Worker or Node entry points, for example one Durable Object per household, with this repo as a submodule. The authoritative reference is the "Embedding the server" section of [SPEC.md](../../SPEC.md). This page summarizes it.

```ts
import { createKinwall } from './server/src/entry.ts';
import { MIGRATIONS } from './server/src/worker-migrations.ts'; // bundler must load .sql as text
const kinwall = createKinwall(env, { migrations: MIGRATIONS }); // env: Env, env.DB: KinwallDb
await kinwall.fetch(request, ctx?);  // Response
await kinwall.scheduled(now?, ctx?); // one cron tick: syncDue + runNotifications
await kinwall.reminders(now?);       // medicine, school and event activities; no calendar sync
const next = await kinwall.nextReminderAt(now, nextRoutineTick); // Unix ms or null
```

* **Create one instance per database and keep it.** Migrations are applied lazily before the first `fetch`/`scheduled` and memoised (retried if they fail). Leave out `migrations` if you migrate yourself. `runMigrations(db, migrations)` is exported too.
* **`fetch` serves the API only** (`/api/*`, `/mcp`, `/oauth/*`, `/.well-known/*`, `/plugins/*`, `/r/*`, `/docs`, `/openapi.json`). A host must route `/plugins/*` and `/r/*` (shared recipe pages and their photos) to it unchanged: both carry their own CSP, which the host mustn't replace. Everything else is a plain 404. Serving `web/dist` is the host's job.
* **`ctx`** is anything with `waitUntil`, and it's optional. Without it, background work (webhooks) runs fire-and-forget with logged errors.
* **`Env` is plain data** (`server/src/env.ts`). The app never reads `process.env`. `ENCRYPTION_KEY` is required for anything that stores secrets or health entries; `createKinwall` also encrypts any older plaintext health entries once per instance, before its first request. See [Configuration](../self-hosting/configuration.md).

## Reminder alarms

An embedding host with a durable timer can call `nextReminderAt(now, nextRoutineTick)` to find a
pending medicine, school travel or followed-event deadline before its maintenance tick. Medicine planning includes
dose times, snoozes, follow-ups, parent late notes, refills and pending gateway retries, using the
household timezone and the same timing rules and claim keys as delivery. Taken/skipped doses,
disabled medicine reminders and completed claims are excluded. An overdue, unclaimed reminder
within its delivery grace window returns `now`; a host should schedule a short asynchronous wake.

Wake at the earlier of that deadline and the routine tick. For an earlier wake, call `reminders`;
it delivers due medicine/school reminders and updates followed-event Live Activities, keeping
existing deduplication. A pre-start event activity can wake the host before the event itself
starts. Medicine and event-activity failures reach the host for retry after both handlers finish;
school failures retain their existing logged retry behavior. Keep the routine
sync deadline independently, and recalculate after successful writes, reminders and routine ticks.
A host should retain a fallback alarm before outbound work and back off failures. These methods
do not change the bundled Node or cron intervals, and do not guarantee APNs/device delivery time.
The planner returns a timestamp only; medicine schedules and retry payloads remain encrypted in
storage. Apply the current server migrations, including 0181 for internal read revisions and
cleanup progress; no family-data backfill is required.

## The database interface

`KinwallDb` (`server/src/db.ts`) is the subset of D1 the app uses: `prepare(sql).bind(...).first() / all() / run()` and `batch([...])`. An adapter must provide:

* SQLite dialect with positional `?` parameters. INTEGER columns come back as `number`.
* `run().meta.changes` must be the affected row count, because routes return 404 when it's 0.
* `batch()` runs its statements in order, in one all-or-nothing transaction, and returns one `{results}` per statement.
* Foreign keys enforced (`ON DELETE CASCADE` is relied on).

For a Durable Object adapter, implement `batch` with `ctx.storage.transactionSync`, and check that `rowsWritten` matches `changes`.

## Host events

When a host acts on a family's behalf (restore, migration, deletion notice), it records it:

```ts
recordHostEvent(env.DB, action, detail?)
```

The family sees these under **Settings → Access → Hosting activity** (`GET /api/host-events`). Kinwall itself never writes them. Set `HOST_PORTAL_URL` to add a "Manage or delete this family" link to the host's own page (exposed through `/api/me`).

## Passkeys across subdomains

Serving families on `slug.host.example`? Set `WEBAUTHN_RP_ID=host.example` so passkeys share one rpID.

## Shared OAuth apps

A host can register **one** Google and **one** Microsoft app for all families:

1. Set `GOOGLE_*` / `MS_*` plus `OAUTH_REDIRECT_URI`, a single URI on the host's domain.
2. For environment credentials, `/api/oauth/{kind}/start` sends that `redirect_uri` and a `state` of `<hostLabel>.<kind>.<random>`. `hostLabel` is the first DNS label of the request's Host (the family slug), and `random` is a UUID with no dots.
3. The host's callback splits `state` on its first two dots to pick the family and kind. It redirects the browser (302) to that family's `GET /api/oauth/{kind}/callback` on the family's own host, with the full query string unchanged. It must be a redirect, not a server-side forward: Kinwall gives the browser that starts a sign-in a short-lived cookie on the family's host and finishes only for a request that carries it, so the browser has to make that request itself. Anyone can write `state`, so build the redirect's host only from a label you know as a family.
4. The instance validates the full `state` against its single-use stored row and repeats the same `redirect_uri` in the token exchange.

Starting a sign-in is `POST /api/oauth/{kind}/start` with the family's key in the `Authorization` header (it returns `{ url }`), so a link can't start one in someone else's browser. A callback without the flow's cookie answers with a page whose **Open in the Kinwall app** link (`family.kinwall.app:/provider-return?kind&state&code`) lets the phone app finish the sign-in in its own web view, on its own family's address.

Rolling this out on an existing host, in this order:

1. The host's callback redirects the browser (step 3) instead of forwarding. This works with Kinwall versions before and after the cookie check.
2. The Kinwall phone app with the provider hand-back (`family.kinwall.app:/provider-return`) ships to the stores and most people update.
3. The instances move to the Kinwall version that checks the cookie and starts with `POST`. An older app's web view then says to update the app or connect from a web browser, instead of failing at the end.

A household that configures its own app in the UI keeps its per-instance redirect URI.

## Apple push

The iPhone app's Live Activities use Apple push (`APNS_*`, see [Configuration](../self-hosting/configuration.md#live-activities-apple-push)). Apple only accepts HTTP/2. On Workers the default is a plain `fetch`, which works on a deployed Worker (Cloudflare's edge speaks HTTP/2 to Apple) but not in local `wrangler dev` on macOS. The Node entry point passes its HTTP/2 sender (`server/src/apns-node.ts`), since Node's `fetch` is HTTP/1.1.

`APNS_SEND` in `env` is optional and overrides the default: `(req: { host, path, headers, body }) => Promise<{ status, reason? }>`, sending one POST however the host likes (a relay, say). Kinwall builds the request, including its signed token, and handles Apple's answer the same way either way (410, `BadDeviceToken` or `Unregistered` drops the token).

For a provider that manages Apple credentials itself, a trusted embedding host can supply
`NATIVE_PUSH_SEND` instead. Its `NativePushRequest` argument
(`server/src/native-push.ts`) includes the token and one of these message types.

- `alert` has a `payload` with the title, body, optional URL and optional tag.
- `background` is a routine sync wake.
- `liveactivity` has `aps` and `priority`.
- `sealed-alert` and `sealed-background` have a `sealed` envelope. Use the APNs shape
  in [Native app push](../integrations/rest-api.md#native-app-push).
- `sealed-liveactivity` has neutral `aps` and `priority`.

Return `{ ok, gone }` for provider acceptance or a retired destination. Set `refused: true`
for a definitive format refusal so the server can send a generic replacement. Temporary
failures, invalid gateway credentials and rate limits must return `gone: false`. Exceptions
retain the destination and are not logged because they may contain secrets.

This adapter takes precedence over direct APNs and needs no `APNS_*` credentials. Both token
registration routes report `push: true, delivery: "direct"` when the adapter exists; this reports configured
capability, not confirmed device delivery. The host must resolve and authorize each destination registration
and forward the family's server identity for legacy alerts and wakes. For sealed messages
and alerts marked `generic: true`, send only the specified wire fields and omit all routing
metadata, including the registered server address. Device tokens
and notification content must never be logged. Without this adapter, direct APNs is unchanged.
