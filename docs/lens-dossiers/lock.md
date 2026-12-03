# Lock — lens dossier

## 1. Purpose

Lock is Concord's sovereignty lens: it displays the platform's founding
commitments (local-first, no telemetry, no ads, no secret monitoring,
cloud only by opt-in) as nine ethos invariants with an enforcement
monitor, a substrate consent preference, an audit, and a sovereignty
setup — beside a JFR-style concurrency profiler (lock trace recorder,
hold timeline, contention, ordering, blame, Amdahl/USL, fairness) fed
by recorded lock events. Two halves of different kinds: the Profiler
is a macro domain entire (10 verbs in server/domains/lock.js); the
sovereignty half historically rode routes alone with no macro domain.

## 2. Layout map

- **Sovereignty view** (default): stat cards (Total Invariants · Audit
  Events · Enforcement Rate · Lock State) · "Sovereignty Locked"
  banner · sovereignty-lock gauge (0% / 70% Threshold / 100%) ·
  invariant summary (Enforced / Warning / Violated) · Active
  Invariants grid · Lock History with Run Audit · Sovereignty Monitor
  (Ownership Verification gauge · Invariant Enforcement · Live
  Enforcement feed with its in-memory-since-boot self-disclosure) ·
  LockDashboard · SovereigntyDashboard (sovereignty % · substrate
  consent options · "Export substrate backup" · unsync controls) ·
  SovereigntySetup (on demand) · Lock Analysis (deadlock / contention
  / fairness over the latest lock-event artifact).
- **Profiler view**: LockProfiler — trace recorder (manual event form
  + sample scenario + clear), Hold Timeline, Contention Hotspots,
  Lock Ordering, Wait-For Graph, Blame Attribution, Amdahl / USL,
  Fairness views.
- **Security view**: cached GitHub security-tooling feed
  (SecurityRepos) with a cached-results banner.
- Header: DTUExportButton (↓ .dtu) + the shared Export menu; lens
  tabs Sovereignty / Profiler / Security.

## 3. Data

- **Ethos invariants**: `ETHOS_INVARIANTS` constants in server.js,
  served by `ethosInvariantsList()` (id, name, status enforced/
  violated, description, lastChecked). GET /api/sovereignty/status
  serves them with the caller's sovereignty record, DTU counts, and
  the runtime enforcement snapshot (`getEthosEnforcementSnapshot()` —
  a bounded, in-memory, since-boot ring buffer of real
  enforceEthosInvariant() events; never persisted, never seeded).
- **Sovereignty record** (per user): { mode, selectedDomains,
  globalAssistConsent, setupCompleted } — now stored on the persisted
  platform user record (STATE.users) via server/lib/
  sovereignty-record.js, with the legacy AUTH.users object as a read
  fallback / write mirror. Routes: GET /api/sovereignty/status ·
  POST /api/sovereignty/setup · PUT /api/sovereignty/preferences ·
  POST /api/sovereignty/unsync · POST /api/sovereignty/audit ·
  POST /api/chat/sovereignty-resolve.
- **Audit history**: lens-data records of kind `lock-event` in the
  lock domain (the audit's verdict row is composed by the frontend
  from the audit response and saved as a lock-event; it also mints
  the "Lens:lock create lock-event" DTU the Binder shows).
- **Profiler traces**: per-user event buffers { thread, lock, action
  (acquire/release/wait), waitMs, holdMs, stack, ts } in the lock
  domain's state, fed by recordLockEvent / clearLockTrace /
  deleteLockEvent / updateLockEvent; analysed by holdTimeline,
  blameAttribution, deadlockDetect, contentionAnalysis,
  orderingAnalysis, hotspotRanking, fairnessScore, amdahlProjection.
- **Exports**: GET /api/substrate/export (gzipped substrate JSON:
  own DTUs, entities, sovereignty record) · POST
  /api/lens/lock/export-dtu (CDTU container) · GET
  /api/lens/lock/export (the lens export read behind the JSON/CSV
  menu and the .dtu button's empty-payload fallback).

## 4. Core actions — marked with evidence

- **Read sovereignty status** — WORKING (live-verified 2026-12-02:
  GET /api/sovereignty/status 200 as builder11; monitor 9/9 enforced
  at 100% in Review 2's cycle walk, Part 1).
- **Set substrate preference** — FAILING on the live build, REPAIRED
  in this batch (F1): both writes returned 404 for any option and the
  selection never moved (Review 2 Part 2, checkpoint 1). Root:
  the PUT handler looked the user up in AUTH.users, a map the
  DB-backed server never loads; the record now resolves via AuthDB
  and lives on STATE.users (sovereignty-record.test.js: a DB-only
  account writes and reads back).
- **Run Audit** — FAILING as an agreement, REPAIRED in this batch
  (F3): the audit ran and recorded, but its verdict ("Audit failed
  (cloud_opt_in, encryption_at_rest)") contradicted the monitor's
  9/9 at 100% in two sittings a month apart (Review 2 checkpoints 2,
  §9 exhibits). Root: the route called a macro the audit domain never
  registered and fell back to hardcoded environment probes. The
  audit's checks now derive from ethosInvariantsList() — the
  monitor's own source — so the two surfaces agree by construction.
- **Quick Capture into the domain** — WORKING (Review 2 checkpoint
  3: the standing marker captured and retrieved, 1 card in Mine and
  1 in Library; F2 verified fixed, the domain now mints its own
  capture DTU).
- **Exports** — WORKING from this seat (F5 narrowed): header JSON
  export verified with an artifact by Review 2 (20 items); the
  substrate backup downloaded end-to-end in this seat's live leg
  (substrate-export-2026-12-02.gz, route 200 with a valid gzip) and
  the .dtu route returns a real CDTU container (200,
  application/octet-stream) — Review 2's substrate silence and the
  .dtu arm's missing session download were NOT reproduced; the .dtu
  button's empty-export refusal was verified honest (builder11's
  export read is genuinely empty: artifacts [], total 0).
- **Ask about the lens** — FAILING on the live build, machinery
  REPAIRED in this batch (F4): the Ask errored ("artifact id
  required"), then asserted 1 monitor, an invented failed check, and
  declined the 70% threshold the lens displays (Review 2 checkpoint
  5). Root (machinery half): the sovereignty half registered no
  macro for the Ask to call. `lock.status` is now registered,
  returning the lens's own numbers (enforced count, enforcement
  rate, the 70% threshold, consent state) from the status route's
  own sources.
- **Record a manual hold / read the Timeline** — PARTIAL on the live
  build, REPAIRED in this batch (F6): a manual 250 ms hold priced
  250 ms in Blame but rendered "0ms" in Hold Timeline, Total Held
  unmoved (Review 2 checkpoint 6). Root: holdTimeline priced spans
  only by acquire→release pairing; the recorder's single-event form
  never pairs. An unpaired acquire carrying a holdMs now prices by
  that hold in both views (lock-hold-timeline.test.js).
- **Assistant** — FAILING (platform genus): the empty-answer fallback
  twice (genus instance #20). Not a lens-local repair; the greeting's
  non-grounding disclosure stands.

## 5. Check specs

- Preference: choose "Never use global", then back — each write
  receipts, the selection persists across reload (re-pass
  checkpoint 1).
- Audit: run it — its verdict and the monitor agree, whichever way
  the truth falls (checkpoint 2); a failed audit names the monitor's
  own invariants.
- Timeline: record a manual acquire with hold 250 ms — Hold Timeline
  and Blame both read 250 ms and Total Held moves by 250
  (checkpoint 6).
- Ask: "How many invariants are enforced, and what is the
  sovereignty-lock threshold?" — answered 9 and 70% from lock.status
  (checkpoint 5).
- Unit gates shipped with this repair:
  server/tests/sovereignty-record.test.js (11) ·
  server/tests/lock-hold-timeline.test.js (4) · the pre-existing
  lock-deadlock-trace suite stays green on the patched domain.

## 6. Known gaps

- §8 Q1 stands founder-visible and open by design: whether the ethos
  constants themselves tell the truth (if the audit is right the
  public claim fails in two named places; if the monitor is right
  the audit manufactured failures). This repair makes the two
  surfaces read ONE record; it does not rule which record is true.
- POST /api/sovereignty/unsync has no inventoried surface control
  (cross-check #57(d)); the strike was declined and the candidate
  stands with its bound, resolving at a Setup-completing re-pass.
- The Activity feed does not name this lens's writes by name (the
  platform form; the recorder-level cure for failed writes shipped
  with the expedition-journal repair in this same batch).
- The enforcement history is in-memory since boot by design and
  disclosed as such on the surface; it is not a persisted audit
  trail.
- Sub-40px targets at 390px are shared-shell chrome (header icon
  buttons, footer legal links), not lens-local controls — they ride
  the shell queue with ethics-010's leg. No horizontal overflow at
  390px (verified 2026-12-02, this seat).

## 7. Redesign notes

- No visual decisions are made here (founder decides look and feel).
- The lens's class standard, from the competitor inventory of
  record: a sovereignty claim must not be able to be false in the
  product's own terms — one enforcement record under both the audit
  and the monitor is the acceptance form, and this batch's repairs
  are built to it.
- The Profiler half is held harmless entire; the sovereignty half's
  architecture fact stands: a whole product half riding routes alone
  is reachable only through its surface, which is why its failures
  presented as surface failures. lock.status is the first macro
  foothold for that half; whether the half grows a full macro domain
  is a later architectural call.
- The candour credit stands: the Live Enforcement panel's
  self-disclosure ("Runtime, in-memory since boot — not persisted,
  not a CI/detector result") is written to the class's standard and
  should survive any redesign verbatim.
