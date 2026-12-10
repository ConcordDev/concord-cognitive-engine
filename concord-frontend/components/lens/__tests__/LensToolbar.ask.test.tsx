// Audit finding 9 — Ask honesty (FIX-market-007).
//
// "Ask about {lens}" used to be a plain link to /lenses/chat?context={lens}
// — a full navigation away from the lens, and the question (and the lens's
// own state) was lost. The lens already mounts an in-lens Agent panel
// (LensAgentFab, scoped to the lens) reachable through the lens dock's
// 'agent' tool, which the toolbar menu already lists. So Ask now opens
// that panel in place. Only when the agent tool is not mounted does Ask
// fall back to the chat-lens link (which still carries the lens context).
//
// Runs at desk/CI (no frontend node_modules on this VM).

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { lens: { list: vi.fn(async () => ({ data: { items: [{ id: 'a' }], total: 42 } })) } },
}));
vi.mock('@/components/common/ExportMenu', () => ({ ExportMenu: () => <button>export-menu</button> }));
vi.mock('@/components/lens/ContentPublisher', () => ({ ContentPublisher: () => <button>publisher</button> }));
vi.mock('@/components/conkay/conkayInitiativeStore', () => ({ useConkayInitiativeStore: (sel: (s: { pending: unknown[] }) => unknown) => sel({ pending: [] }) }));

import { LensToolbar } from '../LensToolbar';
import { useLensTool } from '@/lib/lens-dock';

const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });

afterEach(() => { cleanup(); });
beforeEach(() => { vi.useRealTimers(); });

describe('LensToolbar Ask (finding 9)', () => {
  function Tools({ withAgent, onAgentOpen }: { withAgent: boolean; onAgentOpen: () => void }) {
    // The in-lens Agent panel registers itself on the lens dock like this
    // (LensAgentFab does the same via useLensTool('agent', ...)).
    useLensTool('agent', onAgentOpen, withAgent);
    return <LensToolbar domain="market" domainLabel="Market" />;
  }

  it('Ask opens the in-lens agent panel instead of navigating away', async () => {
    const onAgentOpen = vi.fn();
    render(<Tools withAgent onAgentOpen={onAgentOpen} />);
    await settle();
    const trigger = screen.getByLabelText('Lens tools');
    await act(async () => { fireEvent.click(trigger); });
    await settle();
    const ask = screen.queryAllByRole('menuitem').find((x) => /Ask about Market/.test(x.textContent || ''));
    expect(ask).toBeDefined();
    // It must be a button (opens the panel), not a link (navigates away).
    expect(ask?.tagName).toBe('BUTTON');
    await act(async () => { fireEvent.click(ask!); });
    expect(onAgentOpen).toHaveBeenCalledTimes(1);
  });

  it('Ask falls back to the chat-lens link when the agent tool is not mounted', async () => {
    render(<Tools withAgent={false} onAgentOpen={() => {}} />);
    await settle();
    const trigger = screen.getByLabelText('Lens tools');
    await act(async () => { fireEvent.click(trigger); });
    await settle();
    const ask = screen.queryAllByRole('menuitem').find((x) => /Ask about Market/.test(x.textContent || ''));
    expect(ask).toBeDefined();
    expect(ask?.tagName).toBe('A');
    expect(ask?.getAttribute('href')).toBe('/lenses/chat?context=market');
  });
});
