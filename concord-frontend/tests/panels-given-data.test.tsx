/**
 * Panels that work on something handed to them: a bracket, a news story, a
 * window of hours. Each press must ask for the right thing and show the answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Tournament } from '@/components/tournaments/types';
import type { Bucket, Region, Situation, Story } from '@/components/news/room/roomApi';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: {}, apiHelpers: {} }));

import { TournamentDetailPanel } from '@/components/tournaments/TournamentDetailPanel';
import { SearchVisibilityPanel } from '@/components/marketplace/StatsPanel';
import { Dossier } from '@/components/news/room/Dossier';
import { Timeline } from '@/components/news/room/Timeline';

const answer = (result: unknown, ok = true) => ({ data: ok ? { ok, result } : { ok, error: 'refused' } });
beforeEach(() => { lensRun.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const T: Tournament = {
  id: 't1', title: 'Friday bracket', game: 'Chess', format: 'swiss', mode: 'team', teamSize: 2, status: 'upcoming', maxEntrants: 8, prizePoolCc: 0, payoutSplit: [100], swissRounds: 3,
  startsAt: 1781539200000, checkinOpensAt: null, shareSlug: 'friday', createdAt: 1781539200000, completedAt: null, winnerId: null,
  entrants: [1, 2].map((n) => ({ id: `e${n}`, name: `Team ${n}`, seed: n, rating: 1200 + n, checkedIn: false, eliminated: false, roster: ['Ada', 'Bo'] })),
  matches: [], standings: [], payouts: [], locked: false, log: [],
};

describe('a tournament', () => {
  it('starts and cancels only on the second press', async () => {
    const run = vi.fn(async () => null), onRefresh = vi.fn();
    render(<TournamentDetailPanel t={T} busy={false} run={run} onRefresh={onRefresh} />);
    expect(screen.getByText(/2v2 teams · 3 rounds/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm start' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancel' }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
    expect(run.mock.calls).toEqual([['start', { id: 't1' }], ['cancel', { id: 't1' }]]);
  });

  it('every entrant button names this tournament', async () => {
    const run = vi.fn(async (_action: string, _input: Record<string, unknown>) => null);
    render(<TournamentDetailPanel t={T} busy={false} run={run} onRefresh={() => {}} />);
    for (const b of screen.getAllByRole('button')) {
      if (!/start|cancel|share/i.test(b.textContent || '') && b.isConnected) await act(async () => { fireEvent.click(b); });
    }
    expect(run.mock.calls.length).toBeGreaterThan(2);
    expect(run.mock.calls.every(([, input]) => input.id === 't1')).toBe(true);
    expect(run.mock.calls.map(([a]) => a)).toContain('openCheckin');
  });

  it('names the champion', () => {
    render(<TournamentDetailPanel t={{ ...T, status: 'completed', winnerId: 'e2' }} busy={false} run={async () => null} onRefresh={() => {}} />);
    expect(screen.getByText('Champion: Team 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start now' })).toBeNull();
  });
});

describe('search visibility', () => {
  it('shows each listing with its words, and says so when there are none', async () => {
    lensRun.mockResolvedValueOnce(answer({ listings: [{ listingId: 'l1', title: 'Blue mug', totalImpressions: 1200, totalClicks: 60, overallCtrPct: 5, keywords: [{ keyword: 'mug', impressions: 900, clicks: 50, ctrPct: 5.6 }] }] }));
    const { unmount } = render(<SearchVisibilityPanel />);
    expect(await screen.findByText('Blue mug')).toBeTruthy();
    expect(screen.getByText(/1,200 impressions · 60 clicks · 5% CTR/)).toBeTruthy();
    unmount();
    lensRun.mockResolvedValueOnce(answer({ listings: [] }));
    render(<SearchVisibilityPanel />);
    expect(await screen.findByText(/No impression data yet/)).toBeTruthy();
  });
});

describe('a news story in the dossier', () => {
  const story: Story = { id: 's1', kind: 'library', title: 'Harbour reopens', url: null, source: 'Pacific', category: 'world', at: '2026-06-15T10:00:00Z', places: [{ key: 'Kenya', terms: ['Kenya'] }], basis: 'mentioned', outletCountry: null, clusterId: 'c1', coverage: 1 };
  const open = (over: Partial<Parameters<typeof Dossier>[0]> = {}) => {
    const p = { situation: {} as Situation, regions: [] as Region[], stories: [story], selected: null, onSelect: vi.fn(), openStory: story as Story | null, setOpenStory: vi.fn(), lib: {}, setLib: vi.fn(), notify: vi.fn(), ...over };
    render(<Dossier {...p} />);
    return p;
  };

  it('saves, keeps offline, reacts, profiles the source and says what happened', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => answer(({
      'article-detail': { article: { id: 's1', saved: true, summary: 'Ships are moving again.' } }, 'article-save': { saved: true }, 'offline-sync': { synced: true },
      'source-profile': { articleCount: 4, factualityLabel: 'high', factualityRating: 80, biasLean: null, biasReason: 'no_bias_terms', topicSpread: [] },
    } as Record<string, unknown>)[action] ?? {}));
    const p = open();
    expect(await screen.findByText('Ships are moving again.')).toBeTruthy();
    for (const name of [/^Save/, /offline/i, /More like/, /Less like/, /^Profile/]) await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
    expect(p.notify.mock.calls.map(([m]) => m)).toEqual(expect.arrayContaining(['Saved.', 'More like this.', 'Less like this.']));
    expect(screen.getByTestId('sr-profile').textContent).toMatch(/From 4 of its stories/);
    expect(screen.getByTestId('sr-profile').textContent).not.toMatch(/null|undefined/);
    fireEvent.click(screen.getByRole('button', { name: 'Kenya' }));
    expect(p.onSelect).toHaveBeenCalledWith('Kenya');
  });

  it('a refusal is passed on in words', async () => {
    lensRun.mockResolvedValue(answer(null, false));
    const p = open();
    for (const name of [/^Save/, /^Profile/, /^Weigh/, /^Listen/]) await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
    expect(p.notify.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(p.notify.mock.calls.every(([m]) => typeof m === 'string' && m.length > 0)).toBe(true);
  });

  it('reads aloud in the browser, and says so when the browser cannot', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => answer(action === 'article-audio' ? { segments: ['One.', 'Two.'], estimatedSeconds: 3 } : {}));
    const said: { text: string; onend?: () => void }[] = [], cancel = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', class { onend?: () => void; constructor(public text: string) {} });
    vi.stubGlobal('speechSynthesis', { speak: (u: { text: string }) => said.push(u), cancel });
    open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Listen/ })); });
    expect(said.map((u) => u.text)).toEqual(['One.', 'Two.']);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(cancel).toHaveBeenCalledTimes(2);
    cleanup();
    vi.stubGlobal('speechSynthesis', undefined);
    const p = open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Listen/ })); });
    expect(p.notify).toHaveBeenCalledWith('This browser cannot read aloud.');
  });
});

describe('the news timeline', () => {
  const buckets: Bucket[] = [0, 1, 2, 3].map((i) => ({ at: `2026-06-15T0${i}:00:00Z`, count: i, placed: 0 }));
  it('moves the span by key and by dragging', () => {
    const onRange = vi.fn();
    render(<Timeline buckets={buckets} range={[1, 2]} onRange={onRange} />);
    const bar = screen.getByRole('slider');
    fireEvent.keyDown(bar, { key: 'ArrowRight' }); fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    fireEvent.keyDown(bar, { key: 'ArrowRight', shiftKey: true }); fireEvent.keyDown(bar, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(bar, { key: 'Home' });
    expect(onRange.mock.calls.map(([r]) => r)).toEqual([[1, 3], [1, 1], [2, 2], [0, 2], [0, 3]]);
    fireEvent.click(screen.getByRole('button', { name: 'Show the whole window' }));
    expect(onRange).toHaveBeenLastCalledWith([0, 3]);
    bar.getBoundingClientRect = () => ({ left: 0, width: 400 }) as DOMRect;
    (bar as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    const at = (type: string, clientX: number) => fireEvent(bar, new MouseEvent(type, { clientX, bubbles: true }));
    at('pointerdown', 350); expect(onRange).toHaveBeenLastCalledWith([3, 3]);
    at('pointermove', 150); expect(onRange).toHaveBeenLastCalledWith([1, 3]);
    at('pointerup', 150);
    const n = onRange.mock.calls.length; at('pointermove', 50);
    expect(onRange.mock.calls.length).toBe(n);
  });
  it('replays one hour at a time and stops at the end', () => {
    vi.useFakeTimers();
    const onRange = vi.fn();
    const { rerender } = render(<Timeline buckets={buckets} range={[0, 2]} onRange={onRange} />);
    fireEvent.click(screen.getByTestId('sr-play'));
    act(() => { vi.advanceTimersByTime(420); });
    expect(onRange).toHaveBeenLastCalledWith([0, 3]);
    rerender(<Timeline buckets={buckets} range={[0, 3]} onRange={onRange} />);
    expect(screen.getByRole('button', { name: 'Replay the window' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('sr-play'));
    expect(onRange).toHaveBeenLastCalledWith([0, 0]);
  });
});
