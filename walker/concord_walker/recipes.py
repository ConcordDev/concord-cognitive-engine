"""Recipe registry (IMM-13 / MST-W1-13): the single authority on which tickets
hold hand-written verification recipes.

Until now the set of hand recipes lived as a hardcoded dict inside
reverify.Reverifier, with no record of who wrote a recipe, who reviewed it, or
whether it had gone stale — so nothing stopped a recipe authored (or reviewed)
by the very seat that fixed the ticket from verifying that fix, and nothing
retired a recipe written against an old build. The registry moves that set
into data: one JSON file per recipe under walker/recipes/ (schema:
walker/recipes/SCHEMA.md), loaded and enforced here.

Loader rules (MST-W1-13, founder answers folded into the claimable spec):
  * author != the ticket's fixer, and reviewer != the ticket's fixer — a
    fixer never grades its own fix, directly or by proxy.
  * reviewers are Dutch or the Zuko desk; any other reviewer is refused.
  * draft recipes are refused; stale recipes are refused — staleness is the
    recorded status OR computed: authored_on older than max_age_days, or a
    pinned verified_against that does not match the build under verification.
  * override_reason is usable by Dutch only: a recipe carrying an override
    signed by Dutch loads despite a refusal, and the override is REPORTED in
    the load result, never silent. An override signed by anyone else is
    itself a refusal.
Every refusal carries its reasons. A ticket whose recipe is refused (or has
no registry entry) is simply not in the dispatch set: it falls to the generic
checks and cap_verdict caps it at NEEDS_HUMAN — refusal always fails toward
the human queue, never toward a verification.

Value assertions (ULW C20/C21, gate §9): the value-assert TEMPLATE has
carried a declared reference case since corrections #8/#9, but a code recipe
had no way to declare one, and the independent-vs-self-referenced label
lived only as prose in a verdict's notes. The schema now gives every recipe
kind an optional `value_assertion` object — {declaration, expected,
tolerance, inputs, control, action} — validated by the same declaration
rules as the template's, and derives a machine-readable `coverage_kind`
from the declaration wherever one appears: "correctness" (independent),
"drift" (self-referenced — drift coverage only, never correctness), or
"undeclared" (declaration filed null, the gap in the open). Replay executes
a code recipe's declared assertion against the value its handler reports
(apply_value_assertion), stamps the coverage_kind on verdicts, and
cap_verdict caps a drift FIXED at NEEDS_HUMAN — a self-referenced pass can
never be quoted as a correctness verification.

Priority tiers (ULW C18, gate §8): plan_tiers below turns the CB-0810 tier
field into replay enforcement — Tier 1 always runs, Tier 2 runs within a
per-lens cap, Tier 3 rotates deterministically; a deferred instance is
answered NEEDS_HUMAN with the deferral named, never silently dropped.

Pure stdlib; no browser, no page JavaScript. The registry only reads files.
"""
import json
import os
from datetime import date

from . import recipe_templates as _templates

# Reviewers of record for walker recipes (MST-W1-13): the founder and his desk.
REVIEWERS = ("dutch", "zuko-desk")
# Only Dutch may override a refusal (override_reason usable by Dutch only).
OVERRIDERS = ("dutch",)
STATUSES = ("active", "draft", "stale")
KINDS = ("code", "repro-steps", "template")
DEFAULT_MAX_AGE_DAYS = 90


def default_recipes_dir():
    """walker/recipes/ beside this package, resolved from this file so the
    registry is found wherever the walker tree lives."""
    return os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "recipes")


def _parse_date(value):
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _check_expect_endpoints(value, reasons):
    if value is None:
        return
    if not isinstance(value, list):
        reasons.append("expect_endpoints must be a list")
        return
    for i, ep in enumerate(value):
        if not isinstance(ep, dict):
            reasons.append("expect_endpoints[%d] must be an object" % i)
            continue
        if not isinstance(ep.get("method"), str) or not ep.get("method"):
            reasons.append("expect_endpoints[%d].method is required" % i)
        if not isinstance(ep.get("path"), str) or not ep.get("path"):
            reasons.append("expect_endpoints[%d].path is required" % i)
        status = ep.get("expect_status")
        if status is not None and not isinstance(status, int):
            reasons.append("expect_endpoints[%d].expect_status must be an integer" % i)


def validate_recipe(raw, today=None, expect_sha=None):
    """Intrinsic validation of one parsed recipe object (schema + status +
    reviewer membership + staleness). Returns (recipe, reasons): recipe is the
    normalized dict when reasons is empty, else None. Authorship against a
    specific fixer is extrinsic — see check_authorship."""
    if not isinstance(raw, dict):
        return None, ["recipe file must contain one JSON object"]
    reasons = []
    _check_case_source(raw, reasons)
    _check_packet_id(raw, reasons)
    rid = raw.get("id")
    if not isinstance(rid, str) or not rid:
        reasons.append("id is required (the ticket id this recipe verifies)")
    kind = raw.get("kind", "code")
    if kind not in KINDS:
        reasons.append("kind must be one of %s" % (", ".join(KINDS)))
    if kind == "code":
        handler = raw.get("handler")
        if not isinstance(handler, str) or not handler:
            reasons.append("handler is required for kind=code (the walker method name)")
    if kind == "template":
        # LC-06: a template instance binds one of the IMM-14 templates with
        # parameters from its declared list — nothing else is a recipe.
        if raw.get("handler"):
            reasons.append("handler must be omitted for kind=template")
        tname = raw.get("template")
        spec = _templates.TEMPLATES.get(tname) if isinstance(tname, str) else None
        if spec is None:
            reasons.append("template must be one of %s" % (", ".join(sorted(_templates.TEMPLATES))))
        else:
            params = raw.get("params") or {}
            if not isinstance(params, dict):
                reasons.append("params must be an object for kind=template")
            else:
                extra = sorted(set(params) - set(spec["params"]))
                if extra:
                    reasons.append("params %s are not %s template parameters (%s)"
                                   % (extra, tname, ", ".join(spec["params"])))
                if tname == "value-assert":
                    _check_declaration(params, reasons)
        # CB-0810 (documentation standard, amendment #2): an ACTIVE template
        # instance carries its priority tier and its discriminator — the
        # failure transcript from replaying the recipe against the pre-fix
        # shape, recorded in the file by the reviewer at acceptance. Drafts
        # are refused anyway; this binds the flip to active.
        if raw.get("status", "active") == "active":
            tier = raw.get("tier")
            if tier is not None and tier not in (1, 2, 3):
                reasons.append("tier must be 1, 2 or 3")
            if tier is None:
                reasons.append("active template instance requires a tier (CB-0810)")
            disc = raw.get("discriminator")
            if not isinstance(disc, str) or not disc.strip():
                reasons.append("active template instance requires a discriminator — "
                               "the pre-fix failure transcript recorded in the file (CB-0810)")
            if raw.get("case_source") not in ("observed", "extrapolated"):
                reasons.append("active template instance requires a case_source — "
                               "'observed' or 'extrapolated' (ruling #11)")
            if not raw.get("packet_id"):
                reasons.append("active template instance requires a packet_id — "
                               "the packet (lens@build:vN) it was written against (ruling #17)")
    # ULW C31 (gate §16, ruling #17): the packet citation binds EVERY kind at
    # active, not only template instances — a code or repro-steps recipe that
    # goes active without a packet_id cites bare control names, the exact
    # failure the ruling retires. Drafts are refused at load regardless; the
    # requirement binds the flip to active (the CB-0810 pattern).
    if raw.get("status", "active") == "active" and kind in ("code", "repro-steps"):
        if not raw.get("packet_id"):
            reasons.append("active %s recipe requires a packet_id — "
                           "the packet (lens@build:vN) it was written against (ruling #17)" % kind)
    author = raw.get("author")
    if not isinstance(author, str) or not author:
        reasons.append("author is required")
    reviewer = raw.get("reviewer")
    if not isinstance(reviewer, str) or not reviewer:
        reasons.append("reviewer is required")
    elif reviewer not in REVIEWERS:
        reasons.append("reviewer %r is not a reviewer of record (Dutch + Zuko desk)" % reviewer)
    status = raw.get("status", "active")
    if status not in STATUSES:
        reasons.append("status must be one of %s" % (", ".join(STATUSES)))
    elif status == "draft":
        reasons.append("draft recipe — drafts are never loaded")
    elif status == "stale":
        reasons.append("recipe is marked stale")
    authored = _parse_date(raw.get("authored_on"))
    if raw.get("authored_on") is not None and authored is None:
        reasons.append("authored_on must be an ISO date (YYYY-MM-DD)")
    max_age = raw.get("max_age_days", DEFAULT_MAX_AGE_DAYS)
    if not isinstance(max_age, int) or max_age < 0:
        reasons.append("max_age_days must be a non-negative integer")
        max_age = DEFAULT_MAX_AGE_DAYS
    if authored is not None and status == "active":
        today = today or date.today()
        age = (today - authored).days
        if age > max_age:
            reasons.append("stale: authored %s, %d days old (max %d)"
                           % (raw.get("authored_on"), age, max_age))
    pinned = raw.get("verified_against")
    if expect_sha and pinned and pinned != expect_sha:
        reasons.append("stale: verified against %s, current build is %s" % (pinned, expect_sha))
    _check_expect_endpoints(raw.get("expect_endpoints"), reasons)
    _check_value_assertion(raw, reasons)
    action = raw.get("expect_action")
    if action is not None and not isinstance(action, str):
        reasons.append("expect_action must be a string (domain.action)")
    if reasons:
        return None, reasons
    recipe = dict(raw)
    recipe.setdefault("kind", "code")
    recipe.setdefault("status", "active")
    recipe.setdefault("max_age_days", max_age)
    return recipe, []


import re as _re

_PACKET_ID = _re.compile(r"^[^@\s]+@[^:\s]+:v\d+$")


def _check_packet_id(raw, reasons):
    """Packet identity (walk-2 gate amendment #10 / ruling #17): a recipe
    references the PACKET ID it was written against — the canonical
    lens@build:vN — never a bare control name on its own, so a control
    name that survives a re-capture cannot silently change meaning under
    a recipe. The packet registry itself is the walker desk's; this layer
    validates the canonical shape wherever the field appears."""
    pid = raw.get("packet_id")
    if pid is not None and not (isinstance(pid, str) and _PACKET_ID.match(pid)):
        reasons.append("packet_id must be the canonical packet id (lens@build:vN)")


def _validate_declaration(decl, reasons):
    """One declaration value, wherever it appears (a value-assert template's
    params, or any recipe's value_assertion): null is the UNDECLARED filing
    and is valid; an object must cite its reference, its validity range, and
    its review source (independent = correctness check; self-referenced =
    drift coverage only)."""
    if decl is None:
        return
    if not isinstance(decl, dict):
        reasons.append("declaration must be an object or null")
        return
    if not isinstance(decl.get("reference"), str) or not decl.get("reference"):
        reasons.append("declaration.reference is required (the cited source)")
    vr = decl.get("validity_range")
    if not (isinstance(vr, str) and vr) and not (isinstance(vr, list) and len(vr) == 2):
        reasons.append("declaration.validity_range is required (text or [lo, hi])")
    if decl.get("review_source") not in ("independent", "self-referenced"):
        reasons.append("declaration.review_source must be 'independent' or 'self-referenced'")


def _check_declaration(params, reasons):
    """The value-assert declaration (corrections #8/#9): params must CARRY
    the declaration key — null files the action UNDECLARED in the open; an
    object is validated by _validate_declaration."""
    if "declaration" not in params:
        reasons.append("value-assert params must carry a declaration "
                       "(an object, or null to file the action UNDECLARED)")
        return
    _validate_declaration(params.get("declaration"), reasons)


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _check_value_assertion(raw, reasons):
    """The value-assertion form for non-template recipes (ULW C20, gate §9):
    any recipe kind may carry a top-level `value_assertion` — the declared
    reference case for the value its handler checks. The declaration key is
    required inside it (an object, or null to file the action UNDECLARED in
    the open — the same discipline as the value-assert template's params);
    a declared (non-null) assertion must bind the numeric `expected` value
    the case must render, and a tolerance, when present, is a non-negative
    number."""
    if "value_assertion" not in raw:
        return
    va = raw.get("value_assertion")
    if not isinstance(va, dict):
        reasons.append("value_assertion must be an object")
        return
    if "declaration" not in va:
        reasons.append("value_assertion must carry a declaration "
                       "(an object, or null to file the action UNDECLARED)")
    else:
        _validate_declaration(va.get("declaration"), reasons)
    if va.get("declaration") is not None and "expected" not in va:
        reasons.append("value_assertion.expected is required when a declaration "
                       "is present (the reference case's known value)")
    if "expected" in va and not _is_number(va.get("expected")):
        reasons.append("value_assertion.expected must be a number")
    if "tolerance" in va and not (_is_number(va.get("tolerance")) and va.get("tolerance") >= 0):
        reasons.append("value_assertion.tolerance must be a non-negative number")
    if "inputs" in va and not isinstance(va.get("inputs"), dict):
        reasons.append("value_assertion.inputs must be an object (the reference case's inputs)")
    for key in ("control", "action"):
        if key in va and not isinstance(va.get(key), str):
            reasons.append("value_assertion.%s must be a string" % key)


def _declaration_of(recipe):
    """The declaration a recipe carries, wherever it lives: a value-assert
    template instance's params, or any kind's value_assertion. Returns
    (present, declaration): present False when the recipe carries no
    declaration at all."""
    if recipe.get("kind") == "template" and recipe.get("template") == "value-assert":
        params = recipe.get("params") or {}
        return ("declaration" in params), params.get("declaration")
    va = recipe.get("value_assertion")
    if isinstance(va, dict):
        return ("declaration" in va), va.get("declaration")
    return False, None


def coverage_kind(recipe):
    """Machine-readable coverage kind (ULW C21, gate §9), derived from the
    recipe's declaration wherever one appears:
      "correctness" — independent declaration: a pass is a correctness check;
      "drift"       — self-referenced declaration: a pass is drift coverage
                      only, never a correctness verification;
      "undeclared"  — the declaration was filed null: the action is
                      UNDECLARED in the open and correctness is not checked;
      None          — the recipe carries no declaration (no value assertion).
    """
    present, decl = _declaration_of(recipe)
    if not present:
        return None
    if decl is None:
        return "undeclared"
    if isinstance(decl, dict):
        if decl.get("review_source") == "independent":
            return "correctness"
        if decl.get("review_source") == "self-referenced":
            return "drift"
    return None


def value_coverage(registry):
    """Value-coverage counts over a loaded registry (ULW C21): correctness,
    drift and undeclared counted SEPARATELY — the three are never summed
    into one coverage number (the ruling #11 discipline)."""
    counts = {"correctness": 0, "drift": 0, "undeclared": 0}
    for rec in registry.values():
        kind = coverage_kind(rec)
        if kind in counts:
            counts[kind] += 1
    return counts


def apply_value_assertion(recipe, res):
    """Replay execution of a code / repro-steps recipe's declared value
    assertion (ULW C20), in place; returns res. The handler contract: a
    handler whose recipe carries a declared (non-null) value_assertion
    reports the rendered value as a numeric `value` in its result, and
    replay compares it against the declaration's expected value.

      * the verdict is stamped with the recipe's coverage_kind (C21);
      * a null declaration files UNDECLARED via the stamp and the registry
        counts — the handler's own verdict stands (it claimed no value);
      * a non-FIXED verdict stands (a failure is a failure);
      * FIXED with no reported value: the assertion was NOT executed — the
        verdict is capped at NEEDS_HUMAN with the uncapped verdict kept;
      * FIXED with a value outside expected ± tolerance: STILL_FAILING,
        naming the mismatch; inside tolerance the FIXED stands.
    Either way the comparison is recorded on res["value_assertion"]."""
    va = (recipe or {}).get("value_assertion")
    if not isinstance(va, dict):
        return res
    kind = coverage_kind(recipe)
    if kind:
        res["coverage_kind"] = kind
    decl = va.get("declaration")
    if decl is None or res.get("verdict") != "FIXED":
        return res
    expected = va.get("expected")
    tolerance = va.get("tolerance") or 0
    actual = res.get("value")
    block = {"expected": expected, "tolerance": tolerance,
             "actual": actual if _is_number(actual) else None,
             "executed": _is_number(actual)}
    res["value_assertion"] = block
    if not block["executed"]:
        res["uncapped_verdict"] = "FIXED"
        res["verdict"] = "NEEDS_HUMAN"
        res["notes"] = ("value assertion not executed: the handler reported no value, "
                        "so the declared reference case (expected %s) was never compared; "
                        "check said: %s" % (expected, res.get("notes") or ""))
        return res
    if abs(float(actual) - float(expected)) > float(tolerance):
        res["verdict"] = "STILL_FAILING"
        res["notes"] = ("value %s != expected %s (tolerance %s) — the declared reference "
                        "case failed; check said: %s"
                        % (actual, expected, tolerance, res.get("notes") or ""))
    return res


def _check_case_source(raw, reasons):
    """Case provenance (ruling #11): a generated case set's cases are tagged
    per case — OBSERVED (from route shape + fixture data of record;
    reachable, counts toward coverage) vs EXTRAPOLATED (enumerated from
    imagination; speculative coverage only). The counts stay separate in
    every report and are never summed."""
    cs = raw.get("case_source")
    if cs is not None and cs not in ("observed", "extrapolated"):
        reasons.append("case_source must be 'observed' or 'extrapolated'")


def check_authorship(recipe, fixer_id):
    """Extrinsic authorship gate: the recipe's author and reviewer must both
    differ from the seat that fixed the ticket. Returns refusal reasons
    (empty when the recipe may grade this ticket)."""
    if not fixer_id:
        return []
    reasons = []
    if recipe.get("author") == fixer_id:
        reasons.append("fixer-authored: author %r fixed this ticket" % fixer_id)
    if recipe.get("reviewer") == fixer_id:
        reasons.append("fixer-reviewed: reviewer %r fixed this ticket" % fixer_id)
    return reasons


def _override_for(raw):
    """(override_reason, override_by) when the raw recipe carries an override."""
    reason = raw.get("override_reason")
    if isinstance(reason, str) and reason.strip():
        return reason.strip(), raw.get("override_by")
    return None, None


def load_registry(recipes_dir=None, fixer_of=None, today=None, expect_sha=None):
    """Load walker/recipes/*.json. Returns (registry, refusals, overrides):
      registry  — {ticket_id: recipe} for recipes that may be dispatched;
      refusals  — [(source_name, ticket_id_or_None, [reasons])] for every file
                  that did not load, in filename order;
      overrides — [(ticket_id, override_by, override_reason)] for recipes that
                  loaded ONLY because Dutch overrode a refusal (reported,
                  never silent).
    fixer_of, when given, maps a ticket id to its fixer's id so authorship is
    enforced at load time as well as at dispatch."""
    recipes_dir = recipes_dir or default_recipes_dir()
    registry, refusals, overrides = {}, [], []
    if not os.path.isdir(recipes_dir):
        return registry, [("(registry)", None,
                           ["registry directory missing: %s" % recipes_dir])], overrides
    for name in sorted(os.listdir(recipes_dir)):
        if not name.endswith(".json"):
            continue
        path = os.path.join(recipes_dir, name)
        try:
            with open(path, "r", encoding="utf-8") as fh:
                raw = json.load(fh)
        except Exception as exc:
            refusals.append((name, None, ["unreadable recipe file: %s" % exc]))
            continue
        rid = raw.get("id") if isinstance(raw, dict) else None
        recipe, reasons = validate_recipe(raw, today=today, expect_sha=expect_sha)
        if recipe is not None and fixer_of is not None:
            auth = check_authorship(recipe, fixer_of(recipe["id"]))
            if auth:
                recipe, reasons = None, auth
        if recipe is None:
            override_reason, override_by = _override_for(raw)
            if override_reason and override_by in OVERRIDERS and rid:
                # Dutch's override loads the recipe despite the refusal; the
                # refusal reasons stay on the record via the overrides list.
                recipe = dict(raw)
                recipe.setdefault("kind", "code")
                recipe.setdefault("status", "active")
                recipe.setdefault("max_age_days", DEFAULT_MAX_AGE_DAYS)
                overrides.append((rid, override_by, override_reason))
                reasons = []
            else:
                if override_reason and override_by not in OVERRIDERS:
                    reasons = reasons + ["override by %r refused — override_reason "
                                         "is usable by Dutch only" % (override_by,)]
                refusals.append((name, rid, reasons))
                continue
        if recipe["id"] in registry:
            refusals.append((name, recipe["id"],
                             ["duplicate recipe id %s — first file wins" % recipe["id"]]))
            continue
        registry[recipe["id"]] = recipe
    return registry, refusals, overrides


def build_dispatch(handlers, recipes_dir=None, fixer_of=None, today=None, expect_sha=None):
    """Compose the Reverifier's dispatch set: {ticket_id: handler} for every
    code handler whose ticket is registered and not refused. A handler with
    no registry entry is NOT dispatched (the registry is the authority), and
    a registered recipe with no handler is reported in the refusals so the
    gap is visible. Returns (dispatch, registry, refusals, overrides)."""
    registry, refusals, overrides = load_registry(
        recipes_dir, fixer_of=fixer_of, today=today, expect_sha=expect_sha)
    dispatch = {}
    for tid, handler in handlers.items():
        recipe = registry.get(tid)
        if recipe is None:
            refusals.append(("(dispatch)", tid,
                             ["no registered recipe — handler not dispatched"]))
        elif recipe.get("kind") != "code":
            refusals.append(("(dispatch)", tid,
                             ["registered kind is %s, no code dispatch" % recipe.get("kind")]))
        elif recipe.get("handler") and recipe["handler"] != getattr(handler, "__name__", None):
            refusals.append(("(dispatch)", tid,
                             ["registry handler %r does not match the walker's %r"
                              % (recipe["handler"], getattr(handler, "__name__", None))]))
        else:
            dispatch[tid] = handler
    for tid in registry:
        if tid not in handlers and registry[tid].get("kind") == "code":
            refusals.append(("(dispatch)", tid,
                             ["registered recipe has no code handler in the walker"]))
    return dispatch, registry, refusals, overrides


def template_instances(registry):
    """The kind=template entries of a loaded registry, as
    {ticket_id: {"template": name, "params": {...}}} — the Reverifier runs
    these through its generic template runner (LC-06). Draft and refused
    entries never reach a loaded registry, so they never appear here."""
    return {tid: {"template": r.get("template"), "params": dict(r.get("params") or {}),
                  "case_source": r.get("case_source"), "packet_id": r.get("packet_id"),
                  "coverage_kind": coverage_kind(r), "tier": r.get("tier")}
            for tid, r in registry.items() if r.get("kind") == "template"}


def case_counts(registry):
    """Per-case provenance counts (ruling #11): observed and extrapolated
    counted SEPARATELY — the two are never summed into one coverage number."""
    counts = {"observed": 0, "extrapolated": 0}
    for rec in registry.values():
        cs = rec.get("case_source")
        if cs in counts:
            counts[cs] += 1
    return counts


# ------------------------------------------------------------ tier plan (C18)
# Recipe priority tiers (CB-0810) existed as data — validated on active
# template instances, assigned by the generator — but replay never read
# them: every registered instance ran on every pass, so a lens whose
# adversarial corpus grows would crowd out its own discriminating checks
# in wall-clock. The plan below is the enforcement (ULW C18, gate §8):
# Tier 1 (discriminating + safety/money/persistence) ALWAYS runs; Tier 2
# (adversarial) runs within a per-lens cap; Tier 3 (extended regression)
# rotates deterministically, so every Tier 3 recipe runs on a known
# cadence instead of every pass or never. A deferred instance is NOT
# dropped: the Reverifier answers its ticket NEEDS_HUMAN with the
# deferral named, and the plan's counts keep the deferred set visible —
# the carry-over discipline C19's time cap extends.
TIER2_PER_LENS_CAP = 10
TIER3_ROTATION_WINDOW = 3


def plan_tiers(instances, lens_of, tier2_cap=TIER2_PER_LENS_CAP,
               tier3_window=TIER3_ROTATION_WINDOW, rotation=0):
    """The per-run tier plan over a registry's template instances:
    {ticket_id: {"decision": "run"|"defer", "tier": tier, "reason": str}}.

    instances — template_instances() output ({tid: {"tier": ..., ...}});
    lens_of — tid -> lens slug (the ticket's lens; None groups together).
    Decisions are per lens and deterministic (ticket-id order inside each
    tier group): Tier 1 always runs; Tier 2 runs up to tier2_cap per lens,
    the rest defer; Tier 3 instance at sorted position i runs when
    (i + rotation) % tier3_window == 0, so successive rotations cycle the
    whole Tier 3 set through. An instance with no tier recorded runs —
    the loader already refuses ACTIVE instances without one, so a tierless
    entry here predates the field and is never silently held."""
    by_lens = {}
    for tid, inst in instances.items():
        by_lens.setdefault(lens_of(tid), []).append(tid)
    plan = {}
    for lens, tids in by_lens.items():
        groups = {1: [], 2: [], 3: [], None: []}
        for tid in tids:
            tier = instances[tid].get("tier")
            groups[tier if tier in (1, 2, 3) else None].append(tid)
        for tid in sorted(groups[None]):
            plan[tid] = {"decision": "run", "tier": None,
                         "reason": "no tier recorded — runs (never silently held)"}
        for tid in sorted(groups[1]):
            plan[tid] = {"decision": "run", "tier": 1,
                         "reason": "tier 1 — discriminating/safety: always runs"}
        t2 = sorted(groups[2])
        for i, tid in enumerate(t2):
            if i < tier2_cap:
                plan[tid] = {"decision": "run", "tier": 2,
                             "reason": "tier 2 — within the per-lens cap (%d of %d)"
                                       % (i + 1, tier2_cap)}
            else:
                plan[tid] = {"decision": "defer", "tier": 2,
                             "reason": "tier 2 — over the per-lens cap (%d already run "
                                       "this pass, cap %d): carried over" % (tier2_cap, tier2_cap)}
        t3 = sorted(groups[3])
        for i, tid in enumerate(t3):
            if (i + rotation) % tier3_window == 0:
                plan[tid] = {"decision": "run", "tier": 3,
                             "reason": "tier 3 — in this pass's rotation (position %d, "
                                       "window %d, rotation %d)" % (i, tier3_window, rotation)}
            else:
                plan[tid] = {"decision": "defer", "tier": 3,
                             "reason": "tier 3 — not in this pass's rotation (position %d, "
                                       "window %d, rotation %d): carried over"
                                       % (i, tier3_window, rotation)}
    return plan


def tier_plan_counts(plan):
    """Plan summary counts (C18): run / deferred-by-tier-2-cap /
    deferred-by-tier-3-rotation, counted separately — a deferred recipe is
    a named carry-over, never folded into the run count."""
    counts = {"run": 0, "deferred_tier2_cap": 0, "deferred_tier3_rotation": 0}
    for entry in plan.values():
        if entry["decision"] == "run":
            counts["run"] += 1
        elif entry.get("tier") == 2:
            counts["deferred_tier2_cap"] += 1
        elif entry.get("tier") == 3:
            counts["deferred_tier3_rotation"] += 1
    return counts
