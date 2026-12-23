// Calc Pad pins: governing value is the WORST check (concept nit was
// PASS eta=0.20 headlined beside FAIL shear eta=1.40 — never again),
// sheet starts blank with no hidden defaults, title block carries the
// not-sealed line, rooms exist.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => ({
    data: {
      ok: true, error: null,
      result: name === 'materialLibrary'
        ? { materials: [{ id: 'steel-a992', label: 'ASTM A992', yield: 345 }], categories: [], count: 1 }
        : name === 'listSimJobs' ? { jobs: [] }
        : name === 'workspace-get' ? { state: null, updatedAt: null }
        : {},
    },
  })),
}));
vi.mock('@/components/engineering/EngineeringPane', () => ({
  EngineeringPane: ({ active }: { active: string }) => <div>pane:{active}</div>,
}));

import { CalcPad, governingCheck } from '@/components/engineering/CalcPad';

describe('governingCheck', () => {
  it('a failing check governs — never PASS headline over FAIL', () => {
    const { governing, pass } = governingCheck([
      { id: 'bending', label: 'Bending', eta: 0.2, detail: '', basis: '' },
      { id: 'shear', label: 'Shear', eta: 1.4, detail: '', basis: '' },
    ]);
    expect(governing?.id).toBe('shear');
    expect(pass).toBe(false);
  });
  it('passes only when every check eta <= 1; empty is not a pass', () => {
    expect(governingCheck([{ id: 'a', label: 'A', eta: 1, detail: '', basis: '' }]).pass).toBe(true);
    expect(governingCheck([])).toEqual({ governing: null, pass: false });
  });
});

describe('CalcPad sheet', () => {
  it('starts blank, no hidden defaults, run disabled until stated', async () => {
    render(<CalcPad />);
    expect(await screen.findByText(/Blank sheet/)).toBeTruthy();
    expect(screen.getByText(/No hidden defaults/)).toBeTruthy();
    expect(screen.getByText(/Not checked or sealed by a licensed engineer/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Run check/ }) as HTMLButtonElement).disabled).toBe(true);
    for (const room of ['Pad', 'Frames', 'Calcs', 'Tolerance', 'Robots', 'BOM']) {
      expect(screen.getByRole('tab', { name: room })).toBeTruthy();
    }
    expect(screen.queryByText(/Simulated|All changes saved|Rev C/)).toBeNull();
  });
});
