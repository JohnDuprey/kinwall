# Appearance

With a mouse or trackpad, scrolling pages, lists and sheets leave room beside the scrollbar so
cards, counts and buttons stay clear of it. Tablets with a connected mouse keep this space too.
Touch-only screens keep their usual swipe-to-scroll layout.

![Board view with the Midnight skin](../screenshots/ipad-board-midnight.png)

![Week view in dark mode](../screenshots/ipad-week-dark.png)

Appearance works on two levels:

* **Household**: **Settings → General → Appearance for the family**. It applies to every device, and it's also used on the sign-in and pairing screens before a device has a key.
* **Per device**: **Settings → General**, tap **Change** under **Appearance on this device**. It overrides the household value on this device only.

## Household settings

The night hours (walls resting, reminders held) are a separate card, right after Appearance for the family. See [Night](night.md).

| Setting | Options | Default |
|---|---|---|
| **Mode** | Light, Dark, Auto (follows the device's system setting), Scheduled | Auto |
| **Dark hours** (Scheduled) | **Same as night** (the family's [night hours](night.md)) or **Their own times**: **Dark from** and **Dark to**, a window that can cross midnight. | Their own times, 20:00 → 07:00 |
| **Color scheme** | Seasonal, one of eighteen skins, or one of the family's own schemes. See [Color schemes](#color-schemes). | Peacock (families set up before keep the look they had: Peach, Sage or Eucalyptus) |
| **Typeface** | Default (Nunito), Hyperlegible, Dyslexia-friendly, Modern, Playful, Storybook or Handwritten. See [Typeface](#typeface). | Default (Nunito) |
| **Text size** | Small, Medium, Large, Extra large | Medium |
| **Density** | **Comfortable**: roomy, made to read across the room. **Compact**: fits more on every screen, on a phone, tablet or wall: tighter spacing and lighter cards, shorter hour rows in the time grid, smaller choice buttons (still easy to tap) and shorter forms in add and edit sheets; on a phone, smaller secondary text too. **Icon-first** (per device only): bigger emoji and faces, lighter words. A tablet on its side that's shorter than an iPad (under about 760 pixels tall, like a 10" Android tablet) and a phone on its side always use compact sizes, so the header leaves the screen to the calendar, chores and lists. A parent's own phone is Compact unless its text size is Large or Extra large; pick **Comfortable** under Density on that phone for more room. Wall screens, tablets and kids' devices follow the family, and any device can pick its own under **Appearance on this device**. | Comfortable |

Changes save as you make them, and other devices pick them up within about 30 seconds.

### Dark schedule

**Scheduled** switches to dark between **Dark from** and **Dark to** in the device's local time, and it re-checks every minute. It's a good fit for a wall display that should dim in the evening without going dark all day. **Dark hours: Same as night** uses the family's [night hours](night.md) instead, so there's one time to set; while the night hours are off it uses its own times. API: `darkWithNight` in `PATCH /api/settings` (`darkFrom` / `darkTo` then read as the night hours). **Auto** follows the operating system's light/dark setting instead.

## Per-device overrides

Under **Appearance on this device** (tap **Change**). It's the one card for this device's look; the family's **Appearance** card only notes that this device changes some of it.

* **Mode**, **Text size** and **Density** are menus. The first option is **🏠 Use the family's (*current value*)**, which follows the family setting. On a parent's phone, Density's first option is **Phone default (Compact)** instead.
* **Color scheme** opens the same sheet as the household setting, with **Use the family's scheme** first, which follows the family setting. The family's own schemes are there too. See [Color schemes](#color-schemes).
* **Typeface** opens the same sheet as the household setting, with **Use the family's typeface** first, which follows the family setting. While it does, the row reads **🏠 The family's (*typeface*)**; the color scheme row does the same. See [Typeface](#typeface).
* **Low-stimulation mode**: a toggle that reduces motion and visual noise on this device.

**Reset this device's appearance**, at the bottom of the Color scheme sheet, puts mode, color scheme, text size, density, typeface and low-stimulation mode back to the family's settings on this device. It asks first.

Overrides are saved in the browser's local storage on that device. They're never sent to the server and aren't in exports. A kitchen iPad can use Extra large text and the Midnight scheme while phones stay on the household defaults.

**Navigation position** (Auto, Bottom, Left, Right) for tablets and desktops is in the **This screen** card. Phones use the bottom bar, and a rail down the left side when turned sideways. Side menus on tablets and larger screens keep the destinations that fit and put the rest in **More**, which opens a sheet. This adjusts when you rotate the device or change text size. See [This device](../settings/this-display.md).

While the on-screen keyboard is up, the header, tabs and rail step aside so the field you're typing in, its label and its **Save** or **Add** button fit in what's left, and the navigation stays where it was (a tablet on its side doesn't switch to the phone layout). On a phone on its side, a sheet scrolls as one, with its buttons kept on the bottom edge. Fields stay below the phone’s status bar and above the keyboard, including the add bar on to-do and pantry lists. The round **+** button stays, a little smaller, just above the keyboard, so you can add something (a recipe you just searched for, say) without closing it first. Everything comes back when the keyboard goes away.

## Choosing a setting

A few short choices appear side by side. Longer lists, people, calendars and categories open a sheet: tap the current value, then tap a choice. Long lists include search. A check marks the current choice, and **Done** closes the sheet. Controls work with a keyboard too: use Tab to reach a field, arrow keys to move between short choices, or Enter to open a sheet.

## Typeface

Tap the **Typeface** row (it shows the current typeface in itself) to open the **Typeface** sheet: Default ([Nunito](https://github.com/googlefonts/nunito)), Hyperlegible ([Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/)), Dyslexia-friendly ([Lexend](https://www.lexend.com)), Modern ([Figtree](https://github.com/erikdkennedy/figtree)), Playful ([Fredoka](https://github.com/hafontia/Fredoka-One)), Storybook ([Literata](https://github.com/googlefonts/literata)) or Handwritten ([Kalam](https://github.com/itfoundry/kalam)). All are open-source typefaces bundled with Kinwall; see [Credits](../contributing/credits.md#typefaces). Each card shows a sample line in that typeface and what it's good for. Tap one to use it right away, then **Done**. Every typeface is bundled with Kinwall and served by your own server (no requests to Google or other font services); a device downloads one only when it opens the sheet or uses it.

The household picks one for every device under **Appearance**. A device follows it unless it picks its own under **Appearance on this device**, so a kid's tablet can use Dyslexia-friendly while the rest of the family uses Storybook. A device that picked a typeface before the family setting existed keeps it; a device left on Default follows the family.

## Color schemes

<img src="../screenshots/ipad-schemes.png" width="420" alt="The Color scheme sheet, showing the Modern group with Peacock, the default, selected. Preview cards are grouped as Automatic, Everyday, Modern, Seasons, Holidays and Your schemes" />

A color scheme (a "skin") changes the whole palette: backgrounds, cards, text and accent. The household picks one for every device under **Appearance**. Any device can follow it or pick its own under **Appearance on this device**, so the kitchen wall can use Midnight while phones keep the family's scheme.

Tap the **Color scheme** row (it shows the current scheme and a light and dark swatch) to open the **Color scheme** sheet. Each scheme is a card with a tiny preview of the Board in light mode and dark mode side by side, drawn from the scheme's real colors, plus a one-line description. Tap a card to use it right away. The sheet stays open so you can compare, and the current one has a check and an outline. Tap **Done** when you're happy. On a keyboard, Tab or the arrow keys move between cards.

There are eighteen skins, each with its own light and dark palette:

| Skin | Notes |
|---|---|
| 🍑 Peach | Warm cream with a coral accent, and cocoa brown in dark mode. The first default look. |
| 🌿 Meadow | Soft greens, with a grass-green accent. |
| 🍂 Autumn, ❄️ Winter, 🌸 Spring, ☀️ Summer | The four seasons. |
| 🌊 Ocean, 💜 Lavender | |
| 🌌 Midnight | A deep navy that looks the same in light and dark mode. |
| 🦚 Peacock, 🍃 Eucalyptus, 🩶 Slate, 🖋️ Ink, 🪴 Sage, ✏️ Graphite, 🫐 Berry | **Modern**. Peacock is the default look for a new family (Eucalyptus and Sage were before it). All seven are clean and calm, with backgrounds and cards softly tinted in the scheme's color (peacock blue, gray-teal, blue-gray, navy, sage green, pencil gray, blueberry) and one clear accent: deep peacock (sky blue in dark mode), deep blue-green, blue, orange, green, red and violet. |
| 🎃 Harvest, 🎄 Festive | For the holidays. |

Every skin meets WCAG AA contrast (4.5:1) for text on its backgrounds.

**Seasonal** changes the scheme through the year for you:

* Winter: December to February
* Spring: March to May
* Summer: June to August
* Autumn: September to November
* Harvest takes over from November 15 to 30, and Festive from December 15 to January 2.

It checks once an hour, so it switches on the same day a season changes.

**Seasonal**'s card says which skin it's using now, for example "Changes with the season. Now: Autumn".

**Reset colors to Peacock**, at the bottom of the household sheet, sets the family back to the default look. If the family still has custom colors from an earlier version, it asks first, since those go too.

## Your own color schemes

![The New color scheme sheet, with light and dark mode side by side and every contrast check passing](../screenshots/ipad-scheme-editor.png)

Open the **Color scheme** sheet and tap **＋ New scheme** (under **Your schemes**) to make a scheme of your own. It starts as a copy of the scheme you're on, and opens in a sheet with both modes side by side:

* **Light mode** and **Dark mode** each have **Background**, **Cards**, **Text** and **Accent**, plus a live preview of a card.
* The softer background, borders and dim text are worked out from your colors.
* Each mode shows four contrast checks: text and dim text, on the background and on cards. **Save and use** stays off until every check reaches 4.5:1 in both modes, so a saved scheme is readable whatever the time of day. Accent buttons adjust themselves so their labels stay readable.

Give it a name and an emoji and save. The scheme is saved for the whole family and appears under **Your schemes** in the sheet on every device, with its own preview card. A wall screen or kid's device can make one too (it's added to the family's list and used on that device), but only parent devices can edit or delete the family's schemes or choose the family's scheme. On a parent device, **Manage** (under **Your schemes** in the sheet) lists the family's saved schemes, each with **Edit** and **Delete**, so you can change or remove one without selecting it:

* Made from **Appearance**, it becomes the family's scheme.
* Made from **Appearance on this device**, only this device switches to it. Other devices can still pick it.

The same contrast rule applies to schemes saved through the [REST API](../integrations/rest-api.md) or the [MCP server](../integrations/mcp.md), so a family's schemes are always readable.

**＋ New scheme** starts from the scheme you're on. Deleting a scheme (in the sheet) moves any screen using it back to Peacock. A family can keep up to 10 schemes.

### Custom colors from an earlier version

Kinwall used to let you set single custom colors on top of a scheme, the same in light and dark mode, and pick a light and a dark background (Warm, White, Gray or Sage; Cocoa, Charcoal or Midnight). If you set any of these, a note under the Color scheme row says so. Old backgrounds no longer show, so Peach always looks like its swatch. Leftover custom colors still apply until you choose:

* **Save as a scheme** opens the editor with those colors (and the old background, if you had one) so you can check both modes and save them as a scheme.
* **Remove them** goes back to the plain scheme.

Low-stimulation mode always uses the scheme's own backgrounds, cards and text, without any leftover custom colors from an earlier version.
