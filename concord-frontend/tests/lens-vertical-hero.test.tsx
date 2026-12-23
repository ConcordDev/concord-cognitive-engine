/** The card at the top of a lens: its counts, which actions it offers first, and what running one shows. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ get: vi.fn(), run: vi.fn(), items: [] as Record<string, unknown>[] }));
vi.mock('@/lib/api/client', () => ({ api: { get: h.get } }));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: h.items }) }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: h.run, isPending: false }) }));

import { LensVerticalHero } from '@/components/lens/LensVerticalHero';

const act = (action: string, kind: Partial<Record<'isAi' | 'isGenerative' | 'isAnalysis' | 'isCompute', boolean>> = {}, desc: string | null = null) =>
  ({ action, desc, brain: null, isAi: false, isGenerative: false, isAnalysis: false, isLive: false, isCompute: false, ...kind });
const show = (props: Partial<React.ComponentProps<typeof LensVerticalHero>> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LensVerticalHero lensId="foundry" {...props} /></QueryClientProvider>,
);
const names = () => screen.getAllByRole('button').filter((b) => b.title && b.title !== 'Edit input JSON').map((b) => b.querySelector('.font-medium')!.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  h.items = [{ id: 'i1', updatedAt: new Date().toISOString() }, { id: 'i2', updatedAt: Date.now() / 1000 - 86400 }, { id: 'i3', updatedAt: '2020-01-01' }, { id: 'i4' }];
  h.get.mockResolvedValue({ data: { ok: true, domain: 'foundry', total: 7, actions: [act('create'), act('live_feed'), act('askAnything', { isAi: true }), act('heatLoss', { isCompute: true }), act('draft-mould', { isGenerative: true }), act('defect_scan', { isAnalysis: true }, 'Looks for flaws')] } });
});

describe('LensVerticalHero', () => {
  it('counts what is there and what changed this week, with no data-tier label', async () => {
    const { container } = show();
    await screen.findByText('Defect scan');
    const tile = (label: string) => screen.getByText(label).closest('.px-3')!.lastElementChild!.textContent;
    expect([tile('In substrate'), tile('Last 7 days'), tile('Actions')]).toEqual(['4', '2', '7']);
    expect(container.textContent).not.toMatch(/data tier/i);
  });

  it('leads with analysis, leaves out plain list and edit actions, and respects the limit', async () => {
    const first = show();
    await screen.findByText('Defect scan');
    expect(names()).toEqual(['Defect scan', 'Draft mould', 'Heat Loss', 'Ask Anything']);
    first.unmount();
    show({ maxActions: 2 });
    await screen.findByText('Defect scan');
    expect(names()).toEqual(['Defect scan', 'Draft mould']);
  });

  it('runs an action on the first item and shows the answer, then clears it', async () => {
    h.run.mockResolvedValue({ ok: true, result: { flaws: 3 } });
    show();
    fireEvent.click(await screen.findByText('Defect scan'));
    expect(await screen.findByText(/"flaws": 3/)).toBeTruthy();
    expect(h.run).toHaveBeenCalledWith({ id: 'i1', action: 'defect_scan' });
    fireEvent.click(screen.getByText('clear'));
    expect(screen.queryByText(/"flaws": 3/)).toBeNull();
  });

  it('shows a refusal and a failed request as errors, never as a result', async () => {
    h.run.mockResolvedValueOnce({ ok: false, error: 'No sample was given' }).mockRejectedValueOnce(new Error('Connection lost'));
    show();
    fireEvent.click(await screen.findByText('Defect scan'));
    expect(await screen.findByText('No sample was given')).toBeTruthy();
    fireEvent.click(screen.getByText('Defect scan'));
    expect(await screen.findByText('Connection lost')).toBeTruthy();
    expect(screen.queryByText('No sample was given')).toBeNull();
  });

  it('sends typed input, and won\'t send input it can\'t read', async () => {
    h.run.mockResolvedValue({ ok: true, result: 'done' });
    show();
    await screen.findByText('Defect scan');
    fireEvent.click(screen.getAllByTitle('Edit input JSON')[0]);
    const box = screen.getByPlaceholderText('{"key": "value"}');
    fireEvent.change(box, { target: { value: '{oops' } });
    fireEvent.click(screen.getByText('Run Defect scan'));
    expect(await screen.findByText(/Invalid JSON/)).toBeTruthy();
    expect(h.run).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '{"part":"valve"}' } });
    fireEvent.click(screen.getByText('Run Defect scan'));
    await waitFor(() => expect(h.run).toHaveBeenCalledWith({ id: 'i1', action: 'defect_scan', input: { part: 'valve' }, params: { part: 'valve' } }));
    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByPlaceholderText('{"key": "value"}')).toBeNull();
  });

  it('says there are no actions when the server has none or can\'t be reached', async () => {
    h.get.mockRejectedValue(new Error('down'));
    show();
    expect(await screen.findByText('No actions registered for this lens yet.')).toBeTruthy();
  });
});
