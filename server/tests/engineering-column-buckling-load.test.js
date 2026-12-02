// FIX-engineering-003 (remainder) pin — the structural calc panel's own
// path: structuralCheck → compute columnBuckling. GB-1539 refused a
// negative axial load in the columnBucklingCheck domain action, but the
// panel never calls that action; through columnBuckling a negative load
// still returned success with a silently-null factor of safety, and a
// blank load (the panel coerces blank to 0) did the same. The refusal
// and the not-computed note now live in the compute function itself.
//
// The geometry is the ticket's own: panel defaults E = 29,000,000 psi,
// I = 82.8 in^4, L = 12 ft, K = 1 → Pcr = 1,142.886 kips (the exact
// figure in the ticket's "actual" text).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { columnBuckling } from '../lib/compute/engineering-compute.js';

const GEOM = { lengthFt: 12, modulusE: 29_000_000, momentI: 82.8, kFactor: 1 };
const PCR_KIPS = 1142.886;

describe('FIX-engineering-003 — columnBuckling axial-load honesty', () => {
  it('refuses a negative axial load, naming the field and the bound', () => {
    const r = columnBuckling({ ...GEOM, loadKips: -1 });
    assert.ok(r.error, 'negative load must be an error, not a result');
    assert.match(r.error, /loadKips must not be negative \(got -1\)/);
    assert.equal(r.value, undefined);
  });

  it('blank/absent load still returns Pcr, with the null FoS explained', () => {
    const r = columnBuckling({ ...GEOM });
    assert.equal(r.error, undefined);
    assert.ok(Math.abs(r.value - PCR_KIPS) < 0.01, `Pcr ${r.value} ≈ ${PCR_KIPS}`);
    assert.equal(r.factorOfSafety, null);
    assert.ok(
      (r.warnings || []).some((w) => /factor of safety not computed/.test(w)),
      'the null factor of safety must carry a message',
    );
  });

  it('zero load (a blank panel field) gets the same explanation', () => {
    const r = columnBuckling({ ...GEOM, loadKips: 0 });
    assert.equal(r.error, undefined);
    assert.equal(r.factorOfSafety, null);
    assert.ok((r.warnings || []).some((w) => /factor of safety not computed/.test(w)));
  });

  it('a positive load computes the FoS with no not-computed warning', () => {
    const r = columnBuckling({ ...GEOM, loadKips: 50 });
    assert.equal(r.error, undefined);
    assert.ok(Math.abs(r.factorOfSafety - PCR_KIPS / 50) < 0.001);
    assert.ok(!(r.warnings || []).some((w) => /not computed/.test(w)));
  });
});
