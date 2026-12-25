# Concordia Pass 3 — independent re-audit 3 (reachability + convention sweep)

Read-only on code; nothing fixed/committed/pushed. Worktree left clean
at `de92491595`; deps symlink used for test runs and removed.
Scratch: `~/workspace/concordia-b1/re-audit-3/`.

## Verdict first, plain

**Trust it with named small defects — land flag-off in cadence; do not
call it top-notch yet. Small send-back list below.**

Pass 3 genuinely closed re-audit 2's reachability defect: every named
consumer now has a real external production call site in actual
Update/OnGUI/gameplay flow (my own parse + context read, table below),
the system panel opens with F10 master-gated, model lines render in
HUD and panel, server master-flag enforcement executes exactly as
claimed, and the convention sweep relabelled 82 of 203 done rows
partial with exact remainders in every status row. Status is now
121 done / 148 partial / 1 blocked — honesty moved the number down
again, correctly.

What keeps it from top-notch is small and specific: (1) CombatStrike's
ack op always refuses — client sends kind `npc:attack:ack`, server
consumes `combat:hit/kill` + `npc:attack` only; line honestly says
"ack record refused", but the ack-record consumer path never records.
(2) The reachability pin is gameable (string/block comments not
stripped, unreachable branch counts, model-line check passes on mere
presence after any earlier "OnGUI" text, Buy/balance/402 not pinned at
all) — actual code is reachable today, pin would not catch regression
to dead call site. (3) Keep-done side of the sweep is boilerplate:
117/121 keep reasons are one identical sentence, and a handful of
keeps violate the sweep's own rule (CI-run/measurement core kept done:
P0-09 "CI green", AN-05 "CI prints…fails under target", WF-09 "200
bots…bandwidth logged" with a 4-peer pin and no bandwidth; SY-05
confirmed mounts 0 and no literal `no_mesh` logged). Fresh seeded
keep-done sample below: convention-thin ~5/18, strict-literal met
~9/18. The 82 relabels are exact; the 121 keeps were not individually
reasoned.

None of this blocks landing flag-off. All of it blocks "top notch".

## Send-back fix list (small, headless)

1. **Combat ack kind:** CombatStrike sends a consumed kind with
   required fields (e.g. `combat:hit` attackerId/victimId/damage from
   real strike, or `npc:attack` npcId) so ack records
   `applied:false` P0-14; pin executes server op with client-shaped
   payload and asserts ok + applied false. Today executed:
   `unconsumed-event` every strike.
2. **Pin hardening:** strip block comments + string literals; assert
   call-site context is in a reachable method (Update/OnGUI/HitScan/
   Refresh/Send/button handler), not any external mention; assert
   SystemConsumerLines is *called* from OnGUI and lines are its
   array; add Buy call site + newSparksBalance parse + 402 branch
   assertions; Visible toggle asserted in ConcordiaHUD.Update with
   F10 + MasterOn in same block, not any `.Visible = !` anywhere.
3. **Keep-done relabels (sweep's own rule):** P0-09, AN-05, WF-09,
   SY-05 → partial with exact remainder (CI green run / CI coverage
   print+fail / 200-bot bandwidth measurement / confirmed mount or
   literal `no_mesh` log). Re-check the other CI/EditMode/measurement
   keeps individually with per-ticket reasons replacing boilerplate:
   P0-11 (HUD unchanged), P0-13 (proof test green), AN-08 (coverage
   ≥50% both — data count, may keep with reason), AR-P15, CI-09,
   CP-W15 class, SY-G12, WF-01 (Q13 footprints pending in status row).
4. Minor: ClassifyRest only classifies when `cf.net.restRetry` is on
   (loop never entered flag-off) — label conditional in handoff or
   classify first result regardless; TrackQuest entry carries only
   questId so server returns `no-objectives-recorded` line (executed)
   until journal entry shape is passed — name it or pass real entry;
   vendor Buy npc/item ids unescaped in URL/body (typed panel input).

## Reachability — my parse + context read

Method: own Python parse, block+line comments and string literals
stripped, defining file excluded, declaration-filtered; then every
call site read in context for actual flow reachability.

| Consumer | External call site(s) | Context verdict |
|---|---|---|
| TrackQuest | ConcordiaHUD.cs:148 Update; SystemPanel.cs:140 button | **Real** — master-gated, 5s throttle, QuestLog.Active[0] + player pos; entry questId-only → server line `no-objectives-recorded` (executed), thin data |
| ReportQuest | HubObjectives.cs:218 QuestLog.Refresh transition; panel:147 | **Real** — Refresh via NoteTalk/Location/Defeat/Gather, same transition as legacy RecordQuestProgress; ack→QuestSync.OnAck→autosave in consumer |
| CombatStrike | ConcordiaPlayer.cs:747 HitScan | **Real call, broken ack** — HitScan from strike-active path, dummy required, master-gated; swing begin/hit execute ok, ack kind refused always (above) |
| ClassifyRest | ConcordRest.cs:57 Send retry loop | **Real, conditional** — every loop result classified fire-and-forget; loop only entered when restRetry flag on; local mirror still drives retry |
| FetchQuestJournal | SystemPanel.cs:122 button (+OnHello prior) | **Real** — panel reachable via F10; server db_unavailable without db, honest line |
| Vendor Refresh/Quote | VendorPanel OnGUI buttons (own panel) | **Real panel path** — panel toggled from system panel, EnsurePanels econ-gated, Enabled gate draws disabled line flag-off; quote executed ok server-side |
| Vendor Buy | VendorPanel OnGUI Buy button | **Real** — Sparks REST, newSparksBalance regex parsed+shown, 402 "not enough Sparks"; ids unescaped (minor); not a stall — typed npc/item ids, CI-03 keep is panel-closed, stall placement editor |
| Storefront Refresh/RecordIntent | StorefrontPanel OnGUI buttons | **Real panel path** — record-only, no buyer identity, price server lookup (prior verified), db_unavailable honest executed |
| Panel Visible | ConcordiaHUD.Update F10 + MasterOn + EnsurePanels + cursor unlock/relock | **Real** — relock skipped if player.Busy (cursor stays free, minor) |
| Model lines | HUD SystemConsumerLines called from OnGUI:285, master-gated; panel labels | **Real render** — 6 lines HUD + panel; flag-off draws nothing |
| HUD SystemLine | debug line MasterOn-conditional append | **Real** — flag-off legacy text restored (code read; pin regex loose) |

Flag-off behaviour: F10/tracker/combat/report/classify all
MasterOn-gated at call site; consumer Invoke also refuses flag_off
locally (pass 2 verified); panels draw disabled lines, send nothing.
Responses used: lines + raw bodies applied in consumers (read);
TrackQuest/ReportQuest/CombatStrike fire-and-forget at call site but
consumer applies response to QuestLine/CombatLine + autosave trigger.

Pin quality: rerun 5/5. Fail-before verified by git grep at Pass 2
head: Track/Report/Combat/Fetch only in defining file, ClassifyRest
only comment in ConcordRest, no F10 in HUD, no requireMasterFlag —
assertions necessarily fail there (0/5 claim credible, not re-executed
in parent checkout). Gameability: yes as listed in fix 2 — pin proves
presence, my context read proves reachability today.

## Server master flag — executed

Catalog 136 unique ids/flags. Matrix on hub-vendors/catalog:
master-off/per-on → flag_off naming cf.net.systemClient;
master-on/per-off → flag_off naming cf.econ.vendors; both-off →
master named; both-on → ok real vendors; internal dispatch
(requireMasterFlag absent) per-on/master-off → ok, both-off →
per-system flag_off — lens dispatch unchanged, verified in
server/domains/concordia.js (no requireMasterFlag, hello flags).
Gateway catalog master-off refuses systems:[] (code + websocket test
in server suite). Spoof: crime-heat event entityId forced TEST-u1
despite victim payload; storefront recordIntent db_unavailable,
ccMoved payload ignored; unknown system refused before master check
(unknown_system even master-off — order named, harmless); no-auth
both-on → auth_required. Production wiring: unity-bridge supplies
getConcordiaHelloFlags (env-backed) on /unity-ws; /godot-ws mount
supplies none → flagOn always false → catalog/system always refuse
there (safe, named).

## Convention sweep audit

203 rows unique, 121 keep + 82 relabel; status 121/148/1 = 270
unique, sweep↔status classification mismatches 0, all 82 relabel
reasons present verbatim in status rows, all 270 status hashes in
HEAD ancestry. Candidates verified: CI-G15/AN-09/MA-03/SY-C35
partial correct vs plan text. AR-12 keep defensible (resolver logic
executed JS pin, EditMode riding — same class as P0-20/SY-G01).
CI-03 keep defensible panel-closed (Buy+balance+402 in code; stall
placement editor remainder should be named in row). AU-P06 keep
defensible: plan allows TODO logged, module reports missing-named
per land, none invented — but AmbientDirector.cs (plan files) does
not exist, JS module only; name it. SY-05 keep **not** defensible as
written: confirmed 0, candidates only, no literal `no_mesh` logged
anywhere in module/pin — relabel or log it.

Keep-side weakness: 117/121 identical boilerplate reason. Keyword
hunt over keep acceptances: 42/121 contain
PlayMode/shot/render/online/EditMode/CI/spawn/logged/shown-class
words; most are log/count/logic cores defensible under convention,
but P0-09/AN-05/WF-09/SY-05 above violate the sweep's own
CI/measurement/missing-content rule, and P0-11/WF-01/CI-09/CP-W15/
SY-G12 class needs individual reasons.

Same-49 sample now: 8 sampled done still done, 41 partial.
Thinning inside sampled done by convention: 30/38 → 9/17 → 0/8 →
**0/8** (labels follow convention). Strict literal acceptance-core
executed as written: ~3/8 (CP-01, CP-06, CI-17); P0-21/22/23
EditMode/relaunch/restart cores proof-blocked-runner, MU-06 online
drop/resume server-executed only, CI-01 Q5/Q6 remainder in row.
Convention is doing the work — documented, consistent-ish, but
"done-headless" must never be quoted as acceptance proven.

Fresh seeded keep-done sample (seed 20261227, n=18, sorted keep
list): SY-C28, WF-01, SY-C31, SY-C08, SY-G09, AD-A27, AD-A09,
P0-20, CP-W03, SY-G01, AU-03, SY-C25, CI-09, CP-W15, AU-W31,
SY-G12, AD-A23, SY-07. Strict literal met ~9/18 (logic/log/count
cores: SY-C08, AD-A27, AD-A09, P0-20, SY-G01, AU-03, SY-C25,
AD-A23, SY-07). Convention-thin ~5/18 (WF-01 Q13 pending, SY-G09
forge UI, CI-09 place-furniture, CP-W15 town placement class,
SY-G12 cast) + SY-C31/AU-W31/CP-W03/SY-C28 defensible on
log/count acceptance text despite render-sounding titles. Every
sampled ticket has a pin file; depth is module+pin, consumer wiring
via catalog/descriptor per prior audits.

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head de92491595 on 0a826537be, 6 commits, 19 files +830/−8 | Verified exact log/diff; deletions 8 lines listed: panel height, Buy status ternary, HUD SystemLine concat, phase5 counts ×2, dispatch signature, catalog requestId, test getHelloFlags |
| Main 854033d3a8 unmoved = merge-base, zero overlap | Verified ls-remote at audit; merge-base = main |
| Patch concordia-pass3.patch | Format-patch series 6, apply --stat 19 files +830/−8 exact, reverse-apply clean |
| Integration+pass2+pass3 pins 52/52 | Verified rerun exact |
| Scripts 927/930, 3 freeze-sparse | Verified rerun exact; fails ENOENT sparse trees |
| Server 233/234 | Verified exact on concordia-* + hello-flags + godot-gateway + unity-gateway set; sole fail VolumeFog.shader ENOENT sparse |
| Flag parity 230, master OFF, 2 default-true | Verified independently: JS defaults 230 = env 230 (incl. FF_PLAYER_STATE) = C# consts 230 = C# defaults 230, sets equal, mismatches 0, true = locomotionPolish + livingHub |
| Greps secrets/binary/Mixamo/money | Verified 0 over Pass 3 diff (sole "secret" hit is SY-C30 acceptance text "secret kept" in sweep CSV); no binary/asset filenames |
| Probe const 57 set-equal, construct definition | Verified: inventory 189 = 115/2/57/15, code DescriptorConstTickets 57 symdiff empty; Kinds.cs definition honest (10 construct by construction, 2 labelled construct-property, 8 construct+call method-invoke); pin lambda-drift parse capital-call only — lowercase member call in const lambda would slip, named |
| C# brace balance | Changed .cs balanced except ConcordRest +1 raw count (brace in string/comment); signatures match call sites read; compile still proof-blocked-runner |
| Status 121/148/1, sweep 203=121+82 | Verified exact above |

## Landing recommendation

Land flag-off in cadence now if momentum wanted — reachability,
master gate, sweep honesty are real and safe default-off. PR text
must state: 121/148/1, GATE-6 not claimed, money off, master OFF,
C# uncompiled, combat ack kind defect + keep-done relabel candidates
named or fixed first. One runner/EditMode session before merging
C#-heavy ranges (488+ changed .cs cumulative, EditMode/PlayMode
never executed). Fix list 1–3 is one small pass; then re-audit only
those defects + fresh keep-done sample. Editor 56, content gaps
(148 partial remainders), Q-decisions, flag enablement remain
Ramaj/runner/content classes — grouped in PASS3-HANDOFF, unchanged.

Top-notch headless ≠ proven live/playable until runner + editor +
flag enablement. Pass 3 is close; ack kind + pin hardening +
keep-done individual reasons are the remaining distance.
