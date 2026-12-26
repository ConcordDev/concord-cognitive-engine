# Lens Dossier — Platform

## Purpose
The Platform lens is Concord's DTU scope and platform-operations surface: it shows the
viewer's DTU corpus distributed across scopes (Global / National / Regional /
Marketplace / Local), lets the viewer browse the corpus by scope filter, manage listed
DTUs (edit title/tags, delete with an in-app confirm), and export the lens's own panel
records (audit, channels, deployments).

## Layout map
- Header: "Platform" · "Global/Local/Marketplace" · data-tier line ("Live. Real, polled
  live from an external source.").
- "Scope Controls" section: the "DTU Scope Distribution" card (total + per-scope counts
  with scope captions) and the "Showing:" filter row (All / Global / Marketplace /
  Local), above the paginated DTU card list (50 per page, Previous/Next).
- Listed DTU cards: title, scope badge, freshness, tags; Edit opens an inline form
  (title + tags, Save changes / Cancel); Delete is a two-step in-app confirm
  (Delete → Confirm delete / Cancel — no native dialog).
- Export surface for the lens's panel records (JSON / CSV download).

## Data
- DTU list: GET /api/dtus, served from the Rust DTU sidecar merged source
  (top-level _source "dtu-sidecar" since PR #2698). Items carry scope, visibility,
  source and freshness fields.
- Scope distribution counters: a separate corpus read (see Known gaps for its history).
- Panel-record export: the lens's own STATE.platformLens records — audit ×12,
  channels ×1, deployments ×2 in the verified sample (FIX-platform-006). Scopes DTUs
  are registry items and are NOT part of that export.

## Core actions — marked with evidence
- Browse DTUs by scope filter (All / Global / Marketplace / Local) — WORKING
  (closing re-walks, 2026-12-02/03, live builds through 921a2342c5): a private DTU
  created by the viewer (probes dtu_9ded2882855b52f7fe8b · dtu_fc00b580a0a9244234ab)
  renders under All and Local and is correctly absent under Global and Marketplace
  (FIX-platform-001, cured by PRs #2640 / #2678 / #2689 / #2698).
- Paginate the All list — WORKING (PR #2732): page 2 renders its cards with controls
  intact, stable on repeat.
- Scope counters agree with the rendered lists — WORKING (PR #2741, closing re-walk
  2026-12-03 on live 921a2342c5): counters equal the filter totals and sum to the All
  total (77 = Global 42 + National 0 + Regional 0 + Marketplace 1 + Local 34), and
  the rendered lists agree per scope.
- Edit a listed DTU (inline title/tags form) — WORKING on listed cards (draw-1 check,
  2026-12-02; inspected without saving on a Council-approved item, correctly not
  exercised to save).
- Delete a listed DTU (two-step in-app confirm) — WORKING on listed cards (draw-1
  check; same inspection basis as Edit).
- Export panel records as JSON / CSV — WORKING (FIX-platform-006 VERIFIED: both
  formats download; the JSON was read literally at the checker seat — 15 typed rows).

## Check specs
- CS-platform-fix-platform-001 — the scope-visibility spec: a viewer's fresh private
  DTU appears under All and Local, never under Global/Marketplace; All is a superset;
  list totals and distribution counters agree.
- CS-platform-fix-platform-006 — export spec: both formats download the lens's panel
  records, read literally.

## Known gaps
- FIX-platform-009 — NAMED-HELD on the office shell queue (bottom-reserve geometry;
  the shell leg is the shell queue's, with its blocker and owner of record). The lens
  counts as decided with this leg held, per the founder completion bar's held form.
- The distribution counters historically read a different corpus than the list
  (counts of 866–904 against list totals of 1–85 across the cure cycles). Resolved
  by the closing leg-2 cure (PR #2741): counters, filter totals and rendered lists
  now read the same corpus and agree per scope (closing re-walk 2026-12-03).
- Poll-lag observation (closing re-walk, 2026-12-03): while autonomous DTUs were
  being created live, the distribution counters polled one cycle ahead of the
  rendered lists until a reload; after reload every scope agreed. An observation,
  not a defect filing.
- Probe fixture integrity: probe 1's detail content was observed overwritten by a
  live feed process during the 2026-12-02 walks (id and ownership unaffected);
  filed as an observation, not a ticket.

## Redesign notes
- No visual decisions recorded — look and feel are the founder's call.
- Functional note only: the filter row offers All / Global / Marketplace / Local
  while the distribution card also counts National and Regional (both 0 in every
  observed walk); whether those scopes need filter buttons is a product question,
  not a defect.
