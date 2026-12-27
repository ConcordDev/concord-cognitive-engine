#!/usr/bin/env python3
"""AERMOD kernel — SXE-35.

Speaks the SXE-00 kernel protocol: {"op", "request"} JSON on stdin,
one result JSON on stdout. The kernel drives the stock aermod
binary (US EPA public domain, separate process) on an embedded
minimal case: one elevated point source, flat terrain, a small
polar receptor grid, and one day of synthetic hourly meteorology
(.SFC/.PFL written by the kernel in AERMET format).

Health is a COMPLETION-class case, named as such in the engine
doc: AERMOD must complete the run and its output must carry a
finite, positive maximum 1-hour concentration. Value-vs-reference
is the stored-reference shape: the lane records the verified
maximum into CONKAY_AERMOD_REF_CONC and the kernel then enforces
a 10% band. No number is invented here.

The maximum is read from the run's concentration summary tables —
the "*** THE SUMMARY OF HIGHEST <n>-HR RESULTS ***" block, whose
rows carry the maximum ("HIGH  1ST HIGH VALUE IS   6.14953"), and
failing that the gridded receptor tables themselves, whose cells
are a value followed by its YYMMDDHH ("3.42869 (92050111)"). Those
are decimal numbers. Scanning the whole report for scientific
notation (2026-12-26 correction) grabbed the runstream's own input
echoes instead — the emission factor 0.10000E+07 — and reported
1000000 ug/m^3 as the "maximum concentration".

Ops:
  health / plume — request {}
    -> {maxConcUgM3, converged} (+ reference/withinBand when set).

Missing aermod is a provisioning defect: exit 3. Output with no
parseable concentration table is rejected (exit 5).
"""
import json
import math
import os
import re
import shutil
import subprocess
import sys


def fail(code, message):
    print(message, file=sys.stderr)
    sys.exit(code)


RUNSTREAM = """CO STARTING
CO TITLEONE  ConKay AERMOD health case - single point source
CO MODELOPT  CONC FLAT
CO AVERTIME  1
CO POLLUTID  OTHER
CO RUNORNOT  RUN
CO FINISHED
SO STARTING
SO ELEVUNIT  METERS
SO LOCATION  SRC1 POINT 0.0 0.0 0.0
SO SRCPARAM  SRC1 %EMISSION% 30.0 300.0 5.0 3.0
SO SRCGROUP  ALL
SO FINISHED
RE STARTING
RE ELEVUNIT  METERS
RE GRIDPOLR  GRD1 STA
RE GRIDPOLR  GRD1 ORIG 0.0 0.0
RE GRIDPOLR  GRD1 DIST 100.0 200.0 500.0
RE GRIDPOLR  GRD1 DDIR 0.0 45.0 90.0 135.0 180.0 225.0 270.0 315.0
RE GRIDPOLR  GRD1 END
RE FINISHED
ME STARTING
ME SURFFILE  health.sfc
ME PROFFILE  health.pfl
ME SURFDATA  14737 1992
ME UAIRDATA  14735 1992
ME PROFBASE  0.0 METERS
ME STARTEND  1992 5 1 1992 5 1
ME FINISHED
OU STARTING
OU RECTABLE  1 FIRST
OU FINISHED
"""


SFC_HEADER = ("   40.790N   75.140W          UA_ID: 00014735  SF_ID: 14737"
              "     OS_ID: 000001       VERSION: 26135    CCVR_Sub")


def sfc_lines():
    # AERMET 26135 surface format: header record, then
    # year mo dy jday hr H0 u* w* dtheta/dz zicnv zimch L z0 Bowen
    # albedo wind-speed wind-dir ref-ws-ht temp ref-t-ht precip-code
    # precip-rate RH pressure cloud-cover, plus station/sub flags.
    lines = [SFC_HEADER]
    for hour in range(1, 25):
        lines.append(
            "1992  5  1 122 %2d  154.6  0.268  1.758  0.005 1260."
            "  334.    -11.2  0.5000   0.50   0.15    1.40  240.0"
            "   10.0  289.1   10.0     0  -9.00    47.  1003.     6"
            " NAD-OS  NoSubs" % hour)
    return "\n".join(lines) + "\n"


def pfl_lines():
    # AERMET profile format: year mo dy hr height top-flag wind-dir
    # wind-speed temp sigma-A sigma-W; each hour ends with a
    # top-of-profile record (top-flag 1).
    lines = []
    for hour in range(1, 25):
        lines.append("1992  5  1 %2d    10.0 0   180.0     3.00"
                     "   275.00   999.00    99.00" % hour)
        lines.append("1992  5  1 %2d   500.0 1   180.0     3.00"
                     "   275.00   999.00    99.00" % hour)
    return "\n".join(lines) + "\n"


SUMMARY_HEADING = "THE SUMMARY OF HIGHEST"
SUMMARY_END = "RECEPTOR TYPES"
# "ALL      HIGH   1ST HIGH VALUE IS       6.14953  ON 92050101: AT ( ..."
SUMMARY_VALUE_RE = re.compile(r"VALUE IS\s+(-?\d+(?:\.\d+)?(?:[EeDd][-+]?\d+)?)")
# A gridded-table cell: "      3.42869 (92050111)"
TABLE_CELL_RE = re.compile(r"(-?\d+(?:\.\d+)?(?:[EeDd][-+]?\d+)?)\s+\(\d{8}\)")


def summary_blocks(text):
    """The highest-result summary section(s) of an AERMOD report."""
    inside = False
    block = []
    for line in text.splitlines():
        if SUMMARY_HEADING in line:
            inside = True
            block = []
            continue
        if inside and SUMMARY_END in line:
            inside = False
            yield "\n".join(block)
            block = []
            continue
        if inside:
            block.append(line)
    if inside:
        yield "\n".join(block)


def max_concentration(text):
    """The largest real 1-hour concentration (ug/m^3) in the report.

    Summary tables first ("... HIGH VALUE IS <value>"); the gridded
    receptor tables only as a fallback when no summary block was
    printed. Input echoes (emission rate/factor) are never scanned.
    """
    def parse(tokens):
        out = []
        for tok in tokens:
            try:
                v = float(tok.replace("D", "E").replace("d", "e"))
            except ValueError:
                continue
            if math.isfinite(v) and v > 0:
                out.append(v)
        return out
    values = []
    for block in summary_blocks(text):
        values += parse(SUMMARY_VALUE_RE.findall(block))
    if not values:
        for line in text.splitlines():
            if "|" in line:
                values += parse(TABLE_CELL_RE.findall(line))
    return max(values) if values else None


def run_plume(emission_rate=1.0):
    aermod = shutil.which("aermod")
    if not aermod:
        fail(3, "aermod executable not found on PATH (AERMOD is "
                "not provisioned for this engine env)")
    scratch = os.environ.get("CONKAY_ENGINE_SCRATCH") or os.getcwd()
    work = os.path.join(scratch, "aermod-health")
    os.makedirs(work, exist_ok=True)
    # Never read a previous run's report: a stale aermod.out beside a
    # failed binary would otherwise read as a converged run.
    stale = os.path.join(work, "aermod.out")
    if os.path.exists(stale):
        os.remove(stale)
    with open(os.path.join(work, "aermod.inp"), "w") as fh:
        fh.write(RUNSTREAM.replace("%EMISSION%",
                                   repr(float(emission_rate))))
    with open(os.path.join(work, "health.sfc"), "w") as fh:
        fh.write(sfc_lines())
    with open(os.path.join(work, "health.pfl"), "w") as fh:
        fh.write(pfl_lines())
    proc = subprocess.run([aermod], cwd=work, capture_output=True,
                          text=True, timeout=1800,
                          stdin=subprocess.DEVNULL)
    out_path = os.path.join(work, "aermod.out")
    text = ""
    if os.path.exists(out_path):
        with open(out_path, errors="replace") as fh:
            text = fh.read()
    combined = text + proc.stdout + proc.stderr
    # Both signals required: a success banner beside a failed exit
    # (or a clean exit with no banner) is not a converged run.
    if "AERMOD Finishes Successfully" not in combined \
            or proc.returncode != 0:
        fail(6, "aermod failed (exit %d, success banner %s)"
             % (proc.returncode,
                "present" if "AERMOD Finishes Successfully" in combined
                else "absent"))
    max_conc = max_concentration(text)
    if max_conc is None:
        fail(5, "aermod output carried no concentration values "
                "(no summary table and no gridded receptor cells; "
                "garbled output rejected)")
    result = {"maxConcUgM3": max_conc, "converged": True}
    ref_raw = os.environ.get("CONKAY_AERMOD_REF_CONC")
    if ref_raw:
        try:
            reference = float(ref_raw)
        except ValueError:
            fail(2, "CONKAY_AERMOD_REF_CONC is not a number: %r" % (ref_raw,))
        if not math.isfinite(reference) or reference <= 0:
            fail(2, "CONKAY_AERMOD_REF_CONC must be positive, got %r"
                 % (ref_raw,))
        within = abs(max_conc - reference) / reference <= 0.10
        result.update({"reference": reference, "withinBand": within,
                       "converged": within})
    return result


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        fail(2, "kernel input was not valid JSON")
    op = payload.get("op")
    request = payload.get("request") or {}
    if op == "health":
        result = run_plume()
    elif op == "plume":
        rate = request.get("emissionRate", 1.0)
        if not isinstance(rate, (int, float)) \
                or isinstance(rate, bool) or not math.isfinite(rate) \
                or rate <= 0:
            fail(2, "emissionRate must be a positive number, "
                    "got %r" % (rate,))
        result = run_plume(float(rate))
    else:
        fail(2, "unknown op %r" % (op,))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
