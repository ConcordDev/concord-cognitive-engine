import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BuildReportCard } from '@/components/conkay/workshop/BuildReportCard';
import { passGateForReport } from '@/lib/conkay/proving-ground';
import type { BuildReport } from '@/lib/conkay/build-report';

const report = (more: Partial<BuildReport> = {}): BuildReport => ({
  verdict: 'passes_checked', headline: 'all 3 checks pass; 0 not checked', units: {}, parts: [], masses: [],
  checked: [{ pass: true } as BuildReport['checked'][number]], computed: [], gaps: [], questions: [], assumptions: [], sources: [], ...more,
});

describe('what Kay fixed, and what stands in the way', () => {
  it('lists the changes after a repair that worked', () => {
    render(<BuildReportCard report={report({ repair: { found: ['arm fails'], remaining: [], solved: true, stopped: 'fixed', changes: ['arm thickness 6 mm → 10 mm'] } })} />);
    expect(screen.getByTestId('build-repair').textContent).toMatch(/Kay fixed what the solvers found.*6 mm → 10 mm/);
  });
  it('names the blocker and what still fails when it could not be fixed', () => {
    render(<BuildReportCard report={report({ verdict: 'fails', repair: { found: ['x'], remaining: ['arm: 300 MPa over 125 MPa'], solved: false, stopped: 'blocker', changes: [], blocker: 'A 2 mm arm cannot hold 500 kg; it needs 9 mm' } })} />);
    const t = screen.getByTestId('build-repair').textContent;
    expect(t).toMatch(/2 mm arm cannot hold 500 kg/);
    expect(t).toMatch(/300 MPa over 125 MPa/);
  });
});

describe('the solid stress check', () => {
  it('says plainly when it was not run', () => {
    render(<BuildReportCard report={report({ deepCheck: { status: 'not_run', reason: 'CalculiX is not installed on this server' } })} />);
    expect(screen.getByTestId('build-deep-check').textContent).toMatch(/Not run: CalculiX is not installed/);
  });
  it('shows the engine, mesh size, notes and assumptions', () => {
    render(<BuildReportCard report={report({ deepCheck: { status: 'done', engine: 'CalculiX 2.21', assumes: 'parts fully joined', frames: [{ name: 'bracket', elements: 1101, seconds: 1.6, notes: ['tip: arm reaches 400 MPa right at a joint'] }, { name: 'lid', reason: 'flexible joints are not modelled as solids' }] } })} />);
    const t = screen.getByTestId('build-deep-check').textContent;
    for (const s of ['CalculiX 2.21', '1,101 elements in 1.6 s', '400 MPa right at a joint', 'lid: not run, flexible joints', 'Assumes parts fully joined']) expect(t).toContain(s);
  });
});

describe('the stamp', () => {
  it('is not PASS while Kay still needs an answer or parts are loose', () => {
    expect(passGateForReport(report()).verdict).toBe('PASS');
    expect(passGateForReport(report({ questions: [{ ask: '3 what?', blocking: true }] })).stamp).toBe('NOT SETTLED');
    expect(passGateForReport(report({ layout: { loose: [{ ids: ['A'], names: ['a'] }], stacked: [], buried: [] } })).reasons[0]).toMatch(/not attached/);
    expect(passGateForReport(report({ questions: [{ ask: 'colour?', blocking: false }] })).verdict).toBe('PASS');
    expect(passGateForReport(report({ verdict: 'fails', checked: [{ pass: false } as BuildReport['checked'][number]], questions: [{ ask: '?', blocking: true }] })).verdict).toBe('FAIL');
  });
});
