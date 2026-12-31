# Lens dossier — Mine (mining)

## 1. Purpose
Draw the geological long section of a mine site from real drill
holes: traces banded by saved assay intervals, hatched block-model
estimate that can never look drilled, production planning, and
safety/permit records with MSHA registry lookup.

## 2. Layout map
The Long Section (approved look 2026-12-22 08:56 ET).
Drafting-linen blue-white grid, sepia strata, graphite hatching,
malachite sole action. Section hero: pit benches, strata bands,
angled traces projected by azimuth onto the east-west section
plane, monotonic depth ruler below datum RL (highest collar),
datum/scale note, legend. Traces and hatched estimate share
that datum and the plot domain covers every trace endpoint and
displayed ore block (clipped to the plot).
Rooms once: Sites · Sections · Drilling · Production ·
Safety/Permits.

## 3. Data
Sites (kind/commodity/status/operator-recorded production tonnes,
incidents, compliance records, reclamation, optional lat/lng);
drill holes (collar/azimuth/dip/total depth, saved intervals
from/to/lithology/assay grade/recovery); production schedules
(entered fleet arithmetic); equipment (hours/service); IDW block
model over saved positive-grade composites. New macros:
section-board/export/import/calendar over existing site/hole/
compliance/reclamation/schedule/equipment/block-model substrate.
Inventory 41 macros counted at source; UI wires 16 (section
board/export/import/calendar, site add/delete, drillhole
add/log-interval/delete-interval, production schedule, equipment
add, incident log, compliance log, reclamation update, MSHA
lookup/violations). Standing hardening: strict/atomic UI writes
(no coercion, bogus enums/ghost refs refused whole), identical
creates dedupe, import strict nested whole-refuse with reconcile
buckets (dedupe keys cover every stored substantive field —
changed nested incident/permit/reclamation, schedule
shift/efficiency, equipment fuel import; ids/timestamps alone
dedupe; object-content imports capped 2MB, timestamps bounded), calendar heal exactly-one (unverifiable never confirmed),
generic export counts-only masked with state leg excluded,
inlineError + humaniser, dirty guard over every form (interval/
reclamation/numeric edits included; reclamation form seeded from
the selected site and sends only changed fields), legacy records
reconciled on a clone — every import-validated field clamped/
truncated/skipped-and-named in legacyIssues so own export always
reimports (stored byte-preserved; ghost site refs export
unassigned). Unassigned schedules/equipment are labelled
separate, never attributed to the selected site.

## 4. Core actions
Record site → collar hole → save interval (trace extends by that
interval only) → read section with weighted grade, gaps/overlaps/
unlogged tail named → hatched estimate summary → production
schedule + equipment + Calendar shift plan → incidents, permits
with expiry/overdue, reclamation percent, MSHA lookup → export/
import section (estimates recompute).

## 5. Check specs
- Trace band only for saved interval; dashed line is planned
  total depth, never drilled; estimate always hatched + labelled.
- Selection site+hole derived once server-side; section label and
  panel agree; hole names unique per record, never duplicated.
- Depth ruler ticks strictly increasing inside the plot domain,
  metric units and datum RL stated; differing collar RLs plot at
  their real offset; shallow-dip traces stay in the section.
- Weighted grade length-weighted over logged intervals only,
  basis stated; gaps excluded, gaps/overlaps/beyond-depth named.
- Production tonnes operator-recorded basis; schedule capacity
  arithmetic on entered inputs with assumptions stated; feasible
  is window arithmetic, not moved tonnes.
- Safety counts from records; no rating without hours + sourced
  benchmark; permit record is not a permit; incident recording
  reports to nobody.
- MSHA external source labelled, returned as-is or unavailable.

## 6. Known gaps
- Unsurfaced 25 of 41, named: oreGradeCalc, blastDesign,
  safetyMetrics, resourceEstimate, site-list, site-update,
  mining-dashboard, compliance-list, compliance-update,
  reclamation-list, drillhole-list, drillhole-update,
  drillhole-update-interval, drillhole-delete, block-model,
  pit-optimize, grade-tonnage-curve, pit-design, schedule-list,
  equipment-update, equipment-delete, fleet-dashboard,
  reserve-report, gis-layer, site-set-location. Old workbenches
  unmounted, records preserved. Reserve arithmetic is a practice
  estimate, never JORC/NI 43-101. Blast design needs a qualified
  blaster.
- Section is a 2D east-west projection: azimuth projects onto
  collar X (out-of-section component named on the hole, not
  drawn), collar Y recorded but not plotted; not a 3D model.
- No autonomous production measurement; tonnes operator-recorded.
- Manifest/Home label held; concept binary outside repo.

## 7. Redesign notes
Concept nits not reproduced: wordmark masthead; invented
Kennecott Ridge/J. Mercer/avatar/Jun 2025/grades/tonnes; DH-15
duplicated with selection disagreement; garbled non-monotonic
ruler; garbled label; "v2.4 · All changes saved" unverified;
locale-dependent units (metric stated).

## 8. Product Standard
**Not ready.** Lens 18/50 Figma-refine queue, local held on the
17-lens stack rebased onto main b90837755; archetype Long
Section & Drill Record. Figma is guide not gate (maintainer
2026-12-28): local concept board is the design evidence, Figma
script backfill pending. Ready requires split PR, merge/deploy
by maintainer, and an independent live second walk desktop +
fresh-load 390px. Proof in
`~/workspace/lens-figma-refine/mine/` (HANDOFF, walk, logs).
