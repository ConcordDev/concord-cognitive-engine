# Concordia headless archive — 2026-12-24

Archive package for Claude to split and land in cadence. Prepared locally
2026-12-24; nothing in this package has been pushed, PR'd, merged, or
deployed by its preparer. Intended archive branch:
`concordia/all-headless-archive-20261224` (placeholder until Ramaj approves
the push), tree root `archive/concordia-20261224/`.

## What this is

The complete Concordia headless stack: 270 headless tickets built in
16 batches, then an integration pass (phases 0–6) wiring the module library
into server consumer + Unity client paths, then Passes 2–6 closing
independent re-audit defects (client adoption, consumer reachability,
convention-sweep honesty, pin hardening, combat identity). Six independent
audits are in `audits/` (DOUBLE-CHECK, RE-AUDIT 1–6). RE-AUDIT-6 verdict:
**TOP-NOTCH HEADLESS — land flag-off in cadence. Stop the pass loop; no
Pass 7.** Two trivial named defects ride along (CP-08 count basis, amended
in the archive copies of the status/sweep records and labelled in-row;
reachability-pin try-return residual inside its named approximation limits).

- Stack head: `7a7e7313e1` (branch `local/concordia-b1-held-20261224`)
- Stack base (merge-base): `854033d3a8`
- Main at prep: `98227cb7df` (Travel #3391 merged after stack base;
  zero file overlap with stack, verified RE-AUDIT-6)
- Status: **95 done-headless / 174 partial-headless / 1 partial-blocked
  (CP-03) = 270** headless tickets; 56 editor-bound tickets untouched
  (Ramaj's editor seat).
- Done-headless convention: "done-headless" means the headless-provable
  acceptance core is met and evidenced per the convention sweep
  (`records/CONVENTION-SWEEP-PASS3.csv`); it is never acceptance proven
  live/playable. The 174 partials are banked module/data/pin work with
  runner/editor/online/measurement/content remainders named per row in
  `records/BATCHES-status.csv`.
- CP-08 basis (RE-AUDIT-6 amendment): 966 = 796 real HubKit rows
  classified by the classifier + 170 generated entries under other
  families per ASSET_RECONCILE.md; classifier scope is the 796 rows.

## Landing order (RE-AUDIT-6)

Rebase onto live main at landing (verify main live first; expect clean,
zero overlap at prep; rerun integration + scripts pins after rebase).
3–4 PRs open at a time; next range when one merges; **Ramaj merges**.
Patch stack order is batch1–16 → integration-phase0–6 → pass2–6; PR
grouping lands each integration phase with/after the batches it wires —
never apply an integration patch before its batches.

1. B1–B3 + integration Phase 0–1
2. **One runner/EditMode session here, before C#-heavy merges**
   (runner Ramaj chooses — CI/rented/local Unity; do not use Tailscale
   unless Ramaj directs it)
3. B4–B7 + integration Phase 2
4. B8–B9 + integration Phase 3
5. B10–B14 + integration Phase 4
6. B15–B16
7. Integration Phase 5–6 + Pass 2–6

`split-archive.sh` prints this order with every patch range (dry-run list
only; executes nothing). B1–B5 patch header hashes are pre-rebase
(B4/B6 rebases); verified in prep: each B1–B5 patch applies onto its
current-ancestry base and reproduces the current-ancestry head tree
exactly (write-tree identical), so apply patches directly or cherry-pick
the current-ancestry ranges in TABLE.json — no re-cut required; verify
tree after apply either way. All 28 patches forward apply-check OK at
recorded base and reverse apply-check OK at recorded head (scratch index).

Per PR: rebase to live main, rerun relevant pins/suites, state the PR
statement below, name unbuilt/remainder items, keep money off.

## PR statement (PASS6-HANDOFF verbatim basis, with RE-AUDIT-6 additions)

> Concordia headless stack, local held, flag-off cadence: 95 done-headless / 174 partial / 1 partial-blocked of 270 headless tickets (56 editor-bound untouched). Master flag cf.net.systemClient OFF; per-system flags OFF except locomotionPolish/livingHub legacy-true. Money off, Concord Coin record-only (ccMoved 0 guard), gore default off. GATE-6 not claimed. C# never compiled — EditMode/PlayMode proof-blocked- runner; editor shot/feel proof-blocked-editor. Price-0 free listings valid (named change riding CI-04). CI-17: marketplace licence gate FF_ASSET_LICENSE_GATE-armed default OFF = everything allowed until FF armed; spellbook tradeable-only unconditional only; arming FF is a Ramaj deployment decision. Server suite basis: concordia-* + unity-hello-flags + unity-gateway + godot-gateway sequential 233/234 (VolumeFog sparse ENOENT); godot-gateway-integration excluded, sparse boot fail. Main at pass end 98227cb7df (Travel #3391, zero stack overlap); stack base 854033d3a8, rebase at landing. Top-notch headless label pending final independent re-audit; headless-complete is not proven live/playable until runner + editor + flag enablement.

RE-AUDIT-6 additions to that statement: final independent re-audit is
complete — verdict TOP-NOTCH HEADLESS, stop loop, no Pass 7 (the
"pending final independent re-audit" clause above is superseded).
CP-08 basis: 966 = 796 + 170 as above. Done-headless = sweep convention,
never acceptance proven live.

## Boundaries — read before landing

- **C# never compiled.** Compile/EditMode/PlayMode proof-blocked-runner.
  One runner session after B1–B3 + Phase 0–1, before C#-heavy merges.
- **Editor 56 untouched** — scenes/prefabs/bakes/shot-feel/GATE sign-offs
  are Ramaj's seat. Panel/HUD placement and look also editor-side;
  code-only OnGUI shipped.
- **174 partial remainders** named per row (content authoring, substrates,
  online/measurement cores). GATE-6 not claimed.
- **Money off.** Concord Coin record-only (ccMoved 0 guard); buying/
  selling/payouts off; coin fee figures unresolved, Ramaj ruling owed.
  Price-0 free listings valid (named change riding CI-04).
- **Flags:** 230 JS/C# parity; master `cf.net.systemClient` OFF
  server-enforced; per-system OFF except locomotionPolish/livingHub
  legacy-true; gore default off. Flag enablement is Ramaj's decision.
- **CI-17 licence gate:** FF_ASSET_LICENSE_GATE-armed, default OFF =
  everything allowed until FF armed; spellbook tradeable-only
  unconditional only. Arming FF is Ramaj's deployment decision — **not
  armed** in this stack. Licence enforcement is not live by default.
- **P0-14 divergence undecided:** combat ack recorded, `applied:false`,
  never applied. Ramaj call.
- **Q-decisions** (store, licence, currency, animation source, gore
  default, WorldLaw, cloud streaming, signing, music, etc.) remain
  Ramaj's; named in status rows/handoffs. Decide none while landing.
- **Server suite basis:** concordia-* + unity-hello-flags + unity-gateway
  + godot-gateway sequential 233/234 (sole VolumeFog.shader sparse
  ENOENT); godot-gateway-integration excluded, sparse boot fail. Not an
  unqualified server suite. Integration pins 63/63; scripts 938/941
  (3 P0-29 freeze sparse fails).
- No raw Mixamo/assets in this package (manifests/docs references inside
  patches only); no secrets; no binary files. Mixamo raw never tradeable.

## Contents

- `patches/` — 28 patches: batch1–16, integration-phase0–6, pass2–6.
- `handoffs/` — batch handoffs+logs, integration final/log/phase1–5,
  pass2–6 handoffs (+pass3–6 logs). Missing by name: no
  INTEGRATION-PHASE0-HANDOFF or INTEGRATION-PHASE6-HANDOFF file exists
  (phase 6 covered by INTEGRATION-FINAL-HANDOFF; phase 0 in
  INTEGRATION-LOG/QUEUE-LOG), no PASS2-LOG file exists.
- `audits/` — DOUBLE-CHECK + RE-AUDIT 1–6.
- `records/` — QUEUE-LOG, BATCHES-status.csv and convention sweep
  csv/md, client adoption inventory. Status + sweep CSV archive copies
  carry the labelled CP-08 basis amendment in-row; every other file is
  a byte-identical copy of its source (see TABLE.json).
- `TABLE.json` / `TABLE.md` — every file: bytes, sha256, source,
  patch base/head ranges, verification result.
- `CLAUDE-HANDOFF-DRAFT.md` — copy-paste handoff text for Claude.
- `split-archive.sh` — dry-run landing-order list only.
