# Healthcare (with Pharmacy) — capability map

Built from `docs/lens-dossiers/healthcare.md`, steps 1–21. Identity: **The Medicine Cabinet**
(`components/healthcare/cabinet/`). Trust the code over this file.

**Signature surface (redesign pass):** `CabinetHero.tsx` is a walnut cabinet that stays dark in both
page themes. Each medicine is a bottle; the level is days of supply (full = 30 or more, half when
there is no schedule to divide the count by, "no count" when none was entered), and the cap lights
when a dose is waiting. A day dial puts each dose where it falls in the day; dose cards carry
Take / Skip / Undo; a thirty-day rail comes from `adherence-calendar` and shows a day only once a
schedule existed for it. Every mark is a `pharmacy.*` result.

## What the lens is

Two views behind one switch: **My Health** (default) and **Clinic (training and demos)**.
My Health keeps a household list (me, someone I care for, a pet); each person has Today,
Due soon, Medicines, Vaccines and Appointments. Clinic is the Epic-shaped desk and says it is
for training and demos.

## One household store

- A person is a chart record with `kind` = `self | dependent | pet` (`people-*` in
  `server/domains/healthcare.js`). Clinic patients have no kind and stay on `patients-list`.
- The person's id is the `personId` / `patientId` on allergies, vaccines, problems, vitals,
  appointments, encounters, and on Pharmacy medicines and refills.
- `people-list` migrates old Pharmacy medicines (no person) and the legacy quick list to "Me", once.
- Two accounts cannot see or change each other's people, medicines, appointments or vaccines
  (pinned by `server/tests/healthcare-household.test.js`).

## Safety and honesty (done first)

| Finding | What changed |
|---|---|
| S1 interaction honesty | Full label text, brand/generic/class matching, quoted sentence + label name + date; "Review with a pharmacist" in amber; no green anywhere in results; "no match" is grey and says it is not proof of safety (already on main; verified) |
| S2 NKDA | "No allergies recorded yet" vs a stated "No known allergies" with who and when; adding an allergy clears it |
| S3 RxNav | `pharmacy.interaction-grade` removed; list check uses the label check |
| S4/R2 order check | Names the patient, flags under-18 medicine orders (PEDIATRIC), lists what it checks, never says "clear to place" |
| S5–S7, F4 | HIPAA badge, depth badge and live feed removed from these lenses; footer says what it is |
| P5 | Adherence counts only days since the schedule began |
| P3/S4 | Appointments are ones you already have; no fake booking, no slots, no co-pay charge; offices show phone + address with "Call this office" |
| AI scribe | A note the scribe drafted cannot be signed until the signer confirms they read it |

## Jobs that end outside the app

| Job | Where |
|---|---|
| Know what is due today for each person | My Health → Today (Take / Skip / Undo for 10 s) |
| Ask a pharmacy for a refill | My Health → Medicines → Request refill (the app does not send it; it says so) |
| Check a medicine list | Add a medicine (checked against the rest automatically) or "Check my list" |
| Bring a summary to a visit | Print summary (one page, print dialog) or Download FHIR file |
| Move records between accounts or apps | Download / Import a FHIR file (round-trip tested) |
| Know which vaccines are due | Vaccines section, CDC routine schedule 2025, with its caveat and source |
| Keep appointments | Appointments section per person, with a reminder time |

## Not built (named, with reasons)

- **Step 17, Veterinary merge** (pets on the shared store; vet tickets 006, 009–012). Veterinary is
  its own 12-panel lens with its own 1,000-line domain; moving every panel onto `people` is a
  separate lens-sized change. Pets are already first-class people here (species, own medicines,
  appointments, FHIR), but the Veterinary lens still uses its own store. Tickets stay open.
- **Step 18, Records desk fold-in** (F2). `ClinicalArtifactsPanel.tsx` is 3,666 lines of generic
  artifact tabs; deciding what is unique and moving it into the chart is its own pass. It is
  still reachable from Clinic only; My Health never shows it.
- **Real reminders**: appointments store a reminder time but nothing sends a notification yet
  (needs a delivery channel and a real-phone check).
- **Real-device and outside-tester passes** (checklist items for users): not done in this branch.
- Clinic patients are not converted into household people (Clinic is for training and demos);
  they live on in `patients-list`.
- Won't do (said in the app): e-prescribing, real insurance claims, certified EHR.
