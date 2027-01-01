/**
 * DIY — The Workbench Drawer frontend pins (approved 2026-12-22).
 * Rooms once; progress from confirmed ticks (2/6 = 33%); materials
 * have/need + source tags; step safety attached; Trades/Calendar
 * honesty; no retailer buy links, no safety score.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import { DiyWorkbench } from '@/components/diy/DiyWorkbench';

const project = {
  id: 'p1', name: 'Fix the garden gate', category: 'Outdoor', difficulty: 'beginner',
  estimatedHours: 2, status: 'in_progress', progressPct: 33, completeSteps: 2, stepCount: 6,
  bomLineCount: 2, bomOwnedCount: 1, materialsCost: 11, toBuyCost: 3, published: false,
  steps: [
    { id: 's1', order: 1, title: 'Check the gate', text: 'Look it over', complete: true, estimatedMinutes: 10, tools: [], safetyNote: '' },
    { id: 's2', order: 2, title: 'Tighten the hinges', text: 'Screwdriver', complete: true, estimatedMinutes: 15, tools: ['screwdriver'], safetyNote: '' },
    { id: 's3', order: 3, title: 'Sand the rough edges', text: 'Sand with the grain', complete: false, estimatedMinutes: 20, tools: ['sander', 'dust mask'], safetyNote: 'Wear a dust mask — sanding creates fine dust.' },
    { id: 's4', order: 4, title: 'Fill small gaps', text: 'Filler', complete: false, estimatedMinutes: 10, tools: [], safetyNote: '' },
    { id: 's5', order: 5, title: 'Paint or stain', text: 'Two coats', complete: false, estimatedMinutes: 30, tools: [], safetyNote: '' },
    { id: 's6', order: 6, title: 'Put it back up', text: 'Rehang', complete: false, estimatedMinutes: 15, tools: [], safetyNote: '' },
  ],
  bom: [
    { id: 'b1', item: 'Wood filler', quantity: 1, unit: 'tub', unitPrice: 8, supplier: 'Already at home', owned: true },
    { id: 'b2', item: 'Sandpaper 120 grit', quantity: 2, unit: 'sheet', unitPrice: 1.5, supplier: 'Marketplace', owned: false },
  ],
  measurements: [{ id: 'm1', label: 'Gate width', value: 92, unit: 'cm', source: 'tape measure', recordedAt: '2026-12-24T00:00:00Z' }],
  cutList: null, tradesJob: null,
};
const ok = (result: any, note?: string) => Promise.resolve({ data: { ok: true, result: { ok: true, result, note } } });

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((spec: any) => {
    const name = spec.action;
    switch (name) {
      case 'drawer-board': return ok({
        projects: [project], catalog: [], settings: { currency: '', ownedTools: ['drill'] },
        aggregate: { projects: 1, inProgress: 1, planning: 0, completed: 0, stepsDone: 2, stepsTotal: 6, materialsHave: 1, materialsNeed: 1 },
      });
      case 'safetyCheck': return ok({ riskLevel: 'moderate', requiredPPE: ['safety glasses', 'dust mask'], hazards: ['sander: Flying debris'], precautions: ['Secure workpiece with clamps'], firstAid: ['Keep first aid kit accessible'] });
      default: return ok({});
    }
  });
});

describe('DIY Workbench Drawer', () => {
  it('rooms once, tray progress 2 of 6 = 33%, have/need counts', async () => {
    render(<DiyWorkbench />);
    expect(await screen.findByText('Fix the garden gate')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Workshop' })).toBeTruthy();
    expect(screen.getByText(/tick steps as you finish them/)).toBeTruthy();
    for (const label of ['Projects', 'Steps', 'Materials', 'Safety', 'Done']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.getByText(/2 of 6 steps done · 33%/)).toBeTruthy();
    expect(screen.queryByText(/50%/)).toBeNull();
    expect(screen.getByText(/Materials: 1 have · 1 need/)).toBeTruthy();
  });

  it('paints its own workshop background, so it reads inside any page', async () => {
    const { container } = render(<DiyWorkbench />);
    await waitFor(() => expect(container.querySelector('.dw-root')).not.toBeNull());
    const root = container.querySelector('.dw-root');
    expect(root?.className).toMatch(/bg-\[color:var\(--dw-paper\)\]/);
    expect(root?.className).toMatch(/text-\[color:var\(--dw-ink\)\]/);
  });

  it('step runner: you-are-here, safety on its step, tools chips, measurement stated', async () => {
    render(<DiyWorkbench />);
    await screen.findByText('Fix the garden gate');
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    expect(await screen.findByText('You are here')).toBeTruthy();
    expect(screen.getByText(/Step 3 of 6 · 2 ticked so far/)).toBeTruthy();
    expect(screen.getAllByText(/Wear a dust mask/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Done — next step/ })).toBeTruthy();
    expect(screen.getByText(/92 cm/)).toBeTruthy();
    expect(screen.getByText(/tape measure/)).toBeTruthy();
    expect(screen.getByText(/Too big for DIY\?/)).toBeTruthy();
    expect(screen.getByText(/No tradesperson is contacted/)).toBeTruthy();
  });

  it('materials have/need with source tags, no buy links; safety has no score', async () => {
    render(<DiyWorkbench />);
    await screen.findByText('Fix the garden gate');
    fireEvent.click(screen.getByRole('button', { name: 'Materials' }));
    expect(await screen.findByText('Wood filler')).toBeTruthy();
    expect(screen.getAllByText('Have').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Need').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Concord sells nothing here/)).toBeTruthy();
    expect(screen.queryByText(/Home Depot|Lowe|Amazon/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Safety' }));
    expect(await screen.findByText(/not a safety certification/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run safety check' }));
    expect(await screen.findByText(/Matched hazard level: moderate/)).toBeTruthy();
    expect(screen.getByText(/No score is shown/)).toBeTruthy();
  });

  it('every call is an inlineError spec (refusals in words, no raw toast)', async () => {
    render(<DiyWorkbench />);
    await screen.findByText('Fix the garden gate');
    fireEvent.click(screen.getByRole('button', { name: 'Safety' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Run safety check' }));
    await screen.findByText(/Matched hazard level/);
    expect(lensRun.mock.calls.length).toBeGreaterThan(0);
    for (const [spec] of lensRun.mock.calls) {
      expect(spec).toMatchObject({ domain: 'diy', inlineError: true });
      expect(typeof spec.action).toBe('string');
    }
  });
});

describe('drawer removals ask first', () => {
  it('removing a material asks inline; Keep cancels; Remove removes', async () => {
    render(<DiyWorkbench />);
    await screen.findByText('Fix the garden gate');
    fireEvent.click(screen.getByRole('button', { name: 'Materials' }));
    const row = (await screen.findByText('Wood filler')).closest('div') as HTMLElement;
    const removes = () => lensRun.mock.calls.filter(([s]: any[]) => s?.action === 'bom-delete').length;
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    expect(removes()).toBe(0);
    const ask = screen.getByRole('alertdialog', { name: 'Remove Wood filler?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await vi.waitFor(() => expect(removes()).toBe(1));
  });
});
