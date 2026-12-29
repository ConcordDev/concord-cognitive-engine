# Batch scrutiny

`scripts/scrutiny-run.mjs` checks every seed DTU in `server/data/seed/`
and records a verdict in the DTU's own `meta.scrutiny` (private scope).
No separate DTU is created. Verdicts are `proved`, `refuted`,
`unknown`, and `not_checkable`; a refuted claim carries a
counterexample, and every checked claim records the exact
formalisation and engine used. Claims with no formal content are
`not_checkable`, never false.

Routing, cheapest sound check first: a prepared SMT-LIB formalisation
on the DTU (`machine.smt`) goes straight to the checker with no model
call; a numeric check spec (`machine.numericCheck`) runs through the
solver router or a solver chain; other formalisable claims use model
formalisation only when explicitly enabled.

```bash
node scripts/scrutiny-run.mjs            # report + resume state
node scripts/scrutiny-run.mjs --write    # also record meta.scrutiny
node scripts/scrutiny-run.mjs --write --use-model --max-claims 25 --max-cost 25
```

The run is resumable. State (default
`server/data/seed/scrutiny-state.json`, override with
`SCRUTINY_STATE_PATH`) is keyed by DTU content hash: unchanged DTUs
are skipped, identical claims are checked once, and the per-run caps
(`SCRUTINY_MAX_CLAIMS`, `SCRUTINY_MAX_COST`; both default 25) bound
the claims sent to a checker. Results that are unknown because a
checker or formalisation was unavailable are not cached, so a later
run retries them.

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
