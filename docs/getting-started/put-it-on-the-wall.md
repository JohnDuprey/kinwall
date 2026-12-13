# Put it on the wall

![Board view on the wall iPad](../screenshots/ipad-board.png)

## Native apps

Kinwall for iPhone and iPad is on the App Store, and the Apple Watch app comes with the iPhone app.
See [The Kinwall apps](apps.md) for where to get them and how they sign in. The browser steps
below work on any tablet or phone without an app store.

[![Download on the App Store](../assets/download-on-the-app-store.svg)](https://apps.apple.com/us/app/kinwall/id6825375031)

## 1. Install it as an app (PWA)

Do this first, then pair from the new Home Screen icon. On an iPhone or iPad, a Home Screen app
keeps its own storage, separate from Safari, so a screen paired in a Safari tab would have to be
paired again.

In Safari, open `https://<your-kinwall>`, tap **Share → Add to Home Screen**, then always launch
Kinwall from the home screen icon. It runs full screen with no browser bars. On Android, Chrome's
**Install app** / **Add to Home screen** does the same.

On phones, Kinwall also offers this itself. From the second visit in a browser, a card above the tab bar says **Add Kinwall to your Home Screen**. On Android its **Install** button opens the install dialog; on iPhone and iPad **Show me how** walks through Share → **Add to Home Screen**. **Not now** hides it for 30 days, and it never shows once Kinwall runs from the Home Screen. The same option is always under **Settings → General → This screen → Add to Home Screen**.

## 2. Pair the display

1. On the iPad, open Kinwall from its Home Screen icon and tap **Set up with a code**. It shows **Set up this screen** with a 6-digit code and a QR code. The code is valid for 10 minutes. In the Kinwall app, **Back to sign in** under the code goes back to the app's sign-in screen, where you can also pick another server.
2. Approve it from a parent's phone or computer (a device signed in with a passkey), either way:
   * scan the QR code and tap **Approve as a parent**, or
   * open **Settings → Access → Paired devices → Add a device with a code**, then enter the **Code** and a **Name** (default "Wall screen") and tap **Add device**.

   Either way you also pick **Who uses this device?**:
   * **👪 Everyone (shared screen)** for a kitchen wall. It turns on **Use as a wall screen** by itself.
   * **One person**, by name (say Maya, for her tablet or bedroom screen). The device acts only as Maya and shows only her things, unless **Show the whole family on Maya's devices** (right under the picker) is on. That switch changes all of Maya's devices; it's on by default for grown-ups and off for kids. A grown-up's paired device never opens their [private journal](../using/journal.md#private-journals) or settings. The hint under the picker says what the device will do.

   Anyone who manages Kinwall signs in on their own phone or computer with a passkey (or the Kinwall app with full access) instead, then picks themselves under **Whose device is this?**.

   Only a parent can change it later, under **Settings → Access → Paired devices**.
3. The display shows "You're connected! 🎉" and loads the calendar. It can now use the calendar, chores and lists, but can't manage members, calendar accounts, keys or webhooks.

You can also tap **Enter a key manually** on the sign-in screen and paste any API key.

### Requirements

| | To run Kinwall | To add it to the Home Screen | Push notifications |
|---|---|---|---|
| **iPhone / iPad** | iOS / iPadOS **16.4 or later** for everything; **12 or later** in Safari with basic features (see [Older devices](#older-devices)) | iOS / iPadOS **16.4 or later**, in **Safari**: Share → **Add to Home Screen**. Chrome and Edge also offer it from their Share button. | Only from the Home Screen icon, iOS / iPadOS 16.4 or later |
| **Android** | A current **Chrome**, **Edge**, **Samsung Internet** or **Firefox** | Chrome, Edge or Samsung Internet: **Install app** / **Add to Home screen** (or Kinwall's own **Install** button) | In the browser or installed |
| **Computer** | Chrome or Edge 111+, Firefox 114+, Safari 16.4+ (older versions get the basic-features build) | Optional: the install icon in Chrome's or Edge's address bar | Any browser with Web Push |

### Offline

Once a device has opened Kinwall with a connection, it opens without one too, showing the calendar, chores, lists and meals as they last were. While it can't reach your server, a crossed-out cloud in the header says when that was, such as "Last updated 2:15 PM" (or "Tue 10:05 PM" from an earlier day): beside the cloud on a wall or a tablet held sideways, and when you tap the cloud on a phone. Shopping-list changes and chore ticks made offline wait on the device and sync when the connection returns; other changes need a connection. See [Offline shopping](../using/lists.md#offline-shopping).

Keep the first visit connected for a few seconds so the browser can save the screens for offline use. Settings and other less-used screens load when you open them and are also saved in the background.

* **Browsers and Home Screen apps**: Safari and Chrome on iPhone, iPad and Android, and desktop browsers. Private browsing windows may not keep the offline copy.
* **Older devices** (iOS / iPadOS 12 to 16.3, in a Safari tab): the same, as long as the browser keeps the offline copy.
* **The Kinwall app**: while the app is open, changes made without a connection wait and sync, as in a browser. Opening the app from scratch with no connection needs a version of the app that allows offline start-up.

### Older devices

An old iPad (one stuck on iOS 12 or iPadOS 15, say) can still be a wall display: open Kinwall in **Safari** and use it in the browser tab. Kinwall detects the older browser and loads a compatibility version of the app, so the calendar, events, chores, lists, photos, Paint and settings all work. What's different before iOS / iPadOS 16.4:

* **Not installable.** Home Screen web apps have existed since iOS 11.3, but Kinwall's installed-app features and push notifications need 16.4, so keep it in a Safari tab. The [notification feed](../using/notifications.md#notification-feed) under the bell still shows everything.
* **No push notifications.**
* **Passkeys** need iOS / iPadOS 14.5 or later, and on the oldest versions the passkey buttons don't appear at all. [Pair the display](#2-pair-the-display) from your phone instead (that works on any version), or sign in with a recovery code or **Enter a key manually**.
* **Some visual polish is missing**, mostly before iOS 14.5: spacing between some buttons and chips can be tighter, a few tinted highlights are flat, and form fields use Safari's default look. Relative times ("5 minutes ago") are in English only before iOS 14.
* **Slower first load.** The compatibility version is larger, and an old iPad is slower to start it.

Older than iOS 12 isn't supported.

### Installed vs. in the browser

Installing changes how Kinwall opens, not what it can do. Everything (calendar, events, chores, lists, photos, Paint, settings, the notification bell) works the same in a browser tab. Only these differ:

| | From the Home Screen | In a browser tab |
|---|---|---|
| Screen | Full screen with its own icon, no address bar or tabs | Browser bars and tabs stay visible |
| Push notifications on iPhone / iPad | Yes (iOS 16.4+) | No. Safari tabs can't receive push; the [notification feed](../using/notifications.md#notification-feed) under the bell still shows everything. |
| Push notifications on Android and computers | Yes | Yes |
| The **Add Kinwall to your Home Screen** card | Never shown | Shown on phones from the second visit |

In both cases Kinwall asks the browser to keep the screen awake while it's showing. Browsers without that feature let the screen sleep, so on a wall iPad set **Auto-Lock → Never** (below) either way.

Installed or not, Kinwall needs a connection to your server to save most changes. Without one, it shows what it last saw; see [Offline](#offline).

## 3. Lock the iPad to Kinwall

* **Settings → Display & Brightness → Auto-Lock → Never**.
* **Settings → Accessibility → Guided Access → On**. Open Kinwall and triple-click the side/top button to start it. This keeps the iPad on Kinwall and disables the home gesture.
* Optional: turn on [Night hours](../using/night.md) so the screen shows only a dim clock overnight.

## How the wall display behaves

* After 2 minutes without a touch it goes back to Home (the Board, or Calendar on today when it's locked to a calendar view) and closes any open sheet.
* It checks for changes every 30 seconds (`GET /api/rev`), so edits from phones show up within about 30 seconds.
* When a new version is deployed, a **Kinwall updated — tap to reload** banner appears.
* **Settings** on a display shows **General** (the family cards and this device's cards) and **Family** (Members read-only, Categories). The **Calendars** and **Access** tabs are hidden. See [This screen](../settings/this-display.md).

## Nest Hub and other smart displays (DashCast)

A Google Nest Hub (7", 1024×600), Nest Hub Max (10", 1280×800) or another Cast smart display can show Kinwall too. These displays have no browser of their own: something casts the page to them through [DashCast](https://github.com/madmod/dashcast), a Cast app that opens a web address on the screen. From Home Assistant that's usually [CATT](https://github.com/skorokithakis/catt) (`catt -d "Kitchen display" cast_site <address>`) or the [Continuously Casting Dashboards](https://github.com/b0mbays/continuously_casting_dashboards) integration, which runs CATT for you. The screen stays a touch screen while it shows Kinwall.

1. Cast `https://<your-kinwall>/?screen=cast`. The `?screen=cast` part turns on **cast screen** mode, which this display remembers. Kinwall also turns it on by itself when the display says it's a Cast device, so the address works without it too; `?screen=normal` turns it off again.
2. The first time, the display shows the sign-in screen. Tap **Set up with a code** on the display and approve its code from a parent's phone, as in [Pair the display](#2-pair-the-display). The display keeps its key, so the next cast opens straight on Home.
3. If you like, pick a [Board layout](../using/calendar.md#board-layouts) with fewer cards for this screen (**Settings → General → This screen → Board layout**). Cast screen mode keeps whatever layout the display has.

In cast screen mode Kinwall is drawn bigger, to read from across the kitchen: a bigger clock, Board text and buttons, and a side bar of six big buttons (Home, Calendar, Chores, Lists, Contacts and Meals) with the rest under **More**; **🎟 Outings** is still on Home's toolbar. The Board shares out the screen in its layout's columns instead of scrolling, and is drawn a little smaller when its cards still don't fit. Everything else works as on any wall screen: going back to Home after 2 idle minutes, and the [Night screen](../using/night.md) at night.

A cast page closes after a while (about 10 minutes on a Nest Hub, when nothing is playing) or when someone asks the display for something else. Keep it up with an automation that casts the address again when the display isn't showing it, every few minutes; Continuously Casting Dashboards does this on its own.

## Unpair or replace a display

* On the display: **Settings → General → Troubleshooting → Unpair this device**.
* From a parent's device: **Settings → Access → Paired devices**, then remove the display. It's signed out at once and needs pairing again.
