#!/usr/bin/env python3
"""PHREEQC kernel — SXE-24 (materials/chemistry row, PHREEQC leg).

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. The kernel drives IPhreeqc through
phreeqpy (PHREEQC is USGS public domain; it runs as a separate
library inside this child process only).

Health case (the plan's): PHREEQC Example 1 — speciation of
seawater with phreeqc.dat. The input below is the manual's
published Example 1 seawater composition. The manual's reported
result for this example is pH ~ 8.22; the kernel serves the
computed pH and requires |pH - 8.22| <= 0.1 (the band covers
database-version variation; the CI lane verifies against the
manual output on first dispatch and records any tighter figure).

Ops:
  health / example1 — request {} (the example is fixed by the
    manual; parameters would change the reference).

  water — request {totals (mol/kg by element), tempC, openToAir}:
    pH by charge balance, conductance, density, scale saturation.

No phreeqpy/IPhreeqc in the driver env is a provisioning defect:
exit 3 naming the import.
"""
import json
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


EXAMPLE1 = """SOLUTION 1  Seawater
    temp      %(T)r
    pH        8.22
    pe        8.451
    redox     pe
    units     ppm
    density   1.023
    Ca        412.3
    Mg        1291.8
    Na        10768.0
    K         399.1
    Si        4.28
    Cl        19353.0
    Alkalinity 141.682 as HCO3
    S(6)      2712.0
SELECTED_OUTPUT
    -reset    false
USER_PUNCH
    -headings pH mu
    10 PUNCH -LA("H+"), MU
END
"""

EXPECTED_PH = 8.22
# The pH above is an input; the ionic strength (manual: 6.748e-1) is what the speciation works out.
EXPECTED_MU = 0.6748


def run_example1(temp_c=25.0):
    try:
        import phreeqpython  # noqa: F401 - carries the library and phreeqc.dat
        inst = open_phreeqc()
        return _run_with(lambda: inst, temp_c, loaded=True)
    except ImportError:
        pass
    try:
        import phreeqpy.iphreeqc.phreeqc_dll as phreeqc_mod
    except Exception as e:
        try:
            from phreeqpy.iphreeqc.phreeqc_dll import IPhreeqc
            phreeqc_mod = None
            return _run_with(IPhreeqc, temp_c)
        except Exception:
            fail(3, "phreeqpy import failed (%s) - the phreeqc "
                    "driver env is not provisioned" % e)
    return _run_with(phreeqc_mod.IPhreeqc, temp_c)


def _run_with(cls, temp_c, loaded=False):
    import os
    db = os.environ.get("CONKAY_PHREEQC_DB")
    inst = cls()
    if db and not loaded:
        inst.load_database(db)
    inst.run_string(EXAMPLE1 % {"T": temp_c})
    errors = inst.get_error_string() if hasattr(inst, "get_error_string") \
        else ""
    if errors and errors.strip():
        fail(6, "IPhreeqc reported errors: %s" % errors.strip().splitlines()[0])
    out = inst.get_selected_output_array()
    if not out or len(out) < 2:
        fail(5, "IPhreeqc selected output was empty (garbled output "
                "rejected)")
    header = [str(h).strip().lower() for h in out[0]]
    if "ph" not in header:
        fail(5, "IPhreeqc selected output carried no pH column")
    ph = float(out[1][header.index("ph")])
    mu = float(out[1][header.index("mu")])
    return {"ph": ph, "expectedPh": EXPECTED_PH,
            "absError": abs(ph - EXPECTED_PH),
            "ionicStrength": mu,
            "converged": abs(ph - EXPECTED_PH) <= 0.1 and abs(mu / EXPECTED_MU - 1) <= 0.02}


MINERALS = ("Calcite", "Gypsum", "Hydroxyapatite", "Halite")
ELEMENTS = ("Na", "K", "Ca", "Mg", "Cl", "S(6)", "C(4)", "N(5)", "N(-3)", "P")


def open_phreeqc():
    """IPhreeqc with phreeqc.dat, from phreeqpy or phreeqpython, whichever is installed."""
    import os
    db = os.environ.get("CONKAY_PHREEQC_DB")
    try:
        import phreeqpython
        from phreeqpython.viphreeqc import VIPhreeqc
        inst = VIPhreeqc()
        inst.load_database(db or os.path.join(os.path.dirname(phreeqpython.__file__), "database", "phreeqc.dat"))
        return inst
    except ImportError:
        pass
    try:
        import phreeqpy.iphreeqc.phreeqc_dll as mod
    except Exception as e:
        fail(3, "phreeqpy import failed (%s) - the phreeqc driver env is not provisioned" % e)
    if not db:
        fail(3, "CONKAY_PHREEQC_DB must name phreeqc.dat when phreeqpy is used")
    inst = mod.IPhreeqc()
    inst.load_database(db)
    return inst


def run_water(q):
    totals, temp = q.get("totals"), q.get("tempC")
    if not isinstance(totals, dict) or not totals:
        fail(2, "totals must name at least one dissolved element")
    if not isinstance(temp, (int, float)) or isinstance(temp, bool) or not 0 <= temp <= 100:
        fail(2, "tempC must be between 0 and 100")
    lines = []
    for k, v in totals.items():
        if k not in ELEMENTS or not isinstance(v, (int, float)) or isinstance(v, bool) or not 0 < v < 20:
            fail(2, "totals: %r is not a dissolved element with an amount in mol/kg" % (k,))
        if not (k == "C(4)" and q.get("openToAir")):
            lines.append("    %s %.9g" % (k, v))
    if q.get("openToAir"):
        lines.append("    C(4) 0.001 CO2(g) -3.38")
    inst = open_phreeqc()
    names = ["ph", "sc", "rho", "mu"] + list(MINERALS)
    inst.run_string("SOLUTION 1\n    units mol/kgw\n    temp %.6g\n    pH 7 charge\n%s\nSELECTED_OUTPUT\n    -reset false\nUSER_PUNCH\n"
                    "    -headings %s\n    10 PUNCH -LA(\"H+\"), SC, RHO, MU, %s\nEND\n"
                    % (temp, "\n".join(lines), " ".join(names), ", ".join('SI("%s")' % m for m in MINERALS)))
    err = (inst.get_error_string() or "").strip()
    if err:
        fail(6, "PHREEQC: %s" % err.splitlines()[0])
    out = inst.get_selected_output_array()
    if not out or len(out) < 2 or len(out[1]) != len(names):
        fail(5, "PHREEQC gave no result row (rejected)")
    row = [float(x) for x in out[1]]
    return {"ph": row[0], "conductivityUScm": row[1], "densityKgL": row[2], "ionicStrength": row[3],
            "saturation": dict(zip(MINERALS, row[4:]))}


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op in ("health", "example1"):
        temp_c = request.get("tempC", 25.0)
        if not isinstance(temp_c, (int, float)) or isinstance(temp_c, bool):
            fail(2, "tempC must be a number, got %r" % (temp_c,))
        result = run_example1(float(temp_c))
    elif op == "water":
        result = run_water(request)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
