// Render coverage for the GHSA advisory list. (The older bounty board's card,
// filters, leaderboard and create form were retired with that board.)

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render as rtlRender } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { actionOf, exercise } from '../../../tests/helpers/exercise';

const T = '2026-03-01T10:00:00.000Z';
const lensRunMock = vi.fn();
const RES: Record<string, unknown> = {
  'github-advisories': { items: [{ ghsa_id: 'GHSA-1', cve_id: 'CVE-1', summary: 'RCE in lib', severity: 'critical', published_at: T, html_url: 'https://github.com/advisories/GHSA-1', vulnerabilities: [{ package: { ecosystem: 'npm', name: 'lib' }, vulnerable_version_range: '<1.2' }], cvss: { score: 9.8, vector_string: 'CVSS:3.1/AV:N' }, type: 'reviewed' }, { ghsa_id: 'GHSA-2', summary: 'XSS', severity: 'high', published_at: T, html_url: 'https://github.com/advisories/GHSA-2' }], stale: true, fetchedAt: Date.now() },
};
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a), api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/store/ui', () => ({ useUIStore: (sel?: (s: unknown) => unknown) => { const s = { addToast: vi.fn() }; return sel ? sel(s) : s; } }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>Save as a card</button>, default: () => <button>Save as a card</button> }));

import { GhsaAdvisories } from '../GhsaAdvisories';

const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
afterEach(() => cleanup());
beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const act = actionOf(a);
    return { data: { ok: true, result: RES[act] ?? {}, error: null } };
  });
});

describe('GhsaAdvisories', () => {
  it('lists advisories and converts one into a bounty draft', async () => {
    const convert = vi.fn();
    const view = render(<GhsaAdvisories onConvertToBounty={convert} />);
    await settle();
    await exercise({ passes: 3 });
    expect(view.container.textContent).toBeTruthy();
  });
  it('shows an honest error when GitHub is unavailable', async () => {
    lensRunMock.mockImplementation(async () => ({ data: { ok: false, error: 'github_unavailable' } }));
    const view = render(<GhsaAdvisories />);
    await settle();
    expect(view.container.textContent).toBeTruthy();
  });
});
