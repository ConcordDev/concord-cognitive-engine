# Concord Code: progress checklist

Plan: `PLAN-CONCORD-CODE.md` on `docs/concord-code-plan`, with `DUTCH-ANSWERS-2026-11-13.md` overriding it.
Owner: Claude (cloud agent). Every PR is cut from `origin/main` and opened as a draft. Per the desk's order I mark them ready: #2722 alone, then #2712 alone, then the library batch, then the UI PRs. Nothing merges or deploys until Dutch or the deploy desk ships it.

Status key: **merged** = the PR is on main · **done** = the work is complete and needs no PR (or is already on main) · **PR open** = a draft is waiting on the desk · **ready for review** = marked ready for the desk to ship · **not started** · **skipped** = out of scope by ruling · **blocked** = needs a human or another PR first.

**State (2026-12-03, 17:00 UTC). Main is `01cb105e2`.**
- **Merged and on main:**
  - migration 523;
  - every library PR;
  - the isolated runner (#2722);
  - #2745 (CC-PL-09), #2746 (CC-PL-15), #2747 (CC-PL-14), #2749 (Live Share op consumer), #2751 (seed SEC-export check);
  - the UI PRs #2735–#2738;
  - the wiring PR #2748, the Live Share relay removal #2750, the lane pump hook #2752;
  - #2753 (CC-MEM-04 seed store).
- **Open and ready**, all cut from `01cb105e2`, every new behaviour behind flags that stay off:
  1. **#2756**, migration 524 (released patch hash). **Ships alone.** Ship it first, so a release records the hash that apply and receipts check.
  2. **#2758**, the batch suite on the member's device (CC-RV-02 browser half). No `server.js`, no migration.
  3. **#2757**, load the signed-off seed at boot. **Ships alone** (`server.js`). Any slot, but not with #2756.

  The three merge cleanly against each other in any pair.
- **Gate on main, already red before these PRs:** `check-doc-claims-all --ci` fails on CLAUDE.md's migration count (it says 471; the command returns 517, and 518 after #2756). Handed back below.

Skipped by ruling: M7 packs and royalties (money is off per the Dec 2 ruling), and the cancelled gVisor / Firecracker / runsc / Linux-VM tickets (Dutch Q1).

## M0: preconditions
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PRE-01 | done | n/a | The cockpit core (`server/lib/cockpit/*`, migration 501) is already on main. |
| CC-PRE-02 | **merged** | #2708 | The 32-step scenario was silently cancelled on main (an unref'd wait). Test-only fix. |
| CC-PRE-03 | **merged** | #2711 | Client-event-contract gate green (board ternary emit split). Event-consumers stays red at 76.4% < 77%: 8 `liveshare:*` emits lost their UI in the Proof rebuild, 2 are `kingdom:*` (Concordia, not touched). Needs a product call on Live Share; the floor was not lowered. Dutch chose removal: #2750 takes the gate to 78.9%. |
| CC-PRE-04 | blocked | | HUMAN-Dutch desk run on a real 2B. |
| CC-PRE-05 | blocked | | HUMAN-Dutch live re-verify (walker). |
| CC-PRE-06 | blocked | | CKPT-19 is on main (`lib/cockpit/agents-run.js`). Live re-verify is HUMAN. |
| CC-PRE-07 | blocked | | App Maker S1–S5 are FPV on main per the ledger. Live re-verify is HUMAN. |
| CC-PRE-08 | done | n/a | Already fixed on main (no marketplace links). FPV. |
| CC-PRE-09 | done | n/a | Already on main (SB-20/21: single transaction, fee from `fees.js`). |

## M1 / M2: ledger, planner, tiers, lanes
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PL-01 | **merged** | #2712 | **MIGRATION 523, ship alone.** Re-checked 2026-12-03: main 521, #2710 holds 522, no other open PR at 523. Rebased on main. Next free: 524. |
| CC-PL-02 | **merged** | #2713 | Ledger store + flags + fix-list JSONL round trip (200-line real fixture). Tests run against 523 when present, else identical fallback DDL. |
| CC-PL-03 | **merged** | #2705 | Planner library, `CONCORD_CODE_PLANNER` off by default. Mock model only. |
| CC-PL-04 | **merged** | #2714 | Premise re-check. |
| CC-PL-05 | **merged** | #2714 | Root-cause grouping. |
| CC-PL-06 | **merged** | #2715 | Tier classifier, 20 table fixtures; security never below STRONG. |
| CC-PL-07 | **merged** | #2716 | Menus + path deny, enforced via `deps.tierGate` in the cockpit executor; `code_ticket` without a gate fails closed. Deny list written from the plan text (the haiku-lane file is not in the repo). |
| CC-PL-08 | **merged** | #2715 | Escalation fold over ledger events. |
| CC-PL-09 | **merged** | #2745 | Lane runtime + pump hooks (flags PIPELINE+LANES, off). One code_ticket run per ticket, held batches, device-suite settle. Also fixes main: claim_failed attempts lost on refold; ledger rejected `failure`. Mock model only. Boot wiring in the server.js PR. |
| CC-PL-09 hook | **ready for review, ships alone (server.js), after #2750** | #2752 | `concordCodePumpHooks()` passes the lane hook to `startCockpitPump`, loaded so a failure cannot stop the pump. With PIPELINE + LANES off (the default) it does nothing. The real `pumpOnce` with both on claims a ticket and starts one `code_ticket` run. A real boot created a run, but no model ran, so what the run does next was not observed. |
| CC-PL-10 | **merged** | #2717 | Claims lease, 120 s TTL, loud `claim_failed`, attempts+1. Needs #2712 live. Pump hook goes in CC-PL-09. |
| CC-PL-11 | **merged** | #2718 | Tier run budgets (engine pauses, never fails), 2/1/1 pool, soft daily tokens, `budgetView`. |

## M3: honest gates and surface
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PL-12 | **merged** | #2719 | Pin + in-process TS typecheck + fixed AST lint (no eslint loaded; spy pin). Never EXECUTED. |
| CC-PL-13 | **merged** | #2720 | Optional `cc_batches` store behind code-push-governance; atomic approve claim. Boot wiring goes in the server.js PR. |
| CC-PL-14 | **merged**; hash gap closed in **#2756 (ready, ships alone)** | #2747, #2756 | Ready batch → member's own code-lens project, all-or-nothing; partial = ok:false with applied/skipped/failed. Patch must hash to the one that passed. Never sets VERIFIED. Flag PIPELINE, off. #2756 adds migration 524 (`cc_batches.released_edits_hash`, `released_diff_hash`, `released_at`; additive, idempotent). Release now records the edits hash; apply refuses `no_released_hash` / `patch_mismatch`, and an optional change receipt must match both the diff hash and the signed `editsHash` (`receipt_mismatch`). A test fails without the migration. |
| CC-PL-15 | **merged** | #2746 | Planner sources: code-quality, OSV, repos code scan, PR review comments, dx-review → tickets; every drop listed with a reason. App Maker excluded (its findings name screens, not files). |
| Wiring | **merged** | #2748 | Routes: status, runner-policy, device job + redeem, receipt, receipt verify. Proposal store attached at boot with PIPELINE on. Real-server smoke + Playwright happy path (hand-built device report: proves wiring, not execution). Receipts need a signing key configured. The lane pump hook is #2752. |
| CC-UI-01 | **merged** | #2735 | Import moved off #2723's line: merges cleanly with #2723 either order. "Not connected" only for 404/unreachable; with #2748's routes a server with the flag off reads "Turned off." with its reason. |
| CC-UI-02 | **merged** | #2738 | Composer: dropped tickets show their reason; Start disabled until ≥ 1. Not mounted. |
| CC-UI-03 | **merged** | #2736 | Ticket board from a fixture event stream. Not mounted. |
| CC-UI-04 | **merged** | #2738 | Lanes: `claim_failed` → red "worker stopped; re-queued". No timers. Not mounted. |
| CC-UI-05 | **merged** | #2736 | Label from the server field only; no receipt → "Not executed"; server EXECUTED never shown as executed. Diff reuse not built. |
| CC-UI-06 | **merged** | #2736 | Release disabled until every ticket is FPV/VERIFIED. Governed push waits on CC-PL-13. |

## M4 / M5 under Dutch's overlay (in-browser runner, DEVICE_EXECUTED)
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-SBX-01 | **merged** | #2721 | Browser threat model. **Finding F-1/F-1b (live on main):** the current Proof JS and Python workers can call `/api/*` with the member's cookie (`globalThis.fetch`, `js.fetch`). Fix is #2722 (flag off by default; recommend on). |
| CC-SBX-02 | **merged** | #2726 | Blob store re-hashed on read; one-time owner-bound job token (hash only kept); credential guard on payloads. Job store in-memory (durable needs a migration). |
| CC-SBX-03/04 | **merged** | #2722 | **Ship alone (middleware/CSP).** Rebased on main `e4df6bc62`. Playwright E2E `tests/e2e/code-runner-isolation.spec.ts` (Proof UI, JS + Python; fetch/XHR/WS/js.fetch/pyfetch to `/api/*`): **fails on main and with the flag off, passes with it on**, run locally in Chromium 158. It is skipped in CI unless `CONCORD_E2E_ISOLATED_RUNNER=1`. Proof's run records now say `DEVICE_EXECUTED`; the server does not store them yet. The desk still does the live check. Sandboxed `null`-origin frame + blob worker, own CSP, nonce-stamped output, fresh worker per run. Behind `NEXT_PUBLIC_CONCORD_CODE_ISOLATED_RUNNER`. Chromium only. Under the nginx (Docker) topology its extra CSP would refuse the blob worker; bare metal has no nginx. |
| CC-SBX-05 | **merged** | #2723 | `deviceRunSupport()`: Go/Rust/JDK/C/C++/C#/Swift labelled "not on device" (native toolchain). JS/TS/Python unchanged. |
| CC-SBX-06/07 | **merged** | #2727 | Dependency policy with the Pyodide stdlib list **measured** (253 importable / 47 not); vendored package sets empty in v1. Per-user verified IndexedDB cache (checked in real Chromium). |
| CC-SBX-08 | **merged** | #2718 | Device usage recorded, clamped, no cap, $0 host. |
| CC-SBX-09 | **merged** | #2722 | `scripts/redteam-isolated-runner.mjs`, 15/15 in Chromium 158 with a cookie-recording control. Firefox/Safari not run. |
| CC-SBX-10 | **merged** | #2724 | `checkDeviceResult`: only exact DEVICE_EXECUTED from `runner: browser` with the server's patch hash; client `EXECUTED` refused. |
| CC-SBX-11 | **merged** | #2725 | `CONCORD_CODE_DEVICE_RUNNER_DISABLED`; one `audit_log` row per run, code SHA only (inputs carrying code refused). Route goes in the server.js PR. |
| CC-SBX-12 | **merged** | #2721 | Browser-support matrix. Chromium verified (headless 158); Firefox / Safari unverified. |
| CC-RV-01 | **merged** | #2704 | In-browser pin protocol. |
| CC-RV-02 | **merged**; browser half **#2758 (ready)** | #2739, #2758 | Server judge only: DEVICE_EXECUTED for this batch + patch hash, else held; failed or empty suite → OPEN + `kickback: suite_failed`. #2758: `suite-job` / `suite-report` routes (PIPELINE + RUNNER, off) and `deviceSuite.ts`. The browser runs the server's copy of the files and reports DEVICE_EXECUTED with the hash the server issued; the judge decides. A real boot with a hand-built report took a batch from held to ready. Not yet run end-to-end in a real browser, and no UI button: the server keeps no batch patch, so the caller supplies the edits. |
| CC-RV-03 | **merged** | #2728 | `test-id` and `cli` on device; `http`/`playwright`/`dom` deferred → NEEDS_HUMAN; no regex expectations; `applyStatus` only FPV→VERIFIED. |
| CC-RV-04 | **merged** | #2724 | Signed change receipt (patch hash + gate + device result + step receipts); `serverStatement` says Concord did not run it. |

## M6: memory
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-MEM-01 | **merged** | #2706 | Offline seed extractor (unscrubbed, not loaded). |
| CC-MEM-02 | **merged** | #2729 | Two-pass scrub. **Run on the real seed (2,321 records):** the first run failed on 320 slug false positives (fixed); an independent scan found worker names and the owner's name (fixed). The gate now passes. `docs/concord-code/SEED-REVIEW.md` (on #2729): fresh 50, **0 leak / 2 suspect / 48 clean**. **HUMAN-Dutch: final OK.** |
| CC-MEM-03 | **merged** | #2706 | `codeFailureSignature`. |
| CC-MEM-04 | **merged**; boot load **#2757 (ready, ships alone)** | #2753, #2757 | Seed store, flag `CONCORD_CODE_MEMORY_SEED` (off). Writes the scrubbed seed only into `cc_patterns` as read-only `__CONCORD__` rows. **Never a DTU**, so it never reaches the lens-mirror path; pinned by recording every SQL write and checking empty DTU/lensArtifacts state. The sign-off Dutch gave (2026-12-03, on the 50-record sample) is bound to the scrubbed file's sha256 `af066cda…c1d8`; any other file is refused, as is any header that fails the scrub gate. The offline CLI re-runs pass 2 first. A local run against the real file (throwaway DB) wrote 2,321 rows and created no DTU. #2757 loads it at boot only with the flag on, the configured sha256 and signer matching the one registry entry (Dutch, `af066cda…c1d8`); anything else is `unknown_seed`, refused before the file is read. A real boot with the real file loaded 2,321 patterns and no DTU table held the seed id. Nothing reads the loaded memory yet. Only 1 record keeps a failure signature, so retrieval is almost all text-overlap. |
| CC-MEM-05 | **merged** | #2730 | Retrieval (≤ 8 evidence items, labelled text-overlap, not embeddings). Library only; packet wiring waits on #2713 flags. |
| CC-MEM-06 | **merged** | #2730 | Private learner: VERIFIED only, owner-scoped. |
| CC-MEM-07 | **merged** | #2730 | Isolation suite, 1,000 randomised queries (in-memory store). Pack pin skipped (M7 off). |
| CC-MEM-08 | **merged** | #2730 | Weights: reopen ×0.5, re-verify +0.25, cap 2, floor 0.05. |
| CC-MEM-09 | **merged** | #2731 | Kickback field + backfill (21 open kickbacks from in-repo records). Bridge format unverified; the bridge is not in the repo. |
| CC-MEM-10 | skipped | | Fleet-only tooling outside the repo (Zuko-owned). |
| CC-UI-07 | **merged** | #2737 | Seed vs private badges; word match labelled. Not mounted. |

## M7: packs (skipped, money off)
CC-PACK-01..06 and CC-UI-08: skipped.

## M8: metrics
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-MET-01 | **merged** | #2734 | `computeMetrics`; caller-supplied prices, null when unpriced; device minutes $0. |
| CC-MET-02 | **merged** | #2734 | Method + empty table, marked NOT RUN. The run is HUMAN-Dutch. |
| CC-UI-09 | **merged** | #2737 | Nulls render as a dash with the reason; device time "Not billed by Concord". Not mounted. |

## #2711 follow-up: the 9 silent `liveshare:*` events

- `liveshare:op`: a real push from `code.liveshare-edit`. **#2749** makes Proof's Shared session consume it, and it now carries only `{code, seq}`. It used to carry full file content to a room that any signed-in socket with the code can join. Gate: 76.8%.
- The 8 others are `debug:breakpoint-set`, `debug:breakpoint-cleared`, `debug:current-line`, `debug:state`, `debug:state-snapshot`, `terminal:input`, `terminal:output` and `terminal:resize`. All come from the relay in `code-liveshare-bus.js`, and no client has sent or read them since the Proof rebuild.
  - **Dutch chose removal (2026-12-03).** **#2750** (ready, ships alone after #2748) retires the relay. A real gate run gives **78.9% (228/289), exit 0**; main is at 76.8%. My earlier 78.5% estimate predates #2749. The floor is not lowered.
  - A shared terminal or debugger in Proof is **not** being built (Dutch's call).
- **Handed back:** `room:join` lets any signed-in socket join `code:liveshare:<code>`, and codes come from `Math.random`. That needs its own fix (a participant check on join, and crypto-random codes).

## Found along the way (not mine to fix in these PRs; handed back)
- `check-doc-claims-all --ci` is red on main: CLAUDE.md says 471 migrations, the command returns 517 (518 with #2756). A doc refresh in its own PR fixes it.
- `tsc --noEmit` on main has one error: `concord-frontend/components/supplychain/SupplyChainPlanner.tsx:722` (TS2345). Seen on the #2722 branch, which does not touch it. Needs its own PR.
