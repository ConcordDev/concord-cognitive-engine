/**
 * Forecast — The Barograph frontend pins (approved 2026-12-22).
 * Drum, scrubber and ribbon read ONE hourly series; confidence band
 * labelled less-certain-later; decision cards carry basis; consistency
 * metric defined model-vs-model; real weather source/freshness or
 * honest unavailable. No ensemble, rain % or pressure invented for
 * the world model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import Barograph from '@/components/forecast/Barograph';

const hourly = Array.from({ length: 24 }, (_, i) => ({
  hour_offset: i, clock_hour: (9 + i) % 24,
  temperature_c: 10 + Math.round(Math.sin(i / 4) * 5),
  humidity_pct: 70 - i, confidence: Math.max(0.2, 0.9 - i * 0.03),
}));
const ok = (result: any) => Promise.resolve({ data: { ok: true, result } });

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((spec: any, nameArg?: string) => { const name = typeof spec === 'string' ? nameArg : spec.action;
    switch (name) {
      case 'recent': return ok({ ok: true, forecast: { window_hours: 24, weather: { kind: 'rain', confidence: 0.72, temperature_c: 11, humidity_pct: 81 }, ecology: { trend: 'steady', ecosystem_score: 62 }, drift: { likely_kind: 'rain', severity: 'moderate' }, events: [{ kind: 'storm_cell', summary: 'Cell crosses the hub', confidence: 0.6, eta_hours: 5 }], factions: [] } });
      case 'hourly': return ok({ ok: true, breakdown: hourly, base: null });
      case 'multiDay': return ok({ ok: true, outlook: [{ day_index: 0, date_ts: 1794000000, weather: { kind: 'rain', confidence: 0.72, temperature_c: 11, humidity_pct: 81 } }] });
      case 'regional': return ok({ ok: true, regions: [{ id: 'hub', name: 'Hub', hasData: true, weather: { kind: 'rain', temperature_c: 11, humidity_pct: 81 } }, { id: 'far', name: 'Far Fields', hasData: false, weather: null }] });
      case 'baroDecision': return ok({ ok: true, decision: {
        umbrella: { answer: 'Yes — carry one', basis: 'Composed kind is rain at 72% model confidence. That is the model kind, not a rain probability.' },
        dryWindow: { startClock: 15, endClock: 18, meanHumidity: 41, meanTempC: 15, basis: 'Driest 3-hour stretch by modelled humidity in the same series — a humidity signal, not a rain guarantee.' },
        confidence: { now: 0.9, later: 0.3, words: 'Confidence decays from 90% now to 30% at the far edge — less certain later, which is why the band widens.' },
      } });
      case 'accuracy': return ok({ ok: true, summary: { sample_count: 4, kind_accuracy: 0.75, mean_temp_error_c: 2.1 }, comparisons: [{ forecast_ts: 1794000000, predicted_kind: 'rain', predicted_temp_c: 11, realized_kind: 'rain', realized_temp_c: 12.5, temp_abs_error_c: 1.5, kind_hit: true }] });
      case 'archive': return ok({ ok: true, count: 2, entries: [{ composed_at: 1794000000, weather_kind: 'rain', temperature_c: 11, humidity_pct: 81, ecosystem_score: 62, drift_kind: 'rain', event_count: 1 }], trend: [{ temperature_c: 10 }, { temperature_c: 12 }] });
      case 'listAlerts': return ok({ ok: true, subscriptions: [{ id: 'a1', kind: 'weather', minConfidence: 0.6, weatherKinds: ['rain', 'storm'], lastFiredAt: null }] });
      case 'baroBoard': return ok({ ok: true, places: [{ id: 'p1', name: 'Home field', lat: 41.7, lon: -73.93 }], snapshots: [], observations: [], pairs: [], comparisonSummary: { paired: 0, meanTempAbsErrorC: null, basis: 'Each observation pairs with the latest saved snapshot for that place before it. Small-sample record, not an accuracy score.' } });
      case 'realWeather': return ok({ ok: false, status: 'unavailable', reason: 'provider timeout', attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)' });
      default: return ok({ ok: true });
    }
  });
});

describe('Forecast Barograph', () => {
  it('rooms once, drum + scrubber + ribbon from one series, decision basis', async () => {
    render(<Barograph />);
    expect(await screen.findByText(/Composed outlook for/)).toBeTruthy();
    for (const label of ['Real weather', 'World outlook', 'Consistency', 'Alerts', 'Archive']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    fireEvent.click(screen.getByRole('button', { name: 'World outlook' }));
    expect(await screen.findByText(/NOW — pen here/)).toBeTruthy();
    expect(screen.getAllByText(/less certain later/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('HUMIDITY %')).toBeTruthy();
    expect(screen.getByText('CONF %')).toBeTruthy();
    expect(screen.queryByText('RAIN %')).toBeNull();
    expect(screen.getByText('Yes — carry one')).toBeTruthy();
    expect(screen.getByText(/not a rain probability/)).toBeTruthy();
    expect(screen.getByText(/humidity signal, not a rain guarantee/)).toBeTruthy();
    expect(screen.getByText(/no embodied signal — nothing invented/)).toBeTruthy();
    const scrub = screen.getByLabelText(/Scrub the next 24 hours/);
    fireEvent.change(scrub, { target: { value: '6' } });
    expect(screen.getByLabelText(/Scrub the next 24 hours/).getAttribute('value') ?? (scrub as HTMLInputElement).value).toBe('6');
  });

  it('consistency metric defined model-vs-model; alerts delivery honest', async () => {
    render(<Barograph />);
    await screen.findByText(/Composed outlook for/);
    fireEvent.click(screen.getByRole('button', { name: 'Consistency' }));
    expect(await screen.findByText(/model-vs-model/)).toBeTruthy();
    expect(screen.getByText(/same weather kind/)).toBeTruthy();
    expect(screen.getByText(/4 samples/)).toBeTruthy();
    expect(screen.getByText(/not an accuracy score/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Alerts' }));
    expect(await screen.findByText(/No push reminder is claimed/)).toBeTruthy();
    expect(screen.getByText(/never fired/)).toBeTruthy();
    expect(screen.getByText(/Alert check in Calendar/)).toBeTruthy();
  });

  it('real weather unavailable is honest, source named, nothing invented', async () => {
    render(<Barograph />);
    await screen.findByText(/Composed outlook for/);
    fireEvent.click(screen.getByRole('button', { name: 'Real weather' }));
    expect(await screen.findByText(/Open-Meteo via the server feed cache/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch real weather' }));
    expect(await screen.findByText(/is unavailable right now \(provider timeout\)/)).toBeTruthy();
    expect(screen.getByText(/Nothing is substituted or invented/)).toBeTruthy();
    expect(screen.queryByText(/Save this snapshot/)).toBeNull();
    expect(screen.getByText(/Log what actually happened/)).toBeTruthy();
  });

  it('archive rows + export with provenance note', async () => {
    render(<Barograph />);
    await screen.findByText(/Composed outlook for/);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText(/Archived forecasts · 2/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Barograph export' })).toBeTruthy();
    expect(screen.getByText(/with provenance/)).toBeTruthy();
  });
  it('no baseline: null kind/confidence render as —, never clear/60%', async () => {
    const blankHourly = hourly.map((h) => ({ ...h, temperature_c: null, humidity_pct: null, confidence: null }));
    lensRun.mockImplementation((spec: any, nameArg?: string) => { const name = typeof spec === 'string' ? nameArg : spec.action;
      switch (name) {
        case 'recent': return ok({ ok: true, forecast: { window_hours: 24, weather: { kind: 'clear', temperature_c: 15, humidity_pct: 50, confidence: 0.6 }, ecology: null, drift: null, events: [], factions: [] } });
        case 'hourly': return ok({ ok: true, breakdown: blankHourly, base: null });
        case 'multiDay': return ok({ ok: true, outlook: [{ day_index: 0, date_ts: 1794000000, weather: { kind: null, confidence: null, temperature_c: null, humidity_pct: null } }] });
        case 'baroDecision': return ok({ ok: true, decision: {
          umbrella: { answer: 'Unknown', basis: 'No composed weather kind yet — no answer is invented.' },
          dryWindow: null,
          confidence: { now: null, later: null, words: 'No confidence series yet — no baseline, so no confidence number is invented.' },
        } });
        default: return ok({ ok: true, regions: [], subscriptions: [], places: [], snapshots: [], observations: [], pairs: [], entries: [], trend: [], count: 0, summary: null, comparisons: [] });
      }
    });
    render(<Barograph />);
    fireEvent.click(await screen.findByRole('button', { name: 'World outlook' }));
    expect(await screen.findByText(/No composed weather baseline/)).toBeTruthy();
    expect(screen.queryByText(/Composed outlook/)).toBeNull();
    expect(await screen.findByText(/no confidence number is invented/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/60% conf|\bclear\b/);
    expect(screen.getAllByText(/— no baseline/).length).toBeGreaterThanOrEqual(1);
  });
  it('standing: inlineError spec on every call, raw codes humanised inline', async () => {
    lensRun.mockImplementation((spec: any) => {
      const name = typeof spec === 'string' ? '' : spec.action;
      if (name === 'baroBoard') return Promise.resolve({ data: { ok: false, error: 'missing_inputs' } });
      return ok({ ok: true });
    });
    render(<Barograph />);
    expect(await screen.findByText(/could not be read just now, so nothing is shown in their place/)).toBeTruthy();
    expect(screen.queryByText(/missing_inputs/)).toBeNull();
    for (const call of lensRun.mock.calls) expect(call[0]).toMatchObject({ domain: 'forecast', inlineError: true });
  });
});

describe('saved place removal asks first', () => {
  it('Remove opens an inline ask; Keep cancels; Remove place deletes', async () => {
    render(<Barograph />);
    await screen.findByText(/Composed outlook for/);
    fireEvent.click(screen.getByRole('button', { name: 'Real weather' }));
    const row = (await screen.findByText('Home field')).closest('p') as HTMLElement;
    const { within } = await import('@testing-library/react');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    const deletes = () => lensRun.mock.calls.filter(([s]: any[]) => s?.action === 'baroPlaceDelete').length;
    expect(deletes()).toBe(0);
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Remove Home field?' })).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove place' }));
    await vi.waitFor(() => expect(deletes()).toBe(1));
  });
});
