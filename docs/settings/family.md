# Settings → Family

Chips at the top jump to each card: Members, Categories, Chores, Meals, Shopping and Outings (the ones that are on).

## Members

Everyone who shows up on the wall. When two people's colors would look alike, to someone with color blindness or at a glance, a note under the list says so: "Sam and Maya may look alike to someone with red-green color blindness." It shows both colors and a suggested one, and **Use the suggestion** (not on a wall display) changes the second person's color to it. See [Color vision](../accessibility.md#color-vision).

Each member has:

* **Name**
* **Color**: from the palette or a custom color. It colors their events, chore column and avatar. If the color would look like someone else's, a note under the swatches says so ("May look like Sam's color to someone with red-green color blindness") and offers a palette color that stands out.
* **Avatar**: an emoji from the row, any emoji, or a 1–2 letter initial. A kid can also change their own on their own device, from their [profile](../using/profiles.md#opening-a-profile).
* **Picture** (once they're added): **Add a picture** or **Change picture** puts a family photo, a drawing or a new photo in place of the emoji, cropped to a circle in a ring of their color. It's saved right away, apart from the rest of the sheet. A kid can change their own picture on their own device too, the same as their emoji; there's no separate switch for it. See [Profile pictures](../using/profiles.md#profile-pictures).
* **Who is this?** (parents only): **Kid** (the default), **Grown-up** or **Helper**. **Grown-up**: parents and other adults. A **Helper** is a nanny, sitter or housekeeper: see [Helpers](#helpers). The rest of this paragraph is about grown-ups. Their chores never wait for a parent's OK, so the sheet hides **Their chores need a parent's OK** while it's on. API: `grownUp`; setting it to `true` turns `needsApproval` off, and `needsApproval: true` is ignored for a grown-up. Existing members whose birthday has a year making them 18 or older became grown-ups when this setting arrived. Changing it for someone is logged in [Security activity](access.md#security-activity), leaves them a 🔒 note and is pushed to parents' phones, because it decides who reads their [journal](../using/journal.md#private-journals). Once a grown-up has a private journal entry or a phone or computer of their own with full access, only they can turn it off, on that device; otherwise saving shows "Alex has a private journal, so only Alex can change this, from their own phone or computer." and nothing changes. Turned off, their journal follows a kid's defaults, and what they wrote in private as a grown-up stays shut until they're a grown-up again. Connected apps (the API with an app's token, MCP) can't change it.
* **Language** (parents only): **🏠 Use the family's** (the default) or a language of their own. Kinwall uses it on their own devices and in the [activities](../using/activities.md) they play, even on the family's wall. They can change it on their own device too, under [Language](general.md#language). API: `language` `en` / `de` / `null`.
* **Birthday** (optional): a date. Turn on **I don't know the year** to keep just the month and day. It shows 🎂 in everyone's [snapshot](../using/snapshot.md) that day, with the age they turn when the year is known. API: `birthday` as `YYYY-MM-DD`, or `--MM-DD` without a year, or `null`.
* **Their chores need a parent's OK** (parents only, off by default, only shown for a kid): chores they tick on a wall screen or their own device wait for a parent to approve before the points count. A chore's own setting wins. See [Parent approval](../using/chores.md#parent-approval). API: `needsApproval`.
* **Their own devices show the whole family** (parents only; on by default for a grown-up, off for a kid or a helper, and marking someone a grown-up, a kid or a helper moves it to that default): their own paired tablet or phone app (an everyday-access device that belongs to them) shows everyone's events, chores and lists instead of only theirs, and **Show only** on that device is theirs to set. Off, it shows only their things. Either way it's still their device: chores ticked there count for them, notes are posted as them, and it does things only as them (their own chores, calendars and list items; no settings). Other people's private things, such as journals and check-ins, stay private, and notifications still follow only them. Parents' full-access phones always show everyone. It's also offered when pairing a device for them ([Paired devices](access.md#paired-devices)). API: `seesFamily`.

* **Transition reminders** (parents only, off by default): see [below](#transition-reminders).
* **Check-in questions** (parents only, off by default): daily questions at the end of their day. See [below](#check-ins).
* **Featured in Newscast** and **Can post in Newscast** (parents only, both on by default): see [below](#newscast).

* **Looks after** (helpers only): the kids they look after. See [Helpers](#helpers).

**Add member** and editing are for parents only. On a wall screen or kid's device, the list is read-only. Deleting a member ("Their chores and tags are unassigned") removes them from calendars, chores and event tags. It doesn't delete those items.

`GET /api/members` also returns each member's `pointsToday`, `pointsWeek` and `transitionReminders`.

### Helpers

A helper is someone who helps the family but isn't part of it: a nanny, a sitter or a housekeeper. Pick **Helper** under **Who is this?** when adding or editing them. Helpers come last in the member list, marked **Helper**, and last in the wall's row of faces, so a kid can tap Pat to see who picks them up today.

* **"Everyone" means the family.** An event, list, meal or reward with nobody picked is for the family, not for helpers. Once the family has a helper, the **Everyone** chips say **Family**. Pick a helper by name to include them: they have their own **Helpers** row under an event's **Who**, and can be picked for chores, list items, meals (the cook or someone eating), a school run, an away handoff or an outing.
* **Looks after**: a parent picks which kids the helper looks after. Their own phone or tablet then shows their own things plus things for those kids: an event tagged with Leo, or with Leo and Alex, shows; an untagged family event, or one only for the parents, doesn't. The same goes for chores, lists and list items, meals, school runs and the notification feed. Deleting a kid takes them off every helper's list.
* **Their own devices** start on only their things (and their kids'). **Their own devices show the whole family** still turns on everything, like a wall screen. A helper's device is always everyday access: a phone or computer with full access can't belong to a helper, and someone who already signs in with full access can't be made one (remove those sign-ins first).
* **Reminders**: a helper gets reminders for their own events, chores, school runs and messages, and for the events and school runs of the kids they look after. They aren't nagged about the kids' chores, and they don't get family-wide reminders, list updates, poll pushes or anything for grown-ups only.
* **Chores, not points**: a helper can have chores (they never wait for an OK) but isn't on the leaderboard, can't be given points and has no rewards. Anyone chores aren't theirs. On their own phone their chores come first, then the kids'. It never shows points, rewards, polls or Free time, even when it shows the whole family.
* **Grown-ups-only stays the family's**: a helper is stored as a grown-up so kid features (routines, Free time, approvals) leave them out, but grown-ups-only trips, adults-only contacts, grown-ups-only posts and reminders meant for the grown-ups stay off their devices. Household contacts (the doctor, the school) show. Health data (medicines, allergies, trackers) never shows on a helper's device.
* **Polls** are for the family: helpers don't vote, and "3 of 4 voted" counts only the family. **Ask for orders** asks only the family when nobody's picked. A new trip starts with the family going, and a helper's own phone shows only trips they're going on (all of the family's, apart from grown-ups-only ones, when it shows the whole family).

Changing who is a helper is logged in [Security activity](access.md#security-activity). Connected apps (the API with an app's token, MCP) can add a helper but can't change who is one or whom they look after. API: `helper` and `looksAfter` on [members](../integrations/rest-api.md); `helper: true` also makes them a grown-up and turns `needsApproval` off, and `looksAfter` keeps only kids in the family.

### Transition reminders

Extra heads-ups before a person's events, sent as notifications to that person's own devices. Helpful for anyone who finds switching activities hard (ADHD, autism, or just a busy kid). Turn on **Transition reminders** in their editor, then pick:

* **When**: **60 min**, **30 min**, **15 min**, **10 min**, **5 min**, or **Add…** your own (1 to 120 minutes before; up to 8 times in all). Turning it on starts at 30 minutes, plus every 5 minutes during the last 15: heads-ups at 30, 15, 10 and 5.
* **Repeat as it gets close**: also remind every 5, 10 or 15 minutes near the end, for example every 5 minutes during the last 15. Times the repeat already covers are grayed out. (A wall screen's own on-screen warnings can repeat every minute; see Time cues.)
* **Count down to leaving** (on by default): when an event has travel time, the reminders count to the time to leave instead of the start.

A meal's event always counts to the time to start prep, and only its cook gets them when it has one ("Quick one: Tuesday Tacos prep in 15 min. Wash your hands ⏲️" over "Start prep by 5:20 PM · starts 6:00 PM"; the headline uses the meal's name, and with a recipe the hint can be its first step, like "Brown the beef"; see [Meals](../using/meals.md#the-calendar)).

The headline changes from one reminder to the next, so it doesn't fade into the background, and it gets more direct as time runs out: "Leave at 3:40 PM for Soccer practice. Water bottle? 🥅", then "Psst, leave at 3:40 PM for Soccer practice. Shin guards? ⚽", then "Okay, leave now for Soccer practice! 🎒". Each one is put together from parts (an opener like "Heads up:" or the person's name, the what and when, a hint and an emoji), so there are hundreds of ways to say it, and a daily event like the school bus doesn't cycle through them in a week. The hint fits the event, from its category or title: cleats and shin guards for soccer, "Instrument packed?" for music lessons, "Backpack and lunch?" for school, "Insurance card?" for the doctor or dentist, "Gift wrapped?" for a party, and "Find your shoes" or "Grab your bag" otherwise. It's always kind (kids read these) and always says what and when. Kinwall remembers each person's last 10 headlines (which parts, never the words) and picks one that isn't among them, with a different opener than the last. Under it, the plain facts: "Starts at 4:00 PM", or "Leave by 3:40 PM · starts 4:00 PM". Each one replaces the last on the lock screen, and tapping it opens the event.

Who gets them:

* **Their events**: timed events tagged with them, plus events with nobody tagged (those are everyone's). All-day events are skipped.
* **Their devices**: phones and tablets that belong to them (the device's owner under [Settings → Access](access.md) is this person) with [notifications](../using/notifications.md) and **Event reminders** turned on. Shared devices and the wall don't get them; use [Transition warnings](this-display.md#time-cues) for a screen everyone sees.
* **Held at night** (unless the family turns that off under [Night](general.md#night)). If a regular event reminder reaches the same device in the same minute, only that one is sent. When a check runs a little late (every 5 minutes on Cloudflare, about 2 on Docker), only the latest reminder goes out and it says the real time left.
* They are in addition to regular event reminders and aren't added to the family's notification feed.

In the Kinwall app for iPhone, the next leave-by or start-prep time is also a Live Activity on the person's own phone, from their first transition reminder until the event starts: "Soccer practice · leave in 18 min" with a countdown, switching to "Leave now" when it's time. The headline varies like the reminders do (the phone remembers its last 10), holds while its stage lasts, and never has minutes in it (the countdown has those); with **Low stimulation** on for that phone it's one plain line ("Leave for Soccer practice at 3:40 PM"). While the app is open it starts from the app itself; with the app closed, it needs Apple push on the server (see [Live Activities](../self-hosting/configuration.md#live-activities-apple-push)).

API: `transitionReminders` on `GET /api/members` and in `PATCH /api/members/{id}` (admin key), as `{ "on": true, "minutes": [10, 5], "repeat": { "every": 5, "within": 30 }, "leaveBy": true }`. `repeat` may be `null`. The MCP tool `update_member` takes the same object. It's included in [exports](../your-data/export-import.md).

### Check-ins

A check-in closes each person's [day](../using/snapshot.md#check-in): a few quick questions, if they're on, then **I'm all caught up** for the day's points. Both are set up in one **Check-ins** card on this tab, under **Members** (parents only, shown while **Check-ins & journal** is on in [Features](general.md#features)):

* **Check-in points** (Off, 1, 2, 3, 5, 10; Off to start): what reading your day to the end and tapping **I'm all caught up** earns, once a day ([Check-in points](../using/snapshot.md#check-in-points)). Shown while **Chores & points** is on. API: `checkInPoints`.
* **Check-in questions**: one row per person with chips for the questions they get (or **Questions off**) and **Change**, which opens their sheet at its **Check-in** part.

In a person's sheet, the **Check-in** part shows the family's points as a 🏠 chip and has their questions. Turn on **Check-in questions** (off by default), then choose which questions they get (all on to start):

* **How did you sleep?**
* **How are you feeling?**
* **Goal for today**, and **Show the goal on the Board** (on by default).
* **Evening goal check** (off by default, with the goal on): "Did you finish your goal?" at the time in **Ask at** (noon to 11:30 PM in half hours, 9:00 PM to start), on their own devices and at the bottom of their day. See [Evening goal check](../using/snapshot.md#evening-goal-check).
* **Energy battery** (off by default): a rough daily guess at their energy from sleep, feelings and how full their days are, on their day and their Insights, with a heads-up push to their own devices the evening before a heavy day. It also asks **How drained do you feel?** at their evening time (**Ask at**, 9:00 PM to start), with or without a goal that day, and adjusts itself to the answers. See [Energy battery](../using/battery.md).
* **Keep answers in the journal** (on by default): their notes (what helped, what got in the way, next time) go in their [journal](../using/journal.md). Off: only Yes, Partly or Not today is kept, and the notes aren't asked.

Once it's saved on, **Open insights** goes to their [Insights](../using/insights.md): patterns in their check-ins over time.

Words they added with **Other…** are listed as **Maya's own feelings**; pick one under **Remove…** to take it off their list (answers they already gave keep it).

API: `tempCheck` on `GET /api/members` and `PATCH /api/members/{id}` (admin key), as `{ "on": true, "sleep": true, "feelings": true, "goal": true, "showGoal": true, "evening": false, "eveningTime": "21:00", "journal": true, "battery": false }` (`eveningTime` is household time on the hour or half hour). Members also carry `todayGoal`, today's goal or `null`. Their own feelings list is `custom` on `/api/members/{id}/temp-check`. Both are in [exports](../your-data/export-import.md).

### Private journal

Kids only (grown-ups' journals are private by default, and they decide for themselves on their own device). **Let Maya keep a private journal** (off by default) lets Maya turn **Private journal** on from her own device. Then her new entries' words, and that day's goal check notes, open only on her own devices: parent devices see the mood and **🔒 Private entry**. It saves right away, is logged in [Security activity](access.md#security-activity), and adds a 🔒 note to Maya's own [notifications](../using/notifications.md#notification-feed). Turning it off makes her new entries readable on parent devices again; entries she wrote while it was private stay private. See [Private journals](../using/journal.md#private-journals).

API: `privateJournal` on `GET /api/members` as `{ "on": false, "allowed": true }`; change it with `PUT /api/members/{id}/journal/privacy` and `{ "allowed": true }` (a parent's device) or `{ "private": true }` (a device that belongs to them). It's not in [exports](../your-data/export-import.md).

### Newscast

Two switches per person, saved right away (not shown while [Newscast](../using/newscast.md) is turned off in Features):

* **Featured in Newscast**: off leaves all of their chores, rewards, photos, drawings, books, memories and birthday out of Newscast, on every device. Their own announcements still show.
* **Can post in Newscast**: off pauses their posting for now. Their share card says "Leo is taking a break from posting for now. A parent can turn it back on in Settings." They still see Newscast and react. A parent can also do this from one of their posts (**⋯ → Pause posting for Leo**, and **Let Leo post again**).

API: `newscastNotFeatured` and `newscastPostingPaused`, lists of member ids, on `GET` / `PATCH /api/settings` (admin keys; a `PATCH` sends the whole list). Both are in [exports](../your-data/export-import.md).

## Categories

Add, edit, reorder (↑ / ↓) and delete event categories. Parents only; on a wall screen or kid's device, the list is read-only. See [Categories & auto-categorizing](../using/categories.md).

## Chores

Also on this tab, for parents only:

| Setting | Options | Default |
|---|---|---|
| **Late completion credit** | 0%, 25%, 50%, 75%, 100% | 50% |
| **Streak grace** | 0–3 missed days per rolling week | 1 |
| **Together goal** | on/off, **Chores a week** (10–100) and **When we get there**: one weekly goal for the whole family, no ranking and no points ([Together goal](../using/chores.md#together-goal), `togetherGoal`) | On, 30 a week (off for families from before) |
| **Personal best** | on/off: each person beside their own best week, never anyone else ([Personal best](../using/chores.md#personal-best), `personalBest`) | On (off for families from before) |
| **Leaderboard** | on/off — hides the chore leaderboard and rank badges | Off (families from before keep theirs) |
| **Kids can suggest chores** | on/off: kids send their own chore ideas with the points they think they're worth, for you to approve ([Kids suggest chores](../using/chores.md#kids-suggest-chores), `kidChoreSuggestions`) | On |
| **Rewards** | on/off — kids spend points on rewards you set, with your OK; off hides [Rewards](../using/rewards.md) and refuses requests (`rewardsEnabled`) | On |
| **Sticker shop** | on/off — hides the sticker book in Activities and refuses purchases when off | On |
| **Sticker prices** | Free, 50%, 100%, 150% — scales every pack's price | 100% |

See [Chores](../using/chores.md) for how these play out day to day.

## Routine mode

Shown when Chores is on, on a parent's device (and on a kid's iPhone or iPad, to approve Screen Time
there). Pick a kid with their chip at the top, then set:

* **Routine mode**: on or off for that kid.
* **Routine mode starts** and when free time ends, the same every day or different by day.
* **Required chores**: all chores assigned to them that are due today, or only the ones you pick.
* **Websites**: all websites, or only the ones you allow (like school links).
* **Free time rewards**: how late reward minutes can run and how many a day.
* Each of the kid's devices, with **Choose apps for …** (on a parent's iPhone or iPad) and **Stop managing**.

Changes save on their own. See [Routine mode](../using/routine-mode.md) for how it works and how to
set up the kid's device.

## Away days

**Open away days** goes to [Away days](../using/away.md) (`#/away`): whole days when someone isn't home, with or without a trip, when their chores pause or go to someone at home for a while. It's here, and in Chores, so it works whether or not [Trips](../using/trips.md) is on. Grown-ups' devices only.

## Meals

When the Meals feature is on, this tab has the family's usual meal times: **Breakfast** 7:30 AM, **Brunch** 10:30 AM, **Lunch** 12:00 PM, **Dinner** 6:00 PM and **Snack** 3:00 PM unless you change them. A meal without its own time goes on the calendar at its usual time, and the meal sheet shows it under the **Time** field. Changing a usual time doesn't move events already on the calendar. API: `mealTimes` in `GET` / `PATCH /api/settings`, as `{ "breakfast": "07:30", "brunch": "10:30", "lunch": "12:00", "dinner": "18:00", "snack": "15:00" }` (send them all; left out, brunch keeps 10:30). See [Meals](../using/meals.md#the-calendar).

### Meal kit cook-by dates

Under **Meals**, a parent can change **Cook meal kits within** from 1 to 14 days (default 7).
Every box's cook-by date is its arrived date plus this many days, including boxes already on
hand, unless an item has its own date. This helps [plan meal kits](../using/meals.md#meal-kits)
before their cook-by dates. Prepped food defaults to 4 days and frozen food to 90 days
(about 3 months), independently of this setting. Change an individual item's date in
**Meals → Ready to cook → Edit**, or when adding it; no extra family settings are needed.
Wall screens and children's devices can read the API setting; only a parent can change it.
The field is `mealKitDays` in `GET` / `PATCH /api/settings`; older settings without it use 7.

### Amounts in recipe steps

Under **Meals**, a parent can turn on **Show amounts in recipe steps** (off unless you turn it on). Then
each recipe's steps say how much of each ingredient to add, for the servings picked in the recipe
view: in the recipe's steps, in [cooking mode](../using/meals.md#start-cooking) and in the printable
recipe. See [Amounts in the steps](../using/meals.md#amounts-in-the-steps).

The field is `stepAmounts` in `GET` / `PATCH /api/settings` (`false` unless turned on).

## Shopping

When the Lists feature is on, a parent's device sets a default store for each type of shopping list: **Default grocery store** for Groceries lists and **Default store for other shopping lists**. Each picks from that type's stores (the ones its items and catalog use), or **None**. With a default, **Shop** on a list of that type starts the trip there right away, without asking **Where are you shopping?**; you can still switch stores during the trip. The default store is also first in that type's store pickers. New items aren't planned for it; their **Store** stays empty unless you pick one. You can also set it with the ★ next to a store in [Stores & departments](../using/lists.md#stores--departments). Renaming the store there updates the setting, and removing it clears it. API: `defaultGroceryStore` and `defaultShoppingStore` in `GET` / `PATCH /api/settings` (a store name, or `null` for none); `GET /api/lists/stores` lists each type's stores.

**Clear ticked items after** (1 to 30 days, default **7**): ticked items leave Groceries and Shopping lists once they've been ticked that long, as if someone tapped **Clear checked**. What you bought is still remembered (names for suggestions, and each item's store and aisle), so the list doesn't need to keep them. To-do and other list types keep their ticked items. API: `clearCheckedAfterDays` in `GET` / `PATCH /api/settings`.

**Offer to put groceries in the pantry at checkout** (on unless turned off): when your family has a pantry list, clearing ticked items on a Groceries list asks which go in the pantry ([Put it in the pantry?](../using/lists.md#pantry)). Each grocery store can have its own choice in [Stores & departments](../using/lists.md#stores--departments) (off for a store whose orders reach your pantry another way, like a store order sync); this switch is for the other stores and for shopping with no store picked. Off, checkout just clears the list. API: `pantryAtCheckout` in `GET` / `PATCH /api/settings` (`true` unless turned off), and `pantryAtCheckoutStores`, an object of store name to `true` or `false` for the stores with their own choice (a `PATCH` sends the whole object; a store's choice follows a rename and goes when the store is removed). `POST /api/pantry/stock` still works either way.

<img src="../screenshots/phone-pantry-checkout-setting.png" width="300" alt="Settings, Family, Shopping: the switch Offer to put groceries in the pantry at checkout, turned on" />

## Outings

**Community calendars** (parents' devices, while [Outings](../using/outings.md) is on): a town, library or school calendar's iCal link, read once a day. Its events wait at the top of **Outings → Upcoming** to **Keep** or mark **Not for us**, and never go on the family calendar. Each one has a name, a category and "who it's for" for its events, and words to skip ("meeting, committee, board, hearing" to start). See [Community calendars](../using/outings.md#community-calendars).

## Birthday message

On a grown-up's full-access device, open **Settings → Family**, choose a person, then enter an optional **Birthday message** (up to 200 characters; an emoji can count as 2). **Preview** shows the birthday welcome with the unsaved message, name, avatar and color. It does not use up their birthday welcome. Save the member to keep the message.

The heading stays **Happy birthday, Maya!**; your message replaces the sentence below it. Leave it empty to use **Hope your day is full of your favorite things.** The same message is used each birthday until a grown-up changes it. It is plain text, with no formatting or scheduled messages. Children's devices cannot edit it.

### Mac Free time helper

Part of [Routine mode](#routine-mode).

The Free time device list labels a reporting Mac as **Mac**. Mac helpers keep their allowed apps
on that Mac, so the Apple app picker and its delivery revision do not apply to those reports.
**Mac account is not managed** can mean that the mapped standard account became an administrator;
administrator accounts are excluded. Check local setup with the Mac's grown-up administrator.
Device status reflects the last report; it does not guarantee that an offline Mac is enforcing now.

## Pet members

Choose **Pet** when adding a member to set its type and grown-up caregivers. Pets have names, colors, avatars, pictures and optional birthdays, with a care page instead of human goals or access settings. See [Pets](../using/pets.md).
