// @vitest-environment jsdom
/**
 * NU-F1 — the waveform chart truncates its rendering (Pair 3, Draw 7).
 *
 * R5's walk: on a 20-sample recording the neuro waveform traces drew
 * only the first ~9 samples (ending mid-axis, a different fraction on
 * every re-render); on a 50-sample recording the trace stopped at
 * ~0.21 s of 0.49 s; the ERP waveform's first paint truncated the same
 * way. The data was intact end to end (the server returns every point;
 * the Scalp Map RMS over ALL samples was exact) — the defect is the
 * renderer: recharts' default draw-in animation renders a progressive
 * PARTIAL trace for ~1.5 s on every mount/re-render, so a data chart's
 * first paint is not its data.
 *
 * Cure (components/viz/ChartKit.tsx): Line and Area series render with
 * isAnimationActive={false} — first paint is the full trace. This pin
 * captures the props ChartKit hands recharts: on the pristine wrapper
 * the series carry no isAnimationActive (recharts defaults it ON) and
 * the assertions fail; the full-data assertion guards the other half
 * of the contract (every input row reaches the chart).
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

const captured: { lines: Record<string, unknown>[]; areas: Record<string, unknown>[]; lineChartData: unknown[] } = {
  lines: [], areas: [], lineChartData: [],
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children, data }: { children?: React.ReactNode; data?: unknown[] }) => {
    captured.lineChartData = data || [];
    return <div data-testid="line-chart">{children}</div>;
  },
  AreaChart: ({ children }: { children?: React.ReactNode }) => <div data-testid="area-chart">{children}</div>,
  BarChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  ScatterChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Line: (props: Record<string, unknown>) => { captured.lines.push(props); return null; },
  Area: (props: Record<string, unknown>) => { captured.areas.push(props); return null; },
  Bar: () => null,
  Scatter: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));

import { ChartKit } from '@/components/viz/ChartKit';

const POINTS = Array.from({ length: 20 }, (_, i) => ({ t: i / 256, v: Math.sin(i / 3) }));

describe('NU-F1 — ChartKit traces render complete on first paint', () => {
  it('the line series carries no draw-in animation and the chart receives every point', () => {
    captured.lines = []; captured.lineChartData = [];
    render(<ChartKit kind="line" data={POINTS} xKey="t" series={[{ key: 'v', label: 'Fz' }]} />);
    expect(captured.lineChartData).toHaveLength(20);
    expect(captured.lines).toHaveLength(1);
    expect(captured.lines[0].isAnimationActive).toBe(false);
  });

  it('the area series carries no draw-in animation either (same progressive-draw mechanism)', () => {
    captured.areas = [];
    render(<ChartKit kind="area" data={POINTS} xKey="t" series={[{ key: 'v', label: 'Fz' }]} />);
    expect(captured.areas).toHaveLength(1);
    expect(captured.areas[0].isAnimationActive).toBe(false);
  });
});
