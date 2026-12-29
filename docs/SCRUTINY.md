# Batch scrutiny

`scripts/scrutiny-run.mjs` checks every seed DTU in `server/data/seed/`
and records a verdict in the DTU's own `meta.scrutiny` (private scope).
No separate DTU is created. Verdicts are `proved`, `refuted`,
`unknown`, and `not_checkable`; a refuted claim carries a
counterexample, and every checked claim records the exact
formalisation and engine used. Claims with no formal content are
`not_checkable`, never false. Claims and invariants are both checked;
a DTU is `proved` only when every claim is proved (proved mixed with
`not_checkable` is `unknown`). A malformed claim entry (non-string,
empty, or a claims field of the wrong type) is recorded as `unknown`
(`malformed_claim`), never dropped — dropping it would let the
remaining claims prove the DTU — and never falls back to proving the
summary instead. Claims per DTU are bounded at 1000; past that the
excess is one explicit `claim_count_exceeded` unknown, never dropped
into a proof of the checked claims. The duplicate scan itself is
bounded (`claim_scan_exceeded`), and generated sentinel/malformed
labels are reserved — a stated claim with exactly that text is
`reserved_claim_label` unknown, never proved under a sentinel's
name, and a planted claim/DTU cache record carrying a reserved or
malformed label is rechecked, never trusted as a skip.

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
model-reading, or multiple `check-sat` commands) with SMT-LIB lexing
exactly as the checker reads it — whitespace is space/tab/CR/LF only
(a form feed or NBSP is rejected, not skipped), a comment ends at CR
as well as LF, strings escape a quote by doubling it and a backslash
is ordinary, quoted symbols hold no backslash at all, strings and
quoted symbols hold printable ASCII plus tab/CR/LF only, and atoms
end at `"`/`|` — so a command cannot hide inside what the validator
reads as a string or a comment. A `sat` verdict
without a real counterexample model — one defining exactly the
declared names with their declared argument/result sorts, no
undeclared names, no command heads in a body — is `unknown`, and a model verdict
without a real formalisation for its engine (valid SMT for `z3`,
valid Lean source for `lean`) is never accepted. A deterministically
invalid formalisation or numeric spec is `unknown` at zero cost: it
never reaches a checker/solver and never consumes the batch cap, so
invalid claims cannot starve later claims on every rerun.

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
before spending. When a cap is below a route's worst-case reserve
(a model claim reserves 13, a prepared claim 2, a chain its length),
the summary names it (`cap_below_reserve:... reserve=13 maxCost=5`)
instead of deferring forever, and cheaper and free claims behind the
capped one still run. A verdict is trusted only from the validated
state file — a pre-planted `meta.scrutiny` in a seed pack is
rechecked, not believed, and a cached record whose formalisation is
not exactly the current prepared SMT / numeric spec, or not valid
SMT/Lean for its engine, is rechecked too. Unknown results (missing
checker/solver/model, timeout, no counterexample) are never cached
or skipped, so a later run retries them. Concurrent runs are refused
by a lock file beside the state (a lock older than six hours is
stale even if its pid is alive again — pid reuse; a tokenless or
unreadable lock is stolen by inode identity only, any symlink
lock (dangling, or pointing at a FIFO, directory, loop, or regular
file) is stealable by inode instead of wedging every run or
impersonating a holder — its target is never touched, and lock
creation links a complete record into place rather than creating
an empty file first, steal freshness is rechecked on the displaced file so
a heartbeating holder is linked back rather than stolen, the
heartbeat touches only the owned inode, and a displaced
successor lock is linked back or, if that conflicts, preserved
aside and named rather than deleted — on release as on steal; a
directory or FIFO at the lock path is likewise stealable by inode,
a non-empty directory preserved aside and named, and an invalid
pid never proves a fresh lock dead);
corrupt state is quarantined to a `.corrupt-*` file and corrupt
packs are reported and left byte-identical. A numeric
counterexample is trusted from state only when it is internally
consistent and exact-shape within the same bounds production
writes (entry count, text lengths) — a mismatch actual outside
tolerance (one mismatch per key, never mixed with failure
entries), a margin whose finite non-negative demand exceeds its
capacity with a consistent utilization (checked overflow-safely:
a demand/capacity quotient past the double range is compared in
log space) and no contradictory marker (failure entries normalise by exact key allowlist: an
unknown marker drops the entry, so a passing margin carrying a
detail is never laundered into failure evidence, in production
or in validation), or a real solver-failure shape; extra fields
on a record or counterexample entry, `not_checkable` reasons
production does not write, and reasons contradicting the verdict
are rechecked. Manifest packs must resolve (real path, symlinks
included) inside the seed directory, with confinement and listing
identity verified on the opened inode at read time — a symlink
swapped in after listing, outside or to a different in-seed pack,
is refused unread, hardlink aliases dedupe by identity, and a
pack that is the manifest or state file itself is named
(`pack_is_manifest` / `pack_is_state_file`) and excluded. Pack
and state writes re-verify destination identity and content at
install time by rename-aside/restore, so a FIFO, directory, or
outside edit swapped in during checking or during the tmp write
is preserved and named, never renamed over; state quarantine
verifies identity the same way. Installs run through pinned
parent handles and post-install identity is rechecked, so a pack
or state parent, or the state symlink itself, retargeted during
the write is named as a misdirected write instead of being
reported landed (preserved-aside names are real paths). A
present manifest is authoritative: an invalid, outside, corrupt,
oversized, torn, or over-cap manifest scans nothing, and only a
missing manifest falls back to the directory scan — and a
manifest appearing or changing after listing (in-place content
edits included: the listing baseline is identity plus a content
hash) is rechecked before every pack read, at pack flush (even a
no-op flush), and once more at the end of the run, stopping
further reads and refusing pack writes under the stale listing
(`manifest_changed_during_scan`). The directory scan is
bounded without materialising every name; a directory or
manifest scan past the pack cap is reported as
`pack_scan_truncated` with counts. Pack/state/manifest reads
stop one byte past their size bound even if the file grows
mid-read and report `torn_read` (after bounded retries) rather
than spliced content — torn state aborts named without
quarantine, and a pack or state changed by an outside writer
during the run is preserved and named instead of overwritten.
Failure/output mapping is scan-bounded, `__proto__`-style
expected/claim keys are ordinary keys, state saves throttle on
a doubling interval (unchanged state is not rewritten) and
state is pruned claim-cache-first, then DTU records (the claim
cache is the redundant copy), least-recently-used-first within
each (recency refreshed on cache hits), by the exact minimal
prefix of that order that fits its own read bound —
committed and reported with
a running total (`state_pruned`, `statePruned` in the summary)
only once the pruned text persists — instead of growing into
quarantine, and
`--write` patches
only the effective `meta.scrutiny` span of the raw pack text, so
numbers keep their exact precision and duplicate keys survive.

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
