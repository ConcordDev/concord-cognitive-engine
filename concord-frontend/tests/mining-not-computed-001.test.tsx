/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for mining-001 (Pair 3, Review 5 filing, three legs): the Mine
// workbench treated NOT_COMPUTED envelopes as computed results —
// ore grade rendered "undefined%", resource "$0" with a "$undefined"
// confirmation, because the panel never sent the inputs the macros
// require (cut-off grade; density/recovery/metal price) and never
// honoured the refusal; and the safety tile printed TRIR while LTIR
// appeared nowhere but the button caption. The panel now asks for
// the required inputs, passes them, surfaces NOT_COMPUTED messages
// as the refusal they are, and renders LTIR beside TRIR.
//
// Run: ./node_modules/.bin/vitest run tests/mining-not-computed-001.test.tsx

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const NC_MSG = 'Ore grade analysis needs numeric sample grades and an explicit cut-off grade.';
const runDomain = vi.fn(async (_domain: string, action: string, opts: { input: Record<string, unknown> }) => {
  const input = opts.input || {};
  if (action === 'oreGradeCalc') {
    if (typeof input.cutoffGrade !== 'number' || Number.isNaN(input.cutoffGrade)) {
      return { data: { ok: true, result: { status: 'NOT_COMPUTED', missingInputs: ['cutoffGrade'], message: NC_MSG } } };
    }
    return { data: { ok: true, result: { samples: 2, avgGrade: 3, classification: 'high-grade', economicPercent: 100 } } };
  }
  if (action === 'resourceEstimate') {
    return { data: { ok: true, result: { totalTonnage: 1000, grossValue: 12345, category: 'small-deposit' } } };
  }
  if (action === 'safetyMetrics') {
    return { data: { ok: true, result: { trir: 4, ltir: 2, safetyRating: null } } };
  }
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...(a as [string, string, { input: Record<string, unknown> }])) } },
  api: { post: vi.fn(async () => ({ data: {} })), delete: vi.fn(async () => ({ data: {} })) },
}));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: vi.fn(async (fn: () => Promise<unknown>) => fn()) }),
  RecallSlot: () => null,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import { MiningActionPanel } from '@/components/mining/MiningActionPanel';

beforeEach(() => { runDomain.mockClear(); });

describe('mining-001 — the workbench honours NOT_COMPUTED and asks for its inputs', () => {
  it('grade: without a cut-off the refusal message shows, never an undefined% tile', async () => {
    render(<MiningActionPanel />);
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'S1 3.0\nS2 3.0' } });
    fireEvent.click(screen.getByRole('button', { name: /ore grade/i }));
    expect(await screen.findByText(NC_MSG)).toBeInTheDocument();
    expect(screen.queryByText(/undefined%/)).not.toBeInTheDocument();
  });

  it('grade: with a cut-off entered, it rides the call and the tile computes', async () => {
    render(<MiningActionPanel />);
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'S1 3.0\nS2 3.0' } });
    fireEvent.change(screen.getByLabelText('Cut-off grade percent'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: /ore grade/i }));
    expect(await screen.findByText('3%')).toBeInTheDocument();
    const call = runDomain.mock.calls.find(c => c[1] === 'oreGradeCalc');
    expect((call![2] as { input: { cutoffGrade: number } }).input.cutoffGrade).toBe(0.5);
  });

  it('resource: density, recovery and price ride the call; the value tile is real', async () => {
    render(<MiningActionPanel />);
    fireEvent.change(screen.getByPlaceholderText('Volume m³'), { target: { value: '1000' } });
    fireEvent.change(screen.getByPlaceholderText('Avg grade %'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Density tonnes per cubic metre'), { target: { value: '2.7' } });
    fireEvent.change(screen.getByLabelText('Recovery percent'), { target: { value: '85' } });
    fireEvent.change(screen.getByLabelText('Metal price dollars per tonne'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: /resource/i }));
    expect(await screen.findByText('$12,345')).toBeInTheDocument();
    const call = runDomain.mock.calls.find(c => c[1] === 'resourceEstimate');
    const input = (call![2] as { input: Record<string, number> }).input;
    expect(input.densityTonM3).toBe(2.7);
    expect(input.recoveryPercent).toBe(85);
    expect(input.metalPricePerTon).toBe(5000);
  });

  it('safety: the tile renders LTIR beside TRIR', async () => {
    render(<MiningActionPanel />);
    fireEvent.change(screen.getByPlaceholderText('Hours worked'), { target: { value: '100000' } });
    fireEvent.change(screen.getByPlaceholderText('Incidents'), { target: { value: '2' } });
    fireEvent.change(screen.getByPlaceholderText('LTI'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /^Safety safetyMetrics/ }));
    expect(await screen.findByText('TRIR 4')).toBeInTheDocument();
    expect(screen.getByText(/LTIR 2/)).toBeInTheDocument();
  });
});
