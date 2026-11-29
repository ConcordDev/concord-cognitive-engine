# Walker recipe schema (IMM-13 / MST-W1-13)

One JSON file per hand-written verification recipe lives in this directory.
`concord_walker/recipes.py` loads every `*.json` file here at Reverifier
start; the loaded registry is the **single authority** on which tickets hold
hand recipes. A ticket with no registered recipe — or whose recipe is
refused — is verified by the generic checks only, and its verdict is capped
at NEEDS_HUMAN (Dutch's Nov 15 rule: only a hand-written recipe can verify).
Refusal always fails toward the human queue, never toward a verification.

The registry's job is the immune property: **the seat that fixed a ticket
never grades it** — not by writing the recipe, not by reviewing it — and a
recipe written against an old build goes stale instead of silently grading
a new one.

## Fields

| field | required | meaning |
|---|---|---|
| `id` | yes | the ticket id this recipe verifies (e.g. `FIX-chem-003`) |
| `kind` | no (default `code`) | `code` — the recipe is a walker method; `repro-steps` — the recipe is the ticket's hand-written repro steps (reserved; dispatched by the repro executor, not the code dispatch); `template` — an IMM-14 template instance (LC-06, see below) |
| `handler` | for `code` | the walker method name in `reverify.py` that runs the recipe (e.g. `_prod_scan`). The loader refuses a dispatch whose registry handler does not match the walker's method of that name |
| `title` | no | one line: what the recipe proves |
| `author` | yes | who wrote the recipe (a seat id, e.g. `muse-b5`, or `zuko-2`) |
| `reviewer` | yes | who reviewed it — must be `dutch` or `zuko-desk` (the reviewers of record), and must differ from the ticket's fixer |
| `status` | no (default `active`) | `active` · `draft` (never loaded — drafts live in `recipes/drafts/` once IMM-15 lands, and are refused here too) · `stale` (retired by hand) |
| `authored_on` | yes | ISO date the recipe was written, `YYYY-MM-DD` |
| `verified_against` | no | the walker build sha the recipe was last verified against; when the loader is given a current build sha and they differ, the recipe is stale |
| `max_age_days` | no (default 90) | staleness window: a recipe older than this is refused as stale |
| `expect_endpoints` | no | optional assertions the recipe makes about network behaviour: a list of `{method, path, expect_status}` — e.g. "control X hits `POST /api/lens/run` with `domain.action` and gets 2xx" is `{method: "POST", path: "/api/lens/run", expect_status: 200}` plus `expect_action` |
| `expect_action` | no | optional `domain.action` string the recipe expects the surface to invoke |
| `value_assertion` | no | the declared reference case for a value this recipe checks (ULW C20, any kind — see below): `{declaration, expected, tolerance, inputs, control, action}`. The `declaration` key is required inside it (an object, or `null` to file the action UNDECLARED); a declared assertion must bind the numeric `expected` |
| `override_reason` + `override_by` | no | a refusal override. Usable by **Dutch only**: when `override_by` is `dutch` and the reason is non-empty, the recipe loads despite its refusal and the override is reported in the load result. An override signed by anyone else is itself a refusal |

## Template instances (kind = "template", LC-06)

A template instance binds one of the seven IMM-14 templates
(`concord_walker/recipe_templates.py`) to a ticket: `template` names one of
`escape` · `overflow-390` · `contrast` · `load-5xx` · `export-file` ·
`endpoint-hit` · `value-assert`, `params` is an object whose keys stay within the template's
declared parameter list, and `handler` must be omitted — instances dispatch
through the Reverifier's generic template runner, never a code handler.
Every other rule in this schema applies unchanged (authorship, reviewers,
staleness, status). The LC-06 generator emits instances as **drafts** from
the LC-05 census (`audit/reverify/RECIPE-GAPS.md`); a draft verifies
nothing until a reviewer of record flips it to `active`.

Two fields carry the documentation standard's corpus rules (CB-0810):

| field | meaning |
|---|---|
| `tier` | priority tier — 1: discriminating + safety/money-adjacent/persistence (always runs) · 2: adversarial (within the per-lens cap) · 3: extended regression (rotates). Generated instances are tiered at birth from their template's tier; the reviewer may re-tier at acceptance. An **active** template instance must carry one. |
| `discriminator` | the failure transcript from replaying this recipe against the pre-fix shape, stored in the file — not a screenshot. The reviewer records it at activation; an **active** template instance without one is refused. The template-level fixture transcripts live in `recipe_templates.py` (`TEMPLATES[name]["discriminator"]`). |

### The value-assertion form (corrections #8 + #9)

Surface is not correctness: a `value-assert` instance asserts a VALUE for a
declared reference case — known inputs → the expected value inside the
declaration's validity range — never merely that the screen rendered. Its
`params` must carry the `declaration` key:

- `declaration: null` — the action is filed **UNDECLARED** in the open: the
  entry loads as a corpus record of the correctness gap and its replay
  returns NEEDS_HUMAN naming the gap. (Baseline of record at f4f1f77ff:
  146 compute actions undeclared, 2 declared.)
- `declaration: {reference, validity_range, review_source}` — `reference`
  cites the source the expected value comes from, `validity_range` is text
  or `[lo, hi]`, and `review_source` is `"independent"` (the expected value
  comes from outside the system — a pass is a **correctness check**) or
  `"self-referenced"` (the expected value comes from the system itself — a
  pass is **drift coverage only**, and the verdict says so in its notes and
  evidence, everywhere it is reported).

Value assertions are Tier 1 wherever a declaration exists.

### The value-assertion form on code recipes (ULW C20) and coverage kind (ULW C21)

The form above began as the value-assert template's alone. C20 gives every
recipe kind the same form at the top level, so a code recipe declares its
reference case in data instead of only in its handler's prose:

```json
"value_assertion": {
  "control": "Compute",
  "action": "chem.compute_moles",
  "inputs": {"mass_g": 18.015, "molar_mass": 18.015},
  "expected": 1.0,
  "tolerance": 0.001,
  "declaration": {"reference": "CRC Handbook, water molar mass",
                  "validity_range": [0, 1000],
                  "review_source": "independent"}
}
```

The declaration is validated by exactly the template's rules (reference,
validity range, review source), wherever it appears. `declaration: null`
files the action UNDECLARED in the open, as with the template.

**Handler contract and replay execution.** A handler whose recipe carries
a declared (non-null) `value_assertion` reports the rendered value as a
numeric `value` in its result dict. Replay executes the assertion
(`recipes.apply_value_assertion`, called by the Reverifier for code
dispatches before capping): a reported value outside `expected ±
tolerance` turns a FIXED into STILL_FAILING naming the mismatch; a FIXED
that reports no value was never compared and is capped at NEEDS_HUMAN
("value assertion not executed"). The comparison is recorded on the
result's `value_assertion` block. A null declaration executes nothing —
the handler's own verdict stands, and the gap is filed by the stamp and
the counts below.

**Coverage kind (C21).** Every declaration derives a machine-readable
`coverage_kind`, stamped on verdicts at the source (the value-assert
template), by the runner (template instances), and by the code path:

- `"correctness"` — independent declaration: a pass is a correctness check;
- `"drift"` — self-referenced declaration: a pass is **drift coverage
  only**. Enforcement is in capping: `cap_verdict` caps a drift FIXED at
  NEEDS_HUMAN with the uncapped verdict preserved, so a self-referenced
  pass can never be quoted — in a run report or in the fold — as a
  correctness verification. Reports count drift passes as drift.
- `"undeclared"` — the declaration was filed null.

Registry value coverage is reported at Reverifier start
(`recipes.value_coverage`): correctness, drift and undeclared counted
separately and never summed, the ruling #11 discipline.

### Priority tiers in replay (ULW C18)

The `tier` field (CB-0810) is enforced in replay by the tier plan
(`recipes.plan_tiers`, built by the Reverifier at start from the loaded
registry and each ticket's lens):

- **Tier 1 always runs** — the discriminating + safety/money/persistence
  checks are never capped or rotated out.
- **Tier 2 runs within a per-lens cap** — at most `tier2_cap` Tier 2
  instances per lens per pass, in ticket-id order (default
  `recipes.TIER2_PER_LENS_CAP` = 10; the run's config may override).
- **Tier 3 rotates** — within a lens, the Tier 3 instance at sorted
  position *i* runs when `(i + rotation) % tier3_window == 0` (default
  window `recipes.TIER3_ROTATION_WINDOW` = 3; `rotation` comes from the
  run's config, so successive passes cycle the whole Tier 3 set through
  deterministically).

A deferred instance does not run that pass and is **not dropped**: the
Reverifier answers its ticket NEEDS_HUMAN with the deferral named
("deferred by the tier plan (ULW C18): … carried over"), the result
carries its `tier` and the deferral reason, and the plan's counts are
logged at start (run / deferred-by-cap / deferred-by-rotation, counted
separately). The tier plan governs template instances — the only tiered
kind; code recipes carry no tier and always dispatch as before.

### Case provenance (ruling #11) and DevTools read-back (ruling #12)

| field | meaning |
|---|---|
| `case_source` | per-case provenance: `"observed"` (generated from route shape + fixture data of record — reachable, counts toward coverage) or `"extrapolated"` (enumerated from imagination — speculative coverage only). The counts are reported separately and **never summed**. Generated instances are born tagged `observed`; an **active** template instance must carry the tag. A template verdict carries its instance's tag, so run reports keep the two apart. |
| `readback` (result-side) | the endpoint + status + response shape the run **actually captured** (DevTools/observation, never hand-typed), attached to the net-observing templates' results (`load-5xx` · `export-file` · `endpoint-hit`). Rows dedupe by method/route/status with an `occurrences` count; failed requests (status ≥ 400) are filed first at `"weight": "high"`. The recipe's `expect_endpoints[]` / `expect_action` state the expectation; the read-back is the evidence it is judged against. |
| `packet_id` | packet identity (ruling #17): the canonical packet ID the recipe was written against — `lens@build:vN` (e.g. `chem@f4f1f77ff:v1`) — never a bare control name on its own, so a control name that survives a re-capture cannot silently change meaning under a recipe. Re-capture produces packet v2 naming the v1 it supersedes in the desk's packet registry (the registry is the walker desk's; this layer validates the canonical shape). An **active** recipe of any kind must carry one (ULW C31: the requirement binds template, repro-steps, and code recipes alike at the flip to active); generated drafts carry `packet_id: null`, bound by the reviewer at activation. A template verdict cites the packet it ran against. |

## Refusals (each carries its reasons, printed on the load report)

- malformed file, missing/invalid fields, unknown `kind` or `status`
- `reviewer` outside the reviewers of record
- `status` is `draft` or `stale`
- computed staleness: `authored_on` older than `max_age_days`, or a pinned
  `verified_against` that does not match the build under verification
- authorship: `author` == the ticket's fixer, or `reviewer` == the ticket's
  fixer (checked at load when the fixer is known, and again at dispatch
  against the ticket row)
- duplicate `id` across files (first file wins; the later file is refused)
- a code handler exists but no registry entry names it (the handler is not
  dispatched), or a registered `code` recipe names no existing handler

## The builtin set

The eight recipes the walker already carried as code are registered here,
one file each: `FIX-007`, `FIX-deities-002` (the seed pair) and the six
WALK-04g post-deploy rows (`FIX-chem-003`, `FIX-docs-015`, `FIX-global-016`,
`FIX-metalearning-014`, `FIX-repos-002`, `FIX-ingest-001`). Registering a new
hand recipe = write the walker method, add its JSON file here with a Dutch
or Zuko-desk review, and it dispatches on the next run.
