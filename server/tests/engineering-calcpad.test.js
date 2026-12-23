// Calc Pad server pins: calcpad.sheet workspace key round-trips per user;
// unknown keys still refused; beamStudy refuses absurd load rather than
// PASS; column Euler eta > 1 when load exceeds Pcr (governing FAIL source).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import registerEngineeringActions from '../domains/engineering.js';

const ACTIONS = new Map();
const CTX = { actor: { userId: 'calcpad_test' }, userId: 'calcpad_test' };
const run = (name, input = {}, ctx = CTX) =>
  ACTIONS.get(`engineering.${name}`)(ctx, { id: null, data: input, meta: {} }, input);

before(() => { globalThis._concordSTATE = {}; registerEngineeringActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });

describe('calcpad.sheet workspace', () => {
  it('saves and reads back the sheet inputs for the same user only', async () => {
    const state = { project: 'TEST', span: '6000', material: 'steel-a992' };
    const saved = await run('workspace-save', { key: 'calcpad.sheet', state });
    assert.equal(saved.ok, true);
    const got = await run('workspace-get', { key: 'calcpad.sheet' });
    assert.deepEqual(got.result.state, state);
    const other = await run('workspace-get', { key: 'calcpad.sheet' }, { actor: { userId: 'someone_else' }, userId: 'someone_else' });
    assert.equal(other.result.state, null);
  });
  it('unknown workspace keys are still refused', async () => {
    const r = await run('workspace-save', { key: 'calcpad.evil', state: {} });
    assert.equal(r.ok, false);
  });
});

describe('governing FAIL sources are real', () => {
  it('beamStudy refuses an absurd load instead of reporting PASS', async () => {
    const r = await run('beamStudy', { dims: { length: 6000, height: 300, flangeWidth: 150, flangeThickness: 10.7, webThickness: 7.1 }, loadN: 1e13, support: 'simply-supported', material: 'steel-a992' });
    assert.equal(r.ok, false);
  });
  it('column eta exceeds 1 when axial load exceeds Euler Pcr', async () => {
    const r = await run('columnBucklingCheck', { lengthM: 6, E_Pa: 200e9, I_m4: 8.356e-5, A_m2: 5.38e-3, yieldPa: 345e6, loadN: 50e6, K: 1 });
    assert.equal(r.ok, true);
    assert.ok(r.result.axialUtilizationEuler > 1);
    assert.equal(r.result.passBuckling, false);
  });
  it('beamStudy returns utilization + hand-check agreement the sheet renders', async () => {
    const r = await run('beamStudy', { dims: { length: 6000, height: 300, flangeWidth: 150, flangeThickness: 10.7, webThickness: 7.1 }, loadN: 50000, support: 'simply-supported', material: 'steel-a992' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Number.isFinite(r.result.utilization));
    assert.ok(Number.isFinite(r.result.maxStressMPa));
    assert.equal(typeof r.result.handCheck.agrees, 'boolean');
    assert.ok(r.result.section.IxMm4 > 0);
  });
});
