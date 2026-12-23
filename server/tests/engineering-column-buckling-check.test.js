// Closed-form gate for engineering.columnBucklingCheck
// Pcr = π²EI/(KL)² — analytical Euler, NOT FEA eigenvalue.
// Pinned-pinned K=1 relative error must be < 1e-6 vs hand formula.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import registerEngineeringActions from '../domains/engineering.js';
import { columnBuckling, steelColumnStrength } from '../lib/compute/engineering-compute.js';

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function run(action, input = {}) {
  const fn = ACTIONS.get(`engineering.${action}`);
  if (!fn) throw new Error(`engineering.${action} not registered`);
  return fn({ actor: { userId: 'euler_test' }, userId: 'euler_test' }, { id: null, data: input, meta: {} }, input);
}

before(() => {
  globalThis._concordSTATE = {};
  registerEngineeringActions(register);
});

describe('engineering.columnBucklingCheck — analytical Euler (not FEA eigenvalue)', () => {
  it('pinned-pinned K=1 imperial: relative error < 1e-6 vs π²EI/(KL)²', () => {
    const lengthFt = 12;
    const modulusE = 29e6; // psi
    const momentI = 82.8; // in^4
    const K = 1;
    const L_in = lengthFt * 12;
    const hand_lb = (Math.PI * Math.PI * modulusE * momentI) / ((K * L_in) ** 2);
    const hand_kips = hand_lb / 1000;

    const r = run('columnBucklingCheck', {
      lengthFt, modulusE, momentI, K, loadKips: 100,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.label, 'analytical_euler_not_fea_eigenvalue');
    assert.equal(r.result.honesty.label, 'analytical_euler_not_fea_eigenvalue');
    assert.equal(r.result.K, 1);
    assert.equal(r.result.endConditions, 'pinned-pinned');
    assert.equal(r.result.formula, 'Pcr = π²EI/(KL)²');

    const rel = Math.abs(r.result.Pcr_kips - hand_kips) / hand_kips;
    assert.ok(rel < 1e-6, `relative error ${rel} >= 1e-6 (got ${r.result.Pcr_kips}, hand ${hand_kips})`);

    // Axial utilization honesty = P/Pcr
    const utilHand = 100 / hand_kips;
    const utilRel = Math.abs(r.result.axialUtilizationEuler - utilHand) / utilHand;
    assert.ok(utilRel < 1e-6, `util relative error ${utilRel}`);
    // Under Pcr is not a pass: yielding wasn't checked without area and Fy.
    assert.equal(r.result.passBuckling, null);
    assert.equal(r.result.factorOfSafety, null);
    assert.match(r.result.factorOfSafetyNote, /not a safe load/);
  });

  it('W8x31 at KL 12 ft, Fy 50: matches AISC Table 4-1 (188 kips ASD, 283 LRFD)', () => {
    const s = steelColumnStrength({ lengthFt: 12, momentI: 37.1, area: 9.13, yieldKsi: 50 });
    assert.equal(Math.round(s.allowableKips), 188);
    assert.equal(Math.round(s.designStrengthLrfdKips), 283);
  });

  it('fails a load that Euler alone would pass', () => {
    const shape = { lengthFt: 12, modulusE: 29e6, momentI: 37.1, K: 1, area: 9.13, yieldKsi: 50, loadKips: 300 };
    const r = run('columnBucklingCheck', shape);
    assert.ok(r.result.axialUtilizationEuler < 1);
    assert.equal(r.result.passBuckling, false);
    assert.ok(r.result.factorOfSafety < 1.67);
  });

  it('SI and US inputs give the same steel strength', () => {
    const us = run('columnBucklingCheck', { lengthFt: 12, modulusE: 29e6, momentI: 37.1, area: 9.13, yieldKsi: 50, loadKips: 50 });
    const si = run('columnBucklingCheck', {
      lengthM: 12 * 0.3048, E_Pa: 29e6 * 6894.757293168, I_m4: 37.1 * 0.0254 ** 4,
      A_m2: 9.13 * 0.0254 ** 2, yieldPa: 50 * 6894757.293168, loadKips: 50,
    });
    assert.ok(Math.abs(us.result.factorOfSafety - si.result.factorOfSafety) < 1e-6);
  });

  it('a very slender column uses the elastic AISC equation; bad steel inputs refuse', () => {
    const s = steelColumnStrength({ lengthFt: 40, momentI: 37.1, area: 9.13, yieldKsi: 50 });
    assert.match(s.formula, /E3-3/);
    assert.ok(s.warnings.some((w) => /under 200/.test(w)));
    assert.match(steelColumnStrength({ lengthFt: 12, momentI: 37.1, area: 9.13, yieldKsi: 50, modulusE: 1.6e6 }).error, /for steel/);
    assert.match(steelColumnStrength({ lengthFt: 12, momentI: 37.1, area: 9.13 }).error, /yieldKsi/);
  });

  it('pinned-pinned K=1 SI: relative error < 1e-6 vs π²EI/(KL)²', () => {
    const lengthM = 3.6576; // 12 ft
    const E = 2e11; // Pa (steel)
    const I = 3.447e-5; // m^4 ≈ 82.8 in^4
    const K = 1;
    const hand_N = (Math.PI * Math.PI * E * I) / ((K * lengthM) ** 2);

    const r = run('columnBucklingCheck', {
      lengthM, E_Pa: E, I_m4: I, K, loadN: hand_N * 0.5,
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.label, 'analytical_euler_not_fea_eigenvalue');
    const rel = Math.abs(r.result.Pcr_N - hand_N) / hand_N;
    assert.ok(rel < 1e-6, `SI relative error ${rel} >= 1e-6`);
    assert.ok(Math.abs(r.result.axialUtilizationEuler - 0.5) < 1e-6);
  });

  it('compute-layer columnBuckling matches macro within 1e-6 (imperial)', () => {
    const args = { lengthFt: 12, modulusE: 29e6, momentI: 82.8, kFactor: 1, loadKips: 200 };
    const c = columnBuckling(args);
    const r = run('columnBucklingCheck', { ...args, K: 1 });
    assert.ok(!c.error);
    assert.equal(r.ok, true);
    const rel = Math.abs(r.result.Pcr_kips - c.value) / c.value;
    assert.ok(rel < 1e-6);
  });

  it('fail-closed: non-positive length → ok:false', () => {
    const r = run('columnBucklingCheck', { lengthFt: 0, modulusE: 29e6, momentI: 82.8, K: 1 });
    assert.equal(r.ok, false);
  });

  it('honesty: never claims fea eigenvalue', () => {
    const r = run('columnBucklingCheck', {
      lengthFt: 10, modulusE: 29e6, momentI: 100, K: 1, loadKips: 50,
    });
    assert.equal(r.ok, true);
    assert.ok(r.result.honesty.not.includes('fea_eigenvalue_buckling'));
    assert.match(r.result.honesty.note, /Not an FEA eigenvalue/i);
  });
});
