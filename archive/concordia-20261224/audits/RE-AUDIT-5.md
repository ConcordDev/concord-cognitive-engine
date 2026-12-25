# Concordia Pass 5 — independent re-audit 5 (defects + fresh keep sample)

Read-only on code; nothing fixed/committed/pushed. Worktree clean at
`fa03828fa4`; deps symlink used for test runs and removed.
Scratch: `~/workspace/concordia-b1/re-audit-5/` (spoof script, pin
fixtures, ledger/reasons scripts, suite outputs).

## Verdict first, plain

**Trust it with named small defects — land flag-off in cadence; do
not call it top-notch playable yet. One more small pin/identity
pass closes the headless label.**

Pass 5 closed RE-AUDIT-4's send-back list as specified, verified by
my own execution: combat:hit attacker forcing (auth/guest/dedupe/
flag-offs/missing fields, below), pin fails builder's adversarial
list and my early-throw/else-toggle/MasterOn-without-F10/
F10-without-MasterOn/2<1/while/for-false/comment/string/Buy-comment
fixtures, P0-27 + AN-F13 relabelled exact, keep reasons now
95 exact / 95 builder-normalized / 95 my-normalized / template 0
with evidence paths real and assert counts exact, status 95/174/1
reconciles everywhere, suites rerun exact 60/60, 935/938, 233/234
on stated sets.

Small defects keeping the word "top-notch" off:
(1) **Pin residuals beyond builder list** (my fixtures, actual code
reachable today): return/throw inside a nested unconditional block
before toggle, return inside the gated block before toggle,
`!MasterOn && F10` and `MasterOn == false && F10` (regex sees
MasterOn, semantics inverted), parenthesized/compound constant-false
`(false)`, `false || false`, `1 == 0 || false`, `!true && true`,
`for (i<0)` dead consumer, `if (false)` Buy call in OnGUI, dead
balance-parse branch inside Buy, `if (false)` SystemConsumerLines
call in OnGUI — all still pass 7/7. `!1` also passes (invalid C#,
parser-limit only). Structural regex pin, not compilation proof;
negated-gate + dead-Buy are the plausible-regression pair.
(2) **Combat identity residual, other kinds**: combat:kill payload
attackerId and npc:attack npcId/attackerId-alt are recorded in the
ack `dedupeKey` (executed: `combat:kill|victim-user|dummy||9`,
`npc:attack|victim-user|TEST-u1||10`). `applied:false`, no hp/damage
effect — log-integrity only, same class Pass 5 fixed for
combat:hit. npcId is an NPC identity the server cannot force to
ctx.userId; stripping/validating is the fix shape, not forcing.
(3) **Candidate arithmetic**: rescan list is 2 relabel + 9
flag-enablement + 5 clause-met + AU-03 = **17 candidates, not 16**
as handoff/addendum/log state. Docs count only; verdicts themselves
checked below.
(4) **CI-17 default state**: marketplace licence gate is
FF_ASSET_LICENSE_GATE-armed; flag off = everything allowed
(executed pin case name says so). Spellbook path is unconditional
tradeable-only. Keep is defensible under documented convention
(acceptance says "(tests)", arming named deployment decision), but
PR text must state licence enforcement is not live by default until
FF armed — flag-enablement class must not read as enforced today.
Same class, named per row: CI-03/MU-04/PF-02/AN-F22/AN-F11/SY-C06/
SY-C18/SY-04 logic executed flag-on, defaults off programme-wide.

None blocks landing flag-off. All block "top notch" as a label.

## Send-back list (small, headless, optional before/after landing)

1. Pin: negated MasterOn (`!MasterOn`, `MasterOn == false`) must
   fail gate assertion; dead-branch check on Buy call in OnGUI,
   balance parse inside Buy, SystemConsumerLines call in OnGUI;
   unconditional return/throw inside nested block + inside gated
   block before toggle; parenthesized/compound constant-false.
2. Combat-events: strip/force attackerId for combat:kill dedupe;
   npc:attack attackerId-alt must not substitute for npcId (or
   validate npcId against known NPC registry when available);
   pin spoof payloads for both kinds.
3. Docs: candidate count 16 → 17 in handoff/addendum/log language
   wherever quoted.

## Combat spoof — executed by me

Dispatch (client-shaped, master+per-system on unless stated):
auth spoof `victim-user` from TEST-u1 → ack attackerId `TEST-u1`,
victimId dummy, `applied:false`, P0-14 note; repeat same eventId
different spoof + damage 999 → duplicate, original ack TEST-u1
(damage change not recorded/applied); guest spoof →
`unity-local-guest`; missing attackerId → forced TEST-u1, ok
(forcing before validation, by design); missing victimId/damage →
`missing-field`; negative damage → `invalid-damage`; no auth →
`auth_required` (dispatch refuses before op, so truthy-auth
condition in consumer is unreachable unauthenticated on this path);
master-off → `flag_off cf.net.systemClient`; per-off →
`flag_off cf.combat.eventConsumer`; derived-key (no eventId) spoof
pair dedupes on forced identity key
`combat:hit|TEST-u1|dummy|14|123`.
Code trace: adapter passes `ctx.userId`
(`concordia-integration-phase1.js`), consumer overwrites
`payload.attackerId` before REQUIRED validation, damage check,
dedupeKey, recording (`concordia-combat-events.js:38-39`); ack
carries forced attackerId+victimId, `applied:false`; no hp/loot/
state mutation in consumer (read whole file). Residual defect 2:
combat:kill/npc:attack identity in dedupeKey, executed above.

## Pin adversarial — my fixtures (mutated real HUD/VendorPanel)

Unmutated fixture 7/7. Must-fail and did (exit 1): early throw
top-level, toggle in true else of gated block, MasterOn without
F10, F10 without MasterOn, dead TrackQuest `if (2<1)`,
`if (true==false)`, `while (2<1)`, `for (;false;)`, TrackQuest
comment-only, string-mention with real call commented, Buy balance
comment-only (structural parse assertions catch it).
Legitimate conditional return `if (!player) return;` passes, no
false-fail. Else-of-inner-`if (sysPanel != null)` toggle passes
correctly (still inside gated block).
Still pass 7/7 (defect 1): nested-block return, nested-block throw,
return inside gated block before toggle, `!MasterOn && F10`,
`MasterOn == false && F10`, dead TrackQuest `(false)`,
`false || false`, `1 == 0 || false`, `!true && true`, `!1`
(invalid C#), `for (i=0;i<0;i++)`, `if (false)` Buy call,
dead-branch balance parse, `if (false)` SystemConsumerLines call.
Parser limits honest: regex/brace structural analysis, no
expression evaluation beyond literal comparisons, no control-flow
graph; each audit round can invent another shape. Actual current
code context-read reachable: toggle inside MasterOn+F10 block
(ConcordiaHUD.cs:131-138), TrackQuest master-gated (159-167), Buy
button call + balance parse + 402 branch live code
(VendorPanel.cs:85-153).

## Relabels, rescan candidates, reasons

P0-27 + AN-F13 rows exact in sweep + status, remainders named
(protected held NOT ENFORCED + supply route + LeanPlay doctrine;
parry/guard-break null + Aura Verify presentation + cf.anim.combat
off). 17 candidates (not 16): 2 relabel verified; 9 flag-enablement
keeps defensible under convention, acceptance logic executed
flag-on, defaults named per row — CI-17 caveat defect 4, SY-C18
opt-in court arg + arena caller-asserted named, SY-04 Court refusal
executed pin; 6 clause-met spot-executed pins pass (AN-08, AR-CX-01
accounting 139+8 HUD grouped=147, AD-A25, MA-07, CP-W15, AU-03 +
SY-C18/SY-04/CI-17 set 27/27). No other default-clause leak found
by my independent hunt: strong-acceptance-word + gap-reason keeps
= 8 (P0-07, SY-C18, CP-06, AR-12, CP-05, SY-C26, SY-04, AU-03),
each read — clause met or EditMode/placement riding named; none
same class as P0-27/AN-F13. Keyword-hit keeps 95/95 (every reason
names riding proof/gap — keyword alone is not a leak signal under
this convention).
Reasons recount: exact 95, builder-normalized 95, my normalization
(lowercase, acceptance/title stripped, all ticket-like ids, file
paths, numbers, punctuation stripped) 95; template core 0.
Evidence: 83/95 reasons carry a file path, missing paths 0,
assert-count claims vs grep `assert.` mismatches 0. Reason sample
seed 20261230 n=15: 12 pin paths exist, executed 45/45; 3 reasons
(WF-10/AU-02/SY-G01) carry no path in reason text (evidence named
in status row/other form — minor, not templated).
TrackQuest binary label verified in HubObjectives.cs comment +
AD-A03 status row (done-headless, remainder named; acceptance
distance-decreasing, partial counts not acceptance core).

## Fresh keep sample + same-49

Fresh seeded keep sample seed 20261229 n=18 sorted keeps:
SY-G01, SY-C31, AU-W31, CP-W14, AR-P15, P0-21, AU-02, SY-C26,
SY-C09, AN-06, SY-G07, AD-A04, SY-10, PF-07, AR-CX-01, SY-C10,
AD-A07, SY-C38.
Strict literal acceptance-core met headless ~10/18 (AU-W31, AU-02,
SY-C09, SY-G07, AD-A04, SY-10, PF-07, SY-C10, AD-A07, SY-C38).
Convention-thin 8/18 (SY-G01/P0-21 EditMode riding, SY-C31
honest-empty boss presenter, CP-W14 spec-not-placed, AR-P15
reference judgement riding, SY-C26 module Court-never-fights,
AN-06 table vs spawn enforcement, AR-CX-01 accounting vs filled).
Not-met-as-written 0/18 (AR-CX-01 arguable, accounting closes).
Thinning inside fresh done sample 8/18 (44%) convention-thin;
label-defensible 18/18 under documented convention.
Same-49 sample now: 5 done / 44 partial (unchanged Pass 5;
remaining sampled done CP-01, CP-06, CI-17 strict/convention,
P0-21, CI-01 convention-thin, all named).
"Done-headless" remains a convention label, never acceptance
proven live; PR text must carry counts + that sentence.

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head fa03828fa4 on ff960d87f6, 4 commits, 8 files +451/−102, deletions 0 | Verified exact log/diff/numstat; 0 deleted files |
| Main 854033d3a8 unmoved = merge-base, zero overlap | Verified ls-remote; merge-base = main |
| Patch concordia-pass5.patch reverse clean | Verified `git apply --check --reverse` |
| Integration 60/60 | Verified rerun exact (phase1–6+pass2–5) |
| Scripts 935/938, 3 freeze-sparse | Verified rerun exact; fails freeze ENOENT sparse trees |
| Server 233/234 stated set | Verified sequential exact concordia-*+hello-flags+unity-gateway+godot-gateway; sole VolumeFog.shader sparse fail. Excluded godot-gateway-integration suite fails boot in sparse wt (43) — basis must be named, not "server tests" unqualified |
| Flags parity 230, master OFF, 2 default-true | Via pass2 pin in integration set green; master/per-off executed combat path |
| Greps secrets/binary/Mixamo/money | Verified 0 over Pass 5 diff (sole secret hit = acceptance words "secret kept"); no binary/asset filenames; no nonzero ccMoved/moneyMoved added |
| Status 95/174/1, sweep 95+108=203, mismatches 0 | Verified exact; 270 unique, editor-56 intersection 0, hashes in ancestry 270/270, done set == keep set |
| Reasons 95/95/0 template | Verified exact + builder-norm + my-norm; paths/assert counts above |
| Candidates 16 | **Mismatch: 17 listed** (2+9+5+1), verdicts checked |
| Editor 56 untouched | Pass 5 diff: 1 C# code file (comment), no scene/prefab/asset files |

C# compile/EditMode/PlayMode never executed — proof-blocked-runner
boundary unchanged. One runner/EditMode session before merging
C#-heavy ranges.

## Landing recommendation

Land flag-off in cadence now if momentum wanted — spoof fix, pin,
relabels, reasons are real and safe default-off. PR text must
state: **95/174/1**, master `cf.net.systemClient` OFF, money off
CC record-only, gore off, GATE-6 not claimed, C# uncompiled,
price-0 change named, licence gate FF arming owed (CI-17 not live
by default), server suite basis named, pin residuals +
kill/npc dedupe identity named or fixed first. Runner placement:
before C#-heavy batch merges, after B1–B3 + integration Phase 0–1.
Send-back list above is one small pass; then re-audit only those
defects + fresh keep sample. Editor 56, content gaps (174 partial
remainders), Q-decisions, flag enablement remain
Ramaj/runner/content classes.

Top-notch headless ≠ proven live/playable until runner + editor +
flag enablement. Pass 5 is close; pin residuals + kill/npc dedupe
identity + candidate-count docs keep it from the word.
