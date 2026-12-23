import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Bench from '@/components/lab/Bench';
import { lensRun } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
const mockRun = vi.mocked(lensRun);
const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } } as never);

beforeEach(() => {
  mockRun.mockReset();
  mockRun.mockImplementation((_d: string, action?: string) => {
    if (action === 'notebook-list') return ok({ entries: [] });
    if (action === 'protocol-list') return ok({ protocols: [] });
    if (action === 'run-list') return ok({ runs: [] });
    if (action === 'inventory-list') return ok({ items: [] });
    if (action === 'org-list-mine') return ok({ labs: [] });
    return ok({});
  });
});

describe('Lab Bench', () => {
  it('honest empty state, no invented instruments or readings', async () => {
    render(<Bench />);
    expect(await screen.findByText(/No protocols yet/)).toBeTruthy();
    expect(screen.queryByText(/7\.02|Streaming|Interlocks clear/)).toBeNull();
    expect(screen.getByText(/Nothing is pre-filled/)).toBeTruthy();
  });
  it('safety room states PubChem-only and not-for-safety-decisions', async () => {
    render(<Bench />);
    fireEvent.click(screen.getAllByText('Safety')[0]);
    expect(await screen.findByText(/Not for safety decisions/)).toBeTruthy();
    expect(screen.getByText(/no class is ever guessed/)).toBeTruthy();
  });

  it('analysis room surfaces calibration/QC/design/custody with no pre-filled data', async () => {
    render(<Bench />);
    fireEvent.click(screen.getAllByText('Analysis')[0]);
    expect((await screen.findAllByText(/Calibration curve/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/nothing pre-filled/)).toBeTruthy();
    expect((screen.getByLabelText(/Standards/) as HTMLTextAreaElement).value).toBe('');
    fireEvent.click(screen.getByText(/QC · Westgard/));
    expect(await screen.findByText(/Westgard rules/)).toBeTruthy();
    fireEvent.click(screen.getByText('Experiment design'));
    expect((await screen.findAllByText(/factorial/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Sample custody'));
    expect(await screen.findByText(/chain of custody/)).toBeTruthy();
  });
  it('samples room surfaces stock/plates/constructs/labels sub-views', async () => {
    render(<Bench />);
    fireEvent.click(screen.getAllByText('Samples')[0]);
    expect(await screen.findByText(/Samples & reagents/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Plates ·/));
    expect(await screen.findByText(/Plate designer/)).toBeTruthy();
    expect(screen.getByLabelText('Well A1')).toBeTruthy();
    fireEvent.click(screen.getByText(/Constructs ·/));
    expect(await screen.findByText(/Construct registry/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Labels ·/));
    expect(await screen.findByText(/Generated labels/)).toBeTruthy();
  });
  it('top strip shows real zero counts, no simulated instruments', async () => {
    render(<Bench />);
    expect(await screen.findByText(/notebook entries · 0 signed/)).toBeTruthy(); // count is its own readout node above the label
    expect(screen.getByText(/no run in progress/)).toBeTruthy();
    expect(screen.queryByText(/Simulated/)).toBeNull();
  });
});

describe('Lab Bench refine-more surfaces', () => {
  const withRecords = () => {
    window.history.replaceState(null, '', '/lenses/lab?room=protocols');
    mockRun.mockImplementation((_d: string, action?: string) => {
      if (action === 'notebook-list') return ok({ entries: [
        { id: 'nb1', title: 'TEST titration page', body: 'endpoint', status: 'signed', signedBy: 'Ada', signedAt: '2026-12-23T12:00:00Z' },
        { id: 'nb2', title: 'TEST draft page', body: '', status: 'draft' },
      ] });
      if (action === 'protocol-list') return ok({ protocols: [
        { id: 'p1', name: 'TEST Titration SOP', category: 'General', version: 2, steps: [{ order: 1, text: 'Weigh' }] },
        { id: 'p2', name: 'TEST PCR SOP', category: 'General', version: 1, steps: [{ order: 1, text: 'Mix' }] },
      ] });
      if (action === 'run-list') return ok({ runs: [] });
      if (action === 'inventory-list') return ok({ items: [
        { id: 'i1', name: 'TEST NaOH', quantity: 250, unit: 'mL', location: 'Bench B-03' },
      ] });
      if (action === 'org-list-mine') return ok({ labs: [] });
      return ok({});
    });
  };

  it('command bar searches real records and Enter navigates to the record', async () => {
    withRecords();
    render(<Bench />);
    expect((await screen.findAllByText(/TEST Titration SOP/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByLabelText('Search or run a command'));
    const box = await screen.findByLabelText('Search records or run a command');
    fireEvent.change(box, { target: { value: 'titration page' } });
    expect((await screen.findAllByText('TEST titration page')).length).toBeGreaterThan(0);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText(/Witness requested|Request witness/)).toBeTruthy();
    expect(screen.getByText(/Signed by Ada/)).toBeTruthy();
  });

  it('command bar honest no-match; Esc closes', async () => {
    withRecords();
    render(<Bench />);
    await screen.findAllByText(/TEST Titration SOP/);
    fireEvent.click(screen.getByLabelText('Search or run a command'));
    const box = await screen.findByLabelText('Search records or run a command');
    fireEvent.change(box, { target: { value: 'zzz-no-such-record' } });
    expect(await screen.findByText(/No record or command matches/)).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('Search records or run a command')).toBeNull());
  });

  it('protocol search filters with count and honest no-match; duplicate offered', async () => {
    withRecords();
    render(<Bench />);
    await screen.findAllByText(/TEST Titration SOP/);
    fireEvent.change(screen.getByLabelText('Search protocols'), { target: { value: 'PCR' } });
    expect(await screen.findByText(/1 of 2 protocols/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search protocols'), { target: { value: 'nope' } });
    expect(await screen.findByText(/No protocol matches/)).toBeTruthy();
    expect(screen.getAllByText(/Duplicate/).length).toBeGreaterThan(0);
  });

  it('witness panel: draft request disabled with plain explanation', async () => {
    withRecords();
    render(<Bench />);
    await screen.findAllByText(/TEST Titration SOP/);
    fireEvent.click(screen.getAllByText('Notebook')[0]);
    fireEvent.click(await screen.findByText(/TEST draft page/));
    expect(await screen.findByText(/Available once you sign and lock this page/)).toBeTruthy();
    const req = screen.getByRole('button', { name: /Request witness/ }) as HTMLButtonElement;
    expect(req.disabled).toBe(true);
  });

  it('calculators start empty, interlocks honest without a run, lineage nodes real', async () => {
    withRecords();
    render(<Bench />);
    await screen.findAllByText(/TEST Titration SOP/);
    expect((screen.getByLabelText('Concentration in mol per litre') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Solution type') as HTMLSelectElement).value).toBe('');
    expect(screen.getByText(/nothing is assumed for you/)).toBeTruthy();
    expect(screen.getByText(/No protocol run selected/)).toBeTruthy();
    expect(screen.getByText(/Sample lineage/)).toBeTruthy();
    expect(screen.getByText(/no per-item link is recorded/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Dilution' }));
    expect((screen.getByLabelText('Stock concentration in mol per litre') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('tab', { name: 'Sequence' }));
    expect((screen.getByLabelText('Sequence to analyze') as HTMLTextAreaElement).value).toBe('');
  });

  it('export buttons disabled when nothing recorded', async () => {
    window.history.replaceState(null, '', '/lenses/lab?room=protocols');
    render(<Bench />);
    await screen.findByText(/No protocols yet/);
    const csv = screen.getAllByRole('button', { name: /CSV/ }) as HTMLButtonElement[];
    expect(csv.length).toBeGreaterThan(0);
    expect(csv.every(b => b.disabled)).toBe(true);
  });
});
