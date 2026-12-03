# Expedition Journal — lens dossier

## 1. Purpose

Server-backed expedition progress across the six canon Concordia worlds:
per-world stage lists (23 stages), journal entries and screenshots pinned
to stages, XP and badge accrual, and a cross-world summary. It is the
game-progression journal for Concordia played from the browser — the
place a member records what they did in each world and proves it with
entries and photos.

## 2. Layout map

- Header: "Simulated" data-tier pill + the full data-tier line; lens
  actions (share, export, overflow).
- View tabs: **World expeditions** (the per-world journal) and
  **Cross-world summary** (totals, badges, rewards).
- World tab row: six worlds — Concordia Hub · Concord-Link Frontier ·
  Cyber · Fantasy · Lattice Crucible · Sovereign Ruins (a sideways
  scroll row at phone width).
- World panel: world name, stages-complete count, progress bar; one
  StageCard per stage — stage title, +XP, objective, **Mark complete**,
  and an "Open journal & screenshots" expander holding the entry list,
  the add-entry form (text + mood), the photo strip and the add-photo
  form.
- Guide rail: Recent Activity feed, Quick Capture, Ask (the lens
  assistant), Export.

## 3. Data

- Server domain `expedition-journal` (11 macros: worlds · progress ·
  mark-stage · entry-add · entry-list · entry-delete · photo-add ·
  photo-list · photo-delete · summary · rewards).
- Stage canon is static in the domain file (WORLD_STAGES): Hub 3 stages,
  the other five worlds 4 each — 23 total.
- Per-user journal state is in-memory on the server
  (`globalThis._concordSTATE.expeditionJournalLens`, Maps keyed by
  userId): completed stages, entries, photos, XP per world.
- Saves out of the lens ride shared surfaces: Save-as-DTU (the almanac
  panel's dataset save), the shared exporter (Guide → Export), and the
  shared Binder (dtus domain) where saved DTUs land as cards.

## 4. Core actions

- **World list + Hub stage list — WORKING.** All six worlds enumerate;
  the Hub's 3 stages load with objectives and XP. (Re-walk 2026-12-02,
  two methods; 390px leg 2026-12-02.)
- **Other worlds' stage lists — FAILING at walk time, repaired in
  Batch 1.** The progress read resolved without the selected world key
  and defaulted to the Hub; the page's own worldId guard refused the
  mismatched response ("Could not load this world's stages."), first
  attempt and retry, 3 of 23 stages reachable. Root: the domain's
  registration shim read call fields from one dispatch envelope shape
  only. Fixed by envelope-agnostic extraction
  (`server/domains/expedition-journal.js`); gate:
  expedition-journal-envelope tests 17/17 patched (9 fail pristine),
  existing suites 35/35.
- **Mark stage complete — FAILING at walk time, repaired in Batch 1.**
  Refused 400 "unknown world:" (empty world key) on both sittings'
  attempts; nothing persisted. Same root and cure as above.
- **Add journal entry — FAILING at walk time, repaired in Batch 1.**
  Same refusal on the entry form's save; journal stayed at 0. Same root
  and cure.
- **Entry/photo lists, entry delete, photo add/delete — NOT EXERCISED
  live** (blocked behind the write failure at walk time; they share the
  repaired dispatch path and the domain suites cover them in-process).
- **Cross-world summary + rewards — WORKING.** Totals render; the gate
  checkpoint (Checkpoint 5) shows the "Simulated" pill and the full
  data-tier line verbatim.
- **Quick Capture — WORKING.** A capture saves and appears in Export.
- **Export — WORKING.** The export file carried the session's 3
  captures. (See Known gaps for the almanac-DTU admission texture.)
- **Save-as-DTU (almanac) — WORKING.** The save dialog shows the new
  DTU's id at save; the card is findable in the Binder by title.
- **Binder exact-ID search — FAILING at walk time, repaired in
  Batch 1.** shelf-browse matched title/text/tags but never the card's
  own id, so the id the surface hands the user at save returned "No
  cards match". Fixed in `server/domains/dtus-binder.js` (the id is an
  exact-match key inside the existing scope/shelf filters); gate:
  dtus-binder-id-search tests 4/4 patched (ID case fails pristine).
- **Ask the assistant — FAILING (genus, not repaired here).** Two
  empty-answer fallbacks in one thread; three mutually inconsistent
  DTU counts across sittings (75 vs 5 vs 1) — the split-store
  wrong-count genus. See Known gaps.
- **Recent Activity — PARTIAL at walk time, repaired in Batch 1.**
  Successful actions appear, but failed writes were recorded nowhere:
  the lens-run route recorded activity only for successful runs. The
  recorder now also records failed write-shaped runs, named with
  their refusal (`server/server.js` + `lensActivityMessage` in
  `server/lib/lens-activity-labels.js`); gate: lens-activity-failure
  tests 5/5 patched (absent pristine), server.js syntax-checked; the
  live row is Review 2's post-ship re-walk leg.

## 5. Check specs

- `server/tests/expedition-journal-envelope.test.js` — drives the
  domain through five dispatch envelope shapes × progress / mark-stage
  / entry-add, plus fail-closed controls (keyless and unknown-world
  writes still refuse, naming the world when one was supplied).
- `server/tests/expedition-journal-seam.test.js` +
  `expedition-journal-domain-macros.test.js` +
  `expedition-journal-domain-parity.test.js` — the standing suites
  (worlds enumeration 6/23, per-world persistence, XP accrual).
- `server/tests/dtus-binder-id-search.test.js` — exact-ID find, title
  control, no cross-account leak, no-match control.
- `server/tests/lens-activity-failure.test.js` — the activity row
  message: success composition unchanged, failure naming, truncation.
- Live discriminators (Review 2's re-walk, 2026-12-02): entry-add on a
  non-Hub stage persists and reads back after reload; mark-stage flips
  the stage and the count; a non-Hub world's stage list loads first
  attempt; Binder search by the saved DTU's exact id returns the card;
  a refused write appears in Recent Activity named with its refusal.

## 6. Known gaps

- **Ask count inconsistency**: the assistant's DTU counts disagree
  across sittings (split-store wrong-count genus); Q1 answers are
  grounded, counts are not trustworthy.
- **Assistant empty-answer fallback** fired twice in one thread
  (genus instance; chat layer, not this lens's domain).
- **Export admission texture**: the session's almanac DTU is not among
  the exported items while captures are — export draws on the capture
  store, not the DTU store.
- **Almanac variant instability**: the almanac panel flipped once
  mid-session between two presentations (10 world cities vs 8 base
  camps, different source lines); both render the polar convention
  correctly.
- **"Saved as DTU" indicator does not persist** across reload on the
  almanac panel.
- **Journal state is in-memory** on the server (per-user Maps); a
  server restart clears journal progress — no DB persistence today.
- **Phone-width control sizes**: at 390px there is no horizontal
  overflow, but the world tab buttons (~24px high) and the "Open
  journal & screenshots" toggles (~17px) sit under the 40px tap-target
  guidance — per-lens layout phase-2 work.
- **Recent Activity rows are terse**: "—" + a slug, no timestamps or
  action types, and the feed mixes in surfaces the user never visited
  this session; it is not yet a per-user action record in form.

## 7. Redesign notes

No visual decisions are recorded here — look and feel is the founder's
call. Structural notes only:

- The stage-list failure presents as a load error ("Could not load
  this world's stages.") for what is actually a world-key mismatch;
  the surface has no way to say "the answer came back for the wrong
  world", which made three walker sittings read it as a loading bug.
- The two write paths (entry, stage completion) share one refusal
  string with an empty slot ("unknown world:") — the missing field is
  not named in the refusal, so a user cannot act on it.
- Progress for six worlds lives behind one tab row; the cross-world
  summary is a separate view rather than a roll-up of the same cards,
  so totals and per-world detail can drift in presentation (the Ask
  counts already do).
