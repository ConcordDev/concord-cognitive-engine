# Home — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run the house and the family: chores that get done, one shared list and calendar, the baby's day, and the projects and upkeep that keep the place standing.

## 0. Intake

Lenses merged in: `household` (home, named "Household" / "Home & Family"), `home-improvement` (domain file `homeimprovement.js`), `diy`, `parenting`. Proposal: `pets` too, as `lens-status.ts:944` already says.

**Plans disagree:** `lib/lenses/lens-status.ts:942–946` keeps home-improvement as its own super-lens that absorbs diy, and merges only parenting (and pets) into household. This sheet follows the merge map (one Home app). If the owner prefers two apps (Home & Family, and Home Projects), the rooms below split cleanly along that line.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| household | 48 | Keep chores with rotation and allowance, shopping lists, expense splitting, maintenance, Open Food Facts lookup. Its meal plans fold into Food |
| home-improvement | 48 | Keep projects with Gantt, idea boards, contractors and quotes, home inventory with warranties, maintenance, CPSC recalls |
| diy | 25 | Keep the build workshop: steps, bill of materials, tool check, cut list, publish and fork. Its five generic notebook lists go |
| parenting | 56 | Keep care logs (feeds, sleep, diapers, pumping, medicine), growth with WHO bands, milestones (CDC), appointments, caregivers with single-use share codes |

**Fix before ship:**
- Household runs two data layers on the same tabs (generic records for family, meals, chores, maintenance, calendar, budget, pets and contacts beside the real domain-backed ones). One layer.
- `EmergencyContact` stores a policy number and an **account number**; `FamilyMember` stores blood type and medications. Drop account numbers; keep health fields private and optional.
- Parenting **defaults a child's sex to "boy"** when not given, which changes the growth percentiles. Ask, or show both bands.
- "Publish journey" makes a **public, federated DTU with a child's age and routine**, and the private snapshot tags the child's name. Child data never goes public; remove the publish path for children.
- Growth percentiles are estimated from a median and a spread, not the WHO LMS tables. Use the real tables or say "approximate".
- Home-improvement's estimate uses fixed $/sq ft and a flat "45% DIY savings"; `permitCheck` is a keyword list with a fixed "$100–$500". Label as rough guides or point to the Trades kits.
- `diy safetyCheck` returns "clear to start" without covering electrical or gas. Add a plain line: "For wiring, gas or structural work, check your local code and use a licensed pro."
- DIY deletes ask for no confirmation; its dashboard shows stat cards twice.

Duplicates: maintenance (household, home-improvement), projects (three stores), shopping (two), expenses (two), calendars (household, parenting and the Calendar app: events go to Calendar), CPSC recalls (two), immunizations (parenting and Healthcare: one record, shown in both).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Parent running the house | Cozi, OurHome | Share chores fairly | Kids "forget" | Chores done, allowance paid fairly | Rotation assigns, kids tick on their phone, allowance totals from done chores |
| Couple or housemates | Splitwise (in-house) | Split shared costs | Bills piling up | Even at month end | Balances; settle recorded |
| Family | Cozi | One shopping list | Notes on three phones | One trip, nothing forgotten | Shared list updates live; ticked by whoever buys |
| New parent | Huckleberry | Track the baby's day | Night feeds | Doctor visit with real numbers | Feed, sleep, diaper logs; growth chart with WHO bands |
| Parent with a sitter | Huckleberry caregiver share | Hand over for the night | Sitter arrives | Sitter knows the routine and logs | Single-use code, sitter logs feeds; code expires |
| Homeowner | HomeZada | Keep the house maintained | Furnace filter, gutters | Nothing breaks for lack of care | Maintenance schedule reminds; log of done jobs |
| DIYer | Instructables, Houzz | Plan a weekend build | A shelf idea | Shelf on the wall | Steps, materials list with cost, cut list |
| Renter or homeowner | Moving checklists (Updater, MoveAdvisor) | Plan a move | Lease ends or house sold | Moved in on time, deposit back, nothing missed | Dated move plan: notice, deposit and move-out photos, utilities stop and start, change of address, movers, packing by room, keys; items land on Calendar |
| Homeowner | Houzz, Angi | Hire a contractor | Kitchen remodel | Job done by the right person | Quotes compared; contractor and job recorded |

Real devices: phones for the whole family (kids included, so the chore view is simple and big); laptop for projects.

Won't do: medical advice for a child ("Not medical advice. Call your pediatrician" on growth and medicine screens); replace a licensed pro for wiring, gas or structure; store bank or insurance account numbers.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Move · plan | Move plan from a moving date | Must | renter or owner, dates, rooms, utilities, change-of-address list, deposit photos | move template | household tasks with due dates | picking a move date creates dated items in order |
| Chores · assign | Chore board with rotation | Must | rooms, frequency, rotation, kid view | starter chores | household chores | rotation moves weekly |
| Chores · reward | Allowance from done chores | Expected | amount per chore, payout record | none | allowance actions | total = done chores × amount |
| Share · list | One shared shopping list | Must | aisles, who added, tick | none | household lists (merge home-improvement's) | two phones see the same tick |
| Share · money | Expense split | Must | who paid, split, settle record | none | `expense-*` | balances sum to zero |
| Plan · calendar | Family events go to Calendar | Must | per person colours | none | Calendar app | parenting appointments show in Calendar |
| Baby · log | Care logs and timers | Must | feed, sleep, diaper, pumping, medicine with dose | none | parenting care logs | timer survives phone lock |
| Baby · growth | Growth chart | Must | WHO bands by sex, asked not assumed | WHO tables | **fix** percentiles | known measurement lands on the WHO percentile |
| Baby · share | Caregiver access | Must | single-use code, 7-day expiry, what they see | none | caregiver actions | expired code refused |
| House · upkeep | Maintenance schedule | Must | tasks, intervals, reminders, log | starter list | one maintenance store | reminder on the due date |
| House · stuff | Home inventory with warranties | Expected | item, photo, receipt, warranty end | none | inventory actions | warranty-ending list |
| Build · plan | DIY build workshop | Must | steps, materials with cost, cut list, tool check | none | diy actions | materials total matches |
| Build · hire | Contractors and quotes | Expected | compare quotes, notes | none | contractor actions | quotes side by side |
| Safety · recalls | Recall alerts for items you own | Expected | CPSC by product | CPSC | one recall feed | a recalled crib model flags |

## 3. Identity (pitch: three directions, owner picks)

**A. The Fridge Door (recommended).** The family fridge in retro mint: magnets, a notepad, a kid's drawing, a calendar held by a magnet.
- **Signature: the magnet slide.** Each chore is a magnet. It slides from To Do to Done only when the server records it, with a little click. The allowance tally on the notepad updates from the server's count, never from the tap alone.
- **Palette family:** retro fridge mint, enamel cream, magnet black, tomato red as the only action colour.
- **Type:** Gabarito for headings, Lexend for controls (easy for kids to read), Azeret Mono for times and amounts.
- **Check at pitch:** tomato red against The Booth's tape-red; the mint base is what sets it apart.

**B. The Junk Drawer.** Tape measure, keys, batteries, a pencil stub. Signature: a project's tools click into place when the server confirms you have them. Good for DIY, weak for family.

**C. The Kitchen Table.** A family table with placemats per person. Signature: a person's placemat gets a sticker when their chores are done. Warm, but close to Food.

## 4. First ten minutes and defaults

First open: "Who lives here?" Add people (adults, kids, a baby) with first names only. Then three buttons: **Set up chores**, **Start a shopping list**, **Track the baby** (shown only if a baby was added).

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a person | first name | adult, kid or baby | Family | their card |
| New chore | name typed | weekly, rotating | Chores | the chore |
| New project | name typed | DIY by default | Projects | steps |

Empty states: Chores empty says "Add a few chores and I'll rotate them fairly." Baby logs empty says "Tap Feed, Sleep or Diaper to log the first one."

Privacy: children's records are private to the family by default and can't be published.

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Baby log export (CSV, PDF for the pediatrician) | dates and amounts intact |
| Shopping list share | another family member sees it live |
| Family events out as .ics | lands in Calendar and phones |

| Job | Edge case | Test or reason |
|---|---|---|
| Chores | someone away for a week | rotation skips them |
| Baby | twins | two children, logs never mixed |
| Growth | measurement far off the chart | shown with "check with your pediatrician" |
| Split | three-way uneven split | sums to the total |

## Build plan

1. Owner settles one Home app or two, and picks the identity.
2. Child-data fixes first (no sex default, no public publish, real WHO tables or "approximate").
3. One data layer in household; drop account numbers.
4. One store each for maintenance, projects, shopping, expenses; events to Calendar.
5. Safety lines for DIY wiring and gas.
6. Plan a move (added by the owner on Dec 17): a move plan built from the moving date for renters and owners, as in `docs/lens-dossiers/home.md` build step 15.
7. Builder walk on a parent's phone at night, then a role walk as a parent with a sitter.

Reuse: `HouseholdHome` panels, parenting `Pg*` panels, home-improvement Gantt and inventory, diy workshop.

## Folded lenses

### energy (from STANDALONE_APPS_SORT)

A new Energy room in Home, with the tabs below. The bill links to Money so housemates can split it.

| Capability | Where it lives |
|---|---|
| Live power: `live-sample`, `live-stream`, `energy-dashboard` | Energy room, Now |
| Readings and usage: `reading-log`, `reading-history`, `usage-breakdown`, `month-comparison`, `consumptionAnalysis` | Energy room, Usage |
| Devices: `device-add`, `device-list`, `device-update`, `device-delete`, `top-consumers`, `disaggregate` | Energy room, Devices (linked to appliances in the home inventory) |
| Solar and carbon: `solar-log`, `solar-summary`, `solar-self-consumption`, `solarEstimate`, `carbonFootprint` | Energy room, Solar |
| Rates and bills: `rate-set`, `rate-get`, `bill-estimate`, `cost-projection`, `tou-set`, `tou-get`, `tou-breakdown`, `cheapest-window` | Energy room, Bills; the monthly bill can go to Money as a shared expense |
| Usage goals and alerts: `goal-set`, `goal-list`, `goal-delete`, `usage-alerts` | Energy room, Insights |
| Public rate and mix data: `eia-electricity-rates`, `eia-generation-mix` | Energy room, Rates |
| Share: usage snapshot, send the estimated bill to a household member, CSV (`EnergyActionStack`) | Energy room, Share |
| Grid operator calculator: `gridStatus` (demand and capacity in MW) | Moves to Engineering (not a homeowner's job; lens-status already points energy there) |

Dropped: `feed` (pulls UK carbon-intensity periods into public global DTUs; a platform feed job, not this room's). The Concordia station "The Powerhouse" still opens `energy`; point it at this room or retire it.

### pets (from STANDALONE_APPS_SORT)

Weighed against `pets-product-sheet.md`, which argues Pets should stay its own app. It folds because Home already holds the same work for a baby: a shared care log, medicine, growth, appointments and a single-use caregiver code. A pet is cared for the same way by the same household. Pets gets its own room, so nothing in that sheet is lost: its parity sheet and fixes become this room's spec. The pets sheet's "Decision: Pets stays its own app" should change to match if the owner agrees.

A new Pets room in Home, with a pet picker and the tabs below. Pets also appear on "Who lives here?".

| Capability | Where it lives |
|---|---|
| Profiles: `pet-add`, `pet-list`, `pet-update`, `pet-delete`, `pet-detail`, `pets-dashboard` | Pets room, pet picker and profile card; Family shows each pet |
| Daily care log: `activity-log`, `activity-history`, `activity-delete`, `activityScore` | Pets room, Today ("Fed 7:10 by Sam") |
| Reminders: `reminder-create`, `reminder-list`, `reminder-complete`, `reminder-delete` | Pets room, Today (same reminder path as the rest of Home) |
| Shots: `vaccine-record`, `vaccine-list`, `vaccine-delete`, `vaccine-due-export`, `vaccinationSchedule` | Pets room, Health |
| Medicines: `medication-add`, `medication-list`, `medication-delete`, `medicationReminder` | Pets room, Health (dose log; missed-dose wording fixed) |
| Weight and symptoms: `weight-log`, `weight-history`, `weightTracker`, `symptom-log`, `symptom-list` | Pets room, Health |
| Vet visits and appointments: `vet-visit-log`, `vet-visit-list`, `vet-visit-delete`, `appointment-book`, `appointment-list`, `appointment-update` | Pets room, Health; appointments also show in Calendar |
| Records, photos and export: `document-add`, `document-list`, `photo-add`, `photo-timeline`, `photo-delete`, `health-record-export` | Pets room, Records & ID |
| Lost pet: `lost-card-create`, `lost-card-get`, `lost-card-list`, `lost-card-resolve` | Pets room, Records & ID; the finder sees a public card page outside the app, signed out |
| Emergency card (saved clinic, own vet, poison lines) | Pets room header, one tap from every tab |
| Pet costs: `expense-log`, `expense-summary`, `vetCostAnalysis` | Money (Home's expense split), tagged by pet; per-pet total on the Pets room |
| Household access: `access-grant`, `access-list`, `access-revoke` | Pets room, Sharing (one family access model with the rest of Home) |
| Sitters the owner invites: `caregiver-register`, `caregiver-list`, `booking-create`, `booking-list`, `booking-update` | Pets room, Sitters (time-limited code, same engine as Baby's caregiver share) |
| Food: `feedingPlan` | Pets room, Guides |
| Breeds: `breed-info`, `breeds-all`, `breed-care-guidance`, `feed` (Dog API breeds) | Pets room, Guides (reference shelf with sources) |

Dropped: `live_catfact`, `live_dog` (fun panels, not a job); the open sitter directory and sitter prices (wait on identity checks and money work); household's generic Pets tab (a third pet store, imported once into this room).

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
