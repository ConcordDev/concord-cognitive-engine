# Concordia Pass 3 — convention sweep of all 203 done-headless rows

Method (2026-12-24, Pass 3): every row whose status was
`done-headless` (203) was classified against its plan acceptance text
(`CONCORDIA_PLAN.md` §12) under the documented convention:

> done-headless = headless side complete **and** acceptance core met
> headless. Acceptance core that is PlayMode / render / shot / online
> client session / in-game interaction / measurement (fps, frame,
> renderers, skinned) / CI-or-build run itself / missing content
> count = **partial**, exact remainder named in the status row.

Keep-done classes, with the plan text as the authority:

- Acceptance core is logic / data / server behaviour / count / doc /
  test code, executed or pinned headless (JS/server/consumer pins).
  Runner/EditMode green or editor look riding on top is proof owed,
  not the core — e.g. AR-12: acceptance is resolver logic
  ("every family resolves to an allowed source per land; forbidden
  sources rejected"), executed by
  `server/lib/concordia-family-resolver.js` +
  `scripts/concordia/ar-12-family-resolver.test.mjs`; the EditMode
  run is proof riding.
- Plan acceptance explicitly allows a logged gap — AU-P06
  ("bed per land/time/weather **or a TODO logged**"), SY-05
  ("≥1 land-specific mount in 5 lands, **or `no_mesh` logged**").
- CI-03 closed in Pass 3 itself: VendorPanel OnGUI Buy button calls
  the existing Sparks route and `newSparksBalance` is shown in the
  panel Status; 402 `insufficient_sparks` honest. Acceptance core
  ("buy at a stall → `newSparksBalance` shown") is met headless-side;
  stall placement/look remains editor proof.

Known candidates from re-audit 2, verified individually:

- CI-G15 — relabelled partial. Acceptance "online trade changes the
  server wallet; offline shutter `no_gateway`"; built side is
  CI-02 screen data only, no trade wiring from the screen.
- AN-09 — relabelled partial. Acceptance "10 emotes in a wheel;
  coverage ≥60% social"; emote service + clip mapping done, wheel
  UI render core owed.
- MA-03 — relabelled partial. Files/areas "character shader masks",
  acceptance "wound bands follow server hp"; band logic done,
  shader/render core owed (same class that relabelled SY-C14).
- SY-C35 — relabelled partial. Acceptance "online `loot:dropped`
  → bag; offline toast"; no client LootBag/toast consumer exists.
- AR-12 — keep-done, evidence above.

Result: **203 classified = 121 keep-done + 82 relabel-partial.**
Status ledger after sweep: **121 done-headless / 148
partial-headless / 1 partial-blocked = 270.** Per-ticket acceptance,
classification and reason: `CONVENTION-SWEEP-PASS3.csv` beside this
file. Relabelled rows carry the exact remainder in
`BATCHES-status.csv` (outside the worktree; patches do not carry it).

No narrower reading was published to dodge relabels: where the plan
text made the run/render/online/measurement the acceptance itself
(P0-10 "EditMode ≥126 tests green in CI", P0-18 test-PR builds pass,
PF-04 "A/B fps in 2 browsers", shot tickets), the row is partial
even though module/data/pin work is real and banked.

## Pass 4 addendum (2026-12-24, RE-AUDIT-3 fix 3)

Keep-done side re-reasoned individually: the 117 identical boilerplate
reasons are gone (0 left); every remaining keep carries a per-ticket
reason naming its acceptance core, headless evidence, and riding proof
(97 keeps, 97 unique reasons). 24 further keeps relabelled partial
under the sweep's own rule (CI/measurement/online/render/missing-
content core): P0-09, AN-05, WF-09, SY-05 (RE-AUDIT-3 named four),
P0-11, P0-13, WF-01, CI-09, SY-G12 (named class), plus P0-22, P0-23,
MU-M01, MU-06, SY-C13, SY-C37, SY-G09, MA-06, AU-P04, CP-10, CP-W26,
CP-W27, WF-W11, AD-01, MA-01 found by the same rule on re-read.
AN-08 keep verified by recomputed count (magic 3/5=60%, firearm
4/8=50%); AR-P15 keep = shot list + numeric grader executed,
reference judgement editor riding; CP-W15 keep = 7 settlement specs
reconcile, not a placed scene, placement editor riding; AU-P06 keep
= TODO-logged alternative met, AmbientDirector.cs absent (JS only),
beds content owed; CI-03 keep = Buy reachable, balance shown, 402
honest, stall placement editor riding.

Status after Pass 4: **97 done-headless / 172 partial-headless /
1 partial-blocked = 270.** Sweep classification: 97 keep-done +
106 relabel-partial = 203. Done-headless still must never be quoted
as acceptance proven live: runner/editor/online proof riding is
named per row.

## Pass 5 addendum (2026-12-24, RE-AUDIT-4 send-back)

Claim correction: Pass 4 "97 unique individual reasons, boilerplate
0" was exact-string true only — normalized (acceptance/title/id/
numbers stripped) 61 unique by Pass 5 method (RE-AUDIT-4: 64),
85 of 97 reasons carried the template core sentence. Pass 5 rewrote
all 83 remaining templated keep reasons with ticket-specific
evidence (pin path, executed case names, assert count, status
evidence, riding remainder); template core now 0, normalized-unique
= keep count, pinned by `pass5-fixes.test.mjs` so template
regression fails.

Default-configuration rescan (all 97 Pass 4 keeps; method: acceptance
strong wording enforced/default/always/production/refuses/blocks/
asserts OR evidence admitting held/null/gap/default-off — 17
candidates classified: 2 relabel + 9 flag-enablement + 5 clause-met
+ 1 AU-03 audit-executed = 17):
- RELABEL partial: P0-27 (protected leg held NOT ENFORCED, list not
  supplied; LeanPlay doctrine re-pointed), AN-F13 (parry/guard-break
  clips null named gaps; Aura Verify presentation unverified).
- KEEP, flag-enablement class (acceptance logic executed flag-on in
  pins; default-off is the programme-wide 230-flag enablement
  decision, Ramaj's call, named per row): CI-17 (refusal tests +
  spellbook tradeable-only unconditional; FF_ASSET_LICENSE_GATE
  arming is deployment decision), CI-03, MU-04, PF-02, AN-F22,
  AN-F11, SY-C06, SY-C18 (opt-in court arg = cf.combat.courtRefusal
  mechanism; arena caller-asserted named), SY-04 (Court refusal
  executed in pin).
- KEEP, clause met as written: AN-08 (coverage 60%/50% meets >=50
  both; 7 null gaps named, not the clause), AR-CX-01 (147 accounting
  closes; HUD bind editor riding), AD-A25 (missing score null
  neutral-labelled, matches GET shape), MA-07 (10 families counted;
  gore default off is Q11 safest-default ruling), CP-W15 (7 specs
  reconcile; placement editor riding), AU-03 (gaps closed-or-listed
  audit executed; presentation checklist editor riding).

Status after Pass 5: **95 done-headless / 174 partial-headless /
1 partial-blocked = 270.** Sweep: 95 keep + 108 relabel = 203.
Done-headless must never be quoted as acceptance proven live.
