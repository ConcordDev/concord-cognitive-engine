# F2 independent re-audit 4 — Family tree of inventions (pass 4)

Verdict: **trust it — small pass-5 list, then F3. Not quite generational
yet; nothing HIGH, no leak remains.** Audit-3 defect 2 (rename) is
closed completely. Defect 1 (allowlist completeness) is closed for the
sources the builder swept — solver `ctx.get "props.…"` and
catalogue-domains examples — and the catalogue joint now carries
fatigue + corrosion inputs view == copy with a same-PASS fatigue
re-run, executed independently below. What keeps it from generational
is that the completeness derivation itself misses three declared-input
sources, so whole input classes still drop silently under a
"completeness pin" claim: validator-schema keys (`"Joint.props.X"`),
catalogue.js examples, and direct `.props.X` reads — plus two
dropped-but-solver-read presence/structured keys whose reasons
misdescribe them, and an 80-key props cap that truncates silently.
Same defect class as audit-3, smaller surface, privacy-safe direction
throughout (drop, never leak). One focused pass; none of it is a
Claude seam.

Basis: sweep base `730ee5e76d`, F2 base `2d97d0d52e`, pass-3 head
`a67c57eadf`, pass-4 head `03e530eaed`. Pass-4 diff 4 files +387/−20;
cumulative F2 9 files +4,113/−1; stack 17 files +7,195/−7 — all
exact. `server/economy/royalty-cascade.js` diff 0; no amounts/rates/
licence terms in the stack diff (grep: only "never shows amounts"
copy). Patches `f2.patch` 231,529 B sha256 `cf40d90d…11ee7`,
`f2-pass4.patch` 33,084 B sha256 `e019d079…f507`, both reverse-apply
checked, sha exact. Fail-before log matches the claim (31 pass / 3
fail on pass-3 code, rename assertion shown). No rebase
(parent-scheduled at feature boundary). Worktree clean after audit;
probes scratch only (`/tmp/f2-audit4-probe.mjs`,
`/tmp/f2-audit4-probe2.mjs`). Disk observed 95% full, 12 G available —
builder's quota-crash claim consistent; nothing deleted.

## Reruns exact

- Server family-tree + overnight: **71/71** (34 + 37).
- Frontend FamilyTreePanel 14/14 + OvernightPanel 12/12 = **26/26**.
- ESLint changed server + frontend clean; scoped tsc
  (`f2/tsconfig.scoped.json`) clean. Full-app tsc still owed CI/memory.
- Walk reconciles with the interruption honesty: `walk-pass4.out` is
  the failed first attempt (auth 500 on crashed backend, ASSERT FAIL
  present in the record, not hidden); `walk-pass4d.out` desktop
  **13/13 ASSERT PASS** incl. shared view environment/fatigueCategory/
  designLifeYears inputs, copy carries fatigue+corrosion inputs
  DB-verified, fresh copy no name artifact, rename shows;
  `walk-pass4-phone2.out` phone **3/3**, overflow 390/390. Screenshots
  viewed: shared joint read-only view with "exactly what your own
  version would carry" note and discovery seam named; renamed copy
  tree shows copy note + `name: My version → Renamed by copier`.

## Audit-3 defects: re-executed

Independent probe: **79 pass / 11 fail**; every fail is a pass-5
defect below (10 dropped declared-input keys + the known
quantity-unit token), everything else held.

### Defect 2 — rename: closed completely

Fresh copy no name artifact + "no recorded changes since the copy";
rename diffs `name: My version → Renamed by copier`; slot copy fresh
no artifact and rename diffs against the slot name; legacy
parent-name copy aligns with no invented rename. All executed, not
just the builder pin.

### Defect 1 — completeness for swept sources: closed

- Catalogue joint: view parts deep-equal copy parts; fatigue trio +
  corrosion declaration retained joint/plate/bolt; copy re-runs
  `joint.fatigue` PASS with allowable identical to original
  (243,408,939 Pa both, executed). Shelf fixture copy re-runs to the
  identical summary (6 runs, 3 pass, 3 notComputed) — second domain.
- Token laundering in newly carried keys: 38 planted tokens across
  basis/schema/state/foot/rail/face/metric/unit/axle/jointType/
  classId/fuelType/speedRating/supportKind/environment vocabularies,
  unvocabularied string keys (domain/policy/process/solution/tree/
  walk/preview/range/size/nominal/critical/dynamic/logical/share),
  nested objects/arrays (fractions/layers/constituents/terms/probes/
  frames/joints/thermal/vehicle name fields) — all absent child +
  view, and grandchild except the known quantity-unit token
  (`kFactor: "3 SECRETunit"`, audit-3 trivial, still accepted).
  Legitimate diesel fuelType retained.
- Node-id references: contacts/stanceLegBodies/dcBus/
  dragCoefficientFrom/requires genericise and resolve; unmapped
  frontalAreaFrom and object-shaped components drop, never dangle.
- Material IR: every carried property is `{value, source}` with
  honest carried-source wording, `ultimate` not `ultimateTensile`,
  library labels (`steel-a36`, `astm-a325`) absent.
- Corrosion seam truthful, executed: original galvanic PASS / uniform
  FAIL; copy both NOT_COMPUTED naming the generic material
  ("material-2 is not in the galvanic series table", "no
  uniform-corrosion rate for material material-1") — never a fake
  pass, seam named in handoff. The FAIL→NOT_COMPUTED downgrade on
  re-run is the named material-family seam, accepted as-is.

## Pass-5 defects, executed

### 1. Completeness derivation misses declared-input sources

The pin derives keys from `"props.X"` double-quoted strings and
catalogue-domains examples only. Three other sources declare real
design inputs, none carried, none named dropped:

- Validator schema `"Joint.props.X"` / `"Bolt.props.X"`
  (`bolt-joint-inputs-validator.js:47-64`): `spacing`,
  `holeCountLoadDirection`, `boltPretension`, `plateGrossWidth`,
  `boltCoordinates`, `loadVector`, Bolt `grade`, `qty` — all dropped
  child-ward in my probe. `grade` is IR-validated (openDesign rejects
  a bad grade enum), `loadVector` is the catalogue.js bolt-group
  example input (`catalogue.js:307`, a file the pin doesn't read) and
  the documented eccentric-load declaration; the rest are declared
  joint inputs a person supplied.
- Direct `.props.X` reads: 86 keys in tree, 11 unaccounted —
  the validator set above plus `flangeYield` (documented solver input
  comment, bolted-joint.js:1275), `purchased` (make.js:53 buy-vs-make
  decision reads it; dropping flips a bought part to make),
  `designChoice` (free-text; name it dropped with reason).

Fix: extend the pin derivation to `Kind.props.X` schema keys,
catalogue.js examples, and direct `.props.X` reads; carry the scalar/
object inputs (grade with its IR vocabulary), name designChoice
dropped. The pin then actually proves the completeness it claims.

### 2. Dropped-but-solver-read keys with misdescribing reasons

Of the 49 named drops, several are read by solvers with presence/
structured semantics, not prose:

- `notFitted` (reason: "free-text reason prose") — mass-budget.js:105
  and geometry-stability.js:93 exclude the body on presence; dropping
  it silently counts a not-fitted part in the copy's mass/CG.
- `applicability` ("free-text note") — vehicle-acceptance.js:109
  reads `{ok:false, mismatches}` structured; dropping removes the
  variant-mismatch warning from the copy.
- `massExcludes`/`massCoveredElsewhere`, `drawing` (GA-drawing solver
  reads `props.drawing` object) — same shape, smaller stakes.

Fix: carry presence/structured forms sanitized (notFitted → true or
genericised reason; applicability ok/mismatches with field names
vocabulary-checked; drawing numeric/enum subkeys), or restate the
reasons to name the verdict impact as a seam. `engineRun`/`unitCost`/
provenance drops are honest as-is (security / money-off / prose).

### 3. 80-key props cap truncates silently

`cleanProps` and nested `cleanValue` slice entries at 80 before
filtering (family-tree.js:773,838). Executed: a Joint node with 92
props keys copied to 79, losing `designLifeYears` and
`fatigueCategory` placed after the cap — the exact audit-3 inputs,
lost by position. Catalogue max is 26 keys/node, so this needs a
rich vehicle/robot node, but the loss is silent and positional.
Fix: filter-then-cap at a generous bound, or iterate all entries;
pin a >80-key node retaining fatigue inputs.

## Trivial residue, named not looped

- Quantity-unit token (`"3 SECRETunit"`) — audit-3 accepted, unchanged.
- Corrosion/galvanic material-family seam (above) — named, truthful
  NOT_COMPUTED, accepted.
- Generic "My version", no rename UI, Kay unwalked (brains offline),
  full tsc owed CI, shared = any signed-in person, panel-only
  discovery named on screen. All named in handoff.

## Claude seams, correct as-is

Royalty/licence meaning and amounts (money off), final security
review of sharing semantics, global discovery/invites, rename flow,
Kay live walk, full tsc in CI, link-tree genericisation seams named
in `FAMILY_COPY_DROPPED_PROP_KEYS`. Defects 1–3 are not seams:
allowlist completeness is this feature's own honesty surface.

## Acceptance vs prompt

Share + choose, off by default: met. Make my own version, copy
theirs, original never changes: met. Tree who-from/what-came,
changes incl. rename, checks: met. No copy without permission: met
(fresh sample: private `not_found`, double press one copy, allow-off
keeps copy stops new). Private parent only "a private design": met
(prior audits, suite green). Permission off keeps copies + credit:
met. Own ancestor: met (suite). Credit all the way back, never
amounts: met. Viewing a shared design: met — with defects 1–3
thinning (declared-input classes still drop silently).

Pass 5 scope is exactly defects 1–3, pins fail-before/pass-after,
walk joint-with-validator-inputs view/copy + rename desktop + fresh
390. Then re-audit defects only; generational verdict starts F3 and
triggers the parent-scheduled rebase onto post-#3437 main + pin
rerun.
