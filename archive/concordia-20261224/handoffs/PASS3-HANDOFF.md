# Concordia Pass 3 handoff — consumer reachability + convention sweep

Stack: Pass 2 head `0a826537be` → Pass 3 head `de92491595`, 6 commits
(U1 server master gate, U2 HUD/panel rendering, U3 gameplay call
sites, U4 reachability pin, U5 convention sweep checkpoint, U6 test
harnesses). 19 files +830/−8. Main verified live `854033d3a8`
unmoved, zero overlap, no rebase needed. LOCAL HELD: nothing pushed,
no PR/merge/deploy, money off, CC record-only, gore off, master flag
`cf.net.systemClient` default OFF. Patch: `concordia-pass3.patch`.
C# never compiled under Unity — proof-blocked-runner. Panel/HUD
placement and look — proof-blocked-editor (code-only OnGUI).

## Defect 1 — unreachable consumers: closed headless

| Consumer | External production call site | Render path |
|---|---|---|
| `ConcordiaSystemPanel.Visible` | `ConcordiaHUD.Update` F10, master-gated, EnsurePanels at toggle, cursor unlock/relock | panel OnGUI |
| TrackQuest | `ConcordiaHUD.Update` tracker throttle 5s (real active quest + player pos); system-panel Track button | QuestLine in HUD `SystemConsumerLines` + panel |
| ReportQuest | `HubObjectives.QuestLog.Refresh` objective transition (same transition as legacy RecordQuestProgress); panel Report button | QuestLine HUD + panel; advanced ack → autosave trigger |
| CombatStrike | `ConcordiaPlayer.HitScan` on real dummy target, master-gated; ack recorded not applied (P0-14 label preserved) | CombatLine HUD + panel |
| ClassifyRest | `ConcordRest.Send` retry loop, every real result, fire-and-forget | RestLine HUD + panel |
| FetchQuestJournal | system-panel Fetch button (+ OnHello existing) | QuestLine HUD + panel |
| Vendor RefreshViaSystem / QuoteViaSystem | VendorPanel OnGUI buttons (panel toggled from system panel) | Status + VendorLine in vendor panel, HUD, system panel |
| Vendor Buy (Sparks REST) | VendorPanel OnGUI Buy button; `newSparksBalance` now parsed and shown in Status; 402 honest | Status in vendor panel |
| Storefront RefreshViaSystem / RecordIntentViaSystem | StorefrontPanel OnGUI buttons (record-only, money off) | Status + StorefrontLine in storefront panel, HUD, system panel |
| Vendor/Storefront/Quest/Combat/Rest/Player lines | — | HUD `SystemConsumerLines` (master-gated, static text, reduced-motion safe, refusal/offline verbatim) + system panel labels |

Pin: `scripts/concordia/pass3-reachability.test.mjs` parses call
sites (comments stripped, tests/probes/defining files excluded,
panel-button path counted only with external Visible toggle asserted),
asserts F10 toggle + MasterOn, model lines in GUI paths, vendor/
storefront OnGUI buttons, HUD gate, gateway master executed, probe
kinds drift. Fail-before vs Pass 2 head: 0/5. Pass-after: 5/5.

## Defect 2 — convention sweep: 203 classified, 82 relabelled

Method + per-ticket table in worktree
`docs/concordia/CONVENTION-SWEEP-PASS3.md` + `.csv`. Strict
acceptance-core: PlayMode/render/shot/online-client/in-game/
measurement/CI-run/missing-content core = partial with exact
remainder in the status row. Candidates: CI-G15, AN-09, MA-03,
SY-C35 relabelled partial; AR-12 keep-done (resolver logic executed
headless, EditMode proof riding); CI-03 keep-done closed by Pass 3
Buy button + balance shown. AU-P06/SY-05 keep-done on quoted plan
text allowing logged gaps.

**Status after sweep: 121 done-headless / 148 partial-headless /
1 partial-blocked = 270.** The 82 relabels are honesty, not lost
work: module/data/pin side is banked, remainder is the
runner/editor/online/measurement/content core named per row.

## Defect 3 — server master-flag enforcement

Gateway `concordia:system` dispatch passes `requireMasterFlag:true`;
consumer refuses `flag_off` naming `cf.net.systemClient` before the
per-system check. Gateway `concordia:systems` catalog refuses
master-off (`ok:false, reason:flag_off, systems:[]`). Internal
lens-domain dispatch unchanged (per-system flags still apply).
Executed: pass3 pin (master off / per-system off / both off / both
on / spoof / money guard) + server consumer gateway test (master-off
catalog+system refusal over websocket, then master-on success).
Gateway test harnesses phase1–4 updated to advertise master flag.

## Defect 4 — HUD debug line

`SystemLine` appended only when `MasterOn`; flag-off debug HUD text
byte-identical legacy, pinned by regex in pass3 pin.

## Probe kinds

Kinds.cs documents construct definition: 10 lambdas construct by
construction, 2 labelled construct-property (construct + property
read, no method call: SY-C22, SY-G08), 8 construct+call labelled
method-invoke. Pin set-equals DescriptorConstTickets (57) vs
inventory, construct rows exact, and parses descriptor lambdas
failing on const-but-calls / invoke-but-no-call drift.

## Tests (exact)

- Pass 3 pin 5/5 (fail-before 0/5 vs Pass 2 head).
- Integration phase1–6 + pass2 + pass3 pins: 52/52.
- Scripts suite: 927/930 (922/925 baseline +5 pin; same 3
  P0-29 freeze sparse-worktree fails).
- Server concordia-* + hello-flags + gateway: 233/234 (1
  pre-existing sparse `VolumeFog.shader` ENOENT, untouched).
- Flag parity 230 (pass2 pin in scripts suite), defaults unchanged.
- Greps: secrets/binary/Mixamo/money-move 0 in Pass 3 diff;
  deletions 8 lines all named (gateway catalog block, HUD debug
  concatenation, consumer dispatch signature, test fixtures).
- Temp `server/node_modules` symlink (accounting-build worktree)
  used for suites, removed after; worktree clean.

## Remainders (grouped, unchanged classes)

- Runner: C# compile/EditMode/PlayMode, two-client, CI green,
  browser measurement — one runner session before C#-heavy merges.
- Editor (Ramaj 56 + panel/HUD placement/look, shots, bakes).
- Content/substrate/decision remainders now named per row in
  `BATCHES-status.csv` (148 partial + 1 blocked CP-03).
- GATE-6 not claimed. Top-notch headless ≠ proven live until
  runner/editor/flag enablement.
