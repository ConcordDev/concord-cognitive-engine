# Dutch answers: Concord Code + ConKay / Sentinel
Recorded Friday, November 13, 2026, from Dutch's chat answers (about 4:49 PM ET, America/New_York). Binding for the plans.

This file is an overlay. **Opus's plan files were not edited.** Builders and later planner runs should apply these answers on top of `PLAN-CONCORD-CODE.md`, `PLAN-CONKAY-SENTINEL.md`, and `QUESTIONS-FOR-DUTCH.md`.

**Process rule for tonight:** the Concordia Opus planning run at **8:22 PM ET must finish `CONCORDIA_PLAN.md` (and `CONCORDIA_QUESTIONS.md`) and then stop. No coding afterward.** Opus and Claude are planners only in this window; they do not pre-code the product.

---

## Answers (Q1–Q8)

### Q1. Runner host — no paid server; in-browser per-user instance

Dutch, paraphrased: a paid test-runner server is not affordable yet. Make a new version instead: a WebGL / in-browser "instance server" that comes up in the user's own interface, not on a third-party host and not on Concord's server. WebGL already builds Concordia and games; it should be able to handle something like incident servers per user, locked only to that user's device.

**Apply as:** replace the dedicated Linux / gVisor runner host with a **per-user in-browser sandbox** (WASM / WebContainer-style, or an open equivalent) that boots in the Concord Code UI and runs on the user's device. No $40–$150/month VM. The existing founder WASM path (`server/lib/wasm-code-exec.js`) is the in-tree starting point, extended into the UI.

### Q2. Who gets execution at launch

Dutch: everyone, under the proposed model, because there is no blowback (no per-minute host cost).

**Apply as:** open to every member at launch. Drop the founder → beta allow-list → all staging as an access ration, and drop the 120 sandbox-minutes/user/month paid-cap default. A soft client-side limit to avoid melting a phone or tab is still fine. Feature flags may stay for quality, not for who is allowed to run tests.

### Q3. Merge a cockpit slice of #2356 first; also check other PRs

Dutch: yes, go for the slice, and check other open PRs for leftover work.

**Apply as:** CC-PRE-01 is a cockpit-only slice PR, not the whole 2,401-file sweep. A read-only sweep of the 100 open PRs, leftover work, and a concrete slice plan are in §4 and §5 below. Do not merge, push, comment, or open that slice in this pass.

### Q4. Sentinel look

Dutch: the Iron Giant × Iron Man direction is a good look, **but it has to be based on real physics and ConKay solvers**.

**Apply as:** Opus's original-design-language reading (no logos, no replica faceplate, no chest-reactor replica, no character colour schemes) stands, and Dutch's physics bar is binding. Styling is not cosmetic. Every fairing remains a real part that must pass mass/CG, range-of-motion, thermal, and access checks (already CK-ID-01..04).

### Q5. Follow-on product classes and libraries — CORRECTED

First-pass paraphrase ("pre-code nothing per product") is **not** what Dutch meant. Correction from Dutch:

- **Pre-coded libraries ARE fine.**
- What he meant: **Claude / Opus only plan now and do not pre-code** (planners write plans, not the library or the product).
- ConKay's **general parts and data library should be built by ingesting free open sources**: OpenStax textbooks, arXiv, and other free open-source data.

**Apply as:** follow-on classes (greenhouse / Silver, wheeled and arm robots, fluid/thermal, Blend D, and others that matter) stay in scope when they matter. The compiler and solvers stay generic — do not hand-special-case each product class. Do **build** a general parts/data library ahead of time, by ingesting those free sources (OpenStax is already wrapped in the research engine). That library is intended pre-coded reference data, not a forbidden shortcut.

### Q6. VS Code and JetBrains extensions

Dutch: "sure I guess, I don't know what that means."

**Apply as:** accept the plan default. Relabel Get-started links as "coming soon" (FIX-dx-platform-011 / the CHEAP fix). Do not publish to the marketplaces until Dutch has publisher accounts and asks to publish.

### Q7. Refusal list, plus ConKay Creative mode

Dutch: yes to the real-physics refusal list (weapons, explosives, a load case aimed at striking people, ballistic claims beyond coupon test plans). And: even though those things can be made **for use in Concordia**, they must be **labeled a Concordia design via ConKay**, must **not use real physics**, and exist for in-game use only. There should be a **ConKay Creative mode** where designs are not bound by physics, so people can make a gun, explosive, or similar for the game. That avoids liability while still allowing creative freedom.

**Apply as:** keep CK-SC-09 for the real-physics / real-world path. Add a Creative mode (suggested CK-SC-10, and a Concordia-plan hook) that can emit non-physics-backed Concordia game items, prominently labeled as Concordia designs, never as real-world buildable plans. This ruling is also appended to the Concordia brief for the 8:22 PM ET planner run.

### Q8. PR #2054 (unanswered → default)

Dutch did not answer Q8.

**Apply as:** the default. CK-SC-06 checks the PR and **ports** the missing validators if #2054 is stale or conflicted. It is both. Details in §3.

---

## 1. Plan tickets and milestones that change

Opus's markdown plans are left as written. These are the overlays.

### Concord Code (`PLAN-CONCORD-CODE.md`) — M4 / M5 / M7 / M8 move off the gVisor host

| Id / milestone | Change |
|---|---|
| §2.1 and the summary | Chosen runner is no longer "gVisor OCI containers on a dedicated Linux host." It is a per-user in-browser instance that boots in the Code lens UI. Firecracker / gVisor remain a **v2** path for when a trusted host is affordable (signed, non-forgeable receipts and native toolchains). |
| M4 Sandbox | Success criteria drop "red-team 100% BLOCKED on the runner host / inside runsc" and "INC-145 closure on a provisioned VM." New criteria: the instance boots in the user's UI, pin tests run on-device for JS/TS and Python, usage is accounted, a browser threat-model doc is signed, and labels stay honest (`DEVICE_EXECUTED`, not a server-vouched `EXECUTED`). |
| M5 Re-verify + receipts | Pin-fail-then-pass and batch-suite still run, but **in the user's browser instance**. Receipts are client-attested and server-recorded. The server must not sign them as if Concord executed the tests. |
| M7 Packs (CC-PACK-03) | "Sandbox replay of every pin" cannot be a trust root if it only ran on the seller's device (forgeable). Keep the ≥ 5 VERIFIED / ≥ 2 repos bar; mark replay as `pattern_replayed_on_device` with an honest label, or defer a trusted replay until a v2 host exists. |
| M8 Metrics (CC-MET-01/02) | "Sandbox minutes" become device-minutes. Runner-host dollars go to $0. |
| CC-SBX-01 | Rewrite the threat model for the browser process + WASM (forgery of results, XSS, tab crash, resource exhaustion of the user's machine, origin isolation). Kernel escapes and cloud-metadata theft are mostly off the table because there is no runner host and no Concord secrets on the device instance. |
| CC-SBX-02 | Keep a content-addressed blob / no GitHub tokens in the payload. The "job" is sent to the browser, not pulled by a host agent. |
| CC-SBX-03 | Replace `scripts/runner/runner-agent.mjs` with an in-UI instance server (Web Worker + WASM runtime) that comes up in the user's interface. |
| CC-SBX-04 | Replace the runsc launcher with WASM / Pyodide / open Node-in-browser boot and resource caps (timeouts, memory). |
| CC-SBX-05 | Drop digest-pinned Linux language images (node, python, go, rust, jdk) from v1. Ship prebuilt WASM runtimes: JS/TS in-browser, Pyodide for Python. Go / Rust / JDK are "not on device" until v2 or a WASI toolchain proves out. |
| CC-SBX-06 | No egress proxy on a runner host. The browser's CORS and a registry allow-list / vendored lockfile policy replace it. `npm install` of arbitrary registries will be flaky; prefer vendored deps or a tight allow-list. |
| CC-SBX-07 | Per-tenant host cache becomes per-user IndexedDB / OPFS on that device, not a shared host cache. |
| CC-SBX-08 | Keep accounting, but it no longer gates a paid minutes cap (Q2). Soft device limits only. |
| CC-SBX-09 | Rewrite the red-team suite for the browser. Do not claim a gVisor-style 100% BLOCKED host escape suite. |
| CC-SBX-10 | **Do not** treat `attestReceipt` as proof that Concord ran the test. New label: `DEVICE_EXECUTED` (client-attested). Forged or modified client results must not become `EXECUTED`. |
| CC-SBX-11 | Open to everyone at launch (Q2). Kill switch and audit line (code SHA only) still belong. |
| CC-SBX-12 | **Cancel the Linux VM runbook**, or rewrite it as a browser-support matrix and "how the instance boots in the UI." This was the Q1-blocked host ticket. |
| CC-RV-01, 02, 04 | Same pin protocol, in-browser. Receipt composition stays, with the honest device label. |
| CC-RV-03 | Playwright / headless Chromium **in** the instance is not realistic in v1 (you cannot nest a real browser inside the tab's WASM runtime). Defer those recipes, or use jsdom / happy-dom and label them as such. |
| CC-PL-11 | Sandbox-minute budget is no longer a cost cap. Optional soft limit. |
| CC-PL-12 | Pre-sandbox typecheck / Concord lint on the host stays (those are not user-code execution). User eslint configs still must not be imported on the Concord server. |
| Risk / cost tables (§5–§6) | Drop the $40–$150/month host line. Add license risk (WebContainers / Nodebox / CheerpX are not free for this commercial use) and the forgeable-receipt residual risk. |

### ConKay / Sentinel (`PLAN-CONKAY-SENTINEL.md`)

| Id / milestone | Change |
|---|---|
| Q4 / §2.7 / CK-ID-01..04 / M5 | Confirmed look, with a hard physics-and-solvers bar. No change to the "original language, no character IP" rule. |
| Q5 / CK-AC-03 / M9 / classes D–F | Classes after Sentinel may be planned when they matter. Solvers stay generic. **Add** a library ingest track: build the general parts and data library from OpenStax, arXiv, and other free open sources (suggested CK-LIB-01). Pre-coded libraries are allowed. Planners do not write that library in this window. |
| Q7 / CK-SC-09 / M3 | Keep the real-physics refusal list. **Add** ConKay Creative mode (suggested CK-SC-10): non-physics Concordia designs, labeled as such, for in-game items only (guns, explosives, and similar). Real-physics ConKay must not emit a buildable real-world weapon or explosive. |
| CK-RS-05 and the research engine | Already wraps OpenStax; extend ingest to arXiv and other free sources as library input, not only as a one-off research step. |

### Concordia brief

Creative mode belongs in the Concordia plan, so a clearly marked ruling was appended to both copies of `OPUS_BRIEF_CONCORDIA_2026-11-13.md` (Mac and box). The 8:22 PM ET run is also told to finish the plan and stop with no coding afterward.

---

## 2. In-browser runner — honest feasibility

Dutch's cost and privacy model is right: tests run on the user's device, nothing has to leave that machine, and Concord does not pay for a host. It is **feasible for JS/TS and Python pin tests**, which covers a large share of Concord Code work. It is **not** a drop-in replacement for the planned gVisor runner.

**What it can run.** Node-style JS/TS (tsc, Vitest, Jest) inside a Web Worker or a Node-in-browser runtime; Python unit tests via **Pyodide** (MPL 2.0, fine for commercial use), with the usual limit that random CPython extensions are missing unless a WASM wheel exists; WASI binaries if they were compiled ahead of time. The in-tree `wasm-code-exec.js` path already exists for founder Python/WAT.

**What it cannot run in v1 (or only poorly).** Docker; arbitrary Linux binaries; realistic Go / Rust / JDK image-style toolchains; Playwright or a nested Chromium (CC-RV-03); kernel-level isolation tests; anything that needs a real network install of an unconstrained dependency tree. v86 can boot a Linux image in the browser but the download and speed are a poor fit for a "Run tests" button. A full "incident server" per user is plausible as a **JS/WASM instance in the tab**, not as a general Linux VM.

**Licensing — this matters, because the whole point was to avoid a bill.**

- **WebContainers (StackBlitz):** the best Node-in-browser product, but a **commercial license is required for for-profit production**. Prototypes are free. The price is unpublished (talk to sales). For a commercial Concord feature this is not a free default, and the license could easily cost more than the VM Dutch declined.
- **Nodebox (CodeSandbox):** Sandpack UI is Apache-2.0; Nodebox itself is a **Sustainable Use License** (internal / non-commercial / personal only). Shipping it in Concord for customers needs a separate CodeSandbox deal. Last npm release is old (Nov 2023).
- **Pyodide:** MPL 2.0 — recommended for the Python lane.
- **Wasmer / WASIX runtime:** the open-source runtime is typically MIT/Apache and is a good WASI building block. Wasmer Edge *hosting* is a different, paid product and is not what we want anyway (Dutch said no third-party host).
- **v86:** BSD, open, slow, large images.
- **CheerpX / WebVM:** WebVM wrap is Apache-2.0, but CheerpX is proprietary. Community edition allows commercial use for individuals / one-person companies **but forbids self-hosting and OEM redistribution**. Putting it inside Concord Code for every user likely needs Small Business at **£100 per developer per month** — again a bill.
- **userland.run** and similar open emulators can run real Node or RISC-V Linux in the tab, often under **AGPL**, which is a copyleft problem if embedded in Concord. Only consider with a separate commercial license review.

**Recommended v1:** an **open stack**, not WebContainers: extend `wasm-code-exec.js`, run JS/TS tests in a Worker (esbuild-wasm / Vitest in-browser), and use Pyodide for Python. Vendor test dependencies instead of live `npm install`. Boot the instance in the Code lens UI as Dutch asked.

**Fallback:** (1) honest `TYPECHECKED, NOT EXECUTED` until the in-browser instance ships; (2) keep the gVisor host design as v2 when money exists, mainly for trusted receipts and native toolchains; (3) do not quietly send user tests to GitHub Actions or another third party.

**The trust gap, which Opus already flagged:** a result that ran on the user's machine is **user-forgeable**. Concord must not sign that as a server-verified `EXECUTED` receipt. Marketplace pack listing cannot treat a seller's device replay as proof. Labels have to say "ran on your device."

---

## 3. PR #2054 status (Q8 default: port, do not merge)

- URL: https://github.com/ConcordDev/concord-cognitive-engine/pull/2054
- Title: `feat(platform): Cohesive R-3 boot report-mode wiring — cross-model validators at boot`
- Branch: `feat/cohesive-r3-boot-report` @ `71d7f19d29` (created Nov 3, 9:02 AM ET; last update the same morning)
- State: **open, not draft, CONFLICTING**
- Delta vs current `main` (`dae9e10a6`): **1 commit ahead, 678 behind**. Same files still differ from #2356 (1 ahead, 1,638 behind).
- Files: `server/lib/cross-model-dtu.js` (+265), `server/server.js` (+53/−1), `server/tests/cross-model-schema-targets.test.js` (+50, new).
- CI (last run on that stale head): **red** — CI gate, Lint & Test, NEW vs PRE-EXISTING, Tick SLO.

**What is already on `main` / #2356:** `server/lib/cross-model-dtu.js` already exists (217 lines, same blob on both) and already exports `validateContentClasses` and `validateArtifactSchemas`. The PR was opened when that path was a new file on an old base, so it conflicts. The test file and the boot wiring are **not** on `main` or #2356.

**Leftover to port (CK-SC-06):** `validateArtifactSchemaTargets` (schema `(domain, action)` must name a live lens action, plus domain wildcards), the boot report-mode block in `server.js` (report-only, including `validateIrAgainstSolvers`), and `server/tests/cross-model-schema-targets.test.js`. Do not merge #2054 as it stands.

---

## 4. Open-PR sweep (read-only, about 4:50–4:55 PM ET)

Repo: `ConcordDev/concord-cognitive-engine`. **100 open PRs**, all against `main` except where noted. No merge, push, comment, force-push, or worktree was made.

**#1804 (standing rule: never merge):** already **merged** on Sunday, November 1, 2026, 12:33 PM ET, by ConcordDev (Concord_Founder). Title: `Debug lens: unwall, first feed, alerts to the bell, uptime monitors (Review 2 S1-S9, S11, S12)`. Head was `feat/lens-debug-redesign` @ `7f0c9c487`. Merge commit: `7fc9d3505`. Listed here only; no further action from this pass.

**#2356** — the walk list, still the main sweep:

- Title: Audit fix sweep (single PR): root causes + shared fixes
- Branch: `fix/audit-sweep-20261110`
- **Head has moved past the brief's `e04823891`.** Current head is `b1607494d61f` (Friday, 4:42 PM ET), **20 commits ahead** of `e04823891c1c` (3:51 PM ET), 0 behind it. Those 20 are later haiku-lane ticket fixes (world-creator, mail, byo-keys, graph, social, healthcare, privacy, creative-writing, world-observatory, plus records). **No cockpit files changed in that delta.**
- Size: 2,401 files, +111,167 / −8,524. `gh` reported 100 commits in the view payload (API cap; the branch is much longer).
- Draft: no. Mergeable: MERGEABLE (GitHub's mergeability bit; this is still not a safe whole-PR merge).
- CI as of about 4:51 PM ET: **Lint & Test, Frontend build + Pyodide verify, and CI gate had already failed.** Server shards 1–7 and 9–12 had passed; shard 8, Frontend vitest + tsc, and CodeQL analyze were still running or pending. Deploy/E2E/Docker/security were skipped. Job annotations were not available through the API, so the exact fail lines were not pulled.

### Highest-priority leftover (on current `main`, not in #2356)

These three are **MERGEABLE, 0 behind `main`, and still have unique files vs #2356**. They are the cleanest leftover work. `gh pr checks` showed at least one passing check each; a full rollup was not re-expanded in this pass, so re-read CI before any merge.

| PR | Title | Branch | Last update (ET) | Draft | Notes / leftover |
|---|---|---|---|---|---|
| 2355 | fix(fitness): seen-set DTU ids recover from the store, incl. the cold archive (F14 clause (a)) | `muse/fitness-feed-store-recovery` | Mon Nov 9, 9:26 AM | no | 1 commit / 2 files vs main: `server/domains/fitness.js`, `server/tests/fitness-domain-parity.test.js`. Follow-on to #2217. |
| 2354 | fix(manufacturing): close the re-pass remainder (S3 ingest, S1 tier sentence, S2 status-follows-production, F10 traveler identity) | `fix/manufacturing-remainder` | Mon Nov 9, 9:25 AM | no | 3 commits / 6 files: ShopFloor suite/tools, manufacturing tests, `useDepthBadge.ts`, `server/domains/manufacturing.js`. |
| 2349 | fix(chrome): restore A6 — Marketplace truth-in-words + connection-sign vocabulary (fold-loss return) | `muse/a6-chrome-fix` | Sun Nov 8, 7:17 PM | no | 1 commit / 3 files: `ContentPublisher.tsx`, `LiveIndicator.tsx`, `chrome-fix-a6.test.tsx`. Treat as the current A6 fix; #2325 is the older conflicting sibling. |

### Drafts and Concordia

| PR | Title | Branch | Last update (ET) | Draft | vs #2356 / leftover |
|---|---|---|---|---|---|
| 2357 | GB-1500: cockpit plan (research, audit, architecture, 22 tickets) | `docs/cockpit-plan-fable` @ `04b7b5d4` | Fri Nov 13, 12:12 AM | **yes** | Docs only, 8 files, mergeable, 0 behind main. #2356 already has a **superset** of the same `docs/cockpit/**` paths plus implementation. Take docs from the #2356 slice, do not merge this draft separately. |
| 1494 | Aura gameplay (WIP, do not merge) | `aura/gameplay` | Mon Oct 26, 9:59 AM | **yes** | Still the Concordia gameplay branch. 48 commits, 97 files, **1,337 behind main**, 2,297 behind #2356. Unique leftover: `.Aura/*` roadmap and tools, Concordia C# / Editor / Resources / Tests. Do not merge. This is Concordia's living branch, not sweep material. |
| 1779 | docs(concordia): B3-2 dossier — secure the Mixamo clip import | `docs/b3-2-dossier` | Wed Oct 28, 8:13 PM | no | 1 file (`docs/audit/B3-2-DOSSIER-2026-10-28.md`), mergeable, 1,107 behind main. Docs leftover for Concordia / Mixamo; clips themselves live on `backup/aura-wt-20261103`. |

### Already absorbed

| PR | Note |
|---|---|
| 2117 | `build(sim): S4 — Studio print-precision, save receipts, working-copy reopen`. Still **open**, but **0 ahead of `main` and of #2356** (0 unique files). Safe to close as already landed; do not re-merge. |

### Recent Muse leftovers still diverged from #2356 (rebase before any merge)

Most of these are a few unique commits on heads that are 645–1,605 commits behind `main` or #2356, so "ahead" means different commits, not "already folded with the same SHA." File-level leftover remains until someone rebases and diffs.

| PR | Title (short) | Mergeable vs main bit | Unique vs #2356 | Leftover |
|---|---|---|---|---|
| 2348 | formatters P1 THROWS, 13 throwing formatters | MERGEABLE | 1 / 12 files | Shared formatter idiom + `formatter-throws-p1.test.mjs`. Worth keeping if not already rewritten on the sweep. |
| 2347 | HR retain+label former-employee records | MERGEABLE | 1 / 6 files | HR panels + `hr-retain-label` tests. |
| 2346 | bounties pool = unpaid remainder + `propose_from_fix` | MERGEABLE | 2 / 5 files | `bounties.js`, bounty-proposal, tests, `server.js` wiring. |
| 2345 | commonsense branch (a)/D2 | **CONFLICTING** | 3 / 7 files | commonsense domain, migration 498 (already on main by name — conflict risk), tests. |
| 2333 | MEGA batch 2026-11-06 (78 lens builds) | **CONFLICTING** | 2 / 16 files | Largely folded into the sweep; 16 files still differ (tests + a few domains). Diff those 16 before closing. |
| 2325 | older chrome A6 close-out | **CONFLICTING** | 1 / 3 files | Same paths as #2349. Prefer #2349; close #2325 after checking. |
| 2217 | fitness wger library (F14) | **CONFLICTING** | 1 / 4 files | Predecessor of #2355. Likely superseded by #2355 + later fitness work; confirm then close. |
| 2170 | build(conkay): full lens build | **CONFLICTING** | 7 / 16 files | **Real ConKay leftover** on workbench, BeamViewport, ParameterPanel, workspace commands, tests, `engineering.js`. Rebase and harvest; do not drop blindly. |
| 2200 | feat(chat): art_draw onto the Art canvas | **CONFLICTING** | 1 / 14 files | `server/lib/art/art-draw.js` and chat/ConKay draw path. Likely still unique. |

Other `muse/*` full-lens builds and `build2/*` / `batch/*` PRs (#2222, 2218, 2215–2208, 2203, 2202, 2193–2182, 2174, 2168–2161, 2151–2094, etc.) are in the same situation: a handful of unique commits, hundreds behind, many **CONFLICTING**. They were the raw material of the audit sweep. Treat them as **probably folded, not proven folded**. Before closing any one, diff its unique files against #2356 (and against `main` once the cockpit slice lands). Do not merge the batches (#2151, 2143, 2129, 2128, 2203, 2202) as stacks.

### Platform / docs leftovers (Nov 3, stale vs main, still unique files)

| PR | Title (short) | Mergeable | vs #2356 | Leftover |
|---|---|---|---|---|
| 2054 | Cohesive R-3 boot validators | CONFLICTING | 1 / 3 | Port only; see §3. |
| 2047 | DBX-4 remote read-only query | CONFLICTING | 2 / 4 | `database.js`, `db-dial.js`, DBX-4 tests. Not in the sweep. |
| 2046 | Cohesive R-1 DTU create equivalence | MERGEABLE | 1 / 3 | `canonical-result.js` + R-1 tests. |
| 2045 | DBX-3 real Postgres connection-test | CONFLICTING | 2 / 4 | Same dial files as #2047; keep as a series with #2035. |
| 2044 | Code Scratch Save mints the promised DTU (F8) | CONFLICTING | 3 / 3 | Code-lens leftover: `CodeEditorWorkspacePanel.tsx`, `scriptDtu.ts`, test. Relevant to Concord Code. |
| 2043 | Docs S2 API Hub honesty | MERGEABLE | 1 / 2 | `ApiHubPanel.tsx` + test. |
| 2039 | Docs S1 confirm geometry + block-delete | CONFLICTING | 1 / 5 | Docs editor safety. |
| 2037 | census: re-point two stale mocks | MERGEABLE | 1 / 2 | Test-only. |
| 2036 | census: delete ghost LensFeaturePanel mocks | MERGEABLE | 1 / 23 | Test-only, 23 test files. May be stale against later lens tests. |
| 2035 | DBX-1 `validateDbTarget` | MERGEABLE | 1 / 2 | **`validateDbTarget` already exists on `main` and #2356** (ssrf-guard.js line 382). Confirm whether the PR's tests (`ssrf-guard-db-target.test.js`) are the only leftover, then port or close. |

### Dependabot (do not bulk-merge)

Open: #2352 (frontend minor/patch ×72, Nov 9), #2351 (server minor/patch ×23, Nov 9), #2350 (github-actions ×2, Nov 9), #1998 (concord-vscode minor/patch, updated Nov 9), #1506 (vitest group, updated Nov 9), plus older majors/minors: #1524 Sentry 11, #1522 Tailwind 4, #1521 TypeScript 7, #1520 ESLint 10, #1516 redis 6, #1515 undici 8, #1514 @redis/client 6, #1511 @sentry/node 11, #1389 vsce 4 (Oct 19). The Nov 9 group PRs may still be useful after a CI read. The major bumps (TS 7, ESLint 10, Tailwind 4, redis 6, Sentry 11) are leftover work only in the "needs a dedicated upgrade PR" sense — not sweep material.

---

## 5. Proposed #2356 cockpit slice (Q3) — do not merge in this pass

**Do not merge the whole PR.** It is too large, CI was already red on lint and the frontend/Pyodide job at 4:51 PM ET, and it keeps moving (20 commits landed between 3:51 and 4:42 PM ET).

**Slice 1 — cockpit core, first merge.** Cut a new branch from current `main` (`dae9e10a6`). Take trees from `e04823891` or from head `b1607494` — cockpit paths are identical in that 20-commit window.

Take these paths whole (all **new vs main**, about 107 files / ~10,450 insertions):

- `server/lib/cockpit/**` (35 modules)
- `server/tests/cockpit/**` (including the scenario-32 desk suite)
- `docs/cockpit/**` (architecture, plan, audit, rollout, ticket books A–D)
- `server/migrations/501_cockpit_runs.js` only (500 is already the last migration on `main`; **leave 502/503 player_mail out**)
- `server/routes/cockpit.js`
- `server/scripts/cockpit-desk-scenario.mjs`
- `concord-frontend/components/cockpit/**`
- `concord-frontend/lib/cockpit/**`

**Wiring — do not copy the whole dirty files from #2356.** These also changed for non-cockpit reasons (especially `server/server.js` at +382/−99, `AgentRuntime.tsx`, `chat-agent.js`, `agents.js`):

- `server/server.js` (only the cockpit route/flag/boot hunks; ~37 cockpit-matching diff lines in a much larger patch)
- `server/routes/chat-agent-stream.js`, `server/lib/chat-agent.js`, `server/domains/agents.js`
- `server/lib/mcp-server.js`, `server/lib/long-task.js`, `server/lib/byo-providers.js`, `server/lib/inference/tool-picker.js`
- Frontend hooks: `AgentRuntime.tsx`, `ChatWorkspacePanel.tsx`, `LensAgentPanel.tsx`, and the small ConKay overlay / run-store / `agent-stream` wiring

Skip `audit/fix-list/records/haiku-lane.jsonl` (fleet ledger, not needed to ship cockpit). Only take the sql-interpolation ratchet bump if the new cockpit route string requires it.

**How:** `git checkout <2356-sha> --` the clean paths onto a fresh branch from `main`, then hand-port only the cockpit hunks in the dirty files. Open a new PR, wait for **green** CI (cockpit tests, including CKPT-21 / the desk scenario). Merge that slice only after it is green. This pass did not open that PR.

**After slice 1:** (a) the three already-on-main leftovers #2355, #2354, #2349, each as its own PR once CI is re-read; (b) harvest unique leftovers from #2170 (ConKay), #2044 (Scratch Save), #2200 (art_draw), and the DBX/Cohesive series by rebase-and-port, not by merging #2356 whole; (c) leave #1494 and #1779 to the Concordia plan; (d) close #2117 and likely #2325 / #2357 after the checks above.

---

## 6. Sources

- Dutch's answers in chat, Nov 13, 2026, ~4:49 PM ET, plus the Q5 correction (pre-coded libraries are fine; planners do not pre-code; ingest OpenStax / arXiv / other free open sources) and the 8:22 PM ET Concordia-plan stop rule.
- `QUESTIONS-FOR-DUTCH.md`, `PLAN-CONCORD-CODE.md`, `PLAN-CONKAY-SENTINEL.md` (read only).
- `gh` / GitHub API against `ConcordDev/concord-cognitive-engine`, and read-only `git --no-optional-locks` on `~/concord-wt/claude-batch` at `e04823891` vs `main` `dae9e10a6`. No worktree, checkout, push, or comment.
