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
