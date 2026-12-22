/** Research's platform feed: finding items, reading one, asking a question, and the citation network. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ run: vi.fn(), get: vi.fn(), post: vi.fn(), refetch: vi.fn(), commands: [] as { id: string; action: () => void }[] }));
const none = vi.hoisted(() => () => () => null);
vi.mock('@/lib/api/client', () => ({ lensRun: h.run, api: { get: h.get, post: h.post } }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useArtifacts: () => ({}), useCreateArtifact: () => ({}) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: (c: typeof h.commands) => { h.commands = c; } }));
vi.mock('@/hooks/useLensDTUs', () => ({ useLensDTUs: () => ({ hyperDTUs: [], megaDTUs: [], regularDTUs: [], tierDistribution: {}, publishToMarketplace: vi.fn(), isLoading: false, refetch: h.refetch }) }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, alerts: [{}, {}], insights: [], isLive: true, lastUpdated: null }) }));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: none() }));
vi.mock('@/components/lens/LensContextPanel', () => ({ LensContextPanel: none() }));
vi.mock('@/components/feedback/FeedbackWidget', () => ({ FeedbackWidget: none() }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: none() }));
vi.mock('@/components/feeds/LensFeedPanel', () => ({ LensFeedPanel: none() }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: none(), adaptToLiveFeedArticles: () => [] }));
vi.mock('@/components/common/VisionAnalyzeButton', () => ({ VisionAnalyzeButton: ({ onResult }: { onResult: (r: unknown) => void }) => <button onClick={() => onResult({ analysis: 'A rising line', suggestedTags: ['chart'] })}>read picture</button> }));
vi.mock('@/components/lens/PullToSubstrate', () => ({ PullToSubstrate: none() }));
vi.mock('@/components/lens/FeedBanner', () => ({ FeedBanner: none() }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: ({ onSaved }: { onSaved: () => void }) => <button onClick={onSaved}>keep</button> }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: none() }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: none() }));

import { SearchDeskPanel } from '@/components/research/SearchDeskPanel';

const FEED = [
  { id: 'aaaaaaaa1', title: 'Sleep and memory', content: 'x'.repeat(90) + ' naps help recall ' + 'y'.repeat(150), domain: 'health', tier: 'regular', tags: ['sleep'], createdAt: '2026-01-01' },
  { id: 'bbbbbbbb2', title: 'Old bridges', summary: 'Stone arches', domain: 'history', tier: 'hyper', createdAt: '2026-03-01', creti: { credibility: 0.85 } },
  { id: 'cccccccc3', title: 'Bees', content: 'Waggle dance', domain: 'health', tier: 'mega', createdAt: '2026-02-01' },
];
const open = async () => { render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SearchDeskPanel /></QueryClientProvider>); await screen.findByText('Old bridges'); };
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((e) => e.textContent!).filter((t) => FEED.some((f) => f.title === t));
const ask = (q: string, button: string) => { fireEvent.change(screen.getByLabelText('Hypothesis or research question'), { target: { value: q } }); fireEvent.click(screen.getByRole('button', { name: button })); };

beforeEach(() => { vi.clearAllMocks(); h.get.mockResolvedValue({ data: { dtus: FEED } }); });

describe('Research platform feed', () => {
  it('sorts by date, then by level, and filters', async () => {
    await open();
    expect(titles()).toEqual(['Old bridges', 'Bees', 'Sleep and memory']);
    fireEvent.change(screen.getByLabelText('Sort results'), { target: { value: 'relevance' } });
    expect(titles()).toEqual(['Sleep and memory', 'Old bridges', 'Bees']);
    fireEvent.change(screen.getByLabelText('Filter by domain'), { target: { value: 'health' } });
    expect(titles()).toEqual(['Sleep and memory', 'Bees']);
    fireEvent.change(screen.getByLabelText('Filter by level'), { target: { value: 'mega' } });
    expect(titles()).toEqual(['Bees']);
    expect(screen.getByText('1 result')).toBeTruthy();
  });

  it('puts the highest level first when sorted by level', async () => {
    await open();
    act(() => h.commands.find((c) => c.id === 'sort-tier')!.action());
    expect(titles()).toEqual(['Old bridges', 'Bees', 'Sleep and memory']);
    act(() => h.commands.find((c) => c.id === 'sort-date')!.action());
    act(() => h.commands.find((c) => c.id === 'sort-rel')!.action());
    expect(titles()[0]).toBe('Sleep and memory');
  });

  it('finds words inside an item and shows the bit that matched', async () => {
    await open();
    act(() => h.commands.find((c) => c.id === 'focus-search')!.action());
    const box = screen.getByLabelText('Search query');
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'NAPS' } });
    expect(titles()).toEqual(['Sleep and memory']);
    expect(screen.getByText(/^\.\.\.x+ naps help recall y+\.\.\.$/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'zebra' } });
    expect(screen.getByText('No results for "zebra"')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(titles()).toHaveLength(3);
  });

  it('opens an item with plainly named quality scores', async () => {
    await open();
    fireEvent.click(screen.getByText('Old bridges'));
    expect(screen.getByText('Level: hyper')).toBeTruthy();
    expect(screen.getByText('Quality scores')).toBeTruthy();
    expect(screen.getByText('85%')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/CRETI/);
    act(() => h.commands.find((c) => c.id === 'close')!.action());
    expect(screen.getByText('Select a result to view details')).toBeTruthy();
    fireEvent.click(screen.getByText('read picture'));
    expect(screen.getByRole('heading', { name: 'Vision Analysis' })).toBeTruthy();
    expect(screen.getByText('#chart')).toBeTruthy();
  });

  it('frames a question, saves it, and puts it away', async () => {
    h.run.mockResolvedValue({ data: { ok: true, result: { title: 'Do naps help?', content: 'Compare two groups.' } } });
    await open();
    ask('  naps  ', 'Frame Question');
    expect(await screen.findByText('Compare two groups.')).toBeTruthy();
    expect(h.run).toHaveBeenCalledWith({ domain: 'research', action: 'generate', input: { hypothesis: 'naps', type: 'analysis' } });
    fireEvent.click(screen.getByText('keep'));
    expect(h.refetch).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Dismiss'));
    expect(screen.queryByText('Compare two groups.')).toBeNull();
    h.run.mockRejectedValue(new Error('Model is busy'));
    ask('naps', 'Frame Question');
    expect(await screen.findByText('Model is busy')).toBeTruthy();
  });

  it('writes up deep research step by step, naming the steps that came back empty', async () => {
    h.post.mockResolvedValue({ data: { ok: true, research: { topic: 'naps', status: 'done', phases: [
      { phase: 'substrate_scan', dtuCount: 4, domains: ['health', 'sport'] },
      { phase: 'hypothesis_generation', hypotheses: [{ statement: 'Naps help' }, { machine: { hypothesis: { statement: 'Long naps hurt' } } }] },
      { phase: 'cross_domain_scan', connections: [{ domain: 'sport', dtuCount: 2, avgScore: 0.5, topTitles: ['Rest days'] }] },
      { phase: 'synthesis', content: 'Short naps win.', dtuId: 'd7' },
    ] } } });
    await open();
    ask('naps', 'Deep Research');
    const text = (await screen.findByText(/Short naps win/)).textContent!;
    for (const part of ['Found 4 existing item(s) across health, sport.', '- Naps help', '- Long naps hurt', '**sport** — 2 related item(s), avg relevance 50%: Rest days', 'Saved as a platform item (`d7`)']) expect(text).toContain(part);

    h.post.mockResolvedValue({ data: { ok: true, research: { topic: 'naps', status: 'partial', phases: ['substrate_scan', 'hypothesis_generation', 'cross_domain_scan', 'synthesis'].map((phase) => ({ phase, error: 'x' })) } } });
    ask('naps', 'Deep Research');
    const bare = (await screen.findByText(/No synthesis produced/)).textContent!;
    for (const part of ['No existing items matched', 'No hypotheses generated', 'No cross-domain connections found']) expect(bare).toContain(part);

    h.post.mockResolvedValue({ data: { ok: false, error: 'Try later' } });
    ask('naps', 'Deep Research');
    expect(await screen.findByText('Try later')).toBeTruthy();
  });

  it('works the citation network out from your own library, and reports a failure as one', async () => {
    h.run.mockResolvedValue({ data: { ok: true, result: { totalPapers: 12, linkCount: 9, networkDensity: 0.07, hIndex: 3, rankedPapers: [{ id: 'p', title: 'Attention', inDegree: 4, outDegree: 1 }] } } });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Citation Network' }));
    expect(await screen.findByText(/cited by 4 · cites 1/)).toBeTruthy();
    expect(h.run).toHaveBeenCalledWith({ domain: 'research', action: 'citationNetwork', input: { fromLibrary: true } });
    h.run.mockResolvedValue({ data: { ok: false, error: 'Library is empty' } });
    fireEvent.click(screen.getByRole('button', { name: 'Citation Network' }));
    expect(await screen.findByText('Action failed: Library is empty')).toBeTruthy();
    h.run.mockRejectedValue(new Error('x'));
    fireEvent.click(screen.getByRole('button', { name: 'Citation Network' }));
    expect(await screen.findByText(/could not be run/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Attention')).toBeNull());
  });
});
