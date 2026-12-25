# Concordia Batch 1 handoff — Save chain + compile loop (M0 core)

For Claude to land as one batch PR. Ramaj merges. Built local-held
2026-12-24 evening ET under Ramaj's after-notice go-ahead for
`~/workspace/concordia-b1/wt`. **No push, PR, merge, or deploy has
happened.** Money off throughout; no live DB touched; TEST data only,
labelled.

## Base / head

- Base main, verified by `git ls-remote` at start and again at end
  (unmoved, no rebase needed):
  `db4f5c99219c890f6ebe120e366dcd2135d6fd89`
- Head: `0386508b8bbe7b6b8758ad606337fd3e44a1e515`
- Branch (local only): `local/concordia-b1-held-20261224`
- 18 commits = 17 tickets, one commit each, + 1 named pin repair.
- Diff: 54 files, +2630/−55, zero deletions of existing files, zero
  binary/LFS/secrets/Mixamo raw.
- Archive patch: `~/workspace/concordia-b1/concordia-batch1.patch`
  (`git format-patch base..head`, 203,776 bytes). Apply on current
  main; if main has moved into touched files, cherry-pick the 18
  commits and preserve main's newer work — never snapshot-revert.
- Full per-ticket log: `~/workspace/concordia-b1/BATCH1-LOG.md`.
  Status copy: `~/workspace/concordia-b1/BATCHES-status.csv`
  (audit originals untouched).

## Proof, honestly split

Headless-proven on this VM (exact counts, final run):

- Concordia script suite `scripts/concordia/*.test.mjs` excluding
  `freeze.test.mjs` (its legacy path is outside the sparse checkout —
  named sparse artifact): **49/49**, run twice at checkpoint 3 and
  again at final.
- Server tests touched by the batch: **32/32** (asset-rail,
  concordia-player-state, concordia-roundtrip-diff, npc-attack-ws,
  unity-ci-workflow, unity-hello-flags, world-reputation).
- P0-26 headless integration (TEST, in-memory DB, real
  player-state/currency/reputation libs): before/after diff empty,
  exit 0; drifted copy exit 1 naming position + inventory + crafted.
  Quest ids were fixture there (quest tables unseeded) — named.
- Real `ASSET_MANIFEST.json` validates: 25,823 rows (12,155
  tradeable, 675 in-game-only, 12,993 blocked-pending).

Proof-blocked, one line each (no Unity/dotnet/csc/Mono on the VM):

- Every C# compile / EditMode / PlayMode green claim:
  **proof-blocked-runner**. Structural pins + brace checks are not
  compilation proof. New EditMode tests added across the batch
  (flags, persistence 12→16, Autosave 5, ServerFirstRestore 3,
  PlayerStateSync 3, ack tests) have never executed.
- P0-18/P0-09 CI actually running green: proof-blocked-runner
  (workflow is manual-dispatch, self-hosted `concordia-build` only).
- P0-24 frame budget (no frame > 2× median): proof-blocked-editor;
  step durations + over-budget count are recorded as data.
- P0-26 two-process CI round-trip: proof-blocked-runner; PlayMode
  harness does in-process relaunch and says so.
- P0-04 durable asset store: proof-blocked-decision (Q2 store home
  undecided; rail is store-agnostic, no account/spend created).

## Per-ticket commits

| Ticket | Commit | Result | Proof / remainder |
|---|---|---|---|
| P0-27 guards | `e08a5aad9b` | done-headless | pins 13/16→16/16; live guard disk/lock PASS, LeanPlay UNVERIFIED (no still record), protected HELD |
| P0-20 flags | `8de5f074d3` | done-headless | server pins 0/3→3/3 incl. real gateway hello; C# proof-blocked-runner |
| P0-08 ledger | `3cc2fb92a9` | done-headless | pins 5/8→8/8, 24/24 with guards; ledger used live for this batch; ledger-home Q16 undecided, env seam stands |
| P0-04 asset rail | `2e4c3eb41b` | done-headless | pins 6/7→7/7, pull reproduces 100% SHA-256; durable store proof-blocked-decision (Q2) |
| P0-18 Unity CI | `9a74b14f87` | done-headless | workflow pins 8/9→9/9, YAML parses; live run proof-blocked-runner |
| P0-09 L1 `.Aura` | `8236811b96` + repair `3d41457a06` | done-headless | L1 pin 4/4; repair: pin compiled quest_audit.py in-memory after checkpoint catch (`__pycache__` self-poisoning), suite 49/49 twice |
| P0-10 L2 tests | `71740b49d1` | done-headless | 19 files, 113 `[Test]` + 19 `[TestCase]` + 4 `[UnityTest]` = 136 expanded counted; green proof-blocked-runner |
| P0-11 L3 | `0688cf74bb` | done-headless | found+fixed real compile break: `ConcordiaFlags.Get` missing; L1+L2+L3 pins 10/10 |
| P0-19 CI gates | `50de641ae6` | done-headless | `docs/concordia/CI_GATES.md` records branch-protection conflict UNRESOLVED (doc vs GB-1556 founder ruling); no GitHub setting changed; merge-blocking NOT claimed; pins 17/17 |
| P0-14 combat | `0813ac5d1c` | partial-headless | `npc:attack` WS both ends (client method + gateway case were both missing = compile break + dead path); ack recorded verbatim, NOT applied; `ConcordiaPlayer` divergence proof-blocked-decision; flag off |
| P0-15 net/hub | `47cb86dce1` | partial-headless | residents/conversation/aerial wired; `cf.net.livingHub` default ON both sides as kill-switch (slice had landed live ungated; default-off would regress); HubResidents variant proof-blocked-decision; pins L7 4/4, server 5/5 |
| P0-21 strip save | `97e94bf983` | done-headless | `cf.save.serverFirst` default OFF = legacy unchanged; ON strips quests/skills/kit/npcs/factionStandings at capture, envelope `saveAuthority` + omitted list, restore never applies them from local file; persist pin 2/2 |
| P0-24 staged restore | `a319c25f0a` | done-headless | `StagedRestore` one subsystem/step, durations + 2×-median count; local-only under server-first, legacy full set flag-off; persist pin 3/3 |
| P0-25 autosave | `27caf054eb` | partial-headless | `cf.save.autosave` default OFF; quest-step/travel/5-min/quit triggers + log line + HUD indicator, static under reduced motion; tick/quit/HUD wired; quest-step call site waits on Batch 6 client quest spine — named |
| P0-22 server-first restore | `b1083f107c` | done-headless | re-fetch wallet/kit/quests/standing from verified endpoints, per-section ok/reason, offline `{ok:false,reason:"no_gateway"}` touches nothing; **found+fixed `getWorldReputation` swapped bind params** (reputation always neutral; pin 1/2→2/2); per-faction book untouched until server sends per-faction rows — named |
| P0-23 player state | `23f81c8922` | done-headless | `server/lib/concordia-player-state.js` + `player:state` WS; `FF_PLAYER_STATE` / `cf.save.playerState` default OFF = `flag_off` storing nothing; validated anchor, corrupt/missing row → `state:null` + `fallback:"canon_spawn"`; server 5/5 + hello-flags 3/3 |
| P0-26 round-trip | `0386508b8b` | done-headless | `server/scripts/concordia-roundtrip-diff.mjs` judge 3/3 + headless TEST integration above; PlayMode `SaveRoundTripProof` online + offline variants; two-process CI proof-blocked-runner |

## Flags shipped (all default OFF except the P0-15 kill-switch)

- `cf.combat.serverAuthority` off · `cf.net.livingHub` **on**
  (kill-switch, justified above) · `cf.save.serverFirst` off ·
  `cf.save.autosave` off · `cf.save.playerState` off
  (server env `FF_PLAYER_STATE`).
- Server operator override via `CONCORDIA_FF_*` env
  (`1/true/on` / `0/false/off`, invalid ignored), advertised in the
  Unity hello; server value wins over local.

## Decisions still Ramaj's (built around, none decided, none blocking)

1. P0-19 branch protection: record conflict unresolved — merge-
   blocking is not claimed until he settles doc vs GB-1556.
2. P0-14 `ConcordiaPlayer` divergence: server ack recorded, not
   applied. Applying it needs his call on mutation direction.
3. HubResidents backup variant: in-tree variant wired.
4. Q2 asset-store home; Q16 ledger home (env seams stand).

## Editor/runner steps owed (Ramaj's seat / runner, one line each)

- Run EditMode suite on a Unity runner; fix any compile breaks the
  structural pins could not see (two were found headless already).
- Run PlayMode `SaveRoundTripProof` against a test server with
  `FF_PLAYER_STATE=1` + save flags on; feed snapshots to the diff
  script via the CI P0-26 step (`CONCORDIA_ROUNDTRIP_BASE`).
- Dispatch Unity CI once on the self-hosted runner to prove the
  workflow end to end.
- P0-24 frame-timing check during staged restore in Play.

## Batch 2 readiness

Batch 2 (15 tickets: P0-02/03/05/06/07/13/17, CI-01/17/03/04,
SY-C19, MU-M01/06/04) is sequenced and unblocked headless except
its named gates (Q1/Q5/Q6, money boundary — CC record-only,
L9/L10/L11 + HubResidents land-or-drop are Ramaj calls). Nothing in
Batch 1 blocks starting it; landing Batch 1 first is cleaner since
Batch 2 touches reconnect/session code near the gateway cases added
here. Awaiting Ramaj's word — Batch 1 authorization does not imply
Batch 2.
