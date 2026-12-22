/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 5 (dossier B1): the BOM editor is a table that saves,
// versions, shows the server's roll-up and refusals; no JSON box.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Body = { action: string; input: Record<string, unknown> };
let stored: Array<{ version: number; lines: Array<Record<string, unknown>>; note: string }> = [];
const post = vi.fn(async (_u: string, b: Body) => {
  const wrap = (result: unknown) => ({ data: { ok: true, result } });
  const summary = () => ({ id: 'b1', product: 'STOOL', name: 'STOOL', currentVersion: stored.length, versionCount: stored.length, unitCost: 12.5, problem: null });
  const costingFor = (v: number) => ({ version: v, unitCost: 12.5, missingCost: [], lines: stored[v - 1].lines.map(l => ({ component: String(l.component), quantityWithScrap: Number(l.quantity), unitCost: 12.5, costSource: 'typed', lineCost: 12.5, subAssembly: false })) });
  if (b.action === 'bom-list') return wrap({ boms: stored.length ? [summary()] : [] });
  if (b.action === 'bom-save') {
    const lines = b.input.lines as Array<Record<string, unknown>>;
    if (lines.some(l => !String(l.component).trim())) return { data: { ok: false, error: 'Line 1: component is required' } };
    stored.push({ version: stored.length + 1, lines, note: String(b.input.note || '') });
    return wrap({ bom: summary(), costing: costingFor(stored.length) });
  }
  if (b.action === 'bom-get') {
    const v = Number(b.input.version) || stored.length;
    return wrap({ bom: summary(), versions: stored.map(s => ({ version: s.version, createdAt: '', note: s.note, lineCount: s.lines.length })), costing: costingFor(v), lines: stored[v - 1].lines.map(l => ({ component: l.component, quantity: Number(l.quantity), unit: 'ea', scrapPct: Number(l.scrapPct), unitCost: l.unitCost === '' ? null : Number(l.unitCost) })) });
  }
  throw new Error('unexpected ' + b.action);
});
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: [string, Body]) => post(...a) } }));

import { BomEditor } from '@/components/manufacturing/BomEditor';

beforeEach(() => { stored = []; post.mockClear(); });

describe('BOM editor', () => {
  it('saves a table, shows the roll-up, margin, and keeps old versions readable', async () => {
    render(<BomEditor />);
    expect(await screen.findByText(/No BOMs yet/)).toBeInTheDocument();
    expect(screen.queryByText(/JSON/)).toBeNull();

    // A blank component is refused by the server and shown, not swallowed.
    fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'STOOL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save BOM' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('component is required');

    fireEvent.change(screen.getByLabelText('Component 1'), { target: { value: 'OAK-LEG' } });
    fireEvent.change(screen.getByLabelText('Quantity 1'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Scrap % 1'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save BOM' }));
    expect(await screen.findByText(/Saved STOOL as version 1/)).toBeInTheDocument();
    expect(screen.getByText('Cost to make one')).toBeInTheDocument();
    expect(screen.getAllByText('$12.50').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Selling price'), { target: { value: '20' } });
    expect(screen.getByText(/\$7\.50 \(38%\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Quantity 1'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as new version' }));
    await waitFor(() => expect(screen.getByText(/Saved STOOL as version 2/)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Version'), { target: { value: '1' } });
    await waitFor(() => expect((screen.getByLabelText('Quantity 1') as HTMLInputElement).value).toBe('4'));
    expect(screen.getByText(/looking at version 1/)).toBeInTheDocument();
  });
});
