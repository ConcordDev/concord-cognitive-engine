import { describe, it, expect } from 'vitest';
import {
  appendRun, bareNumberNeedsUnit, massCheck, normalizeMaterialName, passGate, passGateForReport, scaleCheck,
} from '@/lib/conkay/proving-ground';
import { parseWorkspaceCommand, type BeamDims } from '@/lib/conkay/workspace-commands';

const DIMS: BeamDims = { length: 3000, height: 200, flangeWidth: 100, flangeThickness: 10, webThickness: 6 };

describe('scale sanity (audit: 200 mm plate built 200000 mm, PASS printed)', () => {
  it('flags 1000x geometry as mismatch with the discrepancy named', () => {
    const r = scaleCheck([200, 100, 6], [200000, 100000, 6]);
    expect(r.ok).toBe(false);
    expect(r.notes.join(' ')).toMatch(/200000 mm where the spec said 200 mm/);
  });
  it('passes matching geometry', () => {
    expect(scaleCheck([200, 100, 10], [200, 100, 10]).ok).toBe(true);
  });
  it('flags impossible mass for the stated box (942 t plate)', () => {
    expect(massCheck(942000, [200, 100, 6]).ok).toBe(false);
    expect(massCheck(1.545, [200, 100, 10]).ok).toBe(true);
  });
});

describe('PASS gating (audit: 100 mm frame member vs 10 mm part, 763 kPa PASS)', () => {
  it('geometry mismatch stamps MISMATCH, never PASS', () => {
    const g = passGate({ verdict: 'passes_checked', checkedCount: 3, failingCount: 0, notCheckedCount: 2, geometry: { checkerMm: 100, partMm: 10, label: 'member length' } });
    expect(g.verdict).toBe('MISMATCH');
    expect(g.reasons.join(' ')).toMatch(/100 mm, but the part is 10 mm/);
  });
  it('recompute disagreement stamps MISMATCH', () => {
    expect(passGate({ verdict: 'passes_checked', checkedCount: 1, failingCount: 0, notCheckedCount: 0, recomputeAgrees: false }).verdict).toBe('MISMATCH');
  });
  it('clean checked pass stamps PASS and names not-checked count', () => {
    const g = passGate({ verdict: 'passes_checked', checkedCount: 3, failingCount: 0, notCheckedCount: 2, recomputeAgrees: true });
    expect(g.verdict).toBe('PASS');
    expect(g.reasons.join(' ')).toMatch(/2 items not checked/);
  });
  it('no checks is NOT_CHECKED, failures are FAIL', () => {
    expect(passGate({ verdict: 'unchecked', checkedCount: 0, failingCount: 0, notCheckedCount: 1 }).verdict).toBe('NOT_CHECKED');
    expect(passGate({ verdict: 'fails', checkedCount: 2, failingCount: 1, notCheckedCount: 0 }).verdict).toBe('FAIL');
  });
});

describe('material aliases (audit: unknown material ASTM A36 Structural Steel)', () => {
  it('resolves caller spellings to library ids', () => {
    expect(normalizeMaterialName('ASTM A36 Structural Steel')).toBe('steel-a36');
    expect(normalizeMaterialName('A36')).toBe('steel-a36');
    expect(normalizeMaterialName('steel-A36')).toBe('steel-a36');
    expect(normalizeMaterialName('Concrete (30 MPa)'.replace(/[()]/g, ''))).toBe('concrete-30mpa');
  });
});

describe('bare numbers (audit: span 3 -> L=3 mm, PASS SF 1678)', () => {
  it('bare value moving a dimension 10x+ needs a unit', () => {
    expect(bareNumberNeedsUnit(3, 3000)).toBe(true);
    expect(bareNumberNeedsUnit(8, 9)).toBe(false);
  });
  it('chat parser refuses the bare span and asks the unit, applying nothing', () => {
    const c = parseWorkspaceCommand('set the span to 3 and load to 5', DIMS);
    expect(c).not.toBeNull();
    expect(c!.dims.length).toBeUndefined();
    expect(c!.changes).toEqual([]);
    expect(c!.unitClarification).toMatch(/what — mm, m, or in/);
  });
  it('unit-carrying span still applies', () => {
    const c = parseWorkspaceCommand('set the span to 3 m', DIMS);
    expect(c!.dims.length).toBe(3000);
    expect(c!.unitClarification).toBeUndefined();
  });
  it('symbol assignment stays field-like in the study unit', () => {
    expect(parseWorkspaceCommand('t_w = 8', DIMS)!.dims).toEqual({ webThickness: 8 });
  });
});

describe('run history', () => {
  it('numbers runs and keeps FAIL/MISMATCH/PASS as record', () => {
    let runs = appendRun([], 'FAIL', 'bracket', '218 MPa');
    runs = appendRun(runs, 'MISMATCH', 'bracket', 'checker 100 mm vs part 10 mm');
    runs = appendRun(runs, 'PASS', 'bracket', '142 MPa');
    expect(runs.map((r) => [r.n, r.verdict])).toEqual([[1, 'FAIL'], [2, 'MISMATCH'], [3, 'PASS']]);
  });
});

describe('server gate wiring (report.gate reaches the stamp)', () => {
  const checked = [{ pass: true }, { pass: true }];
  it('passGate with scaleNotes stamps MISMATCH, never PASS', () => {
    const g = passGate({ verdict: 'passes_checked', checkedCount: 2, failingCount: 0, notCheckedCount: 0, scaleNotes: ['plate: length: built 200000 mm where the spec said 200 mm (1000× scale)'] });
    expect(g.verdict).toBe('MISMATCH');
    expect(g.stamp).toBe('MISMATCH');
    expect(g.reasons.join(' ')).toMatch(/200000 mm where the spec said 200 mm/);
  });
  it('server mismatch verdict stamps MISMATCH even without detail riding along', () => {
    expect(passGate({ verdict: 'mismatch', checkedCount: 2, failingCount: 0, notCheckedCount: 0 }).verdict).toBe('MISMATCH');
  });
  it('passGateForReport passes gate scaleNotes, geometry and recompute through', () => {
    const scale = passGateForReport({ verdict: 'mismatch', checked, gaps: [], gate: { verdict: 'mismatch', scaleNotes: ['plate: built 200000 mm where the spec said 200 mm'], geometry: null, recomputeAgrees: null } });
    expect(scale.verdict).toBe('MISMATCH');
    expect(scale.reasons.join(' ')).toMatch(/200000 mm/);
    const geom = passGateForReport({ verdict: 'mismatch', checked, gaps: [{}], gate: { verdict: 'mismatch', scaleNotes: [], geometry: { checkerMm: 100, partMm: 10, label: 'member M1 length' }, recomputeAgrees: null } });
    expect(geom.verdict).toBe('MISMATCH');
    expect(geom.reasons.join(' ')).toMatch(/100 mm, but the part is 10 mm/);
    const recompute = passGateForReport({ verdict: 'passes_checked', checked, gaps: [], gate: { verdict: 'ok', scaleNotes: [], geometry: null, recomputeAgrees: false } });
    expect(recompute.verdict).toBe('MISMATCH');
  });
  it('clean gated report and pre-gate report still stamp PASS', () => {
    expect(passGateForReport({ verdict: 'passes_checked', checked, gaps: [], gate: { verdict: 'ok', scaleNotes: [], geometry: null, recomputeAgrees: null } }).verdict).toBe('PASS');
    expect(passGateForReport({ verdict: 'passes_checked', checked, gaps: [] }).verdict).toBe('PASS');
  });
});
