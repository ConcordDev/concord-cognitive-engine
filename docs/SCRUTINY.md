# Batch scrutiny

`scripts/scrutiny-run.mjs` checks every seed DTU in `server/data/seed/`
and records a verdict in the DTU's own `meta.scrutiny` (private scope).
No separate DTU is created. Verdicts are `proved`, `refuted`,
`unknown`, and `not_checkable`; a refuted claim carries a
counterexample, and every checked claim records the exact
formalisation and engine used. Claims with no formal content are
`not_checkable`, never false. Claims and invariants are both checked;
a DTU is `proved` only when every claim is proved (proved mixed with
`not_checkable` is `unknown`).

Routing, cheapest sound check first: a prepared SMT-LIB formalisation
for that claim (`machine.formalisationByClaim[claim]`, or a generic
`machine.smt` on a single-claim DTU / one naming its claim) goes
straight to the checker with no model call; a numeric check spec
(`machine.numericCheckByClaim[claim]`, or a generic
`machine.numericCheck` under the same scoping) runs through the
solver router or a solver chain; other formalisable claims use model
formalisation only when explicitly enabled. A generic formalisation
never proves every claim on a multi-claim DTU. Prepared and
model-produced SMT is allowlist-validated (no `echo`, `push`/`pop`,
model-reading, or multiple `check-sat` commands), a `sat` verdict
without a real counterexample model is `unknown`, and a model verdict
without a formalisation is never accepted.

```bash
node scripts/scrutiny-run.mjs            # report + resume state
node scripts/scrutiny-run.mjs --write    # also record meta.scrutiny
node scripts/scrutiny-run.mjs --write --use-model --max-claims 25 --max-cost 25
```

The run is resumable. State (default beside the seed directory, e.g.
`server/data/seed.scrutiny-state.json`, override with
`SCRUTINY_STATE_PATH`) is keyed by DTU content hash: unchanged DTUs
are skipped, identical claims are checked once, and the per-run caps
(`SCRUTINY_MAX_CLAIMS`, `SCRUTINY_MAX_COST`; both default 25, both
non-negative integers) bound the claims sent to a checker. Cost counts
every checker run (availability probe, check, counterexample model,
each chain step, Lean) and every model call, reserved at worst case
before spending. A verdict is trusted only from the validated state
file — a pre-planted `meta.scrutiny` in a seed pack is rechecked, not
believed. Unknown results (missing checker/solver/model,
timeout, no counterexample) are never cached or skipped, so a later
run retries them. Concurrent runs are refused by a lock file beside
the state; corrupt state is quarantined to a `.corrupt-*` file and
corrupt packs are reported and left byte-identical.

## Checker install

The SMT checker must be visible to the server process: either `z3` on
its `PATH`, or `CONCORD_Z3_PATH` set to the binary. Without it the
gate degrades to `unknown` (`checker_unavailable`) and changes
nothing else.

- macOS: `brew install z3`
- Linux: `apt-get install z3` (the server image already installs it)

External engine interpreters resolve from their specific environment
variable (for example `CONKAY_OCC_PYTHON`), else a project virtual
environment under `server/.venv/conkay/<name>/bin/python`; set
`CONKAY_VENV_ROOT` to move that root.
