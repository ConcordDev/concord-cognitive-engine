# Concordia Pass 4 handoff — RE-AUDIT-3 small send-back list closed headless

Stack: Pass 3 head `de92491595` → Pass 4 head `ff960d87f6`, 5 commits
(U1 combat ack kind, U2 minors, U3 pin hardening, U4 relabels/reasons,
U5 pin updates). 14 files +614/−235, zero file deletions. Main
verified live `854033d3a8` unmoved = merge-base, zero overlap, no
rebase. LOCAL HELD: nothing pushed, no PR/merge/deploy, money off,
CC record-only, gore off, master `cf.net.systemClient` default OFF,
flags parity 230. Patch: `concordia-pass4.patch`. C# never compiled
under Unity — proof-blocked-runner. Editor 56 untouched (Ramaj seat).
Top-notch headless ≠ proven live/playable until runner + editor +
flag enablement.

## Fix 1 — combat ack kind: closed
Server contract audited first-hand: `concordia-combat-events.js`
consumes `combat:hit/kill` + `npc:attack` only; client sent
`npc:attack:ack` → `unconsumed-event` every strike. CombatStrike now
sends `combat:hit` with eventId=swingId, attackerId (real
ConcordClient.UserId, `unity-local-guest` fallback matching existing
session shape), victimId=targetId, damage=real HitScan dmg (clamped
≥0), only when swing hit accepted; refused hit records no ack and
CombatLine says so. Ack recorded `applied:false`, P0-14 label
preserved, no damage application change, divergence undecided.
Pin executed (`pass4-fixes.test.mjs`): client-shaped payload through
dispatch ok + ack.applied false + P0-14 note; master-off flag_off
naming cf.net.systemClient; old kind still unconsumed-event;
call site MasterOn-gated (flag-off sends nothing). Fail-before: pin
failed on pre-fix code (kind absent).

## Fix 2 — reachability pin hardened
`pass3-reachability.test.mjs` now: block+line comments AND
string/char literals stripped length-preserving; call site counts
only inside a reachable method span (Update/OnGUI/HitScan/Refresh/
Send/Start/Awake/OnEnable/FixedUpdate/LateUpdate; panel buttons live
in OnGUI) and never inside if(false)/while(false) dead branches;
SystemConsumerLines asserted CALLED from ConcordiaHUD.OnGUI with all
six lines in its rendered array; Visible toggle asserted inside
ConcordiaHUD.Update with F10 + MasterOn same method block (+ pending
relock); Vendor Buy call site in OnGUI + newSparksBalance parse +
balance shown in Status + 402 branch + escaped ids; storefront
record-only (artifactId-only input, no buyer/price, no-coin-moved
line). Fail-before demonstrated: hardened pin 0/6 on Pass 2 head
tree fixture (CONCORDIA_PIN_ROOT), reachability test fails on
dead-branch fixture (TrackQuest calls wrapped if(false) + block
comment + string mentions — none count), 6/6 current code.
Fixtures scratch-only, not committed.

## Fix 3 — keep-done relabels + individual reasons
24 keeps relabelled partial with exact remainders in sweep + status
rows: RE-AUDIT-3 named P0-09 (CI green run owed), AN-05 (CI print +
fail-under-target run owed; counts 19/27, 8 gaps, 0 broken headless),
WF-09 (200-bot + bandwidth measurement owed; 4-peer class pin only),
SY-05 (confirmed mounts 0, no literal no_mesh logged); named class
P0-11 (EditMode green + HUD-unchanged owed), P0-13 (proof-test green
+ feel owed), CI-09 (in-game claim/place/visitor owed), SY-G12
(cast owed), WF-01 (Q13 footprints + WorldNamesTests run owed);
same rule on re-read: P0-22, P0-23, MU-M01, MU-06, SY-C13, SY-C37,
SY-G09, MA-06, AU-P04, CP-10 (targets basis 'no plan 4.11'),
CP-W26/W27 (no authored POI table), WF-W11 (8 gate spokes +
40–80m wayposts owed; hub graph only), AD-01, MA-01 (Q11 owed).
Remaining 97 keeps: 97 unique individual reasons, boilerplate
sentence 0 left (was 117 identical). Verified keeps include AN-08
recomputed magic 3/5=60% firearm 4/8=50% ≥50 both; AR-P15 shot
list + numeric grader executed, reference judgement editor riding;
CP-W15 7 specs reconcile, not placed scene, placement editor
riding; AU-P06 TODO-logged alternative met, AmbientDirector.cs
absent JS-only, beds content owed; CI-03 Buy+balance+402 pinned,
stall placement editor riding (named in status row).
**Status: 97 done-headless / 172 partial-headless / 1
partial-blocked (CP-03) = 270.** Sweep: 97 keep + 106 relabel =
203, sweep↔status mismatches 0. Done-headless ≠ acceptance proven
live; riding proof named per row.

## Fix 4 — minors
- ClassifyRest conditional-on-restRetry labelled exact in
  CLIENT-ADOPTION-INVENTORY.csv SY-G05 row + ConcordRest comment:
  retry loop (and classification) only entered when cf.net.restRetry
  on; flag-off single attempt unclassified.
- TrackQuest entry shape: ActiveQuest.TrackerEntryJson() sends real
  objectives[] (id/type/target/description/current/required/done +
  objectivesKnown) from HUD tracker and panel (typed id matching an
  active quest); typed id not active sends objectivesKnown:false and
  consumer line names no-objectives-recorded honestly. Pin executed:
  objectives entry → "Talk to TEST-npc 0/1" line; bare entry →
  no-objectives-recorded.
- Vendor Buy typed ids escaped: Uri.EscapeDataString(npcId) URL
  segment + ConcordiaSystemClient.Escape(itemId) JSON body; phase2
  pin updated to require escaped form. Pinned.
- Cursor relock: closing panel while player.Busy sets
  _relockCursorWhenFree; first Update with player free + panel hidden
  relocks. Pinned in hardened reachability + pass4 pin.

## Tests exact (temp server/node_modules symlink, removed after)
- Integration phase1–6 + pass2 + pass3 + pass4: **56/56**
  (52 baseline +1 hardened reachability test +3 pass4).
- Scripts suite: **931/934** (927/930 baseline +4 new; same 3
  P0-29 freeze sparse-worktree fails, zero new).
- Server concordia-* + unity-hello-flags + unity-gateway +
  godot-gateway: **233/234** exact baseline (sole VolumeFog.shader
  sparse ENOENT, pre-existing).
- Flags parity 230 (pass2 pin in integration set), master OFF,
  default-true exactly locomotionPolish + livingHub.
- Greps Pass 4 diff: secrets 0 (sole hit SY-C30 acceptance text
  "secret kept", false positive named), binary/asset/Mixamo 0,
  nonzero money 0, file deletions 0.

## Remainders grouped
- Runner: C# compile/EditMode/PlayMode, CI green runs (P0-09/AN-05/
  P0-11/P0-13 class), 200-bot bandwidth (WF-09), two-client,
  browser measurement — one runner session before C#-heavy merges.
- Editor (Ramaj 56 + panel/HUD placement/look, shots, bakes,
  stall placement CI-03, reference judgement AR-P15).
- Content: confirmed mounts/no_mesh (SY-05), POI tables, 4.11
  targets, gate spokes/roads, beds/AmbientDirector.cs, raids/
  dungeons/companions/locales/CP-03 honest-empty as before.
- Decisions: Q2/Q4/Q5/Q6/Q8/Q9/Q11/Q12a/Q13/Q14/Q16/Q17/Q19/Q20,
  P0-14 divergence, GATE-6 not claimed, money-live, flag enablement.
Landing: flag-off cadence as RE-AUDIT-3, PR text states 97/172/1,
master OFF, money off, C# uncompiled, GATE-6 not claimed, price-0
change named. Ready for parent re-audit of defects + fresh keep
sample only.
