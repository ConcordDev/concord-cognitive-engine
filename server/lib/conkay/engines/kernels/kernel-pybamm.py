#!/usr/bin/env python3
"""PyBaMM battery kernel — SXE-25.

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. Health case (the plan's): an SPM 1C
discharge that completes, with the discharged capacity within the
parameter set's nominal. The kernel runs PyBaMM's lithium-ion SPM
with the Chen2020 parameter set (BSD-3), discharges at 1C until
2.5 V via an Experiment, and reads the nominal capacity FROM the
parameter values it solved with — the comparison is against the
parameter set's own nominal, never a hard-coded amp-hour figure
(band 8%: an SPM at 1C to 2.5 V does not deliver every nominal
amp-hour, and the band names that honestly).

Ops:
  health / discharge — request {cRate}; default 1C.
  pack-cell — one cell of a pack at constant power, for builds.

No pybamm in the driver env is a provisioning defect: exit 3
naming the import. A simulation that errors or terminates early
without a discharge capacity raises (exit 6 / 5) rather than
serving a partial number.
"""
import json
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


def run_discharge(c_rate):
    try:
        import pybamm
    except Exception as e:
        fail(3, "pybamm import failed (%s) - the pybamm driver env "
                "is not provisioned" % e)
    model = pybamm.lithium_ion.SPM()
    pv = pybamm.ParameterValues("Chen2020")
    try:
        nominal = float(pv["Nominal cell capacity [A.h]"])
    except Exception as e:
        fail(5, "Chen2020 parameter set carries no nominal capacity "
                "(%s); refusing to compare against a guessed figure" % e)
    experiment = pybamm.Experiment(
        ["Discharge at %gC until 2.5 V" % c_rate])
    sim = pybamm.Simulation(model, parameter_values=pv,
                            experiment=experiment)
    try:
        sol = sim.solve()
    except Exception as e:
        fail(6, "PyBaMM SPM discharge failed: %s" % e)
    try:
        cap = float(sol["Discharge capacity [A.h]"].data[-1])
    except Exception as e:
        fail(5, "PyBaMM solution carried no discharge capacity (%s); "
                "garbled output rejected" % e)
    rel = abs(cap - nominal) / nominal
    return {"capacityAh": cap, "nominalAh": nominal, "relDeviation": rel,
            "converged": rel <= 0.08}


def run_pack_cell(q):
    """One cell at constant power from full to its cut-off (Doyle-Fuller-Newman)."""
    try:
        import pybamm
    except Exception as e:
        fail(3, "pybamm import failed (%s) - the pybamm driver env "
                "is not provisioned" % e)
    if q.get("parameters") not in ("Chen2020", "Prada2013"):
        fail(2, "parameters must be Chen2020 or Prada2013")
    for k in ("powerW", "ambientK", "heatTransfer", "cutoffV"):
        if not isinstance(q.get(k), (int, float)) or isinstance(q[k], bool) or not q[k] > 0:
            fail(2, "%s must be a positive number" % k)
    pybamm.set_logging_level("ERROR")
    pv = pybamm.ParameterValues(q["parameters"])
    nominal = float(pv["Nominal cell capacity [A.h]"])
    update = {"Ambient temperature [K]": q["ambientK"], "Initial temperature [K]": q["ambientK"]}
    options = {}
    if q.get("thermal"):
        options["thermal"] = "lumped"
        update["Total heat transfer coefficient [W.m-2.K-1]"] = q["heatTransfer"]
    pv.update(update)
    if q["powerW"] < q["cutoffV"] * nominal / 200:
        fail(2, "this load would take over 200 hours to empty the cell: self-discharge, which is not modelled, would matter more")
    sim = pybamm.Simulation(
        pybamm.lithium_ion.DFN(options), parameter_values=pv,
        experiment=pybamm.Experiment(["Discharge at %.9g W for 400 hours or until %.6g V" % (q["powerW"], q["cutoffV"])]))
    try:
        sol = sim.solve(initial_soc=1)
    except Exception as e:
        fail(6, "the cell cannot deliver this power (%s)" % str(e).splitlines()[0][:200])
    volts = sol["Voltage [V]"].data
    if not float(volts[-1]) <= q["cutoffV"] * 1.02:
        fail(5, "the run stopped at %.3g V, before the cell was empty" % float(volts[-1]))
    out = {"runtimeS": float(sol["Time [s]"].data[-1]),
           "capacityAh": float(sol["Discharge capacity [A.h]"].data[-1]),
           "maxCurrentA": float(abs(sol["Current [A]"].data).max()),
           "minVoltageV": float(volts.min()), "nominalAh": nominal}
    if q.get("thermal"):
        out["maxTemperatureK"] = float(sol["Volume-averaged cell temperature [K]"].data.max())
    return out


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op in ("health", "discharge"):
        c_rate = request.get("cRate", 1.0)
        if not isinstance(c_rate, (int, float)) or isinstance(c_rate, bool) \
                or c_rate <= 0:
            fail(2, "cRate must be a positive number, got %r" % (c_rate,))
        result = run_discharge(float(c_rate))
    elif op == "pack-cell":
        result = run_pack_cell(request)
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
