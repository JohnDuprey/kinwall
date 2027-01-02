# REST API

Kinwall is API-first. The touch UI is just another client, so anything it does, a script can do too.

## Docs

* **Interactive docs ([Swagger UI](https://github.com/swagger-api/swagger-ui))**: `https://<your-kinwall>/docs`. The page loads one fixed Swagger UI release from the jsDelivr CDN, and nothing from anywhere else.
* **OpenAPI spec**: `https://<your-kinwall>/openapi.json`. You can import it into n8n, Power Automate, Postman and similar tools.

Every route has a summary and tags, so the Swagger page is the complete reference. This page covers the rules that apply to all of them.

## Authentication

```
Authorization: Bearer <key>
```

* Keys are **admin** or **display** scoped. See [Sign-in & security](../using/sign-in-and-security.md).
  * Create admin keys in **Settings → Access → API Keys**.
  * `POST /api/keys {name, scope?}` defaults to `display` (least privilege).
* A display key calling an admin-only route gets `403 {"error":"display key cannot access this route"}`.
* A connected app's OAuth token (anything but Kinwall's own phone app) gets `403` on routes that manage sign-ins: `POST /api/keys`, `PATCH/DELETE /api/keys/{id}`, `/api/device-keys`, `POST /api/recovery-codes`, passkey registration, renaming and removal, `POST /api/pair/approve`, `PUT /api/me/owner`, `PUT/DELETE /api/providers/*` and `/api/authorizations*`. It also gets `403` on setting up push subscriptions (`POST/PATCH/DELETE /api/push/subscriptions*`, `POST /api/push/test/{id}`) and webhooks (`POST/PATCH/DELETE /api/webhooks*`, including `rotate`). See [what connected apps can't do](mcp.md#what-connected-apps-cant-do).
* `GET /api/me` returns the caller's `scope`, `keyName`, `kind` (`api` / `session` / `oauth`), `owner`, `deviceKind`, `locked`, the server `version` and `householdId`: a random id made once per household, the same for every key and never changed (not a secret, and not in exports), so a device can tell whether two keys open the same family. The Kinwall phone app uses it to replace a widgets key left over from another household.
* `PUT /api/me/owner` with `{ owner }` (a grown-up's member ID, or `shared` for no one): a full-access sign-in says whose device it is, so it reads their [private journal](../using/journal.md#private-journals). It's saved on the API key, the passkey (its later sign-ins carry it) or Kinwall's app sign-in. 400 for a kid, the `ADMIN_API_KEY` and recovery sign-ins; 403 for connected apps and everyday-access keys. `PATCH /api/keys/{id}` with `{ owner }` sets it on any API key (a full-access one only to a grown-up). Each change is logged in [security activity](#security-activity), and adds a note (`kind: "privacy"`) to the feed of the person it now belongs to.
* A device's `owner` is `shared` (the whole family), a member id, or `null` (paired before owners existed, or not a device). A device's `kind` (`deviceKind` on `GET /api/me`) says what it is: `wall` (a wall screen, owner `shared`), `kid` (owner a kid), `grownup` (owned by a grown-up: a parent's full-access key, or an everyday-access device such as a grandparent's tablet), `widgets` (the Kinwall app's widgets or Apple Watch, see below), or `null` when nobody's said (a shared admin key). `POST /api/pair/approve {code, name, kind?, owner?}` sets both: `kind` is `wall`, `kid` or `grownup`, and they must fit: `kid` with a grown-up, `grownup` with a kid, `wall` with a member, or `kid`/`grownup` without an owner is 400. A display key (or an everyday-access sign-in of the Kinwall app) owned by a grown-up never reads their private entries. Any display key owned by a member reports `locked: true` on `GET /api/me` unless that member's `seesFamily` is on, when it shows the whole family. Without `kind` (older clients) it follows `owner` (default `shared`, a wall). `POST /api/pair/poll` returns `kind` with the key, so a wall screen turns on **Use as a wall screen** by itself. Only an admin can change them with `PATCH /api/keys/{id} {kind?, owner?}` (same rules; at least one; `kind` `wall` sets the owner to `shared`). An admin key can only be a grown-up's (`grownup`, never a [helper](../settings/family.md#helpers)'s) or shared with no kind; A display key's `grownup` is everyday access, as above. `GET /api/keys` lists each key's `kind`. `POST /api/setup/claim` for a wall display also returns `displayKeyId` (a `wall`). A device key minted with `POST /api/device-keys` inherits the caller's owner (`shared` from a full-access caller), has `kind: "widgets"` and is linked to what made it: `parentKeyId` (the calling key; older Watch builds used the widgets' key) or, from the Kinwall app's sign-in, `parentGrantId` (its `GET /api/authorizations` id, since its access tokens rotate). Deleting that key (`DELETE /api/keys/{id}`, signing out, removing the passkey) or disconnecting that sign-in deletes its widget keys too, so none are left behind. `PATCH /api/keys/{id}` on a widget key is 400; `DELETE` works. `POST /api/device-keys {name, purpose: "watch"}` instead uses the caller’s own-device identity, including a grown-up signed in on their own phone. The caller cannot supply a member id. Create it with the phone’s sign-in, never its shared widgets key. It stays everyday-access and can read private check-in answers only for its owner; ordinary parent-phone widgets stay shared. Changing the owner of its parent sign-in invalidates a personal derived key (and its descendants and media tokens) until the app replaces it. No existing keys are reassigned or backfilled. Widget keys made before this are marked by the names the app gives them ("Widgets on iPhone", "Widgets on iPad", "Widgets on Android", "Apple Watch") and have no parent.
* The Kinwall app's OAuth sign-in has an owner too: `POST /api/authorizations/approve` takes `owner` (default `shared`) when the redirect is `family.kinwall.app:/oauth` (`GET /api/authorizations/request` says so with `deviceApp: true`). `GET /api/authorizations` lists each grant's `owner` and `deviceApp`, and `PATCH /api/authorizations/{id} {owner}` changes it for the grant and its current access key.
* `locked` is true only for a **display** key with an owner: a member id pins its view to that member, `shared` keeps it on everyone, and either way it can't pick its own filter. On an **admin** key the owner is only for personal defaults and `locked` is always false.
* A few routes need no key: `/api/health`, `/api/appearance`, `/api/setup*`, `/api/pair` and `/api/pair/poll`, the passkey and recovery login ceremonies, and the OAuth callback (which instead needs the cookie `POST /api/oauth/{kind}/start` gave the same browser: a sign-in finishes only where it started).
* Connecting a Google or Microsoft calendar account: `POST /api/oauth/{kind}/start` (`kind` is `google` or `microsoft`; a full-access key in the `Authorization` header; not wall displays or connected apps) returns `{ "url": "<the provider's consent page>" }` and sets a short-lived cookie. Open `url` in the browser that made the call. The provider sends that browser to `GET /api/oauth/{kind}/callback`, which adds the account and redirects to `#/settings?account=<id>` (or `#/settings?tab=calendars&oauthError=<kind>:<reason>`). A callback without the cookie uses nothing up: given a code, it answers with a page offering **Open in the Kinwall app** (`family.kinwall.app:/provider-return?kind=…&state=…&code=…`, for the phone app, which finishes it in its own web view) and saying to connect again from the browser in use otherwise.
* A shared recipe's page `GET /r/{code}` (`code` is the recipe's name or its token; HTML with schema.org Recipe data) and its photos `GET /r/{code}/image` and `GET /r/{code}/steps/{n}/image` are public while the link's `public` is on: the link is the credential. A family-only, stopped or unknown link is the same `404` sign-in page; a family-only link with its preview code (`?p=`, part of the link's `url`) is a `200` page with only the recipe's name and photo (`GET /r/{code}/image?p=`; never step photos), never stored by caches. `POST /api/recipe-shares/find` `{ link }` (any key of the family, wall screens and kids' devices too) answers `{ recipeId }` for one of the family's links, else `404`. See [Sharing a recipe](../using/meals.md#sharing-a-recipe).
* Images and downloads can't send a header, so a few routes take a credential in the URL, but never your key: URLs end up in browser history and server logs. No route takes a key in the URL (`?key=<your key>` is `401`).
  * The image routes (`GET /api/photos/{id}/image`, `/api/recipes/{id}/image`, `/api/meals/{id}/image`, `/api/recipes/{id}/steps/{n}/image`, `/api/trackers/{id}/cover`, `/api/books/covers/{coverId}`) take `?key=` with a **media token**. `GET /api/media-token` (any key, display keys too) returns `{ "token": "km_…" }`. It works only as `?key=` on those image routes, never as a Bearer header or anywhere else, and acts as the key it came from (a wall display's token keeps a wall display's limits, a connected app's stays a connected app's). It stays the same for as long as that sign-in lasts (a Kinwall app sign-in keeps it across its hourly token refresh), so image links and the browser's cache keep working, and it stops working the moment the key, passkey, sign-in or connected app is removed. The server's `ADMIN_API_KEY` gets one too, which stops working when `ADMIN_API_KEY` changes or is removed. A token is signed with a secret only this server holds, so it can't be made up, and it opens nothing but the images.
  * The photo zip: `POST /api/photos/export-link` (admin) returns `{ url, expiresAt }`, a link to `GET /api/photos/export.zip?ticket=…` that works once, within a minute.
* Uploading a photo: `POST /api/photos` with the image itself as the body (`Content-Type: image/webp`, `image/jpeg` or `image/png`, at most 600 KB), its pixel size in `X-Photo-Width` / `X-Photo-Height`, an optional `?caption=`, and for [Newscast](../using/newscast.md) an optional `?drawing=1` (a Paint drawing) and `?by=<memberId>` (who made or added it; a person's own device only as them, else `403`; default: this device's person). Too large is `413`, another type is `415`, and full storage is `409` with the quota. `GET /api/photos/quota` returns `count` and `bytes` (photos), `usedBytes` (photos plus upkeep files) and `maxBytes` (`null` when the server sets no limit). Display keys can upload (so a wall display can save a Paint drawing to the family photos). Editing, deleting, the zip export and the zip import need an admin key.
* Paint's [coloring pages](../using/activities.md#adding-your-own-pages): `GET /api/coloring-pages` lists the family's own pages `{ id, name, width, height, createdAt, url }`, newest first; `url` is the line art (`GET /api/photos/{id}/image`). `POST /api/coloring-pages?name=` adds one: a PNG body (dark lines on a transparent background, at most 600 KB) with its size in `X-Photo-Width` / `X-Photo-Height`. It counts toward the photo limits (`409` when full) but is never listed as a photo. `DELETE /api/coloring-pages/{id}` removes one. Display keys (wall screens, kids' devices) may list and view pages; adding and deleting need an admin key. The built-in pages ship with the app and aren't in the API.

## Errors

Every error is JSON with a matching HTTP status:

```json
{ "error": "display key cannot access this route" }
```

| Status | Typical cause |
|---|---|
| 400 | Validation failed (zod message), or an unsafe URL. Lists bound their text (item titles 500 characters, notes 5,000, quantity, store and category 200, step titles 500, list names 200) and their arrays (1,000 items per request, 500 steps or groups); `POST /api/lists/{id}/clear-completed` and `/reset` with a body that isn't `{ itemIds, store }` are refused rather than treated as "every item". |
| 401 | Missing, unknown or expired key. `/mcp` also sends `WWW-Authenticate` with OAuth metadata. |
| 403 | Display key on an admin route. |
| 404 | Unknown ID. |
| 409 | Changing a provider or public URL that environment variables set. |
| 500 | Something unexpected. The body is always `{ "error": "Something went wrong. Please try again.", "ref": "a1b2c3d4" }`: no database, crypto or library text reaches a client. The real error is in the server log next to the same `ref`. A missing `ENCRYPTION_KEY` is the one exception: its setup message is shown, so a parent knows what to fix. |
| 413 | Request body over 2 MB (`/api/*`, `/mcp`, `/oauth/*`). Bigger uploads have their own limits: the import file 10 MB, a photo-album zip about 110 MB, a plugin zip 5 MB. |
| 429 | Too many sign-in, recovery-code or setup-code attempts. |
| 502 | Google, Outlook or CalDAV rejected a write. Nothing was stored. |

## Rate limits

General API calls aren't rate-limited. Only credential guessing is. "Per address" is the connection's address; behind a reverse proxy, set `TRUST_PROXY=1` so it's the visitor's address from `X-Forwarded-For` (see [Configuration](../self-hosting/configuration.md)):

| Endpoint | Limit |
|---|---|
| Setup code claim | 10 wrong codes per hour per address, 30 per hour overall (`ADMIN_API_KEY` always works) |
| App registration (`POST /oauth/register`) | 20 per hour per address |
| Passkey login | 20 per 10 minutes per address |
| Recovery-code login | 10 per hour per address, 30 per hour overall |
| Night PIN check | 5 wrong tries per device and 30 for the whole family per 15 minutes (429) |
| Shared recipe pages and photos (`/r/*`) | 120 per minute per address |
| Google Photos pictures (`GET /api/google-photos/next`) | 300 per hour per key |
| Connecting Google Photos | 20 per hour |

On Workers, the free-tier quota (100k requests/day) is the practical ceiling. See [Cloudflare specifics](../self-hosting/cloudflare.md).

## Change detection

`GET /api/rev` returns `{ rev, revs, nightScreen }`. `rev` is a counter that goes up on every write. Poll it cheaply and refetch when it changes. `revs` (`{ events, lists, chores }`) counts changes per area, so a client can refetch only the part that changed: `lists` for lists and their items, `chores` for chores, completions, rewards and bonus points, and `events` for everything else that's shown (events, calendars, members, settings, meals). Changes to contacts, recipes, restaurants, journals, trackers, photos and [Newscast](../using/newscast.md) posts and reactions move only `rev`. Older servers leave `revs` out: refetch everything then. The apps do this every 30 seconds (wall screens every 10 while a remote Night screen is on). `nightScreen` is this key's remote [Night screen](#night-screen), `{ on, since, until }` or `null`. For push-style updates, use [webhooks](webhooks.md).

## Route groups

| Area | Routes |
|---|---|
| Household | `GET/PATCH /api/settings`, `PUT/DELETE /api/quiet-pin` (`{ pin }`, 4 to 8 digits; parent devices only, not display keys or connected apps; `settings.quietPin` says only whether one is set), `POST /api/quiet-pin/verify` (`{ pin }` → `{ ok }`, `ok: true` when no PIN is set; display keys may, connected apps can't; `429` after 5 wrong tries from one key or 30 across the family per 15 minutes), `GET /api/appearance`, `GET /api/me`, `GET /api/rev`, `GET /api/health` |

Night settings on `PATCH /api/settings`: the family's night hours are still `quietFrom` / `quietTo` (`HH:MM`, household time; both `null` = off), so existing scripts and automations keep working. `nightRest` (walls show the Night screen during them) and `nightHoldReminders` (transition reminders, leave-by/prep Live Activities, low battery alerts and the morning check-in reminder wait until they end) are booleans, `true` unless turned off. `darkWithNight: true` makes the dark schedule use the night hours; `darkFrom` / `darkTo` (here and on `GET /api/appearance`) then read as the night hours while they're set. `nightLook` is what wall screens show. See [Night](../using/night.md#api).

Color settings on `PATCH /api/settings`: `colorScheme` is a built-in id (`peacock` is the default; `meadow` is shown as Peach, `field` as Meadow, plus `ocean`, `lavender`, `midnight`, `eucalyptus`, `slate`, `ink`, `sage`, `graphite`, `berry`, `spring`, `summer`, `autumn`, `winter`, `harvest`, `festive`), `seasonal`, or a `customSchemes` id. `customSchemes` is the family's own schemes, up to 10, each `{ id: "custom-…", name, emoji, light, dark }` with `light`/`dark` as `{ bg, card, text, accent }` hex colors. A scheme whose text or derived dim text is under 4.5:1 on its background or cards, in either mode, is refused with 400 and the failing pairs. `accent`, `backgroundLight`, `backgroundDark` and `customColors` are kept for older clients. `POST /api/settings/color-schemes` (one scheme, display keys too) adds to the family's list without selecting it: `201` with the settings, `409` for a repeated id, `400` when the list already holds 10 (this holds under parallel requests), for too little contrast, or when `emoji` isn't empty or a single emoji.
`themeMode` is `light`, `dark`, `auto` (follow the device's system setting, the default for a family that hasn't picked one) or `scheduled` (dark between `darkFrom` and `darkTo`).
`typeface` is the family's typeface: `default` (Nunito, the default), `hyperlegible`, `dyslexia`, `modern`, `playful`, `storybook` or `handwritten`; anything else is refused with 400. It's also on `GET /api/appearance`, and a device can override it locally. Like the other family settings, a display key gets 403 changing it.
`language` is the family's language, `en` (the default), `de`, `fr`, or `es`; anything else is refused with 400. Shared screens show it, and so does anyone without their own (a member's `language`, `null` by default). A display key gets 403 changing it.
`timeFormat` is how clock times read: `auto` (the default), `12` ("3:40 PM") or `24` ("15:40"); anything else is refused with 400. On `auto`, the app follows each device's locale, and text the server writes (notifications, Live Activity headlines, insights) follows the `location` country: 12-hour for US, CA, AU, NZ, PH, IN, PK, BD, EG, SA and MY, 24-hour elsewhere, 12-hour with no location. A device can override it locally. A display key gets 403 changing it.
Feature switches on `PATCH /api/settings` are sent as the complete `features` object: `{ chores, lists, contacts, paint, photos, notes, messages, trackersReading, trackersMemories, trackersHealth, meals, newscast, polls, outings, checkIns }`. Each value is boolean. `contacts` defaults to `true` when omitted so clients from before the Contacts switch remain compatible; the newer tracker, meals, newscast, polls, outings and checkIns switches also default to on when omitted. The switches hide their feature in the app but keep its data and API available unless a route says otherwise.
| Setup | `GET /api/setup`, `POST /api/setup/claim` |
| Members | `GET/POST /api/members`, `PATCH/DELETE /api/members/{id}` (`grownUp: true` keeps `needsApproval` false; `seesFamily` defaults to `true` for a grown-up and `false` for a kid or a helper, and changing `grownUp` or `helper` without it moves it to that default; see [Family](../settings/family.md#members); `helper: true` (a [helper](../settings/family.md#helpers)) also makes them a grown-up and keeps `needsApproval` false, `grownUp: false` turns `helper` off, and `looksAfter` (a helper's kids) keeps only kids in the family; changing `helper` or `looksAfter` from a connected app is 403, and making someone with a full-access sign-in of their own a helper is 400; `grownUp: false` for a grown-up with a private journal entry or a full-access key, passkey or app sign-in of their own is 403 unless the request is their own full-access device, and nothing in that request changes), `PUT /api/members/{id}/avatar` (`{ avatar }`, an emoji, a 1-2 letter initial or `null`; admin keys for anyone, a display key only for its own member and never a widgets key, else 403), `PUT /api/members/{id}/language` (`{ language }`, `en`, `de`, `fr`, `es` or `null` to follow the device and the family; the same rules as the avatar), `PUT /api/members/{id}/picture` (a [profile picture](../using/profiles.md#profile-pictures): a small square image as the body, `image/webp`, `image/jpeg` or `image/png` at most 200 KB, its size in `X-Photo-Width` / `X-Photo-Height`, optional `?from=<photoId>` for the family photo it was cropped from; replaces the old one and returns `{ picture }`, the image's url) and `DELETE /api/members/{id}/picture` (`{ picture: null }`). Both take the same keys as the avatar, never a connected app (403); a member's `picture` is that url or `null`, fetched like a photo (`GET /api/photos/{id}/image`, cached for good: a new picture gets a new url). `GET /api/members/{id}/stats?period=today\|week\|month\|year\|all` (a member's profile numbers; wall screens and kids' devices too, see [Member stats](#member-stats)) |
| Calendars | `GET/POST /api/calendars`, `PATCH/DELETE /api/calendars/{id}`, `POST /api/calendars/{id}/sync`. `GET` marks the family's [default calendar for new events](../settings/calendars.md#calendars) with `default: true` (at most one): `settings.defaultCalendarId` when a parent picked one that's writable and on, else Kinwall's pick. Set it with `PATCH /api/settings` `{ defaultCalendarId }` (admin; `null` goes back to Kinwall's pick). `settings.defaultEventMinutes` (15, 30, 45, 60, 90, 120 or 180; 60 unless set) is the family's [new event length](../settings/calendars.md#calendars): the app's event sheet uses it for the end, and a shared event saved with a time and no `end`, or a meal event with no recipe time, lasts that long; `POST /api/events` still needs an `end`. Calendars carry `filter: { mode: "all" \| "only" \| "except", keywords, allDay: "any" \| "allDay" \| "timed", categoryIds }`, set with `PATCH` (admin; `null` clears it). See [Calendar filters](../using/calendar.md#calendar-filters). |
| Accounts | `GET /api/accounts`, `DELETE /api/accounts/{id}`, `POST /api/accounts/caldav`, `GET /api/accounts/{id}/remote-calendars`, `POST /api/oauth/{kind}/start`, `GET /api/oauth/{kind}/callback` |
| Providers | `GET /api/providers`, `PUT /api/providers/public-url`, `PUT/DELETE /api/providers/{kind}` |
| Events | `GET /api/events?from&to[&memberId][&calendarId][&includeHidden=true]` (`from` and `to` are ISO dates or date-times at most 400 days apart, else `400`; a repeating event gives at most 1,000 instances per request; hidden events and events a calendar filter leaves out aren't listed; `includeHidden=true`, admin keys only, lists them too with `hidden: "event" | "series" | "filter"`), `PUT /api/events/{id}/hidden` (`{ scope: "occurrence" | "series", occurrenceStart? }`: hide it, or its whole series, from the family; `occurrenceStart` picks one occurrence of a recurring Kinwall event) and `DELETE /api/events/{id}/hidden?scope=…` (show it again), `GET /api/calendars/{id}/hidden` and `DELETE /api/calendars/{id}/hidden/{hiddenId}` (a calendar's hidden events, and showing one again): admin keys only, on any calendar, read-only ones too. See [Hiding events](../using/calendar.md#hiding-events). `POST /api/events` (leave out `calendarId` for the family's default calendar; `400` when no calendar can take events), `GET/PATCH/DELETE /api/events/{id}` (`start` and `end` are ISO date-times with `Z` or a UTC offset, like `2026-09-24T14:00:00Z`, or `YYYY-MM-DD` dates for an all-day event, with `end` not before `start`; `rrule` needs a `FREQ` of `DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY` and can't use `BYHOUR`, `BYMINUTE` or `BYSECOND`, and a repeat that never happens from the event's start (the 30th of February) is refused; anything else is a `400`. To a display key, an event the family doesn't see (hidden, or left out by a calendar filter) is a `404` here, with no linked items or notes. Events have `busy`: `false` shows one as [free](../using/events.md#free-or-busy), written through to Google, Outlook and CalDAV; and `description`, the event's [notes](../using/events.md#event-notes) as plain text with line breaks, synced both ways, `""` clears them), `GET /api/events/{id}/items`. In `GET /api/events`, an event linked to a planned meal has `meal: { id, status, mealKind, restaurantId, orderType, eaterCount, orderCount }` (`null` for other events) for the calendar's [meal marks](../using/calendar.md#meals-on-the-calendar), `PUT /api/calendars/{id}/events/sync` (admin; see [Syncing events from an automation](#syncing-events-from-an-automation)) |
| Categories | `GET/POST /api/categories`, `PATCH/DELETE /api/categories/{id}`, `POST /api/categories/reorder`. Display keys read only; changes are admin |
| Village | `GET /api/village`, `PUT /api/village/name` (the name other families see), invites, links, groups, `PUT /api/village/groups/{id}/block-choice` with `{ family, choice: "stay" | "leave" }` for each blocked-family group decision, `GET/PUT/DELETE /api/events/{id}/village` and `GET/PUT/DELETE /api/trips/{id}/village` with `…/rsvp`, `…/comments`, `…/read`, `…/invites`, `…/leave` and `…/places` (places to stay the families suggest and rate; a wall or kid's device can read them without prices and rate), `GET /api/village/trip-invites` with `…/{id}/accept` and `…/{id}/decline`. Admin keys only, never connected apps; 404 while the Village switch is off. See [Village](../using/village.md#api) |
| Chores | `GET/POST /api/chores`, `PATCH/DELETE /api/chores/{id}` (`rrule` repeats daily or slower, like an event's, and one that never happens from `dueDate` is a `400`; `dueTime` is the start time, `"HH:MM"`, and `timerMinutes` the [timer](../using/chores.md#start-time-and-timer), 1-240; `memberIds` gives [several people](../using/chores.md#chores-for-several-people) their own copy, linked by `groupId`: a `PATCH` to one copy changes them all except `memberId` and `sort`, `memberIds` on a `PATCH` sets exactly who has one, and a `DELETE` removes them all; with `oneOf: true` and two or more `memberIds` it's instead one Anyone chore only they can do, shown as `eligibleMemberIds`, finished by the first tick, and crediting anyone else is a `400`; `schoolDaysOnly: true` makes an ordinary chore [only required on school days](../using/chores.md#only-required-on-school-days), saved `false` for schoolwork, ongoing chores and repeat goals), `GET /api/chores/day?date=` (a chore that's optional that day has `optional: true`: shown and tickable, but left out of `GET /api/chores/counts` and the Board's `chores` counts, ticked or not; the Board's `timedChores` and `otherChores` carry the same `optional`. A chore Free time needs has `freeTime: true`, for kids with [routine mode](../using/routine-mode.md) on and dates from today: the same chores `GET /api/routine-mode/{memberId}` counts in `total` and `remaining`, ticked or not; a kid's own device gets it only on its own chores), `POST/DELETE /api/chores/{id}/complete`, `GET /api/chores/pending`, `POST /api/chores/{id}/approve`, `POST /api/chores/{id}/reject` (the last three admin only; see [Parent approval](../using/chores.md#parent-approval)), `GET/POST /api/chore-suggestions`, `POST /api/chore-suggestions/{id}/seen`, `DELETE /api/chore-suggestions/{id}` (take back a waiting one), `POST /api/chore-suggestions/{id}/approve\|decline` (the last two admin only; see [Kids suggest chores](../using/chores.md#kids-suggest-chores)) |
| Bonus points | `POST /api/points/awards {memberId, points (1-500), note? (up to 80), date? (YYYY-MM-DD, today or earlier; default today)}` gives a member points outside a chore and returns `{ award, balance }`; `GET /api/points/awards?memberId=` lists them newest first (last 100); `DELETE /api/points/awards/{id}` takes one back and returns `{ ok, balance }`. Admin only, and `403` while Chores & points is off. They count toward the balance, today/week points, the leaderboard and `pointsEarned`, never completions or streaks. In the points ledger they're entries with `reason: "bonus"`, `ref` the day and a `note`. See [Bonus points](../using/chores.md#bonus-points) |
| Chore library | `GET/POST /api/chore-library`, `PATCH/DELETE /api/chore-library/{id}`, `POST /api/chore-library/{id}/assign` (admin only). Saved chores that aren't on a schedule, each with `lastDone`, `lastMemberId`, `lastMemberIds` (everyone it last went to), `lastOneOf` (that hand-out was just one of them), `timesAssigned` and `open` (a chore made from it still to do). `POST` takes `fromChoreId` to save an existing chore (and link it). `assign` takes `{ date, memberId?, memberIds?, oneOf?, dueTime?, rrule? }` and returns the new chore, with `libraryId` set; `memberId` defaults to the item's suggested person, `memberIds` gives several people a linked copy each (as on `POST /api/chores`), and `rrule` makes it repeat from `date` (one that never happens is a `400`). `POST /api/chores` also accepts `libraryId`. See [Chore library](../using/chores.md#chore-library). |
| Leaderboard | `GET /api/leaderboard?period=today\|week\|month` |
| Together goal | `GET /api/together` (display keys too): `{ from, to, goal, best }`. `goal` is `{ chores, reward, done, met, streak }` (approved chores by people this household week; `null` while off); `best` is `[{ memberId, thisWeek, best }]` in member order (`null` while personal best is off; a person's own device gets only theirs). `404` while Chores is off or both are off. Set with `togetherGoal` and `personalBest` on `PATCH /api/settings`. See [Together goal](../using/chores.md#together-goal) |
| To-do apps | `GET /api/tasks/accounts`, `POST /api/tasks/accounts/todoist` (`{ token }`, checked with Todoist, then kept encrypted), `POST /api/tasks/accounts/{google\|microsoft}/start` (`{ loginHint? }` → `{ url }`, the tasks permission alone; finishes on `/api/oauth/{kind}/callback`, back to Settings with `?taskAccount=` or `?taskError=`), `DELETE /api/tasks/accounts/{id}` (its links go; items stay on both sides), `GET /api/tasks/accounts/{id}/lists`, `GET /api/tasks/links` (every synced list and its status: `lastSyncedAt`, `lastError`, `lastErrorCode` `'revoked'`, `syncFailures`, `retryAfter` after a 429, `needsReconnect` for one imported from an export without its account; display keys may read it), `PUT /api/tasks/links/{listId}` (`{ accountId, remoteId }` or `{ accountId, newListName }`; to-do lists only; syncs once before answering), `DELETE /api/tasks/links/{listId}`, `POST /api/tasks/links/{listId}/sync`. Everything but `GET /api/tasks/links` is for parent devices. See [To-do apps](../using/todo-apps.md). |
| Lists | `GET/POST /api/lists`, `PUT /api/lists/order` (the family's list order), `GET/PATCH/DELETE /api/lists/{id}` (lists carry `isDefault`, the family's default list for its shopping type; `PATCH {isDefault: true}` makes it so and clears the type's previous one, parent devices only; `?store=` for a shopping trip view, `?suggestions=false` for just the list and its items; each list's `itemsRev` goes up when its items change), items, `POST /api/lists/{id}/items/move` `{itemIds, toListId}` (to another list of the same type), steps (`POST/PATCH/DELETE .../steps[/{stepId}]`, `POST .../steps/reorder`), `clear-completed`, `reset`, `reorder`, `groups` (items and steps carry `addedBy` and `checkedBy`, `{memberId}` or `{label}`; lists carry `lastDoneAt` and `lastDoneBy`; a kid's own device changes only its own, unassigned or own-list items, else `403`; display keys may `PATCH` a list's `sortBy`, `groupBy` and `keepChecked` only, and can't delete lists or set their order), `POST /api/lists/values` (rename or remove a store, category or aisle; `catalog` for one list type only), `PUT /api/lists/aisles` (a store's aisle order, per list type with `catalog`), `GET /api/lists/stores` (each list type's stores), the catalogs, one per shopping list type (a list's `catalog`: `groceries` or `shopping`; `GET/POST /api/lists/remembered` with `?catalog=`, `?q=`, `?store=` and `?tag=`, `PUT/DELETE /api/lists/remembered/{key}`, each item with `tags`, its categories; `PATCH /api/lists/remembered-tags` `{from, to}` renames a category on every item, `to: null` removes it), `GET /api/lists/{id}/barcodes/{code}` (shopping and pantry lists; pantry shares the groceries catalog; a scanned product's name: the family's own, else [Open Food Facts](https://world.openfoodfacts.org) and its household, beauty and pet food databases; add it with `barcode` on the item to remember it). Items carry `onSale` (shopping lists; checking the item off clears it). Pantry lists (`kind: "todo"` with `purpose: "pantry"`, so older apps see a to-do list): an item's `dueDate` is its use-by date, `gotOn` is the nullable YYYY-MM-DD date it was bought or received (create/update; null clears; omitted on create means unknown), and `category` where it's kept, and `restock: true` puts used-up (checked off) food on the grocery list; `POST /api/pantry/stock` `{listId, items: [{title, quantity}]}` puts bought food on a pantry list, got on today (food already open there is skipped and returned in `skipped`; `dueDate` is filled only from the same food's earlier got-on to use-by span), `GET /api/pantry/recent` (open food by the day it was got and who added it, within `?days=`, default 14), `GET /api/pantry/expiring` (what to use within `?days=`, default 7) and `GET /api/pantry/suggestions` (recipes that use it up, plus optional `similar` ideas with the same main food) read across them, display keys too. Occasions are pantry lists with `startsOn` and `endsOn` (YYYY-MM-DD, both or neither); items moved onto one carry `fromListId`; `POST /api/lists/{id}/items/{itemId}/had-one` `{quantity}` counts one down (a stale `quantity` changes nothing, so two taps count once) and `POST /api/lists/{id}/leftovers` `{gone, keep}` finishes one in a single retry-safe step (kids' devices: `403`). See [Lists](../using/lists.md#api-and-mcp) and [Meals](../using/meals.md#api-and-mcp) |
| Meals | `GET/POST/PATCH/DELETE /api/recipes[/{id}]`, `POST /api/recipes/import`, `POST /api/recipes/import-url` (read a recipe web page, optionally saving it; a preview says in `updates: { id, name }` which recipe saving would replace, and with `photo: true` has the photo as a `data:` image in `photo`), `POST /api/recipes/parse-text` (read pasted recipe text), `PUT /api/recipes/{id}/rating` (`{ memberId, stars }`: set a member's 1-5 stars, `null` or `0` clears; wall and member devices too, a member's own device only for them; recipes carry `rating: { average, count, byMember }`), `PUT /api/recipes/{id}/favorite` (`{ memberId, favorite }`: a member's heart, same devices as rating; recipes carry `favoritedBy`, member ids, and `GET /api/recipes?favoriteOf=<member id>` lists only theirs), `GET /api/recipes/{id}/source.pdf` and `GET /api/meals/{id}/source.pdf` (the recipe card PDF, fetched from the record's own `sourceUrl`), `GET /api/recipes/{id}/image` and `GET /api/meals/{id}/image` (the recipe photo from its own `imageUrl`), `POST /api/recipes/{id}/share` (get the recipe's link, making a family-only one if it has none: `{ url, token, createdAt, public, readable }`; an optional body `{ public?, readable?, newPreview? }` makes it public or family-only, picks the readable or hard-to-guess link, or replaces the preview code) and `DELETE /api/recipes/{id}/share` (stop sharing: every link stops working, the family's too), `POST /api/recipes/{id}/send` (`{ to: [memberId…], note?, memberId? }`: send the recipe to people in the family as a feed entry and a push to their own devices, opening `/#/meals?recipe=<id>`; empty `to` is everyone but the sender; any device of the family, a person's own device sends as them and a wall screen must give `memberId`; `note` is up to 140 characters with no links and is refused while the sender's posting is paused; answers `{ to }`), with admin keys seeing `share: { url, createdAt, public, readable }` or `null` on each recipe, `GET/POST/PATCH/DELETE /api/meals[/{id}]`, `GET /api/meals/projection`, `POST /api/meals/projection/apply`, `POST /api/meals/{id}/swap` (`{ otherId }`: trade two meals' date and slot), `POST/DELETE /api/meals/{id}/calendar-link`, `POST /api/meals/{id}/calendar-event`, `GET/POST/PATCH/DELETE /api/restaurants[/{id}]` (the restaurant binder with menus; display keys may read it) and `POST /api/restaurants/parse-menu` (read pasted menu text), `POST /api/restaurants/import` (add a restaurant from a phone: match by name or add, fill only empty fields, add menu items not already there; see [Add restaurants from your iPhone](../using/meals.md#add-restaurants-from-your-phone)) and `POST /api/restaurants/details` (read a restaurant's web page or Maps link without saving), `PUT/DELETE /api/meals/{id}/orders/{memberId}` (each person's order on a dining-out night; wall and member devices too), `POST /api/meals/{id}/ask-orders` and `GET /api/events/{id}/meal`. See [Meals](../using/meals.md). |
| Trackers | `GET/POST /api/trackers`, `GET/PATCH/DELETE /api/trackers/{id}`, `GET /api/trackers/summary?year=`, `GET /api/trackers/{id}/cover` (a reading entry's `coverUrl`, fetched by the server; a media token as `?key=` works for `<img>`); a reading entry's `data.log` (`[{date, amount}]`, pages or minutes read each day) is kept by the server as progress changes and ignored when sent; a reading entry saved without `data.bookId` is linked to the library book with the same title, author and format (`audiobook`, or `book` for anything else), or one is added (a book the family has, even for status `want`: the wishlist is only `wanted: true` books; reading or finishing a wishlist book takes it off the wishlist), so the response carries its `bookId`, `GET /api/books/search?q=` (book lookup via [Open Library](https://openlibrary.org); results carry `isbn`, `series`, `seriesNumber`, `lexile`, `genres` and `workKey` when known), the family library (`GET/POST /api/library` with `?q=`, `?format=book|audiobook`, `?unread=1`, `?lent=1`, `?location=` and `?shelf=kids|grownups` (by `effectiveShelf`; `everyone` books are on both); books carry `shelf` (`kids`, `grownups`, `everyone`, or `null` for Auto; `POST` and `PATCH` take it from parent devices only, else `403`), `effectiveShelf` (its `shelf`, else Auto: `kids` for children's, young adult or picture book genres, under 1000L, 48 pages or fewer, or read only by kids; otherwise `grownups`), `format` (`book`, the default, or `audiobook`: a paper copy and an audiobook of one title are two books), `location`, `lentTo` and `lentOn`, and readers carry `readAt` (YYYY-MM-DD of their latest reading: finished, else last logged, else last changed; `null` for want to read with nothing logged) and, for an audiobook, `narrator`, `minutesListened` and `totalMinutes`, and `PATCH {lentTo}` lends one out, dated today unless `lentOn` is given, `{lentTo: null}` when it's back; `GET/PATCH/DELETE /api/library/{id}`, `GET /api/library/{id}/cover`, `POST /api/library/{id}/details` (look it up on Open Library now, parent devices: fills only empty fields, `404` when there's no confident match; books added without details are also looked up in the background; older books require an explicit lookup); books carry `workKey`, `ratingsAverage`, `ratingsCount` and `lookedUpAt`; `POST` with only an `isbn` looks the book up, a duplicate ISBN is a `409` with the book (as is an ISBN given for the same title and format saved without one, which gets the ISBN), and each book lists `readers` from reading entries whose `data.bookId` is its id; removing is for parent devices) and `GET /api/books/covers/{coverId}` (a result's thumbnail). A member's own device adds and edits only theirs or the family's, and deletes only theirs (else `403`). A `title` can't start with `enc:v1:`, the marker of an encrypted health value (`400`, also on import). See [Trackers](../using/trackers.md). A connected app's OAuth token gets no health entries (403 when asked for one) unless the `aiHealthAccess` setting is on; see [MCP server](mcp.md#health-entries). |
| Activity plugins | `GET /api/plugins/catalog`, `GET/POST /api/plugins`, `PATCH/DELETE /api/plugins/{id}`, `POST /api/plugins/{id}/update`, `GET/PUT /api/plugins/{id}/data`, `POST /api/plugins/{id}/playtime` (a member's own device reads and saves data and sends play time only for them, or `member: ''`, else `403`), `DELETE /api/plugins/{id}/playtime?member=&date=` (resets one person's [activity chore](../using/chores.md#activity-chores) time for a day, default today in the household timezone; chores it already completed stay done; full access only). Actions: `POST /api/plugins/{id}/actions/{name}` with `{ member, input }` queues one of the actions the plugin's manifest declares (listed with each plugin in `GET /api/plugins`; full access only); the player reads them with `GET /api/plugins/{id}/actions/pending?member=` and deletes each once applied with `DELETE /api/plugins/{id}/actions/{itemId}`. `GET /api/plugins/{id}/data?member=` reads what a plugin saved, for integrations too. See [Activities](../using/activities.md#activities-from-others) and [Building activity plugins](../contributing/plugins.md). |
| Check-in questions (`temp-check`) | `GET/PUT /api/members/{id}/temp-check?date=` (today by default): a person's daily questions and answers (`{ settings, sleep, feelings, goal, goalSkipped, answered, custom, private }`). `PUT` changes only the fields sent; `feelings` not on their list join `custom`, and `custom` replaces it. Display keys may (today only; a member's own device only for them). `sleep`, `feelings`, `custom` and `followup` are withheld (`private: true`, `null`) from a shared wall screen, another member's device and a connected app without `aiHealthAccess`; a connected app can't set them either (403). `followup` (`{ outcome, helped, hindered, next }`, the evening goal check) is today only, or yesterday while last night's check-in is open (until noon, their morning check-in questions or `lastNightSkipped: true`; display keys may send only `followup`, `drained` and `lastNightSkipped` for it); `followupOpen` says it's showing. `drained` (`full`, `ok`, `low`, `empty` or `skip`, the energy battery's evening question) has the same days, their own device or an admin key, and is withheld like sleep; `drainedOpen` says it's showing. Today's response has `lastNight` (`{ date, pending }` or `null`). See [Last night's check-in](../using/snapshot.md#last-nights-check-in). See [check-in questions](../using/snapshot.md#check-in-questions). |
| Medications | `GET/POST /api/medications`, `PATCH/DELETE /api/medications/{id}`, `DELETE /api/medications` (all data), `GET /api/medications/due`, `POST /api/medications/{id}/doses`, `GET /api/members/{id}/medications?days=` (history doses include `snoozedUntil` for the requesting viewer), `POST /api/members/{id}/day-started` (the person's own device only, a grown-up's own full-access device included), refills: `GET /api/medications/{id}/refill`, `POST /api/medications/{id}/refill-request` (parent devices and the person's own device); who to ask is a contact (`refill.contactId`), whose phones can carry a phone menu (`phones[].menu`). 404 while `settings.medications` is off. Adding and changing: admin keys. Shared walls get due doses (names only with `medicationNamesOnWalls`) and mark them; a member's own device only theirs; connected apps 403 without `aiHealthAccess`. Settings `medications` and `medicationNamesOnWalls` can't be changed by a connected app. See [Medications](../using/medications.md#api). |
| Journal | `GET /api/members/{id}/journal?to=&days=`, `POST /api/members/{id}/journal`, `PATCH/DELETE /api/members/{id}/journal/{entryId}`, `PUT /api/members/{id}/journal/privacy`: a person's days (Temp check and goal checks) and their own entries. Their own device (display key they own) and admin keys only; 403 for shared walls, other members' devices and connected apps without `aiHealthAccess`. Private entries' `text` is `null` unless the key belongs to them (`owner`). See [Journal](../using/journal.md#api). |
| Insights | `GET /api/members/{id}/insights?range=4w\|3m\|1y`: a person's per-day series (sleep, feelings, goal set and how it went, journal entry counts and moods, chores, points, activity minutes, books finished, timed events and the latest event end), plain summaries and, after 21 days with check-ins, connections with their counts and confidence. Computed on request, nothing stored. Their own device and admin keys only; 403 for shared walls, other members' devices and connected apps without `aiHealthAccess`. See [Insights](../using/insights.md). |
| Energy battery | `GET /api/members/{id}/battery`: a person's rough daily energy for the last 7 days and 3 days ahead (`{ on, today, days: [{ date, forecast, start, drain, level, reasons, lowBefore, felt }], warnings }`), from sleep and feelings against events, chore points and goals, adjusted by their evening `drained` answers, with every reason. `on` is false unless `tempCheck.battery` is on. Computed on request, nothing stored. Their own device and admin keys only; 403 for shared walls, other members' devices and connected apps without `aiHealthAccess`. See [Energy battery](../using/battery.md). |
| Daily check-in | `POST /api/members/{id}/check-in`: once per member per household day; display keys may (a member's own device only for them). See [Daily check-in](../using/snapshot.md#check-in-points). |
| Snapshot & weather | `GET /api/snapshot?member=&range=day\|week`, `GET /api/board?days=`, `GET /api/weather`, `GET /api/geocode?q=`, `GET /api/tidbits?sources=&onThisDay=&birthsAfter=&triviaCategories=&triviaDifficulties=` (all optional; a display's own picks, else the family's) |
| Keys & pairing | `GET/POST /api/keys`, `PATCH/DELETE /api/keys/{id}`, `POST /api/pair`, `/api/pair/approve`, `/api/pair/poll` |
| Displays | `GET/POST /api/displays/night-screen` (admin): start or end the Night screen on wall screens. See [Night screen](#night-screen). |
| Passkeys & recovery | `/api/passkeys*`, `/api/sessions/logout`, `GET/POST /api/recovery-codes`, `POST /api/recovery/login` |
| Connected apps | `GET /api/authorizations`, `GET /api/authorizations/request`, `POST /api/authorizations/approve`, `PATCH /api/authorizations/{id}`, `DELETE /api/authorizations/{id}` |
| Webhooks | `GET/POST /api/webhooks`, `PATCH/DELETE /api/webhooks/{id}`, `POST /api/webhooks/{id}/rotate` |
| Push | `GET /api/push/vapid-public-key`, `/api/push/subscriptions*` (the endpoint must be `https` on a browser push service: Apple `*.push.apple.com`, Google `fcm.googleapis.com`, Microsoft `*.notify.windows.com` or Mozilla `*.push.services.mozilla.com`, else 400; up to 10 browsers per key, a new one replaces that key's oldest browser (never a phone's Kinwall app registration); on a kid's own device `memberIds` is always just that kid, and pushes for other people never reach it), `POST /api/push/test/{id}`, `POST /api/notify`, `GET /api/notifications` (a kid's own device gets only family-wide rows and its own, without the household summary or parent-facing medicine notes; a wall screen leaves out those notes and messages only for grown-ups; `privacy` notes (a device now belongs to someone, their private journal changed) show only on that person's own devices, and a kid's device leaves out the ones about devices; a list update or new poll is left out for the device that made it and that person's other devices; each row has `removable`, whether this key may delete it), `DELETE /api/notifications[/{id}]` (admin; a `privacy` note only from a device of the person it's about, which a kid's own display key may also remove, else 403; clearing all leaves other people's), `PUT/DELETE /api/live-activities/tokens` (the iPhone app's Live Activity tokens, for its own device; a device keeps its 8 newest, the oldest are dropped) |
| Rewards | `GET/POST /api/rewards`, `PATCH/DELETE /api/rewards/{id}`, `POST /api/rewards/{id}/redeem`, `GET /api/rewards/redemptions`, `POST /api/rewards/redemptions/{id}/approve`, `/decline`, `/given`, `POST /api/rewards/redemptions/{id}/cancel`, `PUT /api/members/{id}/reward-goal`. Display keys list, redeem (alone or split with others: the others' shares wait for a parent's approve) and set a goal (a member's own device only for them; its `GET /api/rewards/redemptions` returns only its member's requests, and `?memberId=` for someone else is `403`; a wall's list leaves out declined requests and their notes), and cancel a member's own pending request from that member's own device (refunded, removed; 403 for walls and other members' devices, 409 once decided); the rest is admin. A reward's `holiday` (holiday shop) keeps it from display keys, and from `?memberId=` lists, while the holiday countdown is off; redeeming one or setting it as a goal then is `409`, and a goal already on one reads as none until the next countdown. See [Rewards](../using/rewards.md#export-api-and-integrations) |
| Holiday countdown | `GET/PUT /api/countdown` (admin), `GET /api/members/{id}/countdown`, `POST /api/members/{id}/countdown/{day}/open`, `GET /api/members/{id}/countdown/{day}` (a day they already opened, read-only), `GET /api/countdown/{day}/image`, `GET /api/countdown/shop` (`{ open, title, until, style }`, the holiday shop's state), `POST /api/members/{id}/countdown/ask` and `POST /api/members/{id}/countdown/approve` (the gate's grown-up OK, admin). Display keys open days, look at opened ones again and ask (a member's own device only for them) and read the shop. Nothing about a day still ahead reaches a display key. See [Holiday countdown](../using/rewards.md#holiday-countdown) and [Holiday shop](../using/rewards.md#holiday-shop) |
| Stickers | `GET /api/members/{id}/points` (a member's own device gets another member's balance and totals with `entries: []`: the itemized history is for that member, walls and parents), `GET /api/stickers/packs`, `POST /api/stickers/packs/{packId}/buy`, `GET/POST /api/stickers/scrapbook/{memberId}`, `PATCH/DELETE /api/stickers/scrapbook/{memberId}/{id}`. A member's own device buys and decorates only for them (else `403`). |
| Photos | `GET/POST /api/photos` (POST body: the raw image), `GET /api/photos/quota`, `PATCH/DELETE /api/photos/{id}`, `GET /api/photos/{id}/image`, `POST /api/photos/export-link`, `GET /api/photos/export.zip`, `POST /api/photos/import` (body: the zip), `GET/POST /api/coloring-pages` (POST body: the PNG), `DELETE /api/coloring-pages/{id}` |
| Photo folder | `GET /api/photo-folder/next` (self-hosted with `PHOTO_FOLDER`): the next picture, its folder's name URL-encoded in `X-Caption`; display keys may call it. `GET /api/settings` says `photoFolder: true` when there is one. See [Photo folder](../using/photos.md#photo-folder). |
| Google Photos | `GET /api/google-photos`, `POST /api/google-photos/connect`, `DELETE /api/google-photos`, `GET /api/google-photos/next?w=&h=`. See [Google Photos](#google-photos). |
| Newscast | `GET /api/newscast?days=&before=`, `POST /api/newscast/posts`, `POST /api/newscast/kudos` (preset phrases only; bonus `points` from admin keys only), `DELETE /api/newscast/posts/{id}[?alsoPhoto=true]`, `PUT /api/newscast/reactions` (only on items in the last 30 days of the feed, else `404`). Display keys read, post and react; a person's own device posts and reacts only as them (else `403`), a wall screen sends `memberId` (else `400`); deleting is for the author's own device or an admin key (a parent's removal leaves a "Removed by a parent" note for the author). `404` while the `newscast` feature is off. Never health, journals, check-ins, goals, rejections, declines or points; kids' devices and walls never get grown-ups-only posts. `GET /api/on-this-day` (display keys too) lists the family's own memories, photos, drawings and finished books from today's date in earlier years, by Newscast's rules; `POST /api/on-this-day/hide {key}` (admin keys) hides one for good. `GET /api/our-week` (display keys too) is last full week's family counts. `GET /api/questions/today` (display keys too) is the [question of the day](../using/newscast.md#question-of-the-day) with answers and family trivia; `PUT /api/questions/today/answer`, `DELETE /api/questions/today/answer/{memberId}` and `POST /api/questions` work from display keys (a person's own device only as them; suggestions from non-admin keys wait for an OK); `POST /api/questions/{id}/approve` and `DELETE /api/questions/{id}` need an admin key. See [Newscast](../using/newscast.md#api). |
| Home upkeep | `GET /api/upkeep/jobs` (soonest due first, each with `nextDue`, `status` (`overdue`, `due`, `soon`, `later` or `done` for a one-off) and `lastDone`; query `status` (comma-separated), `thing`, `member`, `area`, `archived` (`true`, `false`, `all`)), `GET /api/upkeep/jobs/{id}`, `POST /api/upkeep/jobs` (`{ title, emoji?, thingId?, areaId?, repeatKind?, every?, unit?, onMonths?, onDay?, startOn?, dueOn?, headsUpDays?, memberId?, contactId?, usualCostCents?, steps?, supplies?, suppliesListId?, suppliesDays?, chorePoints?, wallVisible?, archived? }`: `repeatKind` `after` (the default) needs `every` and `unit` (`day`, `week`, `month`, `year`), `on` needs `onMonths` (1-12) and `onDay`, `once` takes `dueOn`; `chorePoints` needs a kid as `memberId`), `PATCH/DELETE /api/upkeep/jobs/{id}` (a deleted job's history stays), `POST /api/upkeep/jobs/{id}/done` (`{ doneOn?, memberId?, contactId?, costCents?, reading?, readingUnit?, notes? }` → `{ entry, job }` (or `{ entry: null, job, pending: true }` while the linked chore awaits parent approval); display keys too, for the last 7 days and without cost, reading, notes or pro), `POST /api/upkeep/jobs/{id}/snooze` (`{ until }`, `null` to clear), `POST /api/upkeep/jobs/{id}/skip`, `POST /api/upkeep/jobs/{id}/calendar` (`{ date?, startTime?, endTime?, calendarId? }`; `409` if it's already on the calendar), `GET/POST /api/upkeep/things`, `GET/PATCH/DELETE /api/upkeep/things/{id}` (`archived: true` is "Sold or gone" and puts its jobs away too), `GET/POST /api/upkeep/areas`, `PATCH/DELETE /api/upkeep/areas/{id}`, `GET /api/upkeep/log` (newest first; query `job`, `thing`, `member`, `year`, `q`, `limit`), `PATCH/DELETE /api/upkeep/log/{id}`, `POST /api/upkeep/files?thing=|entry=` (the file as the body: WebP, JPEG, PNG or PDF, at most 2 MB, its name URI-encoded in `X-File-Name`; up to 20 each; `409` when storage is full), `GET /api/upkeep/files/{id}` (takes a parent's media token as `?key=`), `DELETE /api/upkeep/files/{id}`, `GET /api/upkeep/starters` and `POST /api/upkeep/starters` (`{ keys }`). A kid's own device reads its kid's jobs and history and marks them done; a wall reads the jobs shown on walls and marks them done (and gets no history, `403`); both read things and areas without costs, serials, notes, files or pros, and may delete a Done made with that same device key in the last 15 minutes (Undo). The rest is admin. `404` while the `upkeep` feature is off. See [Home upkeep](../using/upkeep.md). |
| School | `GET /api/school/subjects[?archived=all]`, `POST /api/school/subjects`, `PATCH`/`DELETE /api/school/subjects/{id}` (parents); `GET /api/school/kids`, `PUT /api/school/kids/{memberId}` (`{ mode: home \| enrolled, grade?, approveLogs? }`), `GET /api/school/kids/{memberId}/terms-used` (the highest term with a grade or report card photo saved, any year; parents), `DELETE /api/school/kids/{memberId}` (parents; a kid also has `dayStart`, `dayEnd`, `schoolDays`, `calendarIds` (the school's and district's calendars), `halfDayEnd` and `halfFromSchoolTime` (a half day's end and ride home), `lastDay` (`YYYY-MM-DD`), `schoolContactId`, `teacherName`, `teacherEmail` and `teacherLink` (null on a wall or kid's device), `contactIds`, `terms`, `yearStart` (`MM-DD`, default `08-15`), `toSchoolBy`/`fromSchoolBy` (`bus` or a grown-up's member id) and `toSchoolTime`/`fromSchoolTime`, and a `PUT` changes only the fields sent; kids with the same `schoolContactId` share its schedule fields, and the bus times among those whose leg is `bus`); `GET /api/school/records?memberId=&year=` (the kid's school year, from their `yearStart`: approved minutes and days, by subject and month, portfolio photos and report card photos) and `PUT /api/school/report-cards` (`{ memberId, year, term, photoId }`, `null` clears it); a log takes a `photoId` (upload it with `POST /api/photos?family=0`; it's deleted with the last log or report card using it), a kid `yearGoalHours`, `yearGoalDays` and `dailyGoalMinutes`, a subject `goalHours`; `GET /api/school/grades?memberId=&year=` and `PUT /api/school/grades` (`{ memberId, year, term, subjectId, grade }`, empty `grade` clears it; parents only, never a wall or kid's device); `GET /api/school/logs?from=&to=&memberId=&pending=1`, `POST /api/school/logs` (`{ memberIds, subjectId?, date?, minutes, title?, notes? }`: one log per kid with a shared `groupId`; walls and kids' devices too, a kid's device only for its kid), `PATCH`/`DELETE /api/school/logs/{id}[?all=1]` and `POST /api/school/logs/{id}/approve[?all=1]` (parents; `all=1` acts on every kid's copy); `GET /api/school/summary?from=&to=` (approved minutes by kid and subject); `GET /api/school/days?from=&to=` (at most 63 days; walls and kids' devices too: each kid's `kind` per day, `school`, `half`, `off`, `weekend` or `summer`, with the `reason` event, `last` and `marked`, and `left`, the school days left to each kid's last day) and `PUT /api/school/days/{memberId}/{date}` (`{ kind: school \| half \| off \| null }`, parents: a mark over what the calendars say; `null` clears it). `GET /api/school/lunch?date=` (default tomorrow; walls and kids' devices too: each kid who goes to a school, their `lunch` setting (`school`, `packed` or `ask`), `choice` (`school` or `packed`), `day`, `menu` (the school lunch from Meals), `askFrom` and `locked`) and `PUT /api/school/lunch/{memberId}/{date}` (`{ choice: school \| packed }`; a kid's device only for its kid, and a wall or kid's device only until that morning's cutoff; a packed lunch is a lunch meal with the kids as `eaterIds`, and a one-off packing chore); both need Meals on. A kid also has `lunch` and `packsOwnLunch`. The day rules, reminder lead times and lunch packer are the setting `school` (`{ rules: [{ words, kind: off \| half \| last }], busMinutes, pickupMinutes, lunchPackerId }`, `GET`/`PATCH /api/settings`). All answer 404 while School is off. Schoolwork is a chore with `schoolSubjectId`, `schoolKind`, `schoolMinutes` and `schoolDaysOff` (still due on days off; otherwise it's left out of the day on a kid's day off or in summer) (`POST`/`PATCH /api/chores`): a tick logs a school log with its `choreId`, and undoing it removes that log. |
| Outings | `GET /api/outings` (soonest first; query `kind`, `from`/`to` (on in that window), `category` (ids), `for` (member ids by the "for me" rule, and/or `kids`, `family`, `grownups`), `interestedBy` (member ids or `any`), `reallyOnly`, `free`, `maxPrice` (cents), `past` (`true`, `false`, `all`), `archived` (`true`, `false`, `all`)), `GET /api/outings/{id}`, `POST /api/outings` (`{ title, kind?, categoryId?, startsOn?, endsOn?, startTime?, endTime?, hours?, placeName?, address?, priceCents?, priceNote?, audience?, memberIds?, ageMin?, ageMax?, url?, ticketsUrl?, ticketsOnSaleAt?, buyBy?, gotTickets?, visitStatus?, lastVisitedOn?, notes?, archived? }`), `PATCH /api/outings/{id}` (the same fields; `archived: true` is "Not for us"), `DELETE /api/outings/{id}`, `PUT /api/outings/{id}/interest` (`{ memberId, level }`, `interested`, `really` or `null`), `POST /api/outings/{id}/calendar` (`{ date?, endDate?, startTime?, endTime?, calendarId?, memberIds? }`: a normal event in the "🎟 Outing" category, linked both ways; `endDate` defaults to `date` and is inclusive for all-day events; timed visits spanning days require `endTime`; `409` if it's already on the calendar), `GET /api/outings/ideas[?for=&free=true]` (the idea cards, the outings they name, the weekend's open time and the forecast), `GET /api/events/{id}/outing`, `GET/POST /api/outing-categories`, `PATCH/DELETE /api/outing-categories/{id}`. Community calendars (admin only): `GET/POST /api/outing-feeds` (`{ name, url, categoryId?, audience?, skipWords? }`, an iCal `.ics` or `webcal://` link, read right away and then once a day 90 days ahead; `lastError` says in plain words why a read failed), `PATCH/DELETE /api/outing-feeds/{id}` (delete removes its waiting items; kept ones stay), `POST /api/outing-feeds/{id}/refresh`, `GET /api/outing-feeds/pile` (new items waiting, by calendar) and `POST /api/outing-feeds/pile/{id}` (`{ keep: true }` joins the list, `false` is "Not for us"). Outings carry `source` (`manual`, `mcp`, `share`, `feed`), `feedId` and `canceled`. Adding from a link or a flyer is `POST /api/share` with `kind: outing` ([Add to Kinwall](../using/share-to-kinwall.md#the-request)). Display keys read and mark interest (a person's own device only for them, else `403`); a kid's own device also adds outings and edits the ones it added, and doesn't get grown-ups-only outings; the rest is admin. `404` while the `outings` feature is off. See [Outings](../using/outings.md). |
| Family polls | `GET /api/polls[?status=open\|closed]`, `GET /api/polls/{id}`, `POST /api/polls` (`{ question, date?, slot?, options: [{ label?, recipeId? \| restaurantId? }] }`, 2 to 12 choices; a recipe or restaurant choice takes its name unless `label` is given and needs the `meals` feature, else `400`), `PUT /api/polls/{id}/vote` (`{ memberId, optionId }`, `optionId: null` takes it back; `409` once closed), `POST /api/polls/{id}/close` (`{ optionId? }`, default the most votes, a tie goes to the first listed), `PATCH /api/polls/{id}` (`{ question?, mealId? }`), `DELETE /api/polls/{id}`. Display keys read and vote; a person's own device votes only for them (else `403`), a wall screen for anyone; the rest is admin. Each choice lists `votes` (member IDs). `404` while the `polls` feature is off. See [Family polls](../using/polls.md). |
| Notes | `GET/POST /api/notes`, `PATCH/DELETE /api/notes/{id}`. A member's own device posts as them and changes only their notes; a shared wall changes only notes with no `memberId` (else `403`). See [Discussion](../using/events.md#discussion). |
| Share | `POST /api/share` (admin): the [Add to Kinwall](../using/share-to-kinwall.md) shortcut. `{ kind?, recipeKind?, customTypeId?, url?, text?, name?, …restaurant import fields }`; `kind` is `recipe`, `restaurant`, `book`, `event` or `place` (any case; empty is none). A link without `kind` is fetched once (like `import-url`) and sent by its schema.org type: `Recipe` is saved as `import-url` with `save: true` does, `Restaurant`/`FoodEstablishment`/`LocalBusiness` goes to `POST /api/restaurants/import`; an Apple or Google Maps link is a restaurant without a fetch (a Google short link is followed once to the place); anything else is a `400` asking for `kind`. `place`: a contact of kind `place` from `url` (a Maps link's name and address, or a page's) and `name`, `address`, `phone` and `website` (these win; the phones send what Apple Maps' place card or Google Maps' shared text gives): its address, phone, the link as a website labeled "Map" and its own `website` (never a Maps link) labeled "Website", seen by everyone in the family like a new contact; a contact with the same name (case ignored) gets only its empty addresses, phones and websites filled in instead; `link` is `#/contacts?contact=`, and no name is a `400`. `book`: an ISBN-10 or -13 in `text` (dashes allowed) is added like `POST /api/library` with `isbn`; otherwise `text`'s title and author (`Title:`/`Author:` lines, "Wool by Hugh Howey", or a cover's lines) are searched on Open Library and added only on one clear match. `event`: `text` is read for `Title:`, `Date:`, `Time:`, `Place:` and `Notes:` lines or a flyer's wording (the first of each line wins; a model's lines, a `---` line, then the photo's text works: a `Place` with no street address takes the street line from the rest, a bare street takes the "at …" venue line above it, a `Time` with no am/pm or end takes the words' fuller time for the same start, and the other lines worth knowing become `notes`), or `event: { title, date, time, end, place, notes }` (`YYYY-MM-DD`, `HH:MM`; no `time` is all day, an `end` before `time` is the next day, no `end` lasts the family's `defaultEventMinutes`) is taken as it is. Without `save` nothing is saved and the answer has `event` (what was read, for a form). With `save: true` and `calendarId` (a writable calendar from `GET /api/calendars`; left out, the default calendar), it's created like `POST /api/events`, in the household's timezone, with `notes` as its `description`, and `link` is `#/calendar?event=&at=` (`400` with no calendar to add to, without a title or a date, or for a calendar that isn't writable). `preview: true` (a recipe, restaurant, book or place; the app's share sheets) saves nothing and answers `review: true` with `preview: { title, imageUrl, exists, lines, already, token, recipe?, restaurant?, book? }`: `lines` are short lines to show, `already` says what saving does to one already there ("Already in Kinwall: 12 new items will be added."), `recipe` has `{ kind, servings, ingredients, steps, totalMinutes, site, customTypeId }` (counts; `customTypeId` is the family's own type of the recipe already saved from that page, else `null`), `restaurant` `{ cuisine, phone, address, items, sections, added, alreadyThere }` and `book` `{ author, format, shelf }` (`shelf` the one it lands on, Auto's pick for a new book); `link` opens the one already there, else the area. For a recipe, `preview.recipe.kind` is the detected type (`meal`, `side`, `dessert`, `basic`) or the explicit type from Kinwall share data. Send optional `recipeKind` with the save to use the type the person chose, or `customTypeId` for one of the family's own types (`GET /api/recipe-types`; an unknown one is a `400`); without either a new recipe uses detection and an existing recipe keeps its current type. The same share without `preview` saves it; a link's preview has a `token` to send back with it, so the page read for the preview is used (once, for 10 minutes) instead of reading it again. An event, or a book to pick, answers the same with or without `preview`. Always answers `200 { kind, summary, link, review }`: `summary` one notification line, `link` a Kinwall address opening the result (`#/meals?recipe=`, `#/meals?restaurant=`, `#/trackers/library?book=`) or what to check (`review: true`: `#/calendar?draft=event&title=&date=&time=&end=&place=&notes=`, `#/trackers/library?add=&author=`). Errors are `{ error, summary }`: `403` for a display key or when Meals (recipes, restaurants), Reading (books) or Contacts (places) is off, `400`, `404` (unknown ISBN), `422` (no recipe on the page), `429`, `502`. |
| Data | `GET /api/export` (a connected app's export leaves out trips it can't see, their stay votes and their names on away days; see [Export & import](../your-data/export-import.md#trips-and-away-days)), `POST /api/import`, `GET /api/host-events` |
| Security activity | `GET /api/security-events?limit=&before=&q=&kinds=` (admin only). See [Security activity](#security-activity). |

Recipe imports detect the type when `kind` is omitted: `POST /api/recipes/import` uses the name; `POST /api/recipes/import-url` uses the page’s category, then keywords, then name. An explicit `kind` wins. Detection uses English hints and defaults to `meal` (main dish).

Shared-trip place splits exclude every family whose answer is `no`, including the sharing family. Excluded families get `ours: null` and are not in `split.missing`; if nobody attends, places keep their listed `price` with `total`, `each` and `ours` all `null`. See [Pick a place together](../using/village.md#pick-a-place-together).

Link import previews also include optional `recipeCategory`, `keywords` and `cuisine` arrays
from the page’s recipe data. These text hints support tag suggestions in the preview and are
not stored when the recipe is saved.

Recipe `kind` accepts `meal` (main dish, the default), `side`, `dessert` or `basic` in recipe reads, writes, imports and the recipe list filter. Shared recipes keep this type. Older saved recipes without a type remain main dishes. Only main dishes appear in swap and pantry suggestions; sides and desserts can be planned by hand.

**Recipe types of the family's own.** `GET /api/recipe-types` lists them as `{ id, name }`; `POST`,
`PATCH /api/recipe-types/{id}` and `DELETE /api/recipe-types/{id}` add, rename and remove one (same
name rules and `409` as tags; full access only, display keys can read). Recipe reads include
`customType` (`{ id, name }` or `null`). Recipe create, edit and structured import, and
`POST /api/recipes/import-url`, accept `customTypeId`: a recipe with its own type reads `kind: side`
and never counts as a main dish. Sending `kind` without `customTypeId` clears the own type; `null`
clears it too (the recipe becomes a main dish unless `kind` says otherwise). An unknown ID returns
`400`. `GET /api/recipes?customTypeId=` lists one type; `kind=` leaves out recipes with their own
type. Deleting a type makes its recipes main dishes. Family exports carry `recipeTypes` and each
recipe's `customType`; imports merge types by name.

**Recipe tags.** `GET /api/recipe-tags` lists the household's reusable tags as `{ id, name }`
entries, including tags with no recipes. Use `POST /api/recipe-tags` or
`PATCH /api/recipe-tags/{id}` with `{ name }` to create or rename a tag. Names are 1–60
characters after collapsing whitespace, and names that differ only in case or whitespace
return `409`. `DELETE /api/recipe-tags/{id}` removes the tag from every recipe and leaves the
recipes in place. Display keys can read tags. Managing or assigning tags requires full access.

Recipe responses include `tags` (an array of `{ id, name }` entries). Recipe create, edit and
structured import accept optional `tagIds` (up to 50 IDs). On edit or reimport, omitting
`tagIds` keeps existing assignments, and `[]` removes all assignments. A tag ID outside the
household or no longer available returns `400` and leaves the recipe unchanged.
`GET /api/recipes?tagIds=id1,id2` requires every listed tag and can be combined with the existing
query filters.

A meal's `slot` is `breakfast`, `brunch`, `lunch`, `dinner` or `snack`. `cookIds` is who's cooking
(member IDs, `[]` for nobody yet); `assigneeMemberId` is still read and written as the first cook, and
sending only it (as older apps do) replaces the cooks with that one person. A meal event in
`GET /api/events` carries `cookIds` beside `cookId`.

Recipe reads include `cookedCount` (the number of linked meals marked `prepared` across all dates) and `lastCookedDate` (the latest such meal date, or `null`). These are derived from meal history and update when meals are edited or deleted. `createdAt` remains the date the recipe was first added.

`GET /api/medications/due` also returns `checkedAt` (the server time for its answer)
and `recheckAt` (the next dose start, applicable snooze expiry, due-window expiry, or
household midnight). Clients can schedule a single refetch using the difference between
these timestamps, and still refresh after medication changes and when returning to the app.
The timestamps follow the same device visibility rules as the returned doses.

## Security activity

`GET /api/security-events` lists the family's security log, newest first: `[{ id, at, kind, summary, by, device, detail }]`. Admin keys only: display keys (wall screens, kids' devices) and connected apps get 403.

* `limit`: 1 to 100, 20 by default. `before`: an event's `id`, for the page after it.
* `q`: only events whose `summary`, `device`, or who did it (a member's name, or a device's or app's name) contains it, ignoring case. `kinds`: only these kinds, comma-separated (`kinds=signin.passkey,signin.recovery,signout`); an unknown kind gets 400. Both work with `before`, so a search pages through the whole log.
* `kind`: `passkey.added`, `passkey.renamed`, `passkey.removed`, `signin.passkey`, `signin.recovery`, `signout`, `recovery.generated`, `device.paired`, `device.owner`, `key.created`, `key.removed`, `widgets.added`, `widgets.removed`, `app.connected`, `app.disconnected`, `apps.trip_details`, `pin.set`, `pin.removed`, `journal.privacy`, `member.grown_up`, or `support.link_issued`, `support.link_revoked` and `support.signin` (written by a host whose support can sign in to help). New kinds may be added; show `summary` for any you don't know.
* `summary`: what happened, in plain words (`Passkey "iPhone" added`). `by`: `{ memberId, label }` (a member, or a device's or app's name), or `null` when nobody is known (the setup key, a recovery code). `device`: the name of the passkey, key, device or app. `detail`: a few extras, like `{ remaining: 7 }` on a recovery-code sign-in.
* Never holds keys, tokens, codes, PINs or credential IDs. Kept a year, up to the newest 500 of each kind (for events about a member, the newest 500 about each member), so a flood of one kind can't push out another.
* Not sent to webhooks, not in MCP, and not in the [export](../your-data/export-import.md).

## Night screen

Start or end the [Night screen](../using/night.md#start-it-from-home-assistant) on wall screens. Admin keys, parent devices and connected apps; display keys and kids' devices get 403.

* `POST /api/displays/night-screen` with `{ on, displays?, hours? }`. `displays` is a list of paired display key IDs; leave it out for every wall screen, which also drops any per-screen choice. `on: true` runs out after `hours` (default 12, up to 168). With `displays`, each screen's own setting wins over the one for every wall screen, so you can wake one and leave the rest asleep. Unknown IDs get 400. Returns the same as the `GET`.
* `GET /api/displays/night-screen` returns `{ all, displays }`: `all` is `{ on, since, until }` for every wall screen, or `null`; `displays` lists every paired display (`id`, `name`, `owner`) with its own `on`, `since` and `until`.
* Each wall screen reads its state as `nightScreen` on `GET /api/rev`, which it already polls, so the change reaches walls within 30 seconds to start and about 10 seconds to wake. Reading it writes nothing.
* It fires the `display.night_screen` [webhook](webhooks.md).

```bash
# Nobody's home: every wall screen
curl -X POST -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"on":true}' https://kinwall.example/api/displays/night-screen
```

## Google Photos

[Google Photos](../using/photos.md#google-photos) for the Night screen and the Board. Connecting is for admin keys and parent devices; display keys may read the state and get pictures. There are no webhook events or MCP tools for it.

* `POST /api/google-photos/connect` starts Google's sign-in (scopes: `photosambient.mediaitems openid email profile`) and returns `{ available, state: "signing-in", flow, ... }`. With `flow: "web"` (the Google Calendar client) it has `authUrl`, and the response sets a short-lived cookie: open `authUrl` in the browser that made this call, because the sign-in only finishes there (another device or browser gets the same page as a calendar sign-in without its cookie, above). Google returns to `/api/oauth/google/callback`, which lands on `#/settings?googlePhotos=connected` (or `canceled`, `refused`, `failed`). With `flow: "device"` (a TV client, `GOOGLE_PHOTOS_CLIENT_ID`) it has `userCode` and `verificationUrl`: show the code and the link. 503 when the server has no Google client, 409 when already connected.
* `GET /api/google-photos` returns `{ available, state }`, plus `userCode`/`verificationUrl` while `signing-in`, `settingsUri` (Google Photos' album picker) while `choosing` and when `ready`, `photos` (how many) when `ready`, and `account` `{ name, email }` (the Google account it's connected to; `name` may be `null`) once signed in. `account` is missing for connections made before Kinwall kept it. While connecting, call it every few seconds: each call also checks with Google, no more often than Google allows. `state` is `off`, `signing-in`, `choosing`, `ready`, `reconnect` or `refused` (Google didn't allow Photos with the Calendar client; connecting again retries). Display keys get `available` and `state` only. `GET /api/settings` has the same `state` as `googlePhotos`.
* `GET /api/google-photos/next?w=1920&h=1080` returns the next picture's bytes (a shuffled pass over the picked photos), fitted within `w`×`h` (64 to 4096; default 1920×1080), with `Cache-Control: no-store`. 404: no photos in the picked albums. 409: not `ready` (including `reconnect`). 502: Google failed; try again at the next picture.
* `DELETE /api/google-photos` disconnects: deletes the Photos device at Google, revokes the sign-in and forgets the photo list.

## Kinwall Wrapped

`GET /api/wrapped/{year}` returns the family's [year in review](../using/wrapped.md); `?member=<id>` returns one person's. A year still ahead is `400`, a pet or an unknown member `404`, and with **Kinwall Wrapped** turned off it's `404`. Display keys can read it. A kid's paired device can only read its own person's year (another person's is `403`); a grown-up's device and a wall screen can read anyone's.

Each part is `null` when there's nothing to show, its feature is off, or this key may not see it. Counts per person come back in the family's order, never ranked.

| Field | What it is |
|---|---|
| `year`, `memberId`, `computedAt` | The year, the person (`null` for the family) and when the numbers were worked out. |
| `chores` | `{ done, points, members: [{ memberId, count }] }`: approved chores (`members` only for the family). |
| `topChore` | `{ title, emoji, count }`: the person's chore done most. |
| `streak` | `{ days, from, to }`: the longest run of days in a row with a chore done, by anyone in the family or by the person. Never whose run it was. |
| `dinners`, `favoriteDinner` | `{ cooked, newRecipes, top: [{ title, recipeId, count }], flavor: { name, dinners }, bestNew: { title, recipeId, stars }, kits, takeout }` from the dinners planned for days up to today, marked cooked or not. `cooked` and `top` are made at home (not takeout or eating out); `top` is empty unless a dinner was made 3 times or more, and a tie goes to the latest. `flavor` is the recipe tag, or a takeout restaurant's cuisine, on the most dinners (3 or more). `bestNew` is the main dish added this year with the highest average stars (4 or more). The person's five-star recipe is `{ title, recipeId, count }`. |
| `books` | `{ finished, pages, members }` from the Reading tracker. |
| `rewards`, `freeTimeMinutes` | `{ picked, top: { title, emoji, count } }`; Free time minutes granted. |
| `trips` | `{ trips, nights, outings }`: trips for everyone (grown-ups-only trips never count) and outings visited. No places. |
| `calendar` | `{ events, months[12], busiestDay: { date, events } }`. |
| `pets` | `[{ memberId, tasks }]`: pet chores and upkeep, in the family's order. |
| `home` | `{ jobs, spentCents }`: upkeep done. Admin keys and grown-ups' devices only. |
| `checkIns` | `{ days }`: only to the person's own device. |

Health, medicines, check-in answers, journals and grades are never included. The numbers are kept for 6 hours, and for good once worked out after February 1 of the next year.

## Member stats

`GET /api/members/{id}/stats?period=week` returns what a member's profile shows, built from data Kinwall already keeps. Periods are household days (the family's timezone and week start): `today`, `week` (default), `month`, `year`, or `all` (from the day they were added, or their first chore if earlier).

| Field | What it is |
|---|---|
| `from`, `to`, `joined` | The period's first day and today, and the day they were added (`YYYY-MM-DD`). |
| `choresDone`, `pointsEarned` | Approved chore completions in the period, and the points earned from them plus daily check-ins and [bonus points](../using/chores.md#bonus-points). Waiting-for-approval ticks don't count; a chore deleted after it was done still does. |
| `checkIns` | [Daily check-ins](../using/snapshot.md#check-in-points) in the period. |
| `previous` | `{ from, to, choresDone, pointsEarned }` for the same stretch just before (yesterday, last week to the same weekday, last month or last year to the same date), or `null` for `all`. |
| `pointsSpent` | `{ stickers, rewards }` in the period; rewards net of refunds. |
| `streak` | `{ current, best }`. The same rule as the leaderboard streak, grace days included. `best` looks back over all history. |
| `chart` | `[{ key, count }]`: chores done per day for the whole `week` or `month`, or per month (`year` covers January to December, `all` from the first month). Days still ahead are 0. Empty for `today`. |
| `busiestWeekday`, `favoriteChore` | The weekday (0 = Sunday) with the most chores done, and the chore done most, in the period. |
| `books` | `{ finished, pages, minutesListened, shelfScope, shelf, reading }`: books and audiobooks finished in the period, the books' pages and the audiobooks' minutes; the shelf (each with `pages` or `minutes`) is this year's finished books (every one for `all`); books in progress with a percent. Only reading tracker entries; health entries never appear. |
| `stickers` | `{ packsOwned, packsTotal, placed }`. |
| `activities` | `[{ pluginId, name, emoji, seconds }]`: time played in each activity in the period. |
| `badges` | `[{ id, emoji, title, earned }]`: the fixed set of milestone badges, earned from all-time totals. |
| `birthday` | `{ date, daysUntil, turning }` (`turning` is `null` without a birth year), or `null`. |

Dates: timed events use UTC ISO strings (`2026-09-24T14:00:00.000Z`). All-day events use `YYYY-MM-DD` with an **exclusive** end.

## Examples

```bash
# What's on this week?
curl "https://kinwall.example/api/events?from=2026-09-21T00:00:00Z&to=2026-09-28T00:00:00Z" \
  -H "Authorization: Bearer $KEY"

# Mark a chore done from any automation
curl -X POST https://kinwall.example/api/chores/<id>/complete \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"date":"2026-09-24"}'

# Add groceries
curl -X POST https://kinwall.example/api/lists/<id>/items \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '[{"title":"Milk"},{"title":"Eggs","quantity":"12"}]'

# Import a meal-kit recipe and plan it for Monday dinner (admin key; importing again updates it).
# Add "calendarId" to plan to also put the dinner on that calendar.
# A step is text (several lines become bullets) or {"text","bullets","imageUrl","title","timers":[{"name","minutes"}]}.
curl -X POST https://kinwall.example/api/recipes/import \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"source":"hellofresh","externalId":"abc","name":"Creamy Chicken","servings":2,"ingredients":[{"text":"1.5 tablespoon Sour Cream","pantry":false},"Salt"],"steps":["Cook.",{"text":"Serve","bullets":["Plate the rice.","Top with chicken."]}],"plan":{"date":"2026-10-05","slot":"dinner"}}'
```

## Syncing events from an automation

`PUT /api/calendars/{id}/events/sync` (admin key, local calendars only) lets an automation such as Home Assistant keep a set of events on a calendar: send every event it currently has from one `source`, and Kinwall adds the new ones, updates the changed ones and deletes the ones missing from the list. Returns `{ created, updated, deleted }`; sending the same list again changes nothing.

- Each event is `{ externalId, title, start, end, allDay, notes?, location?, busy? }`, matched by (calendar, `source`, `externalId`). Timed events take any ISO date-time (stored in UTC); all-day events take `YYYY-MM-DD` with an exclusive end.
- `busy: false` shows the event as [free](../using/events.md#free-or-busy) (a delivery window): on the calendar, but never Now / Next and with no leave-by. Left out, it's busy.
- With `from` and `to` (`YYYY-MM-DD`), only events of that source starting in that window are deleted when missing, so past ones stay.
- Only events from the same `source` are ever changed. Events made in Kinwall, and events from other sources, are left alone.
- Synced events are ordinary events: people can tag, edit or delete them, but the next sync puts the title, time, notes, location and free/busy back from the source (and brings back a deleted one if the source still has it).

```bash
curl -X PUT https://kinwall.example/api/calendars/<id>/events/sync \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"source":"ha:hellofresh","from":"2026-09-27","to":"2026-11-08","events":[{"externalId":"delivery-123","title":"📦 HelloFresh delivery","start":"2026-10-07T08:00:00-04:00","end":"2026-10-07T20:00:00-04:00","allDay":false,"busy":false,"notes":"Tacos, Pasta\n2 of 3 meals picked"}]}'
```

## Calling from a browser

CORS is off by default (same origin only). To allow browser-based automations on other origins, set `CORS_ORIGINS` to a comma-separated list.
## Household contacts

The Contacts Directory is available through `GET /api/contacts`, `POST /api/contacts`, `GET/PATCH/DELETE /api/contacts/:id`, contact-category CRUD at `/api/contact-categories`, `POST /api/contacts/import/preview`, `POST /api/contacts/import`, and `POST /api/contacts/merge`. List filters include `search`, `kind`, `category`, `favorite`, `emergency`, `wallVisible`, `memberId`, and `visibility`. Admin keys see every contact. Display keys see what the contact's `visibility` allows for that device (see [Who can see a contact](../using/contacts.md#who-can-see-a-contact)) and can't change contacts. Import preview takes `vcard` (raw vCard text) or `contacts` (drafts) and saves nothing. A phone can carry a [phone menu](../using/contacts.md#phone-menus), `phones[].menu`: up to 20 steps, `{ kind: "wait", seconds }`, `{ kind: "press", digits }` or `{ kind: "confirm" }`, each with an optional `label`.

### Flexible chore goals

`POST/PATCH /api/chores` accepts `repeatGoal: { times, every, unit, weekStart }` (`unit`: `day`, `week`, or `month`; `weekStart`: 0–6, Sunday–Saturday, default Monday). Set a valid `dueDate` start. Omit `rrule` on create or use `FREQ=DAILY`, optionally followed by `;UNTIL=YYYYMMDD`. A goal cannot have fixed weekdays or `COUNT`. Pass `repeatGoal: null` to remove it and set `rrule` for the desired replacement schedule.

`GET /api/chores/day` returns `goalProgress: { done, pending, target, from, to, full }` for a goal, otherwise `null`. Dates are household calendar dates, inclusive. Each distinct completion date counts once; pending approvals reserve capacity. The server atomically refuses extra dates with `400` when an interval is full. Retrying the same date stays one completion. Undo/reject frees capacity. Existing points and completion history are preserved when settings change. Goals and history survive export/import. Creating or editing goals requires full access; devices can complete only within their existing permissions.

### Reward milestones

* `GET /api/reward-milestones?memberId=&archived=true`: definitions with `members` containing
  `{ memberId, startedAt, progress, earnedAt, givenAt }`. Without `archived=true`, returns active
  definitions. Member devices see only their own enrollment and get 403 for another member's filter.
* `POST /api/reward-milestones`: parent only; `{ title, emoji?, reward, metric: "points" | "chores",
  target, memberIds }`. Target is a whole number, 1–1,000,000. Explicit members start at zero now;
  earlier work is excluded. Target and membership are immutable. Returns the milestone (201).
* `PATCH /api/reward-milestones/{id} { active }`: parent only; archive/restore, preserving awards.
  Archived work is excluded on restore. Other fields are refused (400).
* `POST /api/reward-milestones/{id}/given { memberId }`: parent only; marks an earned reward given
  once (200); unearned or already given returns 409. Supports archived earned rewards.

All four operations return 403 with Rewards or Chores & points off. Milestones never charge points.
Earning is reconciled after successful writes that can affect earned sources, milestones, imports,
or feature switches; GET requests never create awards. See [Rewards](../using/rewards.md#reward-milestones).

### Morning check-in preferences

Push subscription `prefs` accepts `morningCheckIn` (boolean, default `false`) and `morningCheckInTime` (`HH:MM` before noon, default `07:30`, household time). These are per-device choices. Morning reminders go only to the device owner's enabled, unanswered Temp check, wait out night hours when configured, and expire at noon. They contain generic text, open `/#/home?checkin=<memberId>&checkinPart=morning`, and create no family-feed entry.

### Native app push

After a local decryption check, a signed-in device can include
`encryption: {v: 1, k, p256dh, auth}` in `PUT /api/push/native` (alerts and silent sync),
`PUT /api/push/android` (alerts) or `PUT /api/live-activities/tokens` (a separate key for
all start and update tokens on that sign-in). Use unpadded base64url for the random 8-byte
key number, 65-byte uncompressed P-256 public key and 16-byte authentication secret.
The server encrypts this block at rest and replies with `encryptionKeyId`. Send a new block to
rotate, omit it to keep the previous choice or send `encryption: null` from the owning
sign-in to withdraw (reply ID null), including when the provider token rotates. A device
with no stored key can also register with `null`. An announced token is reserved for its
sign-in. Registration from another sign-in returns 403 even with a valid announcement.
The new sign-in can register a fresh provider token or retry after the previous sign-in
is revoked. An omitted field preserves the current announcement.
An old server can reject the field with 400. Retry once without it and treat missing
confirmation as unconfirmed. No key means legacy delivery.

Each sealed message carries `{v:1,k,c}`. The ciphertext `c` is a single RFC 8291 aes128gcm
record in unpadded base64url. Its UTF-8 JSON contains a message ID, send and expiry times
in Unix seconds, origin and content. Spaces pad it to 512, 1024, 2048 or 2688 bytes
(2048 maximum for activities). Host adapters receive `sealed-alert`, `sealed-background`
or `sealed-liveactivity` with the token and either `sealed` or neutral `aps` and priority.
For APNs, a sealed alert includes `aps.alert` with the title “New notification” and the
body “Open Kinwall to read it.”, `sound: "default"` and `mutable-content: 1`. A sealed
background wake includes only `content-available: 1` inside `aps`. Both put the envelope
in top-level `sealed`. Sealed activities put neutral `aps` at the top level and their
envelope in `aps["content-state"].sealed`. A sealed activity's content is its `aps` without
`alert`; medicine and event starts and updates also carry the card's `attributes` there,
because a phone can't save them while it draws. Names too long for 2048 bytes are shortened.
A phone with an alert key and no Live Activity
key receives its regular medicine reminder without a server-started medicine card.
Updates and ends for unannounced Live Activities use the legacy activity format.

Return `{ok:false,gone:false,refused:true}` only for a definitive format refusal. A resulting
generic host alert carries `generic: true`, which means to omit routing metadata.

Subscription responses include an `encrypted` boolean. It is true for browser
subscriptions and phones with a stored alert key. Subscription objects contain no
encryption key material or key ID.

Push subscription `prefs.choreNudgeAnyone` opts this device into Anyone chores in its daily chore nudge (`choreNudge`); it defaults to false, including for existing subscriptions. Set it through `POST /api/push/subscriptions` or `PATCH /api/push/subscriptions/{id}`. Omitting it from a patch preserves the saved choice. Personal chores still follow `memberIds`; the household notification feed is unchanged.

Push subscription `prefs.newChores` (default false) sends a push when an active chore is created with `POST /api/chores` or handed out with `POST /api/chore-library/{id}/assign`. Set it through the same subscription endpoints; omitting it from a patch preserves the choice. Assigned chores follow `memberIds`; Anyone chores reach all opted-in devices, independently of `choreNudgeAnyone` and `choreNudge`. The creator's device and other devices belonging to that person are excluded. The notification feed records one `chore` entry with the same recipient and creator filtering, even without push subscribers. Edits, imports, inactive chores and library templates do not notify. Turning off the chores feature suppresses these notifications.

Push subscription `prefs.sharedRecipes` (default true) gets a push when someone sends a recipe to this device's owner with `POST /api/recipes/{id}/send`. Only devices whose key belongs to a recipient get it, never the sender's; during night hours (when reminders are held) the push is skipped and the entry stays in the feed.

`PUT /api/push/android` accepts `{token, deviceName?, gateway?: {credential} | null, encryption?: PhoneKey | null}` from an
authenticated Kinwall app sign-in or paired device key. `token` is an opaque, case-sensitive FCM registration token
(1–4096 printable non-space ASCII characters), never an APNs token or an Expo Push Service token.
The response is `{push, delivery: 'direct' | 'gateway' | 'unavailable', gatewayAvailable,
gatewayServer, gatewayExpiresAt?, encryptionKeyId?, subscription}` using the
subscription shape (`id`, `deviceName`, `encrypted`, `memberIds`, `prefs`, `createdAt`, `lastSuccessAt`).
`gatewayServer` is the canonical family origin (null without one). The app enrolls at the push
gateway with it rather than the address it connects through, because the server only accepts a
gateway credential bound to its canonical origin. Tokens
are encrypted with the family key and identified by transport-specific SHA-256 fingerprints;
they are never returned. Re-registration keeps the stable OAuth grant or paired-key subscription,
preferences and followed members. A reused token can transfer from another sign-in if its
previous registration has no alert key.
Child-owned devices always follow only their owner. Revoking the key or grant removes its
subscription; PATCH and DELETE use the same ownership rules as other push subscriptions.

Android readiness requires valid server-side FCM credentials and a canonical family origin
(`PUBLIC_URL`, falling back to the saved public URL). `push: true` means the full native alert
sender is configured, including medicine and daily chore reminders, not confirmed delivery.
Event reminders stay local (`eventReminders: false` on register and PATCH). Medicine names and
`newChores` default off. Unavailable delivery keeps local reminders enabled in compatible apps.
FCM tokens never use APNs, the Apple host adapter or the Apple App Attest gateway.

Without direct FCM credentials, an Android device can register a gateway credential
(`android-v1.<uuid>.<64 hex>`) issued by `https://push.kinwall.family` for its token and this
server's origin. The server verifies it with the gateway (origin, `android-alert` kind,
SHA-256 of the exact token, expiry at most 30 days out plus five minutes of clock skew) before storing it encrypted; a failed
verification returns 400 and leaves the existing subscription unchanged. `gatewayAvailable` is
true when the server has a canonical origin and so can verify credentials; apps should enroll
only then. Omitting `gateway` keeps the stored credential for the same token, `null` detaches it,
and a rotated token drops it. Direct FCM takes precedence. A rejected (401/403) or expired
credential stops gateway delivery until the app registers again; temporary failures keep it, and
only a gateway 410 retires the token. Replaced, detached and deleted credentials (including
key or grant revocation) are queued for best-effort upstream revocation in the background, at most three tries within a day.
Cleanup never delays time-sensitive reminders or local sign-out.

With an alert key, Android receives high-priority FCM data messages with a one-hour TTL.
The only data field is `sealed`, a JSON string containing the envelope. The phone chooses
the channel and tap destination after decryption. Without an alert key, Android uses FCM
HTTP v1 visible notification + data messages. New chores have the localized
“New chore” title, chore title as body, HIGH priority, a one-hour TTL and `new_chores` channel, with no
Done action. `data.tag` and the Android tag are `chore:new:<id>`; `data.body` is JSON containing
`{url: '/#/chores', server: '<canonical family origin>'}` for the Expo receiver and family-safe taps.
Other native alerts use the same visible sender; medicines use the `medicine` channel and daily
chores use `chores`. FCM `UNREGISTERED` retires the matching token; temporary or configuration
failures retain it. Failed medicine alerts use encrypted, bounded retries, canceled by dose,
recipient, privacy or token changes. No second bell entry is created by Android delivery.

`PUT /api/push/native` accepts `{token, deviceName?, gateway?: {credential} | null, encryption?: PhoneKey | null}` from an authenticated device. The token is
hexadecimal APNs data (16–400 characters); it is encrypted at rest and never returned. The response
is `{push, delivery, gatewayExpiresAt?, encryptionKeyId?, subscription}`, where `push` reports whether direct APNs, a host provider or a verified
unexpired gateway credential is available for that token (not confirmed phone delivery), and
`delivery` is `direct`, `gateway` or `unavailable`. Gateway delivery also returns
`gatewayExpiresAt` as Unix milliseconds so the app can renew before expiry. `subscription` has
the existing preference/targeting fields. Re-registration replaces a rotated
token while preserving preferences. Native event reminders are forced off in server preferences
because the app schedules them locally. Existing subscription PATCH, DELETE and test routes apply.

OAuth device registrations belong to the stable grant and survive access-key rotation. Revoking
the grant removes them. Non-device OAuth clients receive 403; the setup ADMIN_API_KEY is not a
registrable device. Medicine names remain off by default. Existing registrations start with no key and keep legacy delivery.

Gateway registration requires an explicit `PUBLIC_URL` identifying the Kinwall server. Before storing the
credential, Kinwall verifies its destination fingerprint, server origin, push type and expiry
with the fixed official gateway; failure returns 400 without replacing the existing subscription.
The credential is encrypted and never returned in subscription lists or registration responses.
Omitting `gateway` preserves a credential for the same token; `gateway: null` clears it locally.
Rotating the APNs token without a replacement credential clears the old gateway association.

`PUT /api/live-activities/tokens` accepts the same optional `gateway` and `encryption` fields. Its credential must
permit `liveactivity-start` for a start token or `liveactivity-update` for an update token. The
registration response is `{push, delivery, gatewayExpiresAt?, encryptionKeyId?}` and reports readiness for that token. Gateway authorization failures invalidate
the matching stored credential without deleting the APNs destination; temporary failures and
rate limits preserve it.

### Routine mode (development preview)

`GET /api/routine-mode/{memberId}` returns an uncached decision for the current household day:
`enabled`, `cutoff`, `date`, `timezone`, `locked`, `reason`, `remaining`, `total`, `validUntil`, and
`checkedAt`. Parents can inspect children; a child's device can read only its own decision. A wall
screen (a display key nobody owns) gets the status only, with `readOnly: true`: `enabled`, `date`,
`timezone`, `locked`, `reason`, `total`, `remaining`, `start`, `cutoff`, `effectiveStart`,
`effectiveCutoff`, `validUntil`, `checkedAt` and `bonus` with just `active`, `until` and
`grantedMinutesToday`. No app or website lists, enrollment, chores to pick or bonus rules, and every
other routine endpoint (changes, bonus Free time, apps, devices) still refuses it with 403. Only
kids have a decision: a grown-up or a pet is 404. Approved, assigned chores due today determine
access.

`PUT /api/routine-mode/{memberId}` saves `{ enabled: boolean, cutoff: "HH:mm" }`. Parent access is
required; only existing child members are accepted. The policy is opt-in and follows the chores
feature switch. Of these endpoints, only bonus Free time is exposed through MCP (`get_free_time`, `grant_free_time`, `revoke_free_time`, `use_free_time`).

Routine policies also accept `allowedWebsitesOnly` (default false) and `allowedWebDomains` (default
empty). Allowed-only browsing requires at least one valid host; HTTPS URLs normalize to hosts,
duplicates are removed, and the maximum is 40. These values are returned in the current decision
for native enforcement. Child devices cannot change either value. The native app adds only its
trusted connected-server host locally to keep Kinwall available; it does not trust a host supplied
through the web bridge.

Routine mode policies accept optional `schoolLinkDomains`, a subset of `allowedWebDomains`, to choose
which allowed hosts appear as school links. An empty list hides all links without changing access;
omitting the field shows all allowed hosts for compatibility.

Routine policies also accept `start` (HH:mm, default `00:00`) and optional `daySchedules`,
an array of seven entries indexed Sunday through Saturday. Each entry is null (use daily times)
or `{start, cutoff}`. Windows must start before their end on the same day. Decisions include
`effectiveStart` and `effectiveCutoff`; before the start, `reason` is `scheduled`, `locked` is false,
and `validUntil` is the start boundary. Configuration is separate for each child.

Routine policies accept `appMode`: `selected` (default, pause selected apps/categories) or `all`
(pause all apps except individually allowed apps). This field saves the policy; the native
app transfers opaque app selections through the separate endpoints below.

`requiredChoreIds` is null (default: all active assigned chores due today) or an array of at most
200 unique chore IDs. Saving selected IDs requires each to be active, unarchived and assigned to
the selected child. An empty array means no chore prerequisites. Decisions return `availableChores`
(`id`, `title`) for that child’s active assigned chores; only due selected chores affect `remaining`
and `total`. Deleted, archived or reassigned selections are ignored when evaluating access.


Bonus Free time (see [routine mode](../using/routine-mode.md#bonus-free-time)):

- Decisions include `bonus: {active, until, grantedMinutesToday, bankedMinutes, usableNow, nextMinutes,
  capRemaining, latest, grants: [{id, source: "parent" | "reward", startsAt, endsAt, minutes}]}`.
  `reason` is `bonus` while apps are open only because of bonus time. `locked` and `validUntil` keep
  their meaning (`validUntil` is the end of the current Free time, bonus included), so clients that
  read only those stay correct. Policies return and accept `bonusLatest` (HH:mm or null = an hour
  after the end time), `bonusBeforeChores` (default false) and `bonusDailyCapMinutes` (default 60,
  null = no cap); a `PUT` that leaves them out keeps the saved values.
- `POST /api/routine-mode/{memberId}/bonus {minutes: 5-240}`: parent only. Starts now when locked, or
  at the end of the current Free time; ends by the household midnight. Returns the new decision;
  `409` when routine mode is off or no time is left today. Notifies the child's devices.
- `DELETE /api/routine-mode/{memberId}/bonus/{grantId}`: parent only. Ends a window now (one not
  started yet is dropped). Later windows chained to it shift earlier by the removed duration.
  Started reward minutes aren't refunded.
- `POST /api/routine-mode/{memberId}/bonus/use`: the child's own device or a parent. Starts the
  oldest saved Free time reward that fits whole before `bonus.latest` and within
  `bonus.capRemaining` (an approved redemption with `freeMinutes`) and marks it given.
  `409` when `bonus.usableNow` is false.

Free time reward redemption returns `409` if its minutes exceed the child’s daily cap.
`POST /api/rewards/redemptions/{id}/given` refuses saved Free time (`409`); use
`POST /api/routine-mode/{memberId}/bonus/use` to deliver its minutes. `bonus.nextMinutes` is
the amount Use will start, or the oldest saved amount when none can currently start.

Grants are per child and per household day (migration 0173 adds an empty table and new nullable
columns; nothing existing changes). Free time reward events (`reward.redeemed`, `reward.approved`,
`reward.declined`, `reward.given` carry `routineMemberId`) and bonus changes also send the routine
refresh hint below.

Routine app-choice endpoints (matching iOS build required):

- `GET /api/routine-mode/{memberId}/apps`: parent or that child's device only. Returns
  `{revision, data, selectedApps, selectedCategories, allowedApps, updatedAt}`. No saved choices
  returns revision 0 and null data. Native clients decode `data`; web UI and MCP must not fetch it.
- `PUT /api/routine-mode/{memberId}/apps`: parent only. Accepts `{expectedRevision, data,
  selectedApps, selectedCategories, allowedApps}`. Data is base64, at most 128 KiB decoded, stored
  encrypted with the family key and member-specific authenticated context. Conflicting revisions
  return 409. Returns metadata without the data. Saving one child cannot change another child's choices.
- `GET /api/routine-mode/{memberId}/devices`: parent or own child. Returns `{selection, devices}`;
  selection is metadata only or null. Devices include `id`, `name`, `enrolled`, `authorized`, `appliedRevision`,
  `locked`, `enrollmentPending`, and server-generated `lastSeenAt`. These are client reports, not enforcement attestation.
  Revoked or reassigned device keys are excluded.
- `PUT /api/routine-mode/{memberId}/device`: that child's paired display key only. Accepts
  `{authorized, appliedRevision, locked, enrollmentRevision?}`; a future app-choice revision is rejected. The optional enrollment revision acknowledges a parent command; a removal is acknowledged only with both authorization and locking off. Parents cannot forge
  the child's acknowledgment. The response is `{ok: true}`.

Responses containing selections or delivery metadata are uncached. Migration 0129 adds empty,
opt-in tables; it does not backfill selections, enable routines, or change existing restrictions.

Matching iOS builds receive best-effort silent refresh hints after routine policy/app-choice
changes and relevant chore, member or family-setting changes. Settings changes target the selected
child; general changes refresh configured child devices. Destinations are resolved from current,
unexpired child-owned display keys, not notification-following preferences. With an alert key, the APNs payload carries `aps: {"content-available": 1}` and the
`sealed` envelope. Without a key the payload is `{aps: {"content-available": 1}, kinwall: {type: "routine-sync", server: "<origin>"}}`.
It carries no member ID, Apple selection or unlock decision. The receiver fetches fresh authenticated
state. Direct APNs and the official gateway use the same format; iOS may delay or drop these hints.

### Routine one-time chore requirements

Routine policy reads include `requiredOneTimeChoreNames` (initially `[]`). Writes may include it;
omitting it preserves saved names in selected-chores mode, and switching to all chores clears it. In
selected-chores mode, these match only one-time chores assigned to that child, after Unicode,
whitespace, and case normalization. Selected one-time IDs are converted to name rules; recurring
IDs retain their identity. `availableChores` includes `oneTime` and excludes one-time chores with
an approved completion. Saved names remain separately editable after their source chore is done.
Child-device decisions conservatively return `requiredChoreIds: null` while name rules exist,
so older shells cannot infer that future days are schedule-only. The server-computed `total`,
`remaining`, and `locked` remain authoritative; parent reads retain the exact editable selection.

### Routine device enrollment

- `GET /api/routine-mode/{memberId}/device`: own paired child device only. Returns
  `{enrolled: boolean}`. A missing parent command means enrolled.
- `PATCH /api/routine-mode/{memberId}/devices/{deviceId}`: parent only. Accepts
  `{enrolled: boolean}` and returns the saved command. The key must still be paired to
  this child. A report cannot overwrite the parent's command.
- The routine decision includes `enrolled`, `enrollmentRevision`, and `appChoicesAfterRevision` for the calling device. Re-enrollment requires app choices newer than the revision invalidated by removal, without changing another device’s choices. An unenrolled child
  device receives `enabled: false`, including older clients. Parent policy reads are
  unchanged. Apple authorization removal needs a current native client and a check-in.

Migration 0130 creates an empty command table; it does not backfill or unenroll devices.

## Scheduled family announcements

* `GET /api/announcements?status=active|all` returns `{announcements, nextChangeAt}`. Default: `active`. `all` requires parent access. `nextChangeAt` is the next start or expiration, or `null`.
* `POST /api/announcements` creates a message; `PATCH /api/announcements/{id}` edits supplied fields; `DELETE /api/announcements/{id}` deletes it. All three require parent access.
* Fields: `title` (1–160 characters), `details` (optional, up to 2,000), `startsAt`, `expiresAt` (ISO timestamps with UTC or an explicit offset), and `priority` (`normal`, default, or `important`). Expiration must follow start. Read results include `id`, `createdAt`, and `updatedAt`.
* Visibility includes `startsAt` and excludes `expiresAt`. Important messages come first, then latest start, then id. Expiration hides a message without deleting it.
* `features.announcements=false` makes every route return 404. See [Family announcements](../using/announcements.md).

## Inbox

Parents only: wall screens and kids' devices get 403. `features.inbox=false` makes every route return 404. See [Inbox](../using/inbox.md).

* `GET /api/inbox` returns `{items}`: every open thought, newest first, then the 20 most recently sorted or cleared.
* `POST /api/inbox` with `{text}` (1–200 characters, trimmed) jots one down. An optional client-made `id` (a UUID) makes a retry add it once.
* `PATCH /api/inbox/{id}` with `{status: "cleared"}` clears an open thought; `{status: "open"}` puts a cleared one back. For one whose sorting was interrupted, it links the task, event or note if it was made (200, still `sorted`), otherwise puts it back; within 5 minutes of the sort starting it answers 409, since it may still be saving. Anything else answers 409. Nothing is deleted.
* `POST /api/inbox/{id}/sort` makes an open thought into one of:
  * `{kind: "task", listId, title, dueDate?}`: an item on that list, through `POST /api/lists/{id}/items`;
  * `{kind: "event", event}`: an event, through `POST /api/events` (same body, including write-through to a synced calendar);
  * `{kind: "note", title, details?, expiresAt}`: a family announcement from now until `expiresAt`, through `POST /api/announcements`.

  Each goes through that route with the caller's key, so its rules, errors and notifications apply as if it were called directly. The thought is claimed in one statement first: a second call, from anywhere, answers 409 and makes nothing. If the route refuses, the thought goes back to `open` and its status (400, 403, 404 or 502) and error come back. On success the thought is `sorted` with `target`: `{kind, id, listId?, label?, at?}` (`label` is a task's list name, `at` an event's start). A `target.id` of `null` means sorting was interrupted after the claim; `PATCH` it back to `open`.
* Items: `id`, `text` (as jotted, kept whatever it becomes), `status` (`open`, `sorted` or `cleared`), `target`, `createdAt`, `updatedAt`, `doneAt`.
* Export and import carry them as `inboxItems`.

## Chore date counts

`GET /api/chores/counts?from=YYYY-MM-DD&to=YYYY-MM-DD` returns counts for up to 31 inclusive calendar dates. Each row is `{date, memberId, total, remaining, pending}`; `memberId: null` means Anyone. Rows with no scheduled chores are omitted. Recurrence uses the household timezone. Pending approvals count as remaining; full flexible goals only count on dates with actual ticks, so already-satisfied goals do not invent extra work. Counts are grouped by the chore's assignee, even when someone else completed an Anyone chore. A child's display key sees only that child's and Anyone counts; a shared wall can read all counts. Schoolwork is included while School is on, skipping days off unless still due or already ticked. While Chores is off the response is `[]`. Invalid, reversed, or longer ranges return 400.


`GET /api/chores/pending` includes `schoolKind` (`lesson`, `homework`, `test` or `project`, or `null` for ordinary chores) so approval lists can label schoolwork.

### Medicine Live Activity choices

`PUT /api/live-activities/tokens` accepts optional `preferences` on a `kind: "start"` registration:
`{ leaveBy: boolean, medications: boolean, medicationNames: boolean, kidDoses: boolean, medicationPerPerson?: boolean }`.
Omitting preferences preserves leave-by starts and opts out of medicine starts. Medicine names and
kids’ doses are off unless explicitly enabled. `kidDoses` requires a parent device belonging to a
grown-up; kids’ own devices only receive their own medicines. Connected apps cannot enroll medicine
activities. Permissions, the Health feature and medication switch are rechecked before delivery.

Set `medicationPerPerson: true` only if the app handles several medicine cards and their individual
update tokens. A Live Activity encryption key is required for stacked starts. Kinwall picks up to
three people per device in earliest-due order and counts extra doses for each person's card only.
Older registrations keep the single card. Phones that announced only an alert key still receive
their regular medicine notifications, with medicine push-to-start suppressed. The app should give
the server ownership of starts before enrolling in per-person mode on a push-capable phone and
continue registering update tokens for every running card. Stacked starts and updates add a
`person` fingerprint inside the sealed attributes, so the app can reconcile different doses
for the same person without fetching a schedule. It is the SHA-256 hex digest of the UTF-8
string `medication-person:<member id>`. The public attributes and sealed envelope are unchanged.

An update token’s opaque `activity` identifies the dose/window and name-privacy choice, without storing
medicine names, member IDs, dose dates or times in the token table. The native app uses the same
SHA-256 identifier as the server. Existing registrations remain opted out until an updated app
registers its medicine choices. Tokens remain encrypted. Failed sends are retried by subsequent
reminder ticks. A start that never reports an update token frees its slot once the dose is
marked, snoozed, or no longer due. A retired update token holds the slot for up to ten minutes
to allow rotation. When the app unregisters a dismissed card, the slot frees immediately.
These releases do not resend the same due dose. A snooze can start a new card when it ends.
Unchanged updates are deduplicated. Successful medicine,
settings, ownership and token changes also reconcile activities, independently of the app being open.

### Personal event countdowns

`GET /api/events/{id}/follow?occurrenceStart=<ISO>` returns the caller's effective
`{ enabled, minutes, scope }` choice. `PUT /api/events/{id}/follow` accepts `enabled`,
`minutes` (0, 5, 15, 30, 60; default 15), `scope` (`occurrence` or `series`), optional
`occurrenceStart`, and `showNow` (one occurrence within an hour of its start).
Local recurring events require `occurrenceStart`. Occurrence choices override series choices.
These routes require a personally owned device and never accept a member ID; connected apps and
shared screens cannot opt someone into Lock Screen content. Calendar edit permission is not needed.
`GET /api/event-activities` returns `{ enabled, plans }` (`enabled` confirms personal-device scheduling is available; an empty schedule follows nothing) for ongoing and next-48-hour followed
events. Muted plans suppress a stopped occurrence’s separate leave-by activity and are not displayed. This is the shared mobile scheduling feed, including hidden-event filtering and an
eight-hour lifetime bound. Old Live Activity token registrations default `preferences.events`
to false; upgraded apps register it explicitly. No existing event is automatically followed.

## Chore organization

Chore create/update accepts `category` (a trimmed name, 1–80 characters, or `null`) and
`ongoing` (default `false`). Linked copies share their category. `sort` controls manual order
before start time; each linked copy retains its own order. Parent devices can atomically set
an ordered subset with `POST /api/chores/order { ids: [...] }` (1–500 distinct definition ids).
Unknown ids reject the entire request. The first receives sort 1, the next 2, and so on.

Completing a scheduled chore for a past household date skips the checklist and preserves
its existing ticks. Completing a current chore still requires its checklist.

An ongoing chore must be assigned to Anyone and have no RRULE, repeat goal or activity.
It is optional, appears on `/api/chores/day` from `dueDate` onward (creation day if omitted),
and stays available after completion. It is excluded from scheduled summaries, overdue work,
and streak requirements. Each `POST /api/chores/{id}/complete` creates a separate history
chore and returns its `completionId`. Supply `operationId` (1–100 letters, digits, underscores or hyphens) to make retries
of that tick idempotent. Reusing the token returns the original completion, without resetting
a checklist, duplicating points or sending another completion notification. Different tokens
allow the same person to complete the responsibility repeatedly on the same day.

History chores have read-only `sourceId`, use the normal completion/approval endpoints with
`completionId`, and appear on the day endpoint while completed or pending. They are omitted
from `GET /api/chores` and cannot be edited or deleted as definitions. Undo the individual
completion instead. Exports include definitions and history, preserving categories, ongoing
status, points, approvals and retry ids. Older exports default to no category and not ongoing.

### Weekly planning (parent access)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/weekly-plan?weekStart=YYYY-MM-DD` | Read the week's visible events, meals, due tasks, upkeep, pantry use-by dates, recipes (including `createdAt`, cooking history, favorites, ratings and ingredient names for browsing), suggestions and shared draft. Omit `weekStart` for the next complete family week. |
| PUT | `/api/weekly-plan/{weekStart}` | Save `{revision, draft}` without creating meals or tasks. |
| POST | `/api/weekly-plan/{weekStart}/apply` | Atomically apply `{revision, sourceVersion, requestId, draft}` after reviewing its exact changes. |

All three require an admin-scoped key; wall screens and child devices receive 403.
`weekStart` must be a real date on the family's configured first weekday. Responses are
not cached. Disabled Meals/Lists/Upkeep areas and hidden calendar events are omitted.
No private health, medication, journal or check-in records are read.

`draft` has `dinners` (up to seven unique dates in the week) and `prep` (up to 30 unique UUIDs):

```json
{
  "dinners": [
    { "date": "2026-11-17", "kind": "open" },
    { "date": "2026-11-19", "kind": "meal", "title": "Spinach pasta", "recipeId": "recipe-id" }
  ],
  "prep": [{
    "id": "eb17c8a5-48dc-4b44-b78b-9726b4fa5a48",
    "eventId": "event-id", "occurrenceStart": null,
    "title": "Pack library books", "dueDate": "2026-11-17", "listId": "todo-list-id"
  }]
}
```

Omit `recipeId` for a freeform dinner. To swap a planned dinner, include its explicit
`replaceMealId` on the `kind: meal` choice. The target must still be a dinner on that date
with `canSwap: true` in the reviewed response. Swaps update the same meal ID, preserve its
people, servings, notes and time, and snapshot the replacement recipe. Cooked meals,
order nights and meals with calendar events managed by Kinwall have `canSwap: false`;
change them through Meals so their order and calendar behavior is preserved.

Omitting a dinner date leaves it undecided. Preparation requires an event occurrence visible in that week and an active, ordinary to-do list. Its
real due date can be in that week or the preceding week, on or before the event. Local
recurrences require their `occurrenceStart`; the resulting list item links to the existing
series, with the explicit due date. No repeating task or timed alert is created.

The response includes `revision`, `sourceVersion`, `draft`, and `applied` maps of dinner dates
and preparation UUIDs to created item IDs and their original choice fingerprints. A stale
revision or changed source data returns 409, without partial writes. Reload the week and
review again; do not automatically resubmit with a newer version. Reuse the exact same UUID
`requestId` and body after a lost response: an acknowledged apply is replayed without writes.
Reusing that ID with different input returns 409. Existing dinners are changed only with
an explicit eligible `replaceMealId`; already acknowledged choices never overwrite later edits or recreate deleted items on retry.
A new, reviewed swap can target a dinner previously added by planning.

JSON exports include the optional `weeklyPlans` section (week start, revision, draft and
applied links). Imports accept older files without it. Review counters and request receipts
are internal metadata and are not exported. The `weekly-plan.changed` webhook carries only
`weekStart` (or an import count); ordinary `meal.changed` and `list.item.changed` events also
fire after new items are committed. No pickup requests or new push alerts are generated.

### Dismissing late chores

`PUT /api/chores/{id}/dismissal` with `{date: "YYYY-MM-DD", dismissed: true}` removes that
missed occurrence from the Board's `overdueChores`. Parent/full access only; wall screens and
kids' devices get `403`. The date must be due, before today and within the household's last
seven days. Paused, archived, ongoing or flexible-goal chores cannot be dismissed; a completed
or pending occurrence returns `409`. No completion or points are written and future repeats
are unchanged. Send `dismissed: false` to undo, including after the date leaves the late window.
`GET /api/chores/day` marks a dismissed occurrence `dismissed: true`, `GET /api/chores/counts`
counts it as `dismissed` instead of `remaining`, and completing it later clears the dismissal.
Repeating the same request has the same result. Dismissals are included in JSON backups as
`choreDismissals`; old backups without that field still import.

## Trips and away days

[Trips](../using/trips.md) starts off (`features.trips` is `false`). While it's off, `/api/trips`
and every route under it answer 404. [Away days](../using/away.md) live under `/api/away` and keep
working whether Trips is on or off. Responses from both are sent `Cache-Control: private, no-store`
and the app never keeps them in its offline cache. The exact fields are in the zod/OpenAPI shapes
at `/docs` (tags **Trips** and **Away**).

### Trips

- `GET /api/trips` lists basic summaries of every family trip, including trips the viewer isn't
  going on. Put-away trips (`archivedAt` set) are left out unless you add `?archived=1`.
  `GET /api/trips/{id}` reads one trip with its stops, stays, legs, day plan and calendar receipts,
  with booking details included only when this device may see them (`canSeeDetails`).
- Full reads also include advisory `checks` and `travelDay` (`today`, `timeZone`, `source`
  (`override`, `stop`, `leg` or `home`), `stopId`). `viewTimeZone` is an optional IANA override for the travel-day view; `null` follows
  known stops/legs, with an explicit home-time fallback. It never shifts saved dates or away days.
  Checks report night gaps, overlapping chosen stays, out-of-trip dates and known travel-time
  conflicts. On another family's trip (village) they cover only your own parts, with their shared
  stays, stops and day plan as context, and add `plan_clash`: one of your legs on the move during a
  timed day plan entry (`ids` are the leg's and the entry's). They are advice, not write validation. Interval `to` is an exclusive boundary for
  uncovered nights, like a stay's check-out; unknown times cannot establish an exact conflict.
- Private home/pet care uses `POST /api/trips/{id}/care`,
  `PATCH /api/trips/{id}/care/{careId}` and
  `DELETE /api/trips/{id}/care/{careId}?revision=N`. Every write requires the trip revision
  and full access. Fields include `title`, `kind` (`pet`, `home`, `plants`, `other`), optional
  `helperName`/`helperContact`, paired nullable `fromDate`/`toDate` (inclusive days at home),
  `status` (`needed`, `asked`, `confirmed`, `canceled`), checklist `tasks` (`id`, `text`, `done`),
  `instructions`, `entry`, `emergency` and `sort`. PATCH replaces tasks only when supplied.
  Responses return the whole projected Trip. All care content is encrypted at rest; only
  grown-ups' own devices and full-access devices read it. `canEditCare` requires full access.
  Kids, walls and connected apps receive `care: []` and false care permission flags regardless
  of booking visibility. `careUnavailable: true` (sent only where care may be read) means at
  least one record couldn't be decrypted or validated: it's kept, the readable ones are still
  returned and other trip writes still work, and `GET /api/export?includeTripDetails=1` answers
  400 until it's fixed. Care is manual planning: it never contacts a helper or creates chores.
- `POST /api/trips` (grown-up) needs only `title`. Dates, `dateNote`, `location`, `description`,
  `memberIds` and `status` (`idea`, `planning` or `ready`) are optional; `status` starts as `idea`.
- `PATCH /api/trips/{id}` (grown-up) needs the trip's current `revision` and changes only the fields
  you send. Put away and call off a trip with the nullable ISO timestamps `archivedAt` and
  `canceledAt` (send `null` to undo); there are no boolean versions of these. Changing the dates
  never moves stays, legs, events, meals, private care or away days. Changing `memberIds` while a stay vote is
  open answers 409.
- `DELETE /api/trips/{id}?revision=N` (grown-up) deletes the trip with its stops, stays, legs,
  day plan and stay votes. Calendar events, meals, outings and away days made from it stay.
- Any stale `revision` answers 409: read the trip again, then retry.
- `PUT /api/trips/{id}/marks` and `PUT /api/trips/{id}/items/{itemId}/marks` set
  `{ memberId, kind }` (`interested`, `really`, or `null` to clear). A person's own device marks
  only for them.
- Parts: `POST /api/trips/{id}/{part}`, `PATCH /api/trips/{id}/{part}/{partId}` and
  `DELETE /api/trips/{id}/{part}/{partId}?revision=N`, where `{part}` is `stops`, `stay-groups`
  (a stay: where you sleep for some nights, with `checkIn` and `checkOut`), `stays` (the places
  to compare within a stay), `legs` or `items` (activities, and links to an outing, meal or event
  by `refId`). Each answers with the whole updated trip. Grown-ups send `revision` with every
  write. A PATCH changes only the fields you send. A kid's own device can only `POST` an `items`
  activity with no date or time (a suggestion, credited to that kid). Shared wall screens can't
  suggest (403); they read, mark and vote for a chosen person.
- A `stays` place has `kind` (`hotel`, `rental`, `family`, `camping`, `other`) and `cost`
  (`unknown`, `free`, `contribution`, `price`; `price` needs a `price` object with
  `amountMinor`, `currency`, `basis`, `fees` and `observedOn`). A `family` place needs only a
  name: no link, picture, price or booking. `booking` is `none`, `booked`, `canceled`, or for a
  family place `confirmed_family`; it reads `null` on a place or leg another family shared with
  you ([village](../using/village.md#sharing-a-trip)), whose booking isn't sent. Changing the value of any field of a place other than
  `booking`, `notes` or `details` clears it as the chosen place, and is
  refused with 409 while its stay's vote is open. Sending fields with their current values changes
  nothing, so the choice and vote stay.
- Booking details are `details` on a stay place (`address`, `contact`, `arrival`,
  `confirmation`, `manageUrl`, `codes`) or a leg (`confirmation`, `manageUrl`, `notes`). They're
  encrypted at rest and returned only to devices the trip allows: `detailsAudience` (`grownups`
  or `everyone`) and `detailsOnWall` (only with `everyone`). The family's own devices send a whole
  `details` object, which replaces the saved one (`null` removes it).
- A connected app's OAuth token (and every MCP call) follows the `appTripDetails` setting
  (`off`, the default; `write`; `read`), and only with full access. `off`: `details` is `null` and
  sending it is 403. `write`: `details` is `null` and each stay and leg has `detailsFilled`, the
  names of the fields that are filled in, never their values. `read`: `details` too, with `codes`
  and `arrival` always `null` (`detailsFilled` says whether they're saved); a leg's `notes` are
  returned. In both, `details` is merged field by field: a field left out keeps its value, `null`
  clears one, and `details: null` clears them all. Changing or clearing a field that already has a
  value needs `replaceDetails: true` next to `revision`, otherwise 409 naming the fields (never their
  values), even when the value sent is the same. `manageUrl` must be a public HTTPS link. Everyday
  access gets neither, and any connected app gets 403 sending `detailsAudience`, `detailsOnWall`,
  `audience`, `audienceMemberIds` or `connectedApps`. `appTripDetails` is changed with
  `PATCH /api/settings` from a parent's own device only (403 for a connected app), is logged as
  `apps.trip_details` in the security log, and isn't in the export or taken from an import.
- `audience` is who sees the trip at all: `everyone` (the default), `grownups` (grown-ups' own
  devices) or `people` (the own devices of `audienceMemberIds`). Full access always sees every
  trip; wall screens only `everyone` trips, and connected apps also trips with `connectedApps: true`
  (default `false`). For anyone else the trip is left out
  of `GET /api/trips`, `/api/trips/links` and `/api/polls`, reads as 404 (with its parts and stay
  vote), and isn't named on away periods (`tripId` and `tripTitle` are null).
- `POST /api/trips/{id}/stay-groups/{stayId}/vote` (grown-up, `{ revision, restart? }`) starts a
  [family poll](../using/polls.md) with the stay's places as its choices (two to twelve), one vote
  for each person going. It needs Family polls on and the trip's `memberIds` set. A stay that
  already had a vote needs `restart: true`, which closes the old round and starts a new one. Vote
  and close with the usual poll routes. Closing never chooses a place.
- `POST /api/trips/{id}/stay-groups/{stayId}/choose` (grown-up, `{ revision, optionId }`) marks a
  place chosen, whatever the votes say; `optionId: null` clears it. Chosen and booked are separate.
- Stay responses omit `cost` and `price` entirely on kid and wall devices, including mutation responses and any permitted export. Omission differs from `cost: unknown` and never means free; restoring omitted costs preserves saved values. Listing links, pictures and site names remain available. Connected apps get them unless acting as a kid or wall. An API key gets them with full access or when a grown-up owns it; a display-scope key without a grown-up owner doesn't.
- `POST /api/trips/link-preview` (grown-up, `{ url }`) reads one public `https://` page's own
  structured data (hotel and rental JSON-LD) or Open Graph/Twitter tags into an editable draft:
  `name`, `town`, `siteName`, `imageUrl`, `price`, `sleeps`. It saves nothing. When the page
  can't be read it still answers 200 with `ok: false` and `reason` (`blocked` or `unreadable`),
  so the link can be saved and the rest typed by hand. It doesn't check prices or availability.
- `GET /api/trips/stays/{placeId}/image` shows a place's picture the way Meals pictures work:
  Kinwall keeps only the picture's `https://` link, fetches it through the server each time
  (public addresses only, images up to 8 MB), and the browser may keep it for seven days
  (`Cache-Control: private, max-age=604800`). No copy is stored on the server or in the app.
- `POST /api/trips/{id}/date-change/preview` (grown-up, `{ startDate, endDate }`) lists what's tied
  to the trip's dates (`away`, `events`, `meals`, `bookedLegs`, `bookedStays`). It changes nothing.
- `POST /api/trips/{id}/calendar` (grown-up) adds what you pick to one calendar:
  `{ revision, calendarId, span, legs, stays, items }`. `span: true` adds the whole trip as an
  all-day event (it needs both dates). `legs` are leg ids (each needs both ends' date, time and
  time zone), `stays` are the **chosen place ids** (not stay ids; the stay needs both dates) and
  `items` are activity ids (date, time and time zone; added as one-hour events). Each one gets a
  receipt in `calendar` with `state` `added`, `failed` or `pending`. Sending it again adds only
  what failed; a `pending` one (the calendar didn't answer clearly) is never added again by
  itself, so check the calendar first.
- `GET /api/trips/links` lists `{ kind, refId, tripId, title, emoji }` for meals, outings and
  events linked to a trip, and events added from one, so those screens can show the trip. An event
  added from a leg that still exists also has `leg`: `{ mode, from, to, departDate, departTime,
  departTz, arriveDate, arriveTime, arriveTz, carrier, number, booking, notes }` (optional; older
  servers leave it out). Trips the caller can't see are left out, leg included. No booking details.

### Links to places to stay

- `POST /api/trips/{id}/stay-links` takes `{ kind: "stay" | "place", id }` with the local stay option or suggested place ID. It returns `{ url, shared }` for a device that can see it. `shared` means the families on the trip can also open it.
- `POST /api/stay-links/open` takes `{ link }`. With an eligible family device key it returns `{ destination: { trip, part, place, removed } }` with that Kinwall's IDs. If a place was removed, `place` is `null` and `removed` is `true`. All unavailable links return `{ destination: null }`.
- `GET /stay-link` is the neutral browser entry. The identifier is in the fragment. Village peers resolve shared links through the signed inbox.

### Away days

- `GET /api/away` (`?from=&to=` for a date range) and `GET /api/away/{id}` read away days. Each
  person has `startDate`, `endDate`, `leaveDayAway` and `returnDayAway`; `effectiveFrom` and
  `effectiveTo` are the whole days that count, on the family's home calendar.
- Saving is two steps (grown-up). `POST /api/away/preview` with the draft (`label`, optional
  `tripId`, `people`, `keepDue`, `handoffs`) answers with what's paused, kept due and handed over,
  anything to check (`conflicts`, some `blocking`), what keeps going, and a `token`. Then
  `POST /api/away` with the same draft and `token`, or `PATCH /api/away/{id}` with it, the
  `token` and the period's `revision`. If the draft, chores, other away days or the family
  changed in between, or a blocking conflict remains, it answers 409: preview again.
- A handoff goes to someone home on all its days, within the owner's away days. Schoolwork can be
  kept due but not handed over. A school driver who's away while a kid is home is a warning, not
  a block: arrange the ride yourself. That driver gets no ride reminder while away, and the usual
  ride settings don't change.
- `DELETE /api/away/{id}?revision=N` (grown-up) ends the away days from today on. Days already
  gone stay excused. A stale `revision` answers 409: read the away days again.
- Away days never edit the chores themselves, mark anything done or award points. Work already
  done keeps its points, and paused days don't come back as late. Medicines, school records,
  calendar events, meals and home upkeep due dates don't change.

Backups: see [Export & import](../your-data/export-import.md#trips-and-away-days).

Trip `packingListIds` retains its original field name for compatibility, but accepts active list IDs of any kind: reusable, groceries, shopping, to-do and pantry. Links reference existing lists; unlinking or deleting a trip does not delete them. Normal list permissions apply.

## Ready to cook items

The existing `/api/meal-kits` path stores all three kinds of ready to cook food. Read and
recipe `kits` entries include `kind` (`kit`, `prepped`, `frozen`) and nullable `title`.
`recipeId` is nullable in item reads; `recipeName` contains the recipe name or leftover title.
`cookBy` is the item's explicit override, or `receivedOn` plus `mealKitDays` for a kit,
4 days for prepped food, or 90 days for frozen food. An explicit date is unchanged by
family window changes. Items with no remaining units are omitted from reads.

| Method | Path | Body and behavior |
| --- | --- | --- |
| POST | `/api/meal-kits` | Parent only. `{ kind, recipeId?, title?, receivedOn, quantity, servings?, cookBy?, provider? }`; recipe or title required, quantity integer 1–20. `receivedOn` is the prep/freezing date for homemade food. Returns the item (201). |
| PATCH | `/api/meal-kits/{id}` | Parent only. `{ quantity?, servings?, cookBy?, title?, kind? }`; `cookBy: null` restores the type's default window. Returns `{ ok: true }`. |
| GET | `/api/meals/prep?date=YYYY-MM-DD` | Planned meals whose `prepOn` is that day and have no `readyId`. |
| POST | `/api/meals/prep` | Parent only. `{ date, mealIds }` (1–100 IDs). Groups selected meals by recipe (up to 20 units per item), creates prepped items with one unit per meal, and links `readyId` atomically. Repeated completion is safe. Returns `{ ok: true }`. |

Meal create, update and reads support nullable `readyId` and `prepOn`. `prepOn` must precede
the meal date; dining out cannot be prepped ahead. Creating from a `readyId` fills its recipe
or makes a freeform meal using the leftover title. A prepared meal consumes its `readyId`
first; other prepared recipe meals consume the oldest arrived item of any kind. Explicit
links reserve units before automatic recipe use. Undo is computed from meal status.
Deleting an item clears meal links and preserves planned meals and their prep days.
Prep completion uses the latest meal date as `cookBy`, capped at prep date +4 days.
Full export/import preserves item kind, title, date overrides, Done counts, and meal links.

Weekly planning includes `readyItems` and accepts `readyId` in dinner choices. Board
`mealKitCount` counts all kinds, and is 0 when Meals is off.

For meal kits, `servings` is the number of servings per box (an integer from 1 to 100), or
`null` when unknown. `POST /api/meal-kits`, `PATCH /api/meal-kits/{id}` and
`add_ready_item` accept it; PATCH with `null` clears it. Recipe import accepts
`kit.servings` alongside `kit.quantity`; omitting it on reimport preserves the known size.
Ready-item and recipe-kit reads return `servings`, and backups preserve it.
Cooked meals use enough whole boxes to cover the meal's servings, spilling into arrived
boxes of the same recipe if needed. If either size is unknown, one unit is used as before.

### Imported meal kits

`POST /api/recipes/import` accepts optional
`kit: { receivedOn: 'YYYY-MM-DD', quantity?: integer 1–20, servings?: integer 1–100, provider?: string }`.
`receivedOn` must be a real date; quantity defaults to 1; provider is nonempty, up to 50
characters, and defaults to the import's `source`. The recipe is still keyed by
`(source, externalId)`. One box is upserted per `(recipe, provider, receivedOn)`; reimporting
updates quantity, never adds another box. Omitting `kit` keeps existing import behavior.

Recipe reads include `kits: [{ id, provider, receivedOn, cookBy, quantity, servings, left }]`, only
entries with `left > 0`, oldest first. Imported items default to kind `kit`.
`mealKitDays` is a family setting, integer 1–14, default 7, in `GET` / `PATCH /api/settings`.
Updating it recalculates existing boxes' dates unless an item has its own override.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/meal-kits` | On-hand boxes, oldest first: `[{ id, recipeId, recipeName, provider, receivedOn, cookBy, quantity, servings, left, imageUrl }]`. |
| POST | `/api/meal-kits/{id}/done` | Parent only. Body `{ count?: integer }`, 1–20 and no more than `left`; omitted means all left. Marks units used or tossed; returns `{ ok: true }`. |
| DELETE | `/api/meal-kits/{id}` | Parent only. Removes a mistaken box; returns `{ ok: true }`, or 404 if missing. |

Wall and child devices can read boxes but get 403 for Done, deletion, imports and settings
changes. Remaining units follow the ready-item rules above; explicit `done` units are reserved too. Unmarking Cooked returns the unit. Dining-out meals do not use kits. Past cook-by boxes
remain on hand until used or marked done. Full exports/imports include all boxes and their
explicit Done counts as `mealKits`, including consumed boxes; `left` is never stored.

Weather responses from `GET /api/weather`, `GET /api/board`, and `GET /api/snapshot` include
daily `high` and `low` in the selected display unit. Either can be `null` when the provider has
no value for it. The daily `celsius` object holds the corresponding unrounded values.

`GET /api/board` includes `mealKitCount` (0 while Meals is off). Weekly planning recipes carry
`kits`; kit suggestions carry `kit` with the same dates and counts. Only main-dish kits are
suggested, oldest first, excluding recipes already planned that week. Weekly apply refuses
a kit dinner outside its arrived/cook-by dates. Box and cook-by setting changes invalidate
an earlier weekly review.

Weekly meal entries also include `status` (`planned` or `prepared`). The browser reserves
kit units for planned meals and unapplied draft choices, avoiding double-counting cooked meals
or draft choices already applied to the meal plan. Eligible remaining kits appear directly in
each night's Dinner choices, from their arrived date through their cook-by date.

### Birthday welcome receipt

`POST /api/members/{id}/birthday-welcome` returns `{show, date, message}` using the household date. On that member's birthday the first device to call claims it and gets `show: true`. That same device (its key) gets `show: true` again, with the message, until it dismisses it, so a lost response, a reload or a day sheet closed mid-request doesn't lose the welcome. Every other device gets `false`. `POST /api/members/{id}/birthday-welcome/dismiss` with `{"date": "YYYY-MM-DD"}` marks this device's receipt for that date dismissed; after that every call returns `false` until the next birthday. It is safe to repeat and leaves another device's or another day's receipt alone. The receipt keeps only the last date per member.

Who may claim (and dismiss) it, refused with 403 otherwise, without writing anything:

* The member's own device, of either access: a kid's or grown-up's everyday-access device, or a grown-up's full-access phone or computer whose owner is that member.
* A shared everyday-access device (a wall screen, or an everyday device with no owner), which the app uses only when someone's day is opened there.
* Not a full-access device for anyone but its owner: an unassigned parent device, one owned by another grown-up, automation keys and the server's `ADMIN_API_KEY`. Not another member's own device, widgets or Watch keys, or connected apps (MCP/OAuth).

This is an internal display receipt, with no MCP tool, points, notifications or export history. Migration 0165 creates an empty receipt table and adds an initially empty `members.birthday_message` column. Migration 0166 adds the claiming key and a dismissed flag; receipts written before it count as dismissed, so no greeting is shown twice. Neither backfills or changes birthdays, messages, points or other history. `birthdayMessage` on member create/update accepts up to 200 characters of plain text after trimming (full access), counted in UTF-16 code units like the Settings field, so an emoji such as 🎉 counts as 2; empty, whitespace-only or `null` restores the default. MCP and imports use the same limit. It is included in exports; older imports default it to `null`. The welcome response includes the message only when `show` is true.

### Routine device platform

`PUT /api/routine-mode/{memberId}/device` accepts optional `platform: "ios" | "android" | "macos"`
with the existing `authorized`, `appliedRevision`, `locked` and optional `enrollmentRevision`.
Only the child's own paired device can report. `GET /api/routine-mode/{memberId}/devices`
returns `platform` for each report, or `null` for older devices. Omitting the field preserves a
previously known platform. The value is descriptive device metadata, never an authorization input.
Mac app permissions stay local; this API does not accept or return a local allowlist.

## Pantry food for meals

`POST /api/meals` and `PATCH /api/meals/{id}` accept optional `pantryItemIds`. When present on a new plan or an edit that keeps the existing recipe or free-form name, it replaces the meal's pantry links. Links require a planned meal and open food on a regular pantry list. If two meals try to take the same row, the first link wins and the other meal still saves. Check the resulting `pantryItems` to see what was saved. `removePantryItemIds` on a patch removes only the named links. A recipe or meal type change, or a new name on a meal without a recipe, releases the old links. Pantry list items and pantry suggestions show the optional `plannedFor` day.

A patch with `status: "prepared"` can also send `reviewPantry: true` to opt into a `pantryReview` result with an ID and current linked food. The status change always releases the links. No food is checked off by the status patch. To confirm a selected food, send `{ "pantryAction": { "action": "used", "reviewId": "…" } }` to `PATCH /api/lists/{listId}/items/{itemId}`. It skips stale reviews with a `409`, follows the normal list permissions, and applies restock. A new meal can claim the food as soon as the original meal is cooked. That claim invalidates the old review for the food.

On its own, `pantryAction` accepts `used` or `tossed` to check off a pantry row, or `date` with a nullable `useBy` date. `tossed` skips restock. Use the check-off response's `pantryUndoId` in `{ "pantryAction": { "action": "undo", "undoId": "…" } }` to reopen that row. Existing clients can keep using the original meal status and list item patches.

## Pet family members

Member input/output adds `kind: person | pet` (omitted input defaults to person), `petType: dog | cat | fish | bird | smallAnimal | reptile | other`, and `caregiverIds` (grown-up family member IDs, at least one for a pet). Existing member kinds cannot be converted. Pet IDs are rejected as device owners, human actors, point/reward recipients, voters, meal participants, students and Free time subjects. Shared calendar/event member tags may include pets.

Chore and Upkeep job input/output adds `petIds: string[]`, independent of human assignments. A completion retains one original ID even when several pets share its subject list. Upkeep history preserves the pet IDs at completion.

`GET /api/pets/{id}/care?date=YYYY-MM-DD` returns the household day, pet-linked chores, visible Upkeep jobs and permitted nonmedical Upkeep history. It never includes medicines or health records. `GET /api/pets/{id}/starters` lists optional type-based suggestions; `POST` accepts `{tasks: [{key,title,emoji,rrule,dueTime,memberId,points}]}` and adds each selected key once for that pet. Only fixed daily/weekly starter repeats are accepted; ordinary chores remain fully editable afterward. All routes declare their schemas in OpenAPI.

Pet medicines use existing medication/refill routes and existing health permissions. Their times must be clock times. Existing exports default older members to person and preserve pet identity, caregivers and multiple care subjects.

## Retrying a list-item add

`POST /api/lists/{id}/items` accepts one item object or an array of up to 1,000 items and always
returns an array with status **201**. Give each intended new item an optional JSON `id` containing
a UUID (36-character canonical form), alongside its required `title` (1–500 characters, not blank).
Generate the UUID once, keep it across retries, and use a fresh UUID for each new add. No special
header is needed. Without `id`, every request can create another item.

For example, a Watch can send:

```json
{ "id": "5b0c1a52-6a7e-4c1e-9f55-2f1f4b1f3d11", "title": "Milk" }
```

On a retry, an ID already on this list returns the original item's **current** state, including
its steps and any edits or ticks made since creation. The retry's replacement title or other
fields do not overwrite it. Concurrent requests with the same ID create one item and return that
item. This also works in a mixed batch; only genuinely new items are added. The ID must appear
only once per request (**400** otherwise); an ID used on another list in this household gives
**409**. Existing-item returns still enforce the caller's current item and linked-calendar write
permissions (**403** if blocked). Household databases are isolated, so IDs are household-scoped.
Input validation still applies to each retry.

This reuses the existing client-made item ID mechanism, including the web offline outbox; it adds
no receipt store or retention period. Deduplication lasts while the item exists. If it was deleted,
the same ID can create it again. `skipExisting=1` is a separate name-matching feature: when it
returns a differently identified existing item, it does not reserve your proposed ID. Clients
requiring UUID retry behavior should omit `skipExisting`.

Older servers with client-made ID support already return an existing item for sequential retries,
but can fail a simultaneous retry with **500**. Servers predating that field ignore it and make a
new server-generated ID; verify the response ID before relying on retries, and do not automatically
retry against those versions. There is no new capability-negotiation header.

## Browser unpairing

An approved `POST /api/pair/poll` response now includes an optional `unpairToken`. Keep it only
alongside the exact key returned to the browser by that pairing. `DELETE /api/pair/self`, with
that key as Bearer authorization and JSON `{ "unpairToken": "..." }`, ends only the calling key;
it accepts no target key ID. A missing or mismatched proof gives **403**. A key with linked
widgets/Watch keys is kept; **200** `{ "ok": true }` allows local unpairing either way. Older
pairings and manually created keys have no proof. Older servers lack this route; clients must
still clear local state on failure or timeout.
