#!/usr/bin/env python3
"""ULW C18 selftest (offline, no browser): recipe priority-tier enforcement
in replay.

    python3 test_c18_tier_plan.py [tree_root]

Proves: the tier plan (recipes.plan_tiers) always runs Tier 1; runs Tier 2
within the per-lens cap (ticket-id order, per lens — not global) and
defers the rest with the cap named; rotates Tier 3 deterministically
(successive rotations cycle the whole set, disjointly); treats a tierless
instance as run (never silently held); counts run / deferred-by-cap /
deferred-by-rotation separately; template_instances() carries the tier
from the registry; and the Reverifier is wired to the plan (built at
start from the registry + store, consulted in run(), a deferral answered
NEEDS_HUMAN naming the tier plan — the wiring pin pattern of the IMM-13
selftest; the live Reverifier path itself is walker-box work, declared).
On the pristine walker (the head this build branched from) this fails:
recipes has no plan_tiers, template_instances carries no tier, and
reverify.py never mentions the plan.
"""
import json
import os
import sys
import tempfile

ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from concord_walker import recipes as R  # noqa: E402

RESULTS = []


def case(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:
        ok, detail = False, "%s: %s" % (type(e).__name__, e)
    RESULTS.append((name, ok))
    print("%s %s — %s" % ("PASS" if ok else "FAIL", name, detail))


def _inst(tier):
    return {"template": "escape", "params": {}, "tier": tier}


def _lens_of(mapping):
    return lambda tid: mapping.get(tid)


def c_tier1_always_runs():
    inst = {"T1-%02d" % i: _inst(1) for i in range(25)}
    plan = R.plan_tiers(inst, _lens_of({t: "chem" for t in inst}), tier2_cap=2)
    ok = all(e["decision"] == "run" for e in plan.values()) and len(plan) == 25
    return ok, "ran=%d" % sum(1 for e in plan.values() if e["decision"] == "run")


def c_tier2_within_cap():
    inst = {"T2-%02d" % i: _inst(2) for i in range(5)}
    plan = R.plan_tiers(inst, _lens_of({t: "chem" for t in inst}), tier2_cap=5)
    return all(e["decision"] == "run" for e in plan.values()), "plan=%s" % \
        {t: e["decision"] for t, e in plan.items()}


def c_tier2_over_cap_defers_in_order():
    inst = {"T2-%02d" % i: _inst(2) for i in range(5)}
    plan = R.plan_tiers(inst, _lens_of({t: "chem" for t in inst}), tier2_cap=2)
    ran = sorted(t for t, e in plan.items() if e["decision"] == "run")
    deferred = sorted(t for t, e in plan.items() if e["decision"] == "defer")
    ok = ran == ["T2-00", "T2-01"] and deferred == ["T2-02", "T2-03", "T2-04"] \
        and all("cap" in plan[t]["reason"] and "carried over" in plan[t]["reason"] for t in deferred)
    return ok, "ran=%s deferred=%s" % (ran, deferred)


def c_cap_is_per_lens_not_global():
    inst = {"A-1": _inst(2), "A-2": _inst(2), "B-1": _inst(2), "B-2": _inst(2)}
    lens = {"A-1": "alpha", "A-2": "alpha", "B-1": "beta", "B-2": "beta"}
    plan = R.plan_tiers(inst, _lens_of(lens), tier2_cap=1)
    ran = sorted(t for t, e in plan.items() if e["decision"] == "run")
    return ran == ["A-1", "B-1"], "ran=%s (one per lens)" % ran


def c_tier3_rotation_cycles_all():
    inst = {"T3-%d" % i: _inst(3) for i in range(6)}
    lens = {t: "chem" for t in inst}
    seen = []
    for rotation in range(3):
        plan = R.plan_tiers(inst, _lens_of(lens), tier3_window=3, rotation=rotation)
        ran = frozenset(t for t, e in plan.items() if e["decision"] == "run")
        seen.append(ran)
    union = frozenset().union(*seen)
    disjoint = sum(len(s) for s in seen) == len(union)
    ok = union == frozenset(inst) and disjoint and all(len(s) == 2 for s in seen)
    return ok, "per-rotation ran=%s" % [sorted(s) for s in seen]


def c_tier3_deferral_names_rotation():
    inst = {"T3-0": _inst(3), "T3-1": _inst(3)}
    plan = R.plan_tiers(inst, _lens_of({"T3-0": "chem", "T3-1": "chem"}),
                        tier3_window=3, rotation=0)
    d = plan["T3-1"]
    ok = d["decision"] == "defer" and "rotation" in d["reason"] and "carried over" in d["reason"]
    return ok, "reason=%s" % d["reason"]


def c_tierless_runs():
    plan = R.plan_tiers({"X-1": _inst(None)}, _lens_of({"X-1": "chem"}))
    return plan["X-1"]["decision"] == "run", "entry=%s" % plan["X-1"]


def c_counts_separate():
    inst = {"A": _inst(1), "B": _inst(2), "C": _inst(2), "D": _inst(3), "E": _inst(3)}
    lens = {t: "chem" for t in inst}
    plan = R.plan_tiers(inst, _lens_of(lens), tier2_cap=1, tier3_window=3, rotation=0)
    counts = R.tier_plan_counts(plan)
    ok = counts == {"run": 3, "deferred_tier2_cap": 1, "deferred_tier3_rotation": 1}
    return ok, "counts=%s" % counts


def c_instances_carry_tier_from_registry():
    base = {"author": "muse-b2", "reviewer": "dutch", "status": "active",
            "authored_on": "2026-11-29", "verified_against": None,
            "packet_id": "chem@f4f1f77ff:v1"}
    with tempfile.TemporaryDirectory() as d:
        with open(os.path.join(d, "v.json"), "w", encoding="utf-8") as fh:
            json.dump(dict(base, id="C18-V", kind="template", template="escape",
                           params={}, tier=2, case_source="observed",
                           discriminator="pre-fix replay: STILL_FAILING"), fh)
        registry, refusals, _ov = R.load_registry(d)
        inst = R.template_instances(registry).get("C18-V", {})
        ok = inst.get("tier") == 2 and not refusals
        return ok, "inst tier=%s refusals=%s" % (inst.get("tier"), refusals)


def c_wiring_pin():
    path = os.path.join(ROOT, "concord_walker", "reverify.py")
    with open(path, encoding="utf-8") as fh:
        src = fh.read()
    ok = "plan_tiers(" in src and "tier_plan_counts" in src \
        and "deferred by the tier plan (ULW C18)" in src \
        and 'self.tier_plan.get(tid)' in src
    return ok, "reverify.py builds + consults the tier plan" if ok else "wiring missing"


case("tier 1 always runs, uncapped", c_tier1_always_runs)
case("tier 2 under the cap all run", c_tier2_within_cap)
case("tier 2 over the cap defers in ticket-id order, cap named", c_tier2_over_cap_defers_in_order)
case("the tier-2 cap is per lens, not global", c_cap_is_per_lens_not_global)
case("tier 3 rotation cycles the whole set, disjointly", c_tier3_rotation_cycles_all)
case("tier 3 deferral names the rotation + carry-over", c_tier3_deferral_names_rotation)
case("a tierless instance runs (never silently held)", c_tierless_runs)
case("plan counts keep run / cap-deferred / rotation-deferred separate", c_counts_separate)
case("template_instances carries the tier from the registry", c_instances_carry_tier_from_registry)
case("wiring pin: reverify builds + consults the tier plan", c_wiring_pin)

fails = [n for n, ok in RESULTS if not ok]
print()
print("SELFTEST C18 TIER PLAN: %s (%d/%d passed)" % ("PASS" if not fails else "FAIL",
                                                    len(RESULTS) - len(fails), len(RESULTS)))
sys.exit(1 if fails else 0)
