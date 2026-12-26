# Concordia Unity CI gates (P0-19)

The gate list of record for the Unity client. Source:
CONCORDIA_PLAN.md §2.4. The gates are enforced by the Unity CI
workflow (P0-18, `.github/workflows/unity-ci.yml`); this document
is what "the gate list matches §2.4" is checked against, and it
names the one step that is not code: turning the workflow's job
into a required status check is a repository setting (below).

## Gating — a failure blocks the merge

| Gate (§2.4) | Enforced by |
|---|---|
| Headless pins green (guard/ledger Node tests) | The workflow's headless-pins step, before the editor starts (batch-1 addition; guard exit 3 = unverified legs tolerated, exit 1 fails) |
| EditMode green | The workflow's EditMode step: the editor's exit code is 0 only when every EditMode test passes |
| PlayMode focused proofs green | The workflow's PlayMode step, same exit-code contract |
| WebGL build succeeds | The WebGL build step, plus its assertion that `index.html` exists in the staged build |
| Asset budget gate passes (PF-07) | `scripts/assets/budget.mjs` in the workflow's size-report step, once PF-07 lands (until then the step is visibly skipped by name — PF-07's own done-test is what makes this gate real) |
| Save round-trip diff empty (P0-26) | `server/scripts/concordia-roundtrip-diff.mjs --check` in the workflow, once the harness lands and `CONCORDIA_ROUNDTRIP_BASE` names a test server; until then the step is a named warning, not a pass |
| No new `[AuraVerify] … FAIL` in the PlayMode log | `scripts/gate-aura-verify.mjs`, run as a gating step on the PlayMode log; a FAIL line is "new" unless its exact text is recorded in `apps/concordia-living-world/unity-client/aura-verify-baseline.txt` under the baseline discipline below |

## Advisory — reported, never blocking

| Signal (§2.4) | Surfaced by |
|---|---|
| Desktop build | The desktop build step runs `continue-on-error` and writes its outcome to the job summary (amended into the workflow by P0-19, so the step's §2.4 advisory status is real: a desktop failure is visible in every run and blocks nothing) |
| Coverage delta | The AnimationCoverage report step (AN-05) writing into the job summary |

Promoting either advisory signal to gating is an amendment to
this document and the workflow in the same change — never a
silent edit to the workflow alone.

## Required check (the repository-setting half) — RECORD CONFLICT, UNRESOLVED

Two records disagree, and this document does not silently pick one:

- This document's original position: branch protection on `main`
  must require the check `Unity CI / Pull assets, test, build,
  publish` (workflow name / job display name); with that set, a red
  EditMode run blocks a PR — the P0-19 done-test; the gate system
  is not live until it is done.
- GB-1556 (founder, 2026-11-19, recorded in the B3 progress log):
  the branch-protection click was DROPPED entire, red-run-blocks
  was removed from P0-19's acceptance, and "the code half is the
  whole of P0-19; the click is owed by no one."

Status at batch-1 (2026-12-24): **unresolved owner call.** No
GitHub setting has been changed by this work. Until Ramaj settles
it, the honest claim is: gates are enforced inside the workflow
when it runs (manual dispatch); merge-blocking is NOT claimed.
Settling it is one line either way — set the required check, or
amend this section to GB-1556's position and strike the done-test.

## Baseline discipline (AuraVerify)

- The baseline ships empty. Every `[AuraVerify] … FAIL` line is
  new until recorded.
- Recording a line requires, in the same change: the exact line
  in `aura-verify-baseline.txt` and a reason + tracking ticket in
  an entry below.
- A recorded line is removed as soon as its failure is fixed.
- A FAIL line whose text varies between runs is a defect in the
  emitting check, not a baseline candidate: make the line stable
  at its source first.

### Recorded known failures

None.

## State

Authored with the P0-18 workflow (2026-11-18); batch-1 update
2026-12-24 (headless-pins + P0-26 rows, conflict record above).
The workflow is in tree and pin-tested (unity-ci-workflow 9/9,
gate-aura-verify 7/7 at batch-1). Live enforcement additionally
needs a runner taking the `concordia-build` label — proof-blocked-
runner, labelled, not gated on. The PF-07 row waits on PF-07; the
AuraVerify row is armed and passes trivially until a FAIL line
exists. Merge-blocking waits on the conflict above being settled.
