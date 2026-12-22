# Healthcare dossier

**Readiness tier: Not ready.** Rated after the first walk on Dec 17, 2026: the interaction checker calls warfarin with aspirin and warfarin with ibuprofen safe.

**To reach Developing:** a correct interaction check, one record per person shared with Pharmacy, and a My Health side with appointments (blockers 1 to 3). Production then needs a second walk passed.

Walked live on concord-os.org on Dec 17, 2026, as the Conclaude account, at 1440 px and 500 px wide. Lenses opened: `/lenses/healthcare` and `/lenses/pharmacy` (Pharmacy and Veterinary merge into Healthcare per the merge map). Veterinary was read in code and tickets only, not walked. Read-only walk: nothing published, shared, sent or paid; all test items are private and listed in section 9.

Sources read: the Healthcare product sheet and `docs/SUPER_APPS_MERGE_MAP.md` on PR 3288, `LENS_ASSEMBLY_LINE.md`, the walk format on PR 3286 (`docs/lens-walks/`), `audit/fix-list/fix_tickets.jsonl`, and the code listed in section 5.

---

## 1. Identity

**Name:** Healthcare (absorbs `pharmacy` and `veterinary`; batch 1 of the merge map).

**One line:** The family's medicine cabinet and health record, with a clinic side for training and demos.

**Identity pitch (from the product sheet, pitch A, recommended): "The Medicine Cabinet."** Enamel white, pharmacy amber, chrome grey, label black. Type: IBM Plex Serif for names, Inter Tight for UI, IBM Plex Mono for doses and times. Signature moment: a pill bottle tips and drops one pill when the server confirms a dose was logged.

**Who it's for (roles and real jobs):**

| Role | Jobs, each ending outside the app |
|---|---|
| Parent keeping track of a household (kids, self, a pet) | Log today's doses for each person and see what's missed; know a refill is due before the bottle runs out; check whether a new medicine clashes with what a child already takes, and read the label text to the pharmacist; see which vaccines are due by age; bring a one-page summary (PDF) to a new doctor |
| Someone on several prescriptions | Keep one medicine list with schedules; check every pair on the list against FDA label text; compare prices with sources; hand a caregiver read access or alerts |
| Clinic front desk / clinician (training and demo only, per the sheet) | Register a patient, book them into today's schedule, check them in, write a SOAP note (AI scribe drafts, clinician signs), handle refill requests |

**Won't do (say it in the app):** e-prescribing, real insurance claims, acting as a certified EHR. The footer reads "Not a medical device. Not medical advice." The Clinic side is labelled for training and demos.

---

## 2. What full product means (build stages)

From the product sheet's Musts, mapped to `LENS_ASSEMBLY_LINE.md` stages.

**Stage 0–2 (intake and parity), already drafted on PR 3288.** The merge must list every macro from `healthcare.js` (89 actions), `pharmacy.js` and `veterinary.js`, each marked keep, merge or drop. Today there are four separate stores for the same facts (section 3, blocker 2), so the intake has to name one owner for people, medicines, appointments and allergies.

**Stage 4 (first ten minutes):**
- First open asks "Who are you keeping track of?" with three choices: Me, Someone I care for, A pet. Each choice creates a person card and lands on My Health for that person.
- Empty states say what to add next ("No medicines yet. Add the first one from the bottle's label.").
- Clinic opens only from a toggle labelled "Clinic (training and demos)".

**Stage 5–6 (data and build), the Musts:**
1. One household of people (and pets), each with: medicines and schedules, allergies (with an explicit "No known allergies" state), vaccines, appointments, notes.
2. Today's doses per person with Take, Skip and Undo; supply count drops on Take.
3. Reminders for dose times.
4. Interaction check across each person's whole medicine list, using openFDA label "Drug interactions" text with the source shown, no invented grades.
5. Refills due computed from supply and schedule; refill requests that a person can cancel.
6. Price compare with source and date for each price.
7. Caregiver alerts (missed dose, refill due) to a named person, sent only on the user's yes.
8. One-page summary per person: PDF and FHIR export.
9. One appointments store: appointments the user already has (typed in), with reminders. No fake booking against real providers.
10. Vaccine schedule by age (CDC) and by species (pets), showing what's due.
11. Clinic side: patient list, chart with a Medications tab, SOAP note, AI scribe draft, telehealth room.

**Stage 7–9:** builder walk at 390, 1280, 1440 and 1920 px; outside role walk; one fix pass and re-walk.

---

## 3. Walk findings

### Top 3 blockers

1. **The interaction checker says "no interactions" for warfarin with aspirin and warfarin with ibuprofen.** Both are textbook bleeding-risk pairs; the warfarin label itself names aspirin in its dosing section. Drug Reference & Safety shows "0 major, 0 moderate, 0 minor. No interaction mentions found", and Rx Bench shows a large green "0". A parent or patient will read that as safe. Cause: `drugInteractionCheck` in `server/domains/pharmacy.js` (lines ~49–125) only looks for the other drug's exact generic or brand name, inside the first 2,000 characters of the "drug interactions" section and 1,000 of "warnings". It misses class words (NSAIDs, antiplatelet agents, anticoagulants), long sections, and OTC labels whose warnings live in other fields. The green colour comes from `PharmacyActionPanel.tsx:211`.
   **Fixed looks like:** warfarin + aspirin and warfarin + ibuprofen both show a "Review" result quoting the label sentence that matched, with the label's name and date. A pair with no match shows a neutral grey "No mention found in these two labels. That is not proof they're safe; ask a pharmacist." Never green, never a big "0".

2. **The same person's facts live in four places that don't talk.** A refill requested in Healthcare for "TEST Kid" does not appear in Pharmacy. Pharmacy meds have no person attached. The Healthcare chart has no Medications tab at all. The Records desk (Ops desk) is a second EHR that shows "Patients 0" while the main dashboard shows 1 patient. Order Check checks one typed drug against nothing on the patient's list. A parent can't answer "what does my son take, and is it safe with this new one?" anywhere.
   **Fixed looks like:** one person record owns medicines, allergies, vaccines and appointments; Pharmacy, the chart's Medications tab, refills and Order Check all read and write that record. A refill made in one place shows in every place for that person.

3. **There is no My Health side and no way to book or record an appointment.** Healthcare opens straight into a clinician EHR (24 sidebar items, "Order Check", "SmartPhrases", "ICD-10"), with no "Me / Someone I care for / A pet" start. Schedule lists real businesses from the NPI registry, alphabetically from "1 CARE PARTNERS LLC" across the country, and picking one shows only a "Co-pay (USD, optional)" box with no times and no button. The code would then show "Appointment booked!" and "Video call link will be sent before visit" for a provider who was never contacted, and offers a Stripe co-pay charge.
   **Fixed looks like:** first open asks who you're keeping track of; My Health shows that person's today (doses, appointments, refills due). Appointments are ones you already have, typed in with date, time, place and person, with a reminder. Provider search is for finding a phone number and address only, with "Call this office", never a fake booking or a charge.

### Every issue

Grades follow the assembly line: Blocker (the job can't be finished), Slows (a pro would notice), Polish.

**Safety and honesty**

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| S1 | Blocker | Pharmacy > Drug Reference & Safety > Interactions; Rx Bench > Interactions | warfarin + aspirin: "No interaction mentions found". warfarin + ibuprofen: green "0 co-mentions" | Blocker 1 check above; unit tests with stored label fixtures for both pairs |
| S2 | Blocker | Healthcare chart > Allergies, empty | Shows "No known allergies (NKDA)" when nothing was recorded (`PatientChartPanel.tsx:440`, `PatientChart.tsx:140`). NKDA is a clinical statement someone has to make | Empty shows "No allergies recorded yet"; a separate "Mark no known allergies" button stores it with date and who said so |
| S3 | Slows | Pharmacy `interaction-grade` (`pharmacy.js:1601`, used by `RxAdherencePanel.tsx:121`) | Calls NLM RxNav interaction API, which the product sheet notes was retired in early 2024 | Action removed or replaced by the label-text check; test that no RxNav host is called |
| S4 | Slows | Healthcare > Order Check | Warfarin 5 mg for an 8-year-old gave one "monitor INR" note; no age warning, no check against the child's list, and the result doesn't name the patient checked | Result header names the patient and age; pediatric flag for under-18 when the label lacks pediatric dosing; checks against that person's meds |
| S5 | Slows | Records desk | "HIPAA Aware" badge (`ClinicalArtifactsPanel.tsx:1291`) | Badge removed, per the product sheet |
| S6 | Slows | Healthcare and Pharmacy header | "Data tier: Real. Real but static / open-access dataset." sits above the user's own private records | Banner says what's real (FDA labels, NPI) and that your records are private to you, or is removed on these lenses |
| S7 | Polish | Healthcare Live Feed | Shows an arXiv item "MEGA — DPNL" about neurosymbolic learning, tagged healthcare | Feed hidden on Healthcare, or limited to FDA recalls and safety notices |
| S8 | Slows | Rx Bench | "DM recipient", "DM Send Rx note" and "Publish Public drug brief" sit next to clinical tools, one click from sending a health note | Send and publish behind a confirm that names the recipient and what goes; not on the default view |

**The parent's jobs**

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| P1 | Blocker | Healthcare first open | Opens into a clinic EHR; no My Health, no first-open question | Blocker 3 check |
| P2 | Blocker | Healthcare chart | No Medications tab (tabs: Problem List, Allergies, Vitals, Labs, Immunizations, Encounters, Photos) | Medications tab reads the person's list from the shared store |
| P3 | Blocker | Pharmacy > My Meds | Meds have no person; a household can't keep separate lists | Every med belongs to a person; a person switcher at the top |
| P4 | Slows | Healthcare > Refills | Free-text medicine not tied to any list; the same user who requests can Approve or Deny; no cancel | My Health: request from a med on the list, cancel it. Clinic: approve or deny. Different screens |
| P5 | Slows | Pharmacy > Adherence | Warfarin added today, one dose taken: adherence shows red "3%". `adherenceFor` divides by 30 days of doses even for a schedule started today (`pharmacy.js:349`) | Denominator counts only scheduled doses since the schedule started; one of one taken shows 100% |
| P6 | Slows | Healthcare > Immunizations | Free text vaccine and date only; no list of what's due for an 8-year-old; no edit or delete; date box has no label | Due list by age from the CDC schedule (source and year shown); edit and delete; labelled date |
| P7 | Slows | Healthcare chart header | "DOB / Age" shows only the DOB; sex shows "U" | Shows "8 y" next to the DOB; sex shows "Unknown" or the chosen word |
| P8 | Slows | Healthcare Ask bar (ticket 005) | Answer for allergies is now right ("Peanuts, hives, lip swelling, moderate") but stays on screen when switching to Refills and Order Check | Answer clears on tab or patient change |
| P9 | Slows | Healthcare export (ticket 008) | Export is lens-wide JSON/CSV only | Per-person one-page PDF and FHIR bundle; round-trip test |
| P10 | Polish | Healthcare > New patient | Bad DOB is rejected with a native browser alert plus a toast hidden behind the music bar. Native `alert()` also in `PatientsPanel.tsx:65,76`, `CodeLookup.tsx:26`, `AppointmentScheduler.tsx:76`, `AIScribePanel.tsx:27,35,48,104`, `EncountersPanel.tsx:70,99` | Inline field error under the box; no `alert()` left in `components/healthcare` (lint rule or test) |
| P11 | Polish | Allergy form | Allergen type defaults to "Drug" | Defaults to empty with Food, Drug, Environment, Other; required |
| P12 | Polish | Drug label view | The whole label renders as one wall of text per section | Sections collapsed by default, Drug Interactions and Boxed Warning first, search within label |

**The several-prescriptions jobs**

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| R1 | Blocker | Interactions | Only two drugs at a time, typed by hand; the list you already keep isn't checked | "Check my list" runs every pair on the person's list; adding a med runs it against the rest |
| R2 | Slows | Add medication | Name is free text with no label lookup; strength and form typed separately | Name box suggests from openFDA as you type and fills strength and form |
| R3 | Slows | Rx Bench inputs | Fields labelled only by placeholder; "Dose calc:" looks like an input but is a label | Visible labels; dose calculator in its own card |
| R4 | Polish | Pharmacy "Add a medication" floating button | Covered by the music bar and install banner; a click timed out (site chrome, same as other walks) | Button sits above the site bars, or the site chrome fix from PR 3286 covers it |

Working well: dose schedule saves, Take logs the dose and drops supply from 30 to 29 with Undo; openFDA label lookup is fast and real; validation now rejects a future DOB (ticket 001); typing in forms no longer triggers hotkeys (ticket 004); Ask bar finds allergies (ticket 005, first half).

**The front desk jobs**

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| F1 | Blocker | Schedule | No clinic day view; Schedule is a consumer "Find & Book" with no slots | Clinic: day view by provider, add a visit for a patient, check in, no-show |
| F2 | Slows | Records desk | A second EHR (13 tabs incl. MyChart, SymptomAI, Meds, RxPrice) with its own empty patient list | Folded into the one chart or removed |
| F3 | Slows | Sidebar | 24 items in 6 groups; "Patient Portal" items sit inside the clinician app | Clinic shows clinic items; My Health shows the person's items |
| F4 | Polish | Header | Live indicator goes "Connecting" then "Disconnected" with nothing the user can do | Hidden when there's no live feature, or says what's not live |

**Phone width (500 px)**

| # | Grade | Where | What happened | Acceptance check |
|---|---|---|---|---|
| M1 | Slows | Healthcare | The 170 px sidebar stays open and squeezes the work area to about 250 px; two "Healthcare" headings | Sidebar becomes a drawer under 768 px; one heading |
| M2 | Slows | Healthcare | The lens's own 8-tab bar sits behind the install banner and above the site's 5-tab bar | One bottom bar; install banner never covers it |
| M3 | Polish | Pharmacy | Fits; destination tabs scroll sideways and hide Rx Bench off screen | Tabs wrap or show a fade and arrow |

---

## 4. Visual direction

**Direction:** The Medicine Cabinet. Calm, clinical-white surfaces with amber as the only accent, like a pharmacy label; safety colours used only for safety.

**Layout**
- Two modes, one switch top-left: **My Health** (default) and **Clinic (training)**.
- My Health desktop: left column 280 px with the household (person cards: initials, name, age, a small dot when something is due); main column max 880 px, sections in this order: Today (doses), Due soon (refills, vaccines, appointments), Medicines, Allergies, Vaccines, Appointments, Summary.
- The interaction result sits inside the medicine list as a strip under the two medicines it concerns, not in a separate tool.
- Clinic desktop: patient list 300 px, chart in the middle, a 320 px right rail for the note or order being written.

**Type**
- IBM Plex Serif 600, 28/34 for the person's name; 20/28 section titles.
- Inter Tight 400/500, 15/22 body, 13/18 secondary.
- IBM Plex Mono 500, 14/20 for doses, strengths, times and counts ("5 mg · 18:00 · 29 left").

**Colour (light theme first, dark theme mirrors it)**
- Enamel `#F7F5F0` page, `#FFFFFF` cards, chrome grey `#D9DCE0` borders, label black `#16181B` text, `#5B6168` secondary.
- Pharmacy amber `#C77D12` for primary buttons, selected tabs and the label stripe on medicine cards.
- Safety only: review `#B54708` on `#FEF3E2`, danger `#B42318` on `#FEE4E2`. Green `#1F7A4D` only for "Taken". No green anywhere in interaction results.
- Dark: page `#121315`, card `#1B1D20`, border `#2C2F33`, text `#ECEDEE`, amber `#E5A13A`.

**Components**
- Medicine card: a 4 px amber stripe on the left like a pharmacy label, name in Plex Serif, strength and schedule in mono, supply bar (days left, turns amber under 7 days).
- Dose row: time in mono, Take (filled), Skip (text), Undo for 10 s after.
- Interaction strip: amber left border, "Review with a pharmacist", the quoted label sentence, the label name and date, a link to the full section.
- Allergy chips: red outline, allergen and reaction; "No allergies recorded" in grey italic; "No known allergies" as a grey chip with the date.

**Motion**
- Signature: on a server-confirmed Take, a 24 px bottle icon tips 20 degrees and drops one pill into the row's tick, 420 ms ease-out, then the count ticks down. Only after the server says ok; on failure the row shakes 2 px and shows the error.
- Everything else 150–200 ms fades. Respect reduced motion: no tip, the tick just appears.

**Phone width (390 px)**
- Household as a horizontal row of person chips at the top; Today first.
- One bottom bar of 4 items: Today, Medicines, Records, More. The site's own bar hides on this lens, or the two merge.
- Tap targets 44 px; dose rows full width; Take button 96 px wide on the right.
- Sidebar becomes a drawer; no fixed element covers the last row (bottom padding = bar height + 16 px).

**Visual-help repos (all MIT)**
- **MengTo/Skills** and **struqapp/struq-design**: help most, for layout, type scale and component patterns of a calm health app.
- **cloudai-x/threejs-skills**: only for Organ's anatomy explorer, if it joins later. Not for the pill bottle; keep that as a small SVG and CSS animation.
- **Moh4696/open-3d-skills**: not needed for this lens.
- **sickn33/agentic-awesome-skills**: a list to browse; nothing specific for this lens.
These are judged by what each repo is for; I didn't open them in this walk.

---

## 5. Code map

Paths in ConcordDev/concord-cognitive-engine (read from the PR 3288 branch).

**Routes**
- `concord-frontend/app/lenses/healthcare/page.tsx` (138 lines): LensShell, hotkeys `g d, p, c, e, s, i, r, a, g l`, EpicSection, LiveFeed, MobileTabBar (8 tabs).
- `concord-frontend/app/lenses/pharmacy/page.tsx` (121), `veterinary/page.tsx` (184); `organ`, `mental-health` sit in the same workspace nav.

**Healthcare components** (`concord-frontend/components/healthcare/`)
- Shell and nav: `EpicShell.tsx`, `EpicSection.tsx`, `EHRShell.tsx`, `EpicAskBar.tsx`, `HealthcareDashboard.tsx`.
- People and chart: `PatientsPanel.tsx`, `PatientChart.tsx`, `PatientChartPanel.tsx` (allergy empty state line ~440), `HealthcareVitals.tsx`, `ImmunizationsPanel.tsx`, `EncountersPanel.tsx`.
- Meds and orders: `MedicationTracker.tsx`, `RefillsPanel.tsx`, `OrdersPanel.tsx`, `CdsOrderCheckPanel.tsx`, `RxPriceCompare.tsx`.
- Scheduling and visits: `AppointmentScheduler.tsx` (co-pay box ~279, Stripe form, "Appointment booked!"), `ProviderDirectory.tsx`, `TelehealthPanel.tsx`, `TelehealthVideoCall.tsx`.
- Clinic tools: `AIScribePanel.tsx`, `SmartPhrasesPanel.tsx`, `CodeLookup.tsx`, `ProtocolsPanel.tsx`, `CareManagementPanel.tsx`, `InboxPanel.tsx`, `ResultsReleasePanel.tsx`, `InsurancePanel.tsx`, `DeviceDataPanel.tsx`, `RecordSharingPanel.tsx`, `SymptomChecker.tsx`.
- Records desk (second EHR): `ClinicalArtifactsPanel.tsx` ("HIPAA Aware" ~1291).
- Export and keep: `healthcarePatientReport.ts`, `HealthcareKeepMenu.tsx`, `HealthcareActionPanel.tsx`.

**Pharmacy components** (`concord-frontend/components/pharmacy/`)
- `PharmacyOverview.tsx`, `PharmacyRxSection.tsx`, `RxMedicationsPanel.tsx`, `RxRemindersPanel.tsx`, `RxRefillsPanel.tsx`, `RxAppointmentsPanel.tsx` (a fourth appointments store), `RxPricePanel.tsx`, `RxPriceLookupPanel.tsx`, `RxAdherencePanel.tsx` (calls `interaction-grade`), `RxHealthLogPanel.tsx`, `RxFormularyToolsPanel.tsx`, `FdaDrugReference.tsx` (InteractionsPanel ~535), `FdaLivePanel.tsx`, `PharmacyActionPanel.tsx` (Rx Bench; green "0" at 211; DM and Publish).

**Veterinary components** (`concord-frontend/components/veterinary/`): `PatientsPanel`, `AppointmentsPanel`, `RemindersPanel`, `PharmacyPanel`, `LabPanel`, `RecordsPanel`, `OwnerPortalPanel`, `InventoryPanel`, `BillingPanel`, `CalculatorsPanel`, `DashboardPanel`, `vet-types.ts`.

**Server**
- `server/domains/healthcare.js` (2,769 lines, 89 actions): refills store ~438, `refills-list` ~1681, `refills-request` ~1691, `refills-respond` ~1716; NPI registry ~613; Stripe payment intents ~762; NLM ICD-10 ~1022 and HCPCS ~1070; daily.co rooms ~2130; `cds-order-check` ~2452–2510.
- `server/domains/pharmacy.js` (1,859): `drugInteractionCheck` ~49–125 (the false negative), `adherenceFor` ~349, dashboard ~456 and ~1134, `interaction-grade` ~1601 (RxNav).
- `server/domains/pharmacy-live.js`, `server/domains/veterinary.js` (1,047).
- `server/lib/healthcare-protocols.js`, `server/validators/healthcare-validator.js`, `server/artifact-schemas/healthcare-schemas.js`, `server/content/healthcare-protocols.json`, `scripts/lens-proof-healthcare.mjs`.

**Tests already there**
- Server: `server/tests/healthcare-*.test.js` (ask-chart-search, export-provider, code-search-012, honest-telehealth, patients-order, domain-parity, patient-keep), `pharmacy-*.test.js` (domain-parity incl. `interaction-grade` at ~333–362, adherence-risk, recalls, pharmacy011-undo-confirm, lens-macros, locate), `veterinary-*.test.js`, `server/tests/depth/healthcare-behavior.test.js`, `pharmacy-behavior.test.js`, `pharmacy-appointments-behavior.test.js`.
- Frontend: `concord-frontend/tests/healthcare-*` (depth-badge, keep-menu, registration-validation, cpt-toggle-012, patient-report, patients-sort, visible-labels-013), `pharmacy-lens-states`, veterinary tests.
- Specs: `specs/healthcare/CS-healthcare-{patients-sortable,fits-390,loads-clean}.json`.

**Docs:** `docs/lens-specs/healthcare-product-sheet.md` (PR 3288), `docs/lens-specs/{healthcare,pharmacy,veterinary}.md` and their capability maps, `docs/lens-dossiers/pharmacy.md` (older), `docs/lens-northstar/57-healthcare-current.png` and `58-healthcare-northstar-concept.jpg`.

---

## 6. Open fix tickets

Still open in `audit/fix-list/fix_tickets.jsonl` (latest line per ticket):

| Ticket | Status | What | This dossier |
|---|---|---|---|
| FIX-healthcare-005 | OPEN | Ask bar: allergies answer, persists across tabs | Answer part now works live; persistence closed by step 6 |
| FIX-healthcare-008 | OPEN | No per-patient export | Closed by step 15 |
| FIX-healthcare-011 | OPEN | Patient list filter and sort | Closed by step 9 (ticket sweep) |
| FIX-healthcare-015 | OPEN | BMI rounding | Closed by step 9 (ticket sweep) |
| FIX-pharmacy-004 | OPEN | Recalls show "FDA unreachable" | Not retested this walk; step 9 checks it |
| FIX-veterinary-006 | OPEN | No patient search | Step 17 (vet merge) |
| FIX-veterinary-009 | OPEN | Lab has no order flow | Step 17 |
| FIX-veterinary-010 | OPEN | Reminders ignore appointments | Step 17 (one appointments store) |
| FIX-veterinary-011 | OPEN | Owner Portal search empty | Step 17 |
| FIX-veterinary-012 | OPEN | Deletes not reflected on reload | Step 17 |

Verified live as fixed: healthcare-001 (future DOB rejected, though by native alert), healthcare-004 (typing no longer fires hotkeys). New tickets this walk would add are the rows in section 3; S1 and S2 should be filed as high.

---

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each commit names the finding it closes.

1. **Interaction honesty (S1).** In `pharmacy.js` `drugInteractionCheck`: use the full `drug_interactions`, `boxed_warning`, `warnings`, `warnings_and_cautions`, `do_not_use` and `ask_doctor_or_pharmacist` fields (no 2,000/1,000 slice); match generic, brand and a small class map (aspirin and ibuprofen and naproxen to "NSAID", "salicylate", "antiplatelet"; warfarin to "anticoagulant", "vitamin K antagonist"), each class map entry with a comment naming its source; return the matched sentence and label set id and effective date. Frontend: no green, no big "0"; neutral wording for no match. Tests: fixtures of the warfarin, aspirin OTC and ibuprofen labels stored in `server/tests/fixtures/`; both pairs return a review row; a pair with no match returns `matched: false` and the UI test asserts grey text and no `#86efac`.
2. **NKDA (S2).** Empty allergies reads "No allergies recorded yet"; add "Mark no known allergies" storing `nkda: { at, by }`; adding any allergy clears it. Test both components.
3. **Remove RxNav (S3).** Delete `interaction-grade` or make it call step 1's function; update `pharmacy-domain-parity.test.js` and `RxAdherencePanel.tsx`.
4. **Adherence denominator (P5).** `adherenceFor` counts days from `schedule.createdAt` (or the first scheduled time) capped at `days`. Test: schedule today, one taken, 100%.
5. **Honesty chrome (S5, S6, S7, F4).** Remove the HIPAA badge; replace the data-tier banner on these lenses; hide Live Feed and the live indicator on Healthcare. Snapshot tests.
6. **Ask bar clears (P8, ticket 005).** Reset on tab or patient change. Test in `healthcare-ask-chart-search`.
7. **Chart header (P7, P11).** Age next to DOB, "Unknown" for U, allergen type required with no default. Test.
8. **No native alerts (P10).** Replace every `alert()` in `components/healthcare` with inline errors; add a test that greps the folder for `alert(`.
9. **Ticket sweep.** 011 list filter and sort, 015 BMI rounding to one decimal from exact kg and m, pharmacy-004 recalls retest. One test each.
10. **Appointments honesty (blocker 3, part).** Remove the Stripe co-pay path and the "booked" state for NPI providers. Provider search shows phone and address with "Call this office". Add "Add an appointment I already have" (person, date, time, place, note, reminder). Test that no payment intent is created and that a typed appointment lists under the person.
11. **One household store (blocker 2).** A `people` collection (kind: self, dependent, pet; name, DOB, species) owned by `healthcare.js`. Pharmacy meds, schedules, doses, refills, allergies, vaccines and appointments get `personId`. Migration: existing Pharmacy meds go to a "Me" person; Healthcare patients become people in Clinic mode. Tests: a refill requested for a person shows in Pharmacy and in the chart; account A can't read account B's people.
12. **Chart Medications tab and refill roles (P2, P4).** Medications tab reads the shared list; My Health requests and cancels; Clinic approves. Tests.
13. **First open and My Health (P1, P3, F3).** "Who are you keeping track of?"; person switcher; Today, Due soon, Medicines sections; Clinic behind a labelled toggle. Test: fresh account sees the question; picking "Someone I care for" creates a dependent and lands on Today.
14. **Check my list (R1, S4, R2).** Run step 1 across every pair on a person's list on add and on demand; Order Check uses the same and flags under-18. Name box suggests from openFDA. Tests with three meds.
15. **Summary export (P9, ticket 008).** One-page PDF per person and a FHIR bundle (Patient, MedicationStatement, AllergyIntolerance, Immunization); round-trip test re-imports the FHIR file.
16. **Vaccines due (P6).** CDC child and adult schedule as static JSON with source and year; due list by age; edit and delete. Tests at ages 0, 4, 8, 12.
17. **Veterinary merge.** Pets are people of kind pet; vet appointments, reminders and meds use the shared store; species vaccine schedule; tickets veterinary-006, 009–012.
18. **Records desk fold-in (F2).** Move anything unique from `ClinicalArtifactsPanel` into the chart, then remove the desk.
19. **Clinic day (F1).** Day view by provider, add visit, check in, no-show; SOAP note with AI scribe draft and a Sign step.
20. **Phone layout (M1–M3, R4).** Drawer sidebar under 768 px, one bottom bar, nothing fixed covers content. Screens at 390, 1280, 1440, 1920.
21. **Visual identity pass.** Section 4 tokens, components and the bottle motion with reduced-motion fallback. Screens reviewed at four widths.

---

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Status as of this walk.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (drafted on PR 3288)
- [ ] Every job done end to end by an outside tester on a fresh account
- [ ] Real-device checks done by the owner, or named and scheduled (phone: reminders and PDF summary on a real phone)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (no e-prescribing, not a certified EHR, Clinic is for training)

**First run**
- [ ] A new account opens on a starter or a guided empty state ("Who are you keeping track of?")
- [ ] Stock content ships for every shelf a new user can open (vaccine schedules, example med card)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next (including "No allergies recorded yet")

**In and out**
- [ ] Every import the jobs need works (FHIR import of a summary)
- [ ] Every way out round-trips (PDF, FHIR, CSV)
- [ ] Saved work from the old version still loads (Pharmacy meds migrate to "Me")

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus (typing is fine now)
- [ ] What the user just made stays on screen after create and undo
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails today: S1, S2, S5, blocker 3)

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to the assembly line (suggested: "a safety check that finds nothing must never render as green or as a big zero")

---

## 9. Test data left in the Conclaude account

All private; nothing published, shared, sent or paid.

- Healthcare patient **"Walkthrough, TEST Kid"**, MRN-000001, DOB 2018-05-14, with allergy Peanuts (food, moderate, "hives, lip swelling") and immunization "TEST MMR dose 2" dated 2022-06-01.
- Healthcare refill request **"TEST Amoxicillin 250 mg/5 mL"**, "5 mL twice daily", pharmacy "TEST Pharmacy", status requested (shows as 1 on the Refills badge).
- Pharmacy medication **"warfarin 5 mg"**, dose schedule 18:00, one dose logged as taken today (supply 29 of 30, 2 refills).
- Lookups only, nothing saved: warfarin label, warfarin + aspirin and warfarin + ibuprofen interaction checks, provider list in Schedule (no booking, no co-pay entered).
