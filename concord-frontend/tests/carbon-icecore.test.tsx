/**
 * Carbon — The Ice Core (2026-12-23): honesty pins for the redesign.
 *  - manifest tier is REAL_WORKSPACE (never a false "Simulated" banner
 *    over real persisted records)
 *  - gross total carries the exact credits line; credits separate
 *  - an unsaved preview never appears in Recent or the core; the
 *    bubble + Recent row appear only after server-confirmed freeze
 *  - bubble area is to scale (diameter ∝ √tonnes)
 *  - factor source/edition shown as stored, no invented retrieval date
 *  - honest empty state
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import IceCore from '@/components/carbon/IceCore';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const YEAR = String(new Date().getFullYear());
const FACTORS = [
  { key: 'diesel_gallon', co2e: 10.21, unit: 'gallon', scope: 1, label: 'Diesel fuel', source: 'EPA GHG EFH 2024 Table 2', edition: 'EPA GHG Emission Factors Hub 2024' },
  { key: 'electricity_kwh_new_york', co2e: 0.125, unit: 'kWh', scope: 2, label: 'Electricity — Upstate NY grid (NYUP only, not NYC/Long Island)', source: 'EPA eGRID2022 Table 1, NYUP total output CO2e 275.4 lb/MWh = 0.125 kg/kWh', edition: 'EPA eGRID2022 (2022 data, released 2024-01-30)' },
];

let saved: Record<string, unknown>[] = [];

function activity(over: Record<string, unknown> = {}) {
  return {
    id: 'act_1', factorKey: 'diesel_gallon', label: 'TEST van diesel', amount: 100,
    unit: 'gallon', scope: 1, co2eKg: 1021, co2eTonnes: 1.02, date: `${YEAR}-01-15`,
    evidenceSource: 'Meter', source: 'EPA GHG EFH 2024 Table 2', status: 'active',
    reviewStatus: 'not_reviewed',
    factor: { co2ePerUnit: 10.21, unit: 'gallon', source: 'EPA GHG EFH 2024 Table 2', edition: 'EPA GHG Emission Factors Hub 2024' },
    loggedAt: `${YEAR}-01-15T12:00:00Z`,
    ...over,
  };
}

function setBackend(initial: Record<string, unknown>[] = []) {
  saved = [...initial];
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string, input: Record<string, unknown> = {}) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    switch (action) {
      case 'emission-factors-list':
        return ok({ factors: FACTORS, provenance: 'Factors are constants compiled into Concord with the edition stated per factor. Concord does not re-fetch them at runtime, so there is no retrieval date to show.' });
      case 'activities-list':
        return ok({ activities: [...saved].reverse(), total: saved.length });
      case 'dashboard-summary':
        return ok({
          currentYear: YEAR, ytdTotalCo2eTonnes: 1.02, ytdScope1: 1.02, ytdScope2: 0, ytdScope3: 0,
          yoyPct: null, yoyPeriod: { likeForLike: true, current: `${YEAR}-01-01 to ${YEAR}-12-23`, prior: `${Number(YEAR) - 1}-01-01 to ${Number(YEAR) - 1}-12-23` },
          creditsRetiredThisYearTonnes: 5, recsRetiredMwh: 0, activityCount: saved.length,
        });
      case 'offsets-list':
        return ok({ offsets: [{ id: 'off_1', tonnes: 5, project: 'TEST forest', registry: 'Verra_VCS', vintage: '2025', serialNumber: 'TEST-1', status: 'retired', retiredAt: `${YEAR}-02-01` }] });
      case 'recs-list': return ok({ recs: [] });
      case 'targets-list': return ok({ targets: [] });
      case 'projects-list': return ok({ projects: [] });
      case 'suppliers-list': return ok({ suppliers: [] });
      case 'audit-trail':
        return ok({ events: [], statusRollup: { not_reviewed: saved.length, in_review: 0, self_reviewed: 0, rejected: 0 }, note: 'Every change kept.' });
      case 'activities-log': {
        const a = activity({
          id: `act_${saved.length + 1}`,
          label: (input.label as string) || 'Diesel fuel',
          amount: input.amount,
          co2eTonnes: Math.round(((input.amount as number) * 10.21) / 10) / 100,
          date: input.date,
        });
        saved.push(a);
        return ok({ activity: a });
      }
      default:
        return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${action}` } });
    }
  });
}

beforeEach(() => setBackend());

describe('carbon ice core — tier + honesty copy', () => {
  it('manifest tier is REAL_WORKSPACE, not SIM_GRADE_A', () => {
    const m = LENS_MANIFESTS.find((x: { domain: string }) => x.domain === 'carbon');
    expect(m).toBeTruthy();
    expect(m.dataTier).toBe('REAL_WORKSPACE');
  });

  it('honest empty state; gross line exact; credits separate', async () => {
    render(<IceCore />);
    expect(await screen.findByText(new RegExp(`No activities frozen in ${YEAR} yet`))).toBeTruthy();
    expect(screen.getByText('Gross emissions. Credits are reported separately and never subtracted.')).toBeTruthy();
    expect(screen.getByText(/Reported separately — never subtracted:/)).toBeTruthy();
    expect(screen.getByText(/Nothing saved in/)).toBeTruthy();
    expect(screen.queryByText(/net emissions/i)).toBeNull();
    expect(screen.queryByText(/\bverified\b/i)).toBeNull();
  });

  it('factor source + edition shown as stored; no invented retrieval date', async () => {
    render(<IceCore />);
    expect(await screen.findByText(/10\.21 kg CO₂e per gallon · EPA GHG EFH 2024 Table 2 · EPA GHG Emission Factors Hub 2024/)).toBeTruthy();
    expect(screen.queryByText(/retrieved today/i)).toBeNull();
    expect(screen.queryByText(/DEFRA/)).toBeNull();
  });
});

describe('carbon ice core — preview vs saved', () => {
  it('preview does not appear in Recent or core until freeze confirms', async () => {
    render(<IceCore />);
    await screen.findByText(/Add an activity/);
    fireEvent.change(screen.getByLabelText(/How much/), { target: { value: '420' } });
    // computed preview: 420 × 10.21 / 1000 = 4.288 t
    expect(await screen.findByText(/= 4\.288 t CO₂e/)).toBeTruthy();
    expect(screen.getByText(/Preview — not saved, not in Recent or the core yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Diesel fuel, 4\.29 t/ })).toBeNull();
    expect(screen.getByText(/Nothing saved in/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Freeze into ${YEAR} layer`) }));
    // after server-confirmed save: bubble + Saved tag + Recent row
    expect(await screen.findByText('✓ Saved')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Nothing saved in/)).toBeNull());
    expect(screen.getAllByText('Diesel fuel').length).toBeGreaterThan(0);
  });

  it('bubble diameter is to scale: 4× the tonnes = 2× the diameter', async () => {
    setBackend([
      activity({ id: 'act_small', label: 'TEST small', co2eTonnes: 1 }),
      activity({ id: 'act_big', label: 'TEST big', co2eTonnes: 4 }),
    ]);
    render(<IceCore />);
    const small = await screen.findByRole('button', { name: /TEST small, 1 t/ });
    const big = screen.getByRole('button', { name: /TEST big, 4 t/ });
    const dSmall = parseFloat((small as HTMLElement).style.width);
    const dBig = parseFloat((big as HTMLElement).style.width);
    expect(dBig / dSmall).toBeCloseTo(2, 1);
  });

  it('corrected original stays visible with drill-mark labelling, excluded from gross', async () => {
    setBackend([
      activity({ id: 'act_orig', label: 'TEST original', co2eTonnes: 1.02, status: 'corrected', correctedById: 'act_fix' }),
      activity({ id: 'act_fix', label: 'TEST original', amount: 40, co2eTonnes: 0.41, supersedesId: 'act_orig' }),
    ]);
    render(<IceCore />);
    expect(await screen.findByRole('button', { name: /corrected — original kept/ })).toBeTruthy();
    // gross counts the correction only
    expect(screen.getByText(/0\.41 t CO₂e/)).toBeTruthy();
  });
});
