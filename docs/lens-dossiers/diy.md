# DIY — The Workbench Drawer dossier

## 1. Identity and approved look

Picked A — The Workbench Drawer, maintainer 2026-12-22 12:22 ET; final
line in `~/workspace/lens-redesign/diy/APPROVED-LOOK.md`:
**"Workbench Drawer approved look 2026-12-22 12:33 ET."** Concept:
`concept-workbenchdrawer.webp` (held outside repo; include in
later PR). DIY is a room inside Home: `/lenses/diy` redirects to
`/lenses/household?room=Workshop`, and the drawer replaces the
`DiyWorkbench` component Household mounts — Household files
untouched. Beech drawer trays with divider/handle language, cream
enamel, sage, workshop-orange sole primary, drawer-front ecosystem
footer. Rooms once: Projects · Steps · Materials · Safety · Done;
active room always agrees with what is shown.

## 2. Product job and standalone use

Plan and run a home project end to end: project trays with real
progress, a step runner (first unticked step, tools chips, safety
strip on its step, session timer, sole orange Done — next step),
materials have/need with source tags and entered-price totals, cut
list packing, cost estimate with stated allowances, tool gate
against your stated toolbox, rule-based safety checklist,
measurements with units, publish/fork remix, export/import, and a
"Too big for DIY?" handoff to Trades. Someone who never heard of
Concord can fix the gate with it.

## 3. Data model, provenance, and legacy preservation

Existing `server/domains/diy.js` substrate kept whole: projects,
steps, BOM, cut-list save, tool gate, facets, publish/unpublish/
browse/fork, plus pure-compute estimateProject / cutList /
toolCheck / safetyCheck / buildTimeEstimate fed from the project's
own records. Drawer adds `drawer-board/settings/step-meta/
measurement/export/import/trades/calendar` in the same domain
file: per-user settings (currency, owned tools), step tools +
safetyNote on the step record, project measurements, transfer
receipts. App-own files only: diy domain, DiyWorkbench component,
tests, this dossier. No shared menu/top/Home/manifest/hooks; no
new font. Old DiyLibraryPanel / ProjectWorkshop / DiyShowcase
remain in tree unmounted do-not-rewire; library notebook DTU
records (Project/Tool/Material/Instruction/Idea/GalleryItem)
preserved, named unsurfaced. Export carries provenance; import
dedupes by name, names rejected rows, imported steps/materials
keep their stated complete/owned flags.

## 4. Honesty, privacy, and safety boundaries

- Progress is server-confirmed ticks only: 2 of 6 = 33%, never
  current-step math. Done ticks only when tapped; undo unticks.
- Materials have/need follow the owned flag even while a step uses
  the material; source tags are operator-stated or "source not
  stated". Prices operator-entered; currency operator-chosen
  3-letter code or absent (plain numbers); no locale assumed.
  Estimate shows 10% waste + difficulty contingency as stated
  allowances, labour only with your hours and rate — not quotes.
  Record only: nothing bought here, retailer search links from the
  old workshop not surfaced, no rental/buy price estimates shown.
- Cut list: stock length operator-stated (no 8-foot assumption),
  inches labelled, 1/8" kerf included and stated, inputs saved.
- Build time: your step minutes × stated difficulty multiplier +
  15% setup/cleanup, labelled estimate. Session timer is on-device
  and not recorded as build time.
- Safety: rule-based checklist from step tools + materials; PPE,
  hazards, precautions shown; hazard level is a matched-rule count
  with basis, no safety score, no clear-to-start verdict, not a
  certification; electrical/gas/structural/roof work directed to a
  pro. Step warnings attach to their step and survive ticking.
- Measurements user-stated with required unit and how-measured;
  Concord did not measure them. Tool gate matches names against
  your stated toolbox; condition as recorded, nothing inspected.
- Projects owner-scoped; publish is explicit and withdrawable;
  fork starts unticked with materials as need, provenance kept.

## 5. Ecosystem connections

Counted: Trades escape hatch — customer found-or-created and job
created on the user's own Trades desk via existing dispatch,
description carries project summary + drawer provenance, receipt
dedupes repeat sends, verified job number returned; absent/failed
dispatch is record-only and says not sent. No tradesperson is
contacted and no quote exists until Trades does that work.
Calendar build session via existing dispatch, confirmed + deduped
by date + title, no push claimed. Link-only, labelled, not
counted: ConKay measure, Marketplace materials, Photos (step
photo URL only, no upload). Export download content-verified;
import dedupe walked.

## 6. Unsurfaced and unbuilt, named

Old library notebook items and workshop/showcase panels
(unmounted, records preserved); photo uploads; retailer buy links
and tool rental/buy estimates (record only / invented prices);
safety score and clear-to-start verdict (refused by design);
facets browse chips (aggregate counts shown instead); toolCheck
compute macro (tool gate covers it from real records); manifest
label held for the Home pass; concept binary held for the PR.

## 7. Verification

Pins: `server/tests/diy-drawer-honesty.test.js` (tick-only
progress 33%, currency validation/isolation, step-meta attachment,
measurement unit/user-stated, export provenance/owner scope,
import dedupe/rejections, Trades confirm/dedupe/record-only,
Calendar confirm/dedupe/impossible date) plus checkpoint-10
standing pins (strict non-string/over-long refusal with atomic
no-change on project/step/material/step-meta/settings,
measurement strict + identical deduped, import cap/non-string
rows rejected by row with counts reconciling to total, Calendar
stale-receipt heal exactly-one via marker + conclusive-total
events-search, generic export provider own projects exactly once
with raw state leg excluded). Frontend pins in
`diy-drawer.test.tsx` incl. every call an inlineError spec with
refusals humanised in words; diy-return-legs + build-time suites
green against unmounted panels. Figma-refine pass (8/50):
archetype NEW "Make & Mend Workshop" (Task Workspace date-filing
and Creative Production authoring distort making); Figma section
08 gated on Starter MCP limit (refused 2026-12-28 checkpoint-10,
no retry) — saved one-shot script
`~/workspace/lens-figma-refine/diy/figma-call1-diy.js`. Proof on
exact final code: server diy suites 30/30, frontend related
14/14, live TEST walk 22/22 in the Household Workshop room
(Trades JOB confirmed+deduped, Calendar confirmed+deduped with
events-search count=1 total=1, generic export own project once,
export/import verified, fresh-load true-390 every room overflow
0, zero page errors), screenshots + walk log in
`~/workspace/lens-figma-refine/diy/`. Full tsc CI-owed.
Audit 7-10 pass 2 (2026-12-28): deleting a published project
withdraws it from catalog/fork in the same act (stale entries
pruned/refused); import nested rows strict whole-row rejection
(object/over-long/bool/hex/null-step, explicit 0 preserved);
legacy cutlist-save/step-progress/bom-owned/tool-gate share strict
atomic guards, bogus difficulty refused, measurement delete
nonexistent named; Calendar dedupe key includes projectId and
unverifiable receipt is not confirmed; Trades customerName strict
and receipt re-verified against job-list (gone/unverifiable not
confirmed, no duplicate); DIY purpose header first in drawer and
Household generic stats/AI/domain actions suppressed in Workshop
mode (named shared-file exception in HouseholdHome.tsx) so DIY is
the 390 first screen. Fail-before pins 6 server + purpose pin.

## 8. Product Standard classification

**Not ready.** Local held build only. Readiness requires a later
push choice after the Home/stack clears, maintainer merge + deploy,
and an independent live second walk on desktop plus fresh-load
390px. Until then: built and proven locally, nothing more claimed.
