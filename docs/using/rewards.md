# Rewards

Rewards are things your family decides chore points can buy: pick the movie, an ice cream trip, 15 minutes of screen time. The short version: **earn points on Chores, spend them on Rewards.** A parent sets rewards up, and each person spends their own [points](chores.md#points-to-spend) on them, or on sticker packs for the [sticker book](activities.md#sticker-book).

Rewards go with **Chores & points**, and have their own **Rewards** switch in **Settings → Family → Chores** (on by default). If a parent turns either off, Rewards disappears everywhere (the menu item, the Board's reward goals and requests count, rewards in Newscast and reward-request notifications) and nobody can spend points on rewards. Nothing is deleted.

## Where to find them

* **Rewards** in the main menu. On a phone it's under **More**; on a wall screen or tablet it's in the side rail.
* On **Chores**: **🎁 Rewards** next to the date, or the "⭐ 42 to spend" balance under a person's name, which opens that person's rewards.
* On the **Board**: **🎁 Rewards** on the chores card, or a row for someone saving for a goal.
* From the sticker shop: "See Maya's rewards".
* Links: `#/rewards` and `#/rewards/<memberId>`. Old `#/activities/rewards` links still work.

Pick whose rewards from the avatar chips. A parent's device opens on **Everyone** (below); tap a person for their page. A device that belongs to one person (its owner is set in **Settings → Access**) shows only theirs, even from a link to someone else's.

## Everyone (parent devices)

A parent's device opens Rewards on **🌟 Everyone**, the whole family at a glance:

* The [holiday countdown](#holiday-countdown) on top: which day it is, each kid's status (**3 to
  open**, **1 missed day waiting**, **✓ All opened**) and **Change days** (or **Set it up** while
  it's off). What today holds (and its message) and the next few days stay hidden until you tap
  **👀 Show what's coming**, so a wall screen with grown-up access doesn't spoil them; leaving
  Rewards hides them again.
* **Reward requests** waiting for your OK, for everyone.
* **Everyone's points:** each kid's points to spend and what they're saving for, with how far to
  go. Tap one to open their rewards.

## What's on the screen

* **Maya has 42 points**, with a reminder of how it works: earn points by doing chores, spend them on rewards and sticker packs.
* **Points history** under it lists where the points came from and went: chores (all time), bonus points, check-ins, rewards (and points back), and sticker packs, newest first, with the totals earned and spent. On someone else's own device it shows the totals only.
* **Saving for** their goal, with a progress bar and how many more points it needs (see [Saving for a goal](#saving-for-a-goal)).
* **Waiting for a grown-up**: requests a parent hasn't said yes or no to yet.
* **Ask a grown-up to hand it over**: requests that are approved (or didn't need an OK), marked **Approved!**, until a grown-up taps **Given**. (On a parent's device both are in **Reward requests** instead.)
* **Ready now**: rewards they have enough points for. **Keep saving**: the rest, each with a progress bar and "8 more points". **All used up for now**: ones whose limit is used up.
* **Sticker packs** opens the sticker shop for that person, when the sticker shop is on.
* **Recent**: past requests, **Given** or **Not this time** with the parent's note.

With no rewards yet, a parent sees four one-tap suggestions (🍿 Pick the movie, 📺 15 min screen time, 🌙 Stay up 15 minutes, 🍦 Ice cream trip) and **Add your own**. Kids see "A grown-up can add some." The family's Rewards page says the same with an **Add a reward** button.

## Setting up rewards

On a parent's device, open Rewards and tap the **✏️** button in the corner, **Manage rewards** (or a suggestion, when there are none yet). **Add reward** opens the same kind of sheet as the chore editor:

| Field | What it does |
|---|---|
| **Name** and **Emoji** | How the reward shows up, such as "🍿 Movie night pick". |
| **Points** | What it costs: **−** and **+** (5 at a time), or type a whole number, 1 or more. |
| **For** | **Everyone** (**Family** when the family has a [helper](../settings/family.md#helpers)), or just the people you pick. Others don't see it. Helpers have no points or rewards. |
| **Needs a parent's OK** | **Yes** (the default) or **No**, the same menu as a chore's. With **Yes**, redeeming on a wall screen or kid's device waits for a parent (see below). With **No**, it's approved as soon as it's redeemed. |
| **Type** | **A treat** (the default), or **Free time**: minutes of [routine mode](routine-mode.md#bonus-free-time) Free time. Under **How long**, pick **15 min**, **30 min** or **60 min**, or pick **Custom** to type an amount from 5 to 240 or use **−** and **+**. See [Free time rewards](#free-time-rewards). |
| **Limit** | **No limit**, or **Up to** a number (1 to 20) **a day**, **a week** or **in total**, for each person. "📺 15 min screen time, up to 3 a day." **In total** is for good: "🎟️ Movie pick, up to 2 in total" means each kid can get it twice, ever. For a holiday shop reward it counts this holiday season only (from the countdown's first day), so last year's don't use it up. |

**How many** sets a stock for the whole family, for things you only have so many of, like gifts you
bought: leave it on **No limit**, or pick **This many** and a number. Each one a kid gets takes one,
and a request waiting for your OK holds one, so two kids can't both get the last one. Saying not this
time, or a kid taking their request back, puts it back. Cards show "3 left"; at 0 a reward shows
**All gone for now** and can't be gotten until you add more. It works alongside **Limit** (per person,
per day, week or in total). API: `stock` on a reward (`null` = no limit); getting one at 0 is `409`. MCP:
`stock` on `create_reward` and `update_reward`. Exports include it.

**In the shop** schedules a drop: **Now** (the default), or **Drops later** with a date and time.
Until then it's a surprise: kids see a 🎁 **Surprise** card under **Coming soon** with its cost and
when it drops ("Drops Sat, Dec 12, 5:00 PM"), but not its name, emoji or Free time minutes. They can
**Save for this** (the goal shows as "Saving for 🎁 Surprise" on the Board, their snapshot and
profile, for everyone), but can't get it yet (`409`). When it drops, the kids it's for get a
notification on their own devices ("🎁 New in the shop: Art kit"), once, and the card shows what it
is. **Manage rewards** always shows grown-ups the whole thing. A holiday shop reward only shows, and
only announces itself, while the shop is open. API: `dropsAt` on a reward (an ISO time; `null` = in
the shop now); before it drops, wall screens and kids' devices get `surprise: true` with an empty
`title`, no `emoji` or `freeMinutes` and no `kind`, and a goal on it has `surprise: true` and an
empty `title` for everyone. MCP: `dropsAt` on `create_reward` and `update_reward`. Exports include it.

Tap a reward in **Manage rewards** to edit it. At the bottom, **Archive reward** hides it from everyone but keeps it for history; **Restore reward** brings it back. **Delete reward** removes it after you confirm; past requests stay in everyone's history.

Wall screens and kids' devices can't add, edit or remove rewards.

## Redeeming

Each reward card shows its cost and, for a limited one, how much is used ("1 of 3 today").

* **Get it** asks first: "Spend 50 points on 🍦 Ice cream trip? Leo will have 20 left." When they're saving for something else, it says how far that goal will be ("Saving for 🍿 Movie night pick will be 80 points away"), and when they've promised points to someone's split that's still waiting, that the spend leaves too few for it.
* The points come off right away. If the reward needs a parent's OK, they're set aside while it waits, and come back if a parent says not this time.
* Short of points, the card shows a progress bar and how many more points it needs instead.
* Cards with a limit say how much is used ("1 of 3 today", "1 of 2" for one in total). Once a limit is used up, the card says "That's all for today" (or "this week") until the next day or week starts, or "That's all for you" for one in total. Days and weeks follow the family's timezone and first day of the week. Requests a parent said no to, and ones taken back, don't count. Getting one past its limit is refused (`409`).
* API and MCP: `limit` on a reward is `{ count, period }` with `period` `day`, `week` or `total` (`null` = no limit); with `?memberId=`, `used` says how much of it they've used. Exports include it.
* A redeem from a parent's device is approved straight away.
* A device that belongs to one person can only redeem for that person. A shared wall screen can redeem for anyone.

## Splitting a reward

A bigger reward can be shared: Sam and Leo can put their points together for a 300-point family movie night, Sam chipping in 200 and Leo 100. It's optional each time; **Get it** still spends one person's points as before.

* **Split it** shows on a reward card when someone else it's for has points and, together, there are enough.
* Pick **who's chipping in**. Nobody else is picked to start: whoever asks chooses who to ask. Each person's points start as an even split (whoever has fewer gives what they have, the rest cover the difference). **−** and **+** next to a person move points between them and the others, so the total keeps adding up (5 at a time for a reward of 50 points or more). The sheet says when it adds up ("✓ Adds up to 300 points"), and in red with ⚠️ how many more are needed or how many too many. Nobody can give more than they have.
* On a **parent's device**, **Get it** takes everyone's points at once and it's approved straight away.
* Anywhere else (a wall screen or a kid's device), **Ask a grown-up** takes only the asker's points now. The request always waits for a parent, even for a reward that doesn't need an OK, because the others haven't agreed yet. When a parent approves, everyone else's share comes off. If someone has spent their points meanwhile, approving says so ("Leo has only 40 points now, not 100") and nothing changes: say not this time, or wait until they've earned more.
* Everyone chipping in sees the request in their own **Waiting for a grown-up** and **Recent**, and under their balance what they've promised ("🤝 40 promised to Leo's 🍿 Movie night pick") until a grown-up decides, with who's paying what ("300 points: Sam 200 + Leo 100"). Only the person who asked can cancel it while it waits.
* **Not this time** (or **Cancel** on an approved one) gives every share back that was taken, and each person's own devices are told what came back to them.
* Each share is its own line in that person's points ledger. A reward's daily or weekly limit counts for the person who asked.

Requests show under **Waiting for a grown-up** (**Waiting for OK**), then under **Ask a grown-up to hand it over** (**Approved!**) once a grown-up says yes, then under **Recent** once given.

Changed your mind? On your own device, tap **Cancel request** on a request still **Waiting for OK**, then **Cancel request** again to confirm. The points come back at once, the request is gone (it doesn't count toward the reward's limit), and the grown-ups have nothing to decide. Once a parent has said yes, only a parent can call it off (**Not this time**). Wall screens and other people's devices can't cancel someone's request.

A decline is private to the person it's about. **Not this time** and the parent's note show on that person's own device (their Rewards page, and the notification there) and to parents, never on a shared wall screen: declined requests don't appear there at all.

## Approving

Parent devices get a notification and a feed entry: "Leo wants 🍦 Ice cream trip (50 points). Approve?" (for a split, "Sam wants 🍿 Family movie night (300 points), split with Leo. Approve?"). Tapping it opens Rewards. A split's row shows who's paying what ("Split: Sam 200 + Leo 100").

Requests wait in two places, and deciding in either one is enough:

* **Reward requests** at the top of the **Rewards** screen on a parent's device, for the whole family. The **Rewards** menu item shows how many are waiting.
* **To approve**, the button at the top of the **Chores** screen (and on a wall or tablet Board, in **Today at a glance**), next to chores waiting for an OK. They count only in the Rewards badge, so each request is counted once.

* **Approve**: it's on. The points stay spent.
* **Not this time**: opens a sheet for an optional note ("Let's do it on Friday"), with a few kind ones to tap. The points go back, and the person's own devices get a notification with the note.
* Approved rewards stay in the section until you tap **Given** once you've handed it over. **Cancel** gives the points back instead, for one that won't happen after all.

Rewards that don't need an OK also show here as approved, so you can mark them given.

## Free time rewards

A **Free time** reward buys minutes of [routine mode](routine-mode.md#bonus-free-time) Free time,
such as "📺 15 min screen time" or "🌙 30 more minutes tonight".

* A new Free time reward doesn't need a parent's OK: the points are the gate. Set **Needs a
  parent's OK** to **Yes** for one that should wait for you.
* Once it's approved, the minutes are **saved**. They don't start until the kid taps **Use now**
  (on their Rewards page under **Saved Free time**, or on their Free time page), so buying time at
  breakfast doesn't waste it. Saved minutes stay saved, across days, until they're used.
* **Use now** starts the oldest saved reward that fits within today’s limit and before the latest
  reward time. The minutes start straight away when apps are
  paused, or right after the Free time they already have, so time is never doubled up. They pass
  whether or not the kid is using the device, and they work on all of that child's devices.
* When **Use now** isn't possible, the page says why: chores aren't done yet, it's too late today,
  today's limit of reward minutes is used up, or the whole reward cannot fit before the latest time.
  Those limits are set per child in
  [routine mode settings](routine-mode.md#bonus-free-time).
* A Free time reward goes to one person, so it can't be split.
* On a parent's device, a saved Free time reward shows in **Reward requests** with **Start now**
  (starts that child's oldest saved reward that fits) instead of **Given**. **Cancel** gives the points back
  for minutes not used yet. Minutes already started aren't refunded.

A reward longer than the child’s daily Free time limit cannot be redeemed. Increase the limit or
choose a shorter reward. Saved rewards always start whole; they are never shortened to fit.
The API also refuses marking saved Free time as given: start it with `bonus/use` instead.

API: `freeMinutes` on a reward (5 to 240; `null` = an ordinary reward) and `kind` (`item` or
`freeTime`); a redemption has `freeMinutes` too. Splitting one is `400`. MCP: `freeMinutes` on
`create_reward` and `update_reward`, and `use_free_time`. Exports include it.

## Saving for a goal

Tap **Save for this** on a reward to make it that person's goal. To stop, tap **Stop saving** under the goal at the top of Rewards (or tap **Saving for this** on the reward again). Kids can set their own goal on their own device.

The Rewards screen shows the goal at the top with a progress bar. When the **Board** shows the full chores card (on a big screen, at least 1600 × 900 pixels of board, or with **Board chores & to-dos** set to **Full lists** in [This screen](../settings/this-display.md), or a [layout](calendar.md#board-layouts) with the Chores card), it shows the goal on that person's row, such as "🍿 Movie night pick 40 / 100", and **Ready!** once they have enough. Someone with a goal but no chores today gets a row of their own. Anywhere else (most walls, tablets and phones, where Today sums up the chores in one line), a **🎯** line right after the chores shows everyone's goal in short, such as "🎯 Maya 🍿 42/100 · Leo 🍦 18/50" ("Ready!" once they have enough). It opens Rewards. A kid's device shows only their own.

## Export, API and integrations

* Rewards, every request with its status and note, and each person's goal are part of [export & import](../your-data/export-import.md). The points they took are in the points ledger.
* REST: `GET /api/rewards` (`?memberId=` adds `used`, how much of each limit that person has used; `?archived=true` includes archived), `POST /api/rewards`, `PATCH/DELETE /api/rewards/{id}` (admin). A reward is `{ id, title, emoji, cost, memberIds, needsApproval, limit, active, sort, createdAt }`, where `limit` is `{ count, period: "day" | "week" }` or `null`.
* `POST /api/rewards/{id}/redeem {memberId, shares?}` answers `201 { redemption, balance }`, `402 { error, balance, cost }` when short, `409` when the limit is used up, and `403` when chores are off, the reward isn't for that person, or the device belongs to someone else. `shares` splits it: `[{ memberId, points }]`, 2 to 20 people with `memberId` among them, adding up to the cost (`400` otherwise); `402`'s `cost` is then that person's share. A redemption has `shares` (who paid what, the asker first) or `null` when one person paid it all.
* `GET /api/rewards/redemptions?memberId=&status=pending,approved&limit=` (`memberId` includes splits they chip in to; a member's own device gets only that member's requests, with any decline note; asking for someone else's is `403`. A shared wall sees everyone's except declined ones, which it never gets, note or not. Parents see everything); `POST /api/rewards/redemptions/{id}/cancel` (a pending one, from the member's own device or a parent's; refunds and removes it, `{ ok, balance }`); parents only: `POST /api/rewards/redemptions/{id}/approve` (for a split, takes the shares not taken yet; `402` when someone no longer has theirs), `/decline {note?}` (from waiting or approved, refunds) and `/given` (from approved).
* `PUT /api/members/{id}/reward-goal {rewardId}` (`null` clears it). `GET /api/members` includes `rewardGoal`.
* Webhooks: `reward.redeemed` (with `status`, and `shares` for a split), `reward.approved`, `reward.declined`, `reward.given` and `reward.changed`. See [Webhooks](../integrations/webhooks.md#events).
* MCP: `list_rewards`, `create_reward`, `update_reward`, `redeem_reward`, `list_reward_requests`, `approve_reward`, `decline_reward`, `mark_reward_given`, and for Free time rewards `use_free_time`. See [MCP server](../integrations/mcp.md).

## Reward milestones

Milestones earn a reward without spending points: **Earn 100 points → pick the family movie**, or
**Complete 20 chores → an ice cream trip**. They appear alongside the rewards points can buy.

On a parent's device, choose a person in Rewards and tap **Add milestone**. Give it a name, emoji,
reward, target type (**Points earned** or **Approved chores**), target number, and the people taking
part. Each chosen person starts at zero when you add it and earns the reward independently, once.
Earlier points and chores do not count. The target and participants are fixed; archive a milestone
and create another if the plan changes. Newly added family members are not enrolled automatically.

Points earned includes approved chore points, daily check-ins, and bonus points. Spending points,
splitting a purchased reward, and getting a refund do not change milestone progress. Only approved
chores count toward a chore target, including chores worth zero points; chores waiting for an OK do
not count. Undoing new work or removing bonus points reduces unfinished progress. Undoing and
re-ticking work that predates enrollment does not turn it into new progress.

At the target, the reward says **Earned! Ask a grown-up to arrange it.** Your points are still yours
to spend. Your own devices get a notification, and a grown-up taps **Mark given** after handing over
the reward. Earned and given records survive corrections to points or chores. There is no approval
request, points charge, automatic screen-time action, or Newscast post for a milestone.

**Archive milestone** pauses unfinished progress and hides it; an earned reward still waiting to be
given stays visible. Parents can **Show archived milestones** and **Restore milestone**. Work done
while archived does not count after restoring. Existing progress and awards stay recorded.

The Board shows up to two current milestone summaries. A member's own device shows only their own
progress; shared screens show family progress. Both the **Rewards** and **Chores & points** switches
apply to every milestone surface and API action. When off, awarding pauses without deleting data.
Turning them back on reconciles eligible progress once. Work while those switches are off counts
when re-enabled, unlike an individually archived milestone.

Exports include milestone definitions, enrollment baselines, archive state, and earned/given dates.
Imports restore them on a new instance; matching definitions and enrollments already on the instance
are preserved, so an old export cannot revoke an award or a handoff. The migration creates empty
tables only: it does not enroll anyone or award milestones retroactively.

## Holiday shop

Special rewards for the holidays, like an art kit or a skating trip, that kids can only get while the
[holiday countdown](#holiday-countdown) is on. Turn on **🎁 Holiday shop** when adding or editing a
reward. From the countdown's first day until a week after its last, those rewards sit in their own
section at the top of each kid's Rewards: a strip of that day's wrapping paper in the kid's color,
named after the countdown (**Christmas Countdown shop**), with the last day it's open. They work like
any reward: the same points, a grown-up's OK, limits, **Save for this** and **Split it**.

The rest of the year the shop hides on its own: kids don't see those rewards, and getting one is
refused (409), so there's nothing to archive after the holidays. A kid saving for one keeps that goal: it rests while the shop is closed and comes back with the next countdown. In **Manage rewards** they're listed
under **Holiday shop · shows during the countdown**, ready for next year.

API: rewards have `holiday` (`true` = holiday shop; `POST`/`PATCH /api/rewards`). With `?memberId=`,
`GET /api/rewards` leaves them out while the shop is closed. `GET /api/countdown/shop` says whether
it's open: `{ open, title, until, style }`. MCP: `holiday` on `create_reward` and `update_reward`.
Exports include it.

## Holiday countdown

A countdown calendar kids open one day at a time, with points or a small gift behind each day. It
works for any holiday (or a birthday or the last weeks of school). There's one calendar for the whole
family, so every kid gets the same thing on the same day.

**Set it up:** on a parent's device, **Set it up** or **Change days** on the countdown card at the top
of Rewards (or **✏️ Manage rewards → Holiday countdown**). Turn on **Countdown on**. The days show as a
grid, one tile per day (today outlined, gift days shaded, 💬 when there's a message); tap a tile to
change that day:

* **Points:** a quick 10, 20, 50 or 100, or any amount from 0 to 500, added to each kid's points the
  moment they open the day, ready to spend on rewards.
* **Gift:** what it is and, if you like, a **picture address** (a link to a photo on the web).
  Kinwall fetches the picture itself, so it shows only once the day is opened. Hand the gift over
  yourself. A gift can come with points too (**Points with the gift**): they're added when the day
  opens, and the kid sees "And 20 points!" under the gift.
* **Message** (optional, either kind): a note shown under the points or the gift when they open
  it, like "Thanks for helping with dinner!" Up to 200 characters, on as many lines as you like
  (the box grows as you type); a gift's name is up to 120. However long, the whole message shows
  when they open it: on a small screen it scrolls inside the present's card.

Below the grid, give it a name (or keep "Holiday Countdown") and pick the **First day**.

**Wrapping paper:** pick one or more papers for the present (Stripes and dots, Snowflakes, Stars,
Plaid). With more than one, **Take turns** goes through them in order and **Mix them up** picks a
different one each day (never the same two days running). Every kid gets the same paper on the
same day; the present is always in that kid's own color.

A new countdown starts with 24 days from December 1: mostly 20 points, four 50-point days, two
100-point days near the end and three gift days for you to name (700 points in all). **Add a day**
and **Remove the last day** change the length, up to 31 days. Saving again replaces the days; any
day a kid already opened stays opened and isn't given twice.

**Before opening:** in the setup, choose what a kid needs before their present opens. Turn on any
of these; with more than one, all of them have to be met, and with none, kids open it any time:

* **A grown-up says OK.** The kid taps **Ask a grown-up**; parent devices get a notification, and
  the countdown card at the top of Rewards shows **🙋 Asking to open** with **OK to open** (you can
  also say OK before they ask). One OK covers that kid for the day, missed days included; their own
  devices hear "You can open today's present!"
* **Today's chores are done.** Their chores for today, as routine mode counts them (handed-off
  chores included, away and school-off days left out). Ticked chores waiting for your OK count.
* **After a time of day**, such as 3:30 PM, in the family's time zone.

Until then the present still pops up, wrapped and still, with a line saying what it's waiting for:
"It opens at 3:30 PM.", "Finish your 2 chores for today to open it." or "Ask a grown-up to open it."
The time comes first, then chores, then the grown-up's OK. A present already opened can always be
looked at again.

**Opening a day:** when a kid opens their [snapshot](snapshot.md) or [profile](profiles.md) on a
wall screen or their own device and a day is waiting, a wrapped present pops up. Each tap takes a
layer off: the bow, the ribbon one way, the ribbon the other way, then the paper. Then they see what
they got. A missed day waits for them, so after a busy morning they open each one in order the next
time. Days still ahead can't be opened or peeked at. **Later** keeps it wrapped until the next time
they open their snapshot or profile. Missed days stay openable until a week after the last day. The countdown never pops up
on someone else's device, and it's only for kids.

**Looking again:** the countdown's days are also on the kid's **Rewards** page, one tile per day:
**✓ Opened**, **🎁 Open it** (waiting, unwraps like the pop-up) or **🔒 Not yet**. Tap an opened
day to see what it held again (the points or gift, its picture and message). Looking again never
adds points, and days not opened yet say nothing about what's inside. A grown-up's device shows the
same on that kid's Rewards page.

API: `GET`/`PUT /api/countdown` (parent devices) read and set `{ title, start, days }` (`start`
`null` = off; each day `{ kind: "points" | "gift", points?, title?, imageUrl?, message? }`, where a gift day's `points` are extra points with the gift; `styles`, any of
`stripes`, `snow`, `stars`, `plaid`, and `styleOrder`, `rotate` or `random`; each day comes back with its `style`; `GET` also has `today` and `opens`, `[{ memberId, day }]`, who has opened which day; `gate`, `{ needsOk, afterChores, opensAt }`, is set and read the same way, and `GET` has today's `asks`, `[{ memberId, asked, approved }]`). The waiting list has `lock`: `null`, or `{ kind: "time" | "chores" | "ok", opensAt, choresLeft, asked }`; opening a locked day is `409`. `POST /api/members/{id}/countdown/ask` asks a grown-up (a kid's own device only for them), and `POST /api/members/{id}/countdown/approve` is the OK (parent devices).
`GET /api/members/{id}/countdown` lists the days waiting (`{ title, waiting: [{ day, date, style }], days: [{ day, date, style, state }] }`,
`state` being `opened`, `waiting` or `later`; never their contents). `GET /api/members/{id}/countdown/{day}` shows a day
that kid already opened again, read-only (`awarded` is always 0; `404` for a day they haven't opened). `POST /api/members/{id}/countdown/{day}/open` opens one (`{ day, date, kind,
points, title, message, image, awarded, balance }`; `awarded` is 0 the second time). A gift's picture is
`GET /api/countdown/{day}/image`. Points from the countdown are in the points history with reason
`countdown`. MCP: `get_countdown` and `set_countdown`. The countdown's setup and which days were
opened aren't in exports yet; the points are.
