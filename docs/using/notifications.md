# Notifications

In a browser or a Home Screen app, Kinwall sends standard **Web Push** notifications, signed with its own VAPID keys, straight to each device, with no third-party push service involved. The [Kinwall apps](../getting-started/apps.md) for iPhone and Android use Apple's and Google's push services instead; see [Push in the phone and tablet app](../settings/this-display.md#push-in-the-phone-and-tablet-app). The settings are **per device**: each phone picks what it wants.

A supported phone can ask Kinwall to encrypt its notifications. If the phone can’t open one, for example before the first unlock after a restart, you may see “New notification” instead. Open Kinwall to read it. On iPhone, a countdown may arrive as a notification if the phone can open encrypted alerts but can’t open encrypted Live Activities.

## Turning them on

On the device that should get notifications, go to **Settings → General → Notifications** and tap **Turn on notifications**. Allow the browser prompt, then choose:

| Option | Default | What you get |
|---|---|---|
| **Event reminders** | on | A notification at each event's reminder time. On a device that belongs to someone, also their [transition reminders](#transition-reminders), if they have them. |
| **Daily summary** + time | off, 07:30 | "Today": event and chore counts, the first event titles, and open linked tasks. |
| **Chore reminder** + time | off, 08:00 | "*N* chores left today", listing the first three. Sent only if something is still open. |
| **Include Anyone chores** | off | Include shared chores anyone can do in this device’s daily chore reminder. Shown when Chore reminder is on. |
| **New chores** | off | A push when a new chore is added for someone this device follows or Anyone. Skips chores you add yourself. Independent of the daily chore reminder. |
| **School reminders** | on | Before the bus and before a school drop-off or pickup, on school days ([School](school.md#bus-and-pickup-reminders)). Kids on the same bus get one. On a kid's own device, also the question about tomorrow's lunch ([School](school.md#lunch)). Shown while School is on. |
| **Outing reminders** | on | Heads-ups for [outings](outings.md#reminders) someone ⭐ (a week before and the day before), ticket dates ("🎟 Get tickets for the sewing class by Tuesday"), and last chances. Shown while Outings is on. |
| **Home upkeep** | on | [Upkeep](upkeep.md#reminders) jobs coming up, due today and late, and warranties about to end. |
| **Our week** | off | Once a week, on the first morning of the household's week (9 AM), a short recap of last week: chores done, dinners cooked at home, books finished, photos and drawings, outings. Only on a grown-up's full-access device, never kids' devices or wall screens, and only while Newscast is on. See [Our week](newscast.md#our-week). |
| **Food set aside** | on | On the last day of an [occasion](lists.md#set-aside-for-an-occasion), what's still left to eat. Grown-ups' devices only, shown while Lists is on. |
| **Recipes sent to you** | on | When someone in the family [sends you a recipe](meals.md#sharing-a-recipe). On your own device only (a device set to you). Shown while Meals is on. |
| **List updates** | off | "List updated — *Groceries* has new items". At most one per list every 10 minutes. |
| **Which family members?** | Everyone | Only events and chores for these people. A device following nobody gets everything. A kid's own device doesn't have this: it follows only that kid (and everything for the whole family), and says so. |

Anyone chores stay visible in the app and the household bell regardless of this choice. Existing devices also start with **Include Anyone chores** off. In native apps using local reminders, the same choice is under **Notifications** after updating the mobile app; enable the daily chore reminder in iPhone Settings → Kinwall, or the Chores notification channel in Android Settings (8:00 AM). Supported iOS builds using server push use the subscription preference above.

In the [Kinwall app](../getting-started/apps.md), the daily chore reminder is a reminder on the phone itself. On iPhone it's called **Chore nudge** and is turned on in iPhone **Settings → Kinwall → Chore nudge**, at a time you pick there (7:00 AM, 8:00 AM, 3:30 PM, 5:00 PM or 7:00 PM). On Android, turning on the app's **Chores** notification channel turns it on, and it comes at 8:00 AM.

**Encrypted** appears in **Notifications** when this browser or phone is set up to receive encrypted push alerts.

**Send test** sends "Notifications are on 🎉" to this device. **Turn off** unsubscribes it. Times use the household timezone.

## New chores

Turn on **New chores** on each device that should receive these pushes. Adding an active chore, including handing one out from the chore library, sends **New chore** with its title. Tapping it opens Chores. A repeating chore sends one notification when added, rather than one for every repeat. Future chores notify when added too. Editing a chore, importing chores, or saving an unscheduled library chore does not send one.

The bell keeps a copy for the assigned person, or the whole family for Anyone chores, even when push is off. The device that added the chore and that person's other devices skip both the push and the bell entry. **Which family members?** filters assigned chores; Anyone chores are included regardless of **Include Anyone chores**, which applies only to daily reminders. Turning off **Chores & points** stops new chore notifications too.

This setting uses server push: it is available in browsers and native apps with server push support. Native apps using only local reminders need an app update to support it.

## Event reminders

* A reminder fires at the event's reminder offset: its own reminder, or the household **Default reminder**. See [Events → Reminders](events.md#reminders). Longer reminders synced from Google or Outlook ("1 week before") or set through the API fire too, up to four weeks ahead.
* The notification's **title is the event name** (with its category emoji). The body is "In 30 minutes · 4:00 PM", then 📍 location, 👥 who, 🗓 calendar and a short note. Long-press to see all of it.
* With travel time and **remind before leave**, the first line reads "Leave by … for … · starts …".
* Tapping the notification opens that event in the calendar.
* A tick that was missed still fires once, within 10 minutes. Each reminder is sent only once per device.
* A [helper](../settings/family.md#helpers)'s own devices get reminders only for events that name them or a kid they look after, never for events with nobody picked. School runs work the same way. Chore nags on a helper's devices are only about their own chores, and they don't get list updates or new polls.

## Energy battery heads-up

For someone with the [energy battery](battery.md) on, their own phones and tablets get one calm push from 7:00 PM the evening before a day that looks likely to run them low: **🔋 Heads-up for tomorrow** with "Tomorrow looks full: 5 events and a late evening. Maybe plan a rest or move something?". Held at [night](night.md#reminders-at-night) (it waits until the night hours end, and goes out that morning), never about sleep or feelings, and not in the family's feed. At their evening time, on a day without a goal to check on, they also get **How drained do you feel? 🔋** (see [How drained do you feel?](battery.md#how-drained-do-you-feel)); on a day with one, it's part of the goal check's push.

## A calendar stopped syncing

When Google or Microsoft takes away Kinwall's access to a calendar (for example a parent removed Kinwall in Family Link), the grown-ups get one note: **Maya's calendar stopped syncing**, "Tap to reconnect it.", which opens **Settings → Calendars** with a **Reconnect** button. It's in the bell for grown-ups and pushed to parents' phones, never to kids' devices, and waits for the [night hours](night.md) to end. One per outage: no repeat until the calendar has synced again and then stops again. See [When a calendar stops syncing](../calendars/sync.md#when-a-calendar-stops-syncing).

## Morning check-in reminder

On a device that belongs to someone with check-in questions on, **Settings → This display → Notifications** offers **Morning check-in reminder**. It is off by default. Turn it on and choose a time before noon (7:30 AM by default), in the family's time zone. Each device has its own choice.

It sends **Time for your morning check-in ☀️**, “Take a moment to check in for today.” Tap it to open your day's check-in. It sends at most once a day on that device, only if you have not started today's sleep, feelings or goal questions. It waits for night hours to end and expires at noon. No answers appear in the notification or the family's feed. Turning off check-ins for the family or that person stops these reminders.

## Last night's check-in

When someone's evening check (the goal check or **How drained do you feel?**) is still unanswered in the morning, their own phones and tablets get one push from 7:00 AM: **Last night's check-in is still open 🌙**, "Finish it or skip it." It waits for the [night hours](night.md) to end, stops at noon, never says what they answered or their goal, and isn't in the family's feed. None once they finished it, skipped it or answered their morning check-in questions. See [Last night's check-in](snapshot.md#last-nights-check-in).

## Transition reminders

A family member can also get **transition reminders**: calm heads-ups at the times a parent picks (for example 30 minutes before, plus every 5 minutes during the last 15), sent only to devices that belong to them. The headline changes each time, avoids the person's last 10, fits the event ("Leave at 3:40 PM for Soccer practice. Water bottle? 🥅") and gets more direct as time runs out ("Okay, leave now for Soccer practice! 🎒"), and a meal's event counts to starting prep instead. Events shown as [free](events.md#free-or-busy) get none (their own reminders still fire). They're held during the [night hours](night.md#reminders-at-night) (unless the family turns that off), a reminder that would land in the same minute as a regular one isn't doubled, and each replaces the last on the lock screen. Set them in [Settings → Family](../settings/family.md#transition-reminders).

## Daily summary

At the chosen time: "3 events · 2 chores — Soccer practice, Dentist…". If any of today's events have open [linked tasks](lists.md#linking-items-to-events), a "To do for today's events" section follows, with up to three tasks per event. Urgent tasks come first, marked ‼️, then high-[priority](lists.md#priority) ones, marked ⭐. If any list items are due today, a short "Due today: …" line follows (up to three, then "+N more").

## "Kinwall" under the title

iOS shows the sending app's name under each notification, so a reminder reads as the event title with "from Kinwall" beneath it. That's why the title is the event name and not "Kinwall". A notification whose payload carries no title falls back to "Kinwall".

## Sending a message now

On a parent's device, **Settings → Access → Send a family message** has **Send a message**, and below it **Devices with notifications** lists every subscribed device ("added …, delivered …" or "never delivered"). You can remove a device there. **Send a message** takes a **Title**, a **Message** and **To** (members, or Everyone), then **Send now**. The message also lands in everyone's [notification feed](#notification-feed). The API equivalent is `POST /api/notify {title, body, memberIds?, url?}` (admin only), and the MCP tool is `send_notification`. Turning off **Family messages** in [Settings → General → Features](../settings/general.md#features) hides **Send a message** everywhere and makes `POST /api/notify` answer 403. Turning off **Chores & points** or **Lists** there also hides the **Chore reminder** or **List updates** setting and stops those notifications.

## New polls

When a parent starts a [family poll](polls.md), every device with notifications on gets "🗳 New poll: *the question*" with the choices, whatever its settings above, and it's in the feed. Tapping it opens the poll to vote. Turning **Family polls** off stops them.

## Outings

Outings sends a few notes from 9 AM (household time), each once, and holds them through quiet hours: a heads-up a week before and the day before an outing someone ⭐ (to them, and to the grown-ups when a kid ⭐ it; not once it's on the calendar, since the event reminds you then), **buy tickets** 3 days before and on the **Get tickets by** day, **tickets on sale** the day before and at that time, **last chance** a week before a run ends, and **the date is set** when someone fills in a date on an outing others ⭐. See [Outings](outings.md#reminders).

## Home upkeep

Home upkeep sends its notes from 9 AM (household time), each once, and holds them through quiet hours: a heads-up the job's heads-up days before it's due, **due today**, a note to the grown-ups a week late and then every two weeks (three at most), and **the warranty ends** 30 days before. See [Home upkeep](upkeep.md#reminders).

## Food set aside

On the last day of an [occasion](lists.md#set-aside-for-an-occasion), from 10 AM (household time) and held through quiet hours, grown-ups' devices with **Food set aside** on get "🎄 Last day for Holiday treats", with "3 things left: Eggnog, Goat cheese, Water crackers". Tapping it opens the list. It's sent once per occasion, only when food is left, never to kids' devices or wall screens; moving the last day later allows one more on the new last day. The daily summary also lists each occasion on its way with what's left ("🎄 Holiday treats: 6 things left, last day Fri, Jan 1").

## Notification feed

Every notification Kinwall sends is also kept in the app, whether or not any device has push turned on. Tap the **bell** next to the family avatars in the header, on the wall and on phones. The red badge counts what's new since this device last opened the feed (shown as "9+" past nine).

* The **Notifications** sheet lists them newest first, grouped **Today**, **Yesterday**, then by date. Each shows an icon for its kind (🔔 reminder, ☀️ daily summary, ✅ chore reminder, 🛒 list update, 💬 message, 🎯 [evening goal check](snapshot.md#evening-goal-check), 💊 [medication reminder](medications.md), shown only on parent devices, shared walls and that person's own devices, 🍽️ a parent [asking for orders](meals.md#ordering-together), 🔒 a privacy note, only on the devices of the person it's about: a device now belongs to them (not shown on kids' devices), or their [private journal](journal.md#private-journals) was turned on or off or allowed), the title, the first two lines, how long ago, and who it was for.
* Tapping one with a link opens it, just like tapping the push: a reminder opens its event, a chore reminder opens Chores, and a list update opens that list.
* **Not about your own change**: a list update or a new poll doesn't go to the device that made it, or to that person's other devices, in the feed or as a push. Everyone else still gets it.
* **Read state is per device**, like the other "on this device" settings. Opening the feed clears the badge; **Mark all read** clears the unread highlight in the list. A device's first visit starts caught up.
* The feed keeps the **household** copy: a reminder is listed once, not once per phone. The daily summary and chore reminder are listed once a day at their default times (07:30 and 08:00), or earlier if a device has picked an earlier time. They cover the whole family, since the wall isn't following anyone in particular.
* Parents get a **Send a message** button at the top of the sheet, next to **Mark all read** and **Clear all**; it opens the same form as in Settings → Access.
* Parents can also **remove** a notification (the × beside it) or **Clear all** from the top of the sheet. The feed is the household's one copy, so this clears it on every device; displays can only mark things read. 🔒 Privacy notes are removed only by the person they're about, from a device that was already theirs before the note was written (× or **Clear all**; a kid's own device can remove its own with ×), the sheet shows × and **Clear all** only for what that device may remove (a note it can't remove says it's kept in Security activity), so another parent can't clear one before it's seen, not even by setting a device as that person's: that device can't remove the note it caused. Removing one loses nothing: the same change stays in [Security activity](sign-in-and-security.md#security-activity), which also records passkeys, sign-ins, keys and connected apps and can't be cleared. The same via the API: `DELETE /api/notifications/:id` and `DELETE /api/notifications` (admin key; privacy notes only from a device of the person they're about that was theirs before the note, 403 otherwise).
* Display keys can read the feed. Entries older than 90 days are removed.
* **On a kid's own device** (paired as a kid's under [Settings → Access](../settings/access.md)) the feed shows what's for the whole family and what's for that kid, nothing else: no messages, reminders or 🔒 privacy notes meant for someone else, no 🔒 notes about devices ("Leo's iPad now belongs to Leo", which are for grown-ups; notes about the kid's own journal still show), no household daily summary (it lists the grown-ups' plans too), and none of the parent-facing "Leo's 8:00 AM medicine hasn't been marked yet" notes, not even about them.
* **On a wall screen** the feed is the family's, minus those parent-facing medicine notes, any message meant only for grown-ups and 🔒 privacy notes. Parent devices see everything except other people's 🔒 privacy notes.
* The API is `GET /api/notifications?limit=50&before=<ISO time>` (newest first; each row has `removable`, whether the key making the request may remove it), and the MCP tool is `list_notifications`.

## Newscast isn't the bell

[Newscast](newscast.md) is Home's second tab, beside the Board: what the family did and shared, to notice and celebrate. The bell is for things to act on. Newscast never sends a push, has no badge, isn't in the bell's feed, and reacting to something notifies no one. Posting an announcement doesn't send a notification either (use **Send a message** for that).

## Live Activities (Kinwall app for iPhone)

In the Kinwall app for iPhone, some things also show on the Lock Screen and in the Dynamic Island while they're happening: a [cooking timer](meals.md#start-cooking), a [shopping trip](lists.md#shopping-mode), and the next leave-by or start-prep time for the person the phone belongs to. Timers appear when started, and shopping trips appear when started with items; event following is an explicit personal choice:

* A cooking timer shows when you start one. A shopping trip shows as soon as it starts with at least one item belonging to that trip, ticked or not. Both lists count on a combined trip; items planned for another store do not. If no items belong to the trip, its Live Activity ends; adding an item brings it back. Shopping mode and the trip stay on if the list becomes empty.
* A leave-by or start-prep countdown follows the reminders: it shows only on a phone that belongs to someone who has [transition reminders](../settings/family.md#transition-reminders) on, and with the app's notifications allowed. It starts at their first transition reminder and ends when the event starts.
* A medicine that's due shows on the person's own phone. A grown-up can also see the kids' due doses on their own phone with **Show the kids' doses on this phone** (off by default): see [Medications → On the Lock Screen](medications.md#on-the-lock-screen).
* A selected timed event can stay on your phone before and during it: open the event and turn on **Countdown on my phones**. See [Follow an event](calendar.md#follow-an-event-on-your-phone). This works without transition reminders and during night hours.
* To turn them all off, go to iPhone **Settings → Kinwall → Live Activities**. The Notifications section in the app's Settings says whether they're on.
* In the Kinwall app for Android they show as ongoing notifications instead. Turn them off in Android **Settings → Apps → Kinwall → Notifications**; the Notifications section says whether they're on.
* On Android, medicine reminders can come through Do Not Disturb: see [Medications → Reminders](medications.md#reminders).

## Platform notes

* **iPhone / iPad**: needs **iOS 16.4 or later** and Kinwall **added to the Home Screen** (Share → Add to Home Screen), opened from there. Safari tabs can't receive push at all. Settings says so when it detects Safari, and the **Add Kinwall to your Home Screen** card shows how (see [Put it on the wall](../getting-started/put-it-on-the-wall.md)).
* **Android**: works in Chrome, Firefox or Samsung Internet, installed or not. The status-bar icon is a single-color badge.
* **Desktop**: any browser with Push API support.
* An expired browser push subscription (404/410) or retired native token (APNs retirement or FCM `UNREGISTERED`) is removed automatically. Temporary delivery failures keep the subscription. Turn notifications on again if it was removed.

### Android push

Firebase-enabled Android app builds can receive new-chore pushes when the server has
[FCM configured](../self-hosting/configuration.md#android-push-fcm). Turn on **New chores** here;
its Android channel controls sound and presentation separately from the daily **Chores** channel.
Tapping opens Chores for the matching family, with no Done action. Ordinary Android builds retain
local reminders and do not poll for new chores. Delivery depends on phone permissions, channel
settings, network and Android battery/force-stop restrictions.

## How often it checks

Reminders, summaries and nudges are scheduled independently of calendar sync: every 5 minutes on Cloudflare Workers (cron) and every 2 minutes on Docker. List updates are sent right away. If notifications aren't arriving, see [Troubleshooting](../self-hosting/troubleshooting.md#push-notifications-not-arriving).
