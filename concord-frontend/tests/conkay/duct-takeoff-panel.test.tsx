import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { toInput, pieceInput, chartParams, JOB_FIELDS } from '@/lib/conkay/duct-api';
import { DuctTakeoffPanel } from '@/components/conkay/sheetmetal/DuctTakeoffPanel';

const LABEL = "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication";
const REF = { id: 'imc-603-4:galvanized', label: LABEL, material: 'galvanized', cite: 'IMC Table 603.4', scope: 'single dwelling units', coverage: { round: { maxSizeIn: 20, pressureClasses: [0.5, 1] } }, reinforcement: 'none: the reference covers only duct that needs none' };

function charts(shop: Array<Record<string, unknown>>) {
  return { data: { ok: true, error: null, result: { shop, reference: { available: true, charts: [REF] }, rule: 'a shop chart of the same material with duct construction rows always wins over a reference chart' } } };
}

describe('duct-api serializer', () => {
  it('leaves blank fields out and nests dotted paths, never filling a default', () => {
    const r = toInput(JOB_FIELDS, { pressureClass: '0.5', 'seam.type': 'pittsburgh', 'seam.pocket': ' ', 'stock.width': '48' });
    expect(r).toEqual({ ok: true, value: { pressureClass: 0.5, seam: { type: 'pittsburgh' }, stock: { width: 48 } } });
  });

  it('names the field when a number does not parse or a whole number is not whole', () => {
    expect(toInput(JOB_FIELDS, { 'stock.width': '4x8' })).toEqual({ ok: false, error: 'stock sheet width: "4x8" is not a number' });
    expect(pieceInput({ id: 1, kind: 'round_elbow', values: { gores: '4.5' } })).toEqual({ ok: false, error: 'gores: must be a whole number' });
  });

  it('sends the elbow style and only the fields of that style', () => {
    expect(pieceInput({ id: 1, kind: 'rect_elbow', style: 'square_throat', values: { width: '12', height: '8', throatRadius: '6' } }))
      .toEqual({ ok: true, value: { kind: 'rect_elbow', style: 'square_throat', width: 12, height: 8 } });
  });

  it('sends a typed piece label as text, and leaves a blank one out', () => {
    expect(pieceInput({ id: 1, kind: 'round_straight', values: { diameter: '10', length: '60', label: ' trunk ' } }))
      .toEqual({ ok: true, value: { kind: 'round_straight', label: 'trunk', diameter: 10, length: 60 } });
    expect(pieceInput({ id: 1, kind: 'round_straight', values: { diameter: '10', length: '60', label: '' } }))
      .toEqual({ ok: true, value: { kind: 'round_straight', diameter: 10, length: 60 } });
  });

  it('maps a chart pick to tableId or referenceChart, and no pick to nothing', () => {
    expect(chartParams({ kind: 'shop', tableId: 't1' })).toEqual({ tableId: 't1' });
    expect(chartParams({ kind: 'reference', id: REF.id })).toEqual({ referenceChart: REF.id });
    expect(chartParams(null)).toEqual({});
  });
});

describe('DuctTakeoffPanel', () => {
  beforeEach(() => { lensRun.mockReset(); });

  it('picks the newest shop chart with duct rows, never a reference chart', async () => {
    lensRun.mockResolvedValueOnce(charts([
      { tableId: 'old', name: 'Old', material: 'galvanized', hasDuctConstruction: true, createdAt: '2026-01-01' },
      { tableId: 'new', name: 'New', material: 'galvanized', hasDuctConstruction: true, createdAt: '2026-06-01' },
      { tableId: 'gauge-only', name: 'Gauge only', material: 'galvanized', hasDuctConstruction: false, createdAt: '2026-12-01' },
    ]));
    render(<DuctTakeoffPanel />);
    await waitFor(() => expect((screen.getByTestId('duct-chart') as HTMLSelectElement).value).toBe('shop:new'));
    expect(screen.queryByTestId('duct-reference-label')).toBeNull();
  });

  it('with no shop chart, picks nothing; choosing the reference shows its label and sends referenceChart', async () => {
    lensRun.mockResolvedValueOnce(charts([]));
    render(<DuctTakeoffPanel />);
    const sel = await screen.findByTestId('duct-chart') as HTMLSelectElement;
    expect(sel.value).toBe('');
    fireEvent.change(sel, { target: { value: `ref:${REF.id}` } });
    expect(screen.getByTestId('duct-reference-label').textContent).toContain(LABEL);

    fireEvent.change(screen.getByTestId('duct-add-kind'), { target: { value: 'round_straight' } });
    fireEvent.click(screen.getByTestId('duct-add-piece'));
    fireEvent.change(screen.getByTestId('duct-piece-1-diameter'), { target: { value: '24' } });
    fireEvent.change(screen.getByTestId('duct-piece-1-length'), { target: { value: '60' } });
    lensRun.mockResolvedValueOnce({ data: { ok: true, error: null, result: { status: 'needs_input', message: `${LABEL}: 24 in is beyond the reference.`, needs: [{ field: 'chart', why: 'save your shop\'s own chart' }], toConfirm: [] } } });
    fireEvent.click(screen.getByTestId('duct-run'));

    await screen.findByTestId('duct-needs');
    const [domain, action, input] = lensRun.mock.calls[1];
    expect([domain, action]).toEqual(['conkay_sheetmetal', 'duct-shop-output']);
    expect(input).toEqual({ referenceChart: REF.id, job: {}, pieces: [{ kind: 'round_straight', diameter: 24, length: 60 }] });
    expect(within(screen.getByTestId('duct-needs')).getByText(/save your shop's own chart/)).toBeTruthy();
    expect(screen.queryByTestId('duct-result')).toBeNull();
  });

  it('a guest sees a sign-in notice and no call is made', () => {
    render(<DuctTakeoffPanel guest />);
    expect(screen.getByTestId('duct-guest')).toBeTruthy();
    expect(lensRun).not.toHaveBeenCalled();
  });
});
