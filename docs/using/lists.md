# Lists

<p>
  <img src="../screenshots/phone-groceries.png" width="32%" alt="Shopping list on a phone" />
</p>

![Lists on the wall iPad](../screenshots/ipad-lists.png)

Don't use lists? A parent can turn off **Lists** in **Settings → General** (tap **Change** under **Features**). It's hidden on every screen; nothing is deleted. See [Features](../settings/general.md#features).

The Lists tab shows your lists and their open-item counts. On the wall display, the open list sits next to them. On a phone, you tap into one, and Back (the ‹ button, the phone's back gesture or the browser's back button) or tapping **Lists** again goes back to all your lists. Each list has its own link, `#/lists/<list id>`, so a reload or a shared link opens it. **New list** or **+** creates a list and opens it; its emoji follows the type you pick (🛒 Groceries, 🧺 Shopping, 🥫 Pantry) until you choose one. To edit a list (on a parent's device), open it and tap **Edit**, or use the pencil button above the lists on a phone (**Edit lists** under the lists on a tablet or wall display), then tap the list. On a computer you can also right-click a list card.

Completing a to-do shows a brief confetti burst, including when you finish its last step or use **Get stuff done**. Reopening a task does not trigger confetti. Confetti stays off with reduced motion or low-stimulation mode.

## Organizing lists

The Lists tab groups your lists by type under **Groceries**, **Shopping**, **Pantry**, **To-dos** and **Reusable**, in that order, each with how many lists it has. A type with no lists doesn't show. On the wall display and tablets the same sections fill the column beside the open list.

* **Fold a section**: tap its heading. This device remembers which sections are folded; other screens keep their own.
* **Edit lists**: tap the pencil button above the lists on a phone, or **Edit lists** under the lists on a tablet or wall display (on a parent's device). Tap a list to edit it, or drag it by its grip or tap the up and down arrows to move it one place. Holding a dragged list near the top or bottom edge scrolls. Tap **Done** when you're finished.
* The order is the family's: every phone, the wall and connected apps see it, and anywhere else lists appear (the grocery list picker in Meals, the task picker on an event, a chore's checklist picker) follows it. A list moves within its own section; changing its type moves it to that section.
* New lists go to the end of their section. A restored list comes back where it was.

## List types

| Type | For | Extras |
|---|---|---|
| **Groceries** 🧺 | food and household groceries | Items have a **Store**, an **Aisle** and a **Department**. Group by Aisle, Store or None (default Aisle); sorted by Aisle. [Shop](#shopping-at-a-store) walks the list in one store. [Meals](meals.md#adding-to-the-grocery-list) add ingredients here. Uses the **Grocery catalog**. |
| **Shopping** 🛒 | hardware store, department store, gifts | Everything a Groceries list has, with its own **Shopping catalog**. Meals don't add to it. |
| **Pantry** 🥫 | food you have at home | Items have a **Use by** date and **Where it's kept** (Fridge, Freezer, Pantry or your own). Sorted soonest use-by first, grouped by where it's kept. Checking something off means it's used up. [Meals](meals.md#use-it-up) suggests recipes for what expires soonest. See [Pantry](#pantry). |
| **To-do** | jobs, errands | Items have an assignee (**Assign to**) and a **Due date**. |
| **Reusable** | packing lists, routines | Items have an assignee. **Reset** unticks everything (steps too) so you can use it again. |

You can change a list's type later, in **Edit** → **Type**.

Groceries and Shopping lists work the same way (stores, aisles, shopping mode, Done shopping). What differs is what they remember: each type has its own [catalog](#catalogs), so a hammer from the hardware store isn't suggested on the grocery list, and milk isn't suggested at the hardware store. Stores and their aisle orders are shared by both, since a store is the same store whichever list you shop it from.

**Before list types**, every shopping list was one kind with one catalog. When your Kinwall updated, a shopping list became **Groceries** when its name looks like groceries (it has "grocer", "food", "market", "produce" or "pantry" in it, in any case, so "Groceries", "Supermarket" and "Farmers market" all count), when meals were added to it, or when it was your only shopping list; the others became **Shopping**. Everything remembered went to the Grocery catalog, except names that were only on Shopping lists, which went to the Shopping catalog (a name on both kinds of list went to both). Change a list's type in **Edit** if it guessed wrong. A new shopping list made by a connected app or an older app without a type follows the same name rule, and your first shopping list is always Groceries.

A list can also be a chore's **checklist**, so a routine like "Bedtime" has to be ticked off before the chore counts. A reusable checklist resets itself each time the chore is completed. See [Chores → Checklists](chores.md#checklists).

## Editing a list

**Edit** opens **Name**, **Type**, **Keep checked items in place** (see below), **Emoji**, **Color** and **Owners** (**Everyone**, the default, or one or more people). At the bottom it has **Archive list** and **Delete list**, which asks first and removes all the list's items too. Archived lists are hidden from the main Lists view and collect in a collapsed **Archived (*N*)** section at the bottom of the list overview. Expand it to **Restore** a list or delete it for good. **Edit**, the list order and the **Archived** section are only on a parent's device; see [Wall screens and kids' devices](#wall-screens-and-kids-devices). The API returns them with `GET /api/lists?archived=true`; `PATCH /api/lists/{id} {archived}` archives or restores.

### Sync with a to-do app

A to-do list's **Edit** sheet also has **Sync with…**, to keep it in step with a list in Todoist, Google Tasks or Microsoft To Do. See [To-do apps](todo-apps.md).

### Default list for each type

A Groceries list and a Shopping list can each be the family's **default**: turn on **Default Groceries list** (or **Default Shopping list**) in its **Edit** sheet. Its card shows **⭐ Default**. Turning it on for one list turns it off on the other list of that type, and a list that changes type stops being the default. Saving keeps your list open and updates the default markers on the list cards right away.

The default is where things go when Kinwall picks a list for you:

* **Barcode scans:** food scanned on a Shopping list starts out headed for the default Groceries list, and household items scanned on Groceries for the default Shopping list (see **Scan a barcode** below).
* **Meal ingredients:** **Groceries for these meals** starts on the default Groceries list.
* **The Kinwall app:** the widgets, the **Add to Groceries** shortcut and Quick Settings tile, Siri and the Control Center controls use the default Groceries list.

With no default set, the first list of that type in your list order is used, as before.

## Adding and ticking items

* On a phone, including turned sideways, tap **+** at the bottom right of any list to open **Add item**. **Add** saves and closes it; **Add another** or Enter keeps it open for the next item. To-do and reusable lists offer **Assign to**; to-do lists also offer **Due date**, and pantry lists offer **Use by** and **Where it’s kept**. On a tablet or wall display, type in the add bar and press Enter; the keyboard stays open for the next item.
* **Shopping lists** open an **Add item** sheet instead: tap **+** on a phone, or **+ Add** on a tablet or wall display, next to **Shop** and **Catalog** (and **📷** in the phone app; during a trip **Catalog** gives way to the trip and **End**). Type the **Name** first, then fill in what you like: **Quantity**, **Store**, **Aisle**, **For**, **On sale** and **Notes**.
  * Pick a name your family has added before and its store and aisle fill in from last time; change them if this time is different.
  * **Add** adds it and closes the sheet. **Add another** (or Enter in the name) adds it and clears the sheet for the next one, keeping the store you picked, so several items still go in quickly.
  * In [Shopping mode](#shopping-mode) the item is planned for the store you're shopping at, and **Aisle** offers that store's aisles.
* **On sale** (shopping lists): a 🏷️ **Sale** tag shows on the item, on the list and in Shopping mode. Turn it on in **Add item** or **Edit item**. It goes away when the item is checked off, so a sale doesn't come back the next time you buy it.
* **It remembers where things go** (shopping lists): see [Remembered places](#remembered-places).
* **Suggestions as you type** (shopping lists): see [Autocomplete](#autocomplete).
* **Scan a barcode** (shopping lists, in the iPhone and Android app): tap **📷** beside the add bar, also in [Shopping mode](#shopping-mode), and point the camera at a product's barcode. A wall screen opens its front camera (hold the barcode up to the screen); **Flip** on the scanner switches cameras.
  * A product whose barcode is saved in the catalog goes straight on the list under your name for it ("Added: Cheerios"). If it's already on the list and not ticked, nothing is added twice.
  * Anything else opens **Scanned product**: the barcode, and a name to check before adding, with its brand in front ("JJ Nissen Canadian White Bread") unless the name already has it. The name comes from [Open Food Facts](https://world.openfoodfacts.org), a free product database, or for things that aren't food from its sister databases [Open Products Facts](https://world.openproductsfacts.org) (household items), [Open Beauty Facts](https://world.openbeautyfacts.org) and [Open Pet Food Facts](https://world.openpetfoodfacts.org). A Groceries list asks Open Food Facts first, then pet food, household and beauty; any other shopping list asks household and beauty first, then food and pet food. One that's slow or down is skipped, not the end of the lookup. The sheet says which one named it. They're built by volunteers, so a name is sometimes wrong, and the household one is still small. If none of them knows it (store brands often aren't there), type its name. As you type, the names from your [catalog](#catalogs) come up, so a store-brand loaf can go in as your usual **Bread**. When the name looks like something already on the list ("Bounty Paper Towels" when **Paper towels** is on Groceries), the sheet says so, and while shopping **Check it off instead** ticks that one rather than adding another. **Add to** picks the list when the family has more than one shopping list: it starts on the list you scanned from, except that food and pet food found in another list type's database start on your first Groceries list, and household and beauty items on your first other shopping list ("Hardware store"), so paper towels scanned on Groceries are headed for the right list. **Add to list** adds it.
  * **Also save to catalog** (off until you turn it on) saves the barcode with that name, so the next scan adds it right away. Saved a wrong name? Find the item in **Catalog** and rename it (its barcodes follow) or forget it (they go too).
  * Each list type has its own saved barcodes (Groceries and other shopping lists separately). Only the barcode is sent to Open Food Facts, through your Kinwall server. Kids' own devices don't change the catalog, so they don't see the switch.
  * Android phones read some barcodes as 12 digits and iPhones as 13 (with a 0 in front). Kinwall counts both as the same product, so a barcode saved from one phone is found from the other.
* Tap the circle to tick an item off. What happens next depends on **Keep checked items in place**:
  * **On** (the default for shopping and reusable lists): the item stays where it is, crossed off and dimmed, so the list doesn't move under your thumb while you shop. Tap it again to untick it. A **Clear checked (*N*)** button (**Reset (*N*)** on a reusable list) sits at the bottom of the list while anything is ticked. During a [shopping trip](#shopping-at-a-store) it's **Done shopping (*N*)** instead.
  * **Off** (the default for to-do lists): ticked items move to **Done (*N*)**, which you can expand, with **Clear checked** (or **Reset list** on a reusable list).
* **Clear checked** (and **Done shopping** on a trip) removes the ticked items. **Reset** unticks them for next time instead. Each one shows a short message ("Cleared 5 items", "Took 5 items off the list.") with **Undo**; tap **Undo** within a few seconds and nothing changes. Items you tick after tapping it aren't swept up.
* On Groceries and Shopping lists, ticked items also leave by themselves after a week, or after the days set in [Clear ticked items after](../settings/family.md#shopping). Their stores and aisles are still remembered.
* **Swipe left to delete** (a parent's device, on a touch screen): swipe an item left to show a red **Delete** button with a trash can, and tap it, or swipe all the way across to delete it at once. Tap anywhere else, or swipe back, to close it. A short "Deleted Garlic · **Undo**" message follows; tap **Undo** within a few seconds and the item comes back exactly as it was, with its steps, notes, discussion, who added it, its stores and its place in the list. Wall screens and kids' devices don't swipe; anyone can still delete from the item sheet where allowed, and with a mouse or keyboard the sheet's delete is the way.
* Long titles wrap to two lines on the row (three in icon-first density); the item sheet always shows the whole title.
* A badge before the title shows the item's **Priority** (see below), and a note icon after it means the item has **Notes** or a **Discussion**.
* An item with a due date shows it in small text under the title: "Due today", "Due Fri, Oct 3", or "Overdue · Sep 22" in red. A list with overdue items says so on its card and at the top of the list ("5 left · ⚠ 2 overdue"), so you can see where to look without opening each one. The API returns the count as `overdueCount`.
* Tap an item to edit it: **Name**, **Assign to** (to-do and reusable), **Due date** (to-do, with **Clear**), **Priority**, **Steps**, **Quantity** ("2, 1 lb, x3"; under **More** on to-do and reusable lists), **Store**, **Aisle** and **Department** (shopping; see [Stores, aisles and departments](#stores-aisles-and-departments)), **On sale** (shopping), **For** (shopping: who it's for, one or more people or pets, or **Everyone**; their faces show after the title), **Linked event** (each choice shows its day and time), **Notes** (the item's own description), **Discussion** (see below), and **Order** (**Move up** / **Move down**, manual sort only). Closing **Edit item** or **Add item** with unsaved changes (✕, a tap outside it, swiping it down, Escape or Back) asks **Discard changes?** first.

## Who added it

Kinwall notes who adds each item and who ticks it off, so when "candy" shows up on the grocery list you can see where it came from. Tap the item: under its title, a small line says **Added by Maya · Tue 4:12 PM**, and once it's ticked, **Checked off by Leo · 5:02 PM**.

* A person's own device (a kid's tablet, a grown-up's phone that knows **Whose device is this?**) shows their avatar and name.
* Adds from a grown-up's phone's widgets, Siri and Apple Watch show that grown-up, when their phone knows **Whose device is this?**. Only the credit is theirs: the widgets stay shared and show the whole family.
* A wall screen shows its name ("Kitchen wall"), and an automation key its own name (for example "Home Assistant").
* An app connected over MCP or OAuth sign-in shows as **Assistant**.
* A browser that hasn't said whose it is, and items from before this was kept, show nothing.
* Steps keep their own: ticking the last step ticks the item, by whoever ticked that step. Unticking clears it, and so does **Reset**. Moving an item to another list keeps it.
* If someone is removed from the family, the lines that named them go away.
* A reusable list says when it was last done and by whom: **Last done: Maya · Tue 8:10 PM**, at the top of the list. It's set when the list is reset with something ticked (by whoever reset it), or when the chore it's a checklist for is done (by whoever did the chore).

## Kids' own devices

A kid's own device (a tablet set up as theirs under **Whose device is this?**) works on lists like it does on chores: it can tick, untick, edit, move and delete its own items, items assigned to nobody, and anything on a list that belongs to that kid. Someone else's item still shows, but its circle is dimmed and doesn't tick, and tapping it opens it to read ("This one is Maya's."). Its discussion stays open. A kid's device can assign an item to itself or to nobody, but not to someone else, and it can't tick an item as someone else.

* Anyone can add items, from any device. The item says who added it (see [Who added it](#who-added-it)).
* **Reset**, **Clear checked** and **Done shopping** on a kid's device sweep only the items it may change; a sibling's ticked items stay as they are.
* Wall screens and grown-ups' devices work on every item, as before.

## Wall screens and kids' devices

A list itself (its name, emoji, color, type, owners, archiving, deleting and the order of the lists) is changed from a parent's device. On a wall screen or a kid's device, **Edit**, **Edit lists** and the **Archived** section don't show, and the server refuses those changes ("Ask a grown-up to change this list."). Everyone can still make a **New list** and use **View** to sort and group a list.

## Moving items to another list

Tap an item, then **Move to another list…** and pick the list. Items move only between lists of the same type: Groceries to another Groceries list, Shopping to Shopping, Pantry to Pantry, To-do to To-do, Reusable to Reusable; the button doesn't show when there's no other list of that type. The item keeps everything on it (notes, steps, quantity, store and aisle, assignee, due date, priority, linked event, its discussion and the meals it was added for) and goes to the end of the other list. Wall screens and kids' devices can move items, like they edit them (a kid's device only the items it may change, see [Kids' own devices](#kids-own-devices)).

## Stores, aisles and departments

On a shopping list, the item sheet puts **Quantity**, **Store**, **Aisle** and **For** first. **Department**, **Priority**, **Linked event** and **Notes** fold into **More** below them; the **More** line shows what's set there ("More · Produce · Notes"), so nothing is hidden. Store, aisle and department are dropdowns of the values your family already uses on any list, plus **None** and **New store…** / **New aisle…** / **New department…**, which opens a text field for a new one.

* **Store** is where you plan to buy the item. **None** means anywhere.
* **Aisle** belongs to a store: "Aisle 4", "Produce", "Back wall". The dropdown offers the chosen store's aisles in the order you walk them, and changing the store clears an aisle that store doesn't have.
* **Department** is the kind of thing it is: "Produce", "Dairy", "Frozen". It's the same for every store. (On the API and over MCP it's the item's `category`.)
* If an item has no store, the sheet suggests the store it was last bought at ("Last bought at Neighborhood market. **Plan to buy it there**"). It's only a suggestion; nothing changes unless you tap it.

### Departments fill in aisles

When an item has no aisle known at a store (none set for that store and none remembered there), but its department matches one of that store's aisles (ignoring capitals), it goes in that aisle. "Apples" with the department Produce shows under Produce at a store that has a Produce aisle, in **Aisle** sort and grouping and on a [trip](#shopping-at-a-store), with nothing typed. Groceries added from [Meals](meals.md#adding-to-the-grocery-list) come with a department, so they land in the right aisle too.

Grouped by **Aisle**, an item with no aisle at all (no store picked yet) goes under its department (**Dairy**, **Household**, …), and only items with neither go under **Other**.

This is only how the item is shown. The aisle isn't saved, so if the store's aisles change, the item follows. The item sheet shows it under Aisle ("Produce, from its department"). An aisle you set yourself always wins.

### Remembered places

When you save a shopping item with a store, department or aisle, Kinwall remembers it for that item name in the list type's [catalog](#catalogs), on the server, so every phone, the wall and connected apps share it. Next time anyone adds "milk" to a Groceries list (typed, from Meals, or through a connected app), it gets the same store, department and aisle. Anything you set yourself wins, including choosing **None**.

* Names match ignoring capitals, extra spaces and simple plurals: "Eggs" is "egg", "Tomatoes" is "tomato", "Berries" is "berry".
* The aisle is remembered per store. Milk can be in Aisle 4 at one store and on the back wall at another; each store's aisle comes back when the item is planned for that store.
* The memory outlives the item: checking out milk doesn't forget where it goes.
* A kid's own device uses what's remembered but doesn't teach it (see [Catalogs](#catalogs)).
* To see or change everything that's remembered, open the list's [catalog](#catalogs).
* To-do and reusable lists don't use it.

### Autocomplete

On a Groceries or Shopping list, the name in **Add item** suggests names your family has added before on lists of the same type, from the first letter you type. Type "ba" on the grocery list and you get Bananas, Banana milk, Bagels and so on, the ones you add most first. On Groceries lists, ingredients from your saved recipes are suggested too, after the things you've actually bought.

* Each suggestion shows where it goes, for example "Produce · Market".
* Capitals and simple plurals don't matter: "egg" finds Eggs.
* Things already on the list (and not ticked) aren't suggested.
* Tap a suggestion to use that name, with the spelling you used last time; its remembered store and aisle fill in. On a keyboard, use ↑ and ↓ to pick one and Enter to add it; Enter with nothing highlighted adds what you typed. Escape closes the suggestions.
* With the name empty, **Buy again** under it offers the six things you add most that aren't waiting on the list. On a trip, ones you've already ticked off (they're in the cart) are left out too.
* Suggestions come with the list, so they work offline too.
* Names are remembered household-wide, on the server, whether you add from the app, from Meals or through a connected app. Renaming an item changes the spelling suggested next time.
* Items from before this update show in simple lowercase (for example "banana milk") until you add them again; the next add keeps your spelling.
* To forget one, open it in the list's [catalog](#catalogs) and tap **Forget this item**. It stops being suggested and where it goes is forgotten; items on lists keep it. (A recipe ingredient still comes back as a suggestion while a saved recipe uses it.)

### Stores & departments

**Catalog** → **Stores & departments** (on a parent's device) lists every store, department and aisle used by this list type. Each type has its own: Groceries lists only offer grocery stores, and the hardware store only shows on Shopping lists. That goes for the **Store** and **Aisle** pickers, **Where are you shopping?** and this sheet.

* **Rename** changes the name on every list of this type and in its catalog. Rename "Corner store" to "Neighborhood market" once and every grocery item follows.
* The trash button **removes** a name: it's cleared from every item of this type that uses it and forgotten.
* A store you use for both types (a supercenter, say) shows on both, and each type keeps its own aisles and walking order there. Renaming or removing it from one type leaves the other alone.
* **★** marks the list type's [default store](../settings/family.md#shopping): **Shop** starts there without asking where you are. Tap another store's ☆ to make it the default, or the ★ again for none. It's the same setting as in Settings.
* **Offer to put groceries in the pantry at checkout** (Groceries only): a switch for each store, on unless you turn it off. After shopping at a store that's on, checkout asks [Put it in the pantry?](#shopping-at-a-store). Turn a store off when its orders reach your pantry another way, like a store order sync, and leave the rest on. Renaming a store keeps its choice. Stores you haven't switched follow the family setting.

  <img src="../screenshots/phone-pantry-checkout-stores.png" width="300" alt="Stores and departments: under Offer to put groceries in the pantry at checkout, Neighborhood market and Warehouse club are on and Supercenter is off" />
* **Aisles**: pick a store, then drag its aisles (or use **↑** and **↓**) into the order you walk the store, for example Produce, Bakery, Deli, Meat, Aisle 3 to Aisle 18 with Frozen in the middle, Dairy, Pharmacy. Aisles don't have to be numbers, and one no item uses yet can be added here so it's in the dropdown. **Aisle** sort and grouping follow this order; aisles you haven't placed come after, in natural order.

### Catalogs

Each shopping list type has its own catalog: the **Grocery catalog** for Groceries lists and the **Shopping catalog** for Shopping lists. Tap **Catalog** on a list to open its type's catalog and see everything your family has bought before on lists of that type, A to Z, with its department, its categories (🏷️), how many times it was bought, and where it's found at each store ("Warehouse club · Aisle 12", "Neighborhood market · Dairy").

* **Find an item** searches names; capitals and simple plurals don't matter.
* **Filter and sort** opens a sheet with everything that narrows or orders the list. Changes show in the catalog behind it right away; tap **Done** when you're finished. The button shows how many filters are on (**2**, say).
  * **Store** (**All stores**, then each store) shows only what's found at that store.
  * **Category** (**All categories**, then each category with how many items are in it) shows only that category.
  * **Department** (**All departments**, then each department with its count) shows only that department.
  * **Sort**: **A–Z**, **Most bought**, **Department**, **Aisle at** the store (with a store picked, in the order you walk it; items not found there go last) or **Recently used**.
  * **Group by**: **Department** or **Category**, with a heading and count for each. An item in several categories is listed under each one; items with none are under **No department** or **No category** at the end.
  * **Reset** clears the filters and goes back to A–Z with no grouping.
  * **Edit categories** (on a parent's device) renames or removes a category on every item that has it.
  * Sort and grouping are kept on this device. Search, store, category and department all apply together.
* While a filter is on, one line above the items sums it up ("Neighborhood market · Breakfast · Most bought"). Tap it to change the filters, or tap **Clear** to show everything again.
* **+** adds it to the list you opened the catalog from, with its remembered store, department and aisle. With a store picked, it's planned for that store. Things already on the list show **On list** instead.
* Tap an item to edit it: its **Name** (a respelling, or a new name), its **Department**, its **Categories**, and its **Stores**, each with the aisle it's in there (**Not known** when you don't know yet). **Add a store** adds another; the trash button next to a store forgets it there. **Save** keeps the changes, and the next time anyone adds it to a list it lands in the right aisle. An aisle you type here shows up in that store's aisle picker, like one saved on an item.
* **Categories** are your family's own groupings, apart from the store department: Breakfast, Snacks, Lunchbox, Pantry staples, Cleaning, Baby, Pet, or anything you like. An item can have up to 10. Tap a category chip to add or remove it, or type a **New category** (your family's categories are suggested as you type) and tap **Add**. Until your family has any, a few starters are offered; none are added unless you tap them. Capitals don't matter: "snacks" joins Snacks.
* **New** adds something to the catalog without putting it on a list, so it's suggested and lands in the right aisle the first time.
* **Forget this item**, at the bottom of an item, removes it from the catalog (see [Autocomplete](#autocomplete)).
* Wall screens can browse and edit the catalog, including categories, like they edit list items; forgetting an item needs a parent's device.
* **Kids' own devices** use the catalog but don't change it. Adding an item still fills in its remembered store, department and aisle, and names are still suggested, but nothing a kid adds, edits or checks out is remembered: no new catalog items, places, names or categories. In the catalog they can find and **+** add items, but not edit them or add **New** ones (the server refuses with "The catalog is changed from a grown-up's device or a wall screen."). When a grown-up or the wall later edits or checks out that item, it's remembered as usual.

## Shopping at a store

Next to **+ Add**, **Shop** starts a trip and opens [shopping mode](#shopping-mode). It asks **Where are you shopping?** with this list type's stores and **Any store**; if there's only one store (or none yet), it starts right away there (or at any store). With a [default store](../settings/family.md#shopping) for the list type, it starts there right away; you can still switch stores during the trip. The default store is also first in the store pickers. The trip is kept on this device only (the wall and other phones aren't affected) and ends at **Done shopping**, or when you tap **End**.

While a trip is on, **Resume shopping** takes you back to shopping mode. The store and remaining count appear below it. Tap **End** beside it to stop shopping without taking anything off the list (**Undo** picks the trip back up at the same store). On a phone, once you tick something off, **Add** and **Done shopping** share a footer below the scrolling list.

During a trip:

* Items planned for this store, or for anywhere, are listed by their aisle **at this store**, in the order you walk it. An item planned for anywhere shows the aisle it was in last time you shopped here.
* An item with no aisle known here goes in the aisle named like its department, if the store has one (see [Departments fill in aisles](#departments-fill-in-aisles)).
* Items with no aisle known at this store are in **Aisle unknown** at the end.
* Items planned for another store are in a dimmed **At other stores** section at the bottom. You can still tick them.
* Ticked items stay crossed off in place, whatever the list's setting.
* Setting an item's aisle in the item sheet saves it for this store. An item planned for anywhere gets the aisle and stays "anywhere".
* **Done shopping (*N*)** removes the ticked items, remembers this store as where they were last bought, and ends the trip. **Undo** brings everything back, trip included. If anything wasn't ticked, the message says so: "Took 9 items off the list. 3 are left for next time."
* **Put it in the pantry?** When your family has a [pantry list](#pantry), **Done shopping** or **Clear checked** on a Groceries list then lists what you bought, all ticked. Untick anything that isn't food (or is already put away) and tap **Add *N* to pantry**, or tap **Not now**. With more than one pantry list, pick which one; the first is chosen for you. Each item goes in with its quantity and today as its **Got on** date, and no place kept. Food already open on that pantry list is left out. **Use by** stays blank unless the same food was on a pantry list before with both dates: then it gets that many days again, from today. **Undo** on the checkout still works after the sheet closes, but doesn't take back what was added to the pantry. Whether it asks depends on the store you're shopping at: each grocery store has its own **Offer to put groceries in the pantry at checkout** switch in [Stores & departments](#stores--departments). Stores you haven't switched, and **Clear checked** with no store picked, follow the family setting of the same name in [Settings → Shopping](../settings/family.md#shopping).

  <img src="../screenshots/phone-pantry-checkout.png" width="300" alt="After clearing the grocery list, a sheet asks Put it in the pantry? with bought food ticked and paper towels unticked" />
* **Didn't find these?** When a trip at one store ends with items still unticked, **Done shopping** first lists them, each with a store picker (your stores, **New store…** or **Anywhere**). Pick another store for any you'll get elsewhere and tap **Move *N***, or tap **Leave them as they are**. Either way the trip finishes, and **Undo** still undoes it (moved items stay moved). Closing it instead (✕, Escape or swiping it down) means "not yet": you're back on the trip and nothing has ended. A moved item shows under **At other stores** next time you shop here. **Any store** trips skip this step.

**One trip for both lists.** A supercenter sells groceries and everything else, so a trip at one store also walks your other type's lists: shopping for Groceries at the Supercenter shows the Shopping lists' items planned for the Supercenter too (and the other way round), in the same aisles, so you walk the store once. Each of those items has a small tag with its list (🛒 **Hardware store**, or 🧺 **Groceries** on a Shopping trip).

* Only items planned for that store come along, plus items planned for anywhere that were found at that store before. Items for other stores, and archived lists, stay on their own list.
* Ticking one ticks it on its own list, and **Done shopping** takes the ticked items off both lists (**Undo** brings them all back). The count of what's left, and the Live Activity's next items, include both.
* Tapping one on the list page opens its own list. **Didn't find these?** only asks about this list's items.
* Each list type keeps its own aisle order for a store, so the trip follows the order of the list you started from.

The **Filter and sort** button (grouping, sort, store) is hidden during a trip, since the store's aisle order is the order.

You can also shop at **Any store**: nothing is tied to one store's layout, so the list goes store by store, each in its own aisle order.

## Shopping mode

Add something to the list before starting shopping mode. On an empty list, **Shop** stays visible with “Add something to shop for first.” Links, Siri and shortcuts open the list with the same explanation. Items that are all ticked still count. A trip already in progress stays on if its list becomes empty, so you can add items in the store. After clearing the cart or deleting the last item, Shop becomes unavailable right away, including while Undo or the pantry offer is open. Undo or adding an item makes it available again.

Shopping mode is the list and nothing else, for your phone in the store: no header, no tab bar, no list settings.

* Tap **Shop** on a shopping list and pick the store (or **Any store**); with only one store it starts there straight away.
* The top bar shows the list name, the store (tap it to change stores), how many items are left, and **Done**.
* Items are grouped by aisle in walking order, with **Aisle unknown** and a dimmed **At other stores** at the end, just like a trip. Tap anywhere on a row to tick it; it stays crossed off in place. Quantities and the first line of an item's notes show on the row. **ⓘ** at the end of a row opens the item over shopping mode, to read all its notes or change its quantity without leaving the aisle.
* Came in the other end? Tap **⇅** in the top bar to walk the aisles in reverse. The aisles flip right away, whether they follow the store's aisle order or natural order; items inside an aisle keep their order, and **Aisle unknown** and **At other stores** stay at the end. A **Reversed** tag shows under the count while it's on, and the Live Activity's next items follow it. It's remembered for that store on this device only, so next time you shop there it's still reversed; tap **⇅** again to switch back. The store's aisle order isn't changed. At **Any store** there's no one layout to reverse, so the button isn't shown.
* Remembered something in the store? Tap **+ Add an item** at the bottom (just **+** once something is ticked, next to **Done shopping**) to open **Add item**.
* **Scan as you shop** (in the iPhone and Android app): tap **📷** at the bottom and scan what goes in the cart. A product that's on the trip (both lists on a combined trip) is checked off: "Checked off: Cheerios". It matches by name, so **Cheerios** on the list matches a scanned box of Honey Nut Cheerios; when several fit, the longest name wins. Something that isn't on the list is added already checked off: straight away when its barcode is saved in the catalog, otherwise from the **Scanned product** sheet with **Add and check off**, which at one store also asks its aisle there and its department, so it's one sheet, not two. Otherwise, if the item has no aisle at this store yet, **Where did you find it?** asks for it, and for its department if it has none (only the department at **Any store**). An item that already has an aisle here isn't asked about. Saving remembers them like any aisle you set on a trip, so it lands in the right aisle next time; **Skip** leaves it.
* **Ticking off an item the store doesn't know yet**: when you tap an item off on a trip and it has no aisle at this store, **Where did you find it?** asks for its aisle (and its department, if it has none). Save it once and the next trip walks right to it; **Skip** leaves it, and **Stop asking on this trip** keeps it quiet until the trip ends. Unticking never asks, and nothing is asked at **Any store**.
* **Done shopping (*N*)** at the bottom removes the ticked items, ends the trip and closes shopping mode. It's the one way to finish a trip. **Undo** brings it all back, including shopping mode. Anything left unticked gets the same [Didn't find these?](#shopping-at-a-store) step first.
* **Back** (or Escape on a keyboard, or the phone's back gesture) closes shopping mode and goes back to the list, but keeps the trip: ticked items stay crossed off and the store stays picked. The list then shows the store with how many items are left; tap it to go back where you were. Items you add to the list in the meantime show up in shopping mode right away.
* Only **Done shopping**, or **End** on the list, ends the trip. Going back and forward never starts a trip again once it has ended.
* The screen stays on while shopping mode is open, and a wall screen doesn't drift back to the calendar.
* If the app or browser closes mid-trip, opening Kinwall again takes you straight back to shopping mode on this device.
* A link to `#/lists/<list id>/shop` opens a list straight in shopping mode, at the [default store](../settings/family.md#shopping) when there is one.
* Add `?store=<store name>` (`#/lists/<list id>/shop?store=Market`) to start the trip at that store without asking **Where are you shopping?**. The name matches one of the list's stores in any case; `any` means **Any store**. A store that isn't one of the list's asks as usual.
* In the Kinwall app for iPhone, a trip with items is also a Live Activity on the Lock Screen and in the Dynamic Island: "Neighborhood market · 5 left · next: Dairy" and the next item, in the store's walking order. **Got it** ticks that item right there, and **Open** opens shopping mode. It appears as soon as the trip starts with an item belonging to that trip, ticked or not, including both lists on a combined trip. If no items belong to the trip, it disappears; adding an item brings it back. Items planned for another store don't count. It stays when everything is ticked, and ends at **Done shopping** or **End**. The trip and shopping mode stay on if the list becomes empty.

## Get stuff done

Get stuff done is one checklist, full screen, for working through a routine like **Bedtime**, **After school** or **Morning**: big type, big buttons, nothing else on the screen. It works on to-do and reusable lists (shopping lists have [Shopping mode](#shopping-mode) instead), on any device.

* Tap **Get stuff done** on the list. It also opens from a [chore with a checklist](chores.md#checklists), from the Board's [Get stuff done card](calendar.md#board-layouts), and by itself on a screen with a [pinned checklist](../settings/this-display.md#this-screen).
* The top bar shows **Get stuff done: *list***, how many are done ("3 of 8 done") and a bar filling up.
* Items come in the list's own [sort](#sorting) (Due date, Priority, your Manual order…), the same order as on the list. Ticking one doesn't move it.
* **One at a time** (where it starts) shows the next open item big and centered, with the avatar of the person it's for, its priority, its due date ("Overdue · Oct 10" in red), its linked event and its [steps](#steps) to tick one by one. Dots show where you are (filled for done, a ring for to do, a bigger ring for this one) with "Item 3 of 8" under them. **Done** ticks it and moves to the next open one; **Skip** leaves it for later (Skip comes back round to it); **Back** goes to the one before. A done item says **✓ Done** and has **Not done** instead.
* **Whole list** shows every item large; tap anywhere on a row to tick or untick it. Ticked ones move to the bottom.
* Switch between them with the toggle at the top. Each device remembers which one you used last.
* When everything's ticked: **All done! 🎉**. On a reusable list, **Reset for next time** unticks it (the same as **Reset list**) and closes; **Finish** just closes, back where you started. **Look over the list** shows the list again.
* Ticks made on other screens show up within a few seconds, and each screen stays on its own item, so two kids on two screens don't move each other along.
* What you can tick is the same as on the list: a kid's own device works through their items and nobody's; a wall screen can tick anything (but not rename or delete). A screen set to **Show only** one person shows that person's items and nobody's.
* The screen stays on, and a wall screen doesn't go back to Home after two idle minutes while it's open (two minutes of brushing teeth isn't idle). If the page reloads (an update, or the app restarting after the screen slept), it opens again where it was. The [Night screen](night.md) still comes on over it during night hours.
* **✕** (or Escape on a keyboard) closes it. Each move is announced to screen readers, and with reduced motion or low-stimulation mode on nothing animates.

## Offline shopping

Kinwall keeps working in a store with one bar of signal or none:

* **Open it and see your list.** A phone that has opened Kinwall before starts up without a connection and shows the lists as they were when it last reached your server. If the connection is only slow, Kinwall shows that copy after a few seconds rather than a spinner.
* **Tick items off, add items, edit them or delete them.** Changes show at once and wait on the phone, even if you close Kinwall or the phone restarts. While you're offline, a crossed-out cloud appears in the header next to the bell, with the number of changes waiting. Tap it for a reminder of what that means and when what you see was last updated. Items changed on this phone and not synced yet have a dashed circle.
* **They sync on their own** when the connection returns: as soon as the phone is back online, when you switch back to Kinwall, and every 15 seconds while changes are waiting. The cloud disappears once everything is on the server.
* **Chore ticks** work the same way on the Chores tab.
* **Everything else needs a connection.** Creating or editing lists, steps, reordering, **Clear checked**, events and settings say "You're offline. This will work when you're back online." instead of failing, and the pill at the top of the screen says **✕ Not saved** for a few seconds. Nothing is lost: try again once you're back. The offline message goes away by itself once the connection is back. A save that takes longer than 10 seconds (a server that has stopped answering) says **Still saving… No need to tap again.** It keeps waiting for that save rather than sending it again, so nothing is saved twice.

**Done shopping** and **Clear checked** need a connection too; if it can't reach the server, Kinwall says so and your ticked items stay ticked.

**When two people change the same list.** Changes replay in the order you made them, and each one only touches what you changed. If Sam ticks **Milk** in the store while Alex adds "2 gallons" to its notes at home, both stick. If you both change the same thing (say Alex unticks **Bread** after Sam ticked it offline), the change that reaches the server last wins. If Alex deletes an item that Sam then edits offline, Sam's edit is dropped when Sam comes back online, and Kinwall says so. An item added offline is never added twice, even if the connection drops mid-sync.

Signing out or unpairing a device deletes its offline copy and anything still waiting to sync. In the Kinwall app, see [Offline in the Kinwall app](../getting-started/put-it-on-the-wall.md#offline).

## Priority

Each item has a **Priority**: Low, Normal, High or Urgent. Pick it in the item sheet.

| Priority | On the row | Order |
|---|---|---|
| **Urgent** | a red **‼ Urgent** badge and a red bar down the left edge | first |
| **High** | an orange **! High** badge | after urgent |
| **Normal** | nothing | after high |
| **Low** | a muted **↓ Low** | last |

Each mark has its own shape and word, so priority never depends on telling red from orange. The same badges show in the item sheet's Priority picker, on the Board's **Due soon**, on a person's day and in an event's **Tasks**. Screen readers hear the priority with the item ("Urgent priority"). Open items that are overdue move to the top of their priority. Done items drop their priority boost. In the [daily summary](notifications.md#daily-summary), urgent items are marked ‼️ and high ones ⭐.

## Sorting

**Filter and sort** (the funnel button next to **Shop** on a shopping list, or next to **+** on other lists) opens **Group by** (shopping lists), **Sort** and **Show store** (shopping lists with stores). Group and sort are saved on the list, so every screen shows the same order; the store you show is just for this screen. **Reset** goes back to a new list's grouping and sort, and all stores.

When anything differs from a new list of that kind (grouped by aisle and sorted by aisle for shopping, not grouped and in your order for the rest), the button shows how many settings are changed, and one line under it sums them up, for example "Grouped by store · Neighborhood market only". Tap the line to change them. The button is hidden while a list is empty.

**Sort** picks how a list's items are ordered.

| Sort | Order |
|---|---|
| **Manual** (default) | By priority, overdue items first within each, then your own drag order. |
| **Date added** | Newest first. |
| **Due date** (not offered on shopping lists, whose items have no due dates) | Soonest first. An item with no due date but a [linked event](#linking-items-to-events) counts the event's day. Items with no date go last. |
| **Priority** | By priority, overdue first, then soonest due date. |
| **A–Z** | Alphabetical, ignoring capital letters. |
| **Aisle** (shopping lists; the default for new ones) | By store, then aisle in the store's walking order (natural order, "Aisle 2" before "Aisle 10", if you haven't set one), items with no aisle last, then A–Z. |

Groups (store, category or aisle) still come first; the sort applies inside each group. With **Keep checked items in place** on, ticking an item never moves it. Dragging only works in **Manual**, so only **Manual** shows the grip on each item; the other sorts leave it off and give the row the room.

The server sorts the same way, so `GET /api/lists/{id}` and MCP's `get_list` return items in the list's order.

## Steps

Break a bigger job into steps ("Tidy the living room": fold blankets, fluff cushions, find the remote). In the item sheet, type in **Add a step…** and press Enter.

* The row shows progress under the title ("2 of 5") with a thin bar.
* Tick steps in the sheet. Ticking the last open step ticks the item itself. Unticking a step on a done item opens the item again.
* Ticking the item ticks all its steps; unticking it unticks them all.
* Reorder steps by dragging the grip, or focus the grip and press Alt+Up / Alt+Down. The trash button deletes a step.
* **One at a time** shows only the next open step, big, with a **Done → next** button. For a whole routine, try [Get stuff done](#get-stuff-done). Each step is announced to screen readers as it's done.
* **Reset list** on a reusable list unticks every step as well.

## Groups and order

* On shopping lists, **Filter and sort** → **Group by** switches between Store, Aisle and None. **Aisle** groups are per store ("Neighborhood market · Produce"), in store order and then the store's aisle order; an item with no aisle groups under its department's aisle when the store has one. **Reorder stores** (under Group by) lets you arrange the store groups in the order you shop them, then **Save order**. Shopping lists don't group by department: the department fills in the aisle instead, and a list grouped by category from before switches to Aisle.
* Items added from [Meals](meals.md#adding-to-the-grocery-list) show which meals they're for ("For Taco night").
* **Filter and sort** → **Show store** shows one store at a time (items with no store stay), or **All stores**.
* **Drag** an item by its grip to reorder it within its group (Manual sort only). Other groups and done items keep their places. The keyboard alternative is Move up / Move down in the item sheet.

## Linking items to events

Give an item a **Linked event** (picked from the next 30 days) and it becomes a task for that event:

* the list row shows the event's date, time and title,
* with no due date of its own, the event's day is its due date for the **Due date** sort,
* the event's detail sheet lists it under **Tasks**, where you can tick it off or add more ([Events → Linked tasks](events.md#linked-tasks)),
* the morning [daily summary](notifications.md#daily-summary) shows "To do for today's events".

Separately, open items **due today** on any list get a short "Due today" line in the daily summary.

A recurring local event links by its series, so the task follows every occurrence.

## Discussion

Below the item's **Notes** field, **Discussion** is a thread of notes from the family, each with the poster's avatar and name in their color ("Remote was under the cushion again"). It works exactly like an [event's discussion](events.md#discussion): **+ Add note**, **Post as** a member (or **Someone**), tap a note to edit or delete it (on a kid's own device, only the kid's notes). The item's own **Notes** field stays a single description; the discussion is for separate back-and-forth.

Deleting an item (or clearing checked items, or deleting the list) deletes its discussion. Export and import include it.

## Pantry

**Got on** records when you bought or received food, alongside **Use by**. New pantry items added in the app start with today in the family’s timezone. Change or clear it in **Add item** or by tapping an item; existing food stays undated until you set it.

A **Pantry** list is the food your family has at home, with the date to use each thing by. Make one with **New list** and pick **Pantry** (or change a list's **Type** in **Edit**). A family can have more than one, like "Kitchen" and "Garage freezer".

<img src="../screenshots/phone-pantry.png" width="300" alt="A Kitchen pantry list on a phone, grouped into Fridge, Freezer and Pantry, with got-on dates beside use-by dates and expired spinach flagged" />
<img src="../screenshots/phone-pantry-dates.png" width="300" alt="Editing a pantry item’s use-by date and got-on date, with separate Clear buttons" />

In the Kinwall app for iPhone and Android, tap 📷 beside the add field to scan a barcode, just like groceries. Check the product name before adding it, or type a name if it is unknown. **Also save to catalog** remembers the name for both pantry and grocery scans. Saved products add right away; an open item with the same name is flagged as already on the list. Pantry scans stay on this pantry list and add food as available. Tap the item afterward to set **Use by**, **Got on**, and where it is kept.

* Add food in the add bar like any list, then tap it to fill in **Quantity**, **Use by** and **Where it's kept**.
* **Use by** is the use-by or best-by date on the package, or your best guess for fresh food. Leave it empty for things that keep (rice, flour).
* **Where it's kept** offers **Fridge**, **Freezer** and **Pantry**, plus any place your family has used on this list; **Somewhere else…** adds a new one.
* Each item shows when to use it, with a mark and words so it doesn't rely on color: **⚠ Expired · Nov 6** (in red), **⏳ Use today**, **⏳ Use by tomorrow**, **⏳ Use by Tue, Nov 11** (within 3 days), or **Use by Nov 20**. Days follow the family's timezone.
* The list starts sorted by **Use-by date** (what to use first at the top, no date last) and grouped by where things are kept. The place with the food to use first comes first (a Fridge with expired spinach before a Freezer with peas for January), places with no dates after. Change either in **Filter and sort**.
* The list's card and header count what's past its date: "8 left · ⚠ 1 expired".
* Tap the circle when something's used up (or thrown out). It moves to **Done**, and its sheet says who used it up (**Used up by Maya · Tue 5:02 PM**); **Clear used up** removes those.
* **Add used-up food to the grocery list** (in the list's **Edit**, off until you turn it on): checking something off adds it to your default Groceries list (else your first one), with the store and aisle remembered for it, unless it's already on there. Untick it by mistake and it comes back off the grocery list, as long as nobody has checked it off there yet. A pantry list has no **Get stuff done**: food isn't a job to do.
* [Meals → Use it up](meals.md#use-it-up) shows what to use this week. It lets you check off food you used or threw out, undo either action, and change its use-by date. Use **Threw it out** there to skip the grocery list. Like the circle on a pantry list, these actions check off the whole row. **Had one** on an occasion is how you count down a single item.
* Food linked to a meal shows **Planned for** with the day and stays in the pantry until someone checks it off. Moving it to another pantry list or setting it aside for an occasion releases the link. When someone marks the meal **Cooked**, they can choose which linked food to check off.

### Set aside for an occasion

Food bought for a holiday, a party or a trip goes on its own pantry list with rough dates, so the family sees it and it gets eaten while it's on instead of forgotten, and what's left goes back afterward. Everyone can help themselves; only food marked **Ask first** waits for a grown-up.

* On a pantry list, **🧾 Just put away** lists the groceries put away in the last two weeks, one order at a time (by the day they were got and who added them, like a grocery sync). Tick the treats for the occasion, tap **Set aside…**, then pick an occasion or **A new occasion** with a name, an emoji, **From** and **Until about**. The food moves with its use-by date, got-on date, quantity, where it's kept, notes and who added it. Food already set aside shows **In Holiday treats** and can't be picked twice. Not on kids' devices.
* Or make one by hand: in a pantry list's **Edit**, turn on **For an occasion** and set the dates.
* An occasion shows 📅 its dates, ⏳ how long is left ("9 days left", "Last day", "Over") and 🍪 what's left and had. Food to use within 3 days comes first under **Use soon**. Within each group, untouched food leads and says **Nobody’s had any yet** (unless you picked Manual order). Anyone can help themselves: tap the circle when it's gone, or **Had one** on something with a count ("2" becomes "1"; the last one ticks it off). Two taps at once count once.
* **Ask first**: tap an item to name a grown-up to ask before it's eaten. It shows **🙋 Ask Sam first**, and a kid's device can't tick it off.
* On the last day, grown-ups' phones get one reminder of what's left (see [Notifications](notifications.md#food-set-aside)), and the daily summary lists it.
* After the last day, the list says what's left with **Put leftovers back**. Mark each thing **Gone** or **Keep in Kitchen** (food whose use-by date has passed starts as Gone). Kept food goes back to the pantry list it came from, or your first pantry list if that one is gone. Once nothing's left, the occasion is archived. On a grown-up's device, **Keep it open a few more days** moves the last day 3 days later instead.
* While it's on, the Board shows a card for it on a wall or tablet with room (one per occasion, the soonest-ending first): its 4 most urgent foods, each with where it's kept and its use-by date or **Nobody’s had any yet**, then how many are left, until when, and **See all**. Today at a glance also shows "🎄 Holiday treats: 6 things left", ahead of most things so it stays in view without the card, and "Leftovers from Game night: 3" after it's over.
* **Put leftovers back** shows where each thing is kept and its use-by date, or that it has passed.
* A grocery sync that brings the same food again adds a new item to the pantry, never to the occasion.

## Notifications

Devices with **List updates** on get "List updated — *Groceries* has new items" when items are added. This is limited to one notification per list every 10 minutes. See [Notifications](notifications.md).

## API and MCP

* `GET/POST /api/lists`, `GET/PATCH/DELETE /api/lists/{id}` (lists carry `sortBy`: `manual`, `added`, `due`, `priority`, `alpha` or `aisle`; `groupBy`: `store`, `category`, `aisle` or `none`, where a shopping list reads `category` as `aisle`; and `keepChecked`, which defaults by kind), `POST /api/lists/{id}/items` (one item or an array; `priority` and `steps: string[]` are optional; an optional client-made UUID `id` makes a retried add safe: an id already on that list returns the existing item, one used on another list is a `409`), `PATCH/DELETE /api/lists/{id}/items/{itemId}`, `POST /api/lists/{id}/clear-completed`, `POST /api/lists/{id}/reset`, `POST /api/lists/{id}/reorder`, `PUT /api/lists/{id}/groups`, `GET /api/events/{id}/items`.
* Occasions: a pantry list with `startsOn` and `endsOn` (YYYY-MM-DD, both or neither, on create and `PATCH`; `null` for both makes it a plain pantry list; parent devices and walls create them, only parent devices change the dates). Items moved onto one carry `fromListId`, the pantry list they came from. `POST /api/lists/{id}/items/{itemId}/had-one` `{quantity}` takes one off a whole-number quantity, or ticks it off at one; `quantity` is what the device showed; when it has changed meanwhile, nothing changes and the item comes back as it is now, so two taps count once. `POST /api/lists/{id}/leftovers` `{gone, keep}` ticks off `gone` and moves `keep` back to where each came from (else the first pantry list; none is a `409`), and archives the occasion once nothing is open, in one step; ids already handled are skipped, so a retry is safe. Kids' devices can't create, change or finish an occasion, or move food on or off one. `GET /api/pantry/recent?days=14` lists open pantry food by the day it was got and who added it (newest first). MCP: `create_list` and `update_list` take `startsOn`/`endsOn`; `get_recent_pantry`.
* `PUT /api/lists/order` `{ids}` sets the family's list order (`sort` is the position). Lists left out, archived ones included, keep their order after the given ones; an unknown or repeated id is a `400`. `GET /api/lists` returns lists in this order. New lists go last.
* Items carry `onSale` (shopping lists): `POST …/items` and `PATCH …/items/{itemId}` take it, and checking the item off sets it back to `false`.
* Items carry `forMemberIds`: who the item is for (a watch band for Maya, cat food for a pet), `[]` for everyone. `POST …/items` and `PATCH …/items/{itemId}` take it (a `PATCH` replaces the whole set); an id that isn't a family member is a `400`. It's separate from `memberId`, who the item is assigned to.
* Shopping: items carry `aisle`. On a shopping list, `POST …/items` fills an omitted `store`, `category` or `aisle` from what's remembered for the name (an explicit value or `null` wins), and saving an item remembers it. `GET /api/lists/{id}` returns `suggestions` (on a shopping list: `stores`, `categories`, `aisles: [{store, aisle}]`, and `items: [{title, key, uses, category?, place?: {store, aisle}}]`, up to 300 names to autocomplete, most used first, then recipe ingredients with `uses` 0; `place` is at `?store=` when given, else the newest store), `DELETE /api/lists/remembered/{key}` forgets one (admin), `aisleOrder: [{store, aisles}]`, and on each shopping item `places: [{store, aisle}]` (where it's been kept, newest first) and `meals` (the planned meals it was added for). `?store=<name>` adds `trip`: the list as shopped there, `items: [{id, title, quantity, done, store, aisle, section}]` with `section` `aisle`, `unknown` or `other`, and `alsoAtStore`: the other type's shopping lists' items for that store (planned for it, or for anywhere and found there before), each with its `listId`, `listName` and `places` there. `trip` walks those too, each such row with `listId` and `listName`; tick and check them out on their own list. An item with no aisle known there whose `category` (department) matches one of the store's aisles, ignoring case, gets that aisle in `trip` only; nothing is saved.
* **Changed (2026-09-30):** `suggestions` is filled only for shopping lists. To-do and reusable lists return empty `stores`, `categories` and `aisles` (and no `items`), since nothing there uses them. `?suggestions=false` also leaves them (and each item's `places`) out of a shopping list: a cheaper read for clients that only show the items, like Home Assistant.
* Each list in `GET /api/lists` (and the detail's `list`) carries `itemsRev`, a number that goes up whenever that list's items or their steps change. Compare it to skip refetching a list that hasn't changed.
* `clear-completed` and `reset` take an optional body `{itemIds, store}`: only those items (if still ticked), and for **Done shopping** the store they were bought at. `PATCH` an item with `{aisle, aisleStore}` to set its aisle at a store it isn't planned for (a trip).
* `POST /api/lists/values` `{field: "store" | "category" | "aisle", from, to, store?, catalog?}` renames (`to`) or removes (`to: null`) a value; an aisle needs its `store`. With `catalog` only that list type changes (its lists' items, its catalog, its aisle orders and its default store), else every type. A renamed default store setting follows; a removed one clears. `PUT /api/lists/aisles` `{store, aisles, catalog?}` sets a store's aisle order for a list type (`groceries` when left out; `[]` clears it). `GET /api/lists/stores` returns each type's stores, `{groceries: [...], shopping: [...]}`.
* **Changed (2026-10-12):** stores and aisle orders are per list type. `GET /api/lists/{id}` suggests only the list type's stores and aisles and returns only its `aisleOrder`, and `suggestions.defaultStore` is the family's default store for the type (settings `defaultGroceryStore` / `defaultShoppingStore`) when it's one of them, listed first in `stores`. Aisle orders from before were kept for each type whose items use that store (Groceries when none do).
* Items carry `priority` (`low`, `normal`, `high` or `urgent`; older clients sending `high` keep working), `steps` (`[{id, title, done, sort, addedBy, checkedBy}]`, in order), `stepsDone` and `stepsTotal`.
* Barcodes: `GET /api/lists/{id}/barcodes/{code}` (a shopping or pantry list; pantry shares the groceries catalog; `code` is 8 to 14 digits, EAN or UPC) answers `{title, source}`: `family` when the barcode is saved in the catalog, else `openfoodfacts`, else (asked together, preferred in this order) `openproductsfacts`, `openbeautyfacts` or `openpetfoodfacts`; `404` when nobody knows it, `400` on another kind of list, `502` when Open Food Facts is unavailable (one of the others being down just counts as no match). `POST …/items` takes an optional `barcode` on each item, which saves that item's title for the barcode in the list's catalog (groceries for pantry lists; not stored on the item; the app sends it only when **Also save to catalog** is on). A 12-digit UPC-A and the same code as a 13-digit EAN-13 (a leading `0`) match each other: codes are saved as scanned and looked up in both forms, the newest name winning. Renaming a catalog item (`PUT /api/lists/remembered/{key}` with `title`) carries its barcodes; forgetting it (`DELETE`) forgets them. The export has them as `itemBarcodes`.
* `POST /api/lists/{id}/items?skipExisting=1` (the Kinwall app's Siri adds): a name already on the list, matched like the catalog (case, spacing and simple plurals ignored), isn't added again. An open one comes back as it is with `existing: "open"`; a ticked one is unticked ("I need garlic again") and comes back with `existing: "reopened"`. New ones are added as usual. Without it, adding never looks at what's there.
* Who did it ([Who added it](#who-added-it)): items and steps carry `addedBy` and `checkedBy`, each an actor `{memberId}` (a family member) or `{label}` (a wall screen's or automation key's name, or `"Assistant"` for a connected app), or `null` when nobody is known. `checkedBy` is `null` while the item isn't done; unticking and `reset` clear it. `doneBy` (a string) is still there for older clients: the member id in `checkedBy`, else `null`. `PATCH` an item with `{done: true, doneBy}` to name the member who did it yourself. Lists carry `lastDoneAt` and `lastDoneBy` (an actor), set on a reusable list by a full `reset` with something ticked, or when its chore is done; both `null` until then. They're written by the same statements that add and tick, so adding and ticking cost no extra writes; a reset writes the list row once more.
* `POST /api/lists/{id}/items/move` `{itemIds, toListId}` moves items to another list of the same type (a different type, or the same list, is a `400`; an unknown list or item a `404`). Each keeps its id, fields, steps, discussion and meal links; both lists' `itemsRev` go up. It returns the moved items. MCP: `move_list_items` (`list`, `items` as ids or titles, `toList`).
* Steps: `POST /api/lists/{id}/items/{itemId}/steps` (`{title}`), `PATCH …/steps/{stepId}` (`title`, `done`, `sort`), `DELETE …/steps/{stepId}`, `POST …/steps/reorder` (`{stepIds}`). Each returns the whole updated item, including any automatic complete or re-open.
* List types: a shopping list's `catalog` is its type, `groceries` or `shopping` (`null` on to-do and reusable lists); `kind` stays `shopping` for both, so older apps keep working. `POST /api/lists` and `PATCH /api/lists/{id}` take `catalog`. Without one, a new shopping list is `groceries` when its name looks like groceries or the family has no Groceries list yet, else `shopping`, and a list switched to shopping keeps its type or takes the same rule.
* **Changed (2026-09-30):** remembered places, names, categories and autocomplete are per catalog. `GET /api/lists/{id}` suggests what's remembered from lists of the same type (and recipe ingredients on Groceries lists only), and adds fill from and remember into that catalog. Every catalog route takes `?catalog=groceries|shopping`, `groceries` when left out. `POST /api/lists/values` takes `catalog` to rename a department in one catalog only (since 2026-10-12, stores and aisles too). Meals add ingredients to Groceries lists only.
* Catalogs: `GET /api/lists/remembered` (`?catalog=`, `?q=` searches names, `?store=` keeps items found there, `?tag=` keeps items in that category, ignoring case; they combine) returns every remembered item by title: `{key, title, uses, lastUsed, category, places: [{store, aisle, updatedAt}], lastStore, tags}` (`lastStore`: where a new add goes; `tags`: its categories, in order). `PUT /api/lists/remembered/{key}` edits one: `title` (a respelling; a different name moves it to that name's key, `409` if that's another item), `category` (its department), `tags` (replaces its categories: up to 10, 40 characters each, trimmed, each once ignoring case; a category another item already has keeps that spelling; `[]` clears them; a new name carries them along) and `places: [{store, aisle}]`, which replaces its stores (stores left out are forgotten). Only given fields change. `POST /api/lists/remembered` adds one (`title`, `category`, `tags`, `places`) without putting it on a list; `409` if it's already there. `PATCH /api/lists/remembered-tags` `{from, to}` renames a category on every item in the catalog (`from` ignores case; an item that already has `to` keeps one), `to: null` removes it; it returns `{updated}`, the items changed. Display keys can read, add and edit items, including their categories; renaming or removing a category everywhere and forgetting an item are admin only (forgetting also forgets its categories).
* Pantry lists: a to-do list's `purpose` says what it's for, `pantry` or `null` (`null` on every other list). A pantry list is `kind: "todo"` with `purpose: "pantry"`, the way Groceries and Shopping are both `kind: "shopping"`, so older apps keep working and show it as a to-do list (its use-by dates as due dates). Pantry lists also carry `restock` ([Add used-up food to the grocery list](#pantry); `false` on other lists): with it on, `PATCH …/items/{itemId}` with `done: true` adds the item to the default Groceries list (else the first) unless an open item of that name is there, and `done: false` removes that grocery item again while it isn't ticked. `POST /api/lists` and `PATCH /api/lists/{id}` take `purpose` and `restock`; `pantry` on any other kind is a `400`, a list that stops being a to-do list loses it, and `purpose: null` makes it a plain to-do list. An item's `dueDate` is its use-by date, `gotOn` is when it was bought or received, and its `category` is where it's kept. `gotOn` is a nullable YYYY-MM-DD date accepted on create and update; null clears it, and API adds that omit it leave it unknown. Export and import preserve it. New pantry lists sort by `due` and group by `category`; becoming or no longer being a pantry list takes that view unless the request sets `sortBy` or `groupBy`. `overdueCount` counts items past their date. Items move only between pantry lists, and pantry items stay out of the Board's due items, a person's day (`GET /api/snapshot`) and the daily summary. A pantry list doesn't sync with a [to-do app](todo-apps.md): `PUT /api/tasks/links/{listId}` refuses one (`400`), and a synced list that becomes a pantry list stops syncing. `GET /api/pantry/expiring` and `GET /api/pantry/suggestions` read across pantry lists; see [Meals → API and MCP](meals.md#api-and-mcp). Export and import keep `purpose`; files from before it import as plain lists.
* MCP: `list_lists`, `create_list` and `update_list` (`kind` `groceries`, `shopping`, `todo`, `reusable` or `pantry`, where `pantry` makes a to-do list with `purpose: "pantry"` and `todo` on `update_list` makes it a plain one; `update_list` also takes `sortBy`, `groupBy` and `keepChecked`), `get_list` (with `store` for the trip view), `add_list_items` and `update_list_item` (both with `aisle`; adds use the remembered places), `set_store_aisle_order` (with `catalog`), `list_remembered_items` (with `tag`) and `update_remembered_item` (with `tags`) (the catalogs, each with `catalog`: `groceries`, the default, or `shopping`), `set_list_item_done`, `set_step_done`, `get_event_items`. Lists can be referred to by name.
* Discussion: `GET /api/notes?target=list_item:<id>`, `POST /api/notes` `{target, body, memberId?}`, `PATCH/DELETE /api/notes/{id}`; items in `GET /api/lists/{id}` carry `noteCount`. MCP: `list_notes`, `add_note`, `update_note`.
* Display keys (wall screens, kids' devices, widget keys) can't change a list itself: `PATCH /api/lists/{id}` from one may set only `sortBy`, `groupBy` and `keepChecked`, anything else is `403` ("Ask a grown-up to change this list."), and `DELETE /api/lists/{id}` and `PUT /api/lists/order` are `403`. They may create lists. Otherwise display keys have full access to items, steps and discussions, except that a kid's own device (a display key owned by a member) changes only items assigned to that member or to nobody, or on a list whose `memberIds` include them: ticking, editing, deleting, moving, steps, a `skipExisting` add that would reopen a ticked item, and `reset` / `clear-completed` with `itemIds` are `403` ("This device can only do that for Leo.") for anyone else's item. Without `itemIds`, `reset` and `clear-completed` on such a device sweep only those items. Adding items is open to every device. A kid's own device never writes the catalogs: its adds, edits, moves and finished trips remember nothing, and `POST /api/lists/remembered` and `PUT /api/lists/remembered/{key}` are `403` there.
* Export and import include each list's sort, type (`catalog`), **Keep checked items in place** and last done, each item's priority, aisle, steps and who added and checked off each one, the remembered places, the remembered item names, the catalog categories (`itemTags`, added to an item's categories on import), each with its `catalog`, and each store's aisle order with its `catalog` (`groceries` for files from before). Older export files import with Manual sort, the kind's default for keeping checked items, and the [name rule](#list-types) for list types and catalogs.

### When a save takes too long

Ordinary saves stop waiting after 30 seconds. Kinwall keeps your typed text and asks you to check
whether the change was saved: the server may have saved it before the reply stopped arriving.
Check the list before trying again. Uploads, imports and other deliberately slow operations keep
their own waiting times. Offline list changes with their own item IDs continue through the safe
retry queue.

Queued offline changes stay queued when the server takes too long to answer, even after repeated
waits. A timeout does not mean the server refused the change.
