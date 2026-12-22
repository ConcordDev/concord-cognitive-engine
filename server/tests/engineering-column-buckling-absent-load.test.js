// FIX-engineering-003 — walker replay leg (CK-CR-04, B8 replay 2026-12-03).
//
// The no-positive-load leg failed the built spec at both surfaces: an
// ABSENT load returned Pcr with factorOfSafety null SILENT — no warning
// at the compute layer, no factorOfSafetyNote at the domain action. A
// null factor of safety on an ok result must say why. The zero-load
// half of the leg (the panel coerces blank to 0) first stood as main's
// pin-asserted refusal; the office ruling (fleet log 39,278) reconciled
// it to this spec — zero takes the absent shape: Pcr returned, FoS
// null, explained.
//
// Geometry is the ticket's panel defaults: E = 29,000,000 psi,
// I = 82.8 in^4, L = 12 ft, K = 1 → Pcr = 1,142.886 kips.
// The structuralCheck combinator surface (registered at server boot)
// is carried by the standing pin tests/depth/engineering-structural-load
// .test.js, updated in the same commit set under the same ruling.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { columnBuckling } from '../lib/compute/engineering-compute.js';
import registerEngineeringActions from '../domains/engineering.js';

// Domain actions are invoked through the registry the domain registers
// into (the bounds-privacy pattern — no server boot needed).
const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(domain, name, params = {}) {
  const fn = ACTIONS.get(`${domain}.${name}`);
  if (!fn) throw new Error(`${domain}.${name} not registered`);
  return fn({ actor: { userId: 'eng003' }, userId: 'eng003' }, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerEngineeringActions(register); });

const GEOM = { lengthFt: 12, modulusE: 29_000_000, momentI: 82.8, kFactor: 1 };
const PCR_KIPS = 1142.886;

describe('FIX-engineering-003 — absent load is never a silent null', () => {
  it('compute: absent load returns Pcr, FoS null, WITH the explanation as a warning', () => {
    const r = columnBuckling({ ...GEOM });
    assert.equal(r.error, undefined);
    assert.ok(Math.abs(r.value - PCR_KIPS) < 0.01, `Pcr ${r.value} ≈ ${PCR_KIPS}`);
    assert.equal(r.eulerRatio, null);
    assert.ok(Array.isArray(r.warnings) && r.warnings.some((w) => /no axial load supplied/.test(String(w))),
      `warnings must explain the null FoS, got ${JSON.stringify(r.warnings)}`);
  });

  it('compute: a positive load computes FoS and carries no absent-load warning', () => {
    const r = columnBuckling({ ...GEOM, loadKips: 50 });
    assert.equal(r.error, undefined);
    assert.ok(Math.abs(r.eulerRatio - 22.858) < 0.01);
    assert.ok(!(r.warnings || []).some((w) => /no axial load supplied/.test(String(w))));
  });

  it('compute: a negative load keeps its standing refusal', () => {
    assert.match(String(columnBuckling({ ...GEOM, loadKips: -1 }).error), /must not be negative/);
  });

  it('compute: a zero load (the panel blank field) returns Pcr with the explanation, not a refusal', () => {
    const r = columnBuckling({ ...GEOM, loadKips: 0 });
    assert.equal(r.error, undefined);
    assert.ok(Math.abs(r.value - PCR_KIPS) < 0.01, `Pcr ${r.value} ≈ ${PCR_KIPS}`);
    assert.equal(r.eulerRatio, null);
    assert.ok((r.warnings || []).some((w) => /axial load is zero/.test(String(w))),
      `warnings must explain the null FoS, got ${JSON.stringify(r.warnings)}`);
  });

  it('domain: absent load returns Pcr with factorOfSafetyNote naming the missing load', () => {
    const r = call('engineering', 'columnBucklingCheck', { lengthFt: 12, modulusE: 29_000_000, momentI: 82.8 });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.Pcr_kips - PCR_KIPS) < 0.01, `Pcr ${r.result.Pcr_kips} ≈ ${PCR_KIPS}`);
    assert.equal(r.result.factorOfSafety, null);
    assert.match(String(r.result.factorOfSafetyNote), /no positive axial load supplied/);
    assert.match(String(r.result.factorOfSafetyNote), /not computed/);
  });

  it('domain: a positive load computes FoS and the note is null', () => {
    const r = call('engineering', 'columnBucklingCheck', { lengthFt: 12, modulusE: 29_000_000, momentI: 18.3, area: 7.08, yieldKsi: 50, loadKips: 50 });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.factorOfSafety - r.result.steelStrength.nominalKips / 50) < 1e-9);
    assert.equal(r.result.passBuckling, true);
    assert.equal(r.result.factorOfSafetyNote, null);
  });

  it('domain: a zero load returns Pcr with the note, not a refusal', () => {
    const r = call('engineering', 'columnBucklingCheck', { lengthFt: 12, modulusE: 29_000_000, momentI: 82.8, loadKips: 0 });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.Pcr_kips - PCR_KIPS) < 0.01, `Pcr ${r.result.Pcr_kips} ≈ ${PCR_KIPS}`);
    assert.equal(r.result.factorOfSafety, null);
    assert.match(String(r.result.factorOfSafetyNote), /not computed/);
  });
});
