# Concordia Pass 5 handoff — RE-AUDIT-4 small send-back list closed headless

Stack: Pass 4 head `ff960d87f6` → Pass 5 head `fa03828fa4`, 4 commits
(U1 attacker forcing + TrackQuest label, U2 pin hardening, U3
relabels/reasons/rescan, U4 ledger pin counts). 8 files +451/−102,
zero file deletions, zero binary. Main verified live `854033d3a8`
unmoved = merge-base, zero overlap, no rebase. LOCAL HELD: nothing
pushed, no PR/merge/deploy, money off, CC record-only, gore off,
master `cf.net.systemClient` default OFF, flags parity 230.
Patch: `concordia-pass5.patch`. C# never compiled under Unity —
proof-blocked-runner. Editor 56 untouched (Ramaj seat).
Top-notch headless ≠ proven live/playable until runner + editor +
flag enablement.

## Fix 4 — combat attacker spoof: closed executed
`concordia-combat-events.js` consume() now takes authenticated
userId; for combat:hit payload attackerId is overwritten with it
before validation/dedupe/recording, ack carries forced attackerId +
victimId, applied:false unchanged (P0-14). Adapter passes ctx.userId.
Guest: bridge loopback auth userId is `unity-local-guest`, matching
the client fallback string, so guest acks record that exact identity.
Pin executed (`pass5-fixes.test.mjs`, fail-before 0/2 with TrackQuest
label): spoof `victim-user` from TEST-u1 records TEST-u1; repeat
spoof dedupes to same ack; guest spoof records unity-local-guest;
master-off and per-system-off flag_off unchanged.

## Fix 3 — pin residual gameability: closed, fixtures fail
`pass3-reachability.test.mjs` hardened: constant-false generalized
(false, !true, false==true, true==false, integer comparisons
1==0/0==1/1!=1/0>1/2<=1, if/while/for braced + single-statement);
unconditional top-level return/throw detection (conditional
`if (x) return;` not flagged) applied to reachable consumer calls,
HUD.Update toggle + TrackQuest, OnGUI SystemConsumerLines, Vendor
Buy; every Visible toggle assignment in Update must sit inside an
F10+MasterOn conditional block and outside dead branches.
Adversarial fixtures committed in-pin (synthetic shapes) + verified
against mutated real HUD scratch copies: early return FAIL, ungated
toggle FAIL, extra ungated toggle FAIL, if(1==0)/if(0==1)/
if(false==true)/if(!true)/while(false) TrackQuest FAIL, braced +
single-statement dead toggle FAIL; unmutated current code 7/7 pass.
Fail-before: Pass 2 head fixture original six tests 0/6 (7th
adversarial synthetic passes by construction — helpers only).
Actual HUD code needed no refactor: toggle already inside
MasterOn+F10 block, reachable.

## Fix 1 — relabels + default-configuration rescan
P0-27 + AN-F13 relabelled partial in sweep + status with exact
remainders (protected leg held NOT ENFORCED until list supplied —
CONCORDIA_GUARD_PROTECTED or built-in PROTECTED_PATHS; LeanPlay
doctrine re-pointed lean=false standing config. AN-F13 parry +
guard-break clips null named gaps; Aura Verify presentation
unverified editor/runner; cf.anim.combat off).
Rescan all 97 Pass 4 keeps (method + 17 candidate verdicts in
CONVENTION-SWEEP-PASS3.md Pass 5 addendum): 2 relabel above;
9 keep flag-enablement class (CI-17, CI-03, MU-04, PF-02, AN-F22,
AN-F11, SY-C06, SY-C18, SY-04 — acceptance logic executed flag-on,
default-off is programme 230-flag enablement, Ramaj call, named per
row; CI-17 spellbook tradeable-only unconditional, FF gate arming
deployment decision); 5 keep clause-met (AN-08, AR-CX-01, AD-A25,
MA-07, CP-W15) + 1 AU-03 audit-executed
(2 + 9 + 5 + 1 = 17 candidates). No other default-clause leak
found by that method.

## Fix 2 — keep reasons truly individual
Claim corrected: Pass 4 "97 unique, boilerplate 0" exact-string only;
normalized 61 (Pass 5 method; RE-AUDIT-4: 64), 85/97 carried template
core. All 83 remaining templated reasons rewritten ticket-specific
(pin path, executed case names, assert count, status evidence,
riding remainder). Now: 95 keeps, exact-unique 95, normalized-unique
95 (acceptance/title/id/numbers stripped), template core 0 — pinned
in pass5-fixes so regression fails. No keep lacked statable specific
evidence; none relabelled on that ground.

## Minor — TrackQuest partial counts
No counted progress source exists headless: HubObjectives progress is
boolean done[] over HashSet membership (Talked/Places/Kills/Held).
TrackerEntryJson current stays binary required/0, now labelled in
code comment + AD-A03 status row; remainder = counted progress
substrate, no invented counts.

## Tests exact (temp server/node_modules symlink, removed after)
- Integration phase1–6 + pass2 + pass3 + pass4 + pass5: **60/60**
  (56 baseline +1 adversarial +3 pass5).
- Scripts suite: **935/938** (931/934 +4 new; same 3 P0-29 freeze
  sparse-worktree fails, zero new).
- Server concordia-* + unity-hello-flags + unity-gateway +
  godot-gateway (sequential): **233/234** exact baseline (sole
  VolumeFog.shader sparse fail).
- Flags parity 230 (pass2 pin in integration set), master OFF,
  default-true exactly locomotionPolish + livingHub.
- Greps Pass 5 diff: secrets 0, binary/asset/Mixamo 0, nonzero
  money 0 (sole ccMoved hit is "ccMoved 0" in a keep reason),
  file deletions 0.

**Status: 95 done-headless / 174 partial-headless /
1 partial-blocked (CP-03) = 270.** Sweep 95 keep + 108 relabel =
203, sweep↔status mismatches 0 (ledger pin updated + P0-27/AN-F13
partial asserted). Done-headless must never be quoted as acceptance
proven live.

## Remainders grouped
- Runner: C# compile/EditMode/PlayMode, CI green runs, two-client,
  browser measurement — one runner session before C#-heavy merges.
- Editor (Ramaj 56 + panel/HUD placement/look, shots, bakes,
  AN-F13 Aura Verify presentation, stall placement CI-03).
- Content/substrate: protected list supply (P0-27), parry/guard-break
  clips (AN-F13), counted quest-progress source (AD-A03 tracker),
  raids/dungeons/companions/locales/CP-03 honest-empty as before.
- Decisions: Q2/Q4/Q5/Q6/Q8/Q9/Q11/Q12a/Q13/Q14/Q16/Q17/Q19/Q20,
  FF_ASSET_LICENSE_GATE arming, P0-14 divergence, GATE-6 not claimed,
  money-live, flag enablement.
Landing: flag-off cadence, PR text states 95/174/1, master OFF,
money off, C# uncompiled, GATE-6 not claimed, price-0 change named.
Ready for parent re-audit of defects + fresh keep sample only.
