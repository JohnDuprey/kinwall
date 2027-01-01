# Health

Open **Health** from the main menu on a grown-up’s phone or computer. On a phone, open **More → Health**.

Doctor, dentist and other visits: the date and time, the type (checkup, dentist, specialist, vaccine, sick visit, other), the reason, the doctor or office, notes, measurements (height, weight, temperature, each in the unit you pick) and a follow-up date. Upcoming visits come first, then past ones.

**Whose health** at the top of the page shows **Everyone** or one person: their visits and their medicines, and a visit you add is theirs to start with. With **Everyone**, a new visit asks **Whose visit?** before **Add visit** works (pick a person, or **Family**). Notes are for next steps; keep medical detail out of them. This device remembers the choice, and it starts from the header's member filter when one is set. It doesn't change the header's filter, so the calendar stays as it was.

**Add to calendar** on an upcoming visit adds a normal calendar event, like "🦷 Dentist · Maya", at the visit's time with the office as its location. Only the type and the person go on the calendar; the reason, notes and measurements stay in Health.

**Make it a health visit** goes the other way: open a calendar event, tap **Edit**, and it's at the bottom (parents' devices and a grown-up's own device, with Health on). It opens the Health visit form filled in from the event. The event can come from Google, Outlook, an iCal link or a Kinwall calendar. An event Kinwall can't change has no **Edit**, so **Make it a health visit** is on its sheet instead, under the notes.

* **Date and time**: the event's. An all-day event gives a visit with no time.
* **Whose visit**: the event's person when it has exactly one; otherwise pick one (or Family).
* **Type**: guessed from the title. "Dentist" or "dental" is Dentist; "vaccine", "shot" or "flu" is Vaccine; "checkup", "physical" or "well visit" is Checkup; "sick" or "urgent care" is Sick visit; "Dr." or a specialist ("dermatologist", "allergy", "therapy"…) is Specialist; anything else is Other. Change it before you save.
* **Reason**: the event's title. **Doctor or office**: its location. **Notes**: its notes.

The visit and the event stay linked. The event's sheet then shows **Health visit: Checkup · Maya**, which opens the visit, and the visit shows **Open on the calendar**. The link is kept with the visit, encrypted like the rest of it; nothing about the visit is written to the event, so nothing syncs back to Google or Outlook. If the event moves later, the visit keeps its own date.

**Add from the calendar**, near the top of the Health page, lists the last month's and the next three months' events that look like a visit (the same words as above) and aren't one yet. Pick one to open the same filled-in form. For an event with any other title, open it on the calendar and use **Make it a health visit**.

When [medication reminders](medications.md) are on, the Health page also has **💊 Medicines**: each person's medicines, where parents add and change them, **Show medicine names on shared screens**, and **Delete all medication data**.

## Health stays off the wall

Health stays on phones and computers, never on the wall screen:

* Wall screens and kids’ devices don’t show Health or open links to it.
* The server refuses health entries to display keys: listing them, opening one, adding one or editing one answers **403**, and a list without a kind leaves health out. This holds for the REST API and the MCP tools, whatever app is asking.
* Webhooks (`tracker.changed`) carry only the entry's id and kind, never its fields.
* Connected apps don't see health entries unless a parent allows it in **Settings → Access → Connected apps**. See [MCP server](../integrations/mcp.md#health-entries).
* Health entries are encrypted in the database (the reason, the office, notes and measurements), and never written to the server logs. See [Privacy](../your-data/privacy.md#health-entries).

Keep in mind that a visit you add to the calendar is a normal event, and the calendar is on the wall.

## Turning it off

A parent can turn off **Health** in **Settings → General → Features**. The page and [medication reminders](medications.md) disappear, and saved visits and medicines are kept. See [Features](../settings/general.md#features).

Old bookmarks to the Health tab in Trackers still open Health and keep any visit they point to, on devices that can open Health.

Health entries use the same [REST API](trackers.md#api-and-mcp) and [MCP tools](../integrations/mcp.md#health-entries).
