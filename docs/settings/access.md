# Settings → Access

*Only on a parent's device.* This tab is hidden on wall screens and other paired devices. It's everything about who and what can reach your Kinwall. Chips at the top jump to each card. [Connected apps](#connected-apps), [API Keys](#api-keys) and [Webhooks](#webhooks) are folded under **Advanced: connected apps, API keys and webhooks** (a chip, a link or a search opens it), and each starts with one plain sentence on what it's for.

When you have only one way in, a banner at the top suggests a second parent device (**Parent devices**) or **Recovery codes**. **Not now** hides it for 30 days on that device.

## Paired devices

Wall screens and people's own tablets or phones, paired with a code. They can use the calendar, chores and lists, but not settings. On chores, a paired device ticks them off and undoes that; adding, editing and deleting chores needs a parent's device. A [helper](family.md#helpers)'s phone is always a paired device: a parent's (full-access) device can't belong to a helper.

Parents don't pair their own phones: they sign in with a passkey instead, then pick themselves under [This device](this-display.md#this-device). Those are listed under [Parent devices](#parent-devices).

### Pairing a device

**Add a device with a code** opens a sheet asking for the 6-digit **Code** shown on the screen, a **Name** and **Who uses this device?**, then **Add device**. Scanning the screen's QR code with your phone works too; after approval, **Back to Kinwall** returns to Kinwall.

* **👪 Everyone (shared screen)**: a wall screen everyone shares. The screen turns on **Use as a wall screen** by itself. The hint says "Shows the whole family. Anyone can tick chores here."
* **One person** (any family member, by name): their own device. It does things only as them (their chores, their notes) and never changes settings. It credits "Anyone" chores done there to them. It shows only their things, unless **Show the whole family on Maya's devices** (right under the picker) is on. That's the same setting as **Their own devices show the whole family** in [Settings → Family](family.md#members), so it changes all their devices ("This changes all of Maya's devices, not just this one."); it's on by default for grown-ups and off for kids. The hint under the picker says what the device will do ("Maya's own device. It does things only as Maya. It shows only Maya's things.").

**Private journals:** a kid's own device opens that kid's [private journal](../using/journal.md#private-journals). A grown-up's paired device never opens theirs, so whoever approves a code can't read it; only the grown-up's own passkey phone does. Pairing a device for someone, or changing whose it is, is logged in [Security activity](#security-activity). For a grown-up, it also adds a 🔒 note to their own devices ("Maya's phone now belongs to Maya").

### Unpairing this browser

**Settings → This display → Unpair this device** forgets this browser's sign-in and offline copies.
For a browser paired since this update, it also ends that browser's own key on the server when
reachable. Pasted keys, older pairings without a recorded origin, and keys linked to widgets or
a Watch are kept. If the server is unreachable, unpairing still finishes locally; a parent can
remove the old device under **Settings → Access** later.

### The device list

The list is grouped into **Shared screens**, **Personal devices** (each one's picker says whose), and **Not set yet** for screens paired before Kinwall asked whose they were. The device itself can't change whose it is; each one in the list has a picker to change it here, and a change says what the device is now ("Kitchen wall is now Maya's device" or "… is now shared by everyone"). Removing a device signs it out.

A phone's widgets and Apple Watch aren't paired devices: they show indented under the phone, app sign-in or [API key](#api-keys) that made them, and removing or disconnecting that signs them out too. Ones whose phone isn't listed (most were made before Kinwall kept track of their phone) show at the bottom under **Widgets and Watch**; they keep working, and you can remove any you don't recognize (the phone makes new ones when it signs in again).

Keys for scripts are under [API Keys](#api-keys) and apps under [Connected apps](#connected-apps). See [Put it on the wall](../getting-started/put-it-on-the-wall.md).

### What a paired device can change on the calendar

* A **kid's device** (one that belongs to a member) can add, change and delete events only on calendars that are for that member (**Members** in **Settings → Calendars → Edit calendar**). Everyone else's events are read-only there, and without a calendar of their own the kid can't add events. Its widgets and Apple Watch follow the same rule.
* A **Shared** wall screen can change events on any calendar.
* Either way, a calendar with **Wall screens and kids' devices can edit** turned off is read-only on every display. Parents' devices are never limited.

See [Who can change events](../using/events.md#who-can-change-events).

## Send a family message

**Send a message** (Title, Message, To, **Send now**) pushes a one-off message. See [Notifications](../using/notifications.md#sending-a-message-now). Below it, **Devices with notifications** lists every device that has turned on push, with when it was added and when it last received a notification; you can remove devices there. With Messages turned off under [Features](general.md#features), the card is called **Devices with notifications** and holds just the list.

## Parent devices

Phones and computers that sign in with a passkey. Parents (admins) can change everything. **Add a passkey on this phone or computer**, **Use a security key or another device**, **Add another parent's phone or computer** (a QR code to scan there), rename, remove, and **Sign out**. See [Sign-in & security](../using/sign-in-and-security.md#passkeys).

## Recovery codes

"*N* of 8 left", **Generate recovery codes** or **Generate new codes**. See [Sign-in & security](../using/sign-in-and-security.md#recovery-codes).

## Connected apps

Apps connected through OAuth sign-in, such as an MCP-compatible client pointed at `https://<your-kinwall>/mcp` or the Kinwall app on a phone. Each shows **Full access** or **Everyday access**, when it was connected and when it was last used. Delete one to disconnect it ("It will need to be approved again to use Kinwall"). A connected app can't make itself keys, passkeys or recovery codes, so disconnecting it ends its access. The Kinwall app is the exception: it's a parent's or kid's own device. See [MCP server](../integrations/mcp.md#what-connected-apps-cant-do).

The Kinwall app also has a picker for whose device it is: **Anyone (whole family)** or one member, chosen on the consent screen ("Whose device is this?") and changeable here. What it does depends on the access:

* **Everyday access** (a phone for someone who doesn't manage Kinwall): like a paired display. The app shows only that person's events, chores and lists, or everyone's when their own devices show the whole family; picking someone on the consent screen offers the same switch. On a grown-up's it never opens their private journal.
* **Full access** (a parent's phone): nothing is locked. The family filter starts on everyone and every member stays selectable. The owner is used for personal defaults, such as who notes are posted as and whose sticker book opens first, and it opens that grown-up's [private journal](../using/journal.md#private-journals) (only a grown-up's: a kid's journal never opens as private on a full-access phone).

The widgets and Apple Watch key the app makes from that sign-in follow it on a kid's device (everyday access), so they show only that child. On a parent's phone (full access) the widgets are **Shared** and show the whole family, without opening anyone's private journal or check-ins. The Apple Watch follows the person chosen here, so a parent who picks themselves gets their own check-in on their Watch. They're listed under the app, as a line per key (**🧩 Widgets on iPhone**, **⌚ Apple Watch**), each with a remove button in case a phone is lost; disconnecting the app removes them too. An app signed in before this option shows **Anyone** until you pick someone. The phone you are using is marked **This device** and shows whose it is; change it from another parent device. Other connected apps (MCP clients, for example) have no owner.

### Let connected apps see health entries

Off by default. While it's off, connected apps can't read or change the [Health](../using/trackers.md#health-) tracker: over MCP, whatever key it uses, and with a connected app's sign-in on the REST API, health entries are left out of lists and exports, and asking for one, adding, editing or deleting one is refused. Turn it on to let them work with health entries the way a parent's device does. Only a parent's own device can change it, never a connected app. Kinwall's own phone app and API keys you created below count as the family's own devices on the REST API and aren't affected. See [MCP server](../integrations/mcp.md#health-entries).

### Let connected apps manage trip booking details

What connected apps with **Full access** may do with a trip's [booking details](../using/trips.md#booking-details) (confirmation numbers, booking links, addresses, host contacts, door codes, arrival notes):

* **Off** (the default): nothing. They don't see booking details and can't save them.
* **Add and update**: they can save booking details, for example a confirmation number from an email you forward to an assistant. They see only which details are filled in, never what they say, and they can't overwrite or clear a detail that's already filled in unless they ask to replace it.
* **Read and update**: they can also read booking details, except door codes and arrival notes, which they can save but never read back. A leg's private notes are readable too. Whatever an app reads goes to the company behind that app.

This works over MCP, whatever key it uses, and with a connected app's sign-in on the REST API. Apps with **Everyday access** never get booking details. Each trip's own settings still apply: a surprise trip stays hidden from connected apps unless **Connected apps can see it** is on for it, and an app can't change who sees a trip or its booking details. Only a parent's device with full access can change this, never a connected app or a wall screen, and each change is listed in [Security activity](#security-activity). A backup doesn't include this setting, and restoring one leaves it as it is. See [MCP server](../integrations/mcp.md#booking-details).

## API Keys

Admin keys for scripts and automations. **New admin key** shows the key once, with **Copy key**. Each key has a picker for who it belongs to: **Anyone (whole family)** or a grown-up, whose [private journal](../using/journal.md#private-journals) it then opens ([Security activity](#security-activity) says so, and so does a 🔒 note on their own devices). Display keys are managed under **Paired devices** instead. See [REST API](../integrations/rest-api.md).

## Webhooks

**New webhook**: a **URL** and the **Events** to send (chips for the event types), then **Add webhook**. Its signing secret is shown once, with **Copy**. **Rotate secret** replaces it (the new one is also shown once); delete from the list. See [Webhooks](../integrations/webhooks.md).

## Security activity

The family's security log, on parent devices only: passkeys added, renamed or removed, sign-ins and sign-outs, recovery codes made or used, devices paired, whose device something is, who is marked a grown-up, API and widgets keys, connected apps, the Night PIN and private journal changes. The card shows the latest event ("Passkey "iPhone" added · 9:00 AM", or "Nothing yet") and **View**, which opens the whole log in a sheet: a search box (a passkey, key, device or app name, who did it, or any word in the event), chips to show **All**, **Sign-ins** (sign-ins, sign-outs and recovery codes), **Passkeys**, **Devices** (paired devices and widgets), **Keys & apps**, **PIN** or **Journal**, and the events grouped by day (**Today**, **Yesterday**, **Tue, Sep 29**), each saying what happened, who did it and when ("Passkey "iPhone" added by 🦊 Alex · 4:12 PM"). Older ones load as you scroll, or with **Load more**. Search and the chips cover the whole year, not just what's loaded. Kept a year, up to 500, and it can't be cleared. A new passkey and a recovery-code sign-in also push to parents' phones. See [Sign-in & security](../using/sign-in-and-security.md#security-activity).

## Your data

* **Download export**: everything your family entered, as one JSON file.
* **Import from a Kinwall export**: merges a file back in, after a confirmation that lists what it contains.
* **Manage or delete this family**: only when your host set `HOST_PORTAL_URL`.
* **Deleting your family's data**: without `HOST_PORTAL_URL` (self-hosted), parents' devices see how to delete the family where Kinwall runs (Docker, Cloudflare or Home Assistant), with a link to [Deleting everything](../your-data/deleting-everything.md).

See [Export & import](../your-data/export-import.md).

## Hosting activity

This section appears only when someone hosts Kinwall for you *and* has acted on your family's instance, for example a restore, a migration or a deletion notice. It lists each action, how long ago it happened and any detail. Kinwall itself never writes these entries, so self-hosters never see this section. API: `GET /api/host-events` (the last 100).
