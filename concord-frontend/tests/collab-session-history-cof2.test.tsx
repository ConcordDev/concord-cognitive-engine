/**
 * CO-F2 — a session stood "Open" on the surface forever and never
 * reached History, while its stored record read closed (Review 5,
 * Pair 3 Draw 5, 2026-12-03): End Session flips the record's status
 * to 'closed', but CollabHub rendered every session record as a
 * live room and History read a separate 'history' artifact type
 * that nothing ever writes.
 *
 * The cure splits the surface on the record's own status: closed
 * sessions leave Rooms / Mine (and the Rooms count), and History is
 * derived from those same closed records — duration from the end
 * time End Session now stamps on the record. These pins drive the
 * real CollabHub with one open and one closed session record: on
 * the pre-cure Hub the closed room renders as a live card in Rooms
 * and History reports "No session history".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

interface LensDataState {
  items: Array<{ id: string; data: Record<string, unknown>; updatedAt: string }>;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
}
const sessionState: LensDataState = { items: [], isLoading: false, isError: false, error: null };
const sessionRefetch = vi.fn();

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => {
    if (type === 'session') {
      return {
        items: sessionState.items,
        total: sessionState.items.length,
        isLoading: sessionState.isLoading,
        isError: sessionState.isError,
        error: sessionState.error,
        isSeeding: false,
        refetch: sessionRefetch,
        create: vi.fn(() => Promise.resolve({})),
        update: vi.fn(() => Promise.resolve({})),
        remove: vi.fn(() => Promise.resolve({})),
      };
    }
    return {
      items: [], total: 0, isLoading: false, isError: false, error: null, isSeeding: false,
      refetch: vi.fn(),
      create: vi.fn(() => Promise.resolve({})), update: vi.fn(() => Promise.resolve({})), remove: vi.fn(() => Promise.resolve({})),
    };
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: { queryKey?: unknown[] }) => {
    const key = Array.isArray(opts?.queryKey) ? opts.queryKey[0] : undefined;
    if (key === 'collab-invitations') {
      return { data: { invitations: [], total: 0 }, isLoading: false, isError: false, error: null, refetch: vi.fn() };
    }
    return { data: { collabs: [] }, isLoading: false, isError: false, error: null, refetch: vi.fn() };
  },
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false }),
  useCreateArtifact: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: { collabs: [] } })), post: vi.fn(() => Promise.resolve({ data: {} })), put: vi.fn(() => Promise.resolve({ data: {} })), delete: vi.fn(() => Promise.resolve({ data: {} })) },
  apiHelpers: { lens: { runDomain: vi.fn(() => Promise.resolve({ data: { ok: true, result: {} } })) }, artistry: { blobs: { upload: vi.fn() } } },
  lensRun: vi.fn(() => Promise.resolve({ data: { ok: true, result: null } })),
  isForbidden: () => false,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', username: 'me', email: 'm@x', role: 'user' } }) }));
const addToast = vi.fn();
vi.mock('@/store/ui', () => ({ useUIStore: { getState: () => ({ addToast }) } }));
vi.mock('@/lib/realtime/socket', () => {
  const socket = { emit: vi.fn(), on: vi.fn(), off: vi.fn() };
  return { getSocket: () => socket };
});
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', { 'data-testid': 'lens-shell' }, children) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/social/SharedSessionChat', () => ({ SharedSessionChat: () => null }));
vi.mock('@/components/collab/WorkspaceRoster', () => ({ WorkspaceRoster: () => null }));
vi.mock('@/components/collab/CollabActionPanel', () => ({ CollabActionPanel: () => null }));
vi.mock('@/components/collab/CollabDocWorkspace', () => ({ CollabDocWorkspace: () => null }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children) }));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, { get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]) });
});

import { CollabHub } from '@/components/collab/CollabHub';
import { api, lensRun } from '@/lib/api/client';

const HOUR = 3_600_000;
const ENDED = Date.parse('2026-12-03T16:00:00Z');

function sessionItem(id: string, name: string, status: string, extra: Record<string, unknown> = {}) {
  const host = { id: 'me', name: 'me', avatar: 'bg-red-500', role: 'host', online: true };
  return {
    id,
    updatedAt: new Date(ENDED).toISOString(),
    data: {
      name,
      projectType: 'design',
      host,
      participants: [host],
      status,
      privacy: 'public',
      genre: [],
      maxCapacity: 6,
      description: '',
      startedAt: ENDED - HOUR,
      ...extra,
    },
  };
}

beforeEach(() => {
  sessionState.items = [
    sessionItem('s_live', 'Live Room', 'open'),
    sessionItem('s_done', 'Wrapped Room', 'closed', { endedAt: ENDED, filesShared: 2 }),
  ];
});
afterEach(() => { cleanup(); });

describe('CO-F2 — the surface follows the store', () => {
  it('Rooms lists only the live session; the closed one is not a live card', async () => {
    const { getByText, queryByText } = render(<CollabHub />);
    await waitFor(() => expect(getByText('Live Room')).toBeInTheDocument());
    expect(queryByText('Wrapped Room')).toBeNull();
    expect(getByText(/Rooms · 1/)).toBeInTheDocument();
  });

  it('History shows the closed session with its real duration', async () => {
    const { getByText, queryByText } = render(<CollabHub />);
    await waitFor(() => expect(getByText('Live Room')).toBeInTheDocument());
    fireEvent.click(getByText(/History/));
    await waitFor(() => expect(getByText('Wrapped Room')).toBeInTheDocument());
    expect(queryByText('No session history')).toBeNull();
    expect(getByText('1h 0m')).toBeInTheDocument();
  });

  it('End Session closes through the sessionClose macro, not a raw PUT', async () => {
    const { getByText, findByText } = render(<CollabHub />);
    await waitFor(() => expect(getByText('Live Room')).toBeInTheDocument());
    fireEvent.click(getByText('Live Room'));
    fireEvent.click(await findByText('End Session'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith(
      'collab',
      'sessionClose',
      expect.objectContaining({ sessionId: 's_live' }),
    ));
    expect(api.put).not.toHaveBeenCalled();
  });
});
