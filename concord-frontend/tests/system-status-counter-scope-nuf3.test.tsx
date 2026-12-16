// @vitest-environment jsdom
/**
 * NU-F3 — the failed-request counter counts business-rule refusals
 * (Pair 3, Draw 7).
 *
 * R5's walk: every honest refusal in the neuro sitting (no events ·
 * epoch out of bounds · recording too short · too few channels)
 * incremented the System Status counter 1 → 5, whose own label scopes
 * it to "server errors, timeouts, network failures" — none of which
 * an answered business refusal is. Mechanism at source: lens refusals
 * are recorded in the request-error store at their 4xx status, and
 * SystemStatus's critical filter fell through to `return true` for
 * every status it did not explicitly suppress (400/409/422 included).
 *
 * Cure (components/common/SystemStatus.tsx): the filter IS the
 * label's scope — no status (network), 5xx (server error), 408/504
 * (timeout), plus entries recorded by name as handler defects
 * (a genuine server defect, whatever its HTTP status). Answered 4xx
 * business refusals are not counted. On the pristine filter the
 * refusal assertions below fail (the badge counts them).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

vi.mock('lucide-react', () => ({
  Wifi: ({ className }: { className?: string }) => <span data-testid="wifi-icon" className={className} />,
  WifiOff: ({ className }: { className?: string }) => <span data-testid="wifi-off-icon" className={className} />,
  Shield: ({ className }: { className?: string }) => <span data-testid="shield-icon" className={className} />,
  AlertTriangle: ({ className }: { className?: string }) => <span data-testid="alert-icon" className={className} />,
  ChevronDown: ({ className }: { className?: string }) => <span data-testid="chevron-down" className={className} />,
  ChevronUp: ({ className }: { className?: string }) => <span data-testid="chevron-up" className={className} />,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | boolean | undefined | null)[]) => args.filter(Boolean).join(' '),
}));

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: { ok: true, version: '5.0.0' } }) },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: { ok: true, version: '5.0.0', infrastructure: { auth: { mode: 'jwt' } } },
    isError: false, isPending: false, isFetched: true, error: null,
  }),
}));

const mockUIStoreState = {
  requestErrors: [] as Record<string, unknown>[],
  clearRequestErrors: vi.fn(),
  authPosture: { mode: 'jwt', usesJwt: true, usesApiKey: false },
};

vi.mock('@/store/ui', () => ({
  useUIStore: (selector: (s: Record<string, unknown>) => unknown) => selector(mockUIStoreState as unknown as Record<string, unknown>),
}));

vi.mock('@/hooks/useClientConfig', () => ({
  useClientConfig: () => ({ poll: { systemStatusMs: 30000, connectionStatusMs: 20000 } }),
}));

import { SystemStatus, SYSTEM_STATUS_OPEN_EVENT } from '@/components/common/SystemStatus';

const entry = (over: Record<string, unknown>) => ({
  id: `err-${Math.random().toString(36).slice(2, 8)}`,
  at: new Date().toISOString(),
  method: 'POST', path: '/api/lens/run',
  message: 'refusal', reason: 'refusal',
  ...over,
});

function openStatus() {
  act(() => { window.dispatchEvent(new Event(SYSTEM_STATUS_OPEN_EVENT)); });
}

describe('NU-F3 — the System Status counter keeps its label\'s scope', () => {
  beforeEach(() => { mockUIStoreState.requestErrors = []; });

  it('answered business refusals (400 / 409 / 422) do NOT count', () => {
    mockUIStoreState.requestErrors = [
      entry({ status: 400, message: 'All candidate epochs were rejected or out of bounds.', reason: 'All candidate epochs were rejected or out of bounds.' }),
      entry({ status: 422, message: 'Recording too short for time-frequency analysis.', reason: 'Recording too short for time-frequency analysis.' }),
      entry({ status: 409, message: 'insufficient_balance', reason: 'insufficient_balance' }),
      entry({ status: 400, message: 'Recording has no event markers to epoch around.', reason: 'Recording has no event markers to epoch around.' }),
    ];
    const { container } = render(<SystemStatus />);
    // Healthy + nothing in scope: the corner stays silent, no badge.
    expect(container.innerHTML).toBe('');
    openStatus();
    expect(screen.queryByText('Recent Errors')).toBeNull();
  });

  it('server errors, timeouts and network failures still count (guard)', () => {
    mockUIStoreState.requestErrors = [
      entry({ status: 500, message: 'boom', reason: 'boom' }),
      entry({ status: 504, message: 'gateway timeout', reason: 'gateway timeout' }),
      entry({ status: undefined, message: 'Network Error', reason: 'Network Error' }),
    ];
    render(<SystemStatus />);
    expect(screen.getByText('3')).toBeInTheDocument();
    fireEvent.click(screen.getByText('System Status').closest('button')!);
    expect(screen.getByText('Recent Errors')).toBeInTheDocument();
    expect(screen.getByText(/3 failed requests recorded/)).toBeInTheDocument();
  });

  it('a recorded handler defect counts even at a 4xx status (guard)', () => {
    mockUIStoreState.requestErrors = [
      entry({ status: 400, message: 'epochData failed inside the server (invalid_input/type_error)', reason: 'handler_defect' }),
    ];
    render(<SystemStatus />);
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('a refusal beside a real failure counts only the failure', () => {
    mockUIStoreState.requestErrors = [
      entry({ status: 400, message: 'All candidate epochs were rejected or out of bounds.', reason: 'All candidate epochs were rejected or out of bounds.' }),
      entry({ status: 500, message: 'boom', reason: 'boom' }),
    ];
    render(<SystemStatus />);
    expect(screen.getByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getByText('System Status').closest('button')!);
    expect(screen.getByText(/1 failed request recorded/)).toBeInTheDocument();
    expect(screen.queryByText(/out of bounds/)).toBeNull();
  });
});
