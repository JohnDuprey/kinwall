# Routine mode (development preview)

With matching iOS builds, changes from a parent's phone can also trigger background refresh on
the child's iPad. Apple controls delivery, so it may take time or require opening Kinwall. The
app also checks during its periodic background refresh. Local schedule cutoffs still apply when
a remote update has not arrived. A notification cannot unlock apps by itself: the device checks
the family's current policy and approved chores first.

Open **Chores → Free time**. In **Settings → Family → Routine mode**, a parent picks a child, enables routine mode, and sets its start and free-time end times in the family's timezone. By default, all active chores assigned to that child and due today must
have approved completions. Pending parent approvals do not count. Shared chores are excluded;
a day without assigned chores is free until the cutoff. Undoing a completion re-locks apps at
the next successful check. Each new day uses that day's chores. Turning chores off also turns
routine mode off.

This first version has no points exchange, reading verification, parent override timer or daily
screen-time allowance. A parent can turn routine mode off. Existing timed chores and activity
chores can supply the requirements. Policies are opt-in and the migration does not alter existing
family data.

Home shows a **Free time** indicator below the chores summary for children whose routine is on.
It uses the required chores and schedule, including approvals and the evening cutoff. A parent's
view shows each visible child's status; a child's device shows only their own. Tap the indicator
to open that child's Free time page. **Back** returns to Home when opened there, or to
Chores when opened from Chores. Your browser's Back button works the same way. Opening a
direct Free time link uses Home as the fallback for the on-screen Back button.
If a status cannot be refreshed, it asks you to check Free time rather than claiming apps are
available from an old decision. Home pauses status checks
while the page is hidden and refreshes them when you return.

## iPhone and iPad setup

Use the matching kinwall-mobile routine-mode development build (iOS/iPadOS 17+).

1. Pair Kinwall on the child's iPhone or iPad to that child. The device must use the child's
   child or teen Apple Account in your Apple Family Sharing group.
2. On that device, open **Settings → Family → Routine mode** and tap **Approve Screen Time with a grown-up**.
   Complete Apple's parental authorization. Signing into Kinwall as a parent does not change
   the device's Apple Account.
3. On the parent's iPhone or iPad in the same Apple Family Sharing group, open
   **Settings → Family → Routine mode**, choose the child, wait for the app mode and website settings to show **Saved**,
   then tap **Choose apps for [child]**. Choose apps/categories to pause and individual apps to
   keep available. In all-apps mode the picker chooses the exceptions.
4. Save the picker and open Kinwall on the child's device to receive the choices. Each child
   has separate choices. Other devices paired to the same child receive the same choices after
   they authorize and connect. Parent settings show each device's last delivery report.

### One-time chore requirements

Completed one-time chores are hidden from the selection list after approval. Selecting a one-time
chore saves its name for this child: future one-time chores with that name are required when due.
Capitalization and extra spaces do not matter; similar names do not match. Repeating chores keep
their own schedule and are selected by identity, even if their names match.

The saved names remain under **One-time chore names**, so parents can uncheck a requirement
after the original chore has been completed or archived. Undoing completion makes the original
chore selectable again. A completion awaiting approval is still unfinished.

Migration 0131 adds an empty name-rule column. It does not rewrite chores, completion history,
or existing policies. Existing selected one-time IDs are interpreted as name rules when read;
the next settings save stores those names explicitly.

### Stop managing one device

On a parent's device, open **Settings → Family → Routine mode**, choose the child, and
choose **Stop managing** beside the device. Confirm the request, then open Kinwall on that
device. It removes Kinwall's app and website restrictions, cancels its routine schedules,
and revokes Kinwall's Screen Time authorization. The device remains paired to Kinwall.
Other devices and the child's routine settings are unchanged.

An offline device shows the removal as pending until it connects and acknowledges it.
Choose **Set up again** to permit enrollment again, then approve Screen Time on the child's
device, then choose its apps again from the parent's phone. Revoking authorization makes
the previous app selection unusable on this device. Children cannot stop management or re-enroll themselves from Kinwall.

Migration 0130 adds an empty per-device command table. It does not change any existing
enrollment or policy; only an explicit parent action saves a command.

The parent's picker does not request child authorization on the parent's own phone or apply
restrictions there. Apple may list apps from multiple authorized children in the Family Sharing
group; the selected Kinwall child determines who receives the saved choices. Keep Kinwall,
school tools, communication and essential apps available. With allowed websites on, explicitly
choose Safari or the school browser under **Keep available**.

Apple app selections stay opaque. Native code sends them directly to the child's per-member
server record, encrypted with the family's key at rest. App names and tokens are not passed to
the web page or MCP. Only parents can save choices; a paired child can fetch only its own.
Device status reports say whether the latest choices were received, not whether an offline
device is currently enforcing them. Older apps need an update for this flow.

The native shell fetches the child's decision from the server rather than trusting completion or
unlock claims from the web page. It checks every 15 seconds while active and on return. A local
Device Activity monitor re-locks at the cutoff while Kinwall is closed. Unlocking after a parent
approves a chore may require opening Kinwall if Apple's background delivery has not arrived.
Offline devices keep the last decision until its cutoff; changes made elsewhere take effect on
the next successful check. Revoked authorization and tamper resistance need physical-device QA.

The simulator exposes a clearly labeled preview and sample Games/Videos selection. The routine,
chores and approval screens work there, but simulator status is not proof of real app shielding
or Family Sharing authorization. The development demo uses fictional family data only.

The app and its Screen Time extensions (`family.kinwall.app.routine-monitor`,
`family.kinwall.app.routine-shield`) need the Family Controls capability. Apple's distribution
request was needed only once for the team; each new bundle ID then just has the capability ticked. The shared App Group is
`group.family.kinwall.routine`. Existing bundle identifiers and signing teams are unchanged.

## School access

A parent can choose **Only allowed websites** and list allowed hosts, one per line. For example,
`clever.com`, `www.clever.com` and `student.freckle.com`. Full HTTPS links are normalized to host
names; credentials, query strings, ports and wildcards are rejected. Up to 40 hosts can be saved.
When this option is on, routine mode filters other web browsing while keeping the listed sites
available. Schoolwork completion is still handled by chores and approvals, not browsing history.

In **Choose apps on this device**, use **Keep available** to select individual apps such as Safari,
the school browser and essential tools. These app exceptions win over both selected app blocks
and selected entertainment categories. Selecting a website cannot unblock a browser app; both
parts of setup matter. Kinwall keeps its connected server host available so its own web interface
is not caught by the school-only website filter. A separate parent-managed Screen Time policy
can still impose stricter restrictions.

Schools using Clever may redirect to Google, Microsoft or a district sign-in host. Add the actual
school login and resource hosts needed by your school rather than allowing all of google.com or
microsoft.com. The examples are starting points, not complete integration allowlists. Test real
school login and content on the child's physical device; simulator browsing is not filtered.
School access remains available after the evening cutoff under this policy. Turning routine mode
off or earning free time clears Kinwall's routine website filter.

In Settings, each allowed host has a **Show in website links** choice. Only selected hosts appear
on the child’s routine page; unchecked hosts remain permitted by the website filter. For example,
show Clever as the starting link and hide Freckle when school access must begin through Clever.
All links can be hidden without changing website permissions.

## Schedules

Each child has a separate schedule. Choose **Same times every day**, or **Customize by day**
and enable overrides for individual days. Days without overrides use the daily times. The start
must be earlier than the end on the same day; overnight windows are not supported.
Changes save automatically for each child. Typing pauses briefly before saving, and switching
children finishes the previous child's pending save. The status shows **Saving…** and then
**Saved** only after reading the policy back from the server. Invalid or unfinished times and
website addresses stay in the editor with a message; failed requests keep the edits and offer
**Try again**. Changes for one child never submit the other child's form. Changing between all assigned chores
and selected chores saves the committed choice and keeps the required-chore list open.
Before the start, apps are available. From the start, approved chores unlock free time until
the end, when apps pause for the night. The family timezone determines the day and times.
A local monitor closes a grant at the start or end boundary. Open Kinwall to refresh the decision
at the start, including on days with no chores. Existing preview policies start at midnight
until a parent sets a later start.

Website access has two options: **Allow all websites** and **Only allowed websites**. Website
permissions come from these settings; the native app picker is for apps and categories.

## App choices

**Pause all apps except allowed apps** works without saving a picker selection. With no exceptions,
Kinwall remains available and other apps are paused while the child's routine is locked. A saved
picker selection is required only for **Pause selected apps and categories**. Turning routine mode
off clears restrictions even when no app choices have been saved.

Screen Time authorization, connection status and device checks live in **Settings → Family**
on the child's device. The daily Free time page shows chores and unlock progress.

The child's page is titled **Free time**. The status card below it shows whether the routine is
off, waiting for chores, available, or finished for the day; the page title is not an unlock status.

Each child can use **Pause selected apps and categories** or **Pause all apps except allowed apps**.
The native picker accepts both categories and individual apps in the first mode. Individual apps
in **Keep available** take priority over both selected apps and category restrictions in either
mode. In all-apps mode Apple automatically exempts Kinwall. When **Only allowed websites** is on,
select Safari or the school browser in **Keep available**; Apple does not let Kinwall identify
Safari automatically from the private picker tokens. Other Screen Time policies may still restrict it.

The browser demo includes a sample app picker and shows which apps would be paused by the saved
mode and current sample selections. Choices are separate per child, reset on reload, and do not
control actual apps. The iOS simulator also offers sample categories and allowed apps. Real app
selection and shielding still need a physical device; cross-device app-selection sync is not built yet.

**Try the demo** in the iPhone and iPad app goes further on a real device: **Chores → Free time**
walks through it for Maya. **Approve Screen Time with a grown-up** shows Apple's own prompt (the
demo uses individual approval, so one device plays both parts; families use child approval on
the child's device). Then, as the parent, **Choose apps for Maya** opens Apple's app picker, and
**See it as Maya** switches the demo to Maya's own view of Free time (ending any sample bonus Free
time first), where her chosen apps are really paused until her sample chores are done; finish them
there or with **Back to the parent view** (ticking off and approving them as a grown-up), and the
apps unlock. Settings → Family → Routine mode shows the saved app choices and what the device last
reported, kept on this device until you leave the demo. The sample app preview shows only when
Apple's picker isn't in use: if Apple's prompt is declined, the demo continues as a preview with
sample apps and blocks nothing. Leaving the demo removes every restriction it set.

## Bonus Free time

Free time can be added on top of what chores earn, two ways. Both work on all of a child's devices
(iPhone, iPad, Mac), and the minutes count down whether or not the device is in use.

* **From a grown-up.** On a parent's device, open **Chores → Free time**, pick the child, and tap
  **+15 min**, **+30 min** or **+60 min** under **Give … more Free time**. It starts now when apps
  are paused, even before chores are done or after bedtime, or right after the Free time the child
  already has. It always ends by midnight. Today's windows are listed with **End now**, which stops
  one straight away. Later windows joined to it move earlier, so Free time continues without a gap.
  The child's devices get a notification, which also brings the new time across
  quickly. REST: `POST /api/routine-mode/{memberId}/bonus { minutes }`; MCP: `grant_free_time`.
* **From a [Free time reward](rewards.md#free-time-rewards).** The kid buys minutes with points,
  and they're saved until the kid taps **Use now**.

In each child's settings, **Free time rewards** sets the limits for reward minutes (a grown-up's
own grants ignore them):

| Setting | Default | What it does |
|---|---|---|
| **Reward Free time can last until** | Empty: one hour after free time ends | The latest reward minutes can run. Set it to the free time end to keep rewards before bedtime. |
| **Can be used before chores are done** | Off | Off: rewards add to Free time chores have earned. On: a kid can use them before chores are done. |
| **Most reward minutes a day** | 60 | How many reward minutes a child can start in one day. Empty: no limit. A whole reward must fit within the remaining limit and before the latest time; otherwise it stays saved. |

While bonus time is the only reason apps are open, the Free time page says **Bonus Free time until
4:10 PM**, and the decision's `reason` is `bonus`. When bonus time runs past the end time, "Free
time ends at" includes it.

On iPhone and iPad, an older Kinwall on the child's device pauses apps again at the usual end
time, ending bonus time that runs past it early. Update Kinwall on the child's device.

## Required chores

In each child’s settings, choose **All assigned chores due today** (the default) or **Selected chores**.
The chips include all active chores assigned to that child, including recurring chores that
are not due today. Only selected chores due on the current household day count toward the routine.
Completions must be approved; pending approvals still wait for a grown-up. Other assigned chores
remain on the child’s chore list but do not prevent free time. Inactive, archived, deleted or
reassigned chores stop counting. Selecting no chores makes access depend on the schedule alone.
Shared chores cannot be selected.

Pick the child with their chip at the top of **Routine mode** (only kids are listed, never grown-ups or helpers). Required chores are toggle chips: tap one to require it, tap it again to stop. Routine settings use checkable rows to choose apps, categories and websites. Each day’s **Use different times** switch opens its own time fields.
