# Concordia Pass 6 handoff — RE-AUDIT-5 pin/identity/docs (2026-12-24)

Local held stack on Pass 5 head fa03828fa4, worktree
~/workspace/concordia-b1/wt, branch local/concordia-b1-held-20261224.
Head 7a7e7313e1. 3 commits, 7 files, +966/-227. Nothing pushed,
no PR, no merge, no deploy, no live DB, no spend. Editor 56
untouched, no scenes/prefabs. Money off, CC record-only, gore
default off. A40/build machine not gated on (Ramaj lane rule).
Main moved during pass: 854033d3a8 -> 98227cb7df (Travel #3391,
104 files, zero overlap with stack files); stacked, hashes
preserved, rebase deferred to Claude landing.

## Commits
- c0e59af111 U1 reachability parser principled rewrite (pin only)
- 99673e83b2 U2 combat kill/npc identity forced/validated
- 7a7e7313e1 U3 candidate arithmetic 17 + CI-17 caveat wording

## Defect 1 — pin residuals (RE-AUDIT-5 #1) CLOSED as specified
scripts/concordia/pass3-reachability.test.mjs rewritten principled,
not fixture-list: recursive-descent constant folder (parens, !,
unary +/-, &&, ||, ==, !=, relational, arithmetic, for-loop
initializer environment); statement parser (block/if-else/while/
for/foreach/do/switch/try/lock/using/local-function/lambda);
dead-branch collection (constant-false if/while/for, constant-true
else); exit dominance (unconditional return/throw at any nesting
depth before call/toggle cuts reachability unless inside a
reachable non-constant conditional; both-branches-exit and
while(true)-exit approximated); gate analysis requires MasterOn
AND Input.GetKeyDown(KeyCode.F10) as positive top-level conjuncts
(==true/!=false forms accepted; !MasterOn, MasterOn==false,
OR-wrapped, extra ungated toggle all fail; negated-gate ancestor
cuts). Buy call, balance parse, 402 branch, escaping, and
SystemConsumerLines call each asserted outside dead branches.
Adversarial fixtures all fail as required: nested-block
return/throw, gated-block return, !MasterOn && F10,
MasterOn==false && F10, (false)/false||false/1==0||false/
!true&&true dead TrackQuest, for(i<0), while(false), if(false)
Buy, dead balance/402 branches, if(false) SystemConsumerLines,
plus all Pass 4/5 fixtures. Legitimate shapes pass: real gate,
==true form, conditional return, else-of-inner-null, constant-true
and real-condition branches. Current code 7/7.
Approximation limits (pin header, exact): not a compiler or full
CFG. No goto/labels, exception flow beyond try shape, loop
break/continue dataflow beyond constant-true check, contradictory
non-gate guards, aliasing, lambda/local-function bodies as separate
flow, virtual dispatch, reflection, preprocessor directives.
C# compile/EditMode/PlayMode proof-blocked-runner.

## Defect 2 — combat identity residual (RE-AUDIT-5 #2) CLOSED
server/lib/concordia-combat-events.js + phase1 adapter:
- combat:kill attackerId/killerId/killer forced to authenticated
  ctx.userId before validation/dedupe/record (same as combat:hit);
  unauthenticated hit/kill refuse auth_required.
- npc:attack attacker-alt fields stripped, never substitute for
  npcId (alt-only refuses missing-field npcId); npcId recorded
  only when validated against world_npcs in the dispatch world
  (adapter validator): unknown row/wrong world refuses
  unknown-npc, no db refuses db_unavailable; pure consumer without
  validator strips npcId from ack+dedupe (identityValidated:false).
- npc targetId forced to authenticated user; dedupeKey built only
  from forced/validated identity. Ack applied:false always
  (P0-14 divergence, Ramaj call); no hp/state mutation.
Pins executed (pass6-fixes.test.mjs): kill spoof victim-user
records TEST-u1, dedupe stable under different spoof, guest
unity-local-guest; npc known TEST-npc with alt/target spoof
records TEST-npc/TEST-u1 dedupe clean+stable, unknown/wrong-world/
alt-only/no-db refusals named; master/per-system flag-off both
kinds; pure-consumer strip; unauthenticated refusal. SY-C21 shape
test updated to authenticated/validated calls.

## Defect 3 — docs arithmetic (RE-AUDIT-5 #3) CLOSED
Candidates 2 relabel + 9 flag-enablement + 5 clause-met + 1 AU-03
audit-executed = 17 (was 16). Fixed PASS5-HANDOFF.md, PASS5-LOG.md,
QUEUE-LOG.md, docs/concordia/CONVENTION-SWEEP-PASS3.md; grep for
"16 candidate(s)" across those files = 0 hits; pinned in
pass6-fixes docs test.

## Defect 4 — CI-17 wording (RE-AUDIT-5 #4) CLOSED, wording only
Marketplace licence gate is FF_ASSET_LICENSE_GATE-armed, default
OFF = everything allowed until FF armed (Ramaj deployment
decision, not armed in this pass); spellbook tradeable-only path
is unconditional only. Caveat now in sweep CSV CI-17 reason and
BATCHES-status.csv CI-17 row; pinned. FF not armed.

## Status / suites (exact)
Status unchanged 95 done-headless / 174 partial-headless / 1
partial-blocked CP-03 = 270. "Done-headless" is the sweep
convention (headless-provable clause met), never acceptance
proven live.
- Integration (phase1-6 + pass2/3/4/5/6 pins): 63/63
  (baseline 60/60 + 3 Pass 6).
- Scripts (scripts/concordia/*.test.mjs): 938/941
  (baseline 935/938 + 3; same 3 P0-29 freeze sparse ENOENT).
- Server stated set (tests/concordia-*.test.js +
  unity-hello-flags + unity-gateway + godot-gateway, sequential):
  233/234, sole fail VolumeFog.shader sparse ENOENT.
  Basis named: godot-gateway-integration.test.js excluded —
  fails boot in sparse worktree; not an unqualified server suite.
- Flags 230 JS/C# parity pin green in scripts suite; master
  cf.net.systemClient default OFF, server-enforced executed;
  only locomotionPolish + livingHub default-true.
- Secret/binary grep on Pass 6 diff clean; deletions are pin
  rewrite + consumer normalization lines only, named in diffstat.
Temporary server/node_modules symlink (trades-build) used for
suites, removed after; worktree clean.

## Landing / PR statement (use verbatim basis)
Concordia headless stack, local held, flag-off cadence: 95
done-headless / 174 partial / 1 partial-blocked of 270 headless
tickets (56 editor-bound untouched). Master flag
cf.net.systemClient OFF; per-system flags OFF except
locomotionPolish/livingHub legacy-true. Money off, Concord Coin
record-only (ccMoved 0 guard), gore default off. GATE-6 not
claimed. C# never compiled — EditMode/PlayMode proof-blocked-
runner; editor shot/feel proof-blocked-editor. Price-0 free
listings valid (named change riding CI-04). CI-17: marketplace
licence gate FF_ASSET_LICENSE_GATE-armed default OFF = everything
allowed until FF armed; spellbook tradeable-only unconditional
only; arming FF is a Ramaj deployment decision. Server suite
basis: concordia-* + unity-hello-flags + unity-gateway +
godot-gateway sequential 233/234 (VolumeFog sparse ENOENT);
godot-gateway-integration excluded, sparse boot fail. Main at
pass end 98227cb7df (Travel #3391, zero stack overlap); stack
base 854033d3a8, rebase at landing. Top-notch headless label
pending final independent re-audit; headless-complete is not
proven live/playable until runner + editor + flag enablement.

## Remainders (grouped, unchanged)
Runner: C# compile/EditMode/PlayMode, P0-26 slice proof.
Editor: 56 tickets shot/feel/GATE. Content: 174 partial
remainders exact in status/sweep. Decisions: P0-14 ack-apply,
money-on/fee figures, FF licence arming, CP-03 Grok asset,
Q-decisions in status rows. Next: parent final re-audit
defects + fresh keep sample; land flag-off cadence if clean.
