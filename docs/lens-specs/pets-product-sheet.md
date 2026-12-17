# Pets — product sheet

> **Owner's call, Dec 17, 2026:** Pets folds into Home. This sheet's case for a separate app is kept for the record; its features become Home's Pets room.

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** keep every pet's care straight for the whole household: shots and meds on time, who fed and walked them today, a record to hand the vet or the sitter, and a lost-pet card that works for a stranger with no account.

## 0. Intake

Lenses in this app: `pets` (home, standalone in the merge map). No super-app row sends pieces here today, but three other plans touch it:

- `lib/lenses/lens-status.ts:944` merges pets into household as a "mode". The Home sheet (`household-product-sheet.md`) repeats that as a proposal.
- The Healthcare sheet takes `veterinary` (the clinic side) and also plans an owner-side "A pet" profile with vaccines in My Health.
- Household's own page has a Pets tab (`HouseholdHome.tsx:118`, `:266`) backed by generic `useLensData('household', 'Pet')` records: a third pet store.

**Decision: Pets stays its own app.** The users and jobs are not Home's. A pet has its own medical record, a daily care log shared by several people, an outside sitter or walker, and a public lost-pet card read by strangers. Home's eight jobs (chores, money split, baby, upkeep, DIY) already fill that app, and none of its references (Cozi, Huckleberry, HomeZada) carry pet care. The real products here are separate apps (11pets, Pawprint, Rover). Folding Pets into Home would also split one animal across three places: vaccines in Healthcare, walks in Home, the lost card nowhere obvious. **Count change: none.** The merge map stays at 164. If the owner still wants it folded, Pets becomes a room in Home and the count goes to 163; everything below still applies as that room's spec.

**Where the vet records live.** Healthcare keeps `veterinary` as the **clinic** side (patients, SOAP, prescriptions, invoices, inventory). The **owner's** pet record lives here, in one store. Healthcare's "A pet" profile should open Pets rather than make a second pet record. The two sides meet later through the health record file (`concord-pet-health-record/v1`): the owner hands it to a clinic, and a clinic's visit summary can come back into Pets as an attached document. The Home sheet should drop "Proposal: pets too", and household's Pets tab should import once into Pets and then link here.

Actions: **62** (60 registered in `server/domains/pets.js`, plus `live_catfact` in `curated-free-apis.js` and `live_dog` in `civic-data-apis.js`).

| Area | Actions | Keep / merge / move / drop |
|---|---|---|
| Profiles | `pet-add`, `pet-list`, `pet-update`, `pet-delete`, `pet-detail`, `pets-dashboard` (6) | Keep. Add species beyond dog and cat to every guide, or say there is no guide |
| Vaccines | `vaccine-record`, `vaccine-list`, `vaccine-delete`, `vaccine-due-export` (4) | Keep. Add a certificate photo or PDF through `POST /api/artifact/upload` |
| Vaccine guide | `vaccinationSchedule` (1) | Keep after the fix below; read the stored records, not a pasted list |
| Medicines | `medication-add`, `medication-list`, `medication-delete` (3) | Keep. Add a dose log (given, skipped, by whom) |
| Medicine timing | `medicationReminder` (1) | Merge into the dose log; drop its wording |
| Vet visits and appointments | `vet-visit-log`, `vet-visit-list`, `vet-visit-delete`, `appointment-book`, `appointment-list`, `appointment-update` (6) | Keep; rename "book" to "add" |
| Body and daily care | `weight-log`, `weight-history`, `activity-log`, `activity-history`, `activity-delete`, `symptom-log`, `symptom-list` (7) | Keep as the one daily log |
| Stateless calculators | `weightTracker`, `activityScore` (2) | Merge into the stored weight and activity history (kg, one source) |
| Reminders, documents, money | `reminder-create`, `reminder-list`, `reminder-complete`, `reminder-delete`, `document-add`, `document-list`, `expense-log`, `expense-summary` (8) | Keep; documents get real files |
| Cost and food guides | `vetCostAnalysis`, `feedingPlan` (2) | Merge `vetCostAnalysis` into `expense-summary`; keep `feedingPlan` after the fix |
| Household sharing | `access-grant`, `access-list`, `access-revoke` (3) | Keep; fix roles and invite by username |
| Sitters and walkers | `caregiver-register`, `caregiver-list`, `booking-create`, `booking-list`, `booking-update` (5) | Keep for sitters the owner invites; **drop the open directory** until there is verification and money work |
| Record out, photos, lost pet | `health-record-export`, `photo-add`, `photo-timeline`, `photo-delete`, `lost-card-create`, `lost-card-get`, `lost-card-list`, `lost-card-resolve` (8) | Keep |
| Breed reference | `breed-info`, `breeds-all`, `breed-care-guidance`, `feed` (4) | Keep as a reference shelf with sources |
| Fun panels | `live_catfact`, `live_dog` (2) | Drop from the app body (domain actions stay). Cat facts and random dog photos are not a job |

Surfaces: **keep** `PetCareSection`'s pet picker, `PetProfileCard`, the Health, Weight & Care, Reminders and Records & ID panels, `PetsKeepMenu` (record to a private DTU and a Thread draft); **merge** `ActivityWeightDashboard` and `PetCarePlanner` (Insights tab) into the daily log and the guides, and the Quick actions drawer (`PetActionDrawer`) into the rooms; **drop** `NorthStarFrame`, `DepthBadge` and the "Live dog-breed reference feed" button from the body, `CatFactsPanel`, `DogPanel`, and household's generic Pets tab.

**Fix before ship:**
- **The lost-pet link goes nowhere.** `copyShareLink` builds `/lenses/pets?lostToken=…`, but `page.tsx` never reads `lostToken` and there is no public page, so a finder sees nothing. The public `lost-card-get` also returns `ownerUserId`, and a card marked "safe" still publishes the phone number. Build a public card page that shows only what the owner chose, and hide contact details once the pet is home.
- **Medicine wording can cause a double dose.** `medicationReminder` tells the owner to "administer immediately" when a dose is overdue. A missed dose must say: check the label or call your vet before giving it, and never give two doses to catch up.
- **The emergency button asks a chat agent for the "nearest" 24-hour clinic with no location** (`PetActionDrawer.tsx:176`). An emergency path must not depend on a model guessing. Show "Call your vet or the nearest emergency clinic now", the owner's saved emergency clinic, and the two poison lines (ASPCA Animal Poison Control Center, Pet Poison Helpline; both may charge a fee; numbers checked at build).
- **No toxic-food or poison warning anywhere** (grep for toxic, xylitol, chocolate, poison finds none). Add a sourced "Can my pet eat this?" check and a short list of human medicines that poison pets (ibuprofen, naproxen, acetaminophen for cats). An item not on the list says "not on our list, ask your vet", never "safe".
- **`feedingPlan` under-feeds young and nursing animals.** It uses 2.0 × RER for any animal under a year and 2.5 × for nursing; common guidance is about 3 × for puppies under four months and far more for nursing mothers (to verify against AAHA at build). It also returns 0 kcal with `ok: true` for rabbits and birds, assumes 350 kcal per cup, and applies "puppy" to kittens. Use sourced factors, ask for the kcal per cup on the bag, refuse species it can't do, and say "start from the label and your vet".
- **`vaccinationSchedule` uses one 12-month interval for rabies and DHPP**, has no puppy or kitten series, and says "schedule vet visit immediately". Rabies boosters are one or three years by vaccine label and local law. Model the series, mark core and lifestyle shots, and carry the advisory that `veterinary`'s own `vaccineSchedule` already has.
- **"Book vet visit: Real appointment + auto reminder" books nothing.** `appointment-book` writes a note to the owner's own list; no clinic is told. Rename to "Add a vet appointment".
- **Household sharing is half built.** A "co_owner" or "caregiver" grant can add photos and appointments, but every log action (`vaccine-record`, `medication-add`, `weight-log`, `activity-log`, `reminder-*`) checks `findPet` for the owner only, so a partner can't log a walk or a dose. Grants take a raw user id (`access-grant` `params.userId`), and the drawer asks for a vet's "Concord user id" to DM. Invite by username, and respect roles on every write.
- **The sitter directory is open and unchecked.** Anyone can register; `caregiver-list` exposes each caregiver's `userId`; `booking-update` lets the owner set their own booking to "confirmed" or "completed" and then rate it. Booking cards show "$" estimates though payments wait. Keep sitters to people the owner invites, check each status change against the role, and show no money until money work is back.
- **Misleading labels.** "Documents" stores a title and a kind with no file; photos are pasted URLs, not uploads; `PetCarePlanner` prints macro names on screen ("pets.feedingPlan · vaccinationSchedule…"); the page header comment and the capability map say the drawer, planner and dashboard were retired while `PetCareSection` still mounts all three.
- **`weightTracker` never flags a dog** (no dog range, so `range.max` is null) and works in pounds while the store is in kilograms.
- **Breed guidance reads as medical.** `breed-care-guidance` builds "health risks" from weight bands and a name regex and tells owners to "use joint support". Show the source, say "general breed information, not a diagnosis", and drop supplement advice.
- Inline hex in TSX (`PetActionDrawer.tsx`, `ActivityWeightDashboard.tsx`, `PetWellnessPanel.tsx`); star rating buttons all labelled "Favorite".

Duplicates: three pet stores (pets.js, household's generic Pet records, Healthcare's planned pet profile); vaccines (`vaccinationSchedule` vs `vaccine-list`, and `veterinary` `vaccine-*` on the clinic side); weights (`weightTracker` in lb vs `weight-history` in kg); activity (`activityScore` vs `activity-history`); costs (`vetCostAnalysis` with unsaved rows vs `expense-summary`); appointment and lost-card forms in both the drawer and Records; two record exports (`health-record-export` and the Keep menu, which is fine: one builds on the other).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Pet owner | 11pets, Pawprint | Keep shots current | New puppy, a paper certificate from the shelter | Every booster given on time; boarding accepts the record | Certificate photo attached; due dates in the owner's own calendar from the .ics with a 7-day alarm |
| Pet owner | 11pets | Give a course of medicine right | Vet sends home 14 days of antibiotics, twice a day | Course finished, no missed or doubled dose | Dose log shows 28 entries, each with time and who gave it |
| Pet owner | Pawprint | Hand over a clear record | New vet, groomer or boarding kennel asks for records | They read it and accept the pet | PDF opens on their phone; JSON re-imports into another account |
| Pet owner | 11pets | Watch weight and symptoms | Older cat eating less | Vet sees real numbers at the visit | Weight chart in kg or lb, symptom log with dates, both in the record |
| Household member | 11pets family sharing | Share the daily care | Two people, one dog, "did you feed him?" | Fed once, walked twice, nobody guesses | Partner logs on their phone; "Fed 7:10 by Sam" shows for both |
| Sitter or walker the owner knows | Rover (care instructions and Rover Card visit reports) | Look after the pet for a weekend | Owner leaves tomorrow | Pet fed, walked and dosed; owner reassured | Sitter opens the care sheet by a time-limited code, logs each visit with a note and photo; owner sees it |
| Pet owner | PawBoost, Petco Love Lost | Get a lost pet home | Dog slipped the gate | Finder calls the owner | Public card opens signed out on another phone; printable poster; contact hidden once marked home |
| Person who found a pet | none (no account) | Reach the owner | A dog with a tag at their door | The owner's phone rings | The card shows only what the owner chose to publish |

Real devices and outside services: the owner's phone at 390 px (camera for certificates and photos, the main daily use); a second phone for the partner and one for the sitter; a signed-out phone for the lost card; a printer for the poster; Google or Apple Calendar for the .ics; The Dog API and The Cat API for breed data. The owner runs the calendar import and the poster print.

Won't do, said in the app: diagnose, triage or recommend treatment ("Not veterinary advice. If you're worried, call your vet."); work out a medicine dose (the app records what the vet prescribed, it never calculates one); find strangers to care for a pet (no open sitter directory until there is identity checking and money work); take or show payments for sitters (payments wait); pull records straight from a clinic's system (upload the certificate instead).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Profile · add | Pet profile | Must | name, species (dog, cat, rabbit, bird, reptile, small mammal, other), sex, birth date or approximate age, neutered, weight with kg/lb, microchip, photo upload, own vet and emergency clinic | species list | `pet-add`, `pet-update`, **add** vet and emergency clinic fields | rabbit saves and every guide says what it can't do for a rabbit |
| Shots · record | Vaccine record | Must | name, date given, next due from the certificate (never guessed), vet, lot, certificate file | none | `vaccine-record`, **add** upload link | certificate PDF stays attached after reload |
| Shots · plan | Vaccine guide | Must | puppy and kitten series, core vs lifestyle, rabies 1 or 3 years, "confirm with your vet" | AAHA canine and AAHA/AAFP feline tables (to verify) | `vaccinationSchedule` **fix** | 8-week puppy lists DHPP at about 8, 12 and 16 weeks; reptile says no guide |
| Shots · remind | Calendar export | Must | all pets or one, 7-day alarm | none | `vaccine-due-export` | .ics imports into Google Calendar with the alarm |
| Meds · add | Medicine as prescribed | Must | amount, unit, form, times, with food, start, end, vet's note | none | `medication-add` **add** unit and times | "1 tablet, 8:00 and 20:00, 14 days" saves as 28 doses |
| Meds · give | Dose log | Must | given, skipped with reason, by whom, undo; missed-dose text | none | **new** `dose-log`, `dose-undo` | second carer sees "given 8:02 by Sam" and can't log it twice without a warning |
| Day · log | Daily care log | Must | feed, walk, potty, groom, play, train; duration; by whom; one tap from the phone | none | `activity-log`, `activity-history` with `by` | partner's walk shows on the owner's phone |
| Body · weight | Weight chart | Must | kg/lb toggle, trend over real dates, species range where sourced | sourced ranges or none | `weight-log`, `weight-history` | 10 kg entered as 22.05 lb reads 10.0 kg |
| Body · symptoms | Symptom log and "call now" card | Must | symptom, severity, date, note; severe or listed signs show the call card; no diagnosis | warning signs list | `symptom-log`, `symptom-list` | logging "severe" shows the call card, never a cause |
| Safety · poison | Can my pet eat this? | Must | food or household item, species, sourced answer, poison lines | ASPCA toxic plant and food lists (to verify) | **new** `toxic-check` | "grapes, dog" says toxic with its source; "kale" says not on our list, ask your vet |
| Safety · emergency | Emergency card | Must | saved emergency clinic, own vet, poison lines, one tap to call | numbers checked at build | profile fields | card opens in one tap from every room, works offline |
| Share · household | Household access | Must | invite by username, roles (co-owner, carer, viewer) enforced on every write, revoke | none | `access-*` **fix**, `resolveSharedPet` on all writes | viewer is refused on `weight-log`; carer can log a dose |
| Share · sitter | Sitter care sheet and visit reports | Must | care sheet (feeding, meds, vet, emergency, habits), time-limited code, visit report with note and photo | none | `booking-*` for invited sitters, **new** care-sheet share | expired code refused; report shows on the owner's phone |
| Record · out | Health record | Must | PDF and JSON, pick sections | none | `health-record-export` **add** PDF | PDF fits two pages for a typical pet; JSON re-imports |
| Lost · publish | Lost-pet card | Must | photo, markings, last seen, contact the owner chooses, poster, mark home | none | `lost-card-*` **fix**, **new** public page | link opens signed out without `ownerUserId`; after "home" no phone shows |
| Visit · note | Vet appointments and visits | Expected | add appointment, mark done, visit notes and cost | none | `appointment-*`, `vet-visit-*` | done appointment with a cost becomes a visit and an expense once |
| Food · amount | Feeding guide | Expected | weight, life stage, neutered, kcal per cup from the bag, source shown | sourced factors | `feedingPlan` **fix** | 10 kg neutered adult dog: RER 394, about 630 kcal a day at 1.6 × |
| Money · record | Pet expenses | Expected | category, amount, per pet, month total | none | `expense-*` | visit cost counted once |
| Breed · read | Breed reference | Expected | temperament, life span, weight, source, "not a diagnosis" | Dog API, Cat API | `breed-info`, `breed-care-guidance` | offline shows "breed data unavailable", not generic risks |
| Photos | Photo timeline | Later | upload, caption, milestone | none | `photo-*` via artifact upload | photo survives reload |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every A in this PR, including Sports, Travel and Fashion, which appeared while this sheet was written: not The Fridge Door's magnets, not The Medicine Cabinet's bottles, not The Recipe Tin or The Cork Wall's cards, not The Steamer Trunk's leather and labels, not The Cleaner's Rail's paper tags, and not the tennis-ball yellow that Sports took.

**A. The Tag Ring (recommended).** A dog's collar dropped on the hall table by the front door, its split ring hung with tags: the engraved ID tag, the rabies tag, the town licence. Each pet is a collar. Black nylon webbing, white stitching, brushed aluminium tags, a slate tile floor, a leash on the hook. It fits every role: the owner's records are the tags, the household sees the same collar, the sitter gets the collar's care sheet, and the finder reads the ID tag.
- **Signature: the tag clink.** When the server records a vaccine with a due date, a matching tag drops onto the pet's ring with a small clink, stamped with the due month. When the server's due state turns overdue, that tag dulls to bare grey. The ID tag is engraved only when the server publishes the lost card, and it carries the public link. Nothing hangs or dulls on a tap alone.
- **Palette family:** brushed aluminium, slate tile grey, black nylon webbing, white stitching; anodized fuchsia (the colour of a cheap aluminium pet tag) as the only action colour.
- **Type:** Michroma for pet names and room titles (wide engraved-tag lettering, large sizes only), Inclusive Sans for controls (built for legibility, which matters on the Emergency card), Source Code Pro for dates, doses, weights and microchip numbers.
- **Check at pitch:** fuchsia against The Flag Line's flagging-tape pink and The Phrasebook's berry raspberry. Keep it a cool, metallic purple-pink on aluminium, never fluorescent and never on paper. Brushed aluminium sits near The Bench's stainless steel, so the tags carry the look, not a steel surface. The tag clink fires on the same event as Healthcare's vaccine card stamp, so the two must look nothing alike: a hanging metal tag, not a stamp on paper.

**B. The Walk.** The app as a walker's route: a neighbourhood map, paw-print trails, a poop-bag dispenser on the leash. Signature: a walk's route line draws only when the server saves the visit report. Strong for walkers and sitters. Risk: map-first sits near The Flag Line and The Situation Room, needs GPS on the phone, and gives cat, rabbit and bird owners little.

**C. The Vet Folder.** The clinic's take-home folder: vaccine certificates, a weight chart, a magnet with the clinic's number. Signature: a certificate is stapled in when the server records a vaccine. Risk: clinical and paper-heavy, close to The Medicine Cabinet and The Punch Clock's manila, and weak for the daily care log that people open most.

## 4. First ten minutes and defaults

First open: "Who's your pet?" Name, species, and birth date or "about how old", then weight with a kg/lb switch. No demo pet and no fake records. After saving, three buttons: **Add a shot from the certificate**, **Add a medicine**, **Log today's walk or meal**. The **Emergency** button sits in the top bar from the first second: call your vet, your emergency clinic (asks once to save it), and the poison lines.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a pet | name typed | species picked, kg or lb remembered | top of the collar row | the new pet, its profile |
| Add a shot | from the certificate | due date typed from the certificate, never guessed | Health, newest first | the shot, with "attach the certificate" |
| Add a medicine | name typed | amount, unit, times asked next | Health · Medicines | the dose schedule for today |
| Log care | "Walk" by default for dogs, "Meal" for others | logged by the signed-in person | Today | today's log, newest first |
| Invite household | username typed | carer by default | Sharing | the invite, waiting |
| Make a sitter sheet | "Care for <pet>, <dates>" | code expires at the end date | Sitters | the sheet preview |
| Report lost | "<pet> is missing" | contact fields empty until the owner fills them | Lost | the public preview, before publishing |

Empty states: Health with no shots says "Add the dates from your pet's vaccine certificate. A photo of it is enough." Today with nothing logged says "Nothing logged today. Tap Walk or Meal when it happens." Sitters says "Invite someone you know. Pets doesn't list strangers."

Selection rules: the selected pet stays selected across rooms and reloads; the Emergency button never moves or hides; toasts never cover it; the site music player stays quiet in this app; after any log, the new entry is on screen.

## 5. Data, in and out, edges

Save: small records. A household with three pets over two years is a few thousand care logs plus photos and certificates, which go through `POST /api/artifact/upload` with its type check and quota and are only linked here. Log taps save at once; if the server is busy, they queue on the phone, show "saving", and never log twice. Old `STATE.petsLens` maps keep loading; household's generic Pet records import once with a note on each.

| In / out path | Round-trip test |
|---|---|
| Certificate photo or PDF in | attached file opens after reload on another device |
| Household generic Pet records in | each pet lands once, nothing lost |
| Vaccine due dates out as .ics | Google and Apple Calendar show the events with the 7-day alarm |
| Health record out as PDF and JSON | PDF readable on a phone; JSON re-imports into a fresh account with the same counts |
| Lost card public link and poster | link opens signed out; poster prints on Letter and A4 with the photo |
| Sitter care sheet by code | opens on the sitter's phone; refused after the end date |
| Weights and expenses out as CSV | totals match the app |

| Job | Edge case | Test or reason |
|---|---|---|
| Meds | a dose missed until the next one is due | says "don't give two; check the label or call your vet" |
| Meds | two carers tap the same dose | second tap warns and shows who gave it |
| Meds | times in another time zone while travelling | dose times follow the pet's home zone, shown |
| Shots | species with no table (reptile, bird) | says no guide, no guessed schedule |
| Weight | 10 typed while the switch says lb | stored as 4.54 kg, shown in lb |
| Food | rabbit, bird or fish | refuses in words, no 0 kcal answer |
| Toxic | item not on the list | "not on our list, ask your vet", never "safe" |
| Lost | pet deleted while its card is public | card returns not found (cascade exists, add the public-page test) |
| Lost | someone guesses tokens | tokens unguessable; no owner id or other pets exposed |
| Share | invite to a username that doesn't exist | refused with that reason |
| Share | revoked carer still has the page open | next write refused, page says access ended |
| Sitter | owner tries to mark their own booking complete | refused; only the sitter moves it forward |

## Build plan

1. Owner decides: Pets stays its own app (recommended) or becomes a room in Home; and agrees that Healthcare's "A pet" profile opens Pets instead of storing its own. Then the owner picks the identity.
2. Safety first: missed-dose wording, the Emergency card with the poison lines, `toxic-check` with sourced content, the "not veterinary advice" line on every health screen, and the fixes to `feedingPlan`, `vaccinationSchedule` and `breed-care-guidance`.
3. One store: retire the stateless calculators into the stored history (kg everywhere, lb shown), import household's Pet records, point Healthcare's pet profile here.
4. Sharing that works: invite by username, `resolveSharedPet` with role checks on every write, a `by` field on every log, the dose log.
5. Lost card for real: public page, no owner id, contact hidden after "home", poster.
6. Sitters: invited only, care sheet by code, role-checked booking moves, no money shown.
7. Rooms: Today, Health, Sitters, Lost, Record; drop the drawer, the Insights and Discover tabs, the fun panels and `NorthStarFrame`; real uploads for documents and photos.
8. Builder walk on two phones (owner and partner) and a signed-out phone for the lost card, then a role walk as a new puppy owner through the first month.

Reuse: the 60 pets.js actions and their tests (`server/tests/pets-*.test.js`, `server/tests/depth/pets-behavior.test.js`), `resolveSharedPet`, the .ics builder, `health-record-export` and `PetsKeepMenu`, the delete cascade, `POST /api/artifact/upload`, `veterinary`'s `advisory()` wrapper for the guide wording, and the Calendar app for appointments.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
