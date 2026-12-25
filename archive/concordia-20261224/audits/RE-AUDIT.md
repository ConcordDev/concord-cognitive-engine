# Concordia integration pass — independent re-audit (2026-12-24 night)

Ramaj ordered another pass "until everything is top notch quality"; this
re-audit re-derived the builder's claims from source, reran suites, executed
the consumer dispatch live, and re-judged the double-check's exact
49-ticket sample. Read-only on code; nothing fixed/committed/pushed.
Worktree left clean at `6b6eccecf4`; live main re-verified `854033d3a8`
(ls-remote, unmoved, = merge-base, zero overlap/conflict prediction today).
Deps symlink used for test/dispatch runs and removed; tree clean after.

## Verdict first, plain

**Trust it with named defects. The integration pass fixed the concealment
and built a real server consumer — it did not make 217 acceptances met,
and the client still does not play these systems.**

What genuinely improved, verified by execution not logs: 125 systems are
reachable through one authenticated, flag-gated dispatch
(`concordia:system` gateway + concordia domain action, both mounted in
`server/server.js` via godot-gateway/unity-bridge and domain registry).
Flag-off refusal 125/125, flag-on empty-input sweep: 75 ok / 50 named
refusal / **0 system_failed**, identity-spoof sweep over every system/action
produced no ok-echo of spoofed ids, money guard blocks direct and nested
ccMoved/moneyMoved > 0, unknown system/action/auth refusals exact. Orphan
recount exact: 19 server import-orphans, same 19 names, all classified;
C# Aura stem-orphans 0. Status labels are now honest in the sample:
32 of 49 sampled tickets sit partial, including all 5 formerly not-met
and 16 of 25 formerly thin. Thinning inside "done" fell from
**30/38 sampled done (79%) to 9/17 sampled done (53%)** — same sample,
same basis — and the remaining thin-done are wired-but-unproven rather
than orphaned.

What "top notch" still does not mean here, three material defects:

1. **Client adoption is probe-only.** No Unity C# sends `concordia:system`
   (grep over apps: only comments in composition files). C# "wiring" is
   `ConcordiaAuraComposition.OnHello()` invoking each enabled descriptor's
   Probe once, discarding the result, printing a HUD count line; plus
   vendor/storefront panels. A player cannot reach the 125-system catalog
   from the Unity client today. Server dispatch is real; gameplay
   consumption is the next queue, exactly as the builder's caveat admits
   ("client presentation adoption … remains future work") — but then
   "every orphan is wired" is true only as import/descriptor wiring, not
   as in-game wiring. Landing PRs must say so.
2. **Probe claim overstated.** Builder: "169 wire probes invoking
   behaviour beyond typeof". Recount of all 183 descriptors (62+31+70+20,
   14 library, unique tickets/types): of 169 wire probes, **113 invoke a
   method** (112 method-call + 1 construct+call), **56 are const/property
   reads** (e.g. `StorefrontPanel.Enabled`, `AttackTokens.Max…Proposal`
   constants, census counts). Beyond typeof: yes. Invoking behaviour:
   113/169, not 169/169.
3. **"Done-headless" remains a convention, not acceptance met.** The 9
   formerly-thin tickets still labelled done (AN-F23, SY-C14, SY-G05,
   SY-C36, CP-INT-01, SY-W34, SY-C32, CP-W20, SY-C02) have literal
   acceptances that are PlayMode/render/online/in-game ("fire in the
   Grid; Court refusal logged", "online GET ok", "bar = logged hp",
   "20 swings → 0 double hits (PlayMode)", "reached only by the
   waystone"). Five are catalog-wired with real refusals (firearms,
   sere-settlements waystone-unattuned, hitched-wagon, rest-retry,
   swing-registry — executed above); four are C#-probe-only and not in
   the server catalog (AN-F23, SY-C14, CP-INT-01, SY-C32). Fresh seeded
   sample of 12 done tickets from B6–B16 repeats the pattern: 10/12
   catalog-wired, literal acceptances (build→equip→fire, discover 2
   gates + travel + relaunch, HUD shown, settlement plaza/gate/≥12
   buildings/≥2 interiors) unmet headless; CP-W12 and SY-C32 done but
   not in catalog. Either the PRs state the convention explicitly
   (headless side complete, acceptance proof riding runner/editor), or
   these relabel partial like SY-C01/CI-04 did. Current labels are
   defensible only under the stated convention.

Send-back list if Ramaj's bar is playable top-notch rather than
landable headless: (a) Unity `concordia:system` client send/receive path
+ HUD/player consumers for slice systems (combat/quest/store first);
(b) probe→consumer adoption for the 56 const-read descriptors or
relabel them library; (c) SY-C32/CP-W12 catalog wiring or partial
relabel; (d) runner/EditMode session (C# still never compiled).
None of these block landing flag-off; all block calling it done.

## Systematic re-derivation

| Claim | Result |
|---|---|
| Head 6b6eccecf4, 25 integration commits, 296 total | Verified exact (rev-list) |
| Cumulative 1,574 files +58,336/−106; integration 42 files +7,974/−23 | Verified exact (diff shortstat both ranges) |
| Main 854033d3a8 unmoved, zero overlap | Verified (ls-remote end of audit; merge-base = main) |
| Status 217 done / 52 partial / 1 partial-blocked, 270 unique, editor-56 empty | Verified exact; 23 rebuilt rows labelled in-row; all 270 hashes now in ancestry (92 stale-hash defect fixed) |
| Server orphans 141→19 named, unexplained 0 | Verified exact by import graph: 19 names identical to builder list (13 library + 2 test-only + PF-05 measurement + creature-gore/wound-states/mature-notice). Mention-basis orphans 5. Mature trio confirmed source-strings only in rating-self-assessment, not imports — classification honest, server dispatch is not their consumer, gore-off pinned. Added modules 209 concordia-* + storefront-record = 210, reconciles |
| C# orphans 183→0 | Verified on filename-stem basis (235 added Aura .cs incl. 5 composition; 0 stem-orphans excl. composition). Descriptor wiring is probe-on-hello, see defect 1 |
| Catalog 125 = 37+22+55+11, unique ids/flags | Verified by execution; all flags in hello, none default-on |
| Consumer guards (flag/auth/identity/money/db/unknown) | Verified by execution: flag-off 125/125; unknown system/action/auth exact; spoof sweep clean; money guard direct+nested; flag-on sweep 75 ok/50 named-refusal/0 failed. DB-op refusal and server-truth strips covered by phase pins rerun green; spot outputs are real module behaviour/refusals (sere waystone, wagon session, raids roster 2 authored), not catalogue echo |
| Wiring 309/324, per-batch rates | Consistent with orphan recount (15 inventory remainders = 13 library + 2 test-only; +4 outside inventory = 19). Per-batch table not independently re-derived row-by-row; totals reconcile |
| Five not-met now partial, remainders exact | Verified labels + phase5 pin rerun in 44/44: SY-01 0/0/0, PF-05 header gate off=0/on=exact pair + wiredIntoServer false, WF-08 path baked:false 0 gate nodes, AD-04 shared-store 8-bot defeat + membership, CP-12 2/4 bound. All partial, none dressed done |
| 42 relabelled with reasons | Verified count arithmetic 259→217, reasons in-row; spot-check of sample relabels (16 thin→partial + 5 not-met) all justified. Reverse risk remains: 9 thin still done + fresh-sample pattern, defect 3 |
| Accessibility 4→0, contrast 4.805 | Verified: recomputed #0072B2 = 3.567, #1F8AC0 = 4.805 on #101418; reducedMotion gate present in ambient-density + adapter forwarding; published palette kept verbatim, deviation named |
| Licence spellbook fix, price-0 valid | Verified in phase2 pin rerun: blocked_pending publish+sell refused `licence-blocked_pending-not-tradeable`; price-0 recorded_free pinned. Price-0 behaviour change still unflagged — named in handoff, Claude must see it |
| Flags 229 parity 4 ways, 2 default-true | Verified exact independently: hello 229 = env 229 unique = C# consts 229 = C# Defaults 229, zero diffs/mismatches, true = cf.anim.locomotionPolish + cf.net.livingHub only |
| C# sweep 488 changed, dup 0 defects, GUID 1178 unique | Verified: 488 changed .cs; only dup name in my scan ConcordiaAuraComposition partial ×5 (builder's other 3 are distinct-namespace, consistent); GUIDs 1,178 unique (30,767 .meta files in sparse tree, 1,178 carry GUIDs — basis differs, uniqueness holds); AddPhase1–4 declared/called, RefreshPanelsOnHello declared/implemented/called; Conversation* undefined in ConcordiaGame.cs and present at merge-base (25 hits) — pre-existing, named accurately. No compile claim stands |
| Greps secrets/binary/Mixamo/money/hardcoded/deletions | Verified: secret-shaped 0 in 58,336 added lines; binary 0; asset extensions 0; deletions 0 files (A 1527 / M 47); sole nonzero money literal is consumer guard test fixture ccMoved:5; hardcoded wt node_modules in pins 0 |
| Phase patches 0–6 apply + reproduce trees | Verified all 7: apply --check clean vs prior head, applied tree == phase head tree exact |
| Integration tests 44/44 | Verified rerun exact (phase1–6 pins + consumer) |
| Scripts 916/919 | Verified rerun exact (262 files, 3 freeze-sparse ENOENT failures). Baseline dispute settled for builder: 819 + 56 dep-file tests + 41 integration = 916; 836 − 14 load-failures + 56 + 41 = 919. Double-check "883/886 effective" was +8 arithmetic error |
| Server touched 52/52 | Verified rerun exact (double-check's 14 files + consumer) |
| Pin audit 262 files/4,502 asserts, tautologies 0 | Tautologies 0 verified; my count 262 script pin files / 4,527 `assert.` occurrences (builder 261+consumer / 4,502 — method difference, named, immaterial). Pin strength for module logic strong; pins still test dispatch/module, not PlayMode acceptance |

## Sample re-judgement (same 49, same basis)

- **Met headless, still done (8):** CI-01, CP-01, CP-06, P0-21, P0-22,
  P0-23, CI-17, MU-06 — unchanged, labels honest.
- **Formerly thin, now partial-correct (16):** P0-26, P0-04, P0-05,
  SY-C01, MA-08, SY-G13, CI-02, CI-06, AD-A08, WF-W24, AD-06, AD-A17,
  AD-A20, MU-M06, GATE-6, CI-04 — remainders named in-row, verified
  against catalog/consumer state (SY-C01/CI-04/MA-08/MU-M06/GATE-6
  correctly absent from catalog or record-only).
- **Formerly thin, still done = thin-done (9):** AN-F23, SY-C14, SY-G05,
  SY-C36, CP-INT-01, SY-W34, SY-C32, CP-W20, SY-C02 — headless logic +
  (for 5) consumer wiring real; literal acceptance proof
  PlayMode/render/online/in-game still riding. Met-but-thin under
  literal acceptance; done only under done-headless convention.
- **Formerly not-met, now partial-correct (5):** SY-01, PF-05, WF-08,
  AD-04, CP-12 — exact remainders verified above.
- **Partials still partial-correct (11):** P0-14, P0-15, P0-25, P0-17,
  SY-C19, CP-03 (partial-blocked), AR-13, WF-04, AN-01, AN-F07, PF-01.

Thinning rate: **9/17 sampled done thin (53%), down from 30/38 (79%)**;
concealment rate (thin-or-unmet labelled done without named remainder)
is now the 9 convention cases only, each with proof class visible.
Fresh B6–B16 done sample (seed 20261225, n=12): 10 catalog-wired,
2 not in catalog (CP-W12, SY-C32), literal acceptance met headless 0/12
under strict reading, headless-side-complete 12/12 under convention.

## Landing recommendation

Land in cadence, labelled honestly — do not wait for client adoption,
do not claim it either:

1. B1–B3 + integration Phase 0–1 first (real wiring + consumer),
   then B4–B7/Phase 2, B8–B9/Phase 3, B10–B14/Phase 4, B15–B16,
   Phase 5–6 last; or sequential commit ranges from patches (all
   apply clean on current main today). 3–4 PRs open, Ramaj merges.
2. Every PR description: flag-off library + server consumer wiring,
   status 217/52/1, GATE-6 not claimed, money off/CC record-only,
   price-0 publish change named, Unity client does not yet send
   concordia:system, C# uncompiled.
3. **One runner/EditMode session before merging C#-heavy ranges** —
   488 changed .cs, 232 EditMode tests never executed; fix compile
   breaks on branch, not main.
4. Next queue after landing, sequenced by slice value: Unity
   concordia:system client path, HUD/player consumer adoption per
   system, probe→consumer for 56 const-read descriptors, SY-C32/
   CP-W12 wiring-or-relabel, editor-56 + Q-decisions as Ramaj calls.

Bottom line for Ramaj: the second pass did the job it could do
headless — orphans wired to a real dispatch, labels honest, counts
exact, guards executed. "Top notch" as a playable game still needs
the client to actually call these systems and a runner to compile
the C#. Land it flag-off in cadence; queue client adoption next;
do not let "217 done" be read as 217 acceptances proven.
