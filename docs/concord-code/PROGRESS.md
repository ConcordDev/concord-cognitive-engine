# Concord Code: progress checklist

Plan: `PLAN-CONCORD-CODE.md` on `docs/concord-code-plan`, with `DUTCH-ANSWERS-2026-11-13.md` overriding it.
Owner: Claude (cloud agent). Every PR is a **draft**, cut from `origin/main`, and nothing merges or deploys until Dutch or the deploy desk ships it.

Status key: **done** = the work is complete and needs no PR (or is already on main) · **PR open** = a draft is waiting on the desk · **not started** · **skipped** = out of scope by ruling · **blocked** = needs a human or another PR first.

Skipped by ruling: M7 packs and royalties (money is off per the Dec 2 ruling), and the cancelled gVisor / Firecracker / runsc / Linux-VM tickets (Dutch Q1).

## M0: preconditions
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PRE-01 | done | n/a | The cockpit core (`server/lib/cockpit/*`, migration 501) is already on main. |
| CC-PRE-02 | PR open | #2708 | The 32-step scenario was silently cancelled on main (an unref'd wait). Test-only fix. |
| CC-PRE-03 | not started | | Dead-emit CI red: check whether it is still red on main. |
| CC-PRE-04 | blocked | | HUMAN-Dutch desk run on a real 2B. |
| CC-PRE-05 | blocked | | HUMAN-Dutch live re-verify (walker). |
| CC-PRE-06 | not started | | FIX-agents-010: check CKPT-19 on main. |
| CC-PRE-07 | not started | | FIX-app-maker-001. |
| CC-PRE-08 | not started | | FIX-dx-platform-011: relabel as "coming soon" (Q6). |
| CC-PRE-09 | not started | | skill-marketplace atomicity. Touches money, so it gets its own PR, and fee numbers are not changed. |

## M1 / M2: ledger, planner, tiers, lanes
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PL-01 | not started | | Migration `cc_*`. Next free number at last check: **522** (main 520, #2646 holds 521). |
| CC-PL-02 | not started | | Ledger store + fix-list JSONL round trip. |
| CC-PL-03 | PR open | #2705 | Planner library, `CONCORD_CODE_PLANNER` off by default. Mock model only. |
| CC-PL-04 | not started | | Premise re-check. |
| CC-PL-05 | not started | | Root-cause grouping. |
| CC-PL-06 | not started | | Tier classifier. |
| CC-PL-07 | not started | | TIER_POLICY. |
| CC-PL-08 | not started | | Escalation. |
| CC-PL-09 | not started | | Lane runtime, surface `code_ticket`. |
| CC-PL-10 | not started | | Claims, heartbeat, die loudly. |
| CC-PL-11 | not started | | Budgets (soft device limits, per Q2). |

## M3: honest gates and surface
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-PL-12 | not started | | TYPECHECKED / NOT EXECUTED gate. |
| CC-PL-13 | not started | | Durable push proposals. |
| CC-PL-14 | not started | | Concord-project apply. |
| CC-PL-15 | not started | | Planner sources. |
| CC-UI-01..06 | not started | | Fix pipeline in Proof. |

## M4 / M5 under Dutch's overlay (in-browser runner, DEVICE_EXECUTED)
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-SBX-01 | not started | | Browser threat model doc. |
| CC-SBX-02 | not started | | Job to browser, content-addressed blob, no tokens. |
| CC-SBX-03/04 | not started | | In-UI instance (Worker + Pyodide). |
| CC-SBX-05 | not started | | WASM runtimes only; Go/Rust/JDK "not on device". |
| CC-SBX-06/07 | not started | | Vendored deps, per-user IndexedDB/OPFS cache. |
| CC-SBX-08 | not started | | Device usage accounting, no cap. |
| CC-SBX-09 | not started | | Browser red-team suite. |
| CC-SBX-10 | not started | | DEVICE_EXECUTED label, never EXECUTED. |
| CC-SBX-11 | not started | | Kill switch + audit line. |
| CC-SBX-12 | not started | | Rewritten as a browser-support matrix. |
| CC-RV-01 | PR open | #2704 | In-browser pin protocol. |
| CC-RV-02 | not started | | Batch suite in the browser. |
| CC-RV-03 | not started | | Recipes; Playwright deferred (overlay). |
| CC-RV-04 | not started | | Change receipt, device label. |

## M6: memory
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-MEM-01 | PR open | #2706 | Offline seed extractor (unscrubbed, not loaded). |
| CC-MEM-02 | not started | | Scrub. Hard gate plus Dutch's sample sign-off. |
| CC-MEM-03 | PR open | #2706 | `codeFailureSignature`. |
| CC-MEM-04..09 | not started | | |
| CC-MEM-10 | skipped | | Fleet-only tooling outside the repo (Zuko-owned). |
| CC-UI-07 | not started | | |

## M7: packs (skipped, money off)
CC-PACK-01..06 and CC-UI-08: skipped.

## M8: metrics
| Ticket | Status | PR | Note |
|---|---|---|---|
| CC-MET-01 | not started | | |
| CC-MET-02 | not started | | Benchmark doc. The real run is HUMAN-Dutch. |
| CC-UI-09 | not started | | |
