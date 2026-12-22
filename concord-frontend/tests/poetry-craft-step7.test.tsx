/**
 * Writing step 7 — Poetry craft: live syllable gutter, form check, rhyme
 * letters, Datamuse word suggestions (via the server macro), Discover,
 * one navigation, and workshop copy that reflects state.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));

vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
  api: { get: vi.fn(), post: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: { poems: [] } } })) } },
}));
vi.mock('@/components/poetry/DiscoverPanel', () => ({
  DiscoverPanel: () => React.createElement('div', { 'data-testid': 'discover-mounted' }, 'PoetryDB discovery'),
}));

import { CraftComposer, formVerdict, localSyllables } from '@/components/poetry/CraftComposer';
import { PoetryWorkshop } from '@/components/poetry/PoetryWorkshop';

const env = (result: unknown) => ({ data: { ok: true, result, error: null } });

function formCheckFor(form: string, body: string) {
  const lines = body.split('\n').filter((l) => l.trim());
  const expected = form === 'sonnet' ? 14 : form === 'haiku' ? 3 : null;
  const targets = form === 'haiku' ? [5, 7, 5] : null;
  const lineReports = lines.map((l, i) => ({
    index: i,
    syllables: localSyllables(l),
    target: targets ? targets[i] ?? null : form === 'sonnet' ? 10 : null,
    ok: true,
  }));
  const violations: string[] = [];
  if (expected != null && lines.length !== expected) violations.push(`expected ${expected} lines, found ${lines.length}`);
  return { form, valid: violations.length === 0 && lines.length > 0, lineCount: lines.length, expectedLineCount: expected, lineReports, violations };
}

function mockServer(opts: { rhyme?: string; suggest?: unknown } = {}) {
  lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'form-check') return env(formCheckFor(String(input.form), String(input.body)));
    if (action === 'rhymeScheme') return env({ scheme: opts.rhyme ?? 'ABAB', endWords: [], status: 'ADVISORY' });
    if (action === 'word-suggest') return opts.suggest ?? env({ words: [{ word: 'moon' }, { word: 'tune' }] });
    if (action === 'poem-list') return env({ poems: [] });
    if (action === 'workshop-list') return env({ shares: [] });
    throw new Error(action);
  });
}

const SONNET_13 = Array.from({ length: 13 }, () => 'shall I compare thee to a summer day').join('\n');
const SONNET_14 = Array.from({ length: 14 }, () => 'shall I compare thee to a summer day').join('\n');

function Harness({ initial, form }: { initial: string; form: string }) {
  const [body, setBody] = React.useState(initial);
  const [f, setF] = React.useState(form);
  return <CraftComposer body={body} form={f} onBody={setBody} onForm={setF} />;
}

beforeEach(() => { lensRun.mockReset(); });

describe('formVerdict', () => {
  it('names the reason for a 13-line sonnet', () => {
    const v = formVerdict('sonnet', formCheckFor('sonnet', SONNET_13));
    expect(v.pass).toBe(false);
    expect(v.messages).toContain('Sonnet needs 14 lines; this has 13.');
  });
  it('passes a 14-line sonnet and free verse', () => {
    expect(formVerdict('sonnet', formCheckFor('sonnet', SONNET_14)).pass).toBe(true);
    expect(formVerdict('free-verse', formCheckFor('free-verse', 'a\nb')).pass).toBe(true);
  });
});

describe('CraftComposer', () => {
  it('sonnet: 14 lines pass; gutter shows a count per line', async () => {
    mockServer();
    const view = render(<Harness initial={SONNET_14} form="sonnet" />);
    await waitFor(() => expect(view.getByTestId('po-form-verdict')).toHaveTextContent('Sonnet: passes.'));
    expect(view.getByTestId('po-form-verdict')).toHaveAttribute('data-pass', 'true');
    const rows = view.getAllByTestId('po-gutter-line');
    expect(rows[0]).toHaveTextContent(String(localSyllables('shall I compare thee to a summer day')));
    expect(rows[13]).toHaveTextContent(/\d/);
  });

  it('sonnet: 13 lines fail with the reason', async () => {
    mockServer();
    const view = render(<Harness initial={SONNET_13} form="sonnet" />);
    await waitFor(() => expect(view.getByTestId('po-form-verdict')).toHaveTextContent('Sonnet needs 14 lines; this has 13.'));
    expect(view.getByTestId('po-form-verdict')).toHaveAttribute('data-pass', 'false');
  });

  it('haiku 5-7-5 passes and rhyme letters render per line end', async () => {
    mockServer({ rhyme: 'ABA' });
    const haiku = 'old silent pond\na frog jumps into it\nsound of water now';
    const view = render(<Harness initial={haiku} form="haiku" />);
    await waitFor(() => expect(view.getByTestId('po-form-verdict')).toHaveTextContent('Haiku: passes.'));
    await waitFor(() => expect(view.getByTestId('po-rhyme')).toHaveTextContent('ABA'));
    const rows = view.getAllByTestId('po-gutter-line');
    expect(rows[0]).toHaveTextContent('A');
    expect(rows[1]).toHaveTextContent('B');
    expect(rows[2]).toHaveTextContent('A');
  });

  it('shows an honest note and a local count when the server check fails', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, result: null, error: 'service_overloaded' } });
    const view = render(<Harness initial={'one two\nthree'} form="sonnet" />);
    await waitFor(() => expect(view.getByTestId('po-craft-note')).toHaveTextContent(/service_overloaded/));
    expect(view.getAllByTestId('po-gutter-line')[0]).toHaveTextContent(String(localSyllables('one two')));
  });

  it('suggestions render from the macro and show an honest failure', async () => {
    mockServer();
    const view = render(<Harness initial="the light" form="free-verse" />);
    fireEvent.change(view.getByTestId('po-suggest-word'), { target: { value: 'june' } });
    fireEvent.click(view.getByTestId('po-suggest-run'));
    expect(await view.findByText('moon')).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('poetry', 'word-suggest', { word: 'june', kind: 'rhyme' });

    mockServer({ suggest: { data: { ok: false, result: null, error: 'datamuse unreachable: blocked' } } });
    fireEvent.click(view.getByTestId('po-suggest-run'));
    await waitFor(() => expect(view.getByTestId('po-suggest-error')).toHaveTextContent('Suggestions unavailable: datamuse unreachable: blocked'));
    expect(view.queryByText('moon')).toBeNull();
  });

  it('picking a suggestion replaces the selected word', async () => {
    mockServer();
    const view = render(<Harness initial="the light" form="free-verse" />);
    const ta = view.getByTestId('po-body') as HTMLTextAreaElement;
    ta.setSelectionRange(4, 9);
    act(() => { fireEvent.select(ta); });
    fireEvent.click(view.getByTestId('po-suggest-run'));
    fireEvent.click(await view.findByRole('button', { name: 'moon' }));
    expect((view.getByTestId('po-body') as HTMLTextAreaElement).value).toBe('the moon');
  });
});

describe('PoetryWorkshop copy', () => {
  it('shows the select, not the empty copy, when a poem is saved', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'poem-list') return env({ poems: [{ id: 'pm_1', title: 'Door poem', status: 'draft' }] });
      if (action === 'workshop-list') return env({ shares: [] });
      throw new Error(action);
    });
    const view = render(<PoetryWorkshop />);
    expect(await view.findByRole('combobox')).toBeInTheDocument();
    expect(view.queryByText(/Write a poem in the workspace/)).toBeNull();
    expect(view.queryByText(/no saved poems/)).toBeNull();
  });
  it('says there are no saved poems only after a successful empty load', async () => {
    mockServer();
    const view = render(<PoetryWorkshop />);
    expect(await view.findByText(/no saved poems yet/)).toBeInTheDocument();
  });
  it('shows a load error, not the empty copy, when poem-list fails', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'workshop-list') return env({ shares: [] });
      return { data: { ok: false, result: null, error: 'down' } };
    });
    const view = render(<PoetryWorkshop />);
    expect(await view.findByTestId('workshop-poems-error')).toBeInTheDocument();
    expect(view.queryByText(/no saved poems/)).toBeNull();
  });
});

describe('PoetryWorkshop shared poems', () => {
  const share = { id: 'ws_1', title: 'Door poem', ownerName: 'Ada', form: 'free-verse', lineCount: 2, critiqueCount: 0, note: 'be kind', updatedAt: '' };
  const detailShare = { ...share, body: 'The hinge held.\nIt opened.', critiques: [{ id: 'c1', lineIndex: 0, comment: 'lovely', kind: 'praise', criticName: 'Bo', createdAt: '' }] };
  it('opens a shared poem, posts a critique, and unshares', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'poem-list') return env({ poems: [{ id: 'pm_1', title: 'Door poem', status: 'draft' }] });
      if (action === 'workshop-list') return env({ shares: [share] });
      if (action === 'workshop-detail') return env({ share: detailShare });
      if (action === 'workshop-critique') return env({ critique: { id: 'c2' } });
      if (action === 'workshop-unshare') return env({ unshared: 'ws_1' });
      if (action === 'workshop-share') return env({ share: { id: 'ws_2' } });
      throw new Error(action);
    });
    const view = render(<PoetryWorkshop />);
    fireEvent.change(await view.findByRole('combobox'), { target: { value: 'pm_1' } });
    fireEvent.click(view.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'workshop-share')).toBe(true));
    fireEvent.click(await view.findByText('Door poem', { selector: 'p' }));
    expect(await view.findByText('lovely', { exact: false })).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: /Whole poem/ }));
    fireEvent.click(view.getByRole('button', { name: /Suggestion/ }));
    fireEvent.change(view.getByPlaceholderText('Leave a constructive note…'), { target: { value: 'tighten line 2' } });
    fireEvent.click(view.getByRole('button', { name: 'Post critique' }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'workshop-critique')).toBe(true));
    fireEvent.click(await view.findByRole('button', { name: /Unshare/ }));
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[1] === 'workshop-unshare')).toBe(true));
  });
});

describe('Poetry page navigation', () => {
  it('mounts Discover and Workshop behind tabs', async () => {
    vi.resetModules();
    mockServer();
    vi.doMock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }));
    vi.doMock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
    vi.doMock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
    vi.doMock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
    const { default: Page } = await import('@/app/lenses/poetry/page');
    const qc = new QueryClient();
    const view = render(<QueryClientProvider client={qc}><Page /></QueryClientProvider>);
    fireEvent.click(await view.findByRole('tab', { name: 'Discover' }));
    expect(await view.findByTestId('discover-mounted')).toBeInTheDocument();
    fireEvent.click(view.getByRole('tab', { name: 'Forms' }));
    expect(await view.findByText('Poetic Forms')).toBeInTheDocument();
    fireEvent.click(view.getByRole('tab', { name: 'Workshop' }));
    expect(await view.findByTestId('poetry-workshop')).toBeInTheDocument();
  });
});
