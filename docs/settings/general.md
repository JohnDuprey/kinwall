# Settings → General

Below **Search all settings**, tap a card name to jump to its heading. Swipe across the names on a phone. The shortcuts disappear while you search.

Parent devices see both groups of cards below. Wall screens and kids' devices see only **Only on this device**: the family settings are for parents, so a device can't change the family name, timezone, weather, quote sources, appearance or night (it can still pick its own look under **Appearance on this device**, and add a new color scheme there, which is saved to the family's list).

* **For the whole family**: saved on the server, so every screen and phone in the household uses them.
* **Only on this device**: saved in this browser, so other devices aren't affected. See [This device](this-display.md).

Each card with several settings is folded to its title and a row of chips, one per setting, in the same style as the cards that open a sheet with **Change** (Household, for example, shows 🌐 English · 💲 USD · 🕒 New York · 📅 Week starts Sunday · Clock: Automatic · 🔔 Reminder: 30 minutes); tap the title to open it. A card with a single control stays as it is. A card you open stays open on that device. **Search all settings** at the top of every tab finds settings by name, description or card (or a common word for one, like **theme** or **dark mode** for Appearance), ignoring case and accents, on every tab: General, Family, Calendars and Access. The matches show under their tab's name, with their cards open; Escape or ✕ clears it, and tapping a tab ends the search and shows that tab. It searches only what that device can see (a wall screen has no Calendars or Access tab), and settings kept inside a sheet are found by the card's name. Links into Settings (such as **Manage layouts** on the Board) open the card they point to.

The Kinwall version ("Kinwall v…") shows at the bottom.

## Language

The **Language on this device** card at the top picks the language this screen shows: **English**, **Deutsch** (German), **Français** (French) or **Español** (Spanish), each written in its own language so you can find yours. Nothing picked means **🏠 Use the family's**, the family's language from [Household](#household).

* On someone's own device (their phone, or a kid's tablet), the pick is saved in their profile, so it follows them to all their devices. A kid can change their own here.
* On a wall screen or a shared device, it's saved on that device only.

A wall stays in its language when someone taps their face on it: only the [activities](../using/activities.md) they play use their own language. The phone apps' own screens (widgets, Siri, the share sheet) follow the phone's language for now.

French and Spanish are partial translations; untranslated text falls back to English. German covers every screen. Some text the server writes (newscast lines, insights, error messages) is still English, and what your family typed (chore and event names) stays as typed. Want to help translate? See [Translations](../contributing/translations.md).

## For the whole family

### Household

| Setting | Notes |
|---|---|
| **Family name** | Shown in the header. Default "Our Family". Saves when you leave the field. |
| **Language** | The family's language: **English** (the default), **Deutsch**, **Français**, or **Español**. Wall screens and shared screens use it, and so does anyone who hasn't picked their own under [Language](#language). Dates and times follow it too (German: "Do., 8. Okt."). API: `language` `en` / `de` / `fr` / `es`. |
| **Currency** | The currency prices on [restaurant menus](../using/meals.md) show in, in the family's language's format ("$12.99", "12,99 €"). US dollars until you pick one; the list has every currency the browser knows. API: `currency`, an ISO 4217 code like `USD` or `EUR`. |
| **Timezone** | The household timezone. Chores, reminders, summaries and "today" use it. If it's not set, the first device to load the app sets it from its own timezone. Every screen shows its clock in this timezone; a device can show its own instead under [Appearance on this device](this-display.md#appearance-on-this-device). Clocks change right on the minute. Tap it to choose from a list: this device's timezone and the current one come first, each row shows the time there and its UTC offset ("8:04 PM · UTC−4"), and the search finds a city or region ("New York", "America/New_York"). |
| **Week starts on** | Sunday or Monday. Applies to the Week and Month views and the weekly leaderboard. |
| **Time format** | **Automatic** (the default), **12-hour (3:40 PM)** or **24-hour (15:40)**. Every clock time in the app follows it: the Board's clock, the calendar's hour labels and events, Now / Next, meals, medicines, the night screen and leave-by times. Automatic uses each device's language and region, and a device can pick its own under [Appearance on this device](this-display.md#appearance-on-this-device). Notifications and Live Activity headlines the server writes use this setting too; on Automatic they go by the weather location's country (12-hour in the US, Canada, Australia, New Zealand, the Philippines, India, Pakistan, Bangladesh, Egypt, Saudi Arabia and Malaysia, 24-hour everywhere else) and stay 12-hour with no location. Time fields you type into (night hours, meal times) use the device's own clock style, which the browser decides. API: `timeFormat` `auto` / `12` / `24`. |
| **Default reminder** | *Only on a parent's device.* The reminder used for events that have none of their own: None, 5, 10, 15, 30 minutes, 1 hour or 1 day. Default 30 minutes. |

### Weather

| Setting | Notes |
|---|---|
| **Weather location** | A town or city for the forecast in [snapshots](../using/snapshot.md). **Set** / **Change** searches by name; **Remove** turns weather off. The Kinwall server does the lookup and the forecast fetch ([Open-Meteo](https://open-meteo.com), cached for an hour), not this device. API: `location` `{ name, lat, lon, countryCode? }` or `null`. |
| **Temperature** | °F or °C, shown once a location is set. Defaults to °F for a US location (or a US timezone), °C elsewhere. API: `temperatureUnit` `fahrenheit` / `celsius`. |

### Quotes & facts

What the Board's quote card shows. The row shows what's on; **Change** opens a sheet with the choices. The card takes turns through every source that's on, changing every half hour, and every screen on the family's choice shows the same one. Turn everything off to hide the card. A screen can show its own picks, or several cards, instead: see [This screen → Board quotes & facts](this-display.md#this-screen). API: `tidbits` (see below).

| Source | Notes |
|---|---|
| **Quotes** | Built in: authors, scientists and storytellers. On by default. |
| **Fun facts** | Built in, for all ages. On by default. Pick categories: Animals, Space, Earth & science, Human body, Plants & food, Words, or **All**. |
| **Neurodivergent-friendly tips** | Built in: small, practical ideas that help neurodivergent kids and grown-ups, and everyone else too. Off by default. Pick categories: Routines, Focus, Getting organized, Feelings, Sensory, Communication, or **All**. Shows as **🌱 Try this**. |
| **On this day** | From [Wikipedia](https://www.wikipedia.org)'s "On this day" (CC BY-SA): today's **holidays & observances**, **birthdays**, and **history**. Holidays and birthdays are on by default when you turn this on. History leaves out wars, disasters and crimes, but it's the least kid-proof of the three. Saints' feast days are left out. **Birthdays of people born** limits birthdays to people born since 1800, 1900 (the default), 1950, 1970 or 1990, or any time. Shows "From Wikipedia" on the card. |
| **Trivia question** | From [Open Trivia DB](https://opentdb.com): a multiple-choice question in one of the categories you pick (Animals, Science & nature, Geography and General knowledge by default; one category a day, taking turns), at any mix of **Easy**, **Medium** and **Hard** (Easy by default). Tap a choice to guess: the card says whether it's right and highlights the answer, and **Try again** resets it for the next person. |
| **Our memories** | Your family's own [On this day](../using/newscast.md#on-this-day): memories, family photos, drawings and finished books from this day in earlier years, with a picture when there is one ("🕰️ 1 year ago today · Leo added a memory “First day of kindergarten”"). It follows Newscast's rules: a memory's headline, never what it says, and nobody left out of Newscast. Nothing leaves your server. On a day with nothing from earlier years, the built-in quotes and facts fill in. |

On this day and trivia are off until you turn them on. Your Kinwall server fetches each once a day (they're kept with the weather cache) and screens never contact Wikipedia or Open Trivia DB themselves. Nothing about your family is sent. If they can't be reached, the built-in quotes and facts fill in.

API: `tidbits` `{ sources, factCategories, tipCategories, onThisDay, birthsAfter, triviaCategories, triviaDifficulties }` in `GET` / `PATCH /api/settings`, where `sources` is any of `quotes`, `facts`, `tips`, `onthisday`, `trivia`, `ours` (`[]` hides the card), `factCategories` any of `animals`, `space`, `science`, `body`, `plants`, `words` (`[]` = all), `tipCategories` any of `routines`, `focus`, `organizing`, `feelings`, `sensory`, `communication` (`[]` = all), `onThisDay` any of `holidays`, `births`, `events`, `birthsAfter` a year or `null` for any, `triviaCategories` [Open Trivia DB category ids](https://opentdb.com/api_category.php), and `triviaDifficulties` one or more of `easy`, `medium`, `hard`. Today's online items: `GET /api/tidbits`, for the family's choice. A screen with its own picks adds them as query params, each a comma-separated list that replaces the family's value for that field: `sources`, `onThisDay`, `birthsAfter` (a year or `any`), `triviaCategories` and `triviaDifficulties`, for example `GET /api/tidbits?sources=trivia&triviaCategories=17,27&triviaDifficulties=easy`. An unknown value is a `400`. Each source is still fetched at most once a day per choice. With `ours`, the answer's `ours` lists the family's own On this day, read fresh each time (the same items as `GET /api/on-this-day`).

### Board presets

Board layouts for the family: which cards, in which columns, how tall and how big their text is. Every screen can pick one under [This screen → Board layout](this-display.md#this-screen) or Home's **Layout and filter** sheet, next to the built-in **Kids**, **Kitchen**, **Parents** and **Simple**. **Add a preset** opens the [layout editor](../using/calendar.md#board-layouts) with a name; **Edit** changes one, and **Delete this preset** is at the bottom of its editor. Screens using a deleted preset go back to the family wall layout. Up to 10, on parent devices only.

API: `boardPresets` in `GET` / `PATCH /api/settings`, the whole list, each `{ id, name, layout }` with `id` `p_` and up to 40 lowercase letters, digits, `_` or `-`, `name` 1 to 40 characters, and `layout` `{ tiles, columns }`: `tiles` a boolean (the count tiles across the top) and `columns` 1 to 4 lists of up to 6 cards, each `{ id, size, density, listId? }`. `id` is `clock`, `today`, `meals`, `photo`, `coming`, `due`, `chores`, `tidbit`, `tidbit2`, `tidbit3` or `checklist` (each once), `size` `s`, `m` or `l`, and `density` `big`, `normal` or `small`. `listId` is the list the `checklist` card ([Get stuff done](../using/calendar.md#board-layouts)) shows; left out, it shows the first reusable list. A display key gets 403.

### Features

*Only on a parent's device.* The card shows how many are on ("All 20 on", or "18 of 20 on" with the ones that are off); tap **Change** under **Features** for the switches, in two groups:

* **Everyday**, the small things used daily: Chores & points, Lists, Notes, Family messages, Family announcements, Inbox, Family polls, and Check-ins & journal.
* **Nooks**, areas of their own with several parts inside: Meals, Outings, Trackers (Reading, Library and Memories), Health, Activities (Paint, Photos), Contacts, Home upkeep, School, Trips and Newscast. "Nooks" is only a heading, here and in the phone's **More** list; each tab keeps its own name.

Turn off what your family doesn't use. It's hidden on every screen and phone; nothing is deleted, and turning it back on brings everything back as it was. Every feature is on by default except School and Trips; the setup wizard's **What do you want Kinwall for?** step lets a new family pick them first.

| Switch | When it's off |
|---|---|
| **Chores & points** | No **Chores** tab, no chores card on the Board, no chores or points in a member's day and the family sheet, no **Chores** card under Settings → Family, no **Chore reminder** notification setting, and no **Rewards** or **Sticker book** (they spend chore points). The daily summary leaves chores out, the chore reminder isn't sent, and [daily check-ins](../using/snapshot.md#check-in-points) earn no points. The leaderboard, sticker shop and rewards keep their own switches under **Settings → Family → Chores**. |
| **Lists** | No **Lists** tab, no **Due soon** card or list counts on the Board, no **Checklist** in the chore editor, no to-dos in a member's day or week, no **Tasks** in an event's detail sheet, and no **List updates** notification setting. "List updated" notifications stop, and the daily summary leaves list items out. |
| **Contacts** | No **Contacts** tab. Contacts stay saved, and the contacts API keeps answering. |
| **Paint** | No **Paint** in Activities. A display whose night screen shows **Drawings** shows nature pictures instead. |
| **Photos** | No **Photos** in Activities, and no family photos in Newscast or on memories. The Board's picture card stays, with Google Photos (if it's connected) or nature pictures, and a display whose night screen shows **Family photos** shows nature pictures instead. |
| **Notes** | No notes on events and no **Discussion** on list items, and no note counts (💬) on events or list items. A list item's own **Notes** field still shows. |
| **Meals** | No **Meals** tab (so no recipes, restaurant binder or order nights) and no **Today's meals** card on the Board, no meals in a member's day, and the daily summary leaves meals out. |
| **Trackers: Reading** | No **Reading** or **Library** in Trackers and no reading line in a member's day. |
| **Trackers: Memories** | No **Memories** in Trackers. |
| **[Health](../using/health.md)** | Hides Health from grown-ups’ menus and turns off [medication reminders](../using/medications.md). Health is always hidden on wall screens and kids’ devices. |
| **Medication reminders** (under Health, off by default) | Medicines in Health, their reminders and Take now cards. Turning it on first shows what Kinwall keeps and who sees it. Off hides them everywhere; what's saved is kept. |
| **Newscast** | No **Board | Newscast** switch on Home (a screen locked to Newscast shows the Board), and `/api/newscast` answers 404. Posts and reactions are kept until they're 30 days old. See [Newscast](../using/newscast.md). With Newscast on, **Question of the day** and **Family trivia** (both on) turn off the [daily question](../using/newscast.md#question-of-the-day) and the trivia about your family's week (`questionOfTheDay`, `familyTrivia` in `GET` / `PATCH /api/settings`). |
| **Family polls** | No poll card on the Board, no **🗳 Polls** button on Home, no polls in the Meals planner, and no poll notifications (earlier ones leave the bell). `/api/polls` and its routes answer 404, so the MCP poll tools answer that polls are off. Polls are kept. See [Family polls](../using/polls.md). |
| **Outings** | No **Outings** tab, no **🎟 Outings** button on Home, and no **From Outings** link on events. `/api/outings` and its routes answer 404, so the MCP outing tools answer that outings are off. Outings, places and their categories are kept. See [Outings](../using/outings.md). |
| **Home upkeep** | No **Upkeep** tab, no upkeep jobs in Due soon on the Board, no upkeep reminders, kids' upkeep chores or supplies on the shopping list. `/api/upkeep` and its routes answer 404, so the MCP upkeep tools answer that it's turned off. Nothing is deleted. See [Home upkeep](../using/upkeep.md). |
| **Trips** | Off until you turn it on. Off: no **Trips** tab, no trip line in the Board's Today at a glance, and trip stay votes leave the Board, the bell and the Polls list. `/api/trips` and its routes answer 404, so the MCP trip tools answer that Trips is off. Nothing is deleted. [Away days](../using/away.md), including ones made from a trip, keep working. See [Trips](../using/trips.md). |
| **School** | Off until you turn it on. Off: no **School** tab, and schoolwork (lessons, homework and tests made in School) leaves Chores, the Board, reminders and routine mode and can't be ticked. `/api/school` and its routes answer 404, so the MCP school tools answer that it's turned off. Nothing is deleted: turning it back on brings it all back. See [School](../using/school.md). |
| **Check-ins & journal** | No [check-in questions](../using/snapshot.md#check-in-questions), evening goal check, [energy battery](../using/battery.md), [journal](../using/journal.md) or [Insights](../using/insights.md): no **Journal** in the menu, no journal or insights cards on profiles, no check-in settings in Settings → Family, no goals on the Board or calendar, and no check-in, goal or battery notifications. [Daily check-ins](../using/snapshot.md#check-in-points) earn no points. Answers, journals and settings are kept, and their API keeps answering. Who gets Temp check is still set per person in **Settings → Family**. |
| **Village** | Off until you turn it on. Off: no **Village** in Settings → Family and no village part in an event's sheet; `/api/village` and its routes answer 404, and other families' servers can't reach this one. Nothing is deleted. See [Village](../using/village.md). |
| **Family messages** | No **Send a message** in the bell or in Settings → Access → Send a family message. Messages already sent stay in the bell. `POST /api/notify` (and the MCP tool `send_notification`) answers 403. |

Under **Once a year**, **Kinwall Wrapped** turns off the [year in review](../using/wrapped.md): no Board banner from December 20, no Newscast item, no links on profiles, and `/api/wrapped/{year}` answers 404. It's on by default. API: `wrappedEnabled` (boolean) in `GET` / `PATCH /api/settings`, on its own rather than in `features`.

When every activity is off (Paint, Photos, and the Sticker book, which is off when Chores or the sticker shop is) and no [added activity](../using/activities.md) is on, the **Activities** tab goes too (a chore's **Play** link still opens its activity), and the **Trackers** menu entry goes away when Reading and Memories are both off. Health has its own switch. A link to a screen that's off, such as a bookmark or an old notification, opens the calendar instead. The Board rearranges its cards so a hidden one leaves no gap.

Apart from sending messages, the API keeps answering for features that are off (like the leaderboard switch), so nothing is lost and integrations keep working. The Board and a member's day (`GET /api/board`, `GET /api/snapshot`, and the MCP tools `get_board` and `get_snapshot`) are the exception: they answer in the same shape with what's off left empty, so `chores` is `[]` while **Chores & points** is off and `items` is `[]` while **Lists** is off (and `meals` while **Meals** is off, `booksDue` while **Reading** is off).

API: `features` `{ chores, lists, contacts, paint, photos, notes, messages, trackersReading, trackersMemories, trackersHealth, meals, newscast, polls, outings, upkeep, school, trips, checkIns }` (all booleans; `school` and `trips` start `false`, the rest `true`) in `GET` / `PATCH /api/settings`. Medication reminders are `medications` and `medicationNamesOnWalls` in the same settings; `medications` reads `false` while `trackersHealth` is off, and a connected app gets 403 changing either. A `PATCH` sends the whole object (older clients may leave out the contacts, tracker, meals, newscast, polls, outings and checkIns switches; they then read as on). Display keys can't change it (403).

### Appearance

The **Appearance for the family** card sets the family's defaults: mode (Auto, following each device's system setting, until the family picks one), dark schedule (its own times, or **Same as night**), color scheme (including the family's own schemes), typeface, text size and density. See [Appearance](../using/appearance.md).

### Night

One card for the family's night: the **night hours** and what they do. The card sums it up as chips, for example "10:00 PM–6:00 AM", "Walls rest", "Reminders held" and "PIN" (or "Night hours off"); tap **Change** to set it. See [Night](../using/night.md).

* **Night hours**: **Off** or **On**, with **Night from** and **Night to** (once called quiet hours).
* **Wall screens**:
  * **Rest at night** (on by default, shown while night hours are on): wall screens (paired displays, and devices with **Use as a wall screen** on) show the Night screen during the night hours. Other devices are never affected.
  * **What they show**: **Clock only** (the default), or a slideshow of **Drawings** (each screen's own), **Family photos**, **Google Photos** (once connected), **Art (The Met)** and **Nature**, with **Change picture every**, **Brightness** and **Show clock**. **Clock position**: **Moves around** (the default, against burn-in) or a fixed spot. Also used when the Night screen is started from the moon button or Home Assistant. See [Screensaver](../using/night.md#screensaver).
  * **Google Photos**: connect it here for the whole family: **Connect Google Photos**, then **Choose albums in Google Photos** (a link, with a QR code on bigger screens), **Change albums** and **Disconnect Google Photos**. While connecting it goes to Google's sign-in (a wall screen shows **Continue to Google**, to sign in on that screen: the sign-in finishes only on the device that started it, so to use a phone, connect from Settings there), or with a TV client shows the code to enter at `google.com/device` (with a QR code on bigger screens), then "Waiting for you to choose albums…". If Google won't allow Photos with the server's Google app, it says so. If Google stops sharing, it shows **Reconnect Google Photos**. After Google's sign-in, Kinwall comes back to this sheet. See [Google Photos](../using/photos.md#google-photos).
  * **PIN to wake at night** (off by default, shown while night hours and **Rest at night** are on): **Set PIN** asks for 4 to 8 digits twice. Then a wall screen asks for it before waking during the night hours. **Change PIN** replaces it; **Remove PIN** turns it off, and is the way out of a forgotten PIN from any parent device. See [PIN to wake](../using/night.md#pin-to-wake).
* **Notifications**: **Hold reminders at night** (on by default, shown while night hours are on). The sheet lists what waits until morning (transition reminders, time cues, Live Activities, low battery alerts, the morning check-in reminder) and what always comes through (event and medicine reminders, the evening goal check, daily summaries, messages). See [Reminders at night](../using/night.md#reminders-at-night).

A family that had quiet hours before keeps **Rest at night** and **Hold reminders at night** on, so nothing changes. Dark mode stays under [Appearance](#appearance), with **Dark hours: Same as night** to use these hours.

Each screen follows this unless it picks its own under [Night screen on this device](this-display.md#night-screen-on-this-device).

API: the night hours are `quietFrom` / `quietTo`, the two effects `nightRest` and `nightHoldReminders` (booleans, `true` unless turned off), and what walls show is `nightLook` `{ sources, every, brightness, clock, clockPosition }`, all in `GET` / `PATCH /api/settings`. In `nightLook`, `sources` from `drawings`, `photos`, `google`, `art`, `nature` (each once; empty = the plain clock), `every` 2, 5, 10 or 20 (minutes), `brightness` `low` or `medium`, `clock` a boolean, `clockPosition` `center`, `top-left`, `top-right`, `bottom-left`, `bottom-right` or `null` (moves around). A `PATCH` sends the whole object. Display keys can't change it (403). It's part of the [export](../your-data/export-import.md).

## Only on this device

**This screen**, **Appearance on this device**, **Time cues**, **Night screen on this device**, **Notifications** and **Troubleshooting**. Appearance on this device, Time cues and Night screen on this device show a one-line summary; tap **Change** under one to open its settings. **Keep the screen on** and **Back to Home when idle** are under **This screen**. See [This device](this-display.md).

Chore settings (late completion credit, streak grace, leaderboard, sticker shop and sticker prices) live on the **Family** tab, on parent devices, while **Chores & points** is on. The **Check-ins** card (check-in points and each person's questions) is there too while **Check-ins & journal** is on. See [Family](family.md) and [Chores](../using/chores.md).

**Inbox** controls the quick-capture inbox at the top of a parent's screen. Turning it off hides the button and makes the inbox API and MCP tools unavailable. What's in it is kept. See [Inbox](../using/inbox.md).

**Family announcements** controls the scheduled banners at the top of the Board. Turning it off hides the banners and their management controls and makes the announcement API and MCP tools unavailable. Saved messages are kept. See [Family announcements](../using/announcements.md).
