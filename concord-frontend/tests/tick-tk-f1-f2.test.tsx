/// <reference types="@testing-library/jest-dom/vitest" />
// Pins for the Pair 3 tick findings (Review 5):
//  TK-F1 — the Tick Rate view never populated: it read ticks /
//    tickDurationMs / uptimeSec / heartbeatsOk off /api/perf/metrics,
//    an endpoint that returns memory/uptime/dtus/cache/graph — none
//    of those fields. The view now reads the substrate's real
//    sources (heartbeat history's currentTick, perf uptime, the
//    stream macro's latest sample, heartbeatList's module health).
//  TK-F2 — the Alerts tab claimed "no heartbeat module has errored"
//    whenever the alerts list was empty, while the panel's own
//    heartbeat table listed a module ERRORING. The all-clear now
//    requires both derivations to agree.
//
// Run: ./node_modules/.bin/vitest run tests/tick-tk-f1-f2.test.tsx

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const ER_MODULE = { id: 'gov-x', frequency: 4, periodMs: 60000, periodHuman: '1m', lastRunAt: Date.now(), sinceRunMs: 1000, errorCount: 3, recentErrors: 3, enabled: true, status: 'erroring' as const };

// TK-F2 remainder leg control: the live shape (Review 5 re-walk
// 2026-12-08) — rw-tick004-hb, STALE, last run ~6.5 days ago, with
// recorded errors the Alerts tab denied.
const STALE_ER_MODULE = { id: 'rw-tick004-hb', frequency: 5000, periodMs: 75000000, periodHuman: '1250m', lastRunAt: Date.now() - 9358800000, sinceRunMs: 9358800000, errorCount: 2, recentErrors: 2, enabled: true, status: 'stale' as const };

// TK-F1 remainder leg control: the stream payload the mock serves.
let streamResult: Record<string, unknown> = {
  samples: [{ at: Date.now(), tickDelta: 1, rateHz: 6.9, tickDurationMs: 42, skipDelta: 0, errorCount: 0 }],
  count: 1,
};

// TK-F2 leg control: the module list the mock serves for heartbeatList.
let listModules: Array<Record<string, unknown>> = [ER_MODULE];

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me-1', role: 'member' } }) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('@/lib/api/client', () => ({
  api: {
    get: async (url: string) => {
      if (url === '/api/perf/metrics') return { data: { ok: true, memory: { heapUsed: 10 }, uptime: 7200, dtus: { total: 5 } } };
      if (url === '/api/heartbeat/history') return { data: { history: [], currentTick: 50000 } };
      return { data: {} };
    },
  },
  lensRun: async (_domain: string, action: string) => {
    switch (action) {
      case 'stream': return { data: { ok: true, result: streamResult } };
      case 'heartbeatList': return { data: { ok: true, result: { modules: listModules } } };
      case 'heartbeatRegistry': return { data: { ok: true, result: { modules: [] } } };
      case 'skipReport': return { data: { ok: true, result: { series: [], totals: { overrunRatio: 0, ticks: 0, skipped: 0 }, peakSkipInterval: 0 } } };
      case 'alerts': return { data: { ok: true, result: { alerts: [], config: { notifyOnStop: true, notifyOnError: true, notifyOnOverrun: true } } } };
      case 'latencyHistogram': return { data: { ok: true, result: { buckets: [], percentiles: {}, sampleCount: 0, overBudgetCount: 0 } } };
      case 'uptimeSLA': return { data: { ok: true, result: { windows: [], slaTarget: 99.9, currentStatus: 'unknown' } } };
      default: return { data: { ok: true, result: {} } };
    }
  },
}));

import { TickRate } from '@/components/tick/TickRate';
import { MonitorPanel } from '@/components/tick/MonitorPanel';

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
beforeEach(() => {
  (Element.prototype as any).scrollTo = vi.fn();
  streamResult = {
    samples: [{ at: Date.now(), tickDelta: 1, rateHz: 6.9, tickDurationMs: 42, skipDelta: 0, errorCount: 0 }],
    count: 1,
  };
  listModules = [ER_MODULE];
});
afterEach(() => { cleanup(); });

describe('TK-F1 — the Tick Rate view populates from the real sources', () => {
  it('shows total ticks, the derived rate, the latest tick ms, and module health', async () => {
    wrap(<TickRate />);
    expect(await screen.findByText('50,000')).toBeInTheDocument();
    expect(screen.getByText('6.944')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('1 erroring')).toBeInTheDocument();
  });

  it('TICK MS reads the stream latest real duration when samples carry none', async () => {
    // TK-F1 remainder: recorded samples carry a client-supplied
    // duration (0); the macro surfaces latestTickDurationMs from
    // the heartbeat registry's block timings.
    streamResult = {
      samples: [{ at: Date.now(), tickDelta: 1, rateHz: 0.002, tickDurationMs: 0, skipDelta: 0, errorCount: 0 }],
      count: 1,
      latestTickDurationMs: 37,
      tickDurationSource: 'heartbeat-timing',
    };
    wrap(<TickRate />);
    expect(await screen.findByText('37')).toBeInTheDocument();
  });
});

describe('TK-F2 — the Alerts all-clear cannot contradict the module table', () => {
  it('with alerts empty but a module erroring, the banner says so instead of all-clear', async () => {
    wrap(<MonitorPanel />);
    const tab = await screen.findByRole('button', { name: /^alerts$/i });
    fireEvent.click(tab);
    expect(await screen.findByText(/currently erroring/)).toBeInTheDocument();
    expect(screen.queryByText(/no heartbeat module has errored/)).not.toBeInTheDocument();
  });

  it('with alerts empty but a stale module carrying recorded errors, the banner says so instead of all-clear', async () => {
    // TK-F2 remainder: the live module is STALE, not erroring, so the
    // erroring-only gate let the all-clear deny its 2 recorded errors.
    listModules = [STALE_ER_MODULE];
    wrap(<MonitorPanel />);
    const tab = await screen.findByRole('button', { name: /^alerts$/i });
    fireEvent.click(tab);
    expect(await screen.findByText(/recorded errors/)).toBeInTheDocument();
    expect(screen.queryByText(/no heartbeat module has errored/)).not.toBeInTheDocument();
  });

  it('the recorded-errors banner names the module — the id appears in the banner text', async () => {
    // FIX-tick-003 return leg (Review 5 re-walk 2026-12-08, dossier
    // 8583): the banner acknowledged the recorded errors but did NOT
    // name the module — 'rw-tick004-hb appears nowhere in the banner'.
    // A count without a name sends the operator hunting through 150
    // modules to find which one errored.
    listModules = [STALE_ER_MODULE];
    wrap(<MonitorPanel />);
    const tab = await screen.findByRole('button', { name: /^alerts$/i });
    fireEvent.click(tab);
    expect(await screen.findByText(/rw-tick004-hb/)).toBeInTheDocument();
  });

  it('with alerts empty and no module carrying recent errors, the all-clear still shows', async () => {
    listModules = [{ ...STALE_ER_MODULE, errorCount: 0, recentErrors: 0 }];
    wrap(<MonitorPanel />);
    const tab = await screen.findByRole('button', { name: /^alerts$/i });
    fireEvent.click(tab);
    expect(await screen.findByText(/no heartbeat module has errored/)).toBeInTheDocument();
  });
});
