# Privacy & what's encrypted

Kinwall runs on your server or your Cloudflare account. The code includes no analytics or tracking, and your family's data goes nowhere except the calendar providers you connect.

Kinwall sends no data to AI services and doesn't train any models. Its [MCP server](../integrations/mcp.md) and [REST API](../integrations/rest-api.md) are a standard, user-authorized API: an app gets in only when you approve it on the consent screen or give it a key, and it sees only what that access allows. Disconnect it any time under **Settings → Access → Connected apps**.

## Encrypted at rest (AES-256-GCM)

These are encrypted with `ENCRYPTION_KEY`, using the row ID as additional data so a blob can't be moved to another row:

* Calendar account credentials: Google/Microsoft refresh tokens and CalDAV passwords.
* The [Google Photos](../using/photos.md#google-photos) sign-in (its tokens, and the one-time code while connecting).
* Calendar configs, including **ICS feed URLs** (they often contain a secret token).
* Webhook secrets.
* Web Push subscription keys, and the VAPID private key.
* Google/Microsoft client secrets entered in the UI.
* The admin key handed to a display during pairing (short-lived).

None of these is ever returned by the API. Error messages have secrets redacted.

### Health entries

[Health](../using/trackers.md#health-) entries are always encrypted at rest, on every host, with no setting to turn it off. Each entry's **title** and **fields** (type, time, provider, notes, height, weight, temperature, follow-up and its calendar event link) are encrypted with `ENCRYPTION_KEY`, bound to the entry and the column, and stored as `enc:v1:…`. The database, its backups and anyone reading them see only ciphertext. The app and the API show them to the people allowed to see them, exactly as before.

What stays readable in the database, so the list can be filtered and sorted: the entry's ID, that it's a health entry, whose it is (the member, or a removed member's name), its date, and when it was created and changed.

* Entries saved before encryption was added are encrypted after the update, when the server answers its first request. Nothing to do.
* Without an `ENCRYPTION_KEY`, the server refuses to save health entries rather than store them in plain form. Docker and the Home Assistant add-on always have one (see [Configuration](../self-hosting/configuration.md)).
* Health request and response bodies are never written to the server logs.
* Webhooks get only that a health entry changed (its ID and kind), never what's in it.
* Connected apps (MCP, and a connected app's sign-in on the REST API) can't see or change health entries until a parent turns on **Let connected apps see health entries** in **Settings → Access → Connected apps**. It's off by default. See [MCP server](../integrations/mcp.md#health-entries).
* The [export](export-import.md) is your own backup, so it holds health entries in plain form. Importing it encrypts them again.
* Changing `ENCRYPTION_KEY` isn't supported yet: with a new key, existing health entries (like calendar logins) can't be read. Keep the key with your backups.

### Check-in questions

[check-in questions](../using/snapshot.md#check-in-questions) answers about **sleep** and **feelings**, and each person's own feelings added with **Other…** (they might name something medical), are health data and get the same treatment as health entries: encrypted with `ENCRYPTION_KEY` (bound to the person, the day and the column), refused without a key, never in the server logs. The **goal** is family content, stored in plain form like a note.

* **Who sees the answers:** the person's own device and parents' devices. A shared wall screen can take answers but shows only that they answered. Another person's device sees only that they answered.
* **Webhooks** get `tempcheck.changed` with the person and the day, never the answers.
* **Connected apps** get the goal and whether they answered, but not sleep or feelings (or their own feelings list) until a parent turns on **Let connected apps see health entries**. There's no MCP tool for Temp check.
* The snapshot, profiles and push notifications never include sleep or feelings.
* The [export](export-import.md) holds them in plain form (it's your backup); importing encrypts them again.

The **evening goal check** answer and its notes (what helped, what got in the way, next time) get the same treatment as sleep and feelings. The push and the bell's feed say "Did you finish your goal? 🎯" with the goal (family content), never the answer. With **Keep answers in the journal** off, only Yes, Partly or Not today is stored. After midnight, [last night's check-in](../using/snapshot.md#last-nights-check-in) keeps the same rules; its morning push says only "Last night's check-in is still open", and a skip or a sent reminder is kept as a one-way hash (not who or which day).

### Journal

A person's [journal](../using/journal.md) entries (the words and the mood) are encrypted like health entries: bound to the entry and the column, refused without a key, never in the server logs. Who wrote them and which day stay plain so the journal can list them.

* **Who can open it:** the person's own device and parents' devices. Never a shared wall screen or another person's device.
* **Private journals:** a grown-up's journal is private by default, and a kid's can be when a parent allows it (see [Private journals](../using/journal.md#private-journals)). A private entry's words, and that day's goal check notes, open only on a device that belongs to that person. Everyone else, parents included, sees the mood and that there's an entry.
* **Webhooks** get `journal.changed` with the person, the day and the entry ID, never the words.
* **Connected apps** get nothing from the journal until a parent turns on **Let connected apps see health entries**. Even then, never a private entry's words or notes. There's no MCP tool for it.
* The [export](export-import.md) holds entries in plain form, except private ones: their words and goal check notes are left out for everyone, the mood and day stay. Importing encrypts them again, and never overwrites a private entry that's already there.

#### What a private journal protects

A private journal is an access rule in Kinwall, not a lock only you hold a key to.

It keeps your words from:

* the rest of the family: brothers, sisters and the other parent, on their own phones and computers;
* parent devices that don't belong to you, wall screens, and any device that belongs to no one;
* Connected apps, whatever their settings;
* the export and anything restored from one;
* someone who has a copy of the database or a backup but not the encryption key.

It doesn't keep your words from:

* **whoever runs the server.** On a self-hosted Kinwall, anyone with `ENCRYPTION_KEY` and the database can decrypt every entry. On hosted Kinwall, the operator holds the key the family's key is made from.
* **a parent who sets things up to read it.** Full access can say a phone is yours. Kinwall doesn't prevent that, but once you have a private entry or a full-access device of your own, only you can mark yourself as a kid. Every change of whose device something is, or of who is a grown-up, goes into [Security activity](../using/sign-in-and-security.md#security-activity), which can't be cleared or flooded out, and a 🔒 note on your own devices that the device in question can't remove, so it can't happen quietly.
* **someone holding your unlocked device.**

Moods, sleep, feelings, whether you answered and goal check outcomes are still seen by parents: that's what keeps Insights and the energy battery working.

### Insights

[Insights](../using/insights.md) are built from check-in answers, goal checks and journal moods, so they're treated like the journal:

* **Computed on request, never stored.** Nothing new is saved, so there's nothing extra to encrypt, back up or delete: the server opens the encrypted answers, works out the charts and sentences for that one request and forgets them. Journal **words are never read**, only how many entries there were and their mood emoji.
* **Who can open them:** the person's own device and parents' devices (for kids, parents can see them too). Never a shared wall screen (403, and it shows no link) or another person's device.
* **Connected apps** get nothing (403) until a parent turns on **Let connected apps see health entries**. There's no MCP tool for Insights. Everything is plain arithmetic on the server: no AI writes or reads the insights.
* Never in the server logs, webhooks, the snapshot, profiles or push text. The [export](export-import.md) doesn't include them: they're worked out from data it already has.

### Energy battery

The [energy battery](../using/battery.md) is worked out from sleep and feelings, so it's treated like Insights:

* **Computed on request, never stored.** The only new things saved are the person's on/off setting, for the heads-up push a one-way hash that says a push was handled (not who it was for or which day), and their evening **How drained do you feel?** answers. Those are health data: encrypted with `ENCRYPTION_KEY` like sleep and feelings (bound to the person, the day and the column), refused without a key, and never in the server logs, webhooks or push text. The adjustment they make is worked out each time, never stored.
* **Who can see it:** the person's own device and parents' devices. Never a shared wall screen, the Board, a profile or another person's device.
* **Connected apps** get nothing (403; the refill MCP tools are refused too) until a parent turns on **Let connected apps see health entries**.
* **Push text** comes from the calendar and chores only ("Tomorrow looks full: 5 events and a late evening…"), never sleep or feelings, and goes only to the person's own devices. It isn't added to the family's notification feed.
* Never in the server logs, webhooks, the snapshot or the export. The drained answers are in a parent's [export](export-import.md) with the rest of the check-in answers.

### Medications

[Medication reminders](../using/medications.md) are off until a parent turns them on. A medicine's name, dose, times, weekdays, end (a last day or a number of doses) and how late it can be taken, and each day's log of doses marked taken, skipped or snoozed (when, and on which device), are encrypted like health entries: bound to the row, refused without a key, never in the server logs. Only who the medicine is for and which day a log is for stay plain (the log row's "updated" column holds the day, never the time). For a **When I start my day** medicine, when that person's day started is kept too, since it's when the dose is due; it says when someone woke up, so it's sealed inside that day's log with the rest, kept only on days such a dose is scheduled and only until its latest time, and deleted with the medicine. Reminder bookkeeping stores a one-way hash, not the medicine or the time. The bell's feed notes about medicines (**Time for Maya's medicine**, **Maya's 8:00 AM medicine hasn't been marked yet**) are encrypted too, with their exact time: only that it's a medicine note, which day, and who it's about stay plain, kept 90 days like the rest of the feed. Notes saved before this was added are encrypted after the update, when the server answers its first request; without a key no medicine note is saved at all, and the other reminders still go out. [Refill](../using/medications.md#refills) details are encrypted the same way: each medicine's contact to ask (a contact's id; the contact itself, like the doctor's office with its phone menu, is an ordinary [contact](#contacts) and stays plain, with nothing about who takes what) and pharmacy (a contact's id or a typed name), date of birth, callback number, reminder day and open refill to-do. Nothing about conditions or diagnoses is asked or kept.

* **Who sees what:** parent devices see everyone's medicines and history and are the only ones that add, change or delete them. A person's own device sees and marks their own (a kid's too). A shared wall screen shows **Take now** cards for whoever is due, as "Meds" unless the family turns on **Show medicine names on shared screens**, and can mark them; it never shows the list or history. Other people's devices see nothing about someone else's medicines, in the app or in the bell's feed. A refill to-do in the bell names the medicine, so it shows only on parent devices and that person's own devices, never on a wall, even with names on. A pet's medicines and their bell notes are on parent devices only, not a caregiver's everyday device.
* **Push text** is generic ("Time for Maya's medicine", "Still time for Maya's medicine (until 8 PM)"; for parents, "Maya's 8:00 AM medicine hasn't been marked yet") unless that device turns on **Show medicine names in notifications on this device**. Push text passes through Apple or Google and shows on lock screens.
* **Webhooks and Home Assistant** get no medication events at all.
* **Connected apps** get nothing (403; the refill MCP tools are refused too) until a parent turns on **Let connected apps see health entries**. They can't turn medications on or change its settings either.
* **Snapshots, profiles and share links** never include medicines. A profile only links to the medicines page, on the person's own device and parents' devices.
* The [export](export-import.md) holds medicines and their log in plain form (it's your backup); importing encrypts them again. **Delete all medication data** (Trackers → Health → Medicines → Medicine privacy and settings) removes every medicine, its log and its notifications. Deleting one medicine removes its log.

## Stored as one-way hashes (SHA-256)

* API keys, passkey sessions and OAuth access/refresh tokens. Keys are shown once.
* Recovery codes.
* The setup code, and display pairing poll tokens.

The [night PIN](../using/night.md#pin-to-wake) is stored as a salted PBKDF2-SHA256 hash (100,000 rounds). The PIN and its hash never go to any device, webhook or connected app, and never into the server logs or the export. A PIN is only 4 to 8 digits, so the hash alone wouldn't stop someone with a copy of the database from working it out; it's there to keep kids from waking the wall, not to guard secrets.

## Stored in plain form

Your family's content: member names, events, chores, lists, settings, [trackers](../using/trackers.md) (reading and memories; health entries are encrypted, above) and [photos](../using/photos.md) (stored in the database itself, never sent anywhere else). On Docker that's in `kinwall.sqlite`, and on Workers it's in D1. Protect the host or account accordingly.

### Newscast

[Newscast](../using/newscast.md) is built from your family's content each time it's opened, so nothing in it is a second copy, and a change (a deleted photo, someone left out) shows at once. Only announcements and reactions are stored, in plain form, for 30 days.

* **What it shows:** approved chores (one line per person per day, grown-ups too), rewards marked given, family photos and Paint drawings, finished books, memories' headlines (never their words), birthdays, and announcements, with who reacted.
* **What it never shows:** the Health tracker, medications, journals (private or not), check-in answers and goals, goal checks, the energy battery, check-ins, Insights, Security activity, notifications, chores waiting for an OK or sent back, reward requests and declines, points and balances. Newscast doesn't read any of them, and a test checks that none of them appear on any device.
* **Who sees what:** grown-ups-only announcements only on parents' and grown-ups' own devices, never kids' devices or wall screens. A post a parent removed shows as a note only to its author and parents. A parent can leave a person out of Newscast entirely.
* **Webhooks** get `newscast.posted` for announcements to everyone, never for grown-ups-only ones. Connected apps read it with `list_newscast` and can't post.

### Contacts

[Contacts](../using/contacts.md) hold other people's details: babysitters, grandparents, the pediatrician, a neighbor's phone and address. They're stored in plain form like the rest of your family's content (not encrypted like health entries), so the same care for the host applies. Who sees them:

* Parent devices see every contact. Members' own devices and shared wall screens see only what each contact's **Who can see it** setting allows. A wall screen sees only contacts marked **Show on wall**, and only their phone numbers or address when those wall switches are on. Device keys never get a contact's notes.
* Connected apps (MCP) read contacts with their own access: one with full access sees every contact, like a parent device. One with everyday access sees what its owner's own device would, or what a wall screen sees when it has no owner.
* Webhooks get only that a contact changed (its ID and what happened), never its details.
* The [export](export-import.md) includes every contact. An imported vCard file isn't kept: the server reads it, you review the contacts, and only the ones you import are saved.

## Leaving your server

Fonts aren't on this list: every typeface is bundled with Kinwall and served by your server, so screens make no third-party font requests.

| Goes to | When |
|---|---|
| Google / Microsoft / your CalDAV server | Syncing and writing connected calendars. The calendar sign-in asks only for calendar scopes. |
| Google Photos | Only once a parent [connects Google Photos](../using/photos.md#google-photos): the **server** lists the picked photos (about hourly while a screen shows them) and fetches each picture to pass it to the screen. See [below](#google-photos). |
| ICS feed hosts | Fetching subscribed feeds. |
| Browser push services (Apple, Google, Mozilla) | Notification payloads, encrypted end to end with the device's keys (RFC 8291). |
| Phone app notifications (`push.kinwall.family`, Apple, Google) | Only for a phone or tablet with notifications on in the Kinwall app: the **server** sends each notification, and any Live Activity on an iPhone, through Kinwall's [push gateway](../self-hosting/configuration.md#push-gateway), which passes it to Apple or Google. The title and text are encrypted on the way but **not end to end**, so the gateway and Apple or Google can read them. The gateway doesn't store or log that text; it keeps the device's push address (encrypted) and your server's address. A server set up with its own Apple or Google push keys sends straight to them, without the gateway. Medicine names stay out unless you turn them on for that device. |
| To-do apps: Todoist (`api.todoist.com`), Google Tasks (`tasks.googleapis.com`), Microsoft To Do (`graph.microsoft.com`) | Only once a parent [connects one](../using/todo-apps.md) and picks a list to sync: the **server** sends that list's items (title, notes, due date, priority where the app has one, steps, and whether they're done) and reads changes back about every two minutes. Who an item is for, its linked event and its discussion stay in Kinwall. |
| Your webhook URLs | Change events you subscribed to. |
| [Open-Meteo](https://open-meteo.com) (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) | Only if a weather location is set: the **server** fetches the forecast for its coordinates (at most hourly) and looks up place names you search for in Settings → General. Your device's address is not sent; no account or key is used. |
| [Wikipedia](https://www.wikipedia.org) (`api.wikimedia.org`) / [Open Trivia DB](https://opentdb.com) | Only if the family turns on **On this day** or **Trivia question** under [Quotes & facts](../settings/general.md#quotes--facts): the **server** fetches each once a day. Nothing about your family is sent, and screens never contact them. |
| [Open Library](https://openlibrary.org) (`openlibrary.org`, `covers.openlibrary.org`) | When a book is looked up: someone uses **Look up a book** in the [Reading tracker](../using/trackers.md), scans or shares a book, or a book is added to the [library](../using/trackers.md#library) with little detail (Kinwall then looks it up on its own, right after it's added). The **server** sends the typed words, the ISBN, or the book's title and author, and fetches the results' cover pictures. Nothing else about your family is sent, and screens never contact Open Library. Search responses and descriptions are cached briefly on the server; hosted families share this public book metadata cache. The server also identifies Kinwall with support@kinwall.family as its contact email, unless the server operator overrides it. |
| Recipe and restaurant websites | Only the page a parent asks for: **Import from a link**, **Fill in from website**, a restaurant import, or a link shared to Kinwall ([Add to Kinwall from your phone](../using/share-to-kinwall.md)). The **server** fetches that one public page (and its recipe photo or card PDF when it has one), so the site sees your server's address and the link, nothing else. Screens never contact it. |
| Activity catalog (`app.kinwall.family`) and GitHub | When a parent opens **Get more activities** or installs one: the **server** fetches the reviewed list of [activity plugins](../using/activities.md#activities-from-others) (at most hourly). Installing or updating an activity downloads its package from the plugin's GitHub releases. Only your server's address is sent. |
| Book cover hosts | A reading entry's **Cover link** (from a lookup, an app or automation, or typed in): the **server** fetches that picture for screens that show the book, so only your server's address reaches that site. |
| [Open Food Facts](https://world.openfoodfacts.org) (`world.openfoodfacts.org`), and its sister databases (`world.openproductsfacts.org`, `world.openbeautyfacts.org`, `world.openpetfoodfacts.org`) | Only when someone scans a barcode into a shopping list that the family's catalog doesn't know: the **server** sends just the barcode, to Open Food Facts first and to the other three only when it has no match. A barcode saved to the catalog isn't looked up again. |
| [The Metropolitan Museum of Art](https://metmuseum.github.io/) / [Lorem Picsum](https://picsum.photos) | Only if a display's [Night screen slideshow](../using/night.md#screensaver) is set to Art or Nature, or it shows the calendar's [Board view](../using/calendar.md#board-view) (nature photos when no screensaver sources are chosen and the family has no photos): that display fetches pictures directly (its IP address, nothing else). Off by default. |

### Google Photos

[Google Photos](../using/photos.md#google-photos) is off until a parent connects it, with its own Google permission (`photosambient.mediaitems`: see the photos picked for a device, plus `openid email profile`: the account's name and email, to show which account is connected). Connecting Google Calendar never asks for it, and connecting Photos never touches Calendar: even when both use the same Google app, Photos is its own consent and its own sign-in, stored apart from calendar accounts.

* **What Google sees:** that your Kinwall server is showing the albums you picked on a device named after your family ("Our Family Kinwall"), and your server's address when it asks for the list and the pictures. Displays never contact Google for photos; the pictures pass through your server. Nothing else about your family is sent.
* **What Kinwall stores:** the sign-in, encrypted like calendar credentials, in its own record apart from calendar accounts; Google's ID for the family's Photos device and its album page link; the Google account's name and email (shown to parents in Settings; a wall screen shows only an initial); and for each picked photo only its Google ID, the date it was taken, its size and when it was last shown, plus Google's temporary link to it, which stops working within an hour. **Never the pictures:** each one goes straight from Google to the screen, is marked not to be cached, and isn't kept on the server. None of it is in the [export](export-import.md).
* **Who can use it:** parent devices connect, change albums and disconnect. Wall screens and kids' devices can only show the pictures.
* **Disconnect** (in the family's Night settings) deletes the Photos device in your Google account, cancels the permission and deletes everything above. You can also remove Kinwall under your Google Account's **Security → Third-party apps & services**; screens then stop showing Google Photos and parents see **Reconnect Google Photos**.
* Tokens and codes are never logged or returned by the API.

## Shared recipe links

A parent can [share a recipe](../using/meals.md#sharing-a-recipe) with a link (`/r/` and the recipe's name, or a random code). A new link is family-only: it opens the recipe only for someone signed in to your family's Kinwall, and everyone else gets the same sign-in page as for a link that doesn't exist. A family-only link sent in a message also carries a random preview code, so the message shows the recipe's name and photo, and nothing more; without the code, the page says nothing about the recipe. Pages and photos opened with a preview code are never stored by browsers or caches, and the code is never in the page's canonical address or sent to other sites (no referrer). Whether you're in the family is checked by the page in your browser, with the key already saved there, so the page itself is the same for everyone.

With **Anyone with the link can see it** on, anyone with the link sees that recipe only: its name, photo, description, servings, times, ingredients, steps (and their photos) and source link. The page never includes your family's name, members, ratings, planned meals, meal notes or the recipe's preparation notes, and it asks search engines not to list it. Photos on the page are fetched through your Kinwall, so viewers don't contact the photo's original site; the recipe data in the page (for importing it elsewhere) does name the original photo addresses. That data comes twice: as standard schema.org Recipe data for any app, and as a Kinwall copy (a `kinwall-recipe` block) so another Kinwall imports it exactly. Both hold the same recipe fields the page shows, with each ingredient's and step's details; neither has preparation notes, ratings, members, meals, the link's token or your Kinwall's own ids and dates. When you paste the link into a message, the app (iMessage, Discord, Slack and others) fetches the page to show a preview card with the recipe's name, description and photo.

The link's random token and preview code (192 bits each) are stored in plain form so the same link can be shown again; they aren't in the data export, and neither are the names links have used. A readable link can be guessed by someone who knows the recipe's name, which is why the **Hard-to-guess link** is there for public links. Turning **Anyone with the link can see it** off ends access for everyone outside the family at once; deleting the recipe ends every link.

## In the browser

Kinwall runs with a strict Content-Security-Policy. Event text from external calendars is shown as plain text, never as HTML. The service worker caches nothing. Each device stores its key and its own preferences (appearance overrides, navigation position, category filter, leaderboard period) in local storage.

See also [Sign-in & security](../using/sign-in-and-security.md).
