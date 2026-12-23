# Webhooks

Kinwall can POST to your URL whenever something changes. Every change also bumps `GET /api/rev` (a `calendar.synced` that found nothing new doesn't, since nothing changed).

## Create one

* **UI**: **Settings → Access → Webhooks → New webhook**, then pick a URL and events.
* **API**: `POST /api/webhooks {url, events, secret?, enabled?}`. An empty `events` array means **all events**. Use an admin API key: a [connected app](mcp.md#what-connected-apps-cant-do)'s sign-in can't create, change, rotate or delete webhooks (403).

If you don't pass a `secret`, Kinwall generates a random one. Either way, the create response includes the plain `secret` **once**; the UI shows it in a copyable field with the note "Shown once. Use it to verify the X-Kinwall-Signature header." Copy it then: secrets are encrypted at rest and never returned by `GET /api/webhooks` or anything else.

## Change a webhook

**Edit** next to the webhook (or `PATCH /api/webhooks/{id} {url?, events?, enabled?}`) changes where it sends and which events. The signing secret stays the same.

## Rotate the secret

Lost the secret, or want a new one? **Rotate secret** next to the webhook (or `POST /api/webhooks/{id}/rotate`) generates a new one and shows it once. The old secret stops working immediately, so update your receiver. Each rotation is logged on the server (`webhook <id> secret rotated`).

URLs must be public `http(s)` addresses. Private and LAN addresses are refused, and on a Node server (Docker, the Home Assistant add-on) so is a name that resolves to one, checked when Kinwall connects. Redirects aren't followed. Both are allowed when the server runs with `ALLOW_PRIVATE_WEBHOOK_URLS=1` (the Home Assistant add-on sets it, since Home Assistant is the receiver). `ALLOW_PRIVATE_FEED_URLS` does not affect webhooks.

## Events

| Type | Fired when |
|---|---|
| `member.changed` | A member is added, edited or removed. |
| `calendar.changed` | A calendar is added, edited or removed. |
| `calendar.synced` | A calendar finished syncing and something changed, or you pressed Sync now (includes `error` on failure; a background sync repeating the same error doesn't send it again). |
| `events.changed` | Events were created, edited or deleted, including by a sync that brought in changes. |
| `trip.changed` | A [trip](../using/trips.md), one of its parts or someone's 👀 / ⭐ on it was added, changed or deleted, or it was added to a calendar. `data`: `{ id }` (an import sends `{ imported }`), never booking details. Starting a stay vote also sends `poll.changed`. |
| `chore.changed` | A chore is added, edited or deleted, or a parent resets the play time of an [activity chore](../using/chores.md#activity-chores). |
| `chore.dismissal.changed` | A parent dismisses a late date as not done or restores it. `data`: `{ choreId, date, dismissed }`. No points or completion event. |
| `chore.completed` | A chore is marked done for a date (for a chore that needs a parent's OK, when it's approved). `data`: `{ id, date, title, memberId, points }`. `memberId` is who gets the credit (for an Anyone chore, the person it was ticked off for, or `null`), and `points` is what was awarded, so late completions show the reduced amount. |
| `chore.uncompleted` | A completion is undone. `data`: `{ id, date, title, memberId }`. |
| `chore.pending` | A chore that needs a [parent's OK](../using/chores.md#parent-approval) was ticked on a wall screen or kid's device and is waiting. `data`: `{ id, date, title, memberId }`. `chore.completed` follows when a parent approves it. |
| `chore.rejected` | A parent said **Not yet** to a waiting chore: the tick is removed. `data`: `{ id, date, title, memberId, note }` (`note` may be `null`). |
| `chore.suggestion.changed` | A kid [suggested a chore](../using/chores.md#kids-suggest-chores), a parent answered it, or the kid put the answer away. `data`: `{ id, memberId, status }` (`pending`, `approved` with `choreId`, `declined` or `seen`). |
| `chore.library.changed` | A [chore library](../using/chores.md#chore-library) item is added, edited or removed. `data`: `{ id }`. Handing one out sends `chore.changed` with `{ id, libraryId }`. |
| `tempcheck.changed` | Someone answered or changed their [check-in questions](../using/snapshot.md#check-in-questions), including the evening goal check. `data`: `{ memberId, date }`, never the answers. |
| (no medication events) | [Medications](../using/medications.md) never send a webhook, not even an ID. |
| `journal.changed` | A [journal](../using/journal.md) entry was added, changed or deleted. `data`: `{ memberId, date, id }`, never the words. |
| `checkin.completed` | Someone checked in for the day from their [snapshot](../using/snapshot.md#check-in-points) (sent once per person per day). `data`: `{ memberId, date, points }`. |
| `list.changed` | A list is created, edited, archived, deleted, cleared, reset or reordered. |
| `list.item.changed` | A list item is added, edited, ticked or deleted. |
| `category.changed` | A category is added, edited, reordered or deleted. |
| `settings.changed` | Household settings changed. |
| `sticker.changed` | A sticker pack is bought, or the scrapbook is edited. |
| `reward.changed` | A [reward](../using/rewards.md) is added, edited, archived or deleted. `data`: `{ id }`. Also when a kid cancels a pending request: `{ id, redemptionId, memberId, canceled: true }`. |
| `reward.redeemed` | Someone spent points on a reward. `data`: `{ id, rewardId, memberId, title, emoji, cost, status }`, where `id` is the request and `status` is `pending` (waiting for a parent's OK) or `approved`. A split adds `shares`: `[{ memberId, points }]`, the asker first. |
| `reward.approved` | A parent approved a waiting reward. `data`: `{ id, rewardId, memberId, title, emoji, cost }`, plus `shares` for a split. |
| `reward.declined` | A parent said **Not this time**, or canceled an approved one; the points went back. `data`: the same plus `note` (may be `null`). |
| `reward.given` | A parent marked an approved reward as given, or a saved [Free time reward](../using/rewards.md#free-time-rewards) was started. `data`: `{ id, rewardId, memberId, title, emoji, cost }`. Free time rewards' `reward.*` events also carry `routineMemberId`. |
| `points.awarded` | A parent gave someone [bonus points](../using/chores.md#bonus-points). `data`: `{ id, memberId, points, note, date }` (`note` may be `null`; `date` is the day they count on). Also sent when a kid opens a points day of the [holiday countdown](../using/rewards.md#holiday-countdown): `{ memberId, points, date, countdown }` (`countdown` is the day number). |
| `points.removed` | A parent took back bonus points. `data`: `{ id, memberId, points }`. |
| `photo.changed` | A photo is added, captioned, reassigned or deleted. `data`: `{ id }` (plus `deleted: true` on delete), or `{ imported }` after a zip import. |
| `newscast.posted` | Someone shared a [Newscast](../using/newscast.md) announcement for everyone. `data`: `{ id, memberId, text, emoji, photoId, audience }`, plus `kudos: { to, kudo, points }` for [kudos](../using/newscast.md#kudos). Grown-ups-only posts never send it. Enough for "announce it on the kitchen speaker". |
| `newscast.changed` | A Newscast post was removed or deleted, a grown-ups-only post was shared, or someone reacted. `data`: `{}`. |
| `plugin.action` | An [activity action](../contributing/plugins.md#actions) was queued, like a spelling list for Spelling practice. `data`: `{ id, pluginId, memberId, action }` (`memberId` is `null` for the family's shared data), never the input. |
| `tracker.changed` | A [tracker](../using/trackers.md) entry is added, edited or deleted. `data`: `{ id, kind }` (plus `deleted: true`), never the entry's fields. |
| `recipe.changed` | A [recipe](../using/meals.md) is added, edited, archived or deleted. Editing includes changing its assigned tags. `data`: `{ id }`. |
| `recipe.tag.changed` | A [recipe tag](../using/meals.md#recipe-tags) is created, renamed or deleted. `data`: `{ id }` (the tag ID), or `{ imported }` after import. |
| `weekly-plan.changed` | A shared [weekly plan](../using/weekly-planning.md) draft is saved or applied. `data`: `{ weekStart }` (or `{ imported }` after import), never the draft choices. Adding meals or to-dos also sends their ordinary change events. |
| `meal.changed` | A meal is planned, edited or deleted, or someone's order for it changed. `data`: `{ id }`. |
| `restaurant.changed` | A [restaurant](../using/meals.md#restaurants) is added, edited (its menu or favorites too, or by an [import from a phone](../using/meals.md#add-restaurants-from-your-phone) that changed something), archived or deleted. `data`: `{ id }`. |
| `upkeep.changed` | A [home upkeep](../using/upkeep.md) job, thing, area or Done was added, changed or deleted, a job was snoozed or skipped, or a file was added or removed. `data`: `{ id, kind }` (`kind`: `job`, `thing`, `area` or `log`; plus `deleted: true`). |
| `upkeep.done` | An upkeep job was marked done (also when a kid ticks off its chore). `data`: `{ id, jobId, thingId, title, doneOn, memberId }`, where `id` is the Done; never the cost, reading or notes. |
| `upkeep.due` | The morning's heads-up, due or late note went out for an upkeep job, once per job and due date. `data`: `{ jobId, title, dueOn, status }` (`soon`, `due` or `overdue`). Enough for "flash the hall light". |
| `school.changed` | [School](../using/school.md) time was logged, changed, approved or deleted, or a subject or a kid's school settings changed. `data`: `{ id, kind }` (`kind`: `log`, `subject`, `kid` or `day` (a marked day, with its `date`); plus `deleted: true`, `approved: true`, or for a new log `memberIds` and `pending`). |
| `outing.changed` | An [outing](../using/outings.md) or place was added, changed, marked (👀 / ⭐), put on the calendar or deleted, or its categories changed. `data`: `{ id }` (or `{ categoryId }`), never who marked what. |
| `poll.changed` | A [family poll](../using/polls.md) was started, voted in, closed, linked to a meal or deleted. `data`: `{ id, status }` (`open`, `closed` with `winnerOptionId`, or `deleted`), never who voted for what. |
| `display.paired` | A wall display was paired. |
| `display.night_screen` | The [Night screen](../using/night.md#start-it-from-home-assistant) was started or ended remotely. `data`: `{ on, displays, until }`, where `displays` is the display key IDs or `null` for every wall screen, and `until` is when "on" runs out (`null` for off). |
| `contact.changed` | A [contact](../using/contacts.md) is added, edited, deleted, imported or merged. `data`: `{ id, action }`, where `action` is `created`, `updated`, `deleted`, `imported` or `merged`. |
| `contact.category.changed` | A contact category is added, edited or deleted. `data`: `{ id }`. |

Saving, changing or ending [away days](../using/away.md) sends `chore.changed` and `settings.changed`, so chore lists and routine mode refresh. It never sends `chore.completed` or awards points.

## Payload and signature

```http
POST /your/endpoint
Content-Type: application/json
X-Kinwall-Signature: sha256=<hex HMAC-SHA256 of the raw body, keyed with the secret>

{"type":"chore.completed","data":{...},"at":"2026-09-24T18:02:11.000Z"}
```

To verify, compute the HMAC-SHA256 of the **raw request body** with your secret and compare it to the header in constant time:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
const expected = 'sha256=' + createHmac('sha256', SECRET).update(rawBody).digest('hex');
const ok = timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-kinwall-signature']));
```

## Delivery

* Webhooks are sent in the background after the change is saved, with a **5-second timeout**.
* There are **no retries**. If you need every change, poll `GET /api/rev` as a backstop.
* A disabled webhook (`enabled: false`) is skipped.

### Reward milestones

* `reward.milestone.changed { id }`: created, archived, or restored.
* `reward.milestone.earned { id, memberId, title, reward }`: this member reached the target, once.
* `reward.milestone.given { id, memberId }`: a grown-up marked the earned reward given, once.

These events advance the `chores` revision. They are distinct from purchased reward events such as
`reward.redeemed`; an existing Home Assistant automation for purchased rewards will not run just
because someone reaches a milestone. No new Home Assistant entities or native widgets are added.

### Inbox

`inbox.changed` is emitted when a thought is jotted down, sorted, cleared or put back, with `{id}` (never its words). Import emits `{imported}` with the restored count. Sorting also emits what was made (`list.item.changed`, `events.changed` or `announcement.changed`). Turning the feature off prevents inbox changes and their webhooks.

### Family announcements

`announcement.changed` is emitted when an announcement is created, edited, or deleted, with `{id}`. Import emits `{imported}` with the restored count. The event bumps the global revision. A scheduled start or expiration is a clock boundary, not a data change: it does not emit a webhook. Readers can use `GET /api/announcements`'s `nextChangeAt` to refresh at the boundary. Turning the feature off prevents announcement mutations and their webhooks.
