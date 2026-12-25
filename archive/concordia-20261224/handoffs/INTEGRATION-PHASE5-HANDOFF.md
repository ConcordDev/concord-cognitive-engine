# Concordia integration Phase 5 handoff — five not-met + status sweep (local held)

Base `5fc5dcfed8` → head `1a539c1226`, branch
`local/concordia-b1-held-20261224`, worktree `~/workspace/concordia-b1/wt`,
tree clean, deps symlink used + removed. Main ls-remote
`854033d3a81a1cf27329ccb99d6428e5e79b9eed` at start and end (unmoved,
= merge-base, no rebase). Nothing pushed/PR/merged/deployed; money off,
CC record-only, gore default off; editor 56 untouched.
Patch: `concordia-integration-phase5.patch` (25,564 bytes, wt diff
`5fc5dcfed8..HEAD` only: 3 files +434/−10). **BATCHES-status.csv lives
outside the wt** (`~/workspace/concordia-b1/BATCHES-status.csv`) and is
NOT in the patch; its change is described below and pinned by the
phase5 test when the file is present beside the wt (guarded skip in a
bare repo checkout).

Acceptance text verified verbatim in plan §12
(`~/workspace/concord-v1-claim/mac-plans/CONCORDIA_PLAN.md`; the task's
`concordia-v1-claim` path does not exist — actual dir is
`concord-v1-claim`). All five verdicts: **partial**. Substituted
acceptance never counted done; no content invented.

## Five tickets

| Ticket | Acceptance (plan §12) | Headless proof built + exact result | Verdict / exact remainder |
|---|---|---|---|
| SY-01 | ≥40 recipes, ≥30 gun parts, ≥30 spell components loaded by EditMode tests | Real loaders: `listCookingRecipes` over authored `chains.json` (4 craft chains) → 0 cooking entries, 4 excluded; `buildBenchPanel()` partCount 0 (`no-parts-catalog-in-tree-honest-empty`); `buildDeskPanel()` componentCount 0; `Assets/Resources/Concordia/GameplayCore/` absent; GameplayCore module packs all present (substrate, not acceptance) | partial — 0/40, 0/30, 0/30 authored content missing + EditMode proof-blocked-runner |
| PF-05 | gain measured vs embed breakage | New library module `server/lib/concordia-threads-measurement.js` (unregistered, deploy-gate probe): gate OFF emits 0 headers, ON exact COOP `same-origin` + COEP `require-corp` pair, `wiredIntoServer:false`, server.js sends CORP cross-origin and no COEP (pinned); local TEST SAB+Atomics executed (counter 42, byteLength 4, gainClaimed false, detect not-isolated here / isolated-env true); embed classification over 5 real tree surfaces: 1 survives (unity-client same-origin iframe route), 1 survives-with-CORP (server.js header), 0 would-break, 3 unknown-origin dynamic-src iframes (UnityFrame/LensStationOverlay/NativeWorldPlayer) | partial — browser gain + real embed breakage unmeasured; header emission is a deploy decision, gate default OFF, nothing emitted |
| WF-08 | PlayMode agent walks plaza → gate across a tile seam | Plaza tile derived from real city-layout: 9 plaza buildings, centroid → tile `t1_1`; graph 16 tiles/16 walkable/24 edges, `baked:false`; path t1_1→t3_3 = [t1_1,t2_1,t3_1,t3_2,t3_3] cost 2048m via module and via consumer `nav-tiles/path`; gate scan over buildings+landingPads: 0 gate-named nodes | partial — no gate node authored to walk to (edge tile is not a gate, labelled); PlayMode walk + editor NavMesh bake proof-blocked-editor/runner |
| AD-04 | 4 raids; 8-player party test with bots | 8 labelled TEST bots through real raids consumer: Hollow Warden 4000×5.2=20800 HP, 42 hits (cap 500, over-cap 501 refused, outsider refused), all 8 in damageBy (bot1 3000, bot2 2800, rest 2500), defeated, loot record-only eligible=8 itemsMinted=[] ccMoved 0, authored 18h lockout all members; Tide Colossus 6000×5.2=31200 abandon member-gated (outsider refused); flag-off refuses. **Fix included:** raid store was per-opener session state, so members 2–8 could not hit the same instance through the consumer; now one shared in-memory TEST store in the Phase-4 adapter, membership enforced in store, hitter forced from ctx | partial — 8-player test half met headless; authored raids 2 of 4, missing 2 content. Prod store = dungeon-instance DB adapter owed |
| CP-12 | 4 raids with bosses bound | `compileRaidRoster({targetSlots:4})`: raid:hollow_warden 4000/18h + raid:tide_colossus 6000/24h bound exact, counts {authored 2, target 4, empty 2, landAssigned 0}, empty slots 3–4 raidId null "none invented"; unknown raid refused through consumer with known list exact | partial — missing 2 authored raid bosses (content; CP-03 absent) |

## Status sweep (270 rows)

Method: double-check sample verdicts (8 met / 25 thin / 5 not-met of 38
sampled done) + commit subjects (gap language: honest-empty, not
claimed, not minted, blocked-q*, NOT FOUND) + Phase 1–4 integration
state. Principle recorded: `done-headless` = acceptance met as written
on the headless side; proof_class alone (runner/editor proof riding
behind a complete headless side) does **not** relabel — that was the
queue convention and Phase 1–4 consumer wiring closed the thinness for
wired modules (e.g. SY-W34 wagon, SY-C32 encounter, SY-C36 firearms,
CP-INT-01, SY-C02, AN-F23, SY-C14, SY-G05, CI-08, MA-01, AU-02
framework stay done-headless). Relabel only where acceptance core is
missing: authored content absent, server-truth substrate owed,
decision-gated core, or measurement/gate acceptance not run. Per-ticket
reason appended in-row (`Phase5 sweep: partial - …`); only
`build_result_20261224` changed (verified row-by-row vs pre-sweep copy),
proof_class semantics untouched.

Counts reconcile 270: **before 259 done-headless / 10 partial-headless /
1 partial-blocked (CP-03) → after 217 / 52 / 1.** 42 relabelled:

- **Content absent (17):** SY-01, AD-04, CP-12, CP-11 (0 companion
  markers), AD-05 (recruit refused, empty registry), AD-03 (2/~35
  dungeons, gap 33), CP-04 (Grok import empty), CP-07 (Meshy all
  blocked_pending Q8), AD-A17/A18/A19/A20 (real chains 18/18/18/21,
  Grok portion empty; A20 also hub→Sere bridge unauthored), AD-A29
  (per-land dungeon registry empty), SY-C29 (Dawn bestiary empty),
  AD-06 (hub→Sere bridge absent), WF-W24, WF-W25 (declared roads only,
  105 unreachable pairs vs connectivity acceptance).
- **Substrate owed (11):** MA-08 (TEST store, no DB/chat), AD-A08
  (detection producer), AD-A12 (presence), AD-A11 (server event feed),
  MU-M06 (party record), MU-M08 (opener-session store + party record;
  raids fixed Phase 5, party-dungeon not), MU-05 (partyInstance +
  capacity unmeasured), CI-02 (live route legacy), CI-06 (evo id not
  minted), SY-G13 (no placed gathering nodes), SY-C01 (GATE-1 consumer
  adoption not in 125 catalog).
- **Decision-gated core (9):** P0-04 (store Q2), P0-05 (literal fbx
  acceptance unmet, licence-correct, Q2), CI-04 (money-off record-only),
  PF-03 (signing q19, page not-built), AN-04 (q9, no import), AU-01
  (Q20, downloads 0), PF-08 (Q17 brief only), SY-C33 (land Q14),
  SY-08 (WorldLaw Q12a mechanics off).
- **Measurement/gate not run (5):** PF-05, WF-08, P0-26 (two-process CI
  acceptance not run), MU-01 (capacity not claimed), GATE-6 (gate not
  claimed passed).

Existing 10 partial-headless + CP-03 partial-blocked unchanged.

## Tests (exact)

- `scripts/concordia/integration-phase5.test.mjs` **6/6** (SY-01 counts,
  PF-05 measurement, WF-08 nav, AD-04 8-player, CP-12 binding, CSV
  validation: 270 rows, unique ids, 217/52/1, five partial, CP-03
  blocked, no empty result).
- Regressions: consumer + integration-phase1/2/3/4 **31/31**.
- Touched existing pins 8 files **32/32** (ad-04, cp-12, pf-05, sy-01,
  sy-g11, sy-g12, sy-g14, wf-08-nav-tiles).
- `node --check` clean on both changed/new JS modules.
- Deps via temporary `server/node_modules` symlink, removed; tree clean.

## Remaining (named, not smoothed)

Content authoring: SY-01 packs (40/30/30), 2 raid bosses, companions,
~33 dungeons, Grok CP-03, Dawn, roads, bridge, gate node, placed
gathering nodes. Substrates: party record, presence, detection, server
event feed, MA-08 persistence/chat, CI-02 route, CI-06 mint, SY-C01
adoption, party-dungeon shared store, raid/dungeon DB adapter.
Decisions: PF-05 header deploy, Q2/Q9/Q12a/Q14/Q17/Q19/Q20, money-live.
Proof: EditMode/PlayMode/runner/browser (SY-01, WF-08, PF-05, P0-26,
GATE-6). Built ≠ merged/deployed/proven live.
