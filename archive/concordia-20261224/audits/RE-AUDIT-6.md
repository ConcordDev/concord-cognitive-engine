# Concordia Pass 6 — final independent re-audit 6 (defects + fresh keep sample)

Read-only on code; nothing fixed/committed/pushed. Worktree clean at
`7a7e7313e1`; deps symlink (trades-build) used for suites and removed.
Scratch: `~/workspace/concordia-b1/re-audit-6/` (pin variants, identity
spoofs, ledger/sample script, suite outputs). Tailscale not used
(Ramaj: leave alone).

## Verdict first, plain

**TOP-NOTCH HEADLESS — land flag-off in cadence. Stop the pass loop;
no Pass 7.** Two trivial named defects ride along, neither material,
neither worth another pass (fix CP-08 wording in the landing docs
touch; pin try-return residual sits inside its named approximation
limits):

1. **CP-08 keep row count basis unnamed** (fresh sample, below):
   acceptance "966 entries classified", classifier executed on 796
   real HubKit rows; the 170 generated entries live under other
   families (ASSET_RECONCILE.md explains 966 = 796 + 170), but the
   sweep/status row does not name that basis or the classifier's
   scope. One-line reason amendment or relabel at landing.
2. **Pin residual:** `try { return; } catch {}` before the toggle
   still passes (catch-not-exit semantics; return itself cannot be
   caught). Actual HUD code reachable today; header names exception
   flow beyond try/catch/finally shape as a limit. Lambda/local-
   function/contradictory-guard/goto shapes also pass — all four are
   explicitly named limits in the pin header, verified honest.

Everything RE-AUDIT-5 sent back is closed as specified, verified by
my own execution: pin constant-folder/gate/dominance (52/54 first-
round variants correct, 1 fixture error mine, 1 try-return residual
above; corrected Buy round all correct), combat kill/npc identity
forced/validated/refused across 25 executed spoof cases, docs
candidates 17 consistent (grep "16 candidate" = 0), CI-17 FF caveat
in sweep + status + handoff with gate executed default-off, status
95/174/1 reconciles, suites rerun exact 63/63, 938/941, 233/234 on
stated bases, main `98227cb7df` ls-remote current, stack-vs-new-main
file overlap **zero** (104 main-move files vs 1,596 stack files).

"Top-notch headless" ≠ proven live/playable: C# never compiled,
EditMode/PlayMode proof-blocked-runner, editor 56 untouched,
174 partial remainders named per row, flag enablement + Q-decisions
Ramaj's. Done-headless remains the sweep convention, never quote as
acceptance proven live.

## Pin adversarial — my variants beyond builder lists

Same helpers extracted from the pin (stripCs → synthetic helpers),
mutated synthetic shapes. Correct: 12/12 compound/arithmetic
constant-false dead (`((2*3)%4)==3`, `(5-5)!=0`, `!((1<2)&&(3>=3))`,
`false||(2==3)`, `(10/2)==6`, `1+2*3==8`, `-1>0`, `!!false`,
`!(1==1)`, `2*2!=4`, `(8%3)==3`, `(3-3)>0 && true`); 7/7 live
(`!(false||false)`, `(2+2)==4`, `MasterOn||false`, `x==x`, `!!true`,
`(6/2)==3`, `!false && MasterOn`); dead `for(i=10;i<5)`,
`for(i=0;i>5)`, `while((1+1)==3)`; live `do{}while(false)` (executes
once — correct); 8/8 negated/inverted gate forms fail (`!(MasterOn)`,
`MasterOn != true`, `true != MasterOn`, `!(F10)`, `F10 != true`,
`false == MasterOn`, `!(MasterOn && F10)`, OR gate); 6/6 legit gates
pass incl. `(MasterOn) && (F10)`, `((MasterOn && F10))`, extra
conjuncts either side, `== true` forms; no-brace gate and nested-
player-inside-gate toggles pass; both-branches throw/return, return
in else-of-const-false, return in then-of-const-true all cut;
try-conditional-return and try{throw}catch legitimately pass;
try{return}finally correctly dead. Buy corrected fixture: legit
passes, `if(1==2)` Buy, nested-return-before-Buy, balance in
else-of-`if(true)`, 402 in `while(false)` all fail. Lines:
`if(false||false)` and nested-throw-before fail, conditional passes.

Residuals (named limits, actual code reachable): `try{return}catch{}`
passes (defect 2 above); never-invoked lambda, never-called local
function, contradictory guard `if(player){if(!player){…}}`, and
`goto` skip all pass — each explicitly listed in the pin header's
approximation limits (lambdas/local functions as separate flow,
contradictory non-gate guards, goto/labels, exception flow). Header
is honest vs observed behaviour. Further parser shapes are
diminishing returns; this is a structural regression guard, not
compilation proof, and it now catches every plausible-regression
shape six audit rounds produced except the named-limit classes.

## Combat identity — executed by me (25 cases, dispatch + pure)

Hit spoof → ack attacker `TEST-u1`, dedupe `combat:hit|TEST-u1|dummy|5|101`,
`applied:false`; kill spoof with attackerId/killerId/killer all
`victim-user` → attacker+killer `TEST-u1`, dedupe clean; guest kill →
`unity-local-guest`; unauthenticated hit/kill dispatch →
`auth_required` (pure consumer same). NPC known with alt+target
spoof → npc `TEST-npc`, target `TEST-u1`, `identityValidated:true`,
dedupe `npc:attack|TEST-npc|TEST-u1|10|106`, repeat under different
alt spoof duplicate-stable; unknown npc → `unknown-npc`; known id
wrong world → `unknown-npc`; alt-only → `missing-field npcId`;
no-db → `db_unavailable`; validator-throws → `db_unavailable`;
unauthenticated npc dispatch → `auth_required`. EventId dedupe keys
`kind:eventId` only — spoofed attacker never in key, ack forced,
repeat with different victim returns original ack (eventId
semantics). Master-off/per-off exact flag naming all three kinds.
Pure consumer no-validator: npcId stripped null, target forced,
`identityValidated:false`, dedupe clean; pure unauth npc target
stripped null. No hp/state mutation in consumer (read whole file);
`applied:false` + P0-14 note on every ack. DedupeKey built only
from forced/validated identity + eventId/damage/ts. Closed.

## Docs 17 + CI-17

Grep "16 candidate" across PASS5-HANDOFF/PASS5-LOG/QUEUE-LOG/sweep
MD = 0 hits; 17 = 2+9+5+1 stated consistently in all four. (Pass 5
commit subject still says 16 — history, not docs; immaterial.)
CI-17 caveat verbatim in sweep CSV reason, BATCHES-status row, and
PASS6-HANDOFF landing statement: FF_ASSET_LICENSE_GATE-armed,
default OFF = everything allowed until FF armed, not armed in this
pass, spellbook tradeable-only unconditional only. Code executed:
`licenseGateEnabled({}) === false`, empty false, `"1"` true — FF
not armed by default, wording only as ordered. Closed.

## Fresh keep sample + reasons + ledger

Fresh seeded keep sample seed 20261231 n=18: CI-17, SY-G14, SY-C34,
AD-A02, P0-07, CI-15, AD-A09, SY-C11, CP-08, AU-02, AN-08, AN-06,
CP-W15, SY-09, SY-04, CI-10, CP-09, SY-10. Evidence pins for 15
executed green (50/50 incl. CI-17 licence suite).
Strict literal acceptance-core met headless ~10/18 (AD-A02, P0-07,
CI-15, AD-A09, AU-02, AN-08, SY-09, SY-04, CI-10, CP-09).
Convention-thin 7/18 (CI-17 FF-off default, SY-G14 TEST-db cook,
SY-C34 spawn derivation/no live spawn, SY-C11 45 = rocked attacker
value derived not literal-pinned + tuningPending, AN-06 no-spawn
enforcement riding, CP-W15 specs not placed, SY-10 EditMode riding).
Not-met-as-written 1/18: **CP-08** (796 classified vs 966 acceptance;
170 generated entries under other families per ASSET_RECONCILE, basis
unnamed in row — trivial label defect 1 above, classifier logic and
unknowns-listing real). Thinning inside fresh done sample 8/18
(44%, same rate as RE-AUDIT-5), label-defensible 17/18 as written,
18/18 with CP-08 basis named. No systemic class; sample variance,
not a new hole.
Reasons recount: exact 95/95, my-normalized (acceptance/title/ids/
paths/numbers/punctuation stripped) 95/95, template dup groups 0;
85/95 reasons carry a file path; 3 apparent missing paths are
parse artefacts (`ASSET_MANIFEST.json`→`.js`, `city-layout.json`)
plus AU-P06 `AmbientDirector.cs` absent-and-named JS-only.
Ledger: status 270 rows unique, 95/174/1 exact, editor-56
intersection 0, sweep 203 = 95 keep + 108 relabel, done set == keep
set, relabels all partial, sweep↔status mismatches 0, 270/270
status hashes in HEAD ancestry.

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head 7a7e7313e1 on fa03828fa4, 3 commits, 7 files +966/−227 | Verified exact log/numstat; 0 deleted files |
| Main moved 854033d3a8 → 98227cb7df Travel #3391, 104 files, zero overlap | Verified ls-remote current = 98227cb7df; merge-base stack = 854033d3a8; comm intersection of 104 main-move vs 1,596 stack files = empty |
| Patch concordia-pass6.patch reverse clean | Verified `git apply --check --reverse` |
| Integration 63/63 | Verified rerun exact (phase1–6 + pass2–6 pins) |
| Scripts 938/941, 3 freeze sparse | Verified rerun exact; fails freeze ENOENT sparse trees only |
| Server 233/234 stated set | Verified sequential exact concordia-* + unity-hello-flags + unity-gateway + godot-gateway; sole VolumeFog.shader sparse ENOENT; godot-gateway-integration excluded basis named |
| Flags 230 parity, master OFF, 2 default-true | Hello entries 230 unique, true = locomotionPolish + livingHub only, master false; parity pin green in integration set |
| Greps secrets/binary/Mixamo/money | Clean on Pass 6 diff added lines; no asset/scene/prefab filenames in diff |
| Editor 56 untouched | Pass 6 diff: pin + 2 server JS + sweep docs only, no scene/prefab/asset |
| Landing statement accuracy | Every claim verified: counts, master/per-system defaults, money off/CC record-only, gore off, GATE-6 not claimed, C# uncompiled, price-0 CI-04 named, CI-17 FF caveat, server basis + exclusion, main/base/overlap, not-proven-live boundary. Add CP-08 basis note + done-headless convention sentence at PR time |

C# compile/EditMode/PlayMode never executed — proof-blocked-runner
boundary unchanged. Tailscale not used per Ramaj; runner placement
below assumes a runner Ramaj chooses (CI/rented/local Unity), not
the tailnet.

## Landing recommendation + stopping rule

**Stop here. No Pass 7.** Remaining defects are one unnamed count
basis (CP-08) and named parser approximation limits with actual
code reachable — label minutiae, not material. Another pass would
repaint, not close.

Land flag-off in cadence: rebase stack onto current main
`98227cb7df` at landing (zero file overlap, expect clean; rerun
integration + scripts pins after rebase), Claude splits
B1–B3 + integration Phase 0–1 first, **one runner/EditMode session
before C#-heavy merges** (after that first range), then
B4–B7/Phase 2 → B8–B9/Phase 3 → B10–B14/Phase 4 → B15–B16 →
Phase 5–6 + Pass 2–6, 3–4 PRs open at a time, Ramaj merges.
PR text: PASS6-HANDOFF landing statement verbatim basis —
**95/174/1**, master `cf.net.systemClient` OFF, per-system OFF
except locomotionPolish/livingHub, money off CC record-only, gore
off, GATE-6 not claimed, C# uncompiled, price-0 named, CI-17 FF
not armed = licence enforcement not live by default, server-suite
basis + godot-gateway-integration exclusion named, CP-08 796+170
basis named (or relabelled in the same docs touch), done-headless
= sweep convention never acceptance proven live.
Editor 56, content gaps (174 partial remainders), Q-decisions,
FF arming, P0-14, money-live, flag enablement remain
Ramaj/runner/content classes.

Top-notch headless earned. Proven live/playable still owed:
runner compile/EditMode/PlayMode + editor 56 + flag enablement.
