# Lens dossier — Pharmacy

## 1. Purpose
A personal medication manager: prescriptions, doses and
reminders, refill requests, appointments, price comparison, and
an FDA drug-reference / interaction bench. The lens carries a
standing banner: not medical or pharmaceutical advice;
informational only. Data tier: Real (static / open-access
datasets, openFDA).

## 2. Layout map
Four destinations:
- **Overview** — "At a glance" (Medications, Doses today,
  Adherence 30d, Refills due, Open requests), shortcut cards, and
  an FDA-recalls feed pull into My Vault.
- **My Meds** ("Prescription Manager") — sub-tabs Meds & Doses
  (today's doses with Take/Skip; medication rows with Edit, Show
  details, Archive, Edit schedule; Add), Reminders (dose
  reminders with Disable/Delete; caregivers), Refills (Running
  low, Refill requests with a "+ <med>" request button per
  medication, My pharmacies), Appointments, Price Compare,
  Price & Pill Lookup, Adherence, Health Log.
- **Drug Reference & Safety** — Deep Dive, Browse & Recalls,
  Formulary & Inventory Tools over the openFDA label corpus.
- **Rx Bench** — Drug A/B interaction check, dose calculator,
  and bench tiles (Label / Interactions / FAERS / Dose / Mint /
  DM / Publish / Counsel) with auto-saved counseling notes.
Refill request rows carry a status-advance control ("→
Processing") and a "Cancel refill for <med>" control (shown as
"Cancel") which arms an inline confirmation.

## 3. Data
Server domain `pharmacy`. Per-user records: medications (with
archive state), dose schedules and reminders, refill requests
(status Requested → Processing → …), pharmacies, appointments,
price records and coupons, adherence logs, health-log entries.
Reference data is external and read-only (openFDA labels, FAERS,
recalls feed). Archiving a medication also removes its open
refill requests (walked 2026-11-29: OPEN REQUESTS 1 → 0).

## 4. Core actions
- Add a medication and see it listed with quantity/refills —
  WORKING (walked: qa-b9-pharm added, MEDS 1 → 2).
- Request a refill — WORKING ("+ <med>" creates a Requested row;
  OPEN REQUESTS increments).
- Cancel my own refill request — WORKING (the row's Cancel arms
  an inline confirmation; confirming removes the request —
  FIX-pharmacy-009).
- Archive a medication — WORKING, and it takes its open refill
  requests with it (FIX-pharmacy-013: no orphaned requests).
- Look up a drug / check an interaction — present as tools over
  openFDA (not exercised end-to-end in this pass).

## 5. Check specs
CS-pharmacy-fix-pharmacy-009 (refill cancel + confirm) ·
CS-pharmacy-fix-pharmacy-013 (archive cascade). Sibling specs
from earlier passes ride the sweep record.

## 6. Known gaps
- An archived medication has no visible home: no archived list
  is shown anywhere, and no restore path was found in this walk
  — archive reads as disappearance (its refill requests are
  removed with it, which is the safe direction, but the record
  itself becomes unreachable).
- The archive control's inline confirmation is labelled in
  delete language ("Confirm delete" / "Cancel delete" under an
  "Archive?" description) — the words and the act disagree.
- FIX-pharmacy-010/-011/-012 are blank rows in the fix list (no
  title, repro or expected); NOTE dispositions on this
  whole-lens walk.

## 7. Redesign notes
- My Meds carries eight sub-tabs of very different weights
  (daily dosing beside price comparison and a health log); the
  daily loop (doses, refills) competes with reference material
  for the same row.
- Overview's "At a glance" mixes counts that matter daily
  (Doses today, Refills due) with a 30-day adherence figure that
  changes slowly. No visual decisions recorded here — look and
  feel are the founder's.
