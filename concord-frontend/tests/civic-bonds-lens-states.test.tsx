/**
 * /lenses/civic-bonds — four-UX-state contract.
 *
 * Pins that the civic-bonds lens renders genuine loading (role=status,
 * aria-busy) / error (role=alert + a working Retry) / empty / ready states
 * against the real `civic_bonds` macro surface (driven by a mocked lensRun
 * standing in for POST /api/lens/run → the civic_bonds domain), plus a11y
 * (the pledge input + the pledge/vote/fund buttons carry accessible names) and
 * the disabled coming-soon note (kill-switch off).
 *
 * No fabricated data: every state is driven by the exact shapes the
 * civic_bonds.{list,pledge,vote,fund} macros return.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, act, fireEvent, waitFor, within } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'tester' } }) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

// The toast store — stub addToast so success/error paths are observable and
// hermetic (no real zustand store / DOM toast rendering needed).
const addToastMock = vi.fn();
vi.mock('@/store/ui', () => ({
  useUIStore: (selector: (s: { addToast: typeof addToastMock }) => unknown) =>
    selector({ addToast: addToastMock }),
}));

// LensShell is a presentational wrapper — stub to keep the render focused.
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import CivicBondsLens from '@/app/lenses/civic-bonds/page';

const BOND = {
  id: 'b_1',
  world_id: 'concordia-hub',
  realm_id: null,
  title: 'New Aqueduct',
  description: 'Fund the eastern aqueduct.',
  status: 'voting',
  target_amount: 1000,
  current_pledged: 1200,
  denomination: 100,
  funding_gate_pct: 1.1,
  return_rate: 0.05,
  votes_for: 3,
  votes_against: 1,
  labor_source: 'guild',
};

beforeEach(() => {
  lensRunMock.mockReset();
  addToastMock.mockClear();
});

describe('civic-bonds lens — four UX states', () => {
  it('LOADING: shows a role=status / aria-busy notice while the list is in flight', async () => {
    // list never resolves → stuck loading.
    lensRunMock.mockImplementation(() => new Promise(() => {}));
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    const loading = view!.getByTestId('civic-bonds-loading');
    expect(loading).toBeInTheDocument();
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading).toHaveAttribute('aria-busy', 'true');
  });

  it('EMPTY: shows an honest empty state once the list loads with no bonds', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { ok: true, bonds: [] } } });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-empty')).toBeInTheDocument());
    expect(view!.getByTestId('civic-bonds-empty').textContent).toMatch(/no civic bonds/i);
    expect(view!.getByLabelText('Refresh civic bonds')).toBeInTheDocument();
    // INC-SWEEP F3 — create form is present even when the list is empty.
    expect(view!.getByTestId('civic-bonds-create')).toBeInTheDocument();
    expect(view!.getByTestId('civic-bonds-create-submit')).toBeDisabled();
  });

  // INC-SWEEP F3 — blank/whitespace title stays gated; create through the UI
  // lists the bond; Open moves proposed → voting.
  it('CREATE: blank and whitespace titles keep Create disabled (no post)', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { ok: true, bonds: [] } } });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-create')).toBeInTheDocument());

    const submit = view!.getByTestId('civic-bonds-create-submit');
    expect(submit).toBeDisabled();
    await act(async () => {
      fireEvent.change(view!.getByLabelText('Bond title'), { target: { value: '   ' } });
    });
    expect(submit).toBeDisabled();
    expect(lensRunMock.mock.calls.filter((c) => c[1] === 'create')).toHaveLength(0);
  });

  it('CREATE: submitting a titled drive calls create and lists the returned bond', async () => {
    const created = { ...BOND, id: 'b_new', title: 'Sweep bridge', status: 'proposed', current_pledged: 0, votes_for: 0, votes_against: 0 };
    let listed: typeof BOND[] = [];
    lensRunMock.mockImplementation((_d: string, action: string, input?: Record<string, unknown>) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: listed } } });
      if (action === 'create') {
        listed = [created];
        return Promise.resolve({ data: { result: { ok: true, bondId: created.id } } });
      }
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: true, scopes: [] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-create')).toBeInTheDocument());

    await act(async () => {
      fireEvent.change(view!.getByLabelText('Bond title'), { target: { value: 'Sweep bridge' } });
    });
    expect(view!.getByTestId('civic-bonds-create-submit')).not.toBeDisabled();
    await act(async () => { fireEvent.click(view!.getByTestId('civic-bonds-create-submit')); });

    await waitFor(() =>
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'create' && c[2]?.title === 'Sweep bridge')).toBe(true),
    );
    await waitFor(() => expect(view!.getByText('Sweep bridge')).toBeInTheDocument());
    expect(view!.getByLabelText('Open Sweep bridge for voting')).toBeInTheDocument();
  });

  it('OPEN: moves a proposed bond into voting via civic_bonds.open', async () => {
    const proposed = { ...BOND, status: 'proposed', current_pledged: 0, votes_for: 0, votes_against: 0 };
    let bonds = [proposed];
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds } } });
      if (action === 'open') {
        bonds = [{ ...proposed, status: 'voting' }];
        return Promise.resolve({ data: { result: { ok: true } } });
      }
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: true, scopes: [] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByText('New Aqueduct')).toBeInTheDocument());
    // the status filter <select> now repeats each status as an option; pin the card's status pill
    expect(within(view!.getByTestId('civic-bonds-list')).getByText('proposed')).toBeInTheDocument();

    await act(async () => { fireEvent.click(view!.getByLabelText('Open New Aqueduct for voting')); });
    await waitFor(() =>
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'open' && c[2]?.bondId === 'b_1')).toBe(true),
    );
    await waitFor(() => expect(within(view!.getByTestId('civic-bonds-list')).getByText('voting')).toBeInTheDocument());
    expect(view!.queryByLabelText('Open New Aqueduct for voting')).not.toBeInTheDocument();
    expect(view!.getByLabelText('Vote for New Aqueduct')).toBeInTheDocument();
  });

  it('CANCEL: confirms, then cancels a drive the user created', async () => {
    const proposed = { ...BOND, status: 'proposed', current_pledged: 0, votes_for: 0, votes_against: 0 };
    let bonds = [proposed];
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds } } });
      if (action === 'cancel') {
        bonds = [{ ...proposed, status: 'cancelled' }];
        return Promise.resolve({ data: { result: { ok: true } } });
      }
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: true, scopes: [] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByText('New Aqueduct')).toBeInTheDocument());
    await act(async () => { fireEvent.click(view!.getByLabelText('Cancel New Aqueduct')); });
    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'cancel' && c[2]?.bondId === 'b_1')).toBe(true),
    );
    await waitFor(() => expect(within(view!.getByTestId('civic-bonds-list')).getByText('cancelled')).toBeInTheDocument());
    confirm.mockRestore();
  });

  it('DISABLED: shows the coming-soon note when the kill-switch is off', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { ok: false, reason: 'disabled' } } });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-disabled')).toBeInTheDocument());
    expect(view!.getByTestId('civic-bonds-disabled').textContent).toMatch(/coming soon/i);
  });

  it('READY: renders real active bonds with accessible pledge / vote controls', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { ok: true, bonds: [BOND] } } });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());
    expect(view!.getByText('New Aqueduct')).toBeInTheDocument();
    // a11y: input + buttons carry accessible names.
    expect(view!.getByLabelText('Pledge amount (sparks)')).toBeInTheDocument();
    expect(view!.getByLabelText('Pledge to New Aqueduct')).toBeInTheDocument();
    expect(view!.getByLabelText('Vote for New Aqueduct')).toBeInTheDocument();
    expect(view!.getByLabelText('Vote against New Aqueduct')).toBeInTheDocument();
    // gate cleared (1200 >= 1000 * 1.1) → Fund button shows.
    expect(view!.getByLabelText('Fund New Aqueduct')).toBeInTheDocument();
  });

  it('READY → ACTION: a successful pledge fires a success toast and re-lists', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());

    const before = lensRunMock.mock.calls.filter((c) => c[1] === 'list').length;
    await act(async () => { fireEvent.click(view!.getByLabelText('Pledge to New Aqueduct')); });

    await waitFor(() =>
      expect(addToastMock).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })),
    );
    const after = lensRunMock.mock.calls.filter((c) => c[1] === 'list').length;
    expect(after).toBeGreaterThan(before); // re-listed after the action
  });

  it('LEDGER: expanding shows the real per-pledge + milestone ledger via the ledger macro', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] } } });
      if (action === 'ledger') return Promise.resolve({
        data: {
          result: {
            ok: true,
            pledges: [{ id: 'pl_1', entity_kind: 'player', entity_id: 'u_42', amount: 500, status: 'escrowed' }],
            milestones: [{ idx: 0, description: 'Lay foundation', release_pct: 0.5, status: 'complete' }],
          },
        },
      });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());

    await act(async () => { fireEvent.click(view!.getByLabelText('Show public ledger for New Aqueduct')); });
    await waitFor(() => expect(lensRunMock.mock.calls.some((c) => c[1] === 'ledger' && c[2]?.bondId === 'b_1')).toBe(true));
    await waitFor(() => expect(view!.getByTestId('civic-bond-ledger-b_1')).toBeInTheDocument());
    expect(view!.getByText(/u_42/)).toBeInTheDocument();
    expect(view!.getByText(/500 sparks · escrowed/)).toBeInTheDocument();
    expect(view!.getByText(/Lay foundation/)).toBeInTheDocument();
  });

  it('UNPLEDGE: arms first (FIX-civic-bonds-009), then calls the real unpledge macro and re-lists', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());

    // First click only arms the confirm — the macro must not fire yet.
    await act(async () => { fireEvent.click(view!.getByLabelText('Refund my pledge to New Aqueduct')); });
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'unpledge')).toBe(false);
    await act(async () => { fireEvent.click(view!.getByLabelText('Confirm refund of my pledge to New Aqueduct')); });
    await waitFor(() => expect(lensRunMock.mock.calls.some((c) => c[1] === 'unpledge' && c[2]?.bondId === 'b_1')).toBe(true));
    await waitFor(() => expect(addToastMock).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));
  });

  // INC-SWEEP F2 — 400s put the server reason on envelope.error (result null).
  // Status line + toast must surface insufficient_sparks / not_open_for_pledges /
  // no_pledge, never "failed" / "unknown error".
  it('REJECTED PLEDGE: surfaces the real server reason from envelope.error', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] }, error: null } });
      if (action === 'pledge') {
        return Promise.resolve({
          data: { ok: false, result: null, error: 'insufficient_sparks' },
        });
      }
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());

    await act(async () => { fireEvent.click(view!.getByLabelText('Pledge to New Aqueduct')); });

    await waitFor(() => {
      const statusLine = view!.container.querySelector('[role="status"][aria-live="polite"]');
      expect(statusLine?.textContent).toMatch(/pledge:\s*insufficient_sparks/);
    });
    expect(addToastMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: 'pledge failed: insufficient_sparks' }),
    );
  });

  it('ERROR: shows role=alert + a Retry that re-issues the list call', async () => {
    let calls = 0;
    lensRunMock.mockImplementation(() => {
      calls += 1;
      return Promise.reject(new Error('network down'));
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });

    await waitFor(() => expect(view!.getByTestId('civic-bonds-error')).toBeInTheDocument());
    expect(view!.getByTestId('civic-bonds-error')).toHaveAttribute('role', 'alert');
    expect(view!.getByTestId('civic-bonds-error').textContent).toMatch(/failed to load/i);

    const before = calls;
    await act(async () => { fireEvent.click(view!.getByLabelText('Retry loading civic bonds')); });
    expect(calls).toBeGreaterThan(before);
  });

  // Checklist item 7 (docs/lens-specs/civic-bonds-capability-map.md): the
  // restricted spillover fund needs a real per-scope selector, fed by the
  // civic_bonds.scopes macro (the canonical GOVERNANCE_SCOPES hierarchy),
  // not a free-text field or an invented list.
  const SPILLOVER_BY_SCOPE: Record<string, number> = {
    town: 120, city: 4500, county: 900, state: 0, national: 15000, international: 2,
  };
  const GOVERNANCE_SCOPES = ['town', 'city', 'county', 'state', 'national', 'international'];

  function mockScopedSpillover() {
    lensRunMock.mockImplementation((_d: string, action: string, input?: Record<string, unknown>) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] } } });
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: true, scopes: GOVERNANCE_SCOPES } } });
      if (action === 'spillover') {
        const scope = String(input?.scope);
        return Promise.resolve({ data: { result: { ok: true, amount: SPILLOVER_BY_SCOPE[scope] ?? 0 } } });
      }
      return Promise.resolve({ data: { result: { ok: true } } });
    });
  }

  it('SPILLOVER: renders a real GOVERNANCE_SCOPES picker and the real balance for the default scope', async () => {
    mockScopedSpillover();
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-spillover')).toBeInTheDocument());

    const select = view!.getByLabelText('Spillover fund scope') as HTMLSelectElement;
    // every option is a real GOVERNANCE_SCOPES tier — no invented values.
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).toEqual(GOVERNANCE_SCOPES);

    // defaults to 'city' (present in the fetched scopes) and shows its real balance.
    expect(select.value).toBe('city');
    await waitFor(() =>
      expect(view!.getByTestId('civic-bonds-spillover-balance').textContent).toMatch(/4,500 sparks/),
    );
  });

  it('SPILLOVER: changing scope re-queries the real macro and updates the displayed balance', async () => {
    mockScopedSpillover();
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-spillover')).toBeInTheDocument());
    await waitFor(() =>
      expect(view!.getByTestId('civic-bonds-spillover-balance').textContent).toMatch(/4,500 sparks/),
    );

    const select = view!.getByLabelText('Spillover fund scope') as HTMLSelectElement;
    await act(async () => { fireEvent.change(select, { target: { value: 'town' } }); });

    await waitFor(() =>
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'spillover' && c[2]?.scope === 'town')).toBe(true),
    );
    await waitFor(() =>
      expect(view!.getByTestId('civic-bonds-spillover-balance').textContent).toMatch(/120 sparks/),
    );
    // a scope with a genuinely zero balance renders the real zero, not a placeholder.
    await act(async () => { fireEvent.change(select, { target: { value: 'state' } }); });
    await waitFor(() =>
      expect(view!.getByTestId('civic-bonds-spillover-balance').textContent).toMatch(/0 sparks/),
    );
  });

  it('SPILLOVER: hides the panel honestly (no fake picker) when the scopes fetch is disabled', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [BOND] } } });
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: false, reason: 'disabled' } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-list')).toBeInTheDocument());
    expect(view!.queryByTestId('civic-bonds-spillover')).not.toBeInTheDocument();
  });
});
