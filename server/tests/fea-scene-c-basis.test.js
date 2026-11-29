// server/tests/fea-scene-c-basis.test.js
//
// CK-CR-02 (FIX-engineering-010 residual): the solver's stress rows carry
// the extreme-fiber basis (cIn + cBasis) since d82bdc07e8, but the
// engineering.feaScene member echo dropped both fields, so the receipt a
// renderer/user actually sees could not show what c its bending stress
// used — the 010 failure mode (a stress number whose basis is invisible)
// in miniature. The echo now carries cIn + cBasis verbatim from the
// solver's stress row.
//
// The validation case is cited: AISC Steel Construction Manual, W8x31
// published properties — A = 9.13 in², d = 8.00 in, Ix = 110 in⁴
// (Sx = Ix/(d/2) = 27.5 in³, matching the manual's Sx). Cantilever
// L = 120 in, tip load P = 10,000 lb: root moment M = P·L = 1.2e6 lb-in,
// sigma = M·(d/2)/Ix = M/Sx = 43,636 psi, tip deflection
// PL^3/(3EIx) = 1.806 in at E = 29e6 psi. Expected values are these
// closed forms, not solver output.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import registerEngineeringActions from '../domains/engineering.js';
import { runFEA } from '../lib/simulation/fea-solver.js';

const ACTIONS = new Map();
function register(domain, name, fn) {
  ACTIONS.set(`${domain}.${name}`, fn);
}
function run(action, input = {}, ctx = CTX) {
  const fn = ACTIONS.get(`engineering.${action}`);
  if (!fn) throw new Error(`engineering.${action} not registered`);
  return fn(ctx, { id: null, data: input, meta: {} }, input);
}
const CTX = { actor: { userId: 'cr02_pin' }, userId: 'cr02_pin' };

before(() => {
  globalThis._concordSTATE = {};
  registerEngineeringActions(register);
});

// ── Cited validation case: W8x31 cantilever ────────────────────────────────
const W8 = { A: 9.13, d: 8.00, Ix: 110 }; // AISC manual, W8x31
const L = 120, P = 10000, E = 29e6;
const M_ROOT = P * L;                       // 1.2e6 lb-in
const SIGMA = (M_ROOT * (W8.d / 2)) / W8.Ix; // 43,636 psi = M/Sx
const DEFL = (P * L ** 3) / (3 * E * W8.Ix); // 1.806 in

const W8_MODEL = {
  nodes: [
    { id: 'A', x: 0, y: 0, z: 0 },
    { id: 'B', x: L, y: 0, z: 0 },
  ],
  members: [
    { id: 'm1', nodeI: 'A', nodeJ: 'B', area: W8.A, momentI: W8.Ix, elasticModulus: E, depthIn: W8.d },
  ],
  supports: [{ nodeId: 'A', type: 'fixed', fixedDOF: ['x', 'y', 'z', 'rx', 'ry', 'rz'] }],
  loads: [{ nodeId: 'B', Fy: -P }],
};

describe('CK-CR-02 — feaScene echo carries the extreme-fiber basis', () => {
  it('validation case end-to-end (runFEA): W8x31 cantilever matches the closed forms', () => {
    const r = runFEA(W8_MODEL);
    assert.equal(r.ok, true);
    const s = r.stresses[0];
    assert.equal(s.cIn, W8.d / 2);
    assert.equal(s.cBasis, 'member depth');
    assert.ok(Math.abs(s.bendingStress - SIGMA) / SIGMA < 0.01,
      `bending stress ${s.bendingStress} vs closed form ${SIGMA}`);
    const tip = r.displacements.find((d) => d.nodeId === 'B');
    assert.ok(Math.abs(Math.abs(tip.dy) - DEFL) / DEFL < 0.01,
      `tip deflection ${tip.dy} vs closed form ${DEFL}`);
    // Honest discrimination: 43.6 ksi against the 21.6 ksi ASD default
    // allowable is overstressed — the receipt must say so.
    assert.equal(r.utilization[0].pass, false);
  });

  it('feaScene echo: the W8 member surfaces cIn + cBasis verbatim, stress unreshaped', () => {
    const res = run('feaScene', { model: W8_MODEL });
    assert.equal(res.ok, true);
    const member = res.result.members[0];
    assert.equal(member.cIn, W8.d / 2, `echo cIn: got ${member.cIn}`);
    assert.equal(member.cBasis, 'member depth', `echo cBasis: got ${member.cBasis}`);
    assert.ok(Math.abs(member.bendingStress - SIGMA) / SIGMA < 0.01,
      `echo bending stress ${member.bendingStress} vs closed form ${SIGMA}`);
    assert.equal(member.pass, false);
  });

  it('feaScene echo: without depthIn the identity basis is surfaced, not hidden', () => {
    const model = {
      ...W8_MODEL,
      members: [{ ...W8_MODEL.members[0], depthIn: undefined }],
    };
    const res = run('feaScene', { model });
    assert.equal(res.ok, true);
    const member = res.result.members[0];
    const cIdentity = Math.sqrt(3 * W8.Ix / W8.A);
    assert.ok(Math.abs(member.cIn - cIdentity) < 1e-9, `echo cIn: got ${member.cIn}, expected ${cIdentity}`);
    assert.equal(member.cBasis, 'rectangular identity from A and I');
    const expected = (M_ROOT * cIdentity) / W8.Ix;
    assert.ok(Math.abs(member.bendingStress - expected) / expected < 0.01,
      `echo bending stress ${member.bendingStress} vs identity closed form ${expected}`);
  });
});
