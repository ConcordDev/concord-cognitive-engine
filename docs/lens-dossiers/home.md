# Home dossier

**Readiness tier: Not ready.** Home's numbers can't be trusted yet (a filter due in 3 days is called overdue, a rent bill due in 3 days counts as 0 bills due), every household job is split across two to four disconnected tools, and the app asks for bank account numbers, blood type and medications that a family organiser shouldn't hold.
**To reach Developing:** one Home app with one store per job (maintenance, chores, lists, projects, money splits, calendar), counts and due dates that agree everywhere, the sensitive fields and the public "routine" publish removed, a "Who lives here?" first run, and a move checklist for renters. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width 500 px (the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser time zone was UTC. Today there is no /lenses/home: the job is spread over /lenses/household (nine tabs), /lenses/home-improvement (ten tabs), /lenses/diy, /lenses/parenting and /lenses/pets. Plan tested against: `docs/lens-specs/household-product-sheet.md` and `docs/SUPER_APPS_MERGE_MAP.md` on PR 3288, and the builders' plan in `concord-frontend/lib/lenses/lens-status.ts:942–946`. The site chrome that covers buttons (footer, install banner, music bar) is fixed in unmerged PR 3286; it shows in this walk but isn't counted below.

People walked:
1. **Homeowner** tracking maintenance and repairs: add the furnace filter change, see what's due, fix a leaky faucet as a project with a budget, get a plumber's quote, log the dishwasher and its warranty, check recalls, keep a yearly smoke-detector check.
2. **Renter** sharing a flat: put the rent on the books, split the electric bill with a flatmate and settle up, keep the landlord and utility contacts, plan a move out.
3. **Family** sharing chores and a list: add a parent, rotate chores among the family, plan the week's meals and the grocery list, put events on a shared calendar, add a child and a pet.

Everything made is labelled TEST and private (list in section 9). Nothing was published, shared, sent or paid.

### Which plan the walk favours

**The single Home app (merge map: household absorbs home-improvement, diy and parenting, 4 → 1).** The builders' plan keeps Home improvement as its own app (absorbing DIY) next to Household (absorbing parenting and pets). The walk says the homeowner's jobs and the family's jobs share the same data: today maintenance lives in both apps and they disagree (household's check is wrong, home-improvement's reminders are right and can't see household's items); the rent bill is in Household while the repair's shopping list and budget are in Home improvement; the faucet project in Home improvement doesn't exist in DIY. Two apps would keep two maintenance stores and two project/shopping lists. Keep Home improvement's working engines (maintenance reminders with intervals and "Mark done & reschedule", warranty inventory, contractor directory, recalls) as Home's **House** room rather than as a separate app. Pets already has a tab in Household; keep it there (both plans agree pets join Household).

## 1. Identity

Home is the household's shared fridge door: who lives here, what needs doing this week, what's owed, what's due on the house, and the list for the shop. It is a family and home organiser, not medical, legal or financial advice, and it never holds bank or ID numbers.

Identity (pitch A from the product sheet, recommended there; owner hasn't picked): **The Fridge Door.** Retro fridge mint, enamel cream, magnet black, tomato red as the only action colour; Gabarito for headings, Lexend for controls (easy for kids to read), Azeret Mono for times and amounts. Signature: the **magnet slide**: a chore is a magnet that slides from To do to Done only when the server records it.

Roles and jobs (each ends outside the app). The product sheet has the parent, housemates, family list, new parent, sitter, homeowner, DIYer and contractor-hiring roles; the renter's move job is missing from it and is added here.

| Role | Reference | Job | Result outside the app |
|---|---|---|---|
| Parent | Cozi, OurHome | Rotate chores among the real family, kids tick them off, allowance follows | Chore chart printed or on each phone; allowance paid in person |
| Family | Cozi | One shared shopping list built from the week's meals | The list on everyone's phone at the shop |
| Family | Cozi, Google Calendar | Family events, bills and house jobs on one calendar | .ics or calendar sync in each person's own calendar |
| Housemates / renter | Splitwise | Split rent and bills, uneven when needed, settle up | "B owes A $45" settled by a payment outside the app |
| Renter | Moving checklists (Updater, MoveAdvisor) | Plan a move: notice date, deposit, utilities to stop and start, change of address | A dated checklist done; deposit returned |
| Homeowner | HomeZada | Maintenance schedule with intervals and reminders; warranties and manuals | A reminder on the day; the job logged as done |
| Homeowner hiring | Houzz, Angi | Collect two or three quotes, compare, pick a pro, track the job against budget | A signed quote with the chosen pro |
| New parent | Huckleberry | Feeds, sleep, growth on WHO charts, caregiver handoff | A handoff note the sitter can read |

Real device: grocery list and chore ticks on a phone in a shop and at home (owner). Won't do: hold bank, card, ID or medical numbers; pay or collect money (money is off); medical advice.

## 2. What full product means (build stages)

In the order a user meets them (LENS_ASSEMBLY_LINE stages in brackets):

1. **One door** [0]. /lenses/home is the only Home app, with rooms: Today, People, Chores, Food, House, Money, Calendar, Kids, Pets. /lenses/household, /lenses/home-improvement, /lenses/diy and /lenses/parenting redirect into the right room. Home improvement's Trades workspace strip goes away here.
2. **First ten minutes** [4]. "Who lives here?" asks names (with a "kid" switch and an "away" switch), then offers a starter house: a seasonal maintenance checklist (already in home-improvement), three starter chores, an empty shared list. Empty states say why and what next. No "Planned/Active/Overdue/Completed" status on people or contacts.
3. **One store per job** [2, 5]. One maintenance list (home-improvement's model: interval, last done, next due, Mark done & reschedule, seasonal track); one chore system (rotation over the real People, board, recurring templates, allowance); one meal plan and one grocery list; one shopping list with sections (groceries, house, project materials); one projects list (DIY and contractor jobs are project types); one split system for bills and expenses; one calendar that shows events, bills and house jobs.
4. **Counts that match** [5, 7]. Every tile and badge reads the same store as the list under it and refreshes after create without a reload. "Bills due" counts bills due in the next 30 days; "Rooms" counts rooms or is renamed.
5. **Money that splits right** [2]. Equal, by shares, by percent and exact amounts; three-way uneven split; settle-up with "B owes A $45.00"; rent and bills recurring with a frequency; budget remaining measured against income, or hidden until income is entered. Money is records only (no payments while money is off), and the app says so.
6. **House and hiring** [2]. Inventory with warranty and manual; recalls matched to owned items; contractor quotes attached to a project, side by side, with "pick this quote" setting the project budget; estimates and permit checks say they are rough and local rules vary.
7. **Moving** [1, 2]. A move as a dated checklist: notice to landlord, deposit and its return, utilities to stop and start (names only, no account numbers), change of address, packing by room, keys.
8. **Kids and pets** [2]. Child with sex unset by default, WHO growth with real percentiles and validation, caregiver handoff that never publishes; pets with vet, meds and reminders in the same calendar.
9. **Private by default** [5]. No account-number, blood-type or medication fields in Emergency or Family; Emergency holds names, phones and "where to find it" notes. No public publish of a household or child routine. Two accounts can't see each other's household; a shared household is by invite only.
10. **Holds up and feels right** [5, 7]. Saves show progress and land in under a second or say they're saving; nothing covered by site chrome at 390/1280/1440/1920; one room switcher on phone; every control has a name.

## 3. Walk findings

### Top 3 blockers

1. **Home's numbers can't be trusted.** The furnace filter, due 2026-12-20 (in 3 days), shows as "1 Overdue" with "d overdue" after Maintenance Check, while the Dashboard tile on the same page correctly says "Maintenance due 1, next 30 days". Root cause: the page saves `dueDate`, the `maintenanceCheck` macro reads `lastCompleted` + `intervalDays` (default 30), `maintenanceDue` reads `lastServiceDate` + `intervalDays` (default 365), and `HouseholdHome.tsx` ~line 441 sends neither, so every item is "never-completed" and overdue. The same pattern elsewhere: the rent bill due 2026-12-20 sits under Upcoming Bills but the "Bills Due" tile stays 0; Home improvement's tiles stayed "0 Projects, $0" after the $350 faucet project was made while its own Budget tab showed $350 (a reload fixed it); Budget shows "Remaining -$1,200.00" in red with no income entered; the week calendar is empty although a bill and a house job fall on Sunday.
   - Acceptance: one maintenance model (`intervalDays`, `lastDone`, `nextDue`); an item due in 3 days is "Due soon", never overdue; an item 2 days past due is "2 days overdue"; "Bills due" = 1 for a bill due in 3 days; tiles update after create without reload; Remaining is hidden or says "Add income to see what's left" until income exists; the calendar shows the bill and the job on 12-20.
2. **Every job lives in two to four places that don't talk.** Chores tab alone has four chore systems: Chore Management, Chore Board (its own rooms, vacation, leaderboard), a "household.choreRotation" panel that rotates demo people Alex, Sam and Jordan instead of the real family (TEST Parent is missing) and saves to nobody, and Recurring Task Templates. Meals has two planners and two grocery lists, plus Shared Shopping Lists and Home improvement's Shopping tab (four lists). Maintenance lives in Household (broken) and Home improvement (working), and neither sees the other's items. Projects live in Home improvement and DIY separately. Bills have "Split among" while Shared Expenses has its own splits. Calendars: Household week view, Household "Family Calendar" month view, Parenting "Family Calendar".
   - Acceptance: one component per job (listed in stage 3); the rotation uses People and saves assignments to each person; a chore made in one view shows in every view; the furnace filter appears in the House room's schedule; the faucet project appears wherever projects are listed; one calendar view.
3. **It collects what a family organiser shouldn't hold, and offers to publish it.** Emergency is headed "Critical contacts, medical info, and account numbers" and its form has two account number fields ("Policy / Account Number" and "Account Number"); Family asks for blood type and medications; the action panel offers "Publish Public routine DTU + federation". The product sheet lists these as fix-before-ship.
   - Acceptance: no account-number, policy-number, blood-type or medication fields anywhere in Home (schema and UI); Emergency holds name, relationship, phone and a free "where to find it" note; no public publish action in Home; a test that the household domain rejects those keys; a two-account test that one household can't read another's.

### Every issue

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| 1 | Blocker | Household › Home, Maintenance Check | Item due in 3 days called overdue, "d overdue" (blocker 1) | See blocker 1; unit test: nextDue = today+3 → not overdue |
| 2 | Blocker | Household › Chores | Four chore systems; rotation uses demo people and saves nowhere (blocker 2) | Rotation over People; assignments saved; one chore list |
| 3 | Blocker | Household + Home improvement | Two maintenance stores that don't share items (blocker 2) | One store; household item visible in House schedule |
| 4 | Blocker | Emergency, Family, action panel | Account numbers ×2, blood type, medications, public publish (blocker 3) | Fields gone; domain rejects keys; no public publish |
| 5 | Blocker | Renter role, everywhere | No move job anywhere: no checklist, deposit, utilities or change-of-address list; the product sheet has no renter role | Move checklist with dates; deposit line; utilities to stop/start; test creates a move and ticks items |
| 6 | Blocker | Home improvement › Contractors | Contractor has no quote amount, no link to a project, no compare; the note field was the only place for "Quote $240" | Quote (amount, scope, date, valid until) on a project; 2–3 quotes side by side; "Pick" sets project budget |
| 7 | Slows a pro | Household › Dashboard | "Bills Due" 0 with a bill due in 3 days (blocker 1) | Tile counts bills due in 30 days |
| 8 | Slows a pro | Home improvement › stat tiles | 0 projects / $0 after creating a $350 project; Budget tab says $350 (blocker 1) | Tiles update on create |
| 9 | Slows a pro | Household › Calendar | Bill and maintenance due 12-20 not on the week or month view; two calendars on one tab | One calendar showing events, bills, house jobs |
| 10 | Slows a pro | Household › Meals | Two meal planners, two grocery lists; Shared Shopping Lists a third list | One plan, one list with sections |
| 11 | Slows a pro | Household first run | Opens on all zeros; no "Who lives here?"; seasonal checklist exists only in Home improvement | First run asks members, offers starter house |
| 12 | Slows a pro | Every Household form | Modal titles and empties show raw types: "New MaintenanceItem", "New BudgetEntry", "No FamilyMembers found" | Plain words: "New house job", "No one added yet" |
| 13 | Slows a pro | Every Household record | Status Planned/Active/Overdue/Completed on people and contacts; a family member shows "planned" and an empty "Birthday:" | Status only where it means something; empty labels hidden |
| 14 | Slows a pro | Every Household form | Title and Name fields both asked | One name field |
| 15 | Slows a pro | Household › Home | House job has no repeat interval and no Mark done | Interval + Mark done & reschedule (as Home improvement) |
| 16 | Slows a pro | Household › Budget | Recurring bill has no frequency; Remaining -$1,200.00 red with no income | Frequency (weekly/monthly/yearly); Remaining hidden until income |
| 17 | Slows a pro | Household › Budget › Shared Expenses | Equal split only; saving takes ~10 s with no sign it's saving; "$-45.00" | Uneven splits; saving state under 1 s or a spinner; "−$45.00" |
| 18 | Slows a pro | Household › Budget | Bill "Split among" separate from Shared Expenses | One split system; bill splits show in balances |
| 19 | Slows a pro | Household › Emergency | Contact type defaults to Emergency Contact on the Utilities sub-tab | Type follows sub-tab |
| 20 | Slows a pro | Household header, Home improvement, DIY | Live indicator CONNECTING then Offline on every visit | Indicator hidden or truthful; no "Offline" when saves work |
| 21 | Slows a pro | Household action panel | Developer jargon (DTU, federation, macro names) in the main view | Plain actions or panel removed |
| 22 | Slows a pro | Home improvement header | Badge "Simulated: Not real data" while CPSC recalls are real and user data is the user's | Honest badge (user records + real public recalls) |
| 23 | Slows a pro | Home improvement › Recalls | Raw "2026-11-05T00:00:00" dates; recalls not matched to the dishwasher in inventory | "Nov 5, 2026"; owned items checked, matches flagged first |
| 24 | Slows a pro | DIY | Its own Projects list; the faucet project isn't there | One projects list |
| 25 | Slows a pro | Parenting | Child sex defaults to "Boy"; inputs labelled by placeholder only; its own Family Calendar | Sex unset by default; real labels; one calendar |
| 26 | Slows a pro | Home improvement at 500 px | Trades workspace strip squeezes into the header row beside share/export | Strip removed in Home; header fits at 390 |
| 27 | Slows a pro | Household at 500 px | Tab bar shows 4 of 9 tabs with no scroll hint; lens FAB and help bubble sit over the bottom of content | One room switcher; FAB above nav with no overlap |
| 28 | Polish | Household › Home | "Rooms" tile counts house jobs, not rooms | Count rooms or rename |
| 29 | Polish | Household controls | Paid button named "Check circle2"; colour swatches and meal-plan cells unlabelled; Home improvement price field unlabelled | Every control has a name (axe) |
| 30 | Polish | Home improvement | Tab switches lag 2–3 s; Projects tab scrolls out of the tab bar | Under 300 ms; active tab always visible |
| 31 | Polish | Home improvement › Inventory | Warranty to 2027-01-10 shows "23 days left" on 2026-12-17 (24) | Date math in local days; test |
| 32 | Polish | Household › Pets | Two create buttons (New Pet and floating "Add a pet"), down from three | One create action |
| 33 | Polish | Household desktop | Lens FAB sits on the music bar (chrome part in PR 3286) | FAB clear of bars |
| 34 | Pass | Household | Hotkeys don't fire while typing (FIX-household-002) | Keep test |
| 35 | Pass | Household | Escape closes the modal (FIX-household-003) | Keep test |
| 36 | Pass | Household › Shared Expenses | $90 split two ways: A +$45, B −$45, "B → A $45", Mark settled | Keep; add uneven case |
| 37 | Pass | Home improvement › Inventory | Dishwasher with warranty shows "Expiring", Expiring soon tile 1; empty form says "Asset name is required." | Keep |
| 38 | Pass | Home improvement › Maintenance | Seasonal track/untrack (FIX-home-improvement-012 looks fixed); interval 365 and Mark done & reschedule moved the job to 2027-12-17; "Task is required." | Keep; becomes Home's maintenance engine |

## 4. Visual direction

The Fridge Door on a light surface; the lens doesn't inherit the site's dark zinc cards.

- **Layout (desktop ≥ 1280):** a cream "door" (max 1200 px) on mint. Top: household name and the People strip (round magnets, 40 px, initials, the colour each person picked, labelled). Left column 760 px: Today (what's due today and this week, mixing chores, bills and house jobs, sorted by date). Right column 360 px: the shared list as a notepad and the week strip. Rooms as one horizontal room bar under the title with keyboard numbers 1–9.
- **Type:** Gabarito 700 for room titles (32/40) and card titles (20/28); Lexend 400/500 for controls and body (16/24, a size kids can read); Azeret Mono for times, dates and amounts (14/20, tabular). Money "$1,200.00", negatives "−$45.00".
- **Colour:** mint `#CFE8DC` page, cream `#FBF6EA` cards, magnet black `#1C1C1A` text (15.8:1 on cream, 13.2:1 on mint), secondary text `#4F5A54` (6.7:1 on cream). Tomato `#C8321F` only for the one main action per room, white text on it (5.3:1). Status: done `#1E6B45` (6.0:1), due soon `#8A5A00` (5.5:1), overdue uses tomato text with an icon, never colour alone. Hairlines `#A9C9BA` (1.66:1, lines only, never text).
- **Cards:** 12 px radius, 1 px hairline, no shadow except a 2 px "magnet" lift on the item being dragged.
- **Signature, magnet slide:** a chore magnet slides (180 ms) from To do to Done only after the server confirms, with a soft click; the allowance tally on the notepad reads the server's count. With `prefers-reduced-motion` it is a plain state change.
- **Empty states:** a hand-drawn line (one stroke, magnet black) and a sentence that says what to do, e.g. "No one's here yet. Who lives here?"
- **Phone (≤ 600, check at 390):** the room bar becomes one bottom bar of five (Today, Chores, Food, House, More) that replaces the site's bottom nav on this lens; the People strip scrolls sideways; the shared list opens full screen with big tick boxes (48 px); the lens FAB sits above the bar and never over content.
- **Visual-help repos:** MengTo/Skills (its no-ai-design-slop and audit skills to strip the generic dark-card look; its warm editorial layouts for the cream door) and struqapp/struq-design (craft and tells references, to keep the fridge-door metaphor restrained rather than kitsch) help most. sickn33/agentic-awesome-skills helps with accessibility and test checklists for the labelled-controls and contrast work. cloudai-x/threejs-skills and Moh4696/open-3d-skills don't fit Home: nothing here needs 3D, and a 3D house model would slow the jobs.

## 5. Code map

Paths in ConcordDev/concord-cognitive-engine (main 689ae1108).

Routes:
- `concord-frontend/app/lenses/household/page.tsx` → `LensShell` around `HouseholdHome`
- `concord-frontend/app/lenses/home-improvement/page.tsx` (155 lines, ten tabs, Trades workspace nav)
- `concord-frontend/app/lenses/diy/page.tsx` (134), `parenting/page.tsx` (84), `pets/page.tsx` (137)
- `concord-frontend/lib/lenses/lens-status.ts:942–946` (builders' plan), `lib/lenses/lens-merge-map.ts:282` (household "Home & Family")

Household (`concord-frontend/components/household/`):
- `HouseholdHome.tsx` (2002 lines): `MODE_TABS` 110–118; hotkeys ~199–215; types `MaintenanceItem` (`dueDate`, `serviceHistory`) ~80; macro payloads ~432–452 (maintenance sends name/category/priority only); Emergency sub-tabs 1310–1313; stat tiles 1787–1790 ("Rooms" = maintenance count, "Bills Due" = planned BudgetEntry)
- `HouseholdActionPanel.tsx` (grocery, chores, maintenance, summary, mint, DM, publish with `/api/dtus/:id/publish`, agent)
- `ChoreBoard.tsx`, `ChoreRotation.tsx`, `RecurringTemplates.tsx`, `AllowanceTracker.tsx`, `MealPlanner.tsx`, `SharedShoppingLists.tsx`, `ExpenseSplitter.tsx`, `FamilyCalendar.tsx`, `MemberNotifications.tsx`, `BarcodeLookup.tsx`

Home improvement (`concord-frontend/components/home-improvement/`):
- `ProjectsPanel`, `BudgetPanel`, `CalculatorsPanel`, `ProjectGantt`, `PhotoGallery`, `IdeaBoards`, `ContractorDirectory`, `ShoppingList`, `HomeInventory`, `MaintenanceReminders` (the model to keep), `ProductRecalls`, `HomeImprovementFeed`, `hi-shared.ts`

Server (`server/domains/`):
- `household.js` (1566 lines, 48 actions): `maintenanceCheck` ~136 (`lastCompleted`, default 30 days, no date → overdue "never-completed"); `weeklySummary` ~276 (`lastCompleted`); `maintenanceDue` ~308 (`lastServiceDate`, default 365); chore rotation, grocery list
- `homeimprovement.js` (909): `projectEstimate` ~13 (fixed $/sq ft table), `permitCheck` ~31 (keyword list, "$100-$500"), `colorPalette`, projects, tasks, expenses, contractors, inventory, maintenance reminders
- `diy.js` (848): `safetyCheck` ~226 (tool hazards only; no electrical or gas hazards)
- `parenting.js` (2324): child create defaults `sex` to "boy" ~851; CPSC child-recall feed ingests public DTUs ~2313 (public data, fine)
- `pets.js` (1808)
- Parenting UI: `concord-frontend/components/parenting/ParentingSection.tsx` (form default `sex: 'boy'` at 56, 81, 99)

Tests that exist: `server/tests/household-lens-macros.test.js`, `server/tests/depth/household-behavior.test.js`; home-improvement, diy, parenting and pets domain tests under `server/tests/`.

Specs on PR 3288: `docs/lens-specs/household-product-sheet.md`, `docs/lens-specs/home-improvement.md` (claims ~88% parity; the walk shows contractor quotes and recall matching aren't there), `home-improvement-capability-map.md`, `specs/home-improvement/CS-*.json`, `docs/SUPER_APPS_MERGE_MAP.md` lines 64 and 121.

## 6. Open fix tickets (latest status in `audit/fix-list/fix_tickets.jsonl`)

| Ticket | Status | This dossier |
|---|---|---|
| FIX-household-001 | OPEN | Re-check in PR 3 |
| FIX-household-002 hotkeys, 003 Escape | FIXED_PENDING_VERIFY | Verified on live (issues 34, 35) |
| FIX-household-004 contrast | FIXED_PENDING_VERIFY | Superseded by the Fridge Door tokens (PR 13) |
| FIX-household-005 negative numbers | OPEN | Closes (PR 5) |
| FIX-household-006 mobile clip, help overlap, three pet buttons | FIXED_PENDING_VERIFY | Pets now two buttons, help bubble still over content at 500 px → closes in PR 14 |
| FIX-home-improvement-001 Suggest palette crash | OPEN | Not walked; fold into PR 10 tests |
| FIX-home-improvement-002 "$$100-$500" | OPEN | Closes (PR 10) |
| FIX-home-improvement-003 empty forms no message | OPEN | Looks fixed on live ("Asset name is required.", "Task is required.") → verify and close |
| FIX-home-improvement-004 maxlength, 005 budget limits | OPEN | Closes (PR 5) |
| FIX-home-improvement-006 Escape, 007 hotkeys, 014 arrow keys | OPEN | Closes (PR 14) |
| FIX-home-improvement-008 activity logs as events, 009 HYPER/MEGA items | OPEN | Closes (PR 10) |
| FIX-home-improvement-010 purchases don't update Spent | OPEN | Closes (PR 9) |
| FIX-home-improvement-011 no edit for boards, inventory, maintenance, contractors | OPEN | Closes (PR 8, PR 11) |
| FIX-home-improvement-012 seasonal track | OPEN | Looks fixed on live (issue 38) → verify and close |
| FIX-home-improvement-013 export only recalls | OPEN | Closes (PR 15) |
| FIX-home-improvement-015 contrast, 016 390 px, 017 delete confirm | OPEN | 015 → PR 13; 016 → PR 14; 017 → PR 7 |
| FIX-diy-002 form vanishes, 003 cut list, 004 "0h", 005 validation, 007–010 | OPEN | Moot once DIY becomes a project type (PR 9); carry 003 and 005 as tests there |
| FIX-diy-001, 006 | FIXED_PENDING_VERIFY | Verify after PR 9 |
| FIX-parenting-002 Log care covers content, 006 /api/lens/run 400s, 007, 008, 010, 011 | OPEN | 002 → PR 14; 008 → PR 7; 010 → PR 12; 006, 007, 011 → PR 12 |
| FIX-parenting-001, 003, 004, 005, 009 | FIXED_PENDING_VERIFY | Verify in PR 12 |
| FIX-pets-002 export, 003 weight validation, 007 search, 008 photo URL | OPEN | 003, 008 → PR 5; 002 → PR 15; 007 → PR 12 |
| FIX-pets-001, 004, 005, 006 | FIXED_PENDING_VERIFY | Verify after the Pets tab move |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

One PR each, smallest first. Every PR names the issue numbers it closes.

1. **Remove what shouldn't be there.** Drop account-number, policy-number, blood-type and medication fields from Emergency and Family (types, forms, server schema rejects the keys); Emergency header "Who to call and where things are"; remove "Publish Public routine" and the developer action panel from Household. Tests: domain rejects `accountNumber`, `bloodType`, `medications`; no publish action rendered; existing records with those keys load with the keys stripped. Closes 4, 21.
2. **Honest maintenance dates.** One maintenance model (`intervalDays`, `lastDone`, `nextDue`) in `household.js`; `maintenanceCheck`, `maintenanceDue` and `weeklySummary` read it; the page sends it; migration maps `dueDate` → `nextDue`. Tests: nextDue today+3 → due soon; today−2 → "2 days overdue"; no dates → "No date set", not overdue. Closes 1.
3. **Counts that match.** Tiles read the same query as their lists and refresh on create (household and home-improvement); "Bills due" = bills due in 30 days; "Rooms" renamed "House jobs"; Remaining hidden until income. Tests: create bill due +3 → tile 1 without reload; create project $350 → tiles 1/$350. Closes 7, 8, 16 (part), 28.
4. **Plain words in forms.** Friendly type names for modals and empties; one name field; status only on chores, jobs and bills; empty labels hidden. Tests: snapshot no "MaintenanceItem"/"FamilyMembers" text; family card without birthday shows no "Birthday:". Closes 12, 13, 14.
5. **Input limits and money format.** Non-negative amounts, max lengths, weight and budget ranges, money "−$45.00", warranty days in local dates. Tests: −1 and 99999999999 rejected with a message; `-45` → "−$45.00"; 2026-12-17 → 2027-01-10 = 24 days. Closes 17 (format), 31.
6. **One chore system.** Keep Chore Management data, make Board, Rotation and Templates views of it; rotation over People and saves the assignee; allowance from server counts. Tests: rotate with members [TEST Parent, Kid] assigns both and persists; a chore ticked on the Board shows done in the list. Closes 2.
7. **Delete confirms and undo.** Confirm (or undo toast) for every delete in Home. Tests: delete then undo restores. Closes HI-017, parenting-008.
8. **One maintenance store in the House room.** Move `MaintenanceReminders` into Home as the only maintenance view; import household maintenance items; seasonal checklist as the starter; edit for each item. Tests: household item appears in House schedule; Mark done moves nextDue by interval. Closes 3, 15, HI-011 (maintenance).
9. **One projects list and one shopping list.** DIY and contractor jobs as project types; purchases update Spent; one list with sections (groceries, house, project). Tests: project made in House shows in DIY view; purchase $40 → Spent $40; grocery item and project item in one list under two sections. Closes 10, 24, HI-010.
10. **Hiring with quotes, honest estimates, recalls that matter.** Quote (amount, scope, date, valid until) linked to a project; compare 2–3; Pick sets budget; estimate and permit results say they're rough and local rules vary, "$100–$500"; recall dates formatted, owned items matched first; badge wording. Tests: two quotes → compare shows both, pick sets budget; recall for "dishwasher" flags the TEST dishwasher. Closes 6, 22, 23, HI-002, HI-008, HI-009.
11. **One split system and real splits.** Bills and expenses share balances; equal, shares, percent, exact; recurring frequency; saving state. Tests: $90 split 2:1 → A +$30 / B −$30 settle; three-way exact split sums to total; rent monthly creates next due. Closes 16, 17, 18.
12. **Kids, pets and one calendar.** One calendar component that shows events, bills, house jobs, pet reminders; parenting into Kids room with sex unset by default, labels, edit child, search; Pets tab one create action. Tests: bill on 12-20 renders on the week view; child created without sex has none; Kids has no publish. Closes 9, 25, 32, parenting-006/007/010/011.
13. **Fridge Door tokens.** Apply the palette, type and cards in section 4 to every room; magnet slide on chore done after server confirm. Tests: jest-axe colour contrast on each room; no `zinc-`/`amber-` classes under the Home components; reduced motion disables the slide. Closes 29, FIX-household-004, HI-015.
14. **Phone layout and keys.** One bottom room bar on this lens; FAB and help above it; tabs never hidden; Escape and hotkeys in Home improvement views; arrow keys in the room bar. Tests: layout at 390 with no overlap; arrow keys move rooms. Closes 26, 27, 30, 33, HI-006/007/014/016, parenting-002.
15. **First run, moving, and the one door.** (Moving confirmed by the owner on Dec 17: renters and homeowners both plan a move here.) "Who lives here?" with starter house; Move checklist (notice, deposit, utilities by name, change of address, keys) as a template; export of the whole household; /lenses/home with redirects from household, home-improvement, diy, parenting. Tests: new account sees the first run; move template creates dated items; old routes redirect to the right room; export round-trips. Closes 5, 11, 20, HI-013, pets-002.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (roles in section 1; the renter's move job is new and needs his approval)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: 3 roles; maintenance, hiring and moving stop before their outside result)
- [ ] Real-device checks done by the owner, or named and scheduled (shared list and chore ticks on a phone in a shop)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists" (four chore systems "exist"; none does the rotation job)
- [ ] What the app won't do is said in the app, with the reason (no payments while money is off; no bank, ID or medical numbers; not medical advice)

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open (seasonal checklist: yes, but only in Home improvement)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (calendar .ics in, contacts)
- [ ] Every way out round-trips (.ics out, list to phone, household export, .dtu)
- [ ] Saved work from the old version still loads (household, home-improvement, diy, parenting, pets records after the merge)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (shared expense took ~10 s with no saving state)
- [ ] Edge list per job has tests (someone away, twins, off-chart growth, three-way uneven split, bill on a weekend, item with no date)
- [ ] Two accounts can't see or change each other's work

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [x] Shortcuts work whatever has focus (Household: hotkeys don't fire while typing; Home improvement still open)
- [ ] What the user just made stays on screen after create (tiles lag; shared expense appeared after ~10 s)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk (home-improvement.md claims ~88% without one)
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to the line: (a) when a macro and a page name the same field differently, the macro's output is wrong for every item, so test payloads end to end; (b) a merged app must count duplicate systems per job before it builds anything new

## 9. Test data left in the Conclaude account

All private, all labelled TEST:
- Household house job "TEST walk - change furnace filter" (Basement, due 2026-12-20, $18.50, vendor "TEST Hardware")
- Household bill "TEST walk - rent" ($1,200.00, Housing, due 2026-12-20, recurring, split TEST Renter A/B)
- Household shared expense "TEST walk - electric bill" ($90.00, Utilities, paid by TEST Renter A, split A/B, not settled)
- Household family member "TEST Parent" (Parent)
- Home improvement project "TEST walk - fix leaky kitchen faucet" (Kitchen, budget $350)
- Home improvement contractor "TEST Plumber A" (plumbing, note "Quote $240 for faucet cartridge")
- Home improvement inventory "TEST walk - dishwasher" (TEST Brand TEST-100, $899, bought 2023-06-01, warranty to 2027-01-10)
- Home improvement maintenance reminder "Test smoke and CO detectors" (seasonal, tracked, marked done, next due 2027-12-17)
- Not left: no emergency contact saved, no child or pet added, no chore, meal or calendar event saved; nothing published, shared, sent or paid
