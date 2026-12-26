#!/usr/bin/env python3
"""OpenRadioss explicit dynamics kernel — SXE-13.

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. The kernel is a driver for the
distribution's OWN shipped QA deck (bar impact — the plan's health
case): it locates the deck under the provisioned OpenRadioss home
(env CONKAY_OPENRADIOSS_HOME, QA dir env CONKAY_OPENRADIOSS_QA),
runs the distribution's starter + engine binaries (AGPL-3,
UNMODIFIED, separate processes — the manifest's F7 rule), and
checks the energy balance with a 10% band (the QA decks' own
acceptance shape): the final TOTAL ENERGY against the run's
initial TOTAL ENERGY when the pair prints literal TOTAL ENERGY
lines, and — as the shipped engine actually does — the final
cycle's TOTAL ENERGY against the EXT-WORK the engine injected
(see below).

Two output shapes are understood:

  * A literal ``TOTAL ENERGY <value>`` line (the shape the plan
    assumed): the starter's value is the initial energy, the last
    engine value the final one.
  * The cycle table the shipped OpenCourant/OpenRadioss engine
    actually prints (2026-12-26 correction — the literal line never
    appears in it):

        CYCLE    TIME      TIME-STEP  ELEMENT          ERROR
        I-ENERGY    K-ENERGY T  K-ENERGY R  EXT-WORK ...

    Columns read: I-ENERGY, K-ENERGY T, K-ENERGY R, EXT-WORK. The
    table's own TOTAL ENERGY is I + K(T) + K(R), and the engine's
    EXT-WORK column is the energy it has injected into the model,
    so an energy balance means those two agree. The QA decks start
    at rest (starter reports zero initial kinetic energy) and are
    driven by kinematic conditions, so their TOTAL ENERGY rises
    from 0 for the whole run — an initial-vs-final delta is not a
    balance test there. The drift reported is therefore the
    final-cycle balance residual |TOTAL - EXT-WORK| / max(TOTAL,
    EXT-WORK), which is the same number as the engine's own ERROR %
    column, and a run only counts as converged when the engine also
    reached ``NORMAL TERMINATION``. The initial and final TOTAL
    ENERGY values themselves are still read out of the table and
    reported.

Ops:
  health / bar-impact — request {deckName}; default: the first
    deck under the QA dir whose name matches *impact* (fallback:
    the first *_0000.rad deck).

Any missing piece (home, starter/engine binary, QA deck) is a
provisioning defect: exit 3 naming it. Output with no parseable
energy lines, or with no energy in the table at all, is rejected
(exit 5), never guessed.
"""
import glob
import json
import math
import os
import re
import subprocess
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


ENERGY_RE = re.compile(r"TOTAL ENERGY\s*[:=]?\s*"
                       r"(-?\d+(?:\.\d+)?(?:[Ee][-+]?\d+)?)")

# A cycle-table data row, e.g.
# "   16550  0.1972E-01  0.1191E-05 SHELL   65  -0.0%  0.4852E-02
#  0.1206E-02  0.1147E-03  0.6174E-02   0.000   0.9214E-02   0.000"
# The ERROR column is the one token ending in '%'; the four energy
# columns (I-ENERGY, K-ENERGY T, K-ENERGY R, EXT-WORK) follow it.
DRIFT_BAND = 0.10
NORMAL_TERMINATION = "NORMAL TERMINATION"


def find_binary(home, names):
    for base in (os.path.join(home, "exec"), os.path.join(home, "bin"), home):
        for name in names:
            hits = sorted(glob.glob(os.path.join(base, name)))
            if hits:
                return hits[0]
    return None


def last_energy(path):
    value = None
    with open(path, errors="replace") as fh:
        for line in fh:
            m = ENERGY_RE.search(line)
            if m:
                v = float(m.group(1))
                if math.isfinite(v):
                    value = v
    return value


def cycle_table(path):
    """Read an engine report: ([(cycle, total, extWork)], terminated).

    ``total`` is the table's own TOTAL ENERGY (I + K-ENERGY T +
    K-ENERGY R); ``extWork`` is the engine's accumulated EXT-WORK.
    """
    rows = []
    terminated = False
    with open(path, errors="replace") as fh:
        for line in fh:
            if NORMAL_TERMINATION in line:
                terminated = True
                continue
            toks = line.split()
            if len(toks) < 6 or not toks[0].isdigit():
                continue
            pct = next((i for i, t in enumerate(toks[:7]) if t.endswith("%")),
                       None)
            if pct is None or len(toks) < pct + 5:
                continue
            try:
                internal, kinetic, rotary, external = (
                    float(v) for v in toks[pct + 1:pct + 5])
            except ValueError:
                continue
            if not all(math.isfinite(v) for v in
                       (internal, kinetic, rotary, external)):
                continue
            rows.append((int(toks[0]), internal + kinetic + rotary, external))
    return rows, terminated


def run_impact(deck_name):
    home = os.environ.get("CONKAY_OPENRADIOSS_HOME")
    if not home or not os.path.isdir(home):
        fail(3, "OpenRadioss home not provisioned "
                "(CONKAY_OPENRADIOSS_HOME=%r)" % (home,))
    starter = find_binary(home, ["starter_linux64*", "starter_*"])
    engine = find_binary(home, ["engine_linux64*", "engine_*"])
    if not starter or not engine:
        fail(3, "OpenRadioss starter/engine binaries not found under "
                "%s (starter=%r, engine=%r)" % (home, starter, engine))
    qa_dir = os.environ.get("CONKAY_OPENRADIOSS_QA") or os.path.join(home, "qa")
    if deck_name:
        decks = glob.glob(os.path.join(qa_dir, "**", deck_name), recursive=True)
    else:
        decks = sorted(glob.glob(os.path.join(qa_dir, "**", "*impact*_0000.rad"),
                                 recursive=True)) or \
            sorted(glob.glob(os.path.join(qa_dir, "**", "*_0000.rad"),
                             recursive=True))
    if not decks:
        fail(3, "no OpenRadioss QA deck (*_0000.rad) found under %s — "
                "the distribution's QA set is not provisioned" % qa_dir)
    deck = decks[0]
    root = os.path.basename(deck)[:-len("_0000.rad")]
    work = os.path.dirname(deck)
    # Clear this deck's generated reports first: a stale engine .out
    # beside a failed/truncated run must never read as converged.
    for stale in glob.glob(os.path.join(work, root + "_*.out")):
        os.remove(stale)
    proc = subprocess.run([starter, "-i", os.path.basename(deck)],
                          cwd=work, capture_output=True, text=True, timeout=900)
    starter_out = os.path.join(work, root + "_0000.out")
    if proc.returncode != 0 or not os.path.exists(starter_out):
        fail(6, "OpenRadioss starter failed on %s (exit %d)"
                % (os.path.basename(deck), proc.returncode))
    proc = subprocess.run([engine, "-i", root + "_0001.rad"]
                          if os.path.exists(os.path.join(work, root + "_0001.rad"))
                          else [engine, "-i", os.path.basename(deck)],
                          cwd=work, capture_output=True, text=True, timeout=3600)
    # Engine reports only — the starter's own _0000.out is not an
    # engine result and must never supply the "final" energy.
    engine_outs = sorted(
        p for p in glob.glob(os.path.join(work, root + "_*.out"))
        if os.path.abspath(p) != os.path.abspath(starter_out))

    # Shape 2 first: the cycle table the shipped engine actually
    # prints. If rows exist they decide — a literal TOTAL ENERGY
    # line beside a contradictory table never outranks it.
    rows = []
    rows_terminated = False
    for path in engine_outs:
        table, done = cycle_table(path)
        if table:
            rows = table
            rows_terminated = done
    if rows:
        cycle_first, total_initial, _ = rows[0]
        cycle_last, total_final, external = rows[-1]
        scale = max(abs(total_final), abs(external))
        if scale == 0 or not math.isfinite(scale):
            fail(5, "OpenRadioss cycle table carried no energy to balance "
                    "(initial=%r, final=%r, extWork=%r; garbled output "
                    "rejected)" % (total_initial, total_final, external))
        drift = abs(total_final - external) / scale
        if not math.isfinite(drift) or not math.isfinite(total_initial) \
                or not math.isfinite(total_final):
            fail(5, "OpenRadioss cycle table energy overflowed "
                    "(initial=%r, final=%r, extWork=%r; garbled output "
                    "rejected)" % (total_initial, total_final, external))
        return {"deck": os.path.basename(deck),
                "initialEnergy": total_initial,
                "finalEnergy": total_final, "relDrift": drift,
                "converged": drift <= DRIFT_BAND and rows_terminated
                and proc.returncode == 0,
                "energySource": "cycle-table", "externalWork": external,
                "normalTermination": rows_terminated,
                "cycles": cycle_last, "rows": len(rows),
                "initialCycle": cycle_first}

    # Shape 1: a starter/engine pair that prints literal TOTAL ENERGY
    # lines and no cycle table.
    initial = last_energy(starter_out)
    final = None
    for path in engine_outs:
        v = last_energy(path)
        if v is not None:
            final = v
    if initial is None or final is None:
        fail(5, "OpenRadioss output carried no parseable energy (no TOTAL "
                "ENERGY line and no cycle-table energy columns; garbled "
                "output rejected)")
    drift = abs(final - initial) / abs(initial) if initial else abs(final)
    if not math.isfinite(drift):
        fail(5, "OpenRadioss TOTAL ENERGY overflowed (initial=%r, "
                "final=%r; garbled output rejected)" % (initial, final))
    return {"deck": os.path.basename(deck), "initialEnergy": initial,
            "finalEnergy": final, "relDrift": drift,
            "converged": drift <= DRIFT_BAND and proc.returncode == 0,
            "energySource": "total-energy"}

def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op in ("health", "bar-impact"):
        deck_name = request.get("deckName")
        if deck_name is not None and not isinstance(deck_name, str):
            fail(2, "deckName must be a string, got %r" % (deck_name,))
        result = run_impact(deck_name)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
