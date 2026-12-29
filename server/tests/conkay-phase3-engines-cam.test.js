// ConKay Phase 3 lane A pins: engine provisioning checks
// (server/lib/conkay/phase3/engines.js) + CAM screening
// (server/lib/conkay/phase3/cam.js). Engine pins inject env/runner/
// existsSync so they never depend on the host; the one live-host pin
// (OCC via the project venv) skips honestly when that venv is
// absent instead of asserting a machine fact.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PHASE3_ENGINE_IDS, checkEngine, checkEngines, checkManifestEngines,
  provisioningPlan, notComputedEnvelope, normalizeEngineId,
} from "../lib/conkay/phase3/engines.js";
import {
  parseLengthMm, parseSTL, sliceSTL, nestParts, placementsOverlapFree,
} from "../lib/conkay/phase3/cam.js";
import { engineBinPath } from "../lib/conkay/engine-python.js";

const near = (a, b, tol = 1e-4, what = "") =>
  assert.ok(Math.abs(a - b) <= tol, `${what} ${a} != ${b} (+/-${tol})`);

// ── fixtures: a 20 x 10 x 5 box, 12 triangles, outward winding ──────
function boxTriangles(x = 20, y = 10, z = 5) {
  const v = [[0,0,0],[x,0,0],[x,y,0],[0,y,0],[0,0,z],[x,0,z],[x,y,z],[0,y,z]];
  const quads = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
  return quads.flatMap(([a,b,c,d]) => [[v[a],v[b],v[c]],[v[a],v[c],v[d]]]);
}
function boxAscii(x, y, z) {
  const tris = boxTriangles(x, y, z);
  return "solid box\n" + tris.map((t) =>
    " facet normal 0 0 0\n  outer loop\n" +
    t.map((p) => `   vertex ${p.join(" ")}`).join("\n") +
    "\n  endloop\n endfacet").join("\n") + "\nendsolid box\n";
}
function boxBinary(x, y, z) {
  const tris = boxTriangles(x, y, z);
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write("solid binary-that-starts-with-solid", 0, "ascii"); // header trap
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const base = 84 + i * 50 + 12;
    t.flat().forEach((n, j) => buf.writeFloatLE(n, base + j * 4));
  });
  return buf;
}
const BV = { x: "220 mm", y: "220 mm", z: "250 mm" };

// ── engines: detection honesty ───────────────────────────────────────
describe("phase3 engines: present/absent/unverified", () => {
  const noHost = { env: { PATH: "" }, homeDir: "/nonexistent-home",
    existsSync: () => false, runner: () => { throw new Error("must not probe"); } };

  it("all five priority engines read absent on an empty host, with plans", () => {
    const r = checkEngines(PHASE3_ENGINE_IDS, noHost);
    assert.deepEqual(r.absent.sort(), [...PHASE3_ENGINE_IDS].sort());
    assert.deepEqual(r.present, []);
    for (const row of r.engines) {
      assert.equal(row.status, "absent");
      assert.equal(row.binary, null);
      assert.equal(row.plan.autoInstall, false);
      assert.ok(row.plan.steps.length >= 1);
      assert.ok(row.plan.steps.every((s) => s.commands.length >= 1));
    }
    // gmsh is honestly unmanifested; the rest carry manifest pins.
    assert.equal(r.engines.find((e) => e.engine === "gmsh").manifested, false);
    assert.equal(r.engines.find((e) => e.engine === "occ").pinnedVersion, "8.0.1.1.0");
    assert.equal(r.engines.find((e) => e.engine === "slicer").manifestId, "prusaslicer");
  });

  it("absent engines produce the NOT_COMPUTED envelope; present ones do not", () => {
    const env = notComputedEnvelope("cantera", noHost);
    assert.equal(env.status, "NOT_COMPUTED");
    assert.equal(env.reason, "engine_unavailable:cantera");
    assert.match(env.failures[0], /cantera/i);
    assert.equal(env.provisioningPlan.autoInstall, false);
    assert.equal(notComputedEnvelope("gmsh", noHost).reason, "engine_unavailable:gmsh");
  });

  it("a candidate whose probe fails is unverified, never present", () => {
    const r = checkEngine("occ", {
      env: { PATH: "", CONKAY_ENGINE_OCC_BIN: "/fake/python" },
      homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/fake/python",
      runner: () => ({ status: 1, stdout: "", stderr: "ModuleNotFoundError: No module named 'OCP'" }),
    });
    assert.equal(r.status, "unverified");
    assert.equal(r.binary, null);
    assert.match(r.probes[0].detail, /OCP/);
    assert.equal(notComputedEnvelope("occ", { check: r }).status, "NOT_COMPUTED");
  });

  it("a timed-out probe is unverified and says so", () => {
    const r = checkEngine("gmsh", {
      env: { PATH: "/fake/bin" }, homeDir: "/nonexistent-home", timeoutMs: 50,
      existsSync: (p) => p === "/fake/bin/gmsh",
      runner: () => ({ status: null, stdout: "", stderr: "", timedOut: true }),
    });
    assert.equal(r.status, "unverified");
    assert.match(r.probes[0].detail, /timed out after 50ms/);
  });

  it("verified probe reads present with version + pin match; aliases resolve", () => {
    const r = checkEngine("opencascade", {
      env: { PATH: "", CONKAY_OCC_PYTHON: "/venv/bin/python" },
      homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/venv/bin/python",
      runner: (cmd, args) => {
        assert.equal(cmd, "/venv/bin/python");
        assert.equal(args[0], "-c");
        return { status: 0, stdout: "8.0.1.1.0\n", stderr: "" };
      },
    });
    assert.equal(r.engine, "occ");
    assert.equal(r.status, "present");
    assert.equal(r.version, "8.0.1.1.0");
    assert.equal(r.versionMatchesPin, true);
    assert.equal(notComputedEnvelope("occ", { check: r }), null);
    assert.equal(normalizeEngineId("prusa-slicer"), "slicer");
    assert.equal(normalizeEngineId("ccx"), "calculix");
  });

  it("calculix: BOTH halves required — driver alone and ccx alone are unverified", () => {
    const runner = (cmd, args) => args[0] === "-c"
      ? { status: 0, stdout: "3.12.1\n", stderr: "" }
      : { status: 0, stdout: "CalculiX Version 2.23\n", stderr: "" };
    const driverOnly = checkEngine("calculix", {
      env: { PATH: "" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/opt/concord-engines/calculix/bin/python",
      runner,
    });
    assert.equal(driverOnly.status, "unverified");
    const ccxOnly = checkEngine("calculix", {
      env: { PATH: "/usr/bin" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/usr/bin/ccx",
      runner,
    });
    assert.equal(ccxOnly.status, "unverified");
    const both = checkEngine("calculix", {
      env: { PATH: "/usr/bin" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/usr/bin/ccx" || p === "/opt/concord-engines/calculix/bin/python",
      runner,
    });
    assert.equal(both.status, "present");
    assert.equal(both.version, "2.23");
    assert.equal(both.versionMatchesPin, true);
  });

  it("slicer: BOTH halves required — tool alone unverified, driver+tool present", () => {
    const runner = (cmd, args) => args[0] === "-c"
      ? { status: 0, stdout: "3.12.1\n", stderr: "" }
      : { status: 0, stdout: "PrusaSlicer-2.9.0+linux-x64\n", stderr: "" };
    const toolOnly = checkEngine("slicer", {
      env: { PATH: "/opt/bin" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/opt/bin/prusa-slicer", runner,
    });
    assert.equal(toolOnly.status, "unverified");
    const both = checkEngine("slicer", {
      env: { PATH: "/opt/bin" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/opt/bin/prusa-slicer"
        || p === "/opt/concord-engines/prusaslicer/bin/python",
      runner,
    });
    assert.equal(both.status, "present");
    assert.equal(both.version, "2.9.0");
    assert.equal(both.versionMatchesPin, true);
  });

  it("gmsh probe is argv --version (not python -c) and needs a version pattern", () => {
    const r = checkEngine("gmsh", {
      env: { PATH: "", CONKAY_GMSH_BIN: "/fake/gmsh" }, homeDir: "/nonexistent-home",
      existsSync: (p) => p === "/fake/gmsh",
      runner: (cmd, args) => {
        assert.deepEqual(args, ["--version"]);
        return { status: 0, stdout: "4.13.1\n", stderr: "" };
      },
    });
    assert.equal(r.status, "present");
    assert.equal(r.version, "4.13.1");
  });

  it("/bin/echo and /bin/true are unverified for EVERY engine (exit 0 is not presence)", (t) => {
    for (const fake of ["/bin/echo", "/bin/true"]) {
      if (!existsSync(fake)) { t.skip(`${fake} absent on this host`); continue; }
      const envFor = {
        occ: { CONKAY_ENGINE_OCC_BIN: fake },
        cantera: { CONKAY_ENGINE_CANTERA_BIN: fake },
        gmsh: { CONKAY_GMSH_BIN: fake },
        calculix: { CONKAY_ENGINE_CALCULIX_BIN: fake, CONKAY_CCX_BIN: fake },
        slicer: { CONKAY_ENGINE_PRUSASLICER_BIN: fake, CONKAY_SLICER_BIN: fake },
      };
      for (const id of PHASE3_ENGINE_IDS) {
        const r = checkEngine(id, {
          env: { PATH: "", ...envFor[id] }, homeDir: "/nonexistent-home",
          existsSync: (p) => p === fake,
        });
        assert.equal(r.status, "unverified", `${id} via ${fake}: ${JSON.stringify(r.probes)}`);
        assert.equal(r.version, null);
        assert.equal(notComputedEnvelope(id, { check: r }).status, "NOT_COMPUTED");
      }
    }
  });

  it("checkEngines: non-array refused cleanly, ids bounded and deduped", () => {
    for (const bad of ["occ", null, 42, { 0: "occ" }, ["occ", 7], [""]]) {
      const r = checkEngines(bad, noHost);
      assert.equal(r.status, "REFUSED", JSON.stringify(bad));
      assert.equal(r.reason, "engines_input");
      assert.deepEqual(r.engines, []);
    }
    assert.equal(checkEngines(Array(100).fill("occ"), noHost).status, "REFUSED");
    const deduped = checkEngines(["occ", "opencascade", "occ", "gmsh"], noHost);
    assert.deepEqual(deduped.engines.map((e) => e.engine), ["occ", "gmsh"]);
  });

  it("probe:false finds candidates but claims only unverified", () => {
    const r = checkEngine("slicer", {
      env: { PATH: "/opt/bin" }, homeDir: "/nonexistent-home", probe: false,
      existsSync: (p) => p === "/opt/bin/prusa-slicer",
      runner: () => { throw new Error("must not probe"); },
    });
    assert.equal(r.status, "unverified");
  });

  it("manifest sweep never claims present without a probe", () => {
    const r = checkManifestEngines({ env: {} });
    assert.ok(r.total >= 81, `manifest total ${r.total}`);
    assert.equal(r.unverified + r.absent, r.total);
    assert.ok(r.engines.every((e) => e.status !== "present"));
  });

  it("provisioning plans document installs and never auto-install", () => {
    for (const id of PHASE3_ENGINE_IDS) {
      const plan = provisioningPlan(id);
      assert.equal(plan.autoInstall, false);
      const text = plan.steps.flatMap((s) => s.commands).join("\n");
      assert.match(text, /conkay-provision-engines\.mjs/);
    }
    assert.match(provisioningPlan("occ").steps.flatMap((s) => s.commands).join("\n"),
      /cadquery-ocp==8\.0\.1\.1\.0/);
    assert.equal(provisioningPlan("no-such-engine"), null);
  });

  it("live host: OCC verifies through the project venv when that venv exists", (t) => {
    const venvPython = engineBinPath("cad-occ");
    if (!existsSync(venvPython)) { t.skip("cad-occ venv absent on this host"); return; }
    const r = checkEngine("occ", { env: { PATH: process.env.PATH || "" } });
    assert.equal(r.status, "present", JSON.stringify(r.probes));
    assert.equal(r.version, "8.0.1.1.0");
    assert.match(r.via, /project venv|env:/);
  });
});

// ── CAM: units ───────────────────────────────────────────────────────
describe("phase3 cam: unit-explicit inputs, bare numbers refused", () => {
  it("parses mm/cm/in and {value,unit}; refuses bare and unknown", () => {
    near(parseLengthMm("10 mm").mm, 10);
    near(parseLengthMm("1 in").mm, 25.4);
    near(parseLengthMm({ value: 2, unit: "cm" }).mm, 20);
    assert.equal(parseLengthMm(10).ok, false);
    assert.match(parseLengthMm(10).error, /bare number/);
    assert.equal(parseLengthMm("10").ok, false);
    assert.equal(parseLengthMm("10 furlongs").ok, false);
    assert.equal(parseLengthMm({ value: 10 }).ok, false);
  });
});

// ── CAM: STL parse ───────────────────────────────────────────────────
describe("phase3 cam: STL parse (ascii + binary)", () => {
  it("ascii box: count, bounds, volume, area, watertight", () => {
    const m = parseSTL(boxAscii(20, 10, 5), { units: "mm" });
    assert.equal(m.status, "PASS", JSON.stringify(m.failures));
    assert.equal(m.format, "ascii");
    assert.equal(m.triangleCount, 12);
    assert.deepEqual(m.sizeMm, { x: 20, y: 10, z: 5 });
    near(m.volumeMm3, 1000, 1e-6, "volume");
    near(m.surfaceAreaMm2, 2 * (200 + 100 + 50), 1e-6, "area");
    assert.equal(m.watertight, true);
    assert.equal(m.degenerateCount, 0);
  });

  it("binary box wins over its 'solid' header; declared inches scale to mm", () => {
    const m = parseSTL(boxBinary(1, 1, 1), { units: "in" });
    assert.equal(m.status, "PASS", JSON.stringify(m.failures));
    assert.equal(m.format, "binary");
    near(m.sizeMm.x, 25.4, 1e-4);
    near(m.volumeMm3, 25.4 ** 3, 1e-2, "volume in^3 -> mm^3");
  });

  it("refuses undeclared units, degenerate triangles, truncation, garbage", () => {
    assert.equal(parseSTL(boxAscii(1, 1, 1)).reason, "stl_units_undeclared");
    const degenerate = "solid d\n facet normal 0 0 0\n  outer loop\n"
      + "   vertex 0 0 0\n   vertex 1 0 0\n   vertex 2 0 0\n  endloop\n endfacet\nendsolid d\n";
    assert.equal(parseSTL(degenerate, { units: "mm" }).reason, "stl_degenerate");
    const truncated = boxBinary(1, 1, 1).subarray(0, 100);
    truncated.write("binary", 0, "ascii");
    assert.equal(parseSTL(Buffer.from(truncated), { units: "mm" }).reason, "stl_truncated");
    assert.equal(parseSTL("hello", { units: "mm" }).status, "REFUSED");
    assert.equal(parseSTL("", { units: "mm" }).reason, "stl_empty");
  });
});

// ── CAM: slicing + screening G-code ──────────────────────────────────
describe("phase3 cam: layer slicing + screening G-code", () => {
  it("box at 1 mm layers: 5 layers, exact area/perimeter, bounded G-code", () => {
    const r = sliceSTL(boxAscii(20, 10, 5),
      { units: "mm", layerHeight: "1 mm", buildVolume: BV });
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.equal(r.layerCount, 5);
    for (const layer of r.layers) {
      near(layer.contourAreaMm2, 200, 1e-3, "layer area");
      near(layer.perimeterMm, 60, 1e-3, "layer perimeter");
      assert.equal(layer.closedLoops, 1);
    }
    assert.match(r.label, /not printer-certified/);
    assert.match(r.gcode, /SCREENING G-code/);
    assert.match(r.gcode, /DEFAULTS-TO-CONFIRM/);
    assert.equal(r.temps.defaultsToConfirm, true);
    // Every XY move inside the 220x220 bed, part centred: x in [100,120].
    const moves = [...r.gcode.matchAll(/G[01] X([\d.]+) Y([\d.]+)/g)]
      .map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(moves.length >= 25);
    for (const [x, y] of moves) {
      assert.ok(x >= 100 - 1e-9 && x <= 120 + 1e-9, `x ${x} not centred/bounded`);
      assert.ok(y >= 105 - 1e-9 && y <= 115 + 1e-9, `y ${y} not centred/bounded`);
    }
    near(r.filament.perimeterPathMm, 5 * 60, 1e-2, "path");
    assert.ok(r.filament.extrusionMm > 0);
  });

  it("caller-stated temps are not labelled defaults; fractional layers round up", () => {
    const r = sliceSTL(boxBinary(10, 10, 10),
      { units: "mm", layerHeight: "3 mm", buildVolume: BV, nozzleTempC: 215, bedTempC: 65 });
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.equal(r.layerCount, 4); // ceil(10/3)
    assert.equal(r.temps.defaultsToConfirm, false);
    assert.match(r.gcode, /M104 S215/);
    assert.doesNotMatch(r.gcode, /DEFAULTS-TO-CONFIRM/);
  });

  it("refuses part larger than build volume and bare-number dimensions", () => {
    const big = sliceSTL(boxAscii(300, 10, 5),
      { units: "mm", layerHeight: "1 mm", buildVolume: BV });
    assert.equal(big.status, "REFUSED");
    assert.equal(big.reason, "part_exceeds_build_volume");
    assert.equal(big.gcode, undefined);
    const bare = sliceSTL(boxAscii(20, 10, 5),
      { units: "mm", layerHeight: 1, buildVolume: BV });
    assert.equal(bare.status, "REFUSED");
    assert.match(bare.failures[0], /bare number/);
    const bareBv = sliceSTL(boxAscii(20, 10, 5),
      { units: "mm", layerHeight: "1 mm", buildVolume: { x: 220, y: "220 mm", z: "250 mm" } });
    assert.equal(bareBv.status, "REFUSED");
  });
});

// ── CAM: CNC nesting + DXF ───────────────────────────────────────────
describe("phase3 cam: 2.5D nesting with kerf/spacing + DXF", () => {
  const job = {
    sheet: { width: "100 mm", length: "200 mm" },
    kerf: "3 mm", spacing: "2 mm", margin: "5 mm",
    parts: [
      { ref: "plate", width: "40 mm", length: "90 mm", qty: 2 },
      { ref: "tab", width: "30 mm", length: "50 mm", qty: 3 },
    ],
  };

  it("nests overlap-free with the kerf+spacing gap, utilization exact", () => {
    const r = nestParts(job);
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.equal(r.placements.length, 5);
    assert.equal(r.gapMm, 5);
    assert.equal(r.overlapFree, true);
    assert.equal(placementsOverlapFree(r.placements, r.gapMm), true);
    // Independent gap check: no pair closer than 5 mm on both axes.
    for (const p of r.placements) {
      assert.ok(p.x >= 5 - 1e-9 && p.y >= 5 - 1e-9, "margin honoured");
      assert.ok(p.x + p.dx <= 195 + 1e-9 && p.y + p.dy <= 95 + 1e-9, "inside sheet");
    }
    const partArea = 2 * 40 * 90 + 3 * 30 * 50;
    near(r.partAreaMm2, partArea, 1e-6);
    near(r.utilization, partArea / (r.sheets * 200 * 100), 1e-6, "utilization");
    assert.ok(r.utilization > 0 && r.utilization < 1);
  });

  it("DXF carries SHEET/CUT/TEXT layers and every part label", () => {
    const r = nestParts(job);
    assert.match(r.dxf, /AC1009/);
    for (const layer of ["SHEET", "CUT", "TEXT"]) assert.ok(r.dxf.includes(`\n${layer}\n`), layer);
    assert.ok(r.dxf.includes("plate#1") && r.dxf.includes("tab#3"));
    assert.ok(r.dxf.trimEnd().endsWith("EOF"));
  });

  it("rotation fits a part that only fits rotated; allowRotate:false refuses it", () => {
    const base = { sheet: { width: "60 mm", length: "120 mm" }, kerf: "0 mm", spacing: "0 mm" };
    const rotated = nestParts({ ...base, parts: [{ ref: "long", width: "100 mm", length: "50 mm" }] });
    assert.equal(rotated.status, "PASS", JSON.stringify(rotated.failures));
    assert.equal(rotated.placements[0].rotated, true);
    const refusedFit = nestParts({ ...base,
      parts: [{ ref: "long", width: "100 mm", length: "50 mm", allowRotate: false }] });
    assert.equal(refusedFit.status, "REFUSED");
    assert.equal(refusedFit.reason, "part_exceeds_sheet");
  });

  it("refuses bare numbers, unstated kerf/spacing, and oversize parts", () => {
    assert.equal(nestParts({ ...job, kerf: 3 }).status, "REFUSED");
    const { kerf, ...noKerf } = job;
    assert.match(nestParts(noKerf).failures[0], /kerf/);
    const oversize = nestParts({ sheet: { width: "100 mm", length: "100 mm" },
      kerf: "1 mm", spacing: "1 mm",
      parts: [{ ref: "huge", width: "200 mm", length: "50 mm" }] });
    assert.equal(oversize.reason, "part_exceeds_sheet");
    assert.equal(nestParts({ ...job, parts: [] }).status, "REFUSED");
  });

  it("many parts spill to multiple sheets, still overlap-free", () => {
    const r = nestParts({
      sheet: { width: "100 mm", length: "100 mm" }, kerf: "2 mm", spacing: "3 mm",
      parts: [{ ref: "sq", width: "45 mm", length: "45 mm", qty: 9 }],
    });
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.ok(r.sheets >= 3, `sheets ${r.sheets}`); // 45+5+45=95 fits 2x2/sheet
    assert.equal(placementsOverlapFree(r.placements, 5), true);
  });
});

// ── adversarial: forged meshes, overflow lengths, DoS caps ───────────
describe("phase3 cam adversarial: forged mesh objects never trusted", () => {
  it("newline in declaredUnits cannot inject G-code; bounds/size recomputed", () => {
    const real = parseSTL(boxAscii(20, 10, 5), { units: "mm" });
    const forged = { ...real, status: "PASS",
      declaredUnits: "mm\nM104 S400\nG1 X999 Y999 E999",
      boundsMm: { min: [0, 0, 0], max: [1, 1, 1] },
      sizeMm: { x: 1, y: 1, z: 1 }, triangleCount: 1, volumeMm3: 1 };
    // Forged size fits a 10mm bed; the real 20mm part must refuse.
    const small = sliceSTL(forged, { layerHeight: "1 mm",
      buildVolume: { x: "10 mm", y: "10 mm", z: "10 mm" } });
    assert.equal(small.status, "REFUSED");
    assert.equal(small.reason, "part_exceeds_build_volume");
    const r = sliceSTL(forged, { layerHeight: "1 mm", buildVolume: BV });
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.deepEqual(r.mesh.sizeMm, { x: 20, y: 10, z: 5 });
    assert.equal(r.mesh.triangleCount, 12);
    assert.ok(!r.gcode.includes("\nM104 S400"), "injected heater line present");
    assert.ok(!r.gcode.includes("X999"), "injected move present");
    assert.equal((r.gcode.match(/^M104 /gm) || []).length, 2); // on + off only
    assert.ok(!/[\r]/.test(r.gcode));
  });

  it("NaN/Infinity/degenerate forged triangles refuse with no G-code", () => {
    const real = parseSTL(boxAscii(20, 10, 5), { units: "mm" });
    for (const mutate of [
      (t) => { t[0] = NaN; },
      (t) => { t[4] = Infinity; },
      (t) => { t.fill(0); },
    ]) {
      const tris = Float64Array.from(real.trianglesMm);
      mutate(tris);
      const r = sliceSTL({ status: "PASS", trianglesMm: tris, declaredUnits: "mm",
        boundsMm: real.boundsMm, sizeMm: real.sizeMm },
        { layerHeight: "1 mm", buildVolume: BV });
      assert.equal(r.status, "REFUSED");
      assert.equal(r.gcode, undefined);
    }
    assert.equal(sliceSTL({ status: "PASS", trianglesMm: [0, 0, 0] },
      { layerHeight: "1 mm", buildVolume: BV }).status, "REFUSED");
    assert.equal(sliceSTL({ status: "PASS", trianglesMm: "nope" },
      { layerHeight: "1 mm", buildVolume: BV }).status, "REFUSED");
  });
});

describe("phase3 cam adversarial: overflow / absurd lengths refuse", () => {
  it("parseLengthMm checks the scaled product, not just the stated value", () => {
    assert.equal(parseLengthMm("1e308 m").ok, false);
    assert.equal(parseLengthMm({ value: 1e308, unit: "ft" }).ok, false);
    assert.equal(parseLengthMm("1e308 mm").ok, false);
  });

  it("slice: huge build volume / layer height / line width, tiny filament refuse", () => {
    const stl = boxAscii(20, 10, 5);
    const base = { units: "mm", layerHeight: "1 mm", buildVolume: BV };
    for (const opts of [
      { ...base, buildVolume: { x: "1e308 m", y: "220 mm", z: "250 mm" } },
      { ...base, layerHeight: "1e308 m" },
      { ...base, layerHeight: "100 mm" },
      { ...base, filamentDiameter: "1e-200 mm" },
      { ...base, filamentDiameter: "100 mm" },
      { ...base, lineWidth: "1e308 mm" },
      { ...base, lineWidth: "0.0001 mm" },
    ]) {
      const r = sliceSTL(stl, opts);
      assert.equal(r.status, "REFUSED", JSON.stringify(opts));
      assert.equal(r.gcode, undefined);
    }
  });

  it("layer height thicker than the part still yields exactly 1 finite layer", () => {
    const r = sliceSTL(boxAscii(20, 10, 5),
      { units: "mm", layerHeight: "10 mm", buildVolume: BV });
    assert.equal(r.status, "PASS", JSON.stringify(r.failures));
    assert.equal(r.layerCount, 1);
    assert.ok(!/Infinity|NaN/.test(r.gcode));
    assert.ok(Number.isFinite(r.filament.extrusionMm));
  });

  it("nest: huge sheet/part refuse; no null/Infinity coordinates ever PASS", () => {
    const base = { sheet: { width: "100 mm", length: "200 mm" },
      kerf: "1 mm", spacing: "1 mm",
      parts: [{ ref: "p", width: "10 mm", length: "10 mm" }] };
    for (const job of [
      { ...base, sheet: { width: "1e308 m", length: "200 mm" } },
      { ...base, sheet: { width: "100 mm", length: "1e308 m" } },
      { ...base, parts: [{ ref: "p", width: "1e308 m", length: "10 mm" }] },
      { ...base, kerf: "1e308 m" },
    ]) {
      const r = nestParts(job);
      assert.equal(r.status, "REFUSED", JSON.stringify(job.sheet));
      assert.equal(r.placements, undefined);
    }
    const ok = nestParts(base);
    assert.equal(ok.status, "PASS");
    for (const p of ok.placements) {
      assert.ok([p.x, p.y, p.dx, p.dy].every(Number.isFinite));
    }
    assert.ok(!/Infinity|NaN/.test(ok.dxf));
  });
});

describe("phase3 cam adversarial: composed DoS caps", () => {
  it("slice triangles x layers product budget refuses", () => {
    const real = parseSTL(boxAscii(20, 10, 5), { units: "mm" });
    const copies = 5000; // 60k triangles
    const tris = new Float64Array(real.trianglesMm.length * copies);
    for (let i = 0; i < copies; i++) tris.set(real.trianglesMm, i * real.trianglesMm.length);
    // 500 layers at 0.01mm x 60k tris = 30M > budget; each cap alone passes.
    const r = sliceSTL({ status: "PASS", trianglesMm: tris, declaredUnits: "mm" },
      { layerHeight: "0.01 mm", buildVolume: BV });
    assert.equal(r.status, "REFUSED");
    assert.equal(r.reason, "cam_slice_budget");
  });

  it("nest total placements and part-entry counts are capped", () => {
    const base = { sheet: { width: "100 mm", length: "200 mm" },
      kerf: "1 mm", spacing: "1 mm" };
    const overTotal = nestParts({ ...base, parts: [
      { ref: "a", width: "10 mm", length: "10 mm", qty: 3000 },
      { ref: "b", width: "10 mm", length: "10 mm", qty: 3000 },
    ] });
    assert.equal(overTotal.status, "REFUSED");
    assert.match(overTotal.failures[0], /total placements/);
    const overEntries = nestParts({ ...base, parts: Array.from({ length: 1001 },
      (_, i) => ({ ref: `p${i}`, width: "10 mm", length: "10 mm" })) });
    assert.equal(overEntries.status, "REFUSED");
    assert.match(overEntries.failures[0], /entries exceeds/);
  });
});
