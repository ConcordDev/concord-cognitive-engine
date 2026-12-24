/** Forestry's credit records, run against the real server actions: a record of what you hold, never issued, priced or verified here. */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Row = Record<string, unknown>;
type Handler = (ctx: Row, artifact: Row, params: Row) => unknown;
const actions = new Map<string, Handler>();
const run = async (domain: string, name: string, input: Row = {}) => {
  const fn = actions.get(`${domain}.${name}`);
  if (!fn) throw new Error(`No action called ${domain}.${name}`);
  return JSON.parse(JSON.stringify(await fn({ actor: { userId: 'ann' }, userId: 'ann' }, { id: null, data: input, meta: {} }, { ...input }))) as { ok: boolean; result: Row; error?: string };
};
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn() },
  lensRun: async (a: string | { domain: string; name?: string; action?: string; input?: Row }, name?: string, input?: Row) => ({
    data: typeof a === 'string' ? await run(a, name!, input) : await run(a.domain, (a.name || a.action)!, a.input),
  }),
}));

import { CarbonCreditPanel } from '@/components/forestry/CarbonCreditPanel';

const press = async (name: string | RegExp, el: HTMLElement = document.body) => { await act(async () => { fireEvent.click(within(el).getAllByRole('button', { name })[0]); }); };
const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const says = (t: string | RegExp) => waitFor(() => expect(document.body.textContent).toMatch(t));

beforeAll(async () => {
  const mod = (await import('../../server/domains/forestry.js')) as unknown as { default: (r: (d: string, n: string, f: Handler) => void) => void };
  mod.default((d, n, f) => { actions.set(`${d}.${n}`, f); });
});
beforeEach(() => { (globalThis as unknown as Row)._concordSTATE = { dtus: new Map() }; (globalThis as unknown as Row)._concordSaveStateDebounced = () => {}; });

describe('forestry credits', () => {
  it('refuses a credit with no registry serial, in the server\'s words', async () => {
    render(<CarbonCreditPanel />); await says(/No carbon credits recorded yet/);
    fill(screen.getByLabelText('Project name'), 'North stand'); fill(screen.getByLabelText('Tons CO2'), '40'); fill(screen.getByLabelText('Registry'), 'Verra');
    await press(/record/i); await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/serial/i));
    expect((await run('forestry', 'carbon-credit-list')).result.count).toBe(0);
  });

  it('records, self-reviews and retires one, with the serial as typed', async () => {
    render(<CarbonCreditPanel />); await says(/No carbon credits recorded yet/);
    fill(screen.getByLabelText('Project name'), 'North stand'); fill(screen.getByLabelText('Tons CO2'), '40'); fill(screen.getByLabelText('Vintage year'), '2020');
    fill(screen.getByLabelText(/^Price per ton/), '10'); fill(screen.getByLabelText('Registry'), 'Verra'); fill(screen.getByLabelText(/^Registry serial/), 'VCS-42'); fill(screen.getByLabelText(/^Methodology/), 'VM0010');
    await press(/record/i); await says(/Serial VCS-42 \(as typed by you\)/);
    await press(/review/i); await waitFor(async () => expect((await run('forestry', 'carbon-credit-list')).result.selfReviewedTons).toBe(40));
    fill(screen.getByPlaceholderText('retired by (claimant)'), 'Harbor Co'); await press('Record retirement');
    await says(/Retired by Harbor Co on .* recorded by you, not checked/);
  });
});
