#!/usr/bin/env python3
"""Selftest for ULW C19 — per-lens corpus time cap + carry-over queue.

C19's premise: a per-lens replay budget existed (ReplayBudget) but its shipped
defaults (60 + 25 s/ticket, cap 900 s) were never priced against measured replay
costs — the CB-1422 rerun under-allocated for 193 of 266 lenses on those defaults
and completed only on a hand-set desk override that still cut 13 of one lens's 16
tickets; and what any cap cut got a coverage reason and nothing else — no queue.

The fix pinned here:
  * ReplayBudget's defaults are the priced values (base 120 s, 90 s/ticket,
    corpus cap 1,800 s), derived in the class docstring from the rerun records;
    for_lens never exceeds cap_s — the cap binds as a cap.
  * ReplayRun collects every ticket the cap cuts into the carry-over queue:
    the lens block's `carryover` list + ReplayRun.carryover (tid -> lens),
    while the ticket keeps its R_BUDGET coverage reason. Other skip paths
    (admin gate, no-replay) are NOT the cap's queue and stay out of it.

Run: python3 walker/selftest/test_c19_corpus_cap.py   (exit 0 = pass)
"""
import os, sys, tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from concord_walker import coverage as cov
from concord_walker.replay import ReplayRun
from concord_walker.runstate import ReplayBudget

passed = failed = 0


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        print("  ok   %s" % name)
    else:
        failed += 1
        print("  FAIL %s  %s" % (name, extra))


# ------------------------------------------------------------------ stubs
class Store:
    def __init__(self, tids, lens="demo"):
        self.base = {t: {"lens": lens, "status": "FIXED_PENDING_VERIFY"} for t in tids}

    def lane(self, tid):
        return "lens"

    def status(self, tid):
        return "FIXED_PENDING_VERIFY"

    def get(self, tid):
        return self.base.get(tid)


class Ledger:
    dry = True

    def __init__(self):
        self.writes = []

    def write_verdict(self, res, upd, **kw):
        self.writes.append(("verdict", res["id"]))

    def write_attempt(self, res, status, **kw):
        self.writes.append(("attempt", res["id"]))


class Rec:
    def judgment(self, *a, **kw):
        pass


class RV:
    def __init__(self):
        self.cfg = {}
        self.live_walk_count = 0
        self.rec = Rec()
        self.ran = []

    def adopt_walk(self, slug, lw):
        pass

    def run(self, tid):
        self.ran.append(tid)
        return {"id": tid, "lens": "demo", "verdict": "STILL_FAILING", "method": "stub",
                "prior_status": "FIXED_PENDING_VERIFY", "evidence": [], "notes": ""}


def make_run(tids, budget, **kw):
    rv = RV()
    run = ReplayRun(rv, Store(tids), Ledger(), live_sha="sha", run_id="run",
                    walker_version="t", run_dir=tempfile.mkdtemp(), tester="t1",
                    log=lambda *a: None, replay_budget=budget, **kw)
    return run, rv


# ------------------------------------------------------------------ the priced cap
b = ReplayBudget()
check("priced defaults: base 120, per-ticket 90, corpus cap 1800",
      (b.base_s, b.per_ticket_s, b.cap_s) == (120, 90, 1800),
      "got %s" % ((b.base_s, b.per_ticket_s, b.cap_s),))
check("for_lens(0) is the base", b.for_lens(0) == 120)
check("for_lens(8) = 120 + 8*90 = 840 (the median rerun lens)", b.for_lens(8) == 840)
check("for_lens(18) = 1740, still under the cap", b.for_lens(18) == 1740)
check("the cap BINDS: for_lens(19) = 1800, not 1830", b.for_lens(19) == 1800)
check("the cap binds however large the corpus: for_lens(500) = 1800", b.for_lens(500) == 1800)
check("a per-run override still wins", ReplayBudget(override_s=42).for_lens(50) == 42)
cfg_b = ReplayBudget.from_config({"thresholds": {"replay_budget_cap_s": 600}})
check("from_config still reads thresholds", cfg_b.cap_s == 600 and cfg_b.per_ticket_s == 90)

# ------------------------------------------------------------------ carry-over: full cut
tids = ["FIX-demo-001", "FIX-demo-002", "FIX-demo-003", "FIX-demo-004"]
run, rv = make_run(tids, ReplayBudget(override_s=-1))
block = run.replay_lens("demo", None)
check("cap at zero: nothing ran", rv.ran == [] and run.results == {})
check("every cut ticket is in the lens block's carryover, in order",
      block.get("carryover") == tids, "got %r" % block.get("carryover"))
check("every cut ticket is in the run carry-over queue, mapped to its lens",
      run.carryover == {t: "demo" for t in tids}, "got %r" % run.carryover)
check("cut tickets keep the R_BUDGET coverage reason",
      all(run.skipped[t].startswith(cov.R_BUDGET) for t in tids))

# ------------------------------------------------------------------ carry-over: partial cut
tids5 = ["FIX-demo-00%d" % i for i in range(1, 6)]
run, rv = make_run(tids5, ReplayBudget(override_s=10 ** 9))
orig = ReplayRun._over_budget
calls = {"n": 0}


def over_after_two(budget_s, t0):
    calls["n"] += 1
    return calls["n"] > 2


ReplayRun._over_budget = staticmethod(over_after_two)
try:
    block = run.replay_lens("demo", None)
finally:
    ReplayRun._over_budget = orig
check("partial cut: the first two ran", rv.ran == tids5[:2], "got %r" % rv.ran)
check("partial cut: the remaining three carried over, in order",
      block.get("carryover") == tids5[2:], "got %r" % block.get("carryover"))
check("partial cut: run queue holds exactly the three", sorted(run.carryover) == tids5[2:])
check("partial cut: verdict counts name only what ran",
      block["counts"] == {"STILL_FAILING": 2}, "got %r" % block["counts"])

# ------------------------------------------------------------------ other skips are not the cap's queue
run, rv = make_run(tids, ReplayBudget(override_s=-1))
block = run.replay_lens("demo", None, admin_gate=True)
check("admin-gate skips stay OUT of the carry-over queue",
      run.carryover == {} and "carryover" not in block)
run, rv = make_run(tids, ReplayBudget(override_s=-1), no_replay=True)
block = run.replay_lens("demo", None)
check("no-replay skips stay OUT of the carry-over queue",
      run.carryover == {} and "carryover" not in block)

print("\nSELFTEST C19 CORPUS CAP: %s (%d/%d passed)" % ("PASS" if failed == 0 else "FAIL", passed, passed + failed))
sys.exit(0 if failed == 0 else 1)
