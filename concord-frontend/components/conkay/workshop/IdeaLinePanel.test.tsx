/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { IdeaLinePanel, type IdeaLine } from './IdeaLinePanel';

// TEST fixtures: shapes copied from the server idea-line view.
const steps = [
  { id: 'design', app: 'conkay', label: 'Design it and check it', ask: false, does: ['ConKay designs it'], state: 'waiting', message: null, link: null, record: null },
  { id: 'print', app: 'printers', label: 'Print it, or download the files', ask: true, does: ['Nothing prints until you press print'], state: 'waiting', message: null, link: null, record: null },
  { id: 'music', app: 'studio', label: 'Make launch music', ask: false, does: ['Studio composes'], state: 'waiting', message: null, link: null, record: null },
  { id: 'launch', app: 'marketing', label: 'Draft the launch', ask: false, does: ['Nothing is sent and nothing is published'], state: 'waiting', message: null, link: null, record: null },
];
const lineAt = (current: string, states: Record<string, string>, messages: Record<string, string> = {}): IdeaLine => ({
  id: 'idea_test', idea: 'TEST phone stand', status: `at_${current}`, buildId: 'bld_test', currentStep: current,
  steps: steps.map((s) => ({ ...s, state: states[s.id] || 'waiting', message: messages[s.id] || null })),
  history: [],
});

let line: IdeaLine;
beforeEach(() => {
  line = lineAt('print', { design: 'done', print: 'ready' }, { design: 'Passed the checks we ran.' });
  lensRun.mockReset();
  lensRun.mockImplementation(async (arg: { action: string; input: Record<string, unknown> }) => {
    const { action, input } = arg;
    if (action === 'idea-list') return { data: { ok: true, result: { lines: [] } } };
    if (action === 'idea-prepare') return { data: { ok: true, result: { idea: input.idea, steps } } };
    if (action === 'idea-start') return { data: { ok: true, result: { line } } };
    if (action === 'idea-print-choices') return { data: { ok: true, result: { printers: [], parts: [], downloadNote: "None of this design's parts are 3D printed. Download beam.stl instead.", printerNote: null, downloadFile: { name: 'beam.stl', bytes: 24 } } } };
    if (action === 'idea-press' && input.step === 'print') {
      line = lineAt('music', { design: 'done', print: 'done', music: 'ready' }, { print: 'Downloaded beam.stl. Nothing was printed.' });
      return { data: { ok: true, result: { line, download: { name: 'beam.stl', base64: btoa('solid TEST') } } } };
    }
    if (action === 'idea-press' && input.step === 'music') {
      line = lineAt('launch', { design: 'done', print: 'done', music: 'done', launch: 'ready' });
      return { data: { ok: true, result: { line } } };
    }
    if (action === 'idea-press' && input.step === 'launch') {
      line = { ...lineAt('launch', { design: 'done', print: 'done', music: 'done', launch: 'done' },
        { launch: 'Launch words are drafted. Nothing has been sent and nothing is published.' }), status: 'done', currentStep: null };
      return { data: { ok: true, result: { line } } };
    }
    return { data: { ok: false, error: 'unexpected', message: `unexpected ${action}` } };
  });
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:test');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterEach(() => cleanup());

describe('IdeaLinePanel', () => {
  it('shows the steps before doing anything, then starts on confirm', async () => {
    render(<IdeaLinePanel />);
    fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'TEST phone stand' } });
    fireEvent.click(screen.getByRole('button', { name: /Show me the steps/ }));
    expect(await screen.findByText(/Nothing has been done yet/)).toBeInTheDocument();
    expect(screen.getByText(/only your press/)).toBeInTheDocument();
    expect(screen.queryByText(/sell|checkout|coming soon/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Start — design and check it/ }));
    expect(await screen.findByText(/Passed the checks we ran/)).toBeInTheDocument();
    expect(await screen.findByText(/None of this design's parts are 3D printed/)).toBeInTheDocument();
  });

  it('download, music and launch draft advance one press at a time', async () => {
    render(<IdeaLinePanel />);
    fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'TEST phone stand' } });
    fireEvent.click(screen.getByRole('button', { name: /Show me the steps/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Start — design and check it/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Download beam\.stl/ }));
    expect(await screen.findByText(/Nothing was printed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Make the music/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Draft the launch words/ }));
    expect(await screen.findByText(/Nothing has been sent and nothing is published/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/launch is a draft until you post it yourself/)).toBeInTheDocument());
  });

  it('guest is told to sign in and no actions run', async () => {
    render(<IdeaLinePanel guest />);
    expect(screen.getByText(/Sign in to carry an idea through/)).toBeInTheDocument();
    expect(lensRun).not.toHaveBeenCalled();
  });
});

describe('IdeaLinePanel pass2 honesty', () => {
  it('list failure is an error with retry, never a false-empty earlier-lines list', async () => {
    let listDown = true;
    lensRun.mockImplementation(async (arg: { action: string }) => {
      if (arg.action === 'idea-list') {
        return listDown
          ? { data: { ok: false, error: 'app_unavailable', message: 'Earlier lines could not be read just now.' } }
          : { data: { ok: true, result: { lines: [] } } };
      }
      return { data: { ok: false, error: 'unexpected', message: 'unexpected' } };
    });
    render(<IdeaLinePanel />);
    expect(await screen.findByText(/Earlier lines could not be read/)).toBeInTheDocument();
    expect(screen.queryByText(/No earlier lines yet/)).not.toBeInTheDocument();
    listDown = false;
    fireEvent.click(screen.getByRole('button', { name: /Try reading earlier lines again/ }));
    expect(await screen.findByText(/No earlier lines yet/)).toBeInTheDocument();
  });

  it('download button names the actual file and step links say where they go', async () => {
    const linked = lineAt('print', { design: 'done', print: 'ready' }, { design: 'Passed the checks we ran.' });
    linked.steps[0].link = '/lenses/conkay?build=bld_test';
    lensRun.mockImplementation(async (arg: { action: string; input: Record<string, unknown> }) => {
      const { action, input } = arg;
      if (action === 'idea-list') return { data: { ok: true, result: { lines: [] } } };
      if (action === 'idea-prepare') return { data: { ok: true, result: { idea: input.idea, steps } } };
      if (action === 'idea-start') return { data: { ok: true, result: { line: linked } } };
      if (action === 'idea-print-choices') return { data: { ok: true, result: {
        printers: [], parts: [], printerNote: null,
        downloadNote: "None of this design's parts are 3D printed. Download the build sheet instead.",
        downloadFile: { name: 'BUILD.md', bytes: 1971 } } } };
      return { data: { ok: false, error: 'unexpected', message: `unexpected ${action}` } };
    });
    render(<IdeaLinePanel />);
    fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'TEST phone stand' } });
    fireEvent.click(screen.getByRole('button', { name: /Show me the steps/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Start — design and check it/ }));
    expect(await screen.findByRole('button', { name: /Download BUILD\.md/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download the making files/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open the design in ConKay/ })).toBeInTheDocument();
    expect(screen.queryByText(/Open it in its app/)).not.toBeInTheDocument();
  });
});
