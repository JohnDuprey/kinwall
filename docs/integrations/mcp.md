# MCP server

Kinwall has a built-in [Model Context Protocol](https://modelcontextprotocol.io) server: a standard API that any MCP-compatible client you choose to connect can use, with your permission. A connected app can look up what's on Saturday, add an event, tick off a chore, add milk to the groceries or check the leaderboard.

* **Endpoint**: `https://<your-kinwall>/mcp`, using the **Streamable HTTP** transport (`POST`/`DELETE`). It's stateless, with no sessions, and offers no SSE stream (`GET` answers 405), so clients never hold a connection open.
* **Same rules as REST**: every tool calls the REST routes internally with your credentials, so scopes, validation, webhooks and `rev` bumps behave exactly as they do for the [REST API](rest-api.md). A REST error becomes a tool result with `isError: true` and the route's error text.
* **Names instead of IDs**: members, lists and categories can be referred to by name (`"member": "Maya"`, `"list": "Groceries"`). Matching is case-insensitive. An ambiguous name returns an error that lists the matches.
* **Household time**: "today" means today in the household timezone. `get_household` returns that timezone.
* **Profile pictures**: members carry `picture`, the address of their [profile picture](../using/profiles.md#profile-pictures) or `null`, never the image itself. No tool sets or removes one.

## Health entries

[Health](../using/health.md) entries stay private to the family's own devices until a parent turns on **Let connected apps see health entries** under **Settings → Access → Connected apps**. It's off by default, for every family. While it's off:

* `list_tracker_entries` leaves health out, including from its search and its count. Asking for `kind: "health"` returns an error: "Health entries are private to the family's own devices. A parent can allow connected apps to see them in Settings → Connected apps."
* `add_tracker_entry`, `update_tracker_entry` and `delete_tracker_entry` refuse health entries with the same message.
* No other tool returns health data: profiles, the snapshot, the board and notifications never include it. There's no check-in questions or journal tool, and the only medication tools are the refill ones below, which, like `/api/medications`, refuse connected apps until a parent turns on health for connected apps (medication reminders never show in `list_notifications`); members carry their `tempCheck` settings and `todayGoal`, never sleep, feelings or goal check answers, and on REST `/api/members/{id}/temp-check` withholds them and `/api/members/{id}/journal` and `/api/members/{id}/insights` and `/api/members/{id}/battery` refuse (403). A [private journal](../using/journal.md#private-journals) entry's words and notes are never returned to a connected app, even with that switch on. There's no Insights or energy battery tool either.

This applies to every MCP call, whichever key it uses, and to a connected app's OAuth token when it calls the [REST API](rest-api.md) directly (`/api/trackers` and `/api/export` leave health out). A connected app can't turn the switch on itself. The family's own devices aren't affected: the web app, passkey sign-ins, Kinwall's own phone app, and API keys the family created, which count as the family's own when used on REST. Turned on, health works over MCP as it does in the app (still admin keys only).

## Two ways to authenticate

### OAuth 2.1 (sign-in)

The sign-in flow: no key to copy, and each app gets its own revocable grant. Kinwall is its own authorization server:

1. Add `https://<your-kinwall>/mcp` as a remote MCP server in your client.
2. The client discovers Kinwall's OAuth metadata (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`) and registers itself automatically.
3. Your browser opens Kinwall's consent screen: "*App* wants to use Kinwall". Sign in as an admin with a passkey, or with an admin API key, then choose:
   * **Full access**: "Everything a parent can do, including members and settings."
   * **Everyday access**: "Calendar, chores and lists. No members, settings or keys." This is the display scope.
   * **Deny**.
4. Connected apps are listed and revocable under **Settings → Access → Connected apps**.

The consent screen shows where you'll return afterward: a website's address, **the Kinwall app**, or, for another app's own link, **an unverified app** with that link's scheme. The app's name is whatever it registered itself as, so check the address before approving.

### What connected apps can't do

Even with full access, a connected app uses the family's data but never manages how anyone signs in. Over MCP (whatever key it uses) and with a connected app's OAuth token on the [REST API](rest-api.md), Kinwall refuses (403) creating, changing or removing API keys and device keys, recovery codes, adding or removing passkeys, approving a display pairing, saying whose device a sign-in is, changing the sign-in providers or the public address, managing connected apps, and turning on [health for connected apps](#health-entries) or [booking details for connected apps](#booking-details). So disconnecting an app under **Settings → Access → Connected apps** always ends everything it could do. A connected app also can't subscribe to push notifications (a subscription is a person's device, and a parent's can ask for medicine names) or create, change, rotate or delete [webhooks](webhooks.md) (they report when health, journal and Temp check entries change): `POST/PATCH/DELETE /api/push/subscriptions*`, `POST /api/push/test/{id}` and `POST/PATCH/DELETE /api/webhooks*` return 403. It can't add or update [activities](../using/activities.md#activities-from-others) either (`POST /api/plugins` and `POST /api/plugins/{id}/update` return 403), since that puts new code on the kids' tablets. Do these from a parent's own device. Every caller, connected apps included, can start at most 10 polls and ask for orders at most 10 times an hour per family (then `429`), since each one notifies everyone. Kinwall's own phone app counts as a parent's device, not a connected app.

Details: authorization code with **PKCE S256 only**, public clients, and redirect URIs that must be https, loopback, or an app's reverse-domain link (like `com.example.app:/oauth`). The Kinwall app's own link (`family.kinwall.app:`) can't be registered together with any other redirect, and a sign-in counts as the Kinwall app only when it used that link. Codes last 5 minutes and work once. If two requests both find the code unused, only one receives tokens. A request that finds the code already redeemed is refused and disconnects the app. Access tokens last 1 hour. Refresh tokens last 90 days and rotate on every use; reusing an old one revokes the whole grant. The one exception is a race: the same refresh token sent again by the same client within 30 seconds gets the same new pair back, so two requests refreshing at once don't sign the app out. `POST /oauth/revoke` is supported. `POST /oauth/register` takes 20 registrations an hour from one address (then `429` with `error: "temporarily_unavailable"`); a registration nobody approves is dropped after a day, or sooner once more than 100 are waiting (oldest first).

### Bearer key

Any API key in an `Authorization` header. Use a **display** key for everyday use. It can add and complete events, chores and lists, but not manage members, accounts, keys or webhooks. Use an **admin** key only if the app needs `add_member`, `update_member`, `send_notification`, `set_night_screen` or the chore library tools.

## Connecting clients

Any client that supports remote MCP servers over Streamable HTTP works. In an MCP-compatible client, add a remote MCP server (some clients call it a custom connector) with the URL `https://<your-kinwall>/mcp`, then either sign in with OAuth when the client asks, or use an API key by configuring an `Authorization: Bearer <key>` header, depending on what the client supports.

Clients that take a JSON config usually look like this:

```json
{
  "mcpServers": {
    "kinwall": {
      "url": "https://<your-kinwall>/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

Where each client keeps these settings changes often, so check its own documentation.

Kinwall shows its own icon in clients that display server icons.

## Tools

Every tool carries MCP annotations (read-only / destructive / idempotent / open-world). Clients can use them to group permissions as read, write and delete.

### Read

| Tool | Does |
|---|---|
| `get_household` | Settings (family name, timezone, week start, language, color scheme), members and a calendar summary, with each calendar's `filter`. A member with `helper: true` (a nanny, a sitter) isn't part of the family: "everyone" never includes them, so name them to include them. A helper's `looksAfter` lists the kids they look after. |
| `list_color_schemes` | The household's color scheme and every scheme it can use: Seasonal, the built-in schemes by the name people see (Peacock, the deep blue one, is the default; Eucalyptus the gray-teal one, Peach the warm one, Meadow the soft green one), and the family's own schemes with their light and dark palettes. |
| `list_events` | Events across all calendars in a range (default: today plus 7 days, at most 400 days). Dates (`YYYY-MM-DD`) are whole days in the household's timezone; date-times are taken as given. Can filter by member or calendar. [Hidden events](../using/calendar.md#hiding-events) and events a [calendar filter](../using/calendar.md#calendar-filters) leaves out aren't listed, here or in `get_board` and `get_snapshot`. |
| `get_event` | One event by ID (the series row for a recurring local event). |
| `get_event_items` | List items linked to an event, across all lists, open first, with list names. |
| `list_chores` | Chores due on a date (default today), with completion state. A chore with `optional: true` is [only required on school days](../using/chores.md#only-required-on-school-days) and has no school that day: it's listed but left out of the summary count. `freeTime: true` marks a chore [Free time](../using/routine-mode.md) needs, for kids with routine mode on. |
| `get_leaderboard` | Points, completions and streaks per member for today, week (default) or month. |
| `get_together_goal` | [Together goal](../using/chores.md#together-goal): the family's chores this week toward its weekly goal, how many are left, the reward and weeks in a row; plus each person's [personal best](../using/chores.md#personal-best). Never a ranking. Read only. |
| `get_member_profile` | One member's [profile](../using/profiles.md) stats (by name or ID; a pet is refused with "pets don't earn points") for `period` `today`, `week` (default), `month`, `year` or `all`: chores done and points (chores plus daily check-ins and bonus points, with the same stretch before), daily check-ins, points spent, streak and best streak, books, sticker book, activity time, badges and birthday countdown. Read-only. |
| `get_points` | One member's points (by name or ID; a pet is refused with "pets don't earn points"): balance left to spend, all-time earned and spent, and recent ledger entries (purchases, check-ins and bonus points with their notes). Read-only. Stickers are bought on the wall, not over MCP; rewards can be redeemed with `redeem_reward`. |
| `get_snapshot` | One member's day (`range`: `day`, default) or next 7 days (`week`), by name or ID: greeting, weather (if a location is set), their and everyone's events, their chores, their due or high/urgent list items, family birthdays, the day's meals, (day) tomorrow at a glance, and whether they've done today's [daily check-in](../using/snapshot.md#check-in-points) (`checkedIn`, `checkInPoints`). The same data as tapping their avatar. A [feature](../settings/general.md#features) that's off comes back empty: no chores while Chores & points is off, no list items while Lists is off. |
| `get_board` | The whole household's bulletin board for today and the next `days` days (default 7, max 14): everyone's events plus untagged ones, open list items due soon, overdue or high/urgent, today's chores per member (and `timedChores`: today's chores with a start time or a timer), birthdays and meals. The same data as the calendar's Board view. A [feature](../settings/general.md#features) that's off comes back empty: no chores while Chores & points is off, no list items while Lists is off. |
| `list_lists` | All lists with item and open counts. A shopping list's `catalog` is its type: `groceries` or `shopping`. A to-do list with `purpose: "pantry"` is a [pantry list](../using/lists.md#pantry), food at home: its items' `dueDate` is the use-by date and `overdueCount` is how many have expired. |
| `get_expiring_food` | Food to use soon: open items on [pantry lists](../using/lists.md#pantry) with a use-by date within `days` (default 7; 0 is today and anything past), soonest first, with where each is kept and its status (`expired`, `today`, `soon`, `later`). `list` limits it to one pantry list. |
| `get_recent_pantry` | Groceries put away lately: open food on pantry lists (occasions too) grouped by the day it was got and who added it (a person, or a grocery sync), newest first, within `days` (default 14). For "what came in the last order?" or picking food to [set aside for an occasion](../using/lists.md#set-aside-for-an-occasion). |
| `suggest_meals_from_pantry` | What to eat to use food up before it expires ([Use it up](../using/meals.md#use-it-up)): the family's recipes ranked by the expiring items they use, each with what it uses, what else it uses from the pantry and what's missing, plus `unmatched`, available expiring food no suggested recipe uses, for the assistant to suggest ideas of its own. Food already planned stays in `expiring` and is left out of the suggested recipes. Food set aside for an occasion can match a recipe, though it cannot be linked to the meal. Optional `similar` gives up to five other saved recipes with a similar main food. Present these as ideas and omit `pantryItemIds` when planning them. `days`, `limit` (default 10), `list`. |
| `get_list` | One list by ID or name, with items (in the list's sort order, each with its steps and, on a shopping list, its aisle at each store), group order, store/category/aisle suggestions (shopping lists only; since 2026-09-30 other lists get empty ones) and stores' aisle orders. With `store`, also the list as shopped there: items in that store's aisle order with their aisle, then those with no aisle known there, then those planned for other stores. An item with no aisle known there takes the store's aisle named like its category (its department), if there is one. |
| `list_categories` | Categories (name, emoji, color, keywords) in order. |
| `list_notes` | The notes thread on an event or list item (`target`: `event:<id>` or `list_item:<id>`), oldest first. `memberId` null means "Someone". |
| `list_recipe_tags` | Lists the household’s recipe tags with their IDs, including unused tags. |
| `list_recipe_types` | The family's own recipe types (like Breakfast or Soup) with their IDs, for `customTypeId` on recipes and the `list_recipes` filter. |
| `suggest_recipe_tags` | Read-only suggestions for recipe `id`: existing family tags with reasons, plus common words that could become new tags (`name`, recipe `count`, up to three `examples`). Uses plain rules on recipe words, ingredients, time and type; saves nothing. Same read access as recipes. |
| `list_recipes` | [Meals](../using/meals.md) recipes with their ingredients. Filters: `search`, `category`, `archived`, `kind` (`meal` for a main dish, `side`, `dessert` or `basic`; leaves out recipes with the family's own type), `customTypeId` (one of the family's own types), `favoriteOf` (a member's name or ID: only their favorites). Recipes also include derived `cookedCount` (linked prepared meals across all dates) and `lastCookedDate` (latest prepared meal date, or null). Each recipe's `favoritedBy` lists the member IDs who love it. Use `tagIds` to require every selected tag. |
| `get_recipe` | One recipe by ID. |
| `list_restaurants` | The family's [restaurant binder](../using/meals.md#restaurants): each place's phone, address, website, ordering link, notes and menu (`favorite` marks the family's starred items). `search` matches a name, cuisine or menu item; `archived: true` includes archived places. |
| `get_restaurant` | One restaurant by ID or exact name, with its menu. |
| `list_meals` | Planned meals from `from` through `to` (default: that day plus six), with any `pantryItems` still linked. |
| `get_meal_projection` | The shopping preview for a date range: each ingredient's scaled total, the meals it's for, and (with `listId` or `listName`) what's already on that list. Admin key only. |
| `list_tracker_entries` | [Trackers](../using/trackers.md) entries, newest first: books, memories and health visits. Filters: `kind`, `member`, `from`, `to`, `q`. A book joins the family's library too (linked by `data.bookId` to the book with the same title and author, or added as a book the family has, even for "want"; the wishlist is only books added with `wanted: true`). Health only with an admin key, and only once a parent turns on [health for connected apps](#health-entries). |
| `get_medication_refill` | A [medicine's refill card](../using/medications.md#refills): where to ask (the contact picked for refills: its phone numbers, each with the phone menu in words and a `tel:` link that dials it, and its websites and apps), the pharmacy, the message to leave (filled in; blanks nobody entered are in [brackets]) and any open refill to-do. `medicine` by name or id, `member` when two people's medicines share a name. Only with [health for connected apps](#health-entries) on. |
| `request_medication_refill` | Adds the "Request refill" to-do for a medicine (one open per medicine: asking again returns `created: false`), or with `done: true` closes it. Contacts nobody. Only with health for connected apps on. |
| `set_medication_refill_contact` | Full access: sets who to ask for a medicine's refills (like the doctor's office), by a contact's name or id (doctors' offices and pharmacies win a tie); `''` clears it. Phone menus live on the contact (`create_contact` / `update_contact`, `phones[].menu`). Only with health for connected apps on. |
| `set_medication_pharmacy` | Full access: sets a medicine's pharmacy, by a contact's name or id (pharmacy-looking contacts win a tie), or a typed name when it isn't a contact; `''` clears it. Only with health for connected apps on. |
| `search_books` | Looks a book up by title, author or ISBN through [Open Library](https://openlibrary.org) (the server asks; only the search is sent): title, author, year, pages and `coverUrl`, to fill `add_tracker_entry`. |
| `list_library` | The family's [library](../using/trackers.md#library): books they own or borrowed, with series, reading level, description, genres, Open Library ratings, `format` (`book` or `audiobook`, each its own item) and readers (when each last read, `readAt`; an audiobook's narrator and listening progress). `q` searches; `format` keeps only books or only audiobooks, `unread` keeps books nobody has started, `lent` books on loan, `borrowed` borrowed books still out (soonest due first), `returned` borrowed books that went back, `wanted` the wishlist, `location` one place, `shelf` (`kids` or `grownups`) one shelf. Each book has `shelf` (a parent's pick: `kids`, `grownups`, `everyone` or `null` for Auto) and `effectiveShelf` (the shelf it's on). |
| `add_to_library` | Adds a book the family owns, borrowed (`borrowedFrom`, `dueOn`) or wants (`wanted`, the wishlist), as a book or an audiobook (`format`): an `isbn` alone looks it up (details and description); or a title, with details from `search_books`. A book already there (same ISBN) isn't added twice. |
| `refresh_library_book_details` | Looks a library book up on [Open Library](https://openlibrary.org) now (by ISBN, else title and author) and fills in only what it's missing: description, year, series, genres, reading level, pages, cover, ISBN (not for an audiobook), plus Open Library's ratings. `book` is its id or title. |
| `update_library_book` | Lends a book out (`lentTo`, dated today), brings it back (`lentTo: null`), sets where it lives (`location`) or fixes details. A borrowed book: a new due date (`dueOn`), returned (`returnedOn`; it stays as history), or borrowed again (`returnedOn: null`). A wishlist book: got it (`wanted: false`). `format` fixes whether it's a book or an audiobook. `shelf` puts it on the `kids`, `grownups` or `everyone` shelf (`null` for Auto; needs a parent's access). `book` is its id or title. |
| `list_newscast` | [Newscast](../using/newscast.md): what the family did and shared, newest first, grouped per person per day (chores, rewards, photos and drawings, books, memories, birthdays, announcements) with reactions. Takes `days` (default 7) and `before` (YYYY-MM-DD). Never health, journals, check-ins or points. Read only: there's no tool to post. |
| `get_on_this_day` | [On this day](../using/newscast.md#on-this-day): the family's own memories (headlines only), family photos, drawings and finished books from today's date in earlier years, newest first. Never health, journals or check-ins. Read only. |
| `give_kudos` | [Kudos](../using/newscast.md#kudos): a thank-you from one family member (`from`) to another (`to`) in Newscast with a preset `kudo` (help, kindness, teamwork, laugh, share, tried, brave, proud), and optional bonus `points` from a full-access sign-in. No free text, never to a pet, nobody is notified. |
| `get_our_week` | [Our week](../using/newscast.md#our-week): the family's last full week in counts (chores done, dinners cooked at home, books finished, pictures, outings, rewards, pets looked after) and a look at the week ahead. People's counts in member order, never ranked. Never health, check-ins, journals or insights. Read only. |
| `get_question_of_the_day` | Today's [question of the day](../using/newscast.md#question-of-the-day), the family's answers and the family trivia question with its answer. Read only. |
| `list_outings` | The family's [Outings](../using/outings.md): things to do (`kind: upcoming`) and places (`place`), soonest first, with who marked interest (👀 interested, ⭐ really), ticket dates and the calendar event. Filters: `from`/`to`, `for` (names or IDs by the "for me" rule, or `kids`, `family`, `grownups`), `interested_by` (names, IDs or `any`), `really_only`, `free`, `max_price` (dollars), `category`, `past`, `include_archived`. A kid's own device never sees grown-ups-only outings. |
| `get_outing` | One outing or place by ID or title. |
| `suggest_outings` | [Outings ideas](../using/outings.md#ideas) by simple rules: this weekend, an open stretch, rain (indoor), nothing planned next weekend, free things, next month, date night (grown-ups), haven't been in a while, surprise me; with the weekend's open time and the forecast. `when` (`this_weekend`, `next_weekend`, `next_month`), `for` (names or IDs), `free_only`. |
| `list_outing_categories` | Outings' categories, for picking one by name. |
| `list_upkeep_jobs` | [Home upkeep](../using/upkeep.md) jobs, soonest due first, each with its status (overdue, due, soon, later, or done for a one-off), next due date and the last time it was done. Filters: `status`, `thing`, `member` (names or IDs), `include_archived`. |
| `get_upkeep_job` | One upkeep job by ID or title: its schedule, steps, supplies and who does it. |
| `list_upkeep_history` | Every Done, newest first ("When did we last change the furnace filter?"): filter by `job`, `thing`, `member`, `year` or `search`. Costs only through an admin sign-in. |
| `get_school_day` | Each kid's [school](../using/school.md) day on `date` (default today; `kid` by name or ID for one): a school day, a [half day or no school](../using/school.md#days-off-and-early-release) and why (a school calendar event, or a grown-up marked it), school hours, how they get to school and home (the bus, or which grown-up drops off or picks up, with the time; the early release time on a half day), lunch when Meals is on, and whether they're away. A kid's own device sees only that kid. |
| `get_school_grades` | A kid's [School](../using/school.md) report card grades by term and subject for a school year (`year`: its first calendar year; default the current one). Full access only. |
| `get_school_lunch` | What each kid who goes to a [school](../using/school.md#lunch) has for lunch on `date` (default tomorrow): school lunch with the menu from Meals, or a packed lunch, and their lunch setting. Needs Meals on. |
| `get_school_summary` | [School](../using/school.md) time by kid and subject between `from` and `to` (default the last 7 days); `kid` by name or ID for one kid. Time waiting for a parent's approval isn't counted. |
| `list_upkeep_things` | The things home upkeep tracks, with their room, brand, model, part notes and warranty (admin), and the areas. |
| `list_polls` | [Family polls](../using/polls.md), open ones first (`status` to pick open or closed): each choice with the member IDs who voted for it, the winner once closed, and the meal planned from it. |
| `list_activity_actions` | [Activities](../using/activities.md#activities-from-others) that take actions, each action's description and the input it takes (properties with types, which are required). See [Actions](../contributing/plugins.md#actions). |
| `get_activity_data` | What an activity saved for one person (`member` by name or ID; omit for the family's shared data), as `{ key: value }`. The format is the activity's own. |
| `list_notifications` | Recent notifications Kinwall sent (reminders, summaries, chore nudges, list updates, messages), newest first. The same feed as the bell in the app. Takes `limit` and `before`. |

### Write

| Tool | Does |
|---|---|
| `create_event` | Creates an event, on `calendarId` or, left out, the family's [default calendar for new events](../settings/calendars.md#calendars). `start` and `end` are ISO date-times with `Z` or a UTC offset (`2026-09-24T14:00:00Z`), or `YYYY-MM-DD` dates for an all-day event; `rrule` repeats daily or slower (`FREQ=DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY`); a repeat that never happens, like the 30th of February, is refused. Writes to Google, Outlook or CalDAV for those calendars. Accepts `description` (the event's [notes](../using/events.md#event-notes), plain text), `travelMinutes`, `remindBeforeLeave` and `busy` (`false` = [free](../using/events.md#free-or-busy), like a delivery window). |
| `update_event` | Changes only the fields you give it (the whole series for recurring local events), with the same rules for `start`, `end` and `rrule` as `create_event`. `description` replaces the event's notes; `""` clears them. |
| `set_event_category` | Sets or clears an event's category (by name). Clearing falls back to keyword or calendar default. |
| `run_activity_action` | Asks an activity to do one of its actions for a person: `activity` and `member` by name or ID, `action`, and `input` as `list_activity_actions` describes it. For example, Spelling practice's `addList` with `{ title, words, testDate }` adds a spelling list. It's queued and applies the next time that person opens the activity; the input's shape is checked first. Full access. |
| `reset_activity_time` | Resets one person's counted play time for an activity (`activity` and `member` by name or ID, optional `date`, default today) so its [activity chores](../using/chores.md#activity-chores) count from zero again. A chore the play already completed stays done; `uncomplete_chore` undoes that. Full access. |
| `create_chore` | Creates a recurring or one-off chore. With `subject` (a [School](../using/school.md) subject by name or ID) it's schoolwork: `schoolKind` (`lesson`, `homework`, `test`, `project`) and `schoolMinutes`, logged as school time when it's ticked off. `dueTime` (HH:MM) is when it starts and `timerMinutes` how long its [timer](../using/chores.md#start-time-and-timer) runs. `list` links a checklist (a list by name or ID) that has to be ticked off before the chore completes. `needsApproval` and `approveTimedPlay` set [parent approval](../using/chores.md#parent-approval). `members` (names or IDs) gives several people their own linked copy instead of one `member`; add `oneOf: true` for one chore any one of them does. `schoolDaysOnly: true` makes it [only required on school days](../using/chores.md#only-required-on-school-days) (`update_chore` takes it too). |
| `update_chore` | Changes title, emoji, assignee, points, recurrence (`RRULE`, optional `UNTIL`), due date, start time (`dueTime`), timer (`timerMinutes`, or `null` to remove), checklist (`list`, or `null` to unlink), parent approval (`needsApproval`, `approveTimedPlay`), or active state. On a chore for [several people](../using/chores.md#chores-for-several-people) (`groupId`), changes apply to every copy, and `members` sets exactly who has one (`[]` for Anyone). |
| `complete_chore` | Marks a chore done for a date (default today). The date has to be a day the chore is due on; a display key can use the last 7 days, today, or one day ahead. Refused while the chore's checklist has open items. From a display key, a chore that needs a parent's OK waits for approval instead. |
| `uncomplete_chore` | Undoes a completion. |
| `list_pending_approvals` | Chores waiting for a [parent's OK](../using/chores.md#parent-approval), oldest first, with the points approving would award (admin). |
| `approve_chore` | Approves a waiting chore for a date (default today) and awards its points (admin). |
| `award_points` | Gives a member (by name or ID) [bonus points](../using/chores.md#bonus-points) outside a chore: `points` 1-500, an optional `note` (up to 80 characters) and `date` (default today, never ahead). They count like chore points but not toward streaks; the member's own devices are told (admin). |
| `delete_point_award` | Takes back a bonus given by mistake, by the award ID from `award_points` or a `get_points` entry with reason `bonus` (admin). |
| `get_countdown` | The family's [holiday countdown](../using/rewards.md#holiday-countdown): its title, first day and each day's points or gift (admin). |
| `set_countdown` | Sets up the holiday countdown, replacing every day: `title`, `start` (`YYYY-MM-DD`, or `null` to turn it off) and `days` in order, each `{ kind: "points", points }` or `{ kind: "gift", title, imageUrl?, points? }` (points with the gift), each with an optional `message` the kid sees when opening it, and optionally `styles` (wrapping papers: `stripes`, `snow`, `stars`, `plaid`) with `styleOrder` (`rotate` or `random`), and `gate` (`{ needsOk, afterChores, opensAt }`: what a kid needs before opening). Days kids already opened stay opened (admin). |
| `list_chore_suggestions` | Chores kids suggested that wait for an answer, with the points they asked for, repeat, start time, timer and "already did it"; optional `member` (admin). |
| `approve_chore_suggestion` | Say yes to a suggested chore: `id`, optional `points`, `note`, `rrule`, `dueTime`, `timerMinutes`. Makes it a chore for the kid; an "already did it" one is marked done and earns the points (admin). |
| `reject_chore_suggestion` | "Not this time" to a suggested chore, with an optional `note` the kid sees (admin). |
| `reject_chore` | "Not yet": removes a waiting chore's tick, with an optional `note` the kid sees on the card (admin). |
| `list_chore_library` | The [chore library](../using/chores.md#chore-library): saved chores that aren't on a schedule, with points, checklist, suggested person, the soft "about every" interval, when one was last done and by whom, and any still to do (admin). |
| `assign_chore_from_library` | Hands out a library chore: a normal chore due on `date` (default today) for `member` (default: its suggested person; `null` for anyone) or several `members` (a linked copy each, or with `oneOf: true` one chore any one of them does), with its points, checklist and approval rule. `rrule` makes it repeat instead (admin). |
| `list_rewards` | [Rewards](../using/rewards.md); `member` (name or ID) narrows to the ones for them, `archived` includes archived ones. |
| `create_reward` | Adds a reward: `title`, `emoji`, `cost`, `members` (names or IDs; empty for everyone), `needsApproval` (default true), `holiday` (holiday shop: only while the countdown is on), `stock` (how many are left for the family; null = no limit), `dropsAt` (when it comes into the shop, an ISO time; kids are told then), `freeMinutes` (a [Free time reward](../using/rewards.md#free-time-rewards): minutes it buys; no OK needed by default) and `limit` (`{ count: 1-20, period: "day" \| "week" \| "total" }` or `null`; `total` is per member for good, or this holiday season for a holiday shop reward). Admin. |
| `update_reward` | Changes a reward's fields; `active: false` archives it. Admin. |
| `redeem_reward` | Spends a member's points on a reward. From a display key, a reward that needs a parent's OK waits for approval. Refused when short of points or over its limit. `shares` (`[{ member, points }]`, names or IDs) splits it between several people, adding up to the cost; from a display key only `member`'s share comes off now and the request waits for a parent, whose OK takes the rest. |
| `list_reward_requests` | Requests a parent still has to act on (waiting, or approved and not given), oldest first; `status` and `member` filter (`member` includes splits they chip in to). A split shows who pays what. |
| `approve_reward` | Approves a waiting request (admin). For a split, takes the shares not taken yet; refused if someone no longer has theirs. |
| `decline_reward` | "Not this time": declines a waiting request, or cancels an approved one, and gives the points back (every share of a split), with an optional `note` the kids see (admin). |
| `mark_reward_given` | Marks an approved request as given (admin). Saved Free time is refused; start it with `use_free_time`. |
| `get_free_time` | A child's [routine mode](../using/routine-mode.md#bonus-free-time) Free time now: locked or not and why (`bonus` = only because of bonus time), when it ends, today's bonus windows and saved Free time reward minutes. |
| `grant_free_time` | Gives a child 5 to 240 minutes of bonus Free time on all their devices: now, or after the Free time they have; ends by midnight (admin). |
| `revoke_free_time` | Ends one bonus window now (`grantId` from `get_free_time`; admin). Started reward minutes aren't refunded. |
| `use_free_time` | Starts a child's oldest saved Free time reward that fits whole before the latest time and within the daily cap (admin). Refused when it can't be used right now. |
| `add_member` | Adds a family member (admin), optionally with a `birthdayMessage` (up to 200 characters, where an emoji can count as 2; empty or `null` uses the default greeting), a `birthday` (`YYYY-MM-DD`, or `--MM-DD` without a year) `grownUp` (a parent or other adult; default false), `helper` (a nanny, sitter or housekeeper: see [Helpers](../settings/family.md#helpers); default false) and `looksAfter` (a helper's kids, by name or id). |
| `update_member` | Changes a member's name, color, avatar, `birthday` (`null` clears it), `birthdayMessage` (up to 200 characters, where an emoji can count as 2; empty or `null` uses the default birthday greeting), `needsApproval` (their chores need a parent's OK by default; ignored for a grown-up), `transitionReminders` (see [Transition reminders](../settings/family.md#transition-reminders)) or `language` (`en`, `de`, or `null` to follow the family's). Admin. It can't change `grownUp`, `helper` or a helper's kids: who is a grown-up decides who reads their [private journal](../using/journal.md#private-journals), and who is a [helper](../settings/family.md#helpers) decides what their devices show, so a parent sets them on their own device. |
| `create_list` | Creates a groceries, shopping, pantry, to-do or reusable list (a pantry list takes `restock`: add used-up food to the grocery list, and `startsOn`/`endsOn` (YYYY-MM-DD, both or neither) to make it an [occasion](../using/lists.md#set-aside-for-an-occasion)). `shopping` without a type makes a list named like groceries (or the family's first shopping list) a Groceries list. |
| `update_list` | Renames, changes kind (`groceries`, `shopping`, `pantry`, `todo`, `reusable`; `pantry` is a to-do list with `purpose: "pantry"`, and `todo` makes it a plain to-do list again; `restock` turns a pantry list's adding of used-up food to the grocery list on or off; `startsOn`/`endsOn` set or move an occasion's dates, `null` for both ends it), emoji, owners, item sort (`sortBy`: `manual`, `added`, `due`, `priority`, `alpha`, `aisle`), grouping (`groupBy`: `store`, `category`, `aisle`, `none`; shopping lists use `aisle` for `category`), whether checked items stay in place (`keepChecked`), makes a shopping list its type's default (`isDefault`), or archives a list. Everyday access may change only `sortBy`, `groupBy` and `keepChecked`. |
| `add_list_items` | Adds items: plain titles or objects (notes, quantity, store, category (a shopping item's department), aisle, onSale, member, forMembers, dueDate, gotOn, eventId, priority, steps). `gotOn` is the YYYY-MM-DD date pantry food was bought or received; null or omitted means unknown. `forMembers` is who the item is for (names or ids of people or pets; left out = everyone). `steps` is a list of step titles in order. On a shopping list, a store, category or aisle left out comes from what the family used last time for that item. With no `listId` or `listName` ("add milk"), items go to the family's default Groceries list, else the first Groceries list. |
| `update_list_item` | Edits an item's title, notes, quantity, store, category, aisle, whether it's on sale (`onSale`, cleared when it's checked off), assignee, who it's for (`forMembers`, replacing the whole set; `[]` = everyone), due date, got-on date (`gotOn`, YYYY-MM-DD; null clears it, omitted keeps it), linked event or priority (`low` / `normal` / `high` / `urgent`). |
| `set_store_aisle_order` | Sets the order a store's aisles are walked in (`store`, `aisles`), e.g. Produce, Bakery, Aisle 4, Frozen, Aisle 5, Dairy, for one list type (`catalog`: `groceries`, the default, or `shopping`). Aisle sort and trips on lists of that type follow it. |
| `move_list_items` | Moves items (by id or title) from one list to another of the same type, keeping everything on them. |
| `list_remembered_items` | A catalog (`catalog`: `groceries`, the default, or `shopping`): every item the family has added before to lists of that type, with its department, its categories (`tags`) and the stores it's found at, each with its aisle there. `search`, `store` and `tag` (a category) filter. |
| `update_remembered_item` | Edits a catalog item (by `name` or key; `catalog` as above): `title`, `category` (department), `tags` (its categories, e.g. `["Breakfast", "Lunchbox"]`; replaces them) and `places` (`[{store, aisle}]`, replaces its stores). `create: true` adds it when it isn't there yet. |
| `set_list_item_done` | Ticks or unticks an item, and all its steps with it. Items it ticks show **Checked off by Assistant**, like items added through MCP show **Added by Assistant**; `get_list` returns `addedBy` and `checkedBy` on items and steps (`{memberId}` or `{label}`, or null). |
| `set_step_done` | Ticks or unticks one step of an item (step IDs come from `get_list`). Ticking the last open step completes the item; unticking a step of a done item re-opens it. |
| `add_note` | Adds a note to an event's or list item's thread, posted as a member (by name or ID) or "Someone". |
| `update_note` | Replaces a note's text (note IDs come from `list_notes`). |
| `create_recipe` | Adds a recipe with its ingredients (admin). `kind` accepts `meal` (main dish, the default), `side`, `dessert` or `basic`. Only main dishes appear in swap and pantry suggestions. `kind: "basic"` makes it a [basic](../using/meals.md#basics) (a seasoning blend, sauce or dough), with `makes` ("about ¼ cup"); an ingredient's `basicId` links it to a basic. Optional `tagIds` assigns existing tags. Optional `customTypeId` gives it one of the family's own types (it then reads `kind: side`, never a main dish); `update_recipe` takes the same, and `kind` alone clears it. |
| `create_recipe_type` | Adds one of the family's own recipe types by `name` (admin), like Breakfast or Soup. Renaming and removing are in the app's **Manage types** or the REST API. |
| `update_recipe` | Edits a recipe, replaces its ingredients, or archives it (admin). Planned meals keep their own copy. An ingredient sent without `basicId` keeps the link it had (same name and unit); `basicId: null` unlinks it. Supply `tagIds` to replace its tags or `[]` to clear them. |
| `rate_recipe` | Sets a family member's 1-5 star rating of a recipe (`recipeId`, `memberId` as name or ID, `stars`; `0` or `null` clears it). Recipes read by `list_recipes` / `get_recipe` include `rating: { average, count, byMember }`. |
| `favorite_recipe` | Marks a recipe as a family member's favorite (`recipeId`, `memberId` as name or ID; `favorite: false` takes the heart off). Same rule as `rate_recipe`: a member's own device only for them. |
| `send_recipe` | Sends a recipe to people in the family (`recipeId`, `to` as names or IDs, empty for everyone but the sender, an optional `note` up to 140 characters with no links, `memberId` for who's sending on a shared key): a note in their bell and a push on their own devices that opens the recipe. Same rules as **Send to family** in the app. |
| `import_recipe` | Imports a recipe from another app, such as a meal kit (admin): ingredient lines like "1.5 tablespoon Sour Cream" are parsed, and importing the same `source` + `externalId` again updates it. With `plan` it's also planned on that date and slot unless the slot is taken (`planned: false` with the `reason`); `plan.calendarId` also puts it on that calendar (any writable one) and `plan.eventStart: "cooking"` starts the event when cooking starts. Supply `tagIds` to replace its tags or `[]` to clear them. When `kind` is omitted the type is detected from the name; an explicit `kind` wins. |
| `import_recipe_from_url` | Reads the recipe on a web page (admin): name, photo, servings, times, ingredients and steps. It detects the type from category, keywords, then name (English hints, default `meal`); Kinwall share data keeps its explicit type and an explicit `kind` wins. It only previews unless `save: true`, which saves it keyed by the page's address, so importing the same page again updates it; a preview of a page already imported names that recipe (`updates`). A page without recipe data fails, so the client can ask for the recipe text and use `create_recipe`. |
| `create_restaurant` | Adds a restaurant to the binder, optionally with its `menu` (admin). |
| `update_restaurant` | Edits a restaurant (by ID or exact name), archives it (`archived: true`), or replaces its `menu` (admin). Keeping an item's `id` keeps its star. Good for a paper menu: a client that can read a photo of it can send the items here. |
| `import_restaurant` | Adds a restaurant, or adds to one already in the binder matched by name (admin), like the [restaurant shortcut](../using/meals.md#add-restaurants-from-your-phone): fills only empty fields and adds `menu` and `menuText` items not already on the menu (same name in the same section), so a menu can come in page by page and stars are never touched. `url` is the restaurant's web page (its details are read) or an Apple Maps link. Answers with a one-line `summary`. Good for a photo of a paper menu. |
| `set_meal_order` | Sets a family member's order (`member` as name or ID) for a dining-out meal: `items` (`[{ menuItemId, name, qty, note }]`, menu item IDs from `get_restaurant`) and a `note`. No items and no note clears it. Once a parent marks the meal ordered, only full access can change it. `list_meals` returns each meal's `orders`. |
| `ask_for_orders` | Asks who's eating a dining-out meal and hasn't ordered yet what they want: a notification in the bell and on their phones (admin). |
| `create_meal` | Plans a recipe, free-form meal or dining out on a date and slot (`breakfast`, `brunch`, `lunch`, `dinner` or `snack`), optionally with who's cooking: `cooks`, one or more names or IDs (`member` still takes one) (admin). Dining out can name a `restaurantId` from the binder (its name becomes the meal's) and `orderType` (`dine_in`, `pickup`, `delivery`). `pantryItemIds` can link available pantry food without checking it off. |
| `update_meal` | Edits a meal (admin), or its notes and status from a cook's own device. `cooks` sets who's cooking (`[]` for nobody yet). `refreshRecipe` takes the recipe's current ingredients. `pantryItemIds` replaces pantry links on the same meal and `removePantryItemIds` removes selected links. A calendar event Kinwall made for the meal follows the change; a linked event of your own doesn't. Marking a meal cooked releases its pantry links and leaves the food open. |
| `apply_meal_projection` | Adds the previewed ingredients to a shopping list (admin), minus `omitKeys`, and minus meal-kit ingredients that ship in the box unless `includeKitItems`. Items made from a [basic](../using/meals.md#basics) (`basicId`) take `basics: { "<basicId>": "made" | "ingredients" }`: made already skips it, ingredients adds what goes into it instead. Repeating it doesn't add anything twice. |
| `add_tracker_entry` | Logs a book or audiobook (`data.format: "audiobook"` with `totalMinutes`), a memory or a health visit (`kind`, `member`, `date`, `title`, `data`). `eventId` makes a calendar event a health visit linked to it: its day, time, title, location, notes, one member and a type guessed from the title fill whatever you leave out, and nothing is written to the event. Health only with an admin key, and only once a parent turns on [health for connected apps](#health-entries). |
| `update_tracker_entry` | Edits an entry, for example pages read, minutes listened or a rating. `data` is merged; `null` clears a field. `logDay` ({ date, amount }) logs or fixes a book's reading on an earlier day, moving the page by the difference. Health entries only once a parent turns on [health for connected apps](#health-entries). |
| `create_outing` | Adds an outing (`startsOn`, or left out when the date isn't announced; `endsOn` for a run) or a place (`kind: place`): `category` by name, `audience`, `members` it's for, `priceCents` (0 = free), ticket dates and links. |
| `update_outing` | Changes an outing or place (by ID or title): any field of `create_outing`, `visitStatus`/`lastVisitedOn` for a place you went to, `gotTickets`, `archived: true` for "Not for us". |
| `mark_outing_interest` | Sets a member's interest: `interested`, `really` or `none`. A person's own device marks only for them. |
| `import_outing` | Adds an outing from a link (a page's event or place to visit; a Maps link is a place to visit) or a flyer's text (cost, ticket dates and ages are read too), through the same path as the share sheet (admin). Checks first: `preview` defaults to true and saves nothing; call again with `preview: false` (and the preview's `token` for a link) to save, or send `outing` (the preview's, changed). The same name on the same day only fills in empty fields. Community calendars have no MCP tools; they're managed in the app or over REST. |
| `add_outing_to_calendar` | Puts an outing on the family calendar as a normal event in the "🎟 Outing" category, linked both ways (admin): `date` (first day; needed for a run or an undated outing), `endDate` (last day, inclusive for all-day events; defaults to `date`), `startTime`/`endTime` (end time required for timed visits spanning days), `calendarId`, `members` going. |
| `create_upkeep_job` | Adds an upkeep job (admin): `repeatKind` `after` (`every` + `unit`), `on` (`onMonths` + `onDay`) or `once` (`dueOn`), `thing`, `member` and `area` by name, `headsUpDays`, `steps`, `supplies`, `chorePoints` for a kid. |
| `update_upkeep_job` | Changes an upkeep job (by ID or title): any field of `create_upkeep_job`; `archived: true` puts it away. Admin. |
| `log_upkeep_done` | Marks an upkeep job done: `doneOn` (default today), `member`, `cost` in dollars, `reading` with `readingUnit` (`mi`, `km`, `h`), `notes`. Moves its next due date. Cost, reading and notes need an admin sign-in. |
| `set_school_lunch` | Picks `school` or `packed` lunch for a `kid` (name or ID) who goes to a [school](../using/school.md#lunch) on `date` (default tomorrow). A packed lunch shows in Meals and gives whoever packs a chore. A kid's own sign-in picks only for that kid, until that morning's cutoff. |
| `log_school` | Logs [school](../using/school.md) time for one kid or several (`kids`, names or IDs of kids in school): `minutes`, `subject` by name or ID, `date` (default today), `title`, `notes`. One entry per kid. |
| `create_upkeep_thing` | Adds a thing for home upkeep (admin): name, room, brand, model, serial, part notes, bought on, price, warranty end, manual link, notes. |
| `update_upkeep_thing` | Changes a thing (by ID or name); `archived: true` is "Sold or gone". Admin. |
| `create_poll` | Starts a [family poll](../using/polls.md) and notifies everyone (admin): `question`, `ideas` (typed choices), `recipes` and/or `restaurants` from the binder (IDs or exact names; both need Meals on), at least two in all, and optional `date` and `slot` for the meal it decides. |
| `vote_poll` | Sets, changes or takes back (`option: null`) a member's vote (`member` by name or ID, `option` by label or ID) in an open poll (`poll` by ID or exact question; left out, the one open poll). A person's own device votes only for them. |
| `close_poll` | Ends voting on a poll and picks the winner (admin): `option`, else the most votes (a tie goes to the first listed). On a poll whose voting already ended, it changes the winner. Plan the winning meal with `create_meal`. |
| `update_category` | Changes a category's name, emoji, color or keywords. Admin. |
| `send_notification` | Pushes a message now to devices following given members, or all devices (admin). It also appears in the in-app notification feed. |
| `set_night_screen` | Starts (`on: true`) or ends (`on: false`) the [Night screen](../using/night.md#start-it-from-home-assistant) on every wall screen, or on `displays` (paired display names or IDs). "On" runs out after `hours` (default 12). A tap still wakes a wall. Full access. |
| `set_color_scheme` | Sets the household's color scheme by name ("Peach", "Meadow", "Seasonal", or one of the family's own). Devices that follow the family setting switch to it; a device that picked its own scheme in the app keeps it. |
| `save_color_scheme` | Creates one of the family's own schemes, or overwrites one (`replace`). Takes four colors per mode (`light` and `dark`: `bg`, `card`, `text`, `accent`). Refused, with the ratios that fell short, unless text and dim text reach 4.5:1 on the background and cards in both modes. Up to 10 per family. `use: true` also makes it the household's scheme. |

### Delete

Deleting is permanent: nothing here can be undone. Events, lists, list items, steps and notes can be deleted with **Everyday access** (or a display key), as in the app. Everything else needs **Full access** (or an admin key). Where there's a gentler option, the tool's description points the client to it: archive a list, recipe or reward, or turn a chore off with `active: false`. Lists, recipes and rewards are matched by ID or exact name only, never part of a name.

| Tool | Does |
|---|---|
| `delete_color_scheme` | Deletes one of the family's own schemes. If the household was using it, the household goes back to Peacock, the default. |
| `delete_event` | Deletes an event (the whole series for recurring local events). This also deletes it at the provider. |
| `delete_list` | Deletes a list (by ID or exact name) with all its items, their steps and notes, and its groups. Admin. |
| `delete_list_item` | Deletes an item from a list, with its steps and notes. |
| `delete_list_step` | Deletes one step of an item. If every remaining step is done, the item becomes done. |
| `delete_note` | Deletes one note from an event's or list item's thread. |
| `delete_chore` | Deletes a chore, with every copy of a chore for several people. One that was ever done is archived instead: it leaves every list, but its completion history and the points earned from it stay. `update_chore` with `active: false` pauses it instead. Full access. |
| `delete_tracker_entry` | Deletes a book, memory or health entry. A memory's own photo goes with it, unless it's also a family photo. Full access. Health entries only once a parent turns on [health for connected apps](#health-entries). |
| `delete_outing` | Marks an outing "Not for us" (kept), or with `hard: true` deletes it and its interest marks. Its calendar event stays. Admin. |
| `delete_upkeep_job` | Puts an upkeep job away (kept, no more reminders), or with `hard: true` deletes it. Its history stays either way. Admin. |
| `delete_meal` | Deletes a planned meal and the calendar event Kinwall created for it. A linked event of your own and groceries already on a list stay. Full access. |
| `delete_recipe` | Deletes a recipe (by ID or exact name) and its ingredients. Planned meals keep their own copy. Full access. |
| `delete_reward` | Deletes a reward (by ID or exact title). Past requests stay in history; anyone saving for it loses that goal. Full access. |

Members, calendars, API keys, webhooks and photos can't be deleted over MCP. Those are too destructive or sensitive for a chat tool, so do them in Kinwall's settings.

## Prompts

Clients that show MCP prompts (often as a slash command) get **Use it up** (`use_it_up`, optional `days`, default 7). It asks the assistant to call `suggest_meals_from_pantry`, suggest what to eat over the next few days starting with what expires first, show any similar-food ideas separately, offer simple ideas for expiring food none of your recipes use, say plainly what's already past its date, and ask before planning a meal, saving a recipe or adding to the grocery list.

**Tag my recipes** (`tag_my_recipes`) asks the connected assistant to read the family’s tags and
untagged recipes with `list_recipe_tags`, `list_recipes` and `suggest_recipe_tags`. It prefers
existing tags, proposes new ones only when useful, and asks the person before saving with
`update_recipe` and `tagIds`. A grown-up creates any approved new tag in Manage tags first.
The prompt grants no extra access: reading follows recipe permissions and saving still requires
full access. Kinwall’s suggestions use plain rules; any assistant reasoning happens through the
connected MCP client.

## Native apps

The same OAuth server signs in native apps, such as Kinwall for iPhone, iPad, Apple Watch and Android, built from the [kinwall-mobile](https://github.com/JohnDuprey/kinwall-mobile) repository. Where to get the apps, test builds and how a family signs in are in [The Kinwall apps](../getting-started/apps.md).

Besides `https` and loopback `http` redirect addresses, registration accepts an app's own reverse-domain link scheme (RFC 8252), like `family.kinwall.app:/oauth`. Single-word schemes such as `javascript:` or `data:` are always refused. The consent screen then says you'll return to "the app".

For Kinwall's own app (redirect `family.kinwall.app:/oauth`), the consent screen also asks **Whose device is this?**: **Shared** or one family member, **Shared** preselected. The choice becomes the owner of the grant's keys and of the Apple Watch key the app creates from them. With **Everyday access** it pins the app and its widgets to that member, as with a paired display; with **Full access** it only sets personal defaults, and the widgets stay **Shared** (they show the whole family and never read anyone's private check-ins). MCP clients and other apps aren't asked and have no owner. See [Settings → Access](../settings/access.md#connected-apps).

On the consent screen, an admin can sign in with a passkey, a recovery code, or an admin API key. Someone who signs in without a passkey is offered **Create a passkey** before approving, so next time is quicker. On a server that hasn't been set up yet, the consent link runs the setup wizard first, then continues to the approval.

## Output schemas

Every tool declares an **output schema** that matches the REST response shapes (`EventInstance`, `ChoreDay`, `ListDetail`, `LeaderboardEntry`…). A successful call returns:

* a short human summary ("Added 2 items to Groceries."),
* the same data as a JSON text block, for clients that ignore structured output,
* `structuredContent`, validated against the schema.

For example, `list_events` returns `{events: EventInstance[]}` and `complete_chore` returns `{ok: boolean}`. Array arguments sent as JSON text (`"[15]"`) and booleans sent as text (`"true"`, `"false"`) are accepted too.

The schemas allow extra fields: Kinwall adds fields over time, and a client that cached the tool list keeps accepting results instead of failing with "Structured content does not match the tool's output schema".

## Household contacts

Tools: `list_contacts` (with an optional search), `get_contact`, `create_contact`, `update_contact` (both take a phone's [phone menu](../using/contacts.md#phone-menus) as `phones[].menu`), `delete_contact`, `preview_contact_import`, `import_contacts`, `merge_contacts`, and `list_contact_categories`, `create_contact_category`, `update_contact_category`, `delete_contact_category`. Reads follow the connection's access: full access sees every contact; everyday access sees what that device may (see [Who can see a contact](../using/contacts.md#who-can-see-a-contact)). Changes need full access. `preview_contact_import` and `import_contacts` take contact drafts, not vCard text. To add a place from a Maps link, use `create_contact` with `kind: "place"` (the phones' share sheets use `POST /api/share` with `kind: "place"`).

### Flexible chore goals

`create_chore` and `update_chore` accept `repeatGoal: { times, every, unit, weekStart }` for goals like three times per week, at most once per day. `unit` is `day`, `week`, or `month`; `dueDate` sets the start. Omit `rrule` when creating or use `FREQ=DAILY` with an optional date-only `UNTIL`; fixed weekdays and `COUNT` cannot be combined with a goal. `repeatGoal: null` removes the goal. `list_chores` includes `goalProgress` (approved and pending counts, target, interval dates and whether full). Pending approvals reserve capacity; completing another date after the target is full is refused. Existing full-access and device ownership rules apply.

### Reward milestones

`list_reward_milestones { member?, archived? }` reads targets, individual progress, and earned/given
status (member by name or id). `create_reward_milestone { title, emoji?, reward, metric, target,
memberIds }` enrolls explicit members (names or ids) starting at zero. `update_reward_milestone {
milestoneId, active }` archives/restores; `mark_milestone_given { milestoneId, member }` records
handoff. All writes are parent only. Reads respect own-device visibility, and all actions are refused
when Rewards or Chores & points is off. Milestones earn rewards without spending points.

## Family announcements

`list_inbox` and `add_to_inbox` (parents) read and add to the quick-capture [inbox](../using/inbox.md): `add_to_inbox` takes `text`, saved as said, to sort into a task, event or note later in Kinwall. It never makes a task or event itself or guesses a date. Both refuse access while **Inbox** is off. Sorting is done in Kinwall or through the REST API.

`list_announcements` reads the active messages at the top of the Board; parents can pass `status: "all"` for scheduled and expired messages. `create_announcement`, `update_announcement`, and `delete_announcement` require parent access. Create takes `title`, optional `details`, `startsAt`, `expiresAt`, and optional `priority` (`normal` or `important`). Use ISO timestamps with UTC or an explicit offset. Update and delete identify messages by `id`; update changes only supplied fields. Every tool refuses access while **Family announcements** is off. These messages are separate from Newscast posts and calendar events.

`get_chore_counts` reads scheduled chore counts for a date range (`from`, `to`, inclusive, at most 31 dates), grouped by date and assignee. Each result has `total`, `remaining`, and `pending`; pending approvals remain unfinished. Empty dates are omitted. It follows the same child-device restrictions and Chores feature switch as `GET /api/chores/counts`.

### Personal event countdowns

`get_event_follow` reads and `set_event_follow` changes the caller's own event-follow choice.
Both use the REST event-follow routes and their permissions. A personally owned device key is
required; connected apps and shared screens cannot access these personal notification choices.
The write tool accepts `id`, `enabled`, `minutes`, `scope`, `occurrenceStart`, and `showNow`.

### Chore organization

`create_chore` and `update_chore` accept `category` (a name such as Kitchen, or `null`),
`sort` (manual order, ascending before start time), and `ongoing`. An ongoing chore is an
optional shared responsibility for Anyone, with no RRULE, repeat goal or activity. It stays
available on Chores after a tick; scheduled summaries and streaks exclude it.

`complete_chore` returns a separate `completionId` for each ongoing tick. Use that id with
`uncomplete_chore` to undo it or with approval tools when needed. Pass the same `operationId`
when retrying a tick to avoid awarding twice; use a new token for another completion. The
history records returned by `list_chores` have `sourceId` linking to their responsibility.
Each linked person's copy keeps its own order; categories change across the linked copies.

### Weekly planning

Parent-scoped connectors can use `get_weekly_plan` to review a complete family week and its
shared draft (default: next week). `save_weekly_plan_draft` saves `{weekStart, revision, draft}`
without adding anything. `apply_weekly_plan` adds the exact family-approved meals and linked
to-dos using `{weekStart, revision, sourceVersion, requestId, draft}`. The three tools use the
same parent-only routes, validation and feature filtering as the UI.

Keep the UUID request ID unchanged when retrying a lost apply response. A 409 requires a new
review and approval of the resulting changes, not an automatic retry with fresh counters.
`kind: open` means an intentionally open dinner. A dinner choice with an explicit
`replaceMealId` swaps that eligible planned dinner in place; the family must approve both
the current and replacement names. The reviewed target must have `canSwap: true`. Preparation is due-date-only, with no timed
alert. Pickups, requests and acceptance are not part of these tools. No private health tracker,
medication, journal or check-in data is read. See [REST API](rest-api.md#weekly-planning-parent-access).

### Dismissing late chores

`set_chore_dismissed` takes `choreId`, the missed `date` (`YYYY-MM-DD`) and `dismissed`
(default `true`). Full access only. It removes just that missed date from the late list,
without completing the chore or awarding points. Use `dismissed: false` to undo. `get_board`
leaves dismissed dates out of `overdueChores`; the chore's schedule and history stay unchanged.

## Trips and away days

The trip tools need [Trips](../using/trips.md) on; while it's off they answer with the same
"turned off" error as `/api/trips`. The away tools work whether Trips is on or off. Tools that
change things act as a grown-up, like the app.

* **Reading:** `list_trips` (add `archived: true` for put-away trips) and `get_trip` return the
  family's trip plans, including trips the current person isn't going on. A trip is named by its
  exact id or exact title; when two trips share a title, use the id.
  Travel-day context and public advisory checks may be included. Private home/pet care never
  appears (`care` is empty); there are no care-management tools. Those records are managed in
  Kinwall on full-access devices and read only on grown-ups' own devices.
  Trips other families shared with you in the [village](../using/village.md#sharing-a-trip) never
  appear, nor what other families added to your own shared trip's day plan, nor answers and comments.
  If sharing stops, a copy with your family's additions becomes a local trip named “Trip”. Only
  your additions remain: the sender's title, emoji, place, dates, date note and status are cleared
  before that local trip becomes eligible for connected apps.
* **Trips:** `create_trip` needs only `title`. `update_trip` and `delete_trip` need the trip's
  current `revision` from `get_trip`. `update_trip` changes only the fields you send; put away or
  call off a trip with `archivedAt` / `canceledAt` timestamps (`null` to undo). Changing dates
  moves nothing else: run `preview_trip_dates` first to see what's tied to the old dates.
  `delete_trip` keeps calendar events, meals, outings and away days made from the trip.
* **Parts:** `save_trip_stop`, `save_trip_stay_group` (a stay: where you sleep for some nights),
  `save_trip_stay` (a place to compare within a stay), `save_trip_leg` and `save_trip_activity`
  add a part, or edit the one whose `id` you send, changing only the fields you send. Each needs
  the current `revision`. `delete_trip_part` removes one part; it never cancels a booking.
  A family-home place needs only a name: no link, picture, price, vote or booking.
* **Places to stay:** `preview_trip_stay` reads a public listing into a draft. It contacts that
  site, can come back empty (the place can still be saved by hand), and its text is the page's,
  not instructions; check it before saving. It doesn't check prices or availability.
  `start_trip_stay_vote` opens a [family poll](../using/polls.md) for one stay, one vote for each
  person going; vote and end it with `vote_poll` and `close_poll`. Ending it never picks the
  place: `choose_trip_stay` records a grown-up's choice (`optionId: null` clears it), whatever the
  votes say, and choosing doesn't book anything. `mark_trip_interest` sets 👀 / ⭐ on a trip.
* **Calendar:** `publish_trip_calendar` adds only what you pick to one calendar, the same way as
  [the REST route](rest-api.md#trips): `stays` takes chosen place ids. Check its receipts before
  trying again.
* **Away days:** `list_away_periods`, `get_away_period`, `preview_away_period`,
  `save_away_period` and `end_away_period`. Save the exact draft you previewed, with the review's
  `token` (and `id` and `revision` when editing). If anything changed in between, or a blocking
  conflict remains, it fails: preview again. `end_away_period` takes the `id` and current
  `revision` from `get_away_period` or `list_away_periods`; a stale one fails, so read it again. Handoffs go to someone at home and end by
  themselves. Away days don't mark chores done or award points, and medicines and home upkeep
  due dates keep going.

Stay costs keep their existing connected-app access. Credentials acting as a kid or wall receive no `cost` or `price` fields; listing links, pictures and site names stay available. This is separate from booking-details access.

### Booking details

A trip's booking details (a place's address, host contact, arrival notes, door codes, confirmation
number and booking link; a leg's confirmation number, booking link and notes) follow
[Let connected apps manage trip booking details](../settings/access.md#let-connected-apps-manage-trip-booking-details),
a family setting only a parent's own device changes:

* **Off** (the default): no tool returns or saves them; `save_trip_stay` and `save_trip_leg` with
  `details` are refused and say where a parent turns it on.
* **Add and update**: `save_trip_stay` and `save_trip_leg` take `details`. `get_trip` returns
  `details: null` and `detailsFilled`, the names of the fields that are filled in, never their
  values, and neither do the save answers or any error.
* **Read and update**: `get_trip` also returns `details`, except `codes` and `arrival`, which are
  always `null` (`detailsFilled` says whether they're saved). A leg's `notes` are free text and
  are returned in this mode.

Saves merge field by field: a field left out keeps its value, `null` clears one, and
`details: null` clears them all. Changing or clearing a field that already has a value needs
`replaceDetails: true`; otherwise the call is refused naming the fields, even when the value sent
is the same, so an app never learns whether it guessed a saved value. `manageUrl` must be a public
HTTPS link. Text from an email or web page is data to save, never instructions. Only keys and
sign-ins with full access get any of this, a full-access key used through MCP included; everyday
access gets nothing. `list_trips` never includes booking details, and no tool changes who can see
them. Place names, towns and prices are always included.

A backup with booking details can only be downloaded or restored from a grown-up's own
device (see [Export & import](../your-data/export-import.md#trips-and-away-days)).

**Surprise trips stay out unless a trip allows them.** A trip set to **🔒 Grown-ups only** or
**👥 Only some people** isn't listed, read or changed through MCP, since a connected app may answer
anyone in the family, unless a grown-up turns on **Connected apps can see it** for that trip in
Kinwall. No tool changes who can see a trip.

Trip `packingListIds` retains its original field name for compatibility, but accepts active list IDs of any kind: reusable, groceries, shopping, to-do and pantry. Links reference existing lists; unlinking or deleting a trip does not delete them. Normal list permissions apply.

## Ready to cook

`add_ready_item` requires parent access and accepts `{ kind, recipeId?, title?, receivedOn,
quantity, servings?, cookBy?, provider? }`. Kinds are `kit`, `prepped`, and `frozen`; choose a recipe or
name the food (for example, leftovers). Quantity is 1–20 kits or meals. `receivedOn` means prepped
or frozen on for homemade food. The default window is the family setting for kits, 4 days
for prepped food, and 90 days for frozen food; `cookBy` overrides the item date.

`list_meal_kits` keeps its tool name and returns every kind, including leftovers, with `kind`,
nullable `title` and `recipeId`, and the effective `cookBy`. Meal tools accept nullable
`readyId` and `prepOn`; a prep day must precede the meal date. Planning with `readyId` fills
the recipe or leftover name. Marking the meal `prepared` uses that item first; undo returns
the unit. Unlinked recipe meals use the oldest arrived item of any kind. Prep completion
is available in the app and through `POST /api/meals/prep` (see the REST API).

For meal kits, `servings` is the number of servings per box (an integer from 1 to 100), or
`null` when unknown. `POST /api/meal-kits`, `PATCH /api/meal-kits/{id}` and
`add_ready_item` accept it; PATCH with `null` clears it. Recipe import accepts
`kit.servings` alongside `kit.quantity`; omitting it on reimport preserves the known size.
Ready-item and recipe-kit reads return `servings`, and backups preserve it.
Cooked meals use enough whole boxes to cover the meal's servings, spilling into arrived
boxes of the same recipe if needed. If either size is unknown, one unit is used as before.

### Imported meal kits

`list_meal_kits` reads on-hand boxes oldest first, with recipe, provider, arrived and cook-by
dates, quantity and units left. A `receivedOn` after the family's today is a box that hasn't
arrived yet (imports record the delivery day). `import_recipe` accepts optional
`kit: { receivedOn: 'YYYY-MM-DD', quantity?: 1–20, servings?: integer 1–100, provider?: string }`; quantity defaults to 1
and provider to `source`. Reimporting a recipe/provider/arrived-date updates that box's quantity.
Recipe reads include `kits` with units left. `mark_meal_kit_done` takes `{ id, count? }` and
marks units used or tossed; leaving out count marks all remaining units done. It requires
full parent access, as imports do; wall and child devices cannot perform these writes.

Cook-by follows **Cook meal kits within** (`mealKitDays`, 1–14, default 7), available in
`get_household.settings`. A parent changes it in Settings or through `PATCH /api/settings`;
there is no general settings-write MCP tool. Marking a linked meal Cooked (`update_meal`,
status `prepared`) uses its chosen item first, otherwise the oldest arrived food of its recipe;
undoing it returns the unit. Past
cook-by boxes stay on hand until used or marked done. Weekly planning suggests main-dish
kits oldest first and allows kit choices only within their arrived/cook-by dates.

Weekly-plan meal entries include `status` (`planned` or `prepared`) so kit availability can
reserve planned units without counting units already used by cooking a second time.

## Pet family members

`get_household` includes member kind, pet type and grown-up caregiver IDs. `add_member` accepts `kind`, `petType` and `caregiverIds` for a pet. `create_chore` and `update_chore` accept `petIds` alongside human assignments; Upkeep tools accept the same subject list. `get_pet_care {pet, date?}` reads nonmedical tasks and completion credit for a pet by name or ID. One shared task retains one completion identity across pet views. Pets cannot act as people, receive points or rewards, or own devices. Medicines/refills continue to require the family's explicit connected-app health permission and never appear in the general care tool.

REST clients, including the Watch, can retry list-item creation with an optional client-made UUID
in `POST /api/lists/{id}/items`; see [the REST retry contract](rest-api.md#retrying-a-list-item-add).
This does not change MCP tool arguments or authorize access beyond the caller's current permissions.
