# Concordia Batch 2 handoff — M0 remainders + slice store/reconnect

For Claude to land after Batch 1. Ramaj merges. Built local-held
2026-12-24 evening ET under Ramaj's continuous-batches authorization.
**No push, PR, merge, or deploy has happened.** Money off; CC
record-only; no live DB touched; TEST data labelled; no raw Mixamo.

## Base / head

- Base main: `db4f5c99219c890f6ebe120e366dcd2135d6fd89`
  (ls-remote verified at Batch-2 start and end; unmoved).
- Batch 1 head (stack point): `0386508b8bbe7b6b8758ad606337fd3e44a1e515`
- Batch 2 head: `83fc065c7191160b364d19844fa9340a63807611`
- Branch (local only): `local/concordia-b1-held-20261224`
- 15 commits, one per ticket; 55 files, +4142/−8 vs B1 head; zero
  binary/LFS/secrets/raw-asset files, zero deletions of existing files.
- Archive patch: `~/workspace/concordia-b1/concordia-batch2.patch`
  (`git format-patch 0386508b8b..83fc065c71`, 222,072 bytes). Apply on
  top of Batch 1; if main moved into touched files, cherry-pick and
  preserve main's newer work — never snapshot-revert.
- Full log: `~/workspace/concordia-b1/BATCH2-LOG.md`.

## Proof, honestly split

Headless-proven: script suite 73/73 (excl. freeze sparse artifact);
server suites touched 145/145; Mixamo clips 110/68,148,336 B and
characters 108/3,836,034,400 B hashed from the operator sets and
pinned; catalog 25,823 rows validated; vendor 402 + Sparks debit,
storefront record-only intent (moneyMoved 0, no licence/ledger rows),
dummy ack 10/10, resume dedupe, single-stream refusal — all against
real gateway/routes with TEST clients/db.

Proof-blocked, one line each:
- Every C# compile/EditMode/PlayMode green claim: proof-blocked-runner
  (new EditMode: LocomotionPolish, KernelDummyRoundTrip, ConnectionHud).
- Locomotion feel + LocomotionPolish.Apply wiring: proof-blocked-editor.
- P0-01 off-Mac build copy hash: proof-blocked-runner (Mac seat).
- P0-12 HUD visual closure: proof-blocked-editor.
- Asset store home Q2 (clips/characters raw bytes): proof-blocked-decision.
- L9/L10/L11 + HubResidents land-or-drop: Ramaj calls, isolated in
  docs/concordia/BACKUP_DELTA_CLASSIFICATION.md, none landed/decided.
- Q5 balance migration / Q6 mixed-provenance surfaces: labelled
  remainder in docs/concordia/CURRENCY_MAP.md; no migration done.
- godot-gateway-integration.test.js 43 failures are pre-existing
  (identical on B1-head files, byte-copy control) — not B2's, named.

## Per-ticket commits

P0-02 d0dbbb1fdf · P0-03 3fcc319b69 · P0-05 eda4d7f408 ·
P0-06 af59e39da8 · P0-07 6d585bd284 · P0-13 fd9ca58e3f ·
P0-17 4a62600a09 · CI-01 c7a538f91d · CI-17 4503d4a1d8 ·
CI-03 f8087c6673 · CI-04 d5b6a4b6ce · SY-C19 67a65cca37 ·
MU-M01 17ef7b5f96 · MU-06 1ca9521ec8 · MU-04 83fc065c71.
Files/proof/gates per ticket: BATCH2-LOG.md table.

## Flags shipped (default OFF except pre-existing defaults, named)

New, all default OFF both sides (C# registry + hello, CONCORDIA_FF_*
env override): cf.econ.vendors, cf.econ.stores, cf.mmo.hud,
cf.mmo.resume, cf.mmo.singleStream. Pre-existing defaults NOT flipped:
cf.anim.locomotionPolish true, cf.net.livingHub true (kill-switches).
FF_ASSET_LICENSE_GATE stays default off (CI-17 enforcement arms with it).

## Slice step states (exact)

- **spawn**: server anchor (B1 P0-23) + resume stateFetch [player:state];
  in-editor spawn proof owed (proof-blocked-editor).
- **move**: single-stream enforcement proven server-side TEST clients;
  client guard structural only.
- **fight**: dummy round trip server ack 10/10 proven; client tracker/
  loop structural + EditMode unrun; ack applied nowhere (P0-14 call).
- **quest**: shortcut named — quest-step autosave call site still waits
  on the Batch-6 client quest spine (B1 P0-25 remainder); no quest
  surface claimed in B2.
- **buy**: vendor Sparks buy proven TEST (402 + debit); storefront buy
  record-only proven TEST (intent + labelled estimate, moneyMoved 0).
- **save**: B1 save chain unchanged by B2; resume re-fetches server
  state instead of trusting local.
- **reconnect**: resume token/rooms/dedupe/idempotence proven TEST
  clients; sessions in-memory per gateway process (restart = fresh
  session, honest resumed:false).

## Batch 3 readiness

Batch 3 (M1 foundation) is unblocked headless on this stack. Landing
order matters: B1 then B2 (B2 touches gateway/hello/flags B1 added).
Open Ramaj calls carried, none blocking B3 headless work: L9/L10/L11/
HubResidents, Q2 store, Q5/Q6 remainders, P0-14 ack application,
money-on (storefront settlement), locomotion Apply wiring/feel.
