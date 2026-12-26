# F2 independent re-audit 6 — Family tree of inventions (pass 6)

Verdict: **GENERATIONAL for F2's scope — F3 starts, stop the F2 loop,
no Pass 7.** Audit-5 defects 1–2 are closed and re-executed
independently: geometry allowlist swept (extrude profile/holes,
revolve outline/profile/angle, loft sections, shell area, all 42
cad-body keys retained view == copy, copy opens and re-runs original
verdicts except the named cost.part generic-material seam), and
middle-dot/superscript quantities carry through props, loadCases and
geometry while unknown-unit tokens now drop everywhere. What remains
is seams and trivial residue, named below — none of it is silent
design loss on a design that opens, and none of it leaks. Generational
verdict triggers F3 + the parent-scheduled rebase onto post-#3437
main with pin rerun. Not merged, deployed, or proven live; money off,
local held.

Basis: sweep base `730ee5e76d`, F2 base `2d97d0d52e`, pass-5 head
`eca6382d2d`, pass-6 head `2080f91797`. Pass-6 diff 2 files
+415/−15; cumulative F2 9 files +5,011/−1; stack 17 files
+8,093/−7 — all exact. `server/economy/royalty-cascade.js` diff 0;
stack-diff grep for amounts/royalty/licence finds only "never shows
amounts" copy, credit-only comments and parseAmount. Patches
`f2.patch` 283,808 B sha256 `f29adad4…0c3ce`, `f2-pass6.patch`
27,379 B sha256 `fa83fc44…f1c`, both reverse-apply checked, sha
exact. Fail-before log matches (38 pass / 3 fail, the three pass-6
pins). No rebase (parent-scheduled at feature boundary). Worktree
clean after audit; probes scratch only (`/tmp/f2-audit6-probe.mjs`,
`/tmp/f2-audit6-probe2.mjs`, `/tmp/f2-audit6-probe3.mjs`). Disk
172G used / 27G avail / 87% — quota-blocked era over, nothing
deleted by this audit.

## Reruns exact

- Server family-tree + overnight: **78/78** (41 + 37).
- Frontend FamilyTreePanel 14/14 + OvernightPanel 12/12 = **26/26**.
- ESLint changed server + frontend clean; scoped tsc
  (`f2/tsconfig.scoped.json`) clean. Full-app tsc still owed CI/memory.
- Walk reconciles: `walk-pass6.out` desktop **16 ASSERT PASS / 0
  FAIL** (share+allow, shared geometry listed, shared view extrude
  profile / loft naca 2412 / cad-body skinOffset+tailExtension
  secret-free, copy carries profile+holes, loft sections, all 42
  cad-body keys DB-verified in the log line itself, fresh copy no
  name artifact, rename shows); phone leg timeout in the combined
  run is in the record, labelled fresh-390 continuation
  `walk-pass6-phone.out` **3/3**, overflow 390/390, 5 console errors
  (401 auth-refresh). Screenshots (8 PNG+WebP) viewed: shared
  read-only view shows extrude profile/holes and loft naca section
  with "exactly what your own version would carry" copy, discovery
  seam named on screen, credit-only line present.

## Audit-5 defects: re-executed

Independent probes: **101 pass / 5 fail**, every fail resolved below
as seam, key-order, or invalid-original — none is a Pass-7 defect.

### Defect 1 — geometry allowlist sweep: closed

- **Every legit shape parity, executed:** box, plate, cylinder, rod,
  bolt, round-tube, rect-tube, i-beam, shell, ellipsoid-shell,
  extrude (profile + circle hole), revolve outline, revolve profile,
  loft (naca + ellipse sections, twist, offset), cad-body — each
  view parts deep-equal copy parts, copy geometry identical to the
  authored geometry (loft section key order aside), original and
  copy both open, every solver verdict matches original except
  cost.part PASS→NOT_COMPUTED (generic material, no price per kg,
  money off — named seam, truthful, never fake PASS).
- **Catalogue inventory broader than the pin:** collect to depth 12
  over catalogue + catalogue-domains, any `geometry` object (pin:
  example nodes depth 8) — shapes box/plate/cylinder/rod/bolt/
  round-tube/rect-tube/i-beam/revolve/loft; node-geometry keys all
  carried. The three extra keys my broader collect surfaced
  (holePattern, shearPlanes, threadsExcluded) live in the nested
  `props.joint.boltScreen.joints[].geometry` solver spec, not node
  geometry — executed on the catalogue joint example itself: copy
  retains props holePattern/shearPlanes/threadsExcluded **and** the
  nested boltScreen geometry whole, view == copy, both open.
- **Token laundering, new shapes:** profile coordinate
  `100 mm·SECRET` invalidates the whole point list (profile absent,
  not reshaped); hole diameter `5 mm·SECRET` drops that hole, valid
  sibling hole retained; loft twist `2 SECRETdeg` and offset
  `10 mm·SECRET` drop, section shape/naca retained; cad/geometry
  SECRET shapes from the builder pin absent child + grandchild +
  view in suite rerun. No SECRET string in any child/grandchild
  row, load, view or loadCase in my probes.
- **Invalid-original shapes are not design loss:** `shape:
  "properties"` (A/Iy/Iz/J/cy/cz/tauPerT), `shape: "channel"`, and
  round-tube `od` (for outerDiameter) — the original itself does
  not open ("unknown shape", "outerDiameter: quantity missing");
  copy fails identically. `properties` is a compiled section shape
  (frame-structure derives it from dims; gate.js recomputeSection
  reads it on member sections), not authored node geometry in
  SHAPES/catalogue. Named residue: the derivation pin's
  `.geometry.X` pattern does not see bare `geometry.` variable
  reads (gate.js A/Iy/Iz/cy/cz/tauPerT) — if the compiler ever
  accepts authored properties/channel shapes, the pin must widen
  first. Today no opening design can carry them.

### Defect 2 — middle-dot/superscript quantities: closed

- parseAmount executed: `3 N·m` (torque), `0.003 kN·m`,
  `10 W/m²K` (heat_transfer_coefficient), `5 kg·m/s`, `3 m³`,
  `3 N·m²`, `3 W/m²·K`, `3 m/s²`, `3 kg/m³`, `90 °F`, `3/4 in`
  all carry in geometry, props and loadCase moment; bolt-group
  distribution re-runs original status in suite rerun, moment
  survives grandchild.
- Laundering variants all drop: `3 SECRETunit`, `3 m·SECRET`,
  `3 N·mSECRET`, `3 kg·m/sSECRET`, `3 m²SECRET`, `3 SECRET·m`,
  `3 SECRET`, `3 m SECRET`, `{value, unit:"m·SECRET"}` coord form —
  absent child + grandchild + view + loads. The audit-3
  quantity-unit trivial is closed, not widened: unit must parse
  through `units/universal.js`.
- `3 m·` / `3 ·m` carry (parseAmount reads length) — no token
  content, trivial.

### Fresh sample

Defaults private/off (view/copy `not_found`); view-only viewable
`canCopy:false`, copy refused `versions_not_allowed`; double press
one copy, credit recorded once; allow-off keeps copy + credit;
rename shows in tree (`My version → Renamed by copier`); shared
view == copy parts in every probe. Private-parent exact keys, deep
credit, cycle refusal and F1 lineage held in prior audits, suite
green (78/78 includes overnight/F1).

## Seams and trivial residue, named not looped

- **Generic-material verdict cascade:** catalogue joint copy —
  bolt-shear PASS→WARN (capacity identical, accepted seam since
  audit 4), bolt-combined PASS→NOT_COMPUTED naming the upstream
  WARN in its reason, governing-check PASS→FAIL by aggregator
  semantics over a not-computed required limit state. Every step
  names its reason; never a fake PASS. The FAIL label for
  incomplete is governing-check semantics for any WARN upstream,
  pre-existing solver behaviour, not F2 copy thinning. Claude seam
  if the label should read INCOMPLETE.
- cost.part PASS→NOT_COMPUTED, corrosion/galvanic material-family,
  bolt-shear WARN — named, truthful, accepted.
- Caps: profile/outline >500 points, holes >200, sections >200
  drop the list whole rather than reshape; no catalogue/declared
  design approaches them. Invalid hole drops that hole only —
  the original with an invalid hole does not open either.
- Derivation pin blind spot for bare `geometry.` variable reads
  (properties-shape keys) — named above, no opening design affected.
- Generic "My version", no rename UI, Kay unwalked (brains
  offline), full tsc owed CI, shared = any signed-in person,
  panel-only discovery named on screen.

## Claude seams, correct as-is

Royalty/licence meaning and amounts (money off), final security
review of sharing semantics, global discovery/invites, rename flow,
Kay live walk, full tsc in CI, link-tree genericisation seams,
governing-check INCOMPLETE label question above.

## Acceptance vs prompt

Share + choose, off by default: met. Make my own version, copy
theirs, original never changes: met — including profile-shape,
loft, shell and cad-body designs, copy opens and re-runs original
verdicts modulo named generic-material seams. Tree who-from/
what-came, changes incl. rename, checks: met. No copy without
permission: met. Private parent only "a private design": met.
Permission off keeps copies + credit: met. Own ancestor: met.
Credit all the way back, never amounts: met. Viewing a shared
design: met — view is exactly the sanitized copy payload, geometry
included.

**F2 generational. F3 starts; parent rebases the stack onto
post-#3437 main at this boundary and reruns pins.**
