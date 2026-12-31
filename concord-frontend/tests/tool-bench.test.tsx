import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', async (orig) => ({ ...(await orig<object>()), lensRun: (...a: unknown[]) => lensRun(...a) }));

import { ToolBench } from '@/components/tool-bench/ToolBench';
import { BudgetForecast } from '@/components/council/BudgetForecast';

const COMPONENTS = path.resolve(__dirname, '../components');

describe('ToolBench', () => {
  const tools = [
    { id: 'a', name: 'Sky chart', about: 'See what is up.', render: () => <p>chart open</p> },
    { id: 'b', name: 'Template', about: 'Start a page.', render: (close: () => void) => <button type="button" onClick={close}>Done</button> },
  ];

  it('lists each tool with what it does, opens one, and brings focus back to its card', () => {
    render(<ToolBench title="Instruments" intro="Extra tools." tools={tools} />);
    expect(screen.getByText('See what is up.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Sky chart/ }));
    expect(screen.getByText('chart open')).toBeTruthy();
    const back = screen.getByRole('button', { name: /Instruments/ });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Sky chart/ }));
  });

  it('lets a tool open another one', () => {
    const linked = [...tools, { id: 'c', name: 'Summary', about: 'Totals.', render: (_c: () => void, open: (id: string) => void) => <button type="button" onClick={() => open('a')}>See chart</button> }];
    render(<ToolBench title="Office" intro="x" tools={linked} />);
    fireEvent.click(screen.getByRole('button', { name: /Summary/ }));
    fireEvent.click(screen.getByRole('button', { name: 'See chart' }));
    expect(screen.getByText('chart open')).toBeTruthy();
  });

  it('lets a tool close itself', () => {
    render(<ToolBench title="Library" intro="x" tools={tools} />);
    fireEvent.click(screen.getByRole('button', { name: /Template/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Sky chart/ })).toBeTruthy();
  });
});

// Every app's tool room: the files its tools open must exist and export what
// the room asks for, and each room must be mounted by the app it belongs to.
const rooms = readdirSync(COMPONENTS, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) =>
  readdirSync(path.join(COMPONENTS, d.name)).filter((f) => /Tools\.tsx$/.test(f)
    && readFileSync(path.join(COMPONENTS, d.name, f), 'utf8').includes('tool-bench/ToolBench'))
    .map((f) => ({ dir: d.name, file: f, name: f.replace('.tsx', '') })));
const load = import.meta.glob('../components/*/*Tools.tsx') as Record<string, () => Promise<Record<string, React.ComponentType<Record<string, unknown>>>>>;

describe('restored tool rooms', () => {
  beforeEach(() => { lensRun.mockReset(); lensRun.mockResolvedValue({ data: { ok: true, result: {} } }); });

  it('covers every redesigned app that kept tools', () => { expect(rooms).toHaveLength(26); });

  it.each(rooms)('$name is mounted, themed and opens real files', async ({ dir, file, name }) => {
    const src = readFileSync(path.join(COMPONENTS, dir, file), 'utf8');
    for (const [, spec, exp] of src.matchAll(/import\('([^']+)'\)(?:\.then\(\(m\) => m\.(\w+)\))?/g)) {
      const p = spec.startsWith('./') ? path.join(COMPONENTS, dir, spec.slice(2)) : path.join(COMPONENTS, spec.replace('@/components/', ''));
      const t = readFileSync(`${p}.tsx`, 'utf8');
      expect(t, spec).toMatch(exp ? new RegExp(`export (function|const) ${exp}\\b`) : /export default/);
    }
    const siblings = readdirSync(path.join(COMPONENTS, dir));
    expect(siblings.some((f) => f.endsWith('.tsx') && !f.includes('.test.') && readFileSync(path.join(COMPONENTS, dir, f), 'utf8').includes(`<${name}`))).toBe(true);
    expect(siblings.some((f) => f.endsWith('.css') && readFileSync(path.join(COMPONENTS, dir, f), 'utf8').includes('.tool-bench {'))).toBe(true);

    const Room = (await load[`../components/${dir}/${file}`]())[name];
    render(<Room agents={[]} gameId="g1" pageId="" boardId="b1" onChange={() => {}} onOpenPage={() => {}} />);
    const cards = within(screen.getByRole('list')).getAllByRole('button');
    for (const label of cards.map((c) => c.getAttribute('data-tool')!)) {
      const card = document.querySelector<HTMLButtonElement>(`[data-tool="${label}"]`)!;
      fireEvent.click(card);
      expect(document.querySelector('.tool-bench-body')).toBeTruthy();
      fireEvent.click(document.querySelector<HTMLButtonElement>('.tool-bench-back')!);
    }
  });
});

describe('BudgetForecast', () => {
  beforeEach(() => { lensRun.mockReset(); });
  const board = (over: (name: string, input: unknown) => unknown) => lensRun.mockImplementation(async (_d: string, name: string, input: unknown) => ({
    data: name === 'proposal-list' ? { ok: true, result: { proposals: [{ id: 'p1', title: 'New roof' }] } } : over(name, input),
  }));

  it('sends numbers, turns percent into a fraction, and shows the server range', async () => {
    board(() => ({ ok: true, result: { simulation: { projected: 1020, totalBudgeted: 1000, range: { low: 800, high: 1200 }, confidence: 0.8, risks: ['high_cost_overrun_risk'], itemBreakdown: [{ name: 'Tiles', budgeted: 1000, low: 800, high: 1200, expected: 1020, variance: 0.2, varianceAssumed: false }] } } }));
    render(<BudgetForecast />);
    fireEvent.change(await screen.findByLabelText('Line 1 name'), { target: { value: 'Tiles' } });
    fireEvent.change(screen.getByLabelText('Line 1 amount'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Line 1 uncertainty percent'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forecast the cost' }));
    await screen.findByText('Likely 1,020');
    expect(lensRun).toHaveBeenLastCalledWith('council', 'budget-simulate', { id: 'p1', budget: { items: [{ name: 'Tiles', amount: 1000, variance: 0.2 }] } });
    expect(screen.getByText(/more than 20% over budget/)).toBeTruthy();
  });

  it('refuses an amount in words without calling the server, and shows a server refusal', async () => {
    board(() => ({ ok: false, error: 'forbidden', message: 'Only the proposal author can run this.' }));
    render(<BudgetForecast />);
    fireEvent.change(await screen.findByLabelText('Line 1 name'), { target: { value: 'Tiles' } });
    fireEvent.change(screen.getByLabelText('Line 1 amount'), { target: { value: 'lots' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forecast the cost' }));
    expect(screen.getByRole('alert').textContent).toMatch(/amount of 0 or more/);
    expect(lensRun).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Line 1 amount'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Forecast the cost' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Only the proposal author/));
  });
});
