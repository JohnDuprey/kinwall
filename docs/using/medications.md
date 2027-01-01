# Medications

Medication reminders help the family remember each person's medicines: a reminder at each dose time, a **Take now** card on the wall, and a simple record of what was taken. It's off until a parent turns it on.

## Turn it on

Medication reminders are part of [Health](health.md). On a parent's device: **Settings → General → Features → Change**, then under **Health**, turn on **Medication reminders**. The first time, Kinwall says what it keeps and who sees it, and you tap **Turn on**. Turning it off, or turning off Health, hides everything again and stops reminders; what you saved is kept. See [Features](../settings/general.md#features).

## Add a medicine

On a parent's device, open **Health → Medicines**, then **Open medicines** for the person. Health shows counts without medicine names. On their medicines page, choose **Medicines → + Add medicine** (or use **+ Add medicine** in the empty state). Turn on both Health and medication reminders in **Settings → General → Features** to see Medicines in Health.

* **Medicine**: a name the family knows it by, like "Allergy medicine". There's no place for what it's for, and no need for one.
* **Dose** (optional): free text, like "1 tablet" or "5 mg".
* **Times**: one or more times a day (up to 8), in the household's time zone. **+ Add a time** adds another. Each time is **At a time** (a clock time) or **When I start my day**, with a latest time (12:00 PM unless you change it); see [When I start my day](#when-i-start-my-day). A medicine can have one of those.
* **Days**: **Every day**, **Weekdays**, **Weekends**, or **Certain days** with a button per weekday.
* **Can be taken late**: how long after its time a dose can still be taken. **Up to 3 hours** (the default), **Until evening (8 PM)**, **Until the end of the day**, or **Don't take late**. Some medicines shouldn't be taken late, so check with your doctor or pharmacist. A late window never ends sooner than 3 hours after the dose's time (a 7 PM dose set to **Until evening** still has until 10 PM), except **Don't take late**, where the card stays for 1 hour: long enough to notice it, short enough not to invite a late dose.
* **Course length (optional) → Ends** (for a course, like an antibiotic): **No end**, **On a date** (the last day of doses), or **After a number of doses** (reminders stop once that many are marked **Taken**; skipped doses don't count). The list shows "Until Mon, Oct 5" or "7 of 20 doses left", then "Done: all 20 doses taken". The history keeps the finished course.

Choose **Edit schedule** on the medicine’s card to change it. Optional **Course length** and **Refill details** expand when needed; a **Schedule summary** lets you review the dose and times before saving. **Delete medicine** at the bottom of the edit sheet removes it and its history after confirmation. Only parent devices add, change or delete medicines.

## When I start my day

For a medicine taken first thing, whenever the day really starts (handy with irregular sleep), pick **When I start my day** instead of a clock time. The dose becomes due at the first of these, that day:

* the person answers their [check-in questions](snapshot.md#check-in-questions);
* they check in by reading their day to the end (the daily check-in);
* their own phone or tablet opens Kinwall (for a grown-up, the phone or computer they picked themselves for under **Whose device is this?**);

or at the latest time, if none of those happen first. From that moment it works like any dose: the reminder, the **Take now** card and the late window all start then, and the reminder is sent once (starting the day after the latest time changes nothing). The card and the person's page say **Started at 9:40 AM**, or **When you start your day** before then.

Only the person counts. A parent's phone opening a kid's day, or a parent answering check-in questions or checking in for a kid, never starts a kid's day. Answering or checking in on a shared wall screen does (that's the kid, at the wall); so does a grown-up doing it on a parent device nobody owns, or on their own. Another grown-up's phone doesn't: answering Sam's Temp check on Alex's phone doesn't start Sam's day. The app tells the server once a day, on the person's own device only. Connected apps are never anyone's own device.

## Take now

The Take now cards update when a dose becomes due, a snooze ends, or its late window
closes. Returning to the app also checks for changes made on another device.

At each dose time, **💊 Take now** ("3 due", with who) shows on the [Board](calendar.md#board-view): in **Today at a glance** above the cards on a wall or a tablet, or in the Today card right under the events on a phone (a count tile across the top on a layout without Today); tap it to open the doses in a sheet. The person's **Day** view shows their doses right there. Each dose shows who, the medicine and the time, with three buttons:

* **Taken**: logs when and on which device, with a quick cheer that changes each time ("🚀 Leo for the win!") and a little confetti. Low-stimulation mode keeps it to a calm "Nice job, Leo." with no confetti. There are no points for medicine: points would be a reason to tap Taken without taking it, and they show on the leaderboard.
* **Skip**: logs that it was skipped on purpose.
* **Snooze 10 min**: hides the card for 10 minutes, then it comes back with one more reminder. On a grown-up's own phone (a parent device that belongs to them), snoozing a kid's dose hides it on that phone only: the kid's device and the wall keep showing it, and no extra reminder goes out.

Within 15 minutes of the dose's time, **Taken** is one tap. Later than that, it asks **When did you take it?**: **Just now**, **At 8:00 AM** (the dose's time), or **Earlier…** to pick a time between the start of the dose's day and now (a date and time for yesterday's dose). The Live Activity's **Taken** button always logs now.

The card stays until the dose is marked, or until its late window closes: 3 hours after its time by default, 8 PM, midnight, or 1 hour for **Don't take late**. After that the dose counts as **Not marked**.

In the phone app, a successful **Taken**, **Skip** or **Snooze** immediately updates the dose's Lock Screen activity, even while the card shows its short confirmation. Taken or Skip also clears that dose's scheduled and displayed local alerts in app builds that support this update. A failed save keeps the dose and its reminder. With working Apple push, marking a dose Taken or Skip on any device also clears that dose’s Live Activities on every device subscribed to it, including foreground-started iPhone activities. Without push, changes from another device depend on a refresh.

On a shared wall screen the card says **Meds** instead of the medicine's name, unless the family turns on **Show medicine names on shared screens** (in **Health → Medicines → Medicine privacy and settings**). Anyone at the wall can mark a dose, since many families give medicines in the kitchen.

### On the Lock Screen

In the Kinwall phone app, a dose that's due also shows as a Live Activity on the person's own phone: **Time for Maya's medicine**, with a countdown to the end of its late window and **Taken** and **Snooze** buttons. From the follow-up point (halfway through a window longer than 3 hours) it says **Still time for Maya's medicine**. It ends when the dose is marked **Taken** or **Skip**, or when the window closes; **Snooze** hides it until the snooze runs out. It says "Maya's medicine" unless that phone turned on **Show medicine names on this device** (in the app's **Settings → This screen → Notifications**; off by default), since the Lock Screen is visible to anyone nearby.

**With the app closed (iPhone):** an updated, push-enabled Kinwall app on iOS 17.2 or later can register for medicine Live Activities. Open it once after updating so it can register this phone’s choices. With notifications and Live Activities allowed, the server starts the countdown when a dose becomes due, updates it at the gentle follow-up point, and ends it after Taken, Skip, a snooze or the dose’s window closing—even when the mark came from another device. Snoozed doses can start again when the snooze ends. Medicine activities do not depend on transition reminders and are not held during Kinwall’s night hours. The existing medicine-name and kids-on-this-phone choices apply to remote activities too. Delivery requires working Apple push (direct or through the configured gateway); iOS controls delivery and the activity’s maximum lifetime. Older app builds keep their foreground countdowns.

It shows a person's own doses: on their own device, or on a parent's device that belongs to that parent. Wall screens never get one.

**The kids' doses on a parent's phone**: a grown-up can turn on **Show the kids' doses on this phone** (in the app's **Settings → This screen → Notifications**, on a full-access phone that belongs to them; off by default). Then a kid's dose that's due shows there too: **Leo · 8:00 AM medicine** (or **Leo · Allergy medicine · 1 tablet** with medicine names on). **Taken** marks it taken for Leo, recorded as done by that grown-up. **Snooze** hides it on that phone only for 10 minutes; Leo's device and the wall keep it. It ends as soon as anyone marks the dose anywhere (Leo's device, the wall, another parent), by remote update on supported push-enabled iPhones, or by the next refresh with the app open on older builds. On iPhone builds that support separate Lock Screen cards, each person with a dose due gets their own countdown, including the phone’s owner. A card shows that person’s earliest dose, with **+1 more** (or +2, …) for their other doses. The next dose for that person can take its place after the first is marked. Older builds keep the single countdown.

Kinwall starts up to three medicine countdowns per phone, with the earliest doses first. That leaves room for activities like a cooking timer or calendar countdown. iOS can allow fewer. Anyone beyond the limit still gets their usual reminders, including the "hasn't been marked yet" note for parents at its usual time. They can also find their doses under **Take now**. Apple requires an alert for each card started while the app is closed. The extra cards have no alert sound, and the phone can show a quiet banner for each one. When Kinwall learns that the phone has dismissed a card, it may take about ten minutes for another card to take its place. A snoozed dose can show a card again when its snooze ends.

## Reminders

At each dose time:

* the person's own phones and tablets get a push: **Time for Leo's medicine**. The medicine's name and dose are only in the text on devices that turn on **Show medicine names in notifications on this device** ([This screen → Notifications](../settings/this-display.md#notifications)), since push text passes through Apple or Google and shows on the lock screen;
* the bell's feed gets the same line.

When a medicine's late window is longer than 3 hours (**Until evening** or **Until the end of the day**) and the dose still isn't marked halfway through it, the person's own devices get one more, gentler push, like **Still time for Maya's medicine (until 8 PM)**. For an 8 AM dose that's at 2 PM (until 8 PM) or 4 PM (until midnight): halfway leaves real time to take it, and one is enough. The wording changes from dose to dose and never says "missed" or "late". It isn't added to the bell's feed, and like the first reminder it names the medicine only on devices that turned names on.

For a kid (not a [grown-up](../settings/family.md#members)), if a dose isn't marked **Taken** or **Skip**, parent devices get **Maya's 8:00 AM medicine hasn't been marked yet**, once. With **Up to 3 hours** or **Don't take late** that's 30 minutes after its time. With a longer window it waits until about an hour is left (7 PM for **Until evening**, 11 PM for **Until the end of the day**): a kid who sleeps in isn't chased at 8:30 for a dose that's fine until 8 PM, and there's still time to help. Grown-ups' doses don't alert anyone.

Each reminder is sent once per dose (and once per snooze and follow-up), even if the server restarts. A dose that isn't scheduled that weekday sends nothing.

**Night hours**: medication reminders still come through during the [night hours](night.md), both the reminder to the person and the note to parents. Wall screens show the Night screen during the night hours; tap to wake it and see the Take now card.

**Do Not Disturb (Kinwall app for Android)**: a phone's own Do Not Disturb still silences medicine reminders. To let them through, tap **Let medicine reminders through Do Not Disturb** under [This screen → Notifications](../settings/this-display.md#notifications). It opens Android's settings for Kinwall's **Medicine** notifications; turn on **Override Do Not Disturb** there. Other Kinwall notifications stay quiet.

## A person's medicines page

Open it with **Open medicines** on their [profile](profiles.md) or in [**Health**](health.md). The **‹** button at the top goes back to Health (on a person's own device, to their profile). Parents can switch people with **Whose medicines**. A person's own device shows only their own medicines.

The page has three views:

* **Today** opens first: **Due now** has Taken, Skip and Snooze actions. **Snoozed** shows paused reminders with their return time. **Not marked yet** holds other unrecorded doses with Taken and Skip for catching up. **Later today** lists upcoming doses, and **Recorded today** lists taken and skipped doses. A dose on the Due now card isn't repeated in the other groups. Open refill to-dos have a link to **Medicines** below the dose groups.
* **Medicines** keeps each medicine's dose, schedule and refill actions together in a stable card. Parents can **+ Add medicine** or **Edit schedule** here without returning to Health.
* **History** shows dated records, newest first. Today's and yesterday's doses can still be corrected; older days are read-only. Expand **Seven-day overview** for the grid with one row per medicine and one column per day.

Catching up asks **When did you take it?** too, and logs that time: a dose taken inside its late window shows ✅ **Taken** with its time even when it's marked hours later, and one taken after the window closed shows ✅ **Taken late**. A dose taken late counts toward a course's **doses left**.

### Fixing a dose

Marked it late, but it was really taken at 8:05? Tap **Change** beside the recorded dose in **Today**, or beside a marked dose from today or yesterday in **History**, to open **Change this dose**:

* **What happened**: **Taken**, **Skipped**, or **Not marked** (takes the mark back, so the dose shows as due or not marked again);
* **Taken at**: the time it was taken (a date and time for yesterday's dose). It can't be in the future or before the start of the dose's day; a late dose taken just after midnight is fine.

**Save**, and the dose shows its new status and time with a small "edited". Whether it was taken late, a course's **doses left** and the 7-day grid all follow the change. Kinwall keeps the first mark and which device changed it, encrypted with the rest of the log. Older days can't be changed.

Reminders and the "hasn't been marked yet" note for parents go by whether the dose is marked when they're due: changing a dose afterward doesn't send them again or take them back.

It opens on the person's own device and on parents' devices, and both can catch up and fix doses there (a kid's device, their own only). A shared wall screen shows only the Take now card (it has no history, so no catch-up or fixing); other people's devices get "private".

## Refills

Each medicine can say where and how to ask for a refill. Set it up from a parent's device: **Health → Open medicines → Medicines → Edit schedule**, then expand **Refill details (optional)**.

* **Ask for refills at**: who to ask, picked from your [contacts](contacts.md): doctors' offices and pharmacies first (contacts in the **Medical** category, or with a doctor or pharmacy as their relationship), then **Other contacts**. Or **Add a contact…** to make one right there, and **Edit contact** to change the one picked. Several medicines can share a contact, so you set up an office once. On the refill card it shows with:
  * its **phone numbers**, each with its [phone menu](contacts.md#phone-menus) if it has one, so **Call** gets you through "press 2 for prescriptions" for you,
  * its **websites and apps** (like the office's patient portal), each with **Open**.
* **Pharmacy**: pick it from your [contacts](contacts.md) (pharmacies are listed first, then other **Medical** places, then **Other contacts**; people aren't listed), or type its name if it isn't a contact.
* **Date of birth** and **Callback number**: said in the message.
* **Remind me to ask on**: on that day at 9 AM, Kinwall adds the refill to-do by itself and sends a reminder (to a grown-up's own devices, or to parents' devices for a kid's medicine).

**Same as …** copies who to ask, the pharmacy, date of birth and callback number from the person's other medicine.

The message is always the same plain one: who it's for and their date of birth, the medicine with its dose and how often, the pharmacy and the callback number.

Refill places set up before refills moved to Contacts became contacts by themselves when the server updated: a service contact (relationship Medical) with the phone number and its phone menu, and the app link and website, or the menu and links were added to a contact with the same name. Each medicine now points to that contact. A place's own message wasn't kept; every card uses the message above.

### Request refill

On the person's [medicines page](#a-persons-medicines-page), the **Medicines** view has **Prepare refill request** on each medicine card. Kinwall does not contact the doctor or pharmacy for you. Tapping it:

1. adds a to-do, "Request refill: Allergy medicine for Leo", on the medicine card and in the bell (for parents and that person; never on a wall, since it names the medicine). It's written in the family's language. The Today view shows a link to these refill to-dos. There's only ever one open per medicine; **How to request** reopens its instructions. Cards keep their position when a to-do opens or closes.
2. opens the refill card: the contact to ask, with **Open** for its websites and apps and **Call** for each phone number, the phone menu in words, the pharmacy with **Call** and **Map**, and **What to say** in large print, one sentence per line, with **Copy**.

**Call** dials the number and then the phone menu for you on most phones. Some phones ignore the waits, so the steps are written out too. Anything the family hasn't filled in shows in [brackets] in the message so you know to say it yourself.

When you've asked, tap **Mark as requested** to close the to-do.

A kid's own device can request a refill for their own medicine too. Their card shows the contact to ask only if they can see that contact (set it to **Grown-ups only** to keep it off kids' devices), and the pharmacy contact likewise; otherwise the pharmacy's typed name.

## Who sees what

| Device | Sees | Can do |
|---|---|---|
| Parent devices | Everyone's medicines, cards with names, today and 7-day history, refill cards | Add, change, delete; pick who to ask for refills; mark and fix any dose; request refills |
| A person's own device | Their own medicines, cards, history and refill cards | Mark and fix their own doses and request their own refills (kids too) |
| Shared wall screen | Take now cards for whoever is due ("Meds" unless names are on) | Mark Taken, Skip or Snooze |
| Another person's device | Nothing about others' medicines | Nothing |
| Connected apps | Nothing, unless a parent turns on **Let connected apps see health entries** | With it on: read a refill card, request a refill, set the pharmacy and who to ask |

Everything is encrypted on the server, including who to ask, the pharmacy, date of birth and callback number, and the medicine notes in the bell's feed. See [Privacy](../your-data/privacy.md#medications).

## Not in this version

Pill counts and running-low warnings (a course can end after a number of doses, but Kinwall doesn't count what's left in the bottle), as-needed doses, schedules that change over time, interaction checks, and Home Assistant or webhook events.

## API

All medication routes answer 404 while the feature is off.

* `GET /api/medications?memberId=`: medicines (`{ id, memberId, name, dose, times, days, endDate, totalDoses, lateWindow, dosesLeft, createdAt, updatedAt }`, `days` 0 = Sunday, `lateWindow` one of `3h` (default), `evening`, `endOfDay`, `none`). Parent devices: everyone's; a person's own device: theirs. 403 on a shared wall.
* `POST /api/medications` with `{ memberId, name, dose?, times, days?, endDate?, totalDoses?, lateWindow? }`, `PATCH /api/medications/{id}`, `DELETE /api/medications/{id}` (and its log): parent devices only.
* `DELETE /api/medications`: delete all medication data (parents only; works while off).
* Each entry in `times` is `"HH:MM"`, or `{ "wake": true, "latest": "HH:MM" }` for **When I start my day** (one at most). Its doses use `time: "wake"`.
* `GET /api/medications/due`: `{ names, checkedAt, recheckAt, doses: [{ medicationId, memberId, date, time, dueAt, startedAt, until, name, dose }] }`, the Take now cards. `checkedAt` is the server time; `recheckAt` is the next dose start, applicable snooze expiry, late-window expiry or household midnight. Refetch after that interval, on changes, and when returning to the app. `startedAt` is when the person's day started (a `"wake"` dose), `until` when the late window closes. `name` and `dose` are `null` on a shared wall with names off.
* `POST /api/medications/{id}/doses` with `{ date, time, action: "taken" | "skipped" | "snooze" | "unmark", at? }` (today's or yesterday's doses): parent devices, shared walls, and the person's own device. `snooze` from a grown-up's own device (a parent device that belongs to them, or its app's widgets key) on someone else's dose snoozes it for that grown-up's devices only (`GET /api/medications/due` there leaves it out; elsewhere it stays), and a mark from such a widgets key is recorded with that grown-up's name in `by`. `at` (ISO, taken or skipped only) is when it really happened, for a dose marked after the fact; the default is now. It must be between the start of the dose's household day (midnight) and now; up to 2 minutes ahead counts as a fast clock and is stored as now, anything else answers 400.
  * On a dose that's already marked, the same action without `at` changes nothing; a different action or an `at` changes it, and `unmark` takes the mark back. The answer has `edited: true`, and the sealed log keeps the first mark and the device that changed it. Changing a marked dose (or `unmark`) is for parent devices and the person's own device: a shared wall gets 409.
* `GET /api/members/{id}/medications?days=7`: `{ memberId, today, medications, days: [{ date, doses: [{ medicationId, time, dueAt, status, startedAt, at, late, by, edited, snoozedUntil }] }] }`, oldest first. `at` is when it was taken or skipped, `late` whether it was taken after its late window closed, `edited` whether it was changed after it was first marked. `snoozedUntil` is the active reminder pause for this viewer (the later shared or viewer-only snooze), or null; a parent-only snooze is never exposed to other viewers. Their own device and parent devices only.
* `POST /api/members/{id}/day-started`: the person's own device opened the app today (204; again the same day changes nothing). Their own device only: a device paired as theirs, or for a grown-up a full-access key, passkey or Kinwall app sign-in they own (`PUT /api/me/owner`). 403 for other parent devices, shared walls, connected apps and anyone else.
* Each medicine also has `refill: { contactId, pharmacyContactId, pharmacy, dateOfBirth, callback, remindOn }` (set with POST or PATCH; PATCH changes only the refill fields sent; `contactId`, who to ask, and `pharmacyContactId` must be contacts, else 400) and `refillRequest: { at, by } | null`, the open to-do.
* `GET /api/medications/{id}/refill`: the refill card, `{ medicationId, memberId, contact: { id, name, phones: [{ label, number, steps, telUri }], websites: [{ label, url }] }, pharmacy: { name, contactId, phone, telUri, address }, script, request }`. Parent devices and the person's own device. `contact` is the contact as that device may see it (null if it can't); `steps` is a phone's menu in words and `telUri` dials it. Phone menus are set on the contact (`phones[].menu`, see [Contacts](contacts.md#phone-menus)).
* `POST /api/medications/{id}/refill-request` with `{ action: "open" | "done" }`: open the to-do (201, `created: true`, with a bell note) or, if one is open already, return it (200, `created: false`); `done` closes it. Parent devices and the person's own device.
* Connected apps get 403 unless `aiHealthAccess` is on. There are no webhook events. MCP tools: `get_medication_refill`, `request_medication_refill`, `set_medication_pharmacy`, `set_medication_refill_contact`.

## Pet medicines

Pets use the same encrypted schedules, dose logs and refill workflow, with fixed clock times and no wake-based schedule. Add the pet's designated grown-up caregivers in Family settings; medicine pushes go to those caregivers' own parent devices. Existing wall-name privacy and connected-app health permission still apply. Pet medicines never earn points or join the optional kids' medicine Live Activities. See [Pets](pets.md).
