# Healthcare — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** keep a person's (or a pet's) health straight: meds taken on time, refills and appointments not missed, and a clear record to hand a clinician. A small-clinic side runs charts, visits and telehealth.

## 0. Intake

Lenses merged in: `healthcare` (home), `pharmacy`, `veterinary`, plus organ's anatomy explorer.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| healthcare | 91 | Keep. Epic-style chart (`EpicShell`, 23 sections), encounters, orders, results, AI scribe, WebRTC telehealth, FHIR export, ICD-10 (NLM), NPI, openFDA, NADAC prices |
| pharmacy | 64 | Keep. It is really a **personal medicine manager**: meds, schedules, dose log, adherence, refills, reminders, caregivers, price compare, coupons, auto-reorder |
| veterinary | 41 | Keep. Animal patients, visits, SOAP charts, vaccines and reminders, prescriptions, labs, owner portal, inventory. Hide `invoice-pay` until money work is back on |

Duplicates to settle: medications (healthcare `MedicationTracker`, pharmacy `med-*`, vet `prescription-*`), appointments (3), reminders (3), interaction checks (2), refills (2), price lookup (2). One store each; a vet patient is a patient with a species.

**Interaction checking must be redone before ship.** healthcare's `drugInteractionCheck` is a hard-coded list of 15 pairs. pharmacy's `interaction-grade` calls the NLM RxNav interaction endpoint (`pharmacy.js:1631`), which NLM retired in early 2024 (verify; it likely returns errors today). Replace both with one honest feature: the openFDA drug-label "Drug interactions" section for each med, shown as label text with its source, plus "ask your pharmacist". No home-made severity grades.

Surfaces: **keep** `EpicShell` and the chart panels, `TelehealthVideoCall`, `AIScribePanel`, `CodeLookup`, the `Rx*` panels, the vet panels, the anatomy explorer; **merge** into two sides (My Health and Clinic); **drop** the "HIPAA Aware" badge (`ClinicalArtifactsPanel.tsx:1291`), which nothing backs.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Person on several meds | Medisafe | Take every dose on time | New prescription | Doses taken as prescribed | Dose log from the server; adherence % for the month |
| Person on several meds | GoodRx | Pay less for a refill | Refill due | Picks it up at the cheaper pharmacy | Price compare shows sources and dates; refill marked picked up |
| Caregiver for a parent | Medisafe caregiver | Know a dose was missed | Parent lives alone | Calls them the same morning | Missed-dose alert reaches the caregiver |
| Person seeing a new doctor | MyChart | Hand over a clear record | Appointment Friday | Doctor reads the summary | One-page PDF or FHIR file with meds, allergies, conditions, recent results |
| Pet owner | Vet owner portal | Keep vaccines current | Puppy at 8 weeks | Every shot on time | Vaccine schedule by species; reminders fire before due |
| Small clinic clinician | Epic, athenaOne | See a patient and write the note | Patient checked in | Signed visit note and follow-up | Encounter with SOAP note, codes, orders; telehealth call connects |
| Small vet clinic | ezyVet | Run a day of appointments | Full schedule | Every animal seen and charted | Appointments to SOAP to prescription, in one flow |

Real devices: a phone at 390 px for the dose reminders (the main daily use); laptop for the clinic; two browsers for telehealth.

Won't do: diagnose or recommend treatment; send e-prescriptions (regulated, needs Surescripts and EPCS); hold real patient records for a clinic until a HIPAA program exists (business associate agreements, audit, hosting). Until then the Clinic side is labelled **for training and demos**, and My Health is the person's own record. Every screen footer: "Not a medical device. Not medical advice."

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Meds · add | Medicine list with schedule | Must | dose, times, with-food, as-needed, end date | openFDA label lookup | `med-*`, `schedule-set` (one store) | a vet prescription and a person's med share the model |
| Meds · take | Today's doses and dose log | Must | take, skip with reason, undo | none | `today-doses`, `dose-log`, `dose-undo` | undo within the day restores the dose |
| Meds · remind | Reminders | Must | per dose, snooze, quiet hours | none | `reminder-*` (one set) | reminder fires at the dose time in the user's time zone |
| Meds · check | Label interaction text | Must | per pair, source and date | openFDA labels | **replace** both checkers | shows label text, never a made-up grade |
| Meds · refill | Refills and pickup | Must | due date from supply, request, picked up | none | `refill-*`, `refills-due` | 30 tablets at 1/day → due in 30 days |
| Meds · price | Price compare | Expected | drug, quantity, source and date | NADAC | `price-compare`, `price-lookup` | every price shows its source |
| Care · caregiver | Caregiver alerts | Must | invite, what they see | none | `caregiver-*`, `caregiver-alerts` | caregiver sees missed doses only, not notes |
| Record · summary | Health summary out | Must | pick sections | none | FHIR export, `healthcarePatientReport` | FHIR file validates; PDF fits on one page |
| Visit · book | Appointments | Must | type, place or telehealth, reminder | none | one appointments store | a vet visit and a doctor visit sit in one calendar |
| Pet · vaccines | Vaccine schedule by species | Must | dog, cat; core vs lifestyle | vaccine schedules | `vaccineSchedule`, `vaccine-*` | puppy schedule lists the boosters |
| Clinic · chart | Chart, encounter, SOAP note | Must | problems, meds, allergies, vitals, codes | ICD-10 (NLM) | encounters, `soap-chart` | note saves with codes |
| Clinic · scribe | AI scribe draft | Expected | draft only, clinician edits and signs | none | AI scribe actions | labelled "draft", never saved as signed |
| Clinic · telehealth | Video visit | Must | waiting room, mic/camera check | none | WebRTC telehealth | call connects between two browsers |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: not The Darkroom's red, not The Reading Room's green and wood, not a star chart.

**A. The Medicine Cabinet (recommended).** A bathroom cabinet with a mirror door: white enamel shelves, amber pharmacy bottles with typed labels, a chrome hinge. Calm and domestic, because the main user is a person at home.
- **Signature: the bottle tips.** Each med is an amber bottle on the shelf. When the server logs a dose, the bottle tips and one pill drops into the day's tray. The bottle's level falls with the supply count, and its label turns to "Refill soon" when `refills-due` says so. No pill drops until the server confirms.
- **Palette family:** enamel white, pharmacy amber as the only action colour, chrome grey, label black.
- **Type:** IBM Plex Serif for names, Inter Tight for controls, IBM Plex Mono for doses and times.
- **Nearest neighbour:** The Booth has amber light on warm black. The Cabinet keeps amber brown and bottle-like on a white enamel base, with no metal console look.
- **Clinic side:** the same tokens, set cooler and denser for charts.

**B. The House Call.** A doctor's leather bag: tan leather, brass clasp, a stethoscope. Signature: the bag's clasp closes when a visit note is signed. Best if the Clinic side becomes the main product.

**C. The Exam Room.** Exam-table paper and scrub teal. Signature: a fresh sheet of paper pulls across when the server opens a new encounter. Clinic-first, and teal is common in health software.

Fun tied to server events: the bottle tip (dose logged), the label change (refill due), the vaccine card stamp (vaccine recorded).

## 4. First ten minutes and defaults

First open: "Who are you keeping track of?" with **Me**, **Someone I care for** and **A pet**. Each makes a real profile; the Clinic side is a separate switch, labelled for training and demos.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a medicine | name from the label lookup | schedule asked next | Cabinet shelf | the new bottle, schedule open |
| Add a pet | name typed | species, birth date | Pets | the vaccine schedule for that species |
| Book a visit | "<type> visit" | in person by default | Calendar | the visit |

Empty states: Cabinet empty says "Add your first medicine and I'll remind you when to take it." Today with no doses says "Nothing to take today."

Selection rules: the open profile (me, Mum, Rex) stays selected across rooms and is always named at the top, so nobody logs a dose for the wrong person.

## 5. Data, in and out, edges

Save: a person on 6 meds logs about 4,000 doses a year. Health data is private to its owner; a caregiver sees only what the owner picks.

| In / out path | Round-trip test |
|---|---|
| FHIR summary out | validates against the FHIR R4 validator |
| Health summary PDF out | readable on a phone and printed |
| Visits out as .ics | lands in Google and Apple calendars |
| Wearable vitals in (CSV) | readings on the right dates |

| Job | Edge case | Test or reason |
|---|---|---|
| Dose | user travels across time zones | doses follow the user's chosen rule (home time or local) |
| Dose | logged twice by two caregivers | second log refused in words |
| Refill | as-needed medicine | no due date invented |
| Pet | species with no schedule in the table | says so, no guessed schedule |

## Build plan

1. **First, before any redesign: the interaction checker.** On Dec 17 it called warfarin with aspirin and warfarin with ibuprofen safe, because it only matches exact names in a cut-off part of each label (`docs/lens-dossiers/healthcare.md`, blocker 1). Replace both checkers with a search of the full openFDA label text that matches brand, generic and class names, and when nothing is found say "No interaction found in the label text; ask your pharmacist", never "no interactions". Test with warfarin and aspirin, warfarin and ibuprofen, and a known safe pair.
2. Owner picks the identity, and decides whether My Health or Clinic leads.
3. Remove the "HIPAA Aware" badge; add the not-a-medical-device line.
4. One store each for meds, appointments, reminders, refills; a vet patient becomes a patient with a species.
5. Build My Health first (Cabinet, Today, Refills, Visits, Pets), then the Clinic side on the existing `EpicShell`.
6. Builder walk on a phone with real reminder timing, then a role walk as a caregiver.

Reuse: `EpicShell` and chart panels, `TelehealthVideoCall`, `CodeLookup`, the `Rx*` panels, the vet panels, FHIR export.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
