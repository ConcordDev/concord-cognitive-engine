/** Writing step 5 — honest labels. User-authored lenses carry no data-tier
 * banner/badge; outside-data lenses still do; heuristics read "Craft checks";
 * the AI-assist fallback note shows only when the server flags a fallback. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  api: { post: (...a: unknown[]) => post(...a), get: vi.fn().mockResolvedValue({ data: {} }) },
  lensRun: vi.fn().mockResolvedValue({ data: { ok: true, result: {} } }),
}));
vi.mock('@/components/linguistics/DatamusePanel', () => ({ DatamusePanel: () => null }));
vi.mock('@/components/poetry/PoetryActionPanel', () => ({ PoetryActionPanel: () => null }));

import { DepthBadge, DepthTierBanner } from '@/components/lens/DepthBadge';
import { getLensManifest } from '@/lib/lenses/manifest';
import { ComposePanel } from '@/components/poetry/ComposePanel';
import { SyllableRhymePanel } from '@/components/poetry/poetry-craft';

describe('tier labels on user-authored lenses', () => {
  for (const id of ['creative-writing', 'poetry']) {
    it(`${id} declares no outside-data tier and renders no banner or badge`, () => {
      expect(getLensManifest(id)?.dataTier).toBeUndefined();
      const v = render(<div><DepthBadge lensId={id} /><DepthTierBanner lensId={id} /></div>);
      expect(v.queryByTestId('depth-tier-banner')).toBeNull();
      expect(v.container.textContent).not.toMatch(/Simulated|Not real data|Real|Data tier/);
    });
  }

  it('a lens over outside data still shows its tier', () => {
    const v = render(<div><DepthBadge lensId="expedition-journal" /><DepthTierBanner lensId="expedition-journal" /></div>);
    expect(v.getByTestId('depth-tier-banner')).toBeTruthy();
    expect(v.container.textContent).toMatch(/Simulated/);
  });
});

describe('craft checks naming + AI fallback note', () => {
  beforeEach(() => post.mockReset());

  it('the compose desk calls its heuristics "Craft checks"', () => {
    const v = render(<ComposePanel intent={{ nonce: 0 }} />);
    expect(v.getAllByText(/Craft checks/).length).toBeGreaterThanOrEqual(2);
    expect(v.queryByText('Poetry Analysis')).toBeNull();
  });

  it('shows the fallback note only when the result carries fallback', async () => {
    post.mockResolvedValueOnce({ data: { result: { content: 'a\nb\nc', fallback: true } } });
    const v = render(<ComposePanel intent={{ nonce: 0 }} />);
    expect(v.queryByTestId('ai-fallback-note')).toBeNull();
    fireEvent.click(v.getByText('AI Assist'));
    await waitFor(() => expect(v.getByTestId('ai-fallback-note')).toBeTruthy());
    expect(v.getByTestId('ai-fallback-note').textContent).toMatch(/rule-based/);

    post.mockResolvedValueOnce({ data: { result: { content: 'real model text' } } });
    fireEvent.click(v.getByText('AI Assist'));
    await waitFor(() => expect(v.queryByTestId('ai-fallback-note')).toBeNull());
  });
});

describe('poetry craft panel', () => {
  it('is titled Craft checks', () => {
    const v = render(<SyllableRhymePanel content="a line" form="free-verse" />);
    expect(v.getByText('Craft checks')).toBeTruthy();
  });
});

import { PoemWorkspace } from '@/components/poetry/PoemWorkspace';
import { lensRun } from '@/lib/api/client';

describe('poem workspace', () => {
  it('opens a poem, saves, and runs Craft checks', async () => {
    const run = vi.mocked(lensRun) as unknown as ReturnType<typeof vi.fn>;
    run.mockImplementation(async (_d: string, m: string) => {
      if (m === 'poem-list') return { data: { ok: true, result: { poems: [{ id: 'p1', title: 'Dusk', form: 'free-verse', status: 'draft', lineCount: 1 }] } } };
      if (m === 'poem-detail') return { data: { ok: true, result: { poem: { id: 'p1', title: 'Dusk', body: 'line', form: 'free-verse', status: 'draft' } } } };
      if (m === 'poem-analyze') return { data: { ok: true, result: { analysis: { lineCount: 1, syllablesPerLine: [1], avgSyllables: 1, meterConsistency: 'regular', rhymeScheme: 'A', rhyming: false, wordCount: 1, detectedForm: 'free-verse' } } } };
      return { data: { ok: true, result: {} } };
    });
    const v = render(<PoemWorkspace />);
    fireEvent.click(await v.findByText('Dusk'));
    await waitFor(() => expect((v.getByPlaceholderText('Poem title') as HTMLInputElement).value).toBe('Dusk'));
    fireEvent.change(v.getByPlaceholderText('Poem title'), { target: { value: 'Dusk 2' } });
    fireEvent.click(v.getByText('Craft checks'));
    await waitFor(() => expect(v.getByText(/Avg syllables/)).toBeTruthy());
    fireEvent.click(v.getByText('New poem'));
    expect((v.getByPlaceholderText('Poem title') as HTMLInputElement).value).toBe('');
  });
});

describe('compose desk flows', () => {
  it('loads a poem, runs a craft check, saves, toggles the panel', async () => {
    const run = vi.mocked(lensRun) as unknown as ReturnType<typeof vi.fn>;
    run.mockReset();
    run.mockImplementation(async (_d: string, m: string) => {
      if (m === 'poem-detail') return { data: { ok: true, result: { poem: { id: 'p1', title: 'Dusk', body: 'a quiet line\nanother line', form: 'free-verse', status: 'draft' } } } };
      if (m === 'meterAnalysis') return { data: { ok: true, result: { lines: 2, avgSyllables: 4, meterConsistency: 'regular', possibleForm: 'free-verse', syllablesPerLine: [4, 4] } } };
      if (m === 'rhymeScheme') return { data: { ok: false, error: 'nope' } };
      return { data: { ok: true, result: {} } };
    });
    const v = render(<ComposePanel intent={{ nonce: 1, poemId: 'p1' }} />);
    await waitFor(() => expect(v.getByDisplayValue('Dusk')).toBeTruthy());
    fireEvent.click(v.getByText('Meter Analysis'));
    await waitFor(() => expect(v.getByText(/Avg syllables/)).toBeTruthy());
    fireEvent.click(v.getByText('Rhyme Scheme'));
    await waitFor(() => expect(run).toHaveBeenCalledWith('poetry', 'rhymeScheme', expect.anything()));
    fireEvent.click(v.getByText('Save'));
    await waitFor(() => expect(run).toHaveBeenCalledWith('poetry', 'poem-update', expect.objectContaining({ id: 'p1' })));
    const toggles = v.getAllByText('Craft checks');
    fireEvent.click(toggles[toggles.length - 1]);
    fireEvent.click(v.getByText('AI Assist'));
  });
});
