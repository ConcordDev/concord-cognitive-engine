// Five-gap item, gap 4: thicknessForBurst returned Infinity when the target
// burst ratio was unreachable — over JSON that prints as a bare null with
// no explanation — and the UN R134 burst rule had no design-flow surface
// (the demo router exposed beam and chem, never a vessel). The helper now
// has an explicit result form, the numeric helper returns null on
// unreachable, and vesselBurstCheck carries the R134 check as one flow
// result (the /vessel demo route is a thin adapter over it).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  thicknessForBurst, thicknessForBurstResult, burstPressure, vesselBurstCheck,
} from "../lib/conkay/knowledge/pressure-vessel.js";

const MPA = 1e6;

test("the result form is explicit on both branches", () => {
  const ok = thicknessForBurstResult({ strength: 29.1 * MPA, innerRadius: 0.15, nwp: 5 * MPA, ratio: 2 });
  assert.equal(ok.reachable, true);
  assert.ok(Number.isFinite(ok.thickness) && ok.thickness > 0);
  // Round trip: the Lamé burst at that wall is exactly ratio × NWP.
  const pb = burstPressure({ strength: 29.1 * MPA, innerRadius: 0.15, thickness: ok.thickness });
  assert.ok(Math.abs(pb - 10 * MPA) / (10 * MPA) < 1e-9);

  const no = thicknessForBurstResult({ strength: 25 * MPA, innerRadius: 0.15, nwp: 35 * MPA, ratio: 2 });
  assert.equal(no.reachable, false);
  assert.equal(no.reason, "unreachable");
  assert.match(no.detail, /no wall thickness reaches 2× NWP/);
});

test("the numeric helper returns null on unreachable, never Infinity", () => {
  assert.equal(thicknessForBurst({ strength: 25 * MPA, innerRadius: 0.15, nwp: 35 * MPA, ratio: 2 }), null);
  const t = thicknessForBurst({ strength: 29.1 * MPA, innerRadius: 0.15, nwp: 5 * MPA, ratio: 2 });
  assert.ok(Number.isFinite(t));
  assert.equal(JSON.stringify({ t: thicknessForBurst({ strength: 25 * MPA, innerRadius: 0.15, nwp: 35 * MPA, ratio: 2 }) }), "{\"t\":null}");
});

test("vesselBurstCheck: a steel vessel that meets R134, with the wall it takes", () => {
  const r = vesselBurstCheck({ strength: 800 * MPA, innerRadius: 0.15, thickness: 0.02, nwp: 20 * MPA });
  assert.equal(r.requiredRatio, 2.0);
  assert.equal(r.meetsRequirement, true);
  assert.ok(r.burstRatio >= 2.0);
  assert.equal(r.wallForRequirement.reachable, true);
  assert.match(r.requirement.source, /UN Regulation No\. 134/);
});

test("vesselBurstCheck: monolithic HDPE at 35 MPa NWP is explicitly unreachable (the desk's case)", () => {
  const r = vesselBurstCheck({ strength: 26 * MPA, innerRadius: 0.15, thickness: 0.05, nwp: 35 * MPA });
  assert.equal(r.meetsRequirement, false);
  assert.equal(r.wallForRequirement.reachable, false);
  assert.equal(r.wallForRequirement.reason, "unreachable");
  assert.ok(!("thickness" in r.wallForRequirement) || r.wallForRequirement.thickness === undefined);
});

test("vesselBurstCheck: glass-fibre-primary raises the requirement to 3.5×", () => {
  const plain = vesselBurstCheck({ strength: 800 * MPA, innerRadius: 0.15, thickness: 0.02, nwp: 20 * MPA });
  const glass = vesselBurstCheck({ strength: 800 * MPA, innerRadius: 0.15, thickness: 0.02, nwp: 20 * MPA, glassFibrePrimary: true });
  assert.equal(glass.requiredRatio, 3.5);
  assert.ok(glass.wallForRequirement.thickness > plain.wallForRequirement.thickness);
});

test("vesselBurstCheck: provenance statuses ride the result (five-gap 5)", () => {
  const r = vesselBurstCheck({ strength: 800 * MPA, innerRadius: 0.15, thickness: 0.02, nwp: 20 * MPA });
  assert.deepEqual(r.provenance, { burstPressure: "computed", burstRatio: "computed", requirement: "sourced" });
});
