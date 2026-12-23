/**
 * The greenhouse gas desk, forestry credits and the Eco calculator, run
 * against the real server actions, so a wrong field name or a wrong sum fails
 * here. Pins what must stay true everywhere carbon is shown: totals are gross,
 * credits sit apart and are never subtracted, and nothing you marked yourself
 * is called verified.
 */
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
// The real guard needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn() },
  lensRun: async (a: string | { domain: string; name?: string; action?: string; input?: Row }, name?: string, input?: Row) => ({
    data: typeof a === 'string' ? await run(a, name!, input) : await run(a.domain, (a.name || a.action)!, a.input),
  }),
}));

import CarbonCalculator from '@/components/eco/CarbonCalculator';
import { CarbonWorkbenchPanel } from '@/components/environment/CarbonWorkbenchPanel';
import { CarbonCreditPanel } from '@/components/forestry/CarbonCreditPanel';
import { ShellPreview } from '@/components/lens/ShellPreview';

const year = String(new Date().getFullYear()), day = `${year}-01-01`;
const press = async (name: string | RegExp, el: HTMLElement = document.body) => { await act(async () => { fireEvent.click(within(el).getAllByRole('button', { name })[0]); }); };
const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const says = (t: string | RegExp) => waitFor(() => expect(document.body.textContent).toMatch(t));
const list = async (name: string, key: string) => ((await run('environment', name)).result[key] as Row[]);
let files: Blob[] = [];
const file = (i = -1) => new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(files.at(i)!); });

beforeAll(async () => {
  const add = (d: string, n: string, f: Handler) => { actions.set(`${d}.${n}`, f); };
  for (const m of [await import('../../server/domains/environment.js'), await import('../../server/domains/forestry.js'), await import('../../server/domains/eco.js')]) (m as unknown as { default: (r: typeof add) => void }).default(add);
  URL.createObjectURL = vi.fn((b: Blob) => { files.push(b); return 'blob:x'; }) as typeof URL.createObjectURL; URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});
beforeEach(() => { (globalThis as unknown as Row)._concordSTATE = { dtus: new Map() }; (globalThis as unknown as Row)._concordSaveStateDebounced = () => {}; files = []; });

// 100 gallons of diesel at EPA's 10.21 kg a gallon is 1.021 tonnes.
const diesel = async () => { const r = await run('environment', 'activities-log', { factorKey: 'diesel_gallon', amount: 100, date: day, facility: 'Depot' }); expect(r.error).toBeUndefined(); };
const desk = async (tab: string) => { render(<CarbonWorkbenchPanel />); await press(tab, screen.getByRole('navigation', { name: 'GHG desk views' })); };

describe('the greenhouse gas desk', () => {
  it('says there is nothing yet, then shows the gross total by scope', async () => {
    const { unmount } = render(<CarbonWorkbenchPanel />);
    await says(/No data yet for/); unmount();
    await diesel(); render(<CarbonWorkbenchPanel />);
    await says(/Gross total\s*1 t/);
    await says(/0% self-reviewed by you .* not verification/);
    expect(document.body.textContent).not.toMatch(/net emissions/i);
  });

  it('records a REC bought elsewhere and retires it', async () => {
    vi.stubGlobal('prompt', () => 'Our 2026 power');
    await desk('RECs'); await says(/No RECs recorded yet/);
    fill(screen.getByPlaceholderText('MWh'), '12'); fill(screen.getByPlaceholderText('$/MWh'), '3'); fill(screen.getByPlaceholderText(/^Certificate #/), 'CERT-1');
    fill(screen.getByLabelText('Technology'), 'wind'); fill(screen.getByLabelText('Registry'), 'M-RETS');
    await press(/Record REC purchase made elsewhere/); await says(/CERT-1.*self-reported/); await says(/\$36/);
    await press('Retire'); await says(/12 \/ 12 MWh retired/); await says(/Our 2026 power/);
    expect((await list('recs-list', 'recs'))[0]).toMatchObject({ mwh: 12, status: 'retired', tech: 'wind' });
  });

  it('records an offset and never takes it off the total', async () => {
    vi.stubGlobal('prompt', () => 'Our choice'); await diesel();
    await desk('Offsets'); await says(/No offsets yet/);
    fill(screen.getByPlaceholderText('Tonnes'), '5'); fill(screen.getByPlaceholderText('Project name'), 'Pine Ridge'); fill(screen.getByPlaceholderText('$/tonne'), '20'); fill(screen.getByPlaceholderText(/^Registry serial/), 'VCS-9');
    fill(screen.getByLabelText('Offset kind'), 'biochar');
    await press(/Record offset purchase made elsewhere/); await says(/Pine Ridge/); await says(/VCS-9 · self-reported/);
    await press('Retire'); await says(/5 \/ 5 t retired/);
    const sum = (await run('environment', 'dashboard-summary')).result;
    expect(sum.ytdTotalCo2eTonnes).toBeCloseTo(1.02, 2); expect(sum.creditsRetiredThisYearTonnes).toBe(5);
  });

  it('exports a disclosure whose rows are the server numbers', async () => {
    await diesel(); await desk('Reports'); await says(/Credits retired \(separate\)/);
    await press('GRI'); await says(/305-1 Direct/);
    await press('Export CSV'); const text = await file();
    expect(text).toContain('"Framework","GRI"'); expect(text).toContain('"Total gross emissions (tCO2e)","1.02"');
    expect(text).toContain('not available — no prior-period data'); expect(text).toMatch(/never subtracted/);
  });

  it('marks a record self-reviewed and keeps the trail', async () => {
    await diesel(); await desk('Audit trail'); await says(/diesel gallon/);
    await act(async () => { fill(screen.getByLabelText('Self-review status'), 'self_reviewed'); });
    await says(/review change not_reviewed → self_reviewed/); await says(/2 events/);
    expect((await list('activities-list', 'activities'))[0].reviewStatus).toBe('self_reviewed');
    expect(document.body.textContent).not.toMatch(/(^|[^-\w])verified/i);
  });

  it('builds an inventory report and exports every line', async () => {
    await diesel(); await desk('GHG inventory');
    fill(screen.getByLabelText('Framework'), 'CDP'); fill(screen.getByPlaceholderText('Organization name'), 'Harbor Co'); fill(screen.getByPlaceholderText('Year'), year);
    await press(/generate/i); await says(/Harbor Co/); await says(/diesel/);
    await press(/scope 2/i);
    await press(/CSV/); const text = await file();
    expect(text.split('\n')).toHaveLength(2); expect(text).toContain('"1","' + day + '","diesel_gallon","100"'); expect(text).toContain('not_reviewed');
    await press(/JSON/); expect(JSON.parse(await file()).summary.grossEmissionsTonnes).toBeCloseTo(1.02, 2);
  });

  it('opens every other desk view on real answers', async () => {
    await desk('Activities');
    for (const [tab, words] of [['Bulk import', /import/i], ['EPA factors', /factor/i], ['Suppliers', /supplier/i], ['Targets', /target/i], ['Projects', /project/i], ['Scenarios', /scenario/i]] as const) {
      await press(tab, screen.getByRole('navigation', { name: 'GHG desk views' })); await says(words);
    }
  });
});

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

describe('the Eco calculator', () => {
  it('asks for a quantity, then shows gross with offsets apart, and saves the gross total', async () => {
    const saved = vi.fn(); render(<CarbonCalculator onSaved={saved} />);
    await press(/calculate|compute/i); await says(/Add at least one activity/);
    fill(screen.getAllByPlaceholderText('qty')[0], '100');
    const adds = screen.getAllByRole('button', { name: /add/i }); fireEvent.click(adds[0]); fireEvent.click(adds[adds.length - 1]);
    await press('Remove activity'); fill(screen.getAllByPlaceholderText('qty')[0], '50');
    fill(screen.getAllByPlaceholderText('qty')[1], '3');
    await press(/calculate|compute/i); await says(/Gross kg CO₂e/); await says(/separate, never subtracted/);
    expect(document.body.textContent).not.toMatch(/net kg|carbon neutral/i);
    fill(screen.getByPlaceholderText(/^Label this snapshot/), 'January'); await press(/Save to footprint trend/);
    await waitFor(() => expect(saved).toHaveBeenCalled()); await says(/Saved to trend/);
    await press('Remove offset'); await says(/No offsets added/);
  });
});

it('shows no top-of-page board on a lens that already has one in its body', () => {
  for (const lensId of ['environment', 'government', 'aviation', 'nonsense', 'toString']) expect(render(<ShellPreview lensId={lensId} />).container.innerHTML).toBe('');
});

it('still shows the wallet board on Crypto, with recorded holdings, and folds away', async () => {
  actions.set('crypto.wallet-list', () => ({ ok: true, result: { wallets: [{ id: 'w1', symbol: 'btc', name: 'Bitcoin', balance: 2, usdValue: 500 }] } }));
  actions.set('crypto.transactions-list', () => ({ ok: true, result: { transactions: [{ id: 't1', kind: 'buy', ticker: 'btc', qty: 2, totalUsd: 500, at: `${day}T00:00:00Z` }] } }));
  render(<ShellPreview lensId="crypto" />);
  await says(/BTC/); await says(/500/);
  await press('Wallet'); expect(document.body.textContent).not.toMatch(/BTC/);
});
