# Lens dossier — App Maker

## 1. Purpose
No-code app builder: starters or blank apps, numbered snap-together
parts on saved pages, schema data tables, plain-word workflows,
connectors, reusable components, preview from saved state, publish
as a confirmed snapshot, history with counted diffs, export/import.

## 2. Layout map
Lively Studio v2 (approved look 2026-12-22 17:47 ET; v1 Model Kit
rejected as boring). Warm off-white, chunky rounded cards, coral
sole primary, category colours on numbered part tiles. Rooms once:
Apps · Editor · Data · Workflows · Connectors · Components · Ask ·
Code · Preview · Publish · History. Build-it-like-a-kit steps 1–5
under Apps/Ask/Preview/Publish/History; step 5 dashed until a
snapshot is confirmed.

## 3. Data
Per-user projects in `STATE.appMakerLens`: pages/elements (with
data bindings), dataModel tables/fields/relations (schema only —
rows are preview-session TEST data, never project records),
workflows, connectors (endpoint + masked credential hint only;
credentials never stored), componentLibrary, versions (snapshots),
deployment {status, url:null}. Marketplace listings cross-user,
free, installs counted from real installs. New kit macros:
kit-board (counts reconcile, steps from real records, snapshot
diff from stored element ids), kit-starter (6 seeded starters),
kit-export/kit-import (dedupe by importedFrom, invalid refused
whole, credential material stripped), kit-calendar (confirmed +
deduped dispatch).

## 4. Core actions
Start starter/blank → place parts (unsaved labelled; canvas first
on 390, Parts rail after) → Save page
snaps parts in → bind part to table → add tables/fields/relations
→ workflows On/Off → connectors save/test (public URLs only,
private refused server-side) → save/publish/install components
free, unpublish own listing, delete page (last page kept) →
Preview renders saved state in sandboxed iframe → Publish
snapshot → History diff/restore (auto-save before restore) →
export JSON / import deduped → Calendar publish reminder.

## 5. Check specs
- Publish never invents a hosted URL; Copy link disabled until
  real hosting exists; draft vs snapshot-confirmed in words.
- Editor/Preview agree: preview renders saved pages only; unsaved
  parts labelled and warned in Preview.
- Part numbers unique; one coral primary per room; saved state
  only from server responses (no "all changes saved" claim).
- Counts reconcile: total = draft + snapshot-confirmed; shown +
  "+N more — search to narrow".
- Ask is a deterministic checklist from real state, labelled not
  a chat/AI. Connector test reachable only from a real probe;
  failure recorded as error, never faked.
- Isolation: projects per user; import resets deployment/versions.

## 6. Known gaps
- No hosting: no public URL, team link, or Messages share.
- Tables schema-only; no persistent app rows outside preview
  sessions. Workflow send_email/call_api are recorded rules, not
  executed from the studio. Connector kinds beyond
  rest/graphql/webhook are not network-probable (named).
- Quest-graph authoring, NPM packages, scaffold/complexity/
  wireframe calculators: old panels unmounted, records preserved,
  macros unsurfaced with reason (separate surfaces, not the
  approved rooms). Manifest label held for Home pass; concept
  binary outside repo. Shell masthead (NorthStarFrame, shared
  chrome) remains above the studio — not lens-owned, held for
  the Home/shared-chrome pass.

## 7. Redesign notes
Concept nits not reproduced: garbled/duplicated palette tiles and
repeated part numbers, two coral Publish primaries, unverified
saved/live dot, invented counts/value/dates/avatar, Ask "AI"
badge, confetti over controls. Editor/preview data disagreement
from v1 is pinned by saved-state-only preview.

Figma refine 15/50 (2026-12-28, archive 2a7caae636 applied 3-way
on main 7e00a5dc0 per maintainer go-ahead): archetype NEW
"Snap-Together Studio & Snapshot Record" — a part snaps in only
on page save, a step is drawn only on a confirmed snapshot,
publish never invents a link. Standing family pre-empted:
strict/atomic validation with no coercion (object text, hex/bool
geometry, bogus enums, ghost binding/relation refs, URL
schemes) on every UI-called macro; workflow targets are names
by preview-runtime design (preview speaks for unknown navigate/
call_api, bridges row steps by name — audit-15 pass 2 restored
the main mixed-workflow contract, pinned through previewRender); legacy records read back
unchanged, legacy stale bindings still name themselves removed
in Preview; identical dedupe (market publish/install, relation,
snapshot/publish, import by source+content hash); import 2 MB
cap with every bucket validated whole and reconciled by name
(unknown buckets named); delete cleanup (table/connector
bindings, project marketplace listings + calendar receipts);
Calendar heal exactly-one with unverifiable-not-confirmed and a
real time; generic export provider excludeStateLeg with
connector hosts masked; inlineError + humaniser (raw codes
never surface); dirty-part guard on app switch/starter.
Legacy pins updated to the strict contract by name:
save-binding ghost table, clamped-geometry, field-type
fallback, workflow normalize-to-default, connector file://
save, table-delete stale caption, calendar
dedupe-without-search. Macro inventory (audit-15 pass 2,
counted at source): 59 actions (54 + 5 kit); UI wires 34
directly (incl. editorDeletePage + marketUnpublish, restored
pass 2; marketBrowse marks own listings `mine`); unsurfaced
25 named: scaffoldApp/uiComplexity/wireframeValidate
(calculators), quest-graph authoring x9 (separate surface,
records preserved, new writes strict), read helpers subsumed
by kit-board x11 (connectorKinds/List, dataBindings/
FieldTypes, deployStatus, editorPalette, libraryList,
projectGet/List, versionList, workflowOptions), and
previewBridge/previewSessionClose x2 (preview-session plumbing,
not studio rooms). Figma section 15 script saved only —
Starter MCP limit, not retried.

## 8. Product Standard
**Not ready.** Local held on the Figma-refine stack; ready
requires Figma section 15 landing, split PR in cadence,
merge/deploy by maintainer, and an independent live second walk
desktop + fresh-load 390px. Proof in
`~/workspace/lens-figma-refine/app-maker/HANDOFF.md`.
