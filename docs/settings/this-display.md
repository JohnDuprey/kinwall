# Settings → General → Only on this device

The second group of cards on **Settings → General**, under the heading **Only on this device**. It holds **This device** (whose phone this is) and **This screen** (**This phone** on a phone: what this screen shows), then appearance, time cues, the Night screen, notifications and troubleshooting. Everything here applies to **this device only** and is stored in the browser (or in the mobile app for native display settings), not on the server. It isn't in exports.

## This device

On a parent's phone or computer (one signed in with a passkey), first in the group: **Whose device is this?** picks a grown-up, or **Shared (whole family)**. Pick yourself on your own phone.

* **What it changes**: the phone opens that grown-up's [private journal](../using/journal.md#private-journals) (Alex's journal also offers **This is Alex's device**). Opening Kinwall on it starts their day for ["When I start my day" medicines](../using/medications.md), their personal reminders (medicines, event heads-ups) go to it, and "Anyone" chores completed through the API without a name count for them. It still acts for everyone, like any parent device.
* **Passkey vs. paired**: this only applies to a parent's phone signed in with a passkey (or the Kinwall app with full access). A device paired with a code never opens a grown-up's private journal, even when it's theirs; see [Paired devices](access.md#paired-devices).
* **Who it can belong to**: only a grown-up, never a helper. Connected apps, the setup admin key and a sign-in with a recovery code (or the hosted service's support sign-in) can't belong to anyone.
* **Sign-ins and the app**: signed in with a passkey, the passkey remembers it for later sign-ins too. In the Kinwall app it's the same as the app's **Whose device is this?**.
* **Apple Watch**: in the updated iPhone app, your paired Watch follows this choice for private check-ins. After changing it, return to the iPhone app to send the Watch its new connection. Choosing a name on the Watch's chores page only filters chores; it doesn't open that person's check-in.
* **Who's told**: every change is logged in [Security activity](access.md#security-activity) ("Alex's phone now belongs to Alex"), and that person's own devices get a 🔒 note in their [notifications](../using/notifications.md#notification-feed).

## This screen

Called **This phone** on a phone. What this screen shows, how you get around it, and whether it stays on and resets itself. The card is folded until you open it, with chips for its navigation position and screen scale, and its rows come in two groups: **This screen's layout** (Show only, Lock view, the Board's layout, chores and to-dos and quotes, Pin a checklist, Screen scale and Navigation position) and **Wall-screen behavior** (Use as a wall screen, Keep the screen on, Back to Home when idle, Add to Home Screen and the Quick Settings tile).

| Item | Notes |
|---|---|
| **Paired as *name*** | Shown on paired displays. |
| **Hide status bar** | In updated iPhone, iPad and Android apps only. Hides the time, battery and signal icons at the top of the app. Changes immediately and stays after closing the app, signing out or changing servers. Off by default on iPhone, iPad and Android, so the status bar shows until you hide it. When shown, it uses this device's accent color with white or black icons for contrast; the Night screen keeps it dark. Camera cutouts and the home indicator or navigation bar still have safe space. Older apps and browsers do not show this switch. |
| **Show only** | Pin this screen to one member, which is handy for a display in a bedroom. On a device a parent paired, this follows **Who uses this device?** and reads "Set by a parent": change it under [Access → Paired devices](access.md#paired-devices). Displays paired before that option existed pick a member, or **Everyone**, here. |
| **Also show things for everyone** | Only shown once a member is picked. On (default): shared events, chores and lists (nobody assigned) still show alongside that member's own. Off: only their items. |
| **Lock view** | Fixes the screen to one view and hides the view tabs, so a pinned display can't be bumped into a different view. **Home**: **Board** or [Newscast](../using/newscast.md); the nav then has no Calendar button. **Calendar**: **Day**, **Week** (**3 Day** on a phone), **Month** or **Schedule**; Calendar then takes Home's place in the nav, and the screen goes back to it when idle. **Off** leaves the switchers free. |
| **Board quotes & facts** | **Family's choice** (the default) shows the family's quote card from [Quotes & facts](general.md#quotes--facts). **Own picks** gives this screen up to 3 cards of its own, each with its own sources and categories (the same choices as the family's sheet), for example a **Trivia** card in Science & nature and Animals at Easy, a **Tips** card for focus and routines, and an **On this day** card. Each card has a **Change** button; **Add a card** adds another, and **Remove this card** is at the bottom of its sheet. A card with everything off is hidden. Only this screen changes. A phone shows the first card; a tablet on its side or a cast screen shows none, so Today has room. |
| **Board layout** | Also in Home's **Layout and filter** sheet (the sliders on the Board's toolbar). **Family wall (default)** fits the cards to the screen by itself. **Kids**, **Kitchen**, **Parents** and **Simple** are built-in layouts, the family's [Board presets](general.md#board-presets) are marked 🏠, and **Own layout** opens the [layout editor](../using/calendar.md#board-layouts) for this screen alone (kept on this device; **Edit this screen's layout** changes it later). |
| **Pin a checklist** | With Lists on. **Off** (the default) or a to-do or reusable list: this screen opens straight into [Get stuff done](../using/lists.md#get-stuff-done) for it, with a **Board** button in place of ✕ that goes back to the Board. No parent is needed to leave it. When the screen goes idle (see **Back to Home when idle**) it opens the list again, so a reload or a walk-away comes back to it. **When** is **All day**, or **Between set times** with **From** and **To** on this device's clock (it can cross midnight, like 9:00 PM–7:30 AM); outside them the screen is its usual self. The [Night screen](../using/night.md) still rests over it during night hours. Kept on this device only. |
| **Board chores & to-dos** | **Auto**, **Counts** or **Full lists**: whether the [Board](../using/calendar.md#board-view) shows chores and to-dos as count tiles or as the full Chores today and Due soon cards. **Auto** shows the full cards only on a big screen. Only for the family wall layout: a layout shows Chores today and Due soon when it has them, and their tiles when it doesn't. |
| **Use as a wall screen** | Not shown on paired displays (wall screens and kids' devices), which always act as wall screens, so a kid can't switch the Night screen off. Off by default; a device paired as a wall screen turns it on by itself. On: this device acts like a wall screen. It stays awake, returns to Home when idle, and shows the [Night screen](#night-screen-on-this-device) during the [night hours](../using/night.md), dimming the same way a paired display does. It doesn't change what the device can do: a parent's device keeps parent access. Works on any device, phones included, for an old phone or tablet mounted on the wall. |
| **Screen scale** | **Auto** (the default), **75%**, **80%**, **90%**, **100%**, **110%** or **125%**: how big everything on this screen is drawn. Smaller fits more on the screen and moves it toward the tablet layout; bigger makes everything easier to read and tap. **Auto** draws a 10" Android tablet (its short side is 560 to 719 dp: a 1200×1920 screen at density 320 is 600) as if its short side were 720, so it gets the tablet layout instead of the phone's: about 83% on most 10" tablets, shown as "Auto (83%)". Phones, iPads, wall screens and [cast screens](../getting-started/put-it-on-the-wall.md#nest-hub-and-other-smart-displays-dashcast) (a Nest Hub) stay at 100% under Auto. A big screen such as a TV or a large monitor (1920×1080 and up) also draws text and buttons bigger by itself, more the bigger it is, so the Board reads from across the room. Kept on this device only. It works the same in a browser and in the Kinwall app; a paired wall display still can't be pinch-zoomed, and other devices can. |
| **Navigation position** | **Auto**, **Bottom**, **Left** or **Right**: where the tab buttons (Home, Calendar, Chores, Lists, Contacts, Meals, Outings, Trackers, Activities, Rewards, Settings; fewer if some are turned off) sit, as a bottom tab bar or a side rail. Phones use the bottom bar, and a rail down the left side when turned sideways, showing six buttons and **More** (the rest, in a sheet) when there are more than seven. |
| **Keep the screen on** | Stops the screen from dimming and locking while Kinwall is open. On by default on wall screens (including devices with **Use as a wall screen** on) and kids' devices, off on parents' phones and computers, which lock as usual. Shopping mode, Get stuff done and an open recipe keep the screen on either way. On iPad walls, also set Auto-Lock to Never. |
| **Add a Quick Settings tile** | Only in the Kinwall app for Android 13 and later. A tile is a button in the panel you swipe down from the top of the screen. **Add to Groceries** (with Lists on) opens Kinwall ready to add to the Groceries list; **Night screen** starts the [Night screen](#night-screen-on-this-device). Android asks before adding it. |
| **Back to Home when idle** | After 2 minutes without a tap, this screen closes what's open and goes back to Home, on the Board (or to Calendar on today, when **Lock view** is a calendar view), but never while an activity (Paint, the sticker book or an added activity), shopping mode or Get stuff done is open. It waits while someone is typing in a text field or a form has changes that aren't saved yet (a half-made event, or words typed into any form); a kid's or grown-up's own device waits until it's saved, cleared or closed, and the family's shared wall screen at most 10 minutes, then closes the field (and the on-screen keyboard) and goes back anyway, so a form left open doesn't stay on the kitchen screen. If this screen starts offline and cannot check whose device it is, it uses the shared wall's 10-minute limit until it reconnects and knows. With a [pinned checklist](#this-screen), it opens that instead. On a wall screen it also clears the person picked in the header, who until then is the one ticking off chores and voting (see [Calendar](../using/calendar.md#by-family-member)). On by default on wall screens (including devices with **Use as a wall screen** on) and kids' devices, off on parents' phones and computers. |

A paired wall display also locks its own viewport (no pinch-zoom), so it can't be zoomed by a stray touch.

On a phone's bottom bar, only the first four tabs get their own button (**Home**, **Calendar**, **Chores** and **Lists**); the rest sit under a **More** button (⋯) that opens a menu listing them, **Contacts** first. A tablet or wall in portrait (800px wide or more) shows seven tabs before **More**. When the page you're on is one of those under **More**, its icon and name take More's place (it still opens the menu). A wall in portrait (about 1080×1920) draws everything a quarter bigger, like a big landscape screen. On someone's own device, **Me** (their profile) stays on the bar on a kid's device, in place of Lists, and heads the More list on a grown-up's phone.

## Appearance on this device

The card shows this device's look as chips, one per setting (for example "🌊 Ocean", "Aa Medium", "Compact", "🔤 Hyperlegible"). A chip marked 🏠 follows the family's setting, and a line under the chips says so ("🏠 Using the family's"). Tap **Change** under **Appearance on this device** for the settings: Mode, Color scheme, Text size, Density, Typeface and Time format, each starting on **🏠 Use the family's** (or **🏠 The family's**, with its value) to follow the family's setting, plus **Low-stimulation mode**. Time format is **Use the family's**, **12-hour (3:40 PM)** or **24-hour (15:40)**, and its chip (for example "🏠 🕒 12-hour") shows the format in effect. **Clock time zone** is **The family's** (the household timezone, the default) or **This device's**, for a phone or laptop that travels: the clock and date in the header, on the Board and on the Night screen show the device's own zone, while chores, reminders, events and "today" stay on the family's. Typeface opens a sheet with a sample line in each typeface and **Use the family's typeface** first. Color scheme opens the same sheet as the family setting, with **Use the family's scheme** first, the same schemes (including the family's own and **＋ New scheme**), and **Reset this device's appearance** at the bottom to go back to the family's look. See [Appearance](../using/appearance.md#per-device-overrides).

## Time cues

The card shows the cues that are on as chips (for example "Now / Next", "At 10 min", "Every 1 min in the last 5", "Sound"). Tap **Change** under **Time cues** for these:

| Item | Notes |
|---|---|
| **Now / Next** | On by default. What's on now and what's next today, with a countdown, above the calendar on every view except the Board and the Newscast on a wall or a tablet, where the Board's **Today at a glance** has it. On a wall display it hides when nothing is left today. On a phone it's a fixed two-line strip that reads "Nothing more today" when the day is done, so the screen never jumps. Once the next event (or its leave-by) is inside this display's earliest **Transition warning**, the Next row lights up in the accent color, and a screen reader counts down from then (10 minutes when no warnings are set). |
| **Transition warnings** | A calm banner before the next event, or before it's time to leave, such as "Soccer practice in 10 minutes" or "Leave for Soccer practice in 5 minutes". Tap **10 min**, **5 min** or **1 min**, or **Add…** your own time (1 to 120 minutes before; up to 8 times in all). Tap a time you added to remove it. **Repeat as it gets close** adds a warning every few minutes near the end, for example every minute during the last 5, on top of the times you picked. Times the repeat already covers are grayed out. **Off** clears them all. With any warning set, a **Sound** toggle adds a soft chime. Held at night, unless the family turns that off under [Night](general.md#night). |

Everyone handles switching activities differently, so these are per device: a bedroom tablet can count down every minute while the kitchen wall only warns at 10 and 5. For warnings that follow a person to their own phone or tablet, see [Transition reminders](family.md#transition-reminders).

## Night screen on this device

What this screen shows during the family's [night hours](../using/night.md). **Night screen** is **Family's choice** (the default: what a parent picked under [Night](general.md#night) for the whole family) or **This screen's own**, which copies the family's choice as a starting point and then offers the same choices for this screen only: **Clock only** or a slideshow of **Drawings**, **Family photos**, **Google Photos** (once it's connected), **Art (The Met)** and **Nature**, how often the picture changes, brightness, a corner clock and **Clock position**. Back to **Family's choice** drops this screen's own picks. A screen that had picked anything before the family setting existed keeps its picks as its own.

The card shows the choices in effect as chips (for example "Drawings", "Nature", "Every 5 min", "Clock on"); ones that come from the family are marked 🏠. **Preview Night screen** shows it for 20 seconds. The Night screen shows on its own only on wall screens: paired displays, and devices with **Use as a wall screen** on. Wall screens also get a moon button in the header, next to the bell and help, that starts the Night screen right away with these settings and keeps it on until a tap or key press. Home Assistant can start and end it the same way: see [Start it from Home Assistant](../using/night.md#start-it-from-home-assistant).

Google Photos is connected for the whole family under [Night](general.md#night) in the family settings, not here.

## Notifications

This device's push notifications: **Turn on notifications**, **Event reminders**, **Daily summary**, **Chore reminder**, **Include Anyone chores** (off by default; adds shared chores to the daily reminder), **New chores** (off by default; a push when a chore is added for someone this device follows or Anyone, skipping your own additions), **List updates**, **Show medicine names in notifications on this device** (with [medications](../using/medications.md) on; off by default, so reminders say only "Time for Leo's medicine"), **Which family members?** (on a kid's own device, "For Leo and the whole family." instead: it follows only them), **Send test** and **Turn off**. See [Notifications](../using/notifications.md).

While the family's night hours hold reminders, the card says so at the top ("At night (10:00 PM–6:00 AM) some reminders wait until morning"): that's **Hold reminders at night**, under [Night](general.md#night).

In the Kinwall phone app this section instead says how the app's own reminders work, whether countdowns are on (Live Activities on iPhone, ongoing notifications on Android), and, with medications on, **Show medicine names on this device** for the medicine countdown (off by default). On a grown-up's own full-access phone, **Show the kids' doses on this phone** adds the kids' due doses to that countdown (off by default; see [Medications → On the Lock Screen](../using/medications.md#on-the-lock-screen)). On updated push-enabled iPhones, medicine countdowns can also start while the app is closed after the phone registers its choices; notifications and Live Activities must be allowed. In the Android app, with medications on, **Let medicine reminders through Do Not Disturb** opens Android's settings for Kinwall's Medicine notifications, where you turn on **Override Do Not Disturb** (see [Medications → Reminders](../using/medications.md#reminders)).

## Troubleshooting

| Item | Notes |
|---|---|
| **Clear cache and reload** | "Loads the latest version of Kinwall if this device seems stuck on an old one. You stay signed in." It clears caches, asks the service worker to update (without removing it, since push depends on it) and reloads from the network. |
| **Unpair this device** | On displays. Removes the key from this device. You'll need to pair it again from a parent's phone or computer. |

## What a display sees in Settings

A device with a display key gets two tabs:

* **General**: only **Only on this device**. The family settings are for parent devices.
* **Family**: Members and Categories (read-only) and, with Meals on, the usual meal times (read-only). Chore settings are for parent devices.

**Calendars** and **Access** are never shown to a display, not even briefly. Settings shows the display view until the server confirms the device is an admin.

### Push in the phone and tablet app

A current push-enabled app build can receive family messages and the server reminders selected here.
**Send test** confirms whether the server successfully handed the alert to Apple or Google; it does not prove
that the phone displayed it. The app must have notification permission and the server must have
the matching push service configured: APNs for iPhone/iPad, or FCM for a Firebase-enabled Android
build with Google Play services. Event reminders remain local. Medicine and daily chore reminders
switch to server notifications only after the app confirms delivery readiness, avoiding duplicate
local copies. Older apps, ordinary Android builds and unavailable servers continue using local
reminders and the bell feed. Android channel permissions still apply; **New chores** is separate
from the daily **Chores** channel and requires its own Kinwall switch. See [server configuration](../self-hosting/configuration.md#android-push-fcm).

The medicine countdown’s names setting and the separate **Show medicine names in notifications on
this device** setting apply to different surfaces. Both default off. Names sent in a notification
pass through Apple or Google and may appear on the Lock Screen; enable them only deliberately.
