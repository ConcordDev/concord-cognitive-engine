# Concordia headless queue — independent double-check (2026-12-24 night)

Ramaj: "Double check it that was really fast." This check re-derived the
builder's claims from the worktree, patches, data files and test runs —
not from the builder's logs. Read-only on code; nothing fixed, committed
or pushed. Worktree left clean at `fbd1ae2b93`; live main re-verified
`854033d3a8` (unchanged, and it is the stack's merge-base).

## Verdict first, plain

**Trust it with named defects. The bookkeeping is real; the word "done"
is doing too much work.**

Everything countable re-derives exactly: 270 tickets, 271 commits,
1,546 files, +50,384/−105, 229 flags in parity, 16 patches that apply
clean and reproduce their batch trees byte-for-byte, content counts
(75 land-chain quests, 25,823 manifest rows, 137 NPCs) all recompute
from source data. No fake data found anywhere I hunted. Money is
genuinely record-only, gore genuinely default-off, Mixamo raw genuinely
absent. The tests genuinely pass when re-run (883/886 script tests,
49/49 server tests; the 3 failures are the known sparse-checkout freeze
files).

But **"259 done-headless" does not mean 259 acceptances met.** From
about Batch 4 onward the queue settled into a template — one isolated
JS logic module (median 54 lines) + one script pin + one token C#
mirror (median 17 lines, 165 of 230 mirrors ≤20 lines) + EditMode test
+ .meta files + a default-off flag — and the module is usually **not
wired into the game**. 141 of 202 new server modules are referenced by
no other server code; only 2 (concordia-mature, concordia-court-refusal)
are imported by pre-existing production files. 183 of 231 new C# Aura
classes are referenced by no non-test C#. Production-file wiring beyond
the flag template: Batch 1 touched real production files in 14/18
commits, Batch 2 in 10/15, Batch 3 in 7/20, Batch 4 in 5/20, Batch 5
in 2/20, **Batches 6–16 in essentially 0 of 163 commits** (one SY-10
exception in B7). The logic is mostly real and honestly labelled; the
integration into ConcordiaPlayer / HUD / routes / gateway is mostly
not there. That integration is the actual remaining work, and it is
not in the 270-ticket count anymore — it hides inside "done".

Sample verdict (49 tickets deep-checked, see table): of 38 sampled
"done-headless" tickets, **8 met acceptance headless, 25 met-but-thin**
(core logic/data delivered and pinned; in-game consumer, PlayMode/Aura
Verify proof, or route wiring missing), **5 not met as written**
(acceptance count/measurement absent, honest-empty substitute named by
builder). All 11 builder partials are correctly partial — no partial
was dressed as done. Extrapolating cautiously (estimate, template is
uniform B4–B16): the majority of B4–B16 "done" tickets are thin in
exactly this way. B1–B3 are substantially real wiring; B4–B5 mixed;
B6–B16 are a flag-off logic library with pins, awaiting integration.

## Claim-by-claim systematic results

| Claim | Result | Evidence (re-derived) |
|---|---|---|
| 16/16 batches, 270/270 tickets | **Verified** | BATCHES-status.csv 270 rows, 270 unique ids, set-equal to sequence BATCHES.csv; batch sizes 17/15/20/20/20/20/20/20/18/20/14/12/13/18/15/8 = 270; QUEUE-LOG 16 lines; 16 handoffs, 16 patches present |
| 259 done / 10 partial / 1 partial-blocked | **Verified as ledger; overstated as acceptance** | Result counts recompute; partial list = P0-14/15/25, P0-17, SY-C19, CP-03, AR-13, WF-04, AN-01, AN-F07, PF-01. See sample: "done-headless" ≠ acceptance met for most B4+ tickets |
| Editor-56 excluded | **Verified** | Intersection of status ids with audit TICKETS.csv editor=Y set (56) is empty |
| Head fbd1ae2b93, branch, main 854033d3a8 | **Verified** | HEAD and ls-remote re-read; merge-base = main, so stack sits directly on current main; zero main-overlap, rebase conflict prediction: none today |
| 271 commits, one per ticket, P0-09 ×2 | **Verified** | rev-list count 271; every commit subject starts with its ticket id; 270 unique ids, only P0-09 duplicated; no commit outside status set |
| Status-row commit hashes | **Mismatch (ledger defect)** | 92 rows (B1–B5) carry pre-rebase hashes that do not exist in current ancestry (B4/B6 rebases rewrote them; status CSV never updated). Ticket→commit mapping by subject is intact; hash column is stale for B1–B5 |
| Cumulative 1,546 files +50,384/−105 | **Verified exact** | git diff main..HEAD shortstat identical. Composition: 1,500 added / 46 modified / 0 deleted files; .meta 495 (32%), .cs 483, .mjs 295, .js 225, .json 25, .md 18 |
| No binary/LFS/raw assets | **Verified** | 0 binary files in diff; 0 asset-like extensions (.fbx/.png/.unity/.prefab/…); Mixamo paths are manifests/docs/scripts only |
| No secrets | **Verified** | Secret-pattern grep over all 50,384 added lines: 0 hits |
| Money off / CC record-only | **Verified by reading code** | storefront-record.js writes licence-intent row only, moneyMoved 0, cascade preview labelled estimate; creative-marketplace guard only under storesEnabled && !moneyLive, flag off = legacy. Money grep 11 hits, all comments/checkout-action false positives. One unflagged behaviour change: price-0 publish now valid (standing rule, but it is not flag-gated) |
| Gore default off | **Verified** | cf.mature=false in both registries |
| 229 flags JS==C# parity, 2 true | **Verified exact** | Independently extracted both registries: 229/229, no dupes, no default mismatches; true = cf.anim.locomotionPolish, cf.net.livingHub only |
| Proof split 126/98/32/14 | **Verified as labels** | Counts recompute from status CSV. Labels are the sequence's proof classes, not proof achieved |
| GATE-6 not claimed | **Verified** | GATE-6 commit/log/handoff all state gate NOT passed; checklist tool only |
| 16 patches apply, B1–B3 content-identical | **Verified stronger than claimed** | Every patch `git apply --cached --check` clean against current-ancestry prior head (B1 against current main too); applying each in a scratch index reproduces that batch head's tree exactly, 16/16. Patch file lists = commit-range file lists. Claude can apply patches directly; cherry-pick ranges also work |
| Tests pass | **Verified with deps present** | Script suite re-run: 819/836 as-is in sparse wt; 14 files failed only on missing better-sqlite3/@gltf-transform (deps not installed in sparse wt; builder evidently ran with a node_modules symlink, since removed). With sibling node_modules symlinked temporarily: those 14 files pass 56/56. Effective 883/886; remaining 3 = P0-29 freeze tests failing on sparse-missing R3F/Godot trees, pre-existing and builder-named. Server touched suites (14 files): 49/49. Worktree clean after |
| Pin quality | **Strong for module logic, weak for acceptance** | Sampled pins: 10–26 asserts each, mostly behavioural on the JS module with real data; 3–7 structural asserts each (flag-off pin + file reads). No tautology-only pin found in sample. But pins test the isolated module, not the in-game acceptance (PlayMode/Aura Verify/route), so green pins do not close acceptance |
| Content counts | **Verified from source data** | Land chains 18+18+18+21=75 (sub-worlds 63 + Tunya 8 + Sere 4, counted in files); authored quests total 123 in content/quests; companions census 137 NPCs/32 creatures/0 markers recomputed; raid roster 2 authored; dungeon 2+33 gap vs ~35; localization 210 strings/60 top-level quests (basis: top-level only, excludes 63 sub-world quests — pin asserts only >100, log's 210 re-derives); manifest 25,823 rows = 12,155 tradeable / 675 in_game_only / 12,993 blocked_pending counted in ASSET_MANIFEST.json; 10 world dirs + hub present in content/world |
| Honest-empty / no fake data | **Verified in hunt** | TODO/FIXME grep over added lines: 0. Stub/placeholder/mock/fake grep: 41 hits, all honest labelling ("no fake score", "named placeholder until runner exists", test fixtures). NotImplemented: 0 real. Load numbers labelled local in-process; two-client 9/9 is server-step harness, Unity leg labelled proof-blocked; accessibility violations reproduce exactly (contrast 3.567 < 4.5, ambient-density reduced-motion unguarded); store prices from listing rows only, unlisted refused |
| C# compile safety | **Unverifiable here; low structural risk, runner still owed** | No Unity/dotnet/csc on VM. 483 changed .cs; duplicate type names (Data/State/Pos) are nested classes, harmless; crude brace scan 3 flags are string-content false positives on inspection; namespaces consistent (Concordia.Aura 225, Concordia.Tests 235); mirrors mostly dependency-free pure classes. 495 added .meta GUIDs unique, no collision with 678 readable existing GUIDs (GUID = md5(path), minimal meta — Unity fills importer defaults). None of this is compilation proof: 231 EditMode tests have never executed |

## Sample deep-dive (49 tickets)

Method: 2 per batch (largest-additions "strongest" done ticket + seeded
random, seed 20261224) = 32, plus all 11 partials, plus P0-21/22/23/26,
CI-04, CI-17, MU-06, SY-C02, AD-A20, GATE-6 (deduped) = 49. Acceptance
quoted from plan §12; evidence = commit files, integration references,
pin contents.

**Met headless (8):** CI-01 (16 files classified, doc+helper; Q5/Q6
remainder labelled), CP-01 (70 settlement specs compiled from real
data), CP-06 (125 organic census 104 ruled + 21 reasoned, placement
tables), P0-21 (real persistence-service change, flag-off legacy),
P0-22 (ConcordClient re-fetch wired; relaunch proof rides P0-26),
P0-23 (server player-state + WS + client wired, corrupt→spawn pinned),
CI-17 (licence gate wired into creative-marketplace listing path),
MU-06 (gateway+client resume wired, dedupe pinned; 30 s live drop
untested).

**Met-but-thin (25):** P0-26 (harness+judge, CI two-process run is the
acceptance and hasn't run), P0-04 (rail+pull verified, durable store
Q2), P0-05 (metadata manifest; acceptance's in-tree fbx+meta deliberately
not committed — correct licence call, literal acceptance unmet),
AN-F23 (resolver+persist shape, look-path wiring cross-lane), SY-C01
(pure target resolver, no consumer adoption, Aura Verify unrun), MA-08
(report/block logic, in-memory TEST store, no DB persistence, chat path
not wired), SY-C14 (hp derivation + HUD mirror, nothing renders it),
SY-G13 (node registry, no placed nodes/gather integration), SY-G05
(endpoint inventory + retry policy, online GET not performed), SY-C36
(firearm state machine, no Grid firing/Court refusal in game), CI-02
(atomic Sparks module TEST-proven, live world-market route still legacy
credits — builder named it), CI-06 (provenance record, no evo id
minted, no tooltip), CP-INT-01 (room grammar data, EditMode unrun),
AD-A08 (stealth validation logic, no server detection-state producer),
WF-W24 (road graph; acceptance splines-connect-all contradicted by
data — unreachable pairs named), SY-W34 (wagon state machine, no
in-game wagon), SY-C32 (encounter state machine, no online ack fight),
AD-06 (chain validation, Unity load unproven, bridge missing-named),
CP-W20 (Sere specs data, waystone delegated), AD-A17/AD-A20 (chain
validation over real data, Grok chains absent, editor placement owed),
MU-M06 (invite state machine TEST store, two clients never formed a
party), GATE-6 (checklist tool; gate honestly not claimed), CI-04
(record-only by money-off ruling; StorefrontPanel unreferenced; cascade
is preview not visible earnings), SY-C02 (validateHit opt-in wired
server-side; PlayMode 20-swing proof unrun, C# mirror orphan).

**Not met as written (5):** SY-01 (acceptance ≥40 recipes/≥30 gun
parts/≥30 spell components in EditMode; delivered pack-registry
validation over module dirs — acceptance substituted), PF-05
(acceptance "gain measured vs embed breakage"; delivered gated header
code not emitted, nothing measured), WF-08 (acceptance PlayMode agent
walks plaza→gate; delivered nav graph + dry-run bake plan, baked:false),
AD-04 (acceptance 4 raids + 8-player bot test; delivered state machine
over 2 bosses, no 8-player test), CP-12 (acceptance 4 raids bosses
bound; 2 authored, rest honest-empty). In each case the builder's own
commit/log names the gap — these are narrowed acceptances labelled in
prose but still counted "done-headless" in the ledger.

**Partials correctly partial (11/11):** P0-14, P0-15, P0-25, P0-17,
SY-C19, CP-03, AR-13, WF-04, AN-01, AN-F07, PF-01 — each gap named,
none dressed as done. This is the queue's best honesty signal.

**Thinning rate:** 30 of 38 sampled done tickets thin-or-unmet (79%).
That overstates defect if read as "79% fake" — the logic, data work
and pins are real, gaps are named in commit messages, and proof classes
were assigned before building. It understates nothing about
integration: consumer wiring is absent by template from B6 onward.
Depth vs Batch 1: B1 avg 147 added lines/commit with real production
wiring; B5–B16 avg 125–174 lines/commit at exactly ~9.0 files/commit
(template), .meta boilerplate 32% of all files. Cadence rose, depth
per ticket fell to module+mirror+pin. Generator scripts left in
~/workspace/concordia-b1/gen_b*.py confirm templated production from
B10 (38 gen files); content inside templates is ticket-specific, not
copy-paste filler — sampled modules differ substantively.

## Defects ranked

1. **Integration debt hidden inside "done" (severity: high, scope
   B4–B16).** ~141 orphan server modules, ~183 orphan C# classes, no
   entry-point wiring. Landing these batches lands a library, not
   gameplay. Remaining real work: consumer adoption per system
   (player/HUD/routes/gateway), which needs its own ticket list —
   roughly one integration ticket per thin system.
2. **Acceptance-narrowed tickets counted done (medium).** SY-01, PF-05,
   WF-08, AD-04, CP-12 in sample; pattern likely repeats wherever
   acceptance demanded measurement, PlayMode, or content counts that
   don't exist yet. Ledger should carry these as partial.
3. **C# never compiled (medium, known).** 483 .cs files, 231 EditMode
   tests unexecuted. Structural risk looks low (pure mirrors), but
   first runner session will find something; budget for it before
   merging C#-heavy batches, not after.
4. **Stale status hashes B1–B5 (low).** 92 rows point at pre-rebase
   commits not in ancestry. Anyone following the CSV hash column for
   B1–B5 lands nowhere; subject-based mapping and patches are fine.
5. **Sparse-wt test dependency (low).** 14 script pins hardcode
   wt/server/node_modules; suite only goes green with deps installed/
   symlinked. On a full checkout with npm install this disappears;
   named so Claude doesn't read 17 fails as queue defects.
6. **Price-0 publish change unflagged (low).** CI-04 commit changes
   publishArtifact price validation outside any flag. Aligns with
   standing price-0 rule; still a behaviour change riding a flag-off
   batch — Claude should see it in review.

## Landing recommendation for Claude

- **B1–B3: land as-is in cadence** (one PR per batch from patches —
  they apply clean on current main today — or cherry-pick ranges).
  Real wiring, save chain, rail/catalog, slice store/reconnect.
- **B4–B5: land with eyes open** — mixed wiring; PR description should
  say module+pin, consumer adoption owed per ticket.
- **B6–B16: do not land as "systems done".** Either (a) land as
  flag-off library batches explicitly labelled "logic + pins,
  integration owed", relabelling SY-01/PF-05/WF-08/AD-04/CP-12-class
  tickets partial in the PR, or (b) hold and run an integration pass
  per batch first (wire module into player/HUD/route/gateway behind
  its flag + pin the wired path). (a) is safe — flags default off,
  flag-off behaviour pinned, no money/gore risk — and keeps cadence;
  (b) is the honest route to a playable slice. My call: (a) for
  landing, then integration tickets as the next queue, sequenced by
  slice value (combat/quest/store/HUD first), not by batch order.
- **Before merging C#-heavy batches:** one runner/EditMode session.
  Compile breaks, if any, should be fixed on the batch branch, not
  discovered on main.
- Fix the 92 stale status hashes when the ledger is next touched
  (regenerate from subject mapping).

Bottom line for Ramaj: it was fast because from B6 it was templated
module production, not because corners were hidden. The counts, tests,
patches, flags, money and honesty labels all check out. What you own
now is a verified, pinned, flag-off logic library for nearly every
Concordia system plus a genuinely wired save/store/reconnect core —
and an integration queue that the "270/270 done" headline conceals.
Editor 56, runner proof, and Q-decisions remain exactly where the
builder said they were.
