// CK-GAP-4 — walker replay leg (B8, 2026-12-03): the /vessel route
// refused every call. The route's validator speaks SI field names and
// units (strengthPa, innerRadiusM, thicknessM, nwpPa); vesselBurstCheck's
// contract is MPa/mm — the shipped wiring passed the validator's object
// straight through, so every field arrived undefined. The pin of record
// at build time exercised the helper directly and never the seam.
// This pin exercises the seam: the validator's exact output shape in,
// the route's presentation units out.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { vesselBurstCheck, vesselBurstCheckSi } from '../lib/conkay/knowledge/pressure-vessel.js';

// vesselInput's exact output for strengthMPa 800, innerRadiusMm 300,
// thicknessMm 20, nwpMPa 20 (the route's validator shape, verbatim).
const SI_SPEC = { ok: true, strengthPa: 800e6, innerRadiusM: 0.3, thicknessM: 0.02, nwpPa: 20e6, glassFibrePrimary: false };
const DIRECT = { strength: 800, innerRadius: 300, thickness: 20, nwp: 20 };

describe('CK-GAP-4 — the /vessel SI seam', () => {
  it('the validator-shaped spec produces the direct call’s check, in SI units', () => {
    const via = vesselBurstCheckSi(SI_SPEC);
    const direct = vesselBurstCheck(DIRECT);
    assert.ok(Math.abs(via.burstPressure - direct.burstPressure * 1e6) < 1e-3, 'burst pressure back in Pa');
    assert.equal(via.burstRatio, direct.burstRatio);
    assert.equal(via.meetsRequirement, direct.meetsRequirement);
    assert.equal(via.requiredRatio, 2.0);
    assert.equal(via.wallForRequirement.reachable, direct.wallForRequirement.reachable);
    if (direct.wallForRequirement.reachable) {
      assert.ok(Math.abs(via.wallForRequirement.thickness - direct.wallForRequirement.thickness / 1000) < 1e-9, 'wall back in metres');
    }
    // The route's own presentation math must land on the direct values:
    assert.ok(Math.abs(via.burstPressure / 1e6 - direct.burstPressure) < 1e-9, 'route MPa conversion');
  });

  it('provenance rides the seam (the gap-5 vessel leg)', () => {
    const via = vesselBurstCheckSi(SI_SPEC);
    assert.equal(via.provenance.burstPressure, 'computed');
    assert.equal(via.provenance.requirement, 'sourced');
  });

  it('the glass-fibre class keeps its 3.5 requirement through the seam', () => {
    const via = vesselBurstCheckSi({ ...SI_SPEC, glassFibrePrimary: true });
    assert.equal(via.requiredRatio, 3.5);
  });

  it('an unreachable requirement stays explicitly unreachable through the seam', () => {
    // A weak, thin wall at high pressure: no monolithic wall reaches 2×.
    const via = vesselBurstCheckSi({ ok: true, strengthPa: 30e6, innerRadiusM: 0.5, thicknessM: 0.001, nwpPa: 20e6, glassFibrePrimary: false });
    assert.equal(via.meetsRequirement, false);
    assert.equal(via.wallForRequirement.reachable, false);
    assert.equal(via.wallForRequirement.reason, 'unreachable');
  });
});
