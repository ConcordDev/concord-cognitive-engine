// @vitest-environment jsdom
/**
 * NU-F4 — result strips go stale (Pair 3, Draw 7).
 *
 * R5's walk found four instances of one shape — a result outliving
 * the context it describes:
 *   1. the Epoch error strip riding onto Time-Freq / Source /
 *      Statistics (the workbench's feedback strip renders below every
 *      tab and nothing cleared it on a tab switch);
 *   2. the Waveform tab holding the previous recording's traces after
 *      the recording changed, until "Load window" was pressed again
 *      (no result was keyed to the recording it ran on);
 *   3. bench results surviving a signal regeneration (the FFT /
 *      connectivity / ERP cards describe the old generated signal);
 *   4. the Trainer holding trained figures on the projection tab
 *      (the result block was not keyed to the mode that produced it).
 *
 * Cures: EegWorkbench clears the strip on tab switch and clears the
 * strip + per-recording results on a recording switch;
 * NeuroActionPanel clears signal-derived results when the signal
 * kind changes; NeuroTrainPanel clears the result on a mode switch.
 * Every leg below fails on the pristine components.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  AreaChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ScatterChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Line: () => null, Area: () => null, Bar: () => null, Scatter: () => null,
  XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null, Legend: () => null,
}));

const REC_A = { id: 'rec-a', name: 'Alpha Rec', format: 'csv', sampleRate: 256, channelCount: 1, sampleCount: 20, durationSec: 0.08, eventCount: 1, importedAt: '2026-12-04T00:00:00Z' };
const REC_B = { id: 'rec-b', name: 'Beta Rec', format: 'csv', sampleRate: 256, channelCount: 1, sampleCount: 50, durationSec: 0.2, eventCount: 0, importedAt: '2026-12-04T00:01:00Z' };
const WAVEFORM = {
  recordingId: 'rec-a', startSec: 0, windowSec: 0.08, stride: 1, sampleRate: 256, durationSec: 0.08, channelCount: 1,
  traces: [{ channel: 'Fz', points: [{ t: 0, v: 0 }, { t: 0.0039, v: 0.5 }], min: -1, max: 1, mean: 0 }],
  events: [],
};
const FREQ = {
  channelCount: 1,
  channels: [{
    channel: 'Fz', sampleRate: 256, sampleCount: 1024, peakFrequency: 10, totalPower: 1,
    bands: { alpha: { absolutePower: 0.8, relativePower: 80, label: 'Alpha', association: 'relaxed' } },
    dominantBand: { name: 'alpha', relativePower: 80, association: 'relaxed awareness' },
    indices: { alphaBetaRatio: 1.2, thetaBetaRatio: 0.8, arousalLevel: 'calm', attentionIndex: 'high' },
  }],
};
const TRAINED = {
  mode: 'trained', simulated: false, optimizer: 'adam', epochs: 40, samples: 60,
  loss: 0.1234, accuracy: 0.95,
  history: [{ epoch: 1, loss: 0.6, accuracy: 0.5 }, { epoch: 40, loss: 0.1234, accuracy: 0.95 }],
  weights: [1.2, -0.8], bias: 0.05,
};

vi.mock('@/lib/api/client', () => ({
  lensRun: async (domain: string, action: string) => {
    if (action === 'listRecordings') return { data: { ok: true, result: { recordings: [REC_A, REC_B], count: 2 } } };
    if (action === 'waveformWindow') return { data: { ok: true, result: WAVEFORM } };
    if (action === 'epochData') return { data: { ok: false, error: 'All candidate epochs were rejected or out of bounds.' } };
    if (action === 'train') return { data: { ok: true, result: TRAINED } };
    return { data: { ok: true, result: {} } };
  },
  api: {
    post: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
  },
  apiHelpers: {
    lens: {
      runDomain: async (_domain: string, action: string) => {
        if (action === 'frequencyAnalysis') return { data: { ok: true, result: { ok: true, result: FREQ } } };
        return { data: { ok: true, result: { ok: true, result: {} } } };
      },
    },
  },
}));

import { EegWorkbench } from '@/components/neuro/EegWorkbench';
import { NeuroActionPanel } from '@/components/neuro/NeuroActionPanel';
import { NeuroTrainPanel } from '@/components/neuro/NeuroTrainPanel';

beforeEach(() => { vi.clearAllMocks(); });

describe('NU-F4 — EegWorkbench strips and results stay in their context', () => {
  it('the waveform traces clear when the recording changes', async () => {
    render(<EegWorkbench />);
    fireEvent.click(await screen.findByRole('button', { name: /Waveform/ }));
    fireEvent.click(screen.getByRole('button', { name: /Load window/ }));
    await waitFor(() => expect(screen.getByText(/min -1 · mean 0 · max 1/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Recording'), { target: { value: 'rec-b' } });
    await waitFor(() => expect(screen.queryByText(/min -1 · mean 0 · max 1/)).toBeNull());
    expect(screen.queryByText(/0 traces\./)).toBeNull();
  });

  it('an Epoch error strip does not ride onto the Time-Freq tab', async () => {
    render(<EegWorkbench />);
    // The tab and the action share the name "Epoch" — the tab nav
    // renders first in DOM order, the panel's action button second.
    fireEvent.click((await screen.findAllByRole('button', { name: /^Epoch$/ }))[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /^Epoch$/ })[1]);
    await waitFor(() => expect(screen.getByText(/All candidate epochs were rejected or out of bounds/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Time-Freq/ }));
    await waitFor(() => expect(screen.queryByText(/All candidate epochs were rejected or out of bounds/)).toBeNull());
  });
});

describe('NU-F4 — bench results stay with their signal', () => {
  it('FFT results clear when the signal kind changes', async () => {
    render(<NeuroActionPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /FFT bands/ }));
    await waitFor(() => expect(screen.getByText(/Fz · peak 10 Hz/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Signal kind'), { target: { value: 'alpha' } });
    await waitFor(() => expect(screen.queryByText(/Fz · peak 10 Hz/)).toBeNull());
  });
});

describe('NU-F4 — trainer results stay with their mode', () => {
  it('trained figures clear when switching to the projection tab', async () => {
    render(<NeuroTrainPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /^Train$/ }));
    await waitFor(() => expect(screen.getByText('Trained (real)')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Hyperparameter projection/ }));
    await waitFor(() => expect(screen.queryByText('Trained (real)')).toBeNull());
    expect(screen.queryByText('Final loss')).toBeNull();
  });
});
