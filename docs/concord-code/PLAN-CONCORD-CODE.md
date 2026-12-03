# PLAN: Concord Code (the Code lens, upgraded into a ticketed, tiered, test-gated, memory-backed fix pipeline)

Planner: Opus 5.5 (claude-opus-5-5). Written Fri Nov 13 2026 for Dutch (Ramaj). Planner-only run: nothing was built, committed, pushed or posted.
Brief: `OPUS_BRIEF_CODE_CONKAY_2026-11-13.md` (approved by Dutch 1:11 PM ET, §2b answers authoritative).
Repo references: live tree `hotfix/export-leak-20261109` @ `7d522b454`; `origin/main` @ `dae9e10a6`; `origin/fix/audit-sweep-20261110` (PR #2356) @ **`e04823891`** (moved past the brief's `cab5e7790`; see §8 "Corrections").

---

## 1. Summary

**What ships.** Concord Code is the existing Code lens, upgraded with a **Fix pipeline** mode alongside the IDE. A request plus a repo (the user's GitHub repo or a Concord project) goes to a **planner**, which writes premise-checked tickets in the ledger schema, grouped by root cause. A **tier router** sends each ticket to a cheap, mid or strong model through `byo-router.js`. Each ticket runs as **one cockpit run** on the #2356 core, inside a per-user worker pool with heartbeat claims, batch-and-hold, and budgets. Every change ships with a **pin test** that fails before the fix and passes after it. Each batch runs the **full suite in a gVisor sandbox** on a dedicated runner host. **Nothing reaches GitHub without the governed-push confirm.** Fixes are retrieved from, and teach, a **"fix that held" memory**: a scrubbed shared seed built from Concord's own ledger (read-only to everyone), plus per-user private patterns. Proven patterns can be packaged as **coding-pattern DTU packs** and sold with royalties, and Concord takes its cascade share on seed-derived packs.

**Order.** M0 preconditions → M1 ledger and planner → M2 tiers and lanes → M3 honest gates and the surface (before the sandbox exists, labelled "typechecked, not executed") → **M4 sandbox (critical path; starts in parallel at M1)** → M5 re-verify and receipts → M6 memory → M7 packs → M8 proof metrics.

**Definition of done.** A user connects a repo, asks for a change, and watches tickets get planned, routed, fixed, executed in the sandbox, re-verified and receipted. The governed push lands a batch whose every change carries a signed receipt showing that its pin test **failed before and passed after on real execution**. The metrics panel reports cost per verified fix, reopen rate and throughput against the fleet baseline.

---

## 2. Design decisions (made here, per the brief's authority)

### 2.1 Sandbox runner (A2: "you pick and justify")
**Choice: gVisor (`runsc`) OCI containers, one per run, on a dedicated Linux runner host. The host pulls jobs from Concord through the existing pod-jobs pull protocol, so it has no inbound ports.** The WASM path (`server/lib/wasm-code-exec.js`) stays as it is for founder Python/WAT. Firecracker is the v2 hardening path once a bare-metal KVM host exists.

| Criterion | gVisor containers (chosen) | Firecracker microVMs | Client-side WebContainers | Extend WASM path |
|---|---|---|---|---|
| Security | User-space kernel (Sentry) intercepts every syscall. An escape needs a gVisor bug **plus** a host-kernel bug. Combined with no NIC except the proxy, cap-drop ALL, a nobody uid, a read-only rootfs and pids/mem/cpu cgroups | Strongest (hardware virtualisation, jailer) | Runs on the user's machine, so the result is **user-forgeable** and cannot be a server-signed receipt. That disqualifies it as a verification gate | Strong, but no real toolchains |
| Language coverage | Any OCI image: Node/TS, Python, Go, Rust, JVM, Ruby | Any (needs a rootfs per image) | Node only | Python (Pyodide) and WAT only; no npm/pytest ecosystems |
| Host requirement | Plain Linux VM. The systrap platform **does not need KVM** (verify on the chosen host at build time) | `/dev/kvm`: bare metal or nested virtualisation | None | Existing pod (RunPod is unfunded) |
| Cost | One small VM; fixed cost | Bare metal is pricier | Free compute, but the licence for commercial use must be checked | Pod cost |
| Time to ship | Docker + runsc install. Reuses `scripts/pod-worker.mjs`, the `run-wasm-sandbox.sh` layering and the escape-test harness. About 2–3 builder-weeks | Rootfs/kernel/jailer pipeline, about 5–6 builder-weeks | Fast, but fails the trust bar | n/a |

**Why not the Mac.** Production runs on Dutch's Mac under launchd, and its free disk sits at 10–17 GiB against the 8 GB floor (`~/.zuko/quality/DEPLOY-NOTES.md`). User repos plus dependency caches would breach that floor, and user code must never share a host with Concord's secrets and DB (§2.2). **Why not RunPod.** It is unfunded, and a RunPod pod is itself a container (no KVM). Hosting cost is the one open money question (QUESTIONS-FOR-DUTCH Q1).

### 2.2 How the INC-145 threat model is closed
INC-145 retired **host execution**: `node:vm` JS and Pyodide-on-host ran user code inside the Concord backend process, with its env secrets, filesystem, DB handle and network (`server/domains/code.js:146-164`, `server/tests/inc-145-code-exec-gate.test.js`). The new design closes each part of that threat model:
1. **Never in the backend process or on the backend host.** The backend only enqueues jobs. Assertion test: no `child_process`, `vm`, `worker_threads` or `eval` import in `server/lib/concord-code/**`.
2. **The runner holds no Concord secrets.** It holds a single runner token scoped to `/api/runner/*`. Each job gets a one-time job token that is valid only for that job's blob download and result upload. GitHub OAuth tokens never leave the backend: the backend fetches the repo tarball at a pinned SHA and hands the runner a content-addressed blob.
3. **Pull-only.** The runner host has no inbound ports. Its outbound firewall allows only the Concord API and the egress proxy.
4. **Every run is ephemeral**: a fresh container from a digest-pinned image, an overlay plus tmpfs workdir, no host mounts, no Docker socket, destroyed after the run.
5. **Network is default-deny.** The install phase reaches only the allow-listed registries through the proxy. The test phase has no network at all.
6. **Fail closed.** A kill switch file (`/opt/concord-runner/DISABLED`, the same pattern as `/opt/concord-wasm/DISABLED`), a server flag, and one audit line per run (code SHA only, never raw code or output).

### 2.3 Sandbox limits (defaults; env-overridable downward only)
| Limit | Install phase | Test phase |
|---|---|---|
| vCPU | 2 | 2 |
| Memory | 4 GiB | 4 GiB |
| Wall time | 5 min | 10 min (per-batch suite 20 min) |
| Disk (overlay + tmpfs) | 5 GiB | 5 GiB |
| pids | 512 | 512 |
| Network | proxy-only: registry.npmjs.org, pypi.org + files.pythonhosted.org, proxy.golang.org + sum.golang.org, crates.io + static.crates.io, repo.maven.apache.org | **none** |
| stdout/stderr | 1 MiB each, truncated with a marker | same |

The dependency cache is **per tenant**, keyed by lockfile hash, and never shared across users, which rules out cross-tenant cache poisoning. Resource accounting (cpu-seconds, peak memory, wall time, egress bytes) goes to `runner_usage` and feeds the per-user budgets.

### 2.4 Honest claims until the sandbox is live
Every change carries exactly one verification label, rendered from the server result and never inferred (pattern: `codeExecGate.ts`):
- **EXECUTED**: the pin test failed on pristine code and passed with the fix, both runs inside the sandbox, with a signed runner receipt.
- **TYPECHECKED, NOT EXECUTED**: the TS compiler API ran on the changed files in-process (no user code runs; tsconfig `plugins` are ignored). The pin test is authored but labelled "not run".
- **SYNTAX-CHECKED**: what `propose-verified-patch` does today.
- **NOT VERIFIED**.

**Lint runs only Concord's fixed ruleset** until the sandbox exists. A user's `.eslintrc.js` / `eslint.config.js` is JavaScript, so loading it on the host would be user-code execution. User lint configs run only in the sandbox.

### 2.5 Tier router (A7)
| Tier | When (deterministic features first) | Model route | Tool menu (cockpit, at most 8) |
|---|---|---|---|
| CHEAP (mechanical) | Root-cause group has a pattern with ≥ 3 held applications; ≤ 2 files; no security tag; diff template exists | `utility` slot via `brainChat` (user BYO if set, else local) | `read_file`, `search_repo`, `propose_patch` (diff only), `done`. **No shell, git, network or secrets** |
| MID (standard) | ≤ 6 files, single module, has a repro | `subconscious`/`conscious` local or BYO mid | CHEAP menu + `run_typecheck`, `request_sandbox_test` |
| STRONG (hard) | Cross-module, concurrency, data migration, auth/security tag (**always STRONG plus human review**), or escalated | `plannerBrainChat` route (BYO frontier / high_power / `CONCORD_PLANNER_MODEL`), local conscious as labelled fallback | MID menu + `request_suite_run` |

**Escalation.** A kick-back (gate or reviewer rejects the diff) or a second failure moves a ticket up one tier. Two STRONG failures move it to **NEEDS_HUMAN**. The haiku-lane deny list (`~/.zuko/remaining-work/haiku-lane/run.sh` DENY + `agents.json`) is ported as a frozen `TIER_POLICY` constant. Path deny covers `.env*`, `*.pem`, `*.key`, `**/secrets/**`, `.git/**` and CI secret files. The executor enforces it, so the menu is not the only guard.

### 2.6 Lane runtime and ledger
- **One cockpit run per ticket**: surface `code_ticket`, added to `ARCHITECTURE.md` §3's `Surface` union.
- **Per-user worker pool.** Concurrency defaults: 2 CHEAP, 1 MID, 1 STRONG.
- **Batch-and-hold.** Tickets that share a root-cause group form a batch. The batch is held until every ticket is FIXED_PENDING_VERIFY and the batch suite passes. Then one governed-push proposal covers the batch. The fleet "batches of 20" rule applies to Concord's own deploys, not to user pushes.
- **Claims table with heartbeat + TTL.** Workers heartbeat every 30 s. With no heartbeat for 120 s the claim is **FAILED loudly**: a red lane in the UI, a `claim_failed` event, and the ticket re-queued with `attempts+1`, after which escalation applies. The markdown bridge stays fleet-only. Fleet seats get a heartbeat file plus a bridge flag after 30 minutes of silence (ticket CC-MEM-10).
- **Union-merged per-user ledger.** `cc_ticket_events` is append-only, and the fold takes the latest event per ticket (the same "later lines override" rule as `fix_tickets.jsonl`). JSONL import and export round-trip with `audit/fix-list/` (the same fields, plus `kickback`).
- **Statuses**: OPEN → FIXED_PENDING_VERIFY → VERIFIED | REOPENED, plus NEEDS_HUMAN. Claims live in their own table and are not a status.

### 2.7 Memory (decision 3, A3)
- **Shared seed.** An offline ingest turns ledger rows, records, fix notes, root-cause groups, fix commits and RCA docs into `fix-pattern` DTUs: an error signature, the fix that held, pin test references and an efficacy record. The DTUs are owned by `__CONCORD__` (`server/economy/royalty-cascade.js`) and are shared read-only. **The scrub gate is hard**: nothing is readable by users until the scrub report is clean on two independent passes and Dutch has signed off a sample.
- **Private patterns.** These are learned **only from that user's VERIFIED fixes**, are visible only to that user, and tenant isolation is proven by tests.
- **Feedback.** A REOPENED fix decays its pattern's weight (×0.5 per reopen). A live re-verify boosts it. Retrieval ranks by signature match × weight.
- **Signature.** `codeFailureSignature({errorClass, normalizedMessage, stackTopFrame, framework, fileGlob})` extends `failureSignature` in `server/lib/runtime/execution-ledger.js:81`, which hashes only `tool|reason|worker` and is too coarse for code.

### 2.8 Coding-pattern packs (A4) and the royalty split
- **Type** `coding-pattern` on `concord-dtu-pack/v1` (`server/lib/dtu-portability.js`, `server/lib/dtu-bridge/pack-envelope.js`). Payload: `{ pattern (AST-level template + prose), applicability signature, before/after minimal examples, pin tests, efficacy {applied, held, reverified, reopened, repos} }`.
- **Listing gate.** At least 5 VERIFIED applications across at least 2 distinct repos, and **a sandbox replay of every pin test** (fails on "before", passes on "after"). That writes a new verification state, `pattern_replayed`, in `server/lib/marketplace-verification.js`.
- **No exfiltration.** Examples are minimised and identifier-renamed by a sanitiser. A winnowing-fingerprint overlap check against the seller's private repo files must stay ≤ 15% per file (threshold to tune). A secret scan runs, and the seller previews the exact bytes that will be sold.
- **Attribution.** A pack cites a seed DTU only when there is **derivation proof**: that DTU was in the evidence packet of at least one of the VERIFIED runs that formed the pattern **and** its signature matches the applied diff. Citations go through `registerCitation` (generation 1). Purchases pay out through `distributeRoyalties` (`server/economy/royalty-cascade.js:284`).
- **Split on a sale of S** (existing constants, so no new economics):
  - platform and marketplace fee 5.46%;
  - ancestor pool through the cascade, capped at 30%. A pack derived directly from the seed pays `__CONCORD__` the generation-1 rate of 0.21/2 = **10.5%**, so the seller keeps **84.04%**;
  - if the pack also derives from another user's purchased pack, that creator is an ancestor too, and the cap holds the seller at ≥ 64.54% (`royalty-solvency.js` floor).

  Concord's `CONCORD_PASSTHROUGH_RATE` passthrough is a no-op here, because the seed's sources are Concord's own commits.
- **Purchase = licence, not transfer.** The pack becomes the buyer's private, read-only, non-resellable pattern. A buyer can sell only a new pattern with its own VERIFIED efficacy, which cites the bought pack.

---

## 3. Milestones

Flags are all **off by default**. They are read through a `codeFlag(name)` helper modelled on `server/lib/cockpit/flags.js`: copied, not imported, because `cockpitFlag` prefixes `CONCORD_COCKPIT_`. The frontend mirrors them as `NEXT_PUBLIC_CONCORD_CODE_PIPELINE`.

| M | Goal | Exit criteria (observable, testable) | Depends on | Flags |
|---|---|---|---|---|
| **M0** Preconditions | The core and the coding lenses are trustworthy enough to build on | #2356 (or the cockpit slice) merged by Dutch; CKPT-21 CI green; "dead emit" red fixed; CKPT-22 desk table passes; INC-75 and INC-77 re-verified live; FIX-agents-010, FIX-app-maker-001 and FIX-dx-platform-011 VERIFIED; skill-marketplace purchase defects fixed with pins | none | none (fixes only) |
| **M1** Ledger + planner | A request becomes premise-checked, root-cause-grouped tickets | `cc_*` tables migrate; planner pins pass on a fixture repo; a premise check drops a ticket whose suspected area doesn't exist; JSONL round-trip with `audit/fix-list` is byte-stable on a 200-row fixture | M0 cockpit merge (can build behind flags before it) | `CONCORD_CODE_PIPELINE`, `CONCORD_CODE_PLANNER` |
| **M2** Tiers + lanes | Tickets are fixed by tiered workers in cockpit runs, with live claims | Mock-model scenario: 12 tickets, 3 batches, 1 induced dead worker that is re-queued within 150 s, 1 escalation; CHEAP tier cannot call shell/git/network (negative pins); budget cap pauses a run | M1 | `CONCORD_CODE_LANES` |
| **M3** Honest gates + surface | Users can run the pipeline end to end with honest labels before the sandbox exists | Fix pipeline tab renders board, lanes, diffs, labels; every change shows TYPECHECKED/NOT EXECUTED; governed push of a held batch works on a test repo (HUMAN) | M2 | `NEXT_PUBLIC_CONCORD_CODE_PIPELINE` |
| **M4** Sandbox (critical path) | Real tests run safely | Red-team suite 100% BLOCKED on the runner host; a fixture repo's pin fails on pristine and passes on fix inside runsc; usage accounted; INC-145 closure doc signed by Dutch | Runner host (Q1); starts at M1 in parallel | `CONCORD_CODE_SANDBOX` (+ role stage env `CONCORD_CODE_SANDBOX_ROLES`) |
| **M5** Re-verify + receipts | Every change is EXECUTED and receipted; batches re-verified | Batch suite in sandbox; repro re-run recipes (cli, http, test-id, playwright-in-sandbox) classify FIXED/STILL_FAILING/NEEDS_HUMAN; each change has a signed receipt that `verifyAttestation` accepts | M4 | `CONCORD_CODE_REVERIFY` |
| **M6** Memory | "Seen this 40×, here's the fix that held" | Seed scrub report clean (2 passes) + Dutch sample sign-off; retrieval puts ≤ 8 evidence items into the step packet; tenant-isolation pins; reopen decays weight | M1 (seed ingest can start at M1) | `CONCORD_CODE_MEMORY_SEED`, `CONCORD_CODE_MEMORY_PRIVATE` |
| **M7** Packs | Proven patterns sell with royalties | Listing refused below the efficacy threshold; replay writes `pattern_replayed`; exfiltration check blocks a fixture with copied private code; purchase pays out through the cascade with the seed attribution (pin on amounts) | M4, M6, PRE-09 | `CONCORD_CODE_PACKS` |
| **M8** Proof | The pipeline beats a one-agent loop on numbers | Metrics panel live; dogfood benchmark on 50 Concord OPEN tickets reports cost per VERIFIED fix, reopen rate and throughput vs the fleet baseline | M5, M6 | `CONCORD_CODE_METRICS` |

**Live rollout order (Dutch flips each one).** PIPELINE+PLANNER (founder only) → LANES → UI → SANDBOX for founder → SANDBOX for beta allow-list → MEMORY_SEED (after the scrub gate) → MEMORY_PRIVATE → REVERIFY → PACKS → SANDBOX for all members. Each flag holds 48–72 h with the stated watch metric before the next one, the same as `docs/cockpit/ROLLOUT.md`.

---

## 4. Ticket list

Format: `id | M | title | files (real paths; (new) = created) | class | acceptance (pin fails before / passes after; + live re-verify where stated) | flag | size | depends_on`.
Server pins go in `server/tests/concord-code/` (new folder, picked up by the existing `tests/**/*.test.js` glob). Frontend pins sit next to the file. Every ticket also needs eslint and tsc clean on the touched files, and CI green (SQL interpolation ratchet, emit pairing, diff coverage).
**New-module justification** is given inline where a ticket creates a module.
**Parallel-safe**: ✅ = no shared files with other tickets in the same group.

### Group PRE: preconditions (M0)
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-PRE-01 | M0 | Merge #2356 or a cockpit-only slice | n/a (PR) | HUMAN-Dutch | `server/lib/cockpit/*` on main; CI green on the merge commit | none | L | CC-PRE-02, CC-PRE-03 |
| CC-PRE-02 | M0 | CKPT-21 CI scenario green (never ran; shards cancelled) | `server/tests/cockpit/*` (existing on #2356) | MID | CKPT-21's 32-step scenario passes in CI: 32/32, 4/4 recoveries, exactly 2 confirms | none | M | none |
| CC-PRE-03 | M0 | Fix the unowned "dead emit" CI red | the file the emit-pairing ratchet names on #2356 (find it from the failing job) | MID | Emit-pairing job green; pin asserts each emit has a consumer | none | S | none |
| CC-PRE-04 | M0 | CKPT-22 desk run on a real 2B | `docs/cockpit/DESK_RESULTS.md` | HUMAN-Dutch | Desk table at or above the PLAN.md §5 desk column | none | M | CC-PRE-02 |
| CC-PRE-05 | M0 | Live re-verify INC-75 (connectorTest SSRF) and INC-77 (DX open team join) | none (code fixes are present: `server/domains/appmaker.js:1225` `fetchPublicUrl`; `server/domains/dx-platform.js:702-718` invite check; pins `server/tests/ssrf-connector-observe.test.js`, `server/tests/inc-77-dx-team-authz.test.js`) | HUMAN-Dutch (walker run) | Live: connector to `http://169.254.169.254/` reports blocked; join without an invite gets `not_invited`. Mark VERIFIED in the ledger | none | S | none |
| CC-PRE-06 | M0 | FIX-agents-010 (Run Loop ignores goal) | via CKPT-19 on #2356 | MID | CKPT-19's pin; live re-verify "Reply with OK" → OK | none | S | CC-PRE-01 |
| CC-PRE-07 | M0 | FIX-app-maker-001 (preview doesn't run logic; canvas doesn't restore) | `server/domains/appmaker.js` (preview/restore actions), the App Maker preview component in `concord-frontend/` (locate via `app-maker` lens page) | STRONG | Pin: a saved layout with a counter button increments in preview; reload restores nodes. Live re-verify | none | M | none |
| CC-PRE-08 | M0 | FIX-dx-platform-011: publish the extensions, or relabel the links honestly | `server/domains/dx-platform.js` (Get-started payload) or the DX page component | HUMAN-Dutch (publisher accounts) / CHEAP (relabel) | Pin: no Get-started link resolves to a marketplace URL unless the `published` flag is set | none | S | Q6 |
| CC-PRE-09 | M0 | skill-marketplace purchase is not atomic: an unchecked debit still credits the seller and grants the skill; hardcoded 80%; no cascade call; single-sale listing | `server/lib/skill-marketplace.js` | STRONG | Pins: a buyer with insufficient credits gets 402 and no grant; debit/credit/grant happen in one `db.transaction`; payout calls `distributeRoyalties`; a listing with `license_mode:'multi'` stays active after a sale | none | M | none |

### Group PL: pipeline core (M1–M2), shared pattern "ledger rows through cockpit runs"
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-PL-01 | M1 | Migration: `cc_requests`, `cc_tickets`, `cc_ticket_events`, `cc_claims`, `cc_batches` | `server/migrations/5NN_concord_code_ledger.js` (new; the number is the next free one, highest on #2356 is 503, confirm at build) | MID | Pin: migrate up on a mem DB; the tables carry no CHECK on status (allowed values live in code, the cockpit pattern) | PIPELINE | S | CC-PRE-01 (or build on #2356) |
| CC-PL-02 | M1 | Ledger store: append events, fold, JSONL import/export compatible with `audit/fix-list` (+`kickback`, lowercase severity) | `server/lib/concord-code/ledger.js` (new: no module folds the fix-list schema in-server; the fleet folds with box Python) | MID | Pin: 200-row fixture from `audit/fix-list/fix_tickets.jsonl` + `records/` round-trips; "later lines override"; mixed-case severity normalised | PIPELINE | M | CC-PL-01 |
| CC-PL-03 | M1 | Planner: request + repo snapshot → tickets (allow-list parse like `parseLLMPlan`, deps through `validateDag`, schema-validated) | `server/lib/concord-code/planner.js` (new: `mission-planner.js` plans tool steps, not tickets; reuses its `parseLLMPlan` pattern), `server/lib/cockpit/planner.js` (read only) | STRONG | Pin (mock model): fixture request → ≥ 1 ticket with every required field; an unknown tool/area in the model output is dropped; a cycle is rejected | PLANNER | L | CC-PL-02 |
| CC-PL-04 | M1 | Premise re-check before a ticket is issued: the suspected area exists (`code-retrieval.js`), not already fixed (ledger/memory), repro is plausible | `server/lib/concord-code/premise.js` (new), `server/lib/code-retrieval.js` (read) | MID | Pin: a ticket naming a missing file is dropped with reason `premise_failed`; a duplicate of a VERIFIED ticket is merged | PLANNER | M | CC-PL-03 |
| CC-PL-05 | M1 | Root-cause grouping → batches that share one fix pattern | `server/lib/concord-code/grouping.js` (new) | MID | Pin: 9 fixture tickets → 3 groups; a group gets the `pattern_id` from memory when one matches | PLANNER | M | CC-PL-03 |
| CC-PL-06 | M2 | Tier classifier (deterministic features; security tag ⇒ STRONG) | `server/lib/concord-code/tier.js` (new) | MID | Table-driven pin: 20 fixtures → expected tier; security-tagged never < STRONG | LANES | S | CC-PL-05 |
| CC-PL-07 | M2 | `TIER_POLICY`: per-tier tool menus + path deny list (haiku-lane port) on the cockpit tool-spec registry | `server/lib/concord-code/tier-policy.js` (new), `server/lib/cockpit/agent-tool-specs.js`, `server/lib/cockpit/executor.js` | STRONG | Negative pins: the CHEAP tier calling `run_shell`/`git_*`/`fetch` gets `disabled_tool`; reading `.env` gets `scope_denied` even with the tool in the menu | LANES | M | CC-PL-06 |
| CC-PL-08 | M2 | Escalation rule (kick-back or 2nd failure → up a tier; 2 STRONG failures → NEEDS_HUMAN) | `server/lib/concord-code/escalate.js` (new) | CHEAP | Pin: event sequences → expected tier and status | LANES | S | CC-PL-06 |
| CC-PL-09 | M2 | Lane runtime: one cockpit run per ticket (surface `code_ticket`), per-user pool, batch-and-hold | `server/lib/concord-code/lanes.js` (new), `server/lib/cockpit/run-store.js` (surface value), `server/lib/cockpit/pump.js` (hook) | STRONG | Mock-model scenario: 12 tickets/3 batches complete; a batch stays `held` until all its tickets are FPV + suite passes | LANES | L | CC-PL-07, CC-PL-08 |
| CC-PL-10 | M2 | Claims: heartbeat 30 s, TTL 120 s, die loudly (`claim_failed` event, re-queue, attempts+1) | `server/lib/concord-code/claims.js` (new), `server/lib/cockpit/pump.js` | MID | Pin with an injected clock: a worker that stops heartbeating is failed at 120 s ± 1 tick and re-queued; the `claim_failed` event is emitted; no double claim under 2 pumps (lease) | LANES | M | CC-PL-09 |
| CC-PL-11 | M2 | Per-user budgets and cost caps (daily tokens by tier, sandbox minutes, concurrent runs) | `server/lib/cockpit/budget.js`, `server/lib/concord-code/budgets.js` (new) | MID | Pin: at the cap a run pauses `budget` (never fails); the cap is visible through the API | LANES | M | CC-PL-09 |
| CC-PL-12 | M3 | Gate per change, pre-sandbox: pin test authored, TS typecheck in-process on changed files, Concord fixed lint ruleset; label TYPECHECKED, NOT EXECUTED | `server/lib/concord-code/gates.js` (new), reusing `code.build`'s tsc path in `server/domains/code.js` (around line 2700) | STRONG | Pins: label is never EXECUTED without a runner receipt; a user eslint config file is never `import`ed on the host (spy) | LANES | M | CC-PL-09 |
| CC-PL-13 | M3 | Durable push proposals for held batches (today in-memory: `server/lib/code-push-governance.js` header lines 14-26) | `server/lib/code-push-governance.js`, `cc_batches` | STRONG | Pin: a proposal survives a store reload; approve still re-fetches the sha and creates a new branch; double approve refused | LANES | M | CC-PL-01 |
| CC-PL-14 | M3 | Concord-project apply path for batches (no GitHub) | `server/domains/code.js` (multi-file apply action), `server/lib/concord-code/lanes.js` | MID | Pin: an approved batch applies to a Concord project; a partial apply reports `ok:false` with buckets | LANES | S | CC-PL-09 |
| CC-PL-15 | M3 | Fold DX Platform / Code Quality / Repos / App Maker in as planner **sources**: analyzer findings, OSV vulns and PR-review comments become tickets | `server/domains/code-quality.js`, `server/domains/repos.js`, `server/domains/dx-platform.js` (read), `server/lib/concord-code/planner.js` | MID | Pin: a code-quality finding fixture → ticket with `source:"code-quality"`; an OSV advisory fixture → STRONG security ticket | PLANNER | M | CC-PL-03 |

### Group SBX: sandbox (M4, critical path; security project; every ticket gets STRONG + HUMAN review)
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-SBX-01 | M4 | INC-145 closure threat model + data-flow doc | `docs/concord-code/SANDBOX_THREAT_MODEL.md` (new) | STRONG + HUMAN-Dutch sign-off | Doc maps every INC-145 vector to a control and a red-team test id | SANDBOX | M | none |
| CC-SBX-02 | M4 | Server job protocol: `test-run` job kind, content-addressed blob store for repo tarballs, one-time job token, signed result upload | `server/lib/pod-jobs.js` (new kind + blob ref; 256 KiB payload limit stays), `server/lib/concord-code/runner-client.js` (new: `wasm-code-exec.js` is WASM/founder-specific), `server/routes/` new `runner.js` | STRONG | Pins: a job token works for one job only; expiry; a blob hash mismatch is refused; no GitHub token in any job payload (assert) | SANDBOX | L | CC-SBX-01 |
| CC-SBX-03 | M4 | Runner agent: pull loop, heartbeat, per-job workdir, result signing | `scripts/runner/runner-agent.mjs` (new, derived from `scripts/pod-worker.mjs`) | STRONG | Unit pins with a fake server; the agent refuses jobs when `/opt/concord-runner/DISABLED` exists | SANDBOX | M | CC-SBX-02 |
| CC-SBX-04 | M4 | runsc launcher with the §2.3 caps (cap-drop ALL, nobody, ro rootfs, no host mounts, pids/mem/cpu/time, output caps) | `scripts/runner/run-sandbox.sh` (new, layered like `scripts/pod/wasm-sandbox/run-wasm-sandbox.sh`) | STRONG | Red-team subset (CC-SBX-09) passes; shellcheck clean | SANDBOX | M | CC-SBX-03 |
| CC-SBX-05 | M4 | Digest-pinned language images (node 20/22, python 3.12, go, rust, jdk 21) | `scripts/runner/images/*/Dockerfile` (new) | MID | Each image builds reproducibly; a digest manifest is checked in; no image has a shell-in-PATH SUID binary (scan) | SANDBOX | M | CC-SBX-04 |
| CC-SBX-06 | M4 | Egress proxy: registries allow-list, CONNECT to private/link-local/loopback refused after DNS, no DNS except via proxy | `scripts/runner/egress-proxy/` (new; reuse the IP rules of `server/lib/ssrf-guard.js` `isPrivateIpAddress` ported to the proxy config) | STRONG | Red-team: egress to example.com, 169.254.169.254, the runner host's own IP and a DNS-exfil name are all BLOCKED; npm install of a fixture lockfile succeeds | SANDBOX | M | CC-SBX-04 |
| CC-SBX-07 | M4 | Per-tenant dependency cache keyed by lockfile hash | `scripts/runner/cache.sh` (new) | MID | Red-team: tenant B cannot read or poison tenant A's cache (different mount; hash check) | SANDBOX | S | CC-SBX-06 |
| CC-SBX-08 | M4 | `runner_usage` accounting + budget hook | `server/migrations/5NN_runner_usage.js` (new), `server/lib/concord-code/budgets.js` | MID | Pin: a result upload records cpu-s/mem/wall/egress; a user over the sandbox-minutes cap gets `paused: budget` | SANDBOX | S | CC-SBX-02, CC-PL-11 |
| CC-SBX-09 | M4 | Red-team suite as an acceptance gate: escape (`/proc/self/exe` overwrite, mount, ptrace, cgroup `release_agent`, kernel module), fork bomb, egress, DNS exfil, secret read (env, `/proc/1/environ`, cloud metadata, host files), SSRF via proxy, crypto-mining (CPU cap + no pool egress), disk fill, memory bomb, zip bomb and tarball path traversal/symlinks, output flood, sleep past the wall, cross-job dir write | `scripts/runner/escape-tests/` (new, modelled on `scripts/pod/wasm-sandbox/escape-tests/`) | STRONG + HUMAN-Dutch runs on the host | **100% BLOCKED**, recorded in `docs/concord-code/SANDBOX_REDTEAM_RESULTS.md` with the date and runsc version; any non-BLOCKED result keeps the flag off | SANDBOX | L | CC-SBX-04..07 |
| CC-SBX-10 | M4 | Runner receipts: signed with `attestReceipt`, verified server-side; label EXECUTED only with a valid receipt | `server/lib/concord-code/gates.js`, `server/lib/receipts/attest.js` (use) | MID | Pin: a forged or modified result fails `verifyAttestation` → label stays TYPECHECKED | SANDBOX | S | CC-SBX-02 |
| CC-SBX-11 | M4 | Staged roles (founder → beta allow-list → all) + kill switch + audit line per run | `server/lib/concord-code/runner-client.js`, `server/lib/concord-code/flags.js` (new) | MID | Pins: a member is refused while the stage is `founder`; one audit line per run, with code sha only | SANDBOX | S | CC-SBX-02 |
| CC-SBX-12 | M4 | Host provisioning runbook (Linux VM, Docker + runsc, unattended upgrades, outbound firewall, no Concord secrets) | `docs/concord-code/RUNNER_HOST_RUNBOOK.md` (new) | HUMAN-Dutch + MID writes the doc | Runbook dry-run on the host; `runsc --version` recorded | SANDBOX | M | Q1 |

### Group RV: re-verify + receipts (M5), shared pattern "replay the original repro"
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-RV-01 | M5 | Pin protocol: run pin on pristine (must FAIL) then on fix (must PASS), both in sandbox | `server/lib/concord-code/gates.js` | STRONG | Pin: a pin that passes on pristine is rejected as `pin_not_failing`; FPV is set only when both legs hold | REVERIFY | M | CC-SBX-10 |
| CC-RV-02 | M5 | Batch suite in sandbox before release from hold | `server/lib/concord-code/lanes.js` | MID | Pin: a batch whose suite fails returns to the lanes with `kickback:{reason:"suite_failed"}` | REVERIFY | S | CC-RV-01 |
| CC-RV-03 | M5 | Repro recipes beyond Concord lenses: `cli` (command + expected output), `http` (start the app in the sandbox, request, assert), `test-id`, `playwright` (headless Chromium in the image); classifier FIXED / STILL_FAILING / NEEDS_HUMAN (walker semantics) | `server/lib/concord-code/reverify.js` (new: the walker is Python on the box and Concord-specific), `scripts/runner/images/playwright/Dockerfile` (new) | STRONG | Pins: each recipe kind against fixtures; `--apply-status` only promotes FPV → VERIFIED | REVERIFY | L | CC-RV-01 |
| CC-RV-04 | M5 | Change receipt: patch hash + pin results + runner receipt + cockpit step receipts, attached to the ticket and the push proposal | `server/lib/concord-code/receipts.js` (new; it composes `attest.js`, adding no crypto) | MID | Pin: the receipt verifies; tampering with any field fails | REVERIFY | S | CC-RV-01 |

### Group MEM: memory (M6; seed ingest starts in parallel at M1)
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-MEM-01 | M6 | Seed extractor: pinned commit's `audit/fix-list/` + records + fix commits (`git log` of `fixed_commit` ids) + RCA docs → candidate records | `scripts/concord-code/seed-extract.mjs` (new, offline) | MID | Pin on a fixture slice: a record carries ticket, root_cause_group, fix_note, diff summary, pin test path | MEMORY_SEED | M | CC-PL-02 |
| CC-MEM-02 | M6 | Scrub pass (hard gate): secrets (provider key patterns, `csk_`, JWTs, PEM, high-entropy strings), internal hostnames/IPs/ports, absolute paths (`/Users/`, `/workspace/`, `~/.zuko`, `~/.hermes`), emails, user ids and QA account names, tmux/seat names, evidence paths; anything not on the allow-list is redacted | `scripts/concord-code/seed-scrub.mjs` (new; it consolidates the rules of `server/lib/log-access.js` `redactLogValue`, `server/lib/runtime/sister-homes.js` `stripSecrets` and `server/lib/chronicle/compose.js` `scrubSecrets`, none of which covers hostnames or paths) | STRONG + HUMAN-Dutch sample sign-off | Pins: a planted-secrets fixture → 0 survivors; two independent passes (the rules pass plus a second, entropy-only pass) both report 0; Dutch signs a 50-record random sample | MEMORY_SEED | M | CC-MEM-01 |
| CC-MEM-03 | M6 | `codeFailureSignature` normaliser | `server/lib/runtime/execution-ledger.js` (add an export next to `failureSignature`) | MID | Pin: the same TypeError with different line numbers/paths → same signature; a different error class → a different one | MEMORY_SEED | S | none |
| CC-MEM-04 | M6 | Seed DTU writer: type `fix-pattern`, creator `__CONCORD__`, visibility shared-readonly | `scripts/concord-code/seed-load.mjs` (new), `server/lib/dtu-store.js` (use) | MID | Pin: load into a mem DB; a user write to a seed DTU is refused; export of seed DTUs follows the SEC-export rules (`audit/fix-list/reports/SEC-export-system-dtu-leak-2026-11-09.md`) | MEMORY_SEED | M | CC-MEM-02, CC-MEM-03 |
| CC-MEM-05 | M6 | Retrieval before each fix: signature + embedding match → ≤ 8 Evidence items (`source:"memory"`, ≤ 240-char snippets) in the cockpit step packet | `server/lib/cockpit/context-packet.js`, `server/lib/concord-code/memory.js` (new) | STRONG | Pin: a ticket with a known signature gets the seed pattern in its packet; the packet stays ≤ 2,500 est. tokens | MEMORY_SEED | M | CC-MEM-04 |
| CC-MEM-06 | M6 | Private pattern learner (from that user's VERIFIED fixes only) | `server/lib/concord-code/memory.js` | STRONG | Pin: an FPV-only fix creates no pattern; a VERIFIED fix creates one owned by the user | MEMORY_PRIVATE | M | CC-MEM-05, CC-RV-03 |
| CC-MEM-07 | M6 | Tenant-isolation suite | `server/tests/concord-code/memory-isolation.test.js` (new) | STRONG | Pins: B's retrieval never returns A's private patterns (1,000 randomised queries); seed is read-only to all; packs are visible only after a licence | MEMORY_PRIVATE | M | CC-MEM-06 |
| CC-MEM-08 | M6 | Feedback weights: reopen ×0.5, re-verify boost, floor | `server/lib/concord-code/memory.js` | CHEAP | Pin: weight sequence over the events | MEMORY_PRIVATE | S | CC-MEM-06 |
| CC-MEM-09 | M6 | Structured `kickback` field (records schema) + offline backfill from the ~56 bridge mentions | `audit/fix-list/` schema doc on #2356, `scripts/concord-code/kickback-backfill.mjs` (new) | CHEAP | Pin: the parser extracts `{ticket, by, reason, at}` from fixture bridge lines | none | S | none |
| CC-MEM-10 | M6 | Fleet-only: claim heartbeat file + bridge NOTE after 30 min of silence | `~/.zuko/quality/bin/` (fleet tooling, outside the repo; Zuko-owned) | MID | Dry-run on a copy of the bridge: a stale claim produces exactly one NOTE | none | S | none |

### Group PACK: coding-pattern packs (M7)
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-PACK-01 | M7 | `coding-pattern` DTU type + validator on `concord-dtu-pack/v1` | `server/lib/dtu-portability.js` (`validateEnvelope`), `server/lib/concord-code/pattern-type.js` (new) | MID | Pin: a valid pack round-trips through `parsePack`; a tampered pack is rejected | PACKS | S | CC-MEM-06 |
| CC-PACK-02 | M7 | Efficacy record from ledger events (applied/held/reverified/reopened/repos) | `server/lib/concord-code/efficacy.js` (new) | CHEAP | Pin: event fixture → counts | PACKS | S | CC-PACK-01 |
| CC-PACK-03 | M7 | Listing gate: ≥ 5 VERIFIED across ≥ 2 repos + sandbox replay of every pin → `pattern_replayed` | `server/lib/marketplace-verification.js` (new state), `server/lib/concord-code/pack-list.js` (new) | STRONG | Pins: below the threshold → refused with the counts; a replay failure → refused; a pass → state `pattern_replayed` | PACKS | M | CC-PACK-02, CC-RV-01 |
| CC-PACK-04 | M7 | Anti-exfiltration sanitiser + winnowing overlap check (≤ 15%/file) + secret scan + seller byte preview | `server/lib/concord-code/pack-sanitize.js` (new) | STRONG | Pin: a fixture pack embedding 40 lines of a private file is refused; a renamed/minimised example passes | PACKS | M | CC-PACK-01 |
| CC-PACK-05 | M7 | Attribution by derivation proof → `registerCitation`; purchase → `distributeRoyalties` | `server/lib/concord-code/pack-list.js`, `server/economy/royalty-cascade.js` (use) | STRONG | Pin: a seed-derived pack sale of 100 CC → `__CONCORD__` 10.5, fee 5.46, seller 84.04; with an extra user ancestor the cap holds | PACKS | M | CC-PRE-09, CC-PACK-03 |
| CC-PACK-06 | M7 | Buyer import = private, read-only, non-resellable licence | `server/lib/concord-code/memory.js` | MID | Pin: a buyer can retrieve the pattern; a re-list attempt is refused unless it is a new pattern with its own efficacy | PACKS | S | CC-PACK-05 |

### Group UI: Fix pipeline mode in the Code lens (M3, M5–M8), shared pattern "server-event-driven panels, no timers"
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-UI-01 | M3 | Add `pipeline` to `CodeExtras` (⌘5 "Fix pipeline"), dynamic import | `concord-frontend/components/code/CodeApp.tsx`, `concord-frontend/components/code/pipeline/FixPipelinePanel.tsx` (new) | CHEAP | Vitest: the tab renders only with the flag; it does not load in the default chunk | UI | S | CC-PL-09 |
| CC-UI-02 | M3 | Request composer → planner preview (edit/drop tickets; premise results shown) | `concord-frontend/components/code/pipeline/RequestComposer.tsx` (new) | MID | Vitest: dropped premise tickets show their reason; Start is disabled until ≥ 1 ticket | UI | M | CC-UI-01 |
| CC-UI-03 | M3 | Ticket board (status columns, grouped by root cause, tier badge) | `concord-frontend/components/code/pipeline/TicketBoard.tsx` (new) | MID | Vitest from a fixture event stream | UI | M | CC-UI-01 |
| CC-UI-04 | M3 | Live lane view on cockpit SSE (`cockpit:run/step/confirm`), heartbeat dots, red die-loudly state | `concord-frontend/components/code/pipeline/LaneView.tsx` (new), `RunCard` from CKPT-17 (reuse) | MID | Vitest: a `claim_failed` event turns the lane red with the text "worker stopped; re-queued" | UI | M | CC-UI-03 |
| CC-UI-05 | M3 | Diff + verification label + receipt drawer | `concord-frontend/components/code/MonacoDiffViewer.tsx` (reuse), `MultiFileAgentReview.tsx` (reuse), `concord-frontend/components/code/pipeline/ChangeCard.tsx` (new) | MID | Vitest: the label comes from the server field only; EXECUTED never renders without a receipt id | UI | M | CC-PL-12 |
| CC-UI-06 | M3 | Batch hold/release + governed push / Concord-project apply | `concord-frontend/components/code/PushProposalsPanel.tsx`, `pipeline/BatchBar.tsx` (new) | MID | Vitest: release is disabled while any ticket in the batch is not FPV | UI | S | CC-PL-13 |
| CC-UI-07 | M6 | "Seen before" memory evidence per ticket (seed vs private badges) | `concord-frontend/components/code/pipeline/MemoryEvidence.tsx` (new) | CHEAP | Vitest | MEMORY_SEED | S | CC-MEM-05 |
| CC-UI-08 | M7 | Pack builder + listing (efficacy, replay status, byte preview) | `concord-frontend/components/code/pipeline/PackBuilder.tsx` (new) | MID | Vitest: the List button is disabled until `pattern_replayed` | PACKS | M | CC-PACK-03, CC-PACK-04 |
| CC-UI-09 | M8 | Metrics panel | `concord-frontend/components/code/pipeline/MetricsPanel.tsx` (new) | CHEAP | Vitest from fixture metrics | METRICS | S | CC-MET-01 |

### Group MET: proof (M8)
| id | M | title | files | class | acceptance | flag | size | depends_on |
|---|---|---|---|---|---|---|---|---|
| CC-MET-01 | M8 | Metrics: cost per VERIFIED fix (tokens × tier price + sandbox minutes), reopen rate, throughput per 5 h, FPV→VERIFIED lag | `server/lib/concord-code/metrics.js` (new) | MID | Pin: fixture ledger → exact numbers | METRICS | S | CC-RV-03 |
| CC-MET-02 | M8 | Dogfood benchmark: 50 Concord OPEN tickets through the product vs fleet baseline (72 FPV/5 h, 0 VERIFIED) | `docs/concord-code/BENCHMARK.md` (new) | HUMAN-Dutch + STRONG | The report states VERIFIED count, reopen rate, cost/verified fix and throughput, with the run receipts | METRICS | M | CC-MET-01 |

**Batching for Haiku/Muse-style lanes (shared fix pattern, parallel-safe).**
- **Lane A (Muse MID)**: CC-PL-01/02/04/05, CC-PL-10/11, CC-MEM-03/08/09, CC-PACK-02. Ledger and data plumbing.
- **Lane B (Claude STRONG)**: CC-PL-03/07/09/12/13, CC-RV-01/03, CC-MEM-05/06/07, CC-PACK-03/04/05. Engine and security logic.
- **Lane C (STRONG + HUMAN)**: CC-SBX-01..12. Sandbox; **starts at M1** so it lands with M3.
- **Lane D (Haiku CHEAP → MID)**: CC-UI-01..09, CC-PL-08/14, CC-PRE-08 relabel. Frontend.
- ✅ Parallel-safe across lanes. Inside Lane B, CC-PL-07 and CC-PL-12 both touch cockpit executor/gates, so run them in sequence.
- **Balance** (S=1, M=3, L=8 points): A ≈ 22, B ≈ 41, C ≈ 38, D ≈ 20. Give Lane B two Claude seats, or move CC-MEM-07 and CC-PACK-04 to Muse after review, so B and C finish together.

---

## 5. Risks

| Risk | Kind | Mitigation | Test |
|---|---|---|---|
| Sandbox escape | security | gVisor + cap-drop + nobody + ro rootfs + no NIC; runner host holds no secrets; pull-only | CC-SBX-09 red-team, 100% BLOCKED gate; re-run on every runsc upgrade |
| SSRF through the proxy or connectors | security | Proxy refuses private ranges after DNS; registries only; test phase has no network | CC-SBX-06 red-team cases |
| Tenant leak (memory, cache, runs) | security | Per-tenant cache; ownership checks on every read; seed read-only | CC-MEM-07 (1,000 randomised queries), CC-SBX-07 |
| Pack exfiltration of private code | security | Sanitiser + winnowing overlap + secret scan + byte preview | CC-PACK-04 fixture |
| Self-approval / model pushes to GitHub | security | Cockpit strips model-written approval (CKPT-13); push only through `approveProposal` after a human click | Existing CKPT-13 pins + CC-PL-13 double-approve pin |
| Seed leaks Dutch/internal data | security | Hard scrub gate, 2 passes + sample sign-off; flag off until signed | CC-MEM-02 |
| Fake "verified" | correctness | Labels come from server receipts only; pin must fail on pristine | CC-RV-01, CC-UI-05 |
| Wrong pattern applied (memory misleads) | correctness | Retrieval is evidence, never an auto-apply; reopen decay | CC-MEM-08; reopen-rate metric |
| Cost overrun | product | Per-user tier budgets, pause not fail; CHEAP first; sandbox minutes capped | CC-PL-11, CC-SBX-08 |
| Slow lanes (local models) | product | STRONG via BYO/high_power; honest "strong tier unavailable" label on fallback; batch-and-hold hides per-ticket latency | CC-MET-01 throughput |
| #2356 is a giant PR (850+ commits) | process | Ask Dutch for a cockpit-only slice PR (server/lib/cockpit, migration 501, tests, docs) as the merge path; build everything here behind flags on top of #2356 meanwhile | CC-PRE-01; CI on the slice |
| Disk on the Mac | process | No runner on the Mac; no `next build`; builders use sparse worktrees | Runbook check |

---

## 6. Cost estimates (ranges; assumptions stated)

**Assumptions.** The 72 FPV per 5 h figure is for *easy UI* tickets on one Claude seat (haiku-lane now shows 118 FPV across 17 batches, `haiku-lane/STATUS.md`). Product tickets here are harder. Assumed time per ticket including review: S ≈ 0.5 h, M ≈ 1.5 h, L ≈ 4 h of model wall time. Muse takes MID and CHEAP; Claude takes STRONG. One Claude 5-hour window is "1 W".

| Milestone | Tickets (S/M/L) | Claude (STRONG) | Muse (MID/CHEAP) | Dutch hours |
|---|---|---|---|---|
| M0 | 9 (3/5/1) | 1–2 W | 1 W | 4–8 (merge, desk run, live re-verify, extensions decision) |
| M1 | 6 (1/4/1) | 1–2 W | 1–2 W | 1–2 |
| M2 | 6 (2/3/1) | 2–3 W | 1–2 W | 1–2 |
| M3 | 10 (4/6/0) | 1–2 W | 2–3 W | 2–3 (push on a test repo) |
| M4 | 12 (3/6/2+) | 4–6 W | 1–2 W | 8–12 (host, threat-model sign-off, red-team run) |
| M5 | 4 (1/1/1) | 2–3 W | <1 W | 1–2 |
| M6 | 11 (4/7/0) | 2–3 W | 2 W | 3–5 (scrub sample sign-off) |
| M7 | 7 (2/4/0) | 2–3 W | 1 W | 1–2 |
| M8 | 3 (2/1/0) | 1 W | <1 W | 2–3 |
| **Total** | **≈ 68** | **16–25 W** | **10–14 W** | **23–39 h** |

**Per-user runtime cost (product).**
- **Tokens per ticket**: CHEAP 10–25k, MID 30–80k, STRONG 80–250k (in + out; assumption to be replaced by CC-MET-01 measurements). Under BYO the user pays their provider. On platform-default local models the cost is compute capacity, not dollars, because brains run on the Mac fallback while RunPod is unfunded.
- **Sandbox**: a typical test run is 1–5 min on 2 vCPU, a batch suite 3–20 min.

**Infra.**
- **Runner host.** One Linux VM with 8 vCPU / 16–32 GB / 200 GB NVMe gives 4 concurrent sandboxes, roughly 50–200 runs/hour. Assumed cost **$40–$150/month** (unverified; depends on provider). Fixed cost dominates at beta scale, and the marginal cost per run at full use is under $0.01.
- **Firecracker v2** would need bare metal at about 2–4× that.
- **Storage**: the blob store for tarballs, with a 24 h TTL, needs ≤ 50 GB on the runner host. No growth on the Mac.

---

## 7. Positioning vs Claude Code, Codex and Devin

One agent loop holds the whole task in one context. It fixes what it sees and reports success itself, and every session starts from zero.
- **Concord Code splits the work.** A planner writes tickets, and a premise check kills phantom work before any spend. In the fleet ledger, "premise did not match" was a common kick-back.
- **The cheap tier does the mechanical bulk**, and the strong tier is spent only where it changes outcomes.
- **Every change must show a failing-then-passing test in a sandbox**, and **nothing is VERIFIED until the original repro re-runs** (`close_rule`).
- **The memory compounds.** Every VERIFIED fix becomes retrievable, starting from 1,752 fix notes, 335 root-cause groups and 415 commits that no competitor has.

**The metrics that prove it** (CC-MET-01/02):
1. cost per VERIFIED fix;
2. reopen rate;
3. VERIFIED throughput per 5 h window;
4. FPV→VERIFIED lag.

**The honest gap today.** The fleet produces about 72 FPV per 5 h on easy tickets, but **0 VERIFIED** in the ledger (1,734 FPV / 854 OPEN at 12:40 PM ET). Until M5's re-verify runs, the pipeline's own numbers would be FPV, and the plan does not claim otherwise.

---

## 8. Corrections to the brief, and notes

1. The PR #2356 head is now `e04823891` (haiku-lane records H5/H15, 3:51 PM ET), not `cab5e7790`.
2. The highest migration on #2356 is **503** (`503_player_mail_parent.js`), and cockpit is 501. New migrations take the next free number, confirmed at build time.
3. The haiku lane finished all batches: 118 FPV ids, 57 OPEN-with-reason (`~/.zuko/remaining-work/haiku-lane/STATUS.md`, 3:51 PM ET).
4. INC-75 and INC-77 **have code fixes and pins in the live tree**. What is missing is the live re-verify (CC-PRE-05).
5. `code-push-governance.js` proposals are **in-memory**, so batch-and-hold needs durable proposals (CC-PL-13).
6. `skill-marketplace.js` `purchaseSkill` has money-correctness defects (CC-PRE-09), and the pack economy depends on that fix.
7. `failureSignature` hashes only `tool|reason|worker` (CC-MEM-03).
8. The ConKay `fetcher.js` has no SSRF guard. That doesn't affect this plan but does affect PLAN-CONKAY-SENTINEL RS-04.
9. Running a user's eslint config on the host is code execution, so §2.4 handles it.
10. PR states for #2170 and #2054 were **not checked**, because `gh` is disallowed in this run.
11. Bash in this run allowed only `cd`, `ls`, `wc` and the listed `git --no-optional-locks` verbs, so all reads were Read/Grep/Glob plus git show/grep/ls-tree/log.

---

## 9. What I read (audit trail)

- **Brief and state file:** `~/.zuko/remaining-work/opus-plans-2026-11-13/OPUS_BRIEF_CODE_CONKAY_2026-11-13.md`, `CONCORD_CODE_CONKAY_STATE_2026-11-13.md`, `run.sh`.
- **Cockpit on `origin/fix/audit-sweep-20261110`:** `docs/cockpit/ARCHITECTURE.md`, `PLAN.md`, `ROLLOUT.md`, `tickets/C-surfaces.md` (CKPT-16..20); `ls-tree server/lib/cockpit/` (35 files), `server/migrations/` (up to 503).
- **Ledger on #2356:** `audit/fix-list/` tree; ticket and record lines for FIX-agents-010, FIX-app-maker-001, FIX-dx-platform-011, FIX-engineering-010, FIX-physics-003/004.
- **Live tree:**
  - `server/domains/code.js` (lines 95-170, 700-760, 1004-1060, 2700-2760);
  - `server/lib/wasm-code-exec.js` (1-80), `server/lib/pod-jobs.js` (1-60), `scripts/pod/wasm-sandbox/run-wasm-sandbox.sh` (1-60), `scripts/pod/wasm-sandbox/escape-tests/`;
  - `server/tests/inc-145-code-exec-gate.test.js` (1-72), `docs/adr/010-pyodide.md` (60-99);
  - `server/lib/code-push-governance.js` (1-60), `server/lib/runtime/execution-ledger.js`, `server/lib/byo-router.js` (1-30, 225-265);
  - `server/lib/skill-marketplace.js`, `server/lib/royalty-solvency.js`, `server/economy/royalty-cascade.js` (1-64, exports), `server/lib/marketplace-verification.js` (1-60), `server/lib/dtu-bridge/pack-envelope.js`, `server/lib/dtu-portability.js` (exports);
  - `server/domains/appmaker.js` (1207-1256), `server/domains/dx-platform.js` (700-740);
  - `concord-frontend/components/code/CodeApp.tsx` (1-60), `ActivityBar.tsx` (ids);
  - `wc -l` on every cited file; export greps on `ssrf-guard.js`, `mission-planner.js`, `macro-dag.js`, `code-retrieval.js`, `brain-router.js`, `repair-memory-store.js`; redaction helpers grep.
- **Fleet:** `~/.zuko/remaining-work/haiku-lane/{run.sh,agents.json,STATUS.md}`, `~/.zuko/quality/DEPLOY-NOTES.md` (disk, launchd, pod notes).
- **Not read** (by rule or unavailable): `server/data`, `concord.db`, `~/.zuko/secrets`, `~/.hermes`, any `.env`; the box walker (`/workspace/...` is not reachable from this Mac session); GitHub PR pages (`gh` disallowed).
