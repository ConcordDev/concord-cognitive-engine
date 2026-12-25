# Concordia Pass 4 — independent re-audit 4 (defects + fresh keep sample)

Read-only on code; nothing fixed/committed/pushed. Worktree clean at
`ff960d87f6`; deps symlink used for test runs and removed.
Scratch: `~/workspace/concordia-b1/re-audit-4/` (adversarial pin
fixtures + Pass 2 fixture).

## Verdict first, plain

**Trust it with named small defects — land flag-off in cadence; do
not call it top-notch yet. One more small label/pin pass closes it.**

Pass 4 genuinely closed RE-AUDIT-3's three fixes as specified:
combat ack now records `applied:false` through the consumed
`combat:hit` kind (executed by me, below), the reachability pin
fails every adversarial fixture RE-AUDIT-3 named (block comment,
string literal, `if(false)`, unreachable method, OnGUI-call-removed,
Visible-without-F10/MasterOn, Buy-without-402, Buy-without-balance
— all 5/6 fail, base 6/6), fail-before on Pass 2 head re-executed
by me at **0/6**, and the 24 relabels are exact in sweep + status
with remainders named. Status 97/172/1 reconciles everywhere.

What keeps it from top-notch is small and specific:
(1) **Two fresh-sample keeps should relabel**: P0-27 (acceptance
"protected list enforced" — guard default leg is `held`, NOT
ENFORCED until a list is supplied, `scripts/concordia/guard.mjs:227`;
LeanPlay assertion re-pointed by doctrine, status row names neither
remainder) and AN-F13 (acceptance Aura Verify F-13 guard+parry
pose — parry/guard-break clips null+named gaps in its own pin,
presentation unverified). (2) **Keep-reason claim overstated**:
97 reasons are exact-unique, but normalized (acceptance/title
stripped) only 64 unique — 36 keeps share three template sentences
(20+12+4). "97 unique individual reasons, boilerplate 0" is true
only at exact-string level; reasoning for 36 is still templated,
though fresh-sample judgement below finds most of those keeps
defensible on acceptance text. (3) **Pin residual gameability**
beyond RE-AUDIT-3's list: early `return;` at top of HUD.Update,
ungated Visible toggle elsewhere in Update with F10+MasterOn
present, and `if (1 == 0)` dead branch all still pass 6/6 (my
fixtures). Actual code is reachable today (context-read); pin
would not catch those regressions. (4) **Combat ack attacker
spoof**: server accepts payload `attackerId:"victim-user"` from
authenticated TEST-u1 and records it (executed). Ack is
`applied:false`, no damage/hp effect, so severity is log-integrity
only — but identity is not forced here as it is for crime-heat.

None blocks landing flag-off. All block "top notch" as a label.

## Send-back list (small, headless)

1. Relabel P0-27 + AN-F13 partial with exact remainders
   (protected list supplied+enforced / LeanPlay doctrine note in
   row; parry+guard-break clips + Aura Verify presentation), or
   supply the protected list in-repo and enforce it. Re-scan the
   other 35 templated-reason keeps for same class (acceptance
   clause unmet by default configuration, not merely riding proof).
2. Pin: dead-branch detection for constant-false variants
   (`1==0`, `false==true`), early-return-before-callsite in
   reachable span, Visible toggle asserted inside the
   F10+MasterOn conditional block, not merely same method.
3. Combat-events: force `attackerId` to authenticated userId
   server-side (or refuse mismatch), pin spoof payload.
4. Correct keep-reason claim language wherever quoted: 97
   exact-unique, 64 normalized, 36 templated-template keeps named.

## Combat ack — executed + traced

Dispatch executed by me (client-shaped payload): on →
`ok:true ack.applied:false` note P0-14; master-off → `flag_off`
naming `cf.net.systemClient`; per-system-off → `flag_off` naming
`cf.combat.eventConsumer`; old `npc:attack:ack` →
`unconsumed-event`; missing damage → `missing-field damage`;
spoofed attackerId accepted (defect 4 above).
Client trace: `ConcordiaPlayer.HitScan` calls CombatStrike only
after a real TrainingDummy is found in reach, master-gated,
passing `dummy.name`, `ConcordClient.Live.UserId` (empty →
`unity-local-guest` fallback in consumer), and real `dmg`
(pre-`ScaleDamage` value; final local hp damage may differ after
world scaling — ack damage is strike damage, named here).
Consumer sends ack only when swing-registry hit accepted;
refused hit sends no ack and CombatLine says so. No hp/damage
application change; hp resolution below call site untouched
(diff-read). P0-14 divergence undecided, label preserved.

## Pin hardening — adversarial fixtures (mine)

Base fixture 6/6. Each mutation → 5/6, relevant test fails:
block-comment TrackQuest, string-literal TrackQuest,
`if(false)` TrackQuest, unreachable-method TrackQuest,
SystemConsumerLines call removed (comment mention only),
SystemConsumerLines called from Update not OnGUI, Visible toggle
removed, Visible toggle with F10/MasterOn stripped from Update,
Buy 402→403, Buy balance parse removed. Pass 2 head fixture
(git archive `0a826537be`): **0/6**, fail-before claim verified.
Residual passes (defect 2): early return, ungated toggle,
`if (1 == 0)`. Buy/balance/402 assertions are real: OnGUI Buy
call, Regex.Match + Groups[1] into Status, 402 branch, raw
`newSparksBalance`/`Sparks balance`/`not enough Sparks` literals,
escaped ids both places. Storefront record-only assertions real.

## Relabels + fresh keep sample

24 relabels verified in sweep + status, exact remainders present
in both rows (spot-read P0-09/AN-05/WF-09/SY-05 full text vs plan
acceptance — correct: CI green run, CI print+fail run, 200-bot
bandwidth, confirmed mount/`no_mesh` all genuinely owed).
Sweep 97 keep + 106 relabel = 203; sweep↔status mismatches 0;
done set == keep set; status 270 unique, 97/172/1, all hashes in
HEAD ancestry, editor-56 intersection empty (done set ⊆ sweep ⊆
headless 270).
Keep reasons: 97 exact-unique, 64 normalized-unique, template
sentences cover 36 keeps (defect 2 in verdict list).
Verified keeps spot-recomputed: AN-08 magic 3/5=60% firearm
4/8=50% from `weapon-clip-sets.mjs` rows (7 null+named, pin
green); AR-P15 SHOTS.md + grader pin green, reference judgement
editor riding named; CP-W15 crime settlements pin green (7 specs
reconcile, not placed scene, placement editor riding); AU-P06
TODO-alternative met, `AmbientDirector.cs` absent confirmed
(grep: plan/roadmap mentions only), JS module only; CI-03 Buy+
balance+402 pinned in hardened pin, stall placement editor riding
named in row. All five keeps defensible as labelled.

Fresh seeded keep sample (seed 20261228, n=20, sorted keeps):
CP-W22, CP-W16, SY-04, SY-C18, AD-A23, SY-C25, P0-27, PF-07,
P0-21, MA-07, AN-F11, AN-F13, CI-03, SY-G08, SY-C34, AU-P14,
WF-W02, MA-09, AU-P06, AD-A06.
Strict literal acceptance-core met headless ~12/20 (SY-04,
AD-A23, SY-C25, PF-07 fixture-executed gate, MA-07 data count,
SY-G08, SY-C34, AU-P14, WF-W02 counts, MA-09, AU-P06, AD-A06).
Convention-thin 6/20 (CP-W22/CP-W16 spec-not-placed class,
SY-C18 arena caller-asserted, P0-21 EditMode 8/8 riding,
AN-F11 timed presentation, CI-03 panel-not-stall).
Not met as written 2/20: **P0-27, AN-F13** (above).
Thinning inside fresh done sample: **8/20 (40%)** thin-or-not-met;
label-defensible 18/20. Same-49 sample now: 5 done / 44 partial
(P0-22/P0-23/MU-06 relabelled Pass 4); remaining sampled done
CP-01, CP-06, CI-17 strict-met, P0-21 + CI-01 convention-thin.
Convention still does work — documented and mostly consistent,
but "done-headless" must never be quoted as acceptance proven,
and P0-27/AN-F13 show the sweep's own rule still leaks at edges
where a default-configuration clause is unmet rather than a
proof merely riding.

## Minors — executed/read

TrackQuest objectives entry executed: `Talk to TEST-npc 0/1`;
bare entry → `no-objectives-recorded`, consumer line names it
honestly. `TrackerEntryJson` sends real objectives with
current = required if done else 0 (partial progress counts not
carried — binary done/current only; named here, line stays
honest). Typed-id panel path matches active quest or sends
`objectivesKnown:false`. Vendor escaping: `Uri.EscapeDataString`
URL segment + JSON `Escape(itemId)` (backslash/quote/newline/tab;
control chars beyond those unescaped — typed-id surface, minor).
Cursor relock: `_relockCursorWhenFree` set on close-while-Busy,
first free Update with panel hidden relocks, cleared on manual
relock; code-read correct, pin asserts presence+condition.
ClassifyRest conditional-on-restRetry labelled in inventory row
+ ConcordRest comment, exact.

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head ff960d87f6 on de92491595, 5 commits, 14 files +614/−235, deletions 0 | Verified exact log/diff/numstat; 0 deleted files |
| Main 854033d3a8 unmoved = merge-base, zero overlap | Verified ls-remote; merge-base = main |
| Patch concordia-pass4.patch reverse clean | Verified `git apply --check --reverse` |
| Integration 56/56 | Verified rerun exact (phase1–6+pass2+pass3+pass4) |
| Scripts 931/934, 3 freeze-sparse | Verified rerun exact; fails freeze ENOENT sparse |
| Server 233/234 | Verified exact concordia-*+hello-flags+unity/godot-gateway set; sole VolumeFog.shader sparse fail |
| Flags parity 230, master OFF, 2 default-true | Via pass2 pin in integration set green; master-off executed in combat/vendor paths |
| Greps secrets/binary/Mixamo/money | Verified 0 over Pass 4 diff; no binary/asset filenames; no nonzero ccMoved/moneyMoved added |
| Status 97/172/1, sweep 97+106=203, mismatches 0 | Verified exact; hashes ancestry 270/270 |
| Keep reasons 97 unique boilerplate 0 | Exact-unique verified; normalized 64, 36 templated — claim overstated |
| Editor 56 untouched | Pass 4 diff touches no scene/prefab/asset files; 7 C# code files only |

C# compile/EditMode/PlayMode never executed — proof-blocked-runner
boundary unchanged. One runner/EditMode session before merging
C#-heavy ranges.

## Landing recommendation

Land flag-off in cadence now if momentum wanted — combat ack,
pin, relabels, minors are real and safe default-off. PR text must
state: **97/172/1**, master `cf.net.systemClient` OFF, money off
CC record-only, gore off, GATE-6 not claimed, C# uncompiled,
price-0 change named, P0-27/AN-F13 keep defects + templated-reason
count named or fixed first. Runner session placement: before
C#-heavy batch merges, after B1–B3 + integration Phase 0–1.
Send-back list above is one small pass; then re-audit only those
defects + fresh keep sample. Editor 56, content gaps (172 partial
remainders), Q-decisions, flag enablement remain
Ramaj/runner/content classes.

Top-notch headless ≠ proven live/playable until runner + editor +
flag enablement. Pass 4 is close; two label leaks + pin residuals
+ attacker-identity forcing keep it from the word.
