#!/usr/bin/env python3
"""ULW C20/C21 selftest (offline, no browser): the value-assertion form on
code recipes + coverage-kind labelling enforcement.

    python3 test_c20_c21_value_form.py [tree_root]

Proves (C20): a code recipe may carry a top-level `value_assertion` — the
declared reference case — validated by the same declaration rules as the
value-assert template's; malformed assertions are refused with named
reasons; replay executes a declared assertion against the value the
handler reports (match stands · mismatch is STILL_FAILING · a FIXED that
reports no value is capped NEEDS_HUMAN as not executed); a null declaration
files UNDECLARED and executes nothing.
Proves (C21): coverage_kind is derived wherever a declaration appears
(correctness / drift / undeclared / none); the value-assert template
stamps it at the source; template_instances() carries it; value_coverage
counts the three kinds separately; and cap_verdict caps a drift FIXED at
NEEDS_HUMAN with the uncapped verdict preserved — a self-referenced pass
can never leave capping as a correctness FIXED, while a correctness FIXED
stands.
On the pristine walker (the head this build branched from) this fails:
validate_recipe accepts a bogus value_assertion silently, recipes has no
coverage_kind / apply_value_assertion, template results carry no
coverage_kind field, and cap_verdict lets a drift FIXED stand.
"""
import json
import os
import sys
import tempfile

ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "selftest"))

from concord_walker import recipes as R  # noqa: E402
from concord_walker import recipe_templates as T  # noqa: E402
from concord_walker import coverage as C  # noqa: E402
from fixture_app_imm14 import driver_for  # noqa: E402

RESULTS = []


def case(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:
        ok, detail = False, "%s: %s" % (type(e).__name__, e)
    RESULTS.append((name, ok))
    print("%s %s — %s" % ("PASS" if ok else "FAIL", name, detail))


BASE = {"author": "muse-b2", "reviewer": "dutch", "status": "active",
        "authored_on": "2026-11-29", "verified_against": None,
        "packet_id": "chem@f4f1f77ff:v1"}

INDEP = {"reference": "CRC Handbook, water molar mass", "validity_range": [0, 1000],
         "review_source": "independent"}
SELFREF = {"reference": "the lens's own docs", "validity_range": "0..10000",
           "review_source": "self-referenced"}

VA_INDEP = {"control": "Compute", "action": "chem.compute", "inputs": {"mass_g": 18.015},
            "expected": 1.0, "tolerance": 0.001, "declaration": INDEP}
VA_SELFREF = dict(VA_INDEP, declaration=SELFREF)
VA_NULL = {"control": "Compute", "action": "chem.compute", "declaration": None}


def _code_recipe(**kw):
    raw = dict(BASE, id="C20-T", kind="code", handler="_prod_scan")
    raw.update(kw)
    return raw


def _write(d, name, obj):
    with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
        json.dump(obj, fh)


# ------------------------------------------------------------- C20: the form
def c_declared_assertion_loads():
    rec, reasons = R.validate_recipe(_code_recipe(value_assertion=VA_INDEP))
    return rec is not None and not reasons, "reasons=%s" % reasons


def c_assertion_not_object_refused():
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion="soon"))
    return any("value_assertion must be an object" in r for r in reasons), "reasons=%s" % reasons


def c_missing_declaration_key_refused():
    va = {"control": "Compute", "expected": 1.0}
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion=va))
    return any("must carry a declaration" in r for r in reasons), "reasons=%s" % reasons


def c_bad_review_source_refused():
    va = dict(VA_INDEP, declaration={"reference": "x", "validity_range": "0..1",
                                     "review_source": "a-friend"})
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion=va))
    return any("review_source" in r for r in reasons), "reasons=%s" % reasons


def c_declared_without_expected_refused():
    va = {"control": "Compute", "declaration": INDEP}
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion=va))
    return any("expected is required" in r for r in reasons), "reasons=%s" % reasons


def c_non_numeric_expected_refused():
    va = dict(VA_INDEP, expected="about one")
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion=va))
    return any("expected must be a number" in r for r in reasons), "reasons=%s" % reasons


def c_negative_tolerance_refused():
    va = dict(VA_INDEP, tolerance=-0.5)
    _rec, reasons = R.validate_recipe(_code_recipe(value_assertion=va))
    return any("tolerance" in r for r in reasons), "reasons=%s" % reasons


def c_null_declaration_loads_undeclared():
    rec, reasons = R.validate_recipe(_code_recipe(value_assertion=VA_NULL))
    ok = rec is not None and R.coverage_kind(rec) == "undeclared"
    return ok, "rec=%s reasons=%s kind=%s" % (bool(rec), reasons, R.coverage_kind(rec or {}))


# ------------------------------------------------- C20: replay executes it
def _fixed_res(**kw):
    res = {"verdict": "FIXED", "method": "code:_prod_scan", "notes": "handler ok", "evidence": []}
    res.update(kw)
    return res


def c_execution_match_stands():
    res = R.apply_value_assertion(_code_recipe(value_assertion=VA_INDEP), _fixed_res(value=1.0005))
    ok = res["verdict"] == "FIXED" and res["value_assertion"]["executed"] is True \
        and res["coverage_kind"] == "correctness"
    return ok, "res=%s" % {k: res.get(k) for k in ("verdict", "value_assertion", "coverage_kind")}


def c_execution_mismatch_still_failing():
    res = R.apply_value_assertion(_code_recipe(value_assertion=VA_INDEP), _fixed_res(value=2.5))
    ok = res["verdict"] == "STILL_FAILING" and "!= expected" in res["notes"]
    return ok, "verdict=%s notes=%s" % (res["verdict"], res["notes"][:80])


def c_execution_no_value_needs_human():
    res = R.apply_value_assertion(_code_recipe(value_assertion=VA_INDEP), _fixed_res())
    ok = res["verdict"] == "NEEDS_HUMAN" and res.get("uncapped_verdict") == "FIXED" \
        and "not executed" in res["notes"]
    return ok, "verdict=%s notes=%s" % (res["verdict"], res["notes"][:80])


def c_execution_null_declaration_stands():
    res = R.apply_value_assertion(_code_recipe(value_assertion=VA_NULL), _fixed_res())
    ok = res["verdict"] == "FIXED" and res.get("coverage_kind") == "undeclared" \
        and "value_assertion" not in res
    return ok, "res=%s" % {k: res.get(k) for k in ("verdict", "coverage_kind")}


def c_execution_failure_verdict_stands():
    res = R.apply_value_assertion(_code_recipe(value_assertion=VA_INDEP),
                                  {"verdict": "STILL_FAILING", "method": "code:x",
                                   "notes": "broken", "evidence": [], "value": 2.5})
    ok = res["verdict"] == "STILL_FAILING" and res["notes"] == "broken" \
        and res.get("coverage_kind") == "correctness"
    return ok, "res=%s" % {k: res.get(k) for k in ("verdict", "notes", "coverage_kind")}


def c_no_assertion_untouched():
    res = R.apply_value_assertion(_code_recipe(), _fixed_res(value=9))
    ok = res["verdict"] == "FIXED" and "coverage_kind" not in res and "value_assertion" not in res
    return ok, "res keys=%s" % sorted(res)


# ------------------------------------------------------- C21: the labelling
def c_coverage_kind_mapping():
    checks = [
        (R.coverage_kind(_code_recipe(value_assertion=VA_INDEP)), "correctness"),
        (R.coverage_kind(_code_recipe(value_assertion=VA_SELFREF)), "drift"),
        (R.coverage_kind(_code_recipe(value_assertion=VA_NULL)), "undeclared"),
        (R.coverage_kind(_code_recipe()), None),
        (R.coverage_kind({"kind": "template", "template": "value-assert",
                          "params": {"declaration": INDEP}}), "correctness"),
        (R.coverage_kind({"kind": "template", "template": "value-assert",
                          "params": {"declaration": SELFREF}}), "drift"),
        (R.coverage_kind({"kind": "template", "template": "value-assert",
                          "params": {"declaration": None}}), "undeclared"),
        (R.coverage_kind({"kind": "template", "template": "escape", "params": {}}), None),
    ]
    bad = [(got, want) for got, want in checks if got != want]
    return not bad, "mismatches=%s" % bad


def c_value_coverage_counts_separate():
    with tempfile.TemporaryDirectory() as d:
        _write(d, "a.json", dict(_code_recipe(value_assertion=VA_INDEP), id="C21-A"))
        _write(d, "b.json", dict(_code_recipe(value_assertion=VA_SELFREF), id="C21-B"))
        _write(d, "c.json", dict(_code_recipe(value_assertion=VA_NULL), id="C21-C"))
        _write(d, "e.json", dict(_code_recipe(), id="C21-E"))
        registry, refusals, _ov = R.load_registry(d)
        counts = R.value_coverage(registry)
        ok = counts == {"correctness": 1, "drift": 1, "undeclared": 1} and not refusals
        return ok, "counts=%s refusals=%s" % (counts, refusals)


def c_template_instances_carry_kind():
    with tempfile.TemporaryDirectory() as d:
        _write(d, "v.json", dict(BASE, id="C21-V", kind="template", template="value-assert",
                                 params={"control": "Compute", "expected": 12,
                                         "declaration": SELFREF},
                                 tier=1, case_source="observed",
                                 discriminator="pre-fix replay: STILL_FAILING — value 13 != 12"))
        registry, refusals, _ov = R.load_registry(d)
        inst = R.template_instances(registry).get("C21-V", {})
        ok = inst.get("coverage_kind") == "drift" and not refusals
        return ok, "inst=%s refusals=%s" % (inst, refusals)


def c_template_stamps_kind_at_source():
    d = driver_for("value-assert", "fixed")
    res = T.value_assert(d, control="Compute", inputs={"Side A": "3", "Side B": "4"},
                         expected=12, tolerance=0.001, declaration=INDEP)
    ok1 = res["verdict"] == T.FIXED and res.get("coverage_kind") == "correctness"
    d2 = driver_for("value-assert", "fixed")
    res2 = T.value_assert(d2, control="Compute", inputs={"Side A": "3", "Side B": "4"},
                          expected=12, tolerance=0.001, declaration=SELFREF)
    ok2 = res2["verdict"] == T.FIXED and res2.get("coverage_kind") == "drift"
    d3 = driver_for("value-assert", "fixed")
    res3 = T.value_assert(d3, control="Compute", action="area", declaration=None)
    ok3 = res3["verdict"] == T.HUMAN and res3.get("coverage_kind") == "undeclared"
    return ok1 and ok2 and ok3, "kinds=%s/%s/%s" % (res.get("coverage_kind"),
                                                   res2.get("coverage_kind"),
                                                   res3.get("coverage_kind"))


# --------------------------------------------------- C21: the capping rule
def c_drift_fixed_capped():
    res = {"verdict": "FIXED", "method": "template:value-assert", "notes": "value ok",
           "evidence": [], "coverage_kind": "drift"}
    out = C.cap_verdict("C21-X", res, {"C21-X"})
    ok = out["verdict"] == "NEEDS_HUMAN" and out.get("uncapped_verdict") == "FIXED" \
        and out.get("capped") is True and "drift coverage only" in out["notes"] \
        and out["coverage_basis"] == "recipe"
    return ok, "out=%s" % {k: out.get(k) for k in ("verdict", "uncapped_verdict", "capped", "coverage_basis")}


def c_correctness_fixed_stands():
    res = {"verdict": "FIXED", "method": "template:value-assert", "notes": "value ok",
           "evidence": [], "coverage_kind": "correctness"}
    out = C.cap_verdict("C21-Y", res, {"C21-Y"})
    return out["verdict"] == "FIXED" and not out.get("capped"), "out verdict=%s" % out["verdict"]


def c_drift_still_failing_stands():
    res = {"verdict": "STILL_FAILING", "method": "template:value-assert", "notes": "value off",
           "evidence": [], "coverage_kind": "drift"}
    out = C.cap_verdict("C21-Z", res, {"C21-Z"})
    return out["verdict"] == "STILL_FAILING" and not out.get("capped"), "out verdict=%s" % out["verdict"]


def c_end_to_end_selfref_template_pass_capped():
    """The full C21 chain on fixtures: a self-referenced value-assert PASSES
    at the template, is stamped drift, and cap_verdict refuses to let it
    stand as a correctness FIXED."""
    d = driver_for("value-assert", "fixed")
    inst = T.make_instance("value-assert", control="Compute",
                           inputs={"Side A": "3", "Side B": "4"}, expected=12,
                           tolerance=0.001, declaration=SELFREF)
    res = inst(d)
    template_verdict = res["verdict"]
    out = C.cap_verdict("C21-E2E", res, {"C21-E2E"})
    ok = template_verdict == "FIXED" and out["verdict"] == "NEEDS_HUMAN" \
        and out.get("uncapped_verdict") == "FIXED"
    return ok, "template=%s capped=%s" % (template_verdict, out["verdict"])


case("C20: declared value_assertion on a code recipe loads", c_declared_assertion_loads)
case("C20: value_assertion not an object refused", c_assertion_not_object_refused)
case("C20: value_assertion without the declaration key refused", c_missing_declaration_key_refused)
case("C20: bad review_source in value_assertion refused", c_bad_review_source_refused)
case("C20: declared assertion without expected refused", c_declared_without_expected_refused)
case("C20: non-numeric expected refused", c_non_numeric_expected_refused)
case("C20: negative tolerance refused", c_negative_tolerance_refused)
case("C20: null declaration loads and files UNDECLARED", c_null_declaration_loads_undeclared)
case("C20: replay — reported value within tolerance stands", c_execution_match_stands)
case("C20: replay — reported value outside tolerance is STILL_FAILING", c_execution_mismatch_still_failing)
case("C20: replay — FIXED with no reported value is NEEDS_HUMAN (not executed)", c_execution_no_value_needs_human)
case("C20: replay — null declaration executes nothing, verdict stands", c_execution_null_declaration_stands)
case("C20: replay — a failure verdict stands, stamped", c_execution_failure_verdict_stands)
case("C20: recipe without value_assertion is untouched", c_no_assertion_untouched)
case("C21: coverage_kind mapping wherever a declaration appears", c_coverage_kind_mapping)
case("C21: value_coverage counts the three kinds separately", c_value_coverage_counts_separate)
case("C21: template_instances carries coverage_kind", c_template_instances_carry_kind)
case("C21: value-assert template stamps coverage_kind at the source", c_template_stamps_kind_at_source)
case("C21: cap_verdict caps a drift FIXED at NEEDS_HUMAN", c_drift_fixed_capped)
case("C21: cap_verdict lets a correctness FIXED stand", c_correctness_fixed_stands)
case("C21: cap_verdict lets a drift STILL_FAILING stand", c_drift_still_failing_stands)
case("C21: end-to-end — self-referenced template pass is capped, never correctness", c_end_to_end_selfref_template_pass_capped)

fails = [n for n, ok in RESULTS if not ok]
print()
print("SELFTEST C20/C21 VALUE FORM: %s (%d/%d passed)" % ("PASS" if not fails else "FAIL",
                                                         len(RESULTS) - len(fails), len(RESULTS)))
sys.exit(1 if fails else 0)
