#!/usr/bin/env python3
"""Cantera kernel — engine id "cantera".

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. The chemistry itself is NOT reimplemented
here: equilibrium / ignition / flame-speed delegate to the existing
validated kernel chem/cantera_kernel.py (the one chem/cantera.js
drives, Turns / Kwon & Faeth checked) by running it with this same
interpreter and translating its flat {op, ...request} protocol.
This file is the manifest/health face so the engine fleet reports
presence honestly instead of "cantera has no manifest entry".

Ops:
  health — request {}
    -> {flameTemperatureK, expectedK, absErrorK, converged}:
       adiabatic flame temperature of stoichiometric CH4/air
       (gri30.yaml, 298.15 K, 101325 Pa) vs ~2226 K (Turns);
       band 25 K, a health band, not a validation claim.
  equilibrium / ignition / flame-speed — request as chem/cantera.js
    ({mechanism, fuel, phi, T0, P0, ...}) -> the chem kernel's result
    verbatim ({ok: true, T_ad | ignitionDelay | S_L, ...}).

No cantera in the driver env is a provisioning defect: exit 3 naming
it, never a result. A chem-kernel refusal ({ok: false}) is exit 2
with its error, never dressed as a computed value.
"""
import json
import os
import subprocess
import sys

CHEM_KERNEL = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "..", "..", "chem", "cantera_kernel.py")
DELEGATED = {"equilibrium": "equilibrium", "ignition": "ignition",
             "flame-speed": "flame_speed"}


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


def run_chem(op, request):
    if not os.path.isfile(CHEM_KERNEL):
        fail(3, "chem kernel missing at %s - cantera engine is not "
                "provisioned in this tree" % CHEM_KERNEL)
    proc = subprocess.run(
        [sys.executable, CHEM_KERNEL],
        input=json.dumps({"op": op, **request}),
        capture_output=True, text=True, timeout=300)
    try:
        result = json.loads(proc.stdout)
    except ValueError:
        fail(5, "chem kernel returned garbled stdout (exit %s): %s"
             % (proc.returncode, (proc.stderr or proc.stdout)[:300]))
    if not result.get("ok"):
        error = str(result.get("error") or "chem kernel failed")
        # The chem kernel guards its own cantera import and reports it
        # as JSON; that is provisioning (exit 3), not a bad request.
        fail(3 if "cantera import failed" in error else 2, error)
    return result


def run_health():
    r = run_chem("equilibrium", {
        "mechanism": "gri30.yaml", "fuel": "CH4", "phi": 1.0,
        "T0": 298.15, "P0": 101325.0})
    t_ad = float(r["T_ad"])
    expected = 2226.0
    return {"flameTemperatureK": t_ad, "expectedK": expected,
            "absErrorK": abs(t_ad - expected),
            "converged": abs(t_ad - expected) <= 25.0}


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op == "health":
        result = run_health()
    elif op in DELEGATED:
        result = run_chem(DELEGATED[op], request)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
