/**
 * FIX-society-008: the population series selected by its World Bank
 * code (SP.POP.TOTL) slipped past the alias-only guard, leaving the
 * per-capita and inflation-adjusted toggles enabled on a headcount.
 * Both spellings now disable the toggles.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import { DataExplorer } from '@/components/society/DataExplorer';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      result: {
        indicators: { population: 'SP.POP.TOTL' },
        country: 'USA',
        indicator: 'SP.POP.TOTL',
        alias: null,
        series: [{ year: 2020, value: 331511512 }],
        points: 1,
        first: { year: 2020, value: 331511512 },
        last: { year: 2020, value: 331511512 },
        transforms: [],
        min: 331511512,
        max: 331511512,
        matches: [],
      },
    }),
  })));
});

describe('society population transform toggles (FIX-society-008)', () => {
  it('disables per-capita and inflation toggles for SP.POP.TOTL', async () => {
    render(<DataExplorer />);
    fireEvent.click(await screen.findByRole('button', { name: /chart/i }));
    const picker = await screen.findByPlaceholderText(/alias \(gdp\) or WB code/);
    fireEvent.change(picker, { target: { value: 'SP.POP.TOTL' } });
    const perCapita = await screen.findByLabelText(/per-capita/);
    const inflation = await screen.findByLabelText(/inflation-adjusted/);
    expect((perCapita as HTMLInputElement).disabled).toBe(true);
    expect((inflation as HTMLInputElement).disabled).toBe(true);
  });
});
