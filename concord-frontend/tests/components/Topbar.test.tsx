import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

// Mock next/navigation — the title derives from the pathname.
const mockPush = vi.fn();
const nav = vi.hoisted(() => ({ pathname: '/lenses/chat' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({
    push: mockPush,
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// Mock lucide-react — use importOriginal to get all exports, then override with simple components
vi.mock('lucide-react', async (importOriginal) => {
  const React = await import('react');
  const actual = await importOriginal<Record<string, unknown>>();
  const makeMockIcon = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props })
    );
    Icon.displayName = name;
    return Icon;
  };
  const overrides: Record<string, unknown> = {};
  for (const key of Object.keys(actual)) {
    if (key[0] >= 'A' && key[0] <= 'Z' && key !== 'createLucideIcon' && key !== 'default') {
      overrides[key] = makeMockIcon(key);
    }
  }
  return { ...actual, ...overrides };
});

// Mock API client
vi.mock('@/lib/api/client', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({}),
  },
}));

// Mock socket
vi.mock('@/lib/realtime/socket', () => ({
  disconnectSocket: vi.fn(),
  connectSocket: vi.fn(),
  subscribe: vi.fn(() => vi.fn()),
}));

// Mock lens-registry
const MockLensIcon = ({ className }: { className?: string }) => <span data-testid="lens-icon" className={className}>L</span>;
vi.mock('@/lib/lens-registry', () => ({
  LENS_REGISTRY: ['chat', 'music'].map((id) => ({ id, name: id === 'chat' ? 'Chat' : 'Music', description: '', category: 'core', icon: () => null, path: `/lenses/${id}` })),
  isLensVisible: () => true,
  meetsExpertiseGate: () => true,
  getLensById: (id: string) => {
    if (id === 'chat') return { id: 'chat', name: 'Chat', category: 'core', icon: MockLensIcon };
    if (id === 'music') return { id: 'music', name: 'Music', category: 'creative', icon: MockLensIcon };
    return null;
  },
}));

// Mock OfflineIndicator components
vi.mock('@/components/common/OfflineIndicator', () => ({
  SyncStatusDot: ({ status }: { status: string }) => <span data-testid="sync-dot">{status}</span>,
  useOnlineStatus: () => ({ isOnline: true, wasOffline: false }),
}));
vi.mock('@/components/guidance/UndoTimeline', () => ({
  UndoTimeline: ({ onViewFull }: { onViewFull?: () => void }) => (
    <div>
      <p>Recent journal actions</p>
      <button type="button" onClick={onViewFull}>View full trail</button>
    </div>
  ),
}));

// Mock UI store
const mockSetCommandPaletteOpen = vi.fn();
const mockSetSidebarOpen = vi.fn();
const mockUIStoreState: Record<string, unknown> = {
  sidebarCollapsed: false,
  setCommandPaletteOpen: mockSetCommandPaletteOpen,
  activeLens: 'chat',
  setSidebarOpen: mockSetSidebarOpen,
};

vi.mock('@/store/ui', () => ({
  useUIStore: (selector?: (s: Record<string, unknown>) => unknown) => {
    if (typeof selector === 'function') return selector(mockUIStoreState);
    return mockUIStoreState;
  },
}));

import { Topbar } from '@/components/shell/Topbar';
import { GuestProvider } from '@/lib/guest';
import { api } from '@/lib/api/client';

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = 'TestWrapper';
  return Wrapper;
}

describe('Topbar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUIStoreState.sidebarCollapsed = false;
    mockUIStoreState.activeLens = 'chat';
    nav.pathname = '/lenses/chat';
  });

  it('renders the topbar with banner role', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByRole('banner')).toBeInTheDocument();
  });

  it('displays the lens name from the registry for /lenses/<id>', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByText('Chat')).toBeInTheDocument();
  });

  it('wears the open lens: its icon chip and its rail family', () => {
    nav.pathname = '/lenses/music';
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByText('Music')).toBeInTheDocument();
    expect(screen.getByTestId('lens-title-chip')).toBeInTheDocument();
    expect(screen.getByText('Create')).toBeInTheDocument();
    expect(screen.getByTestId('lens-bar-underline')).toBeInTheDocument();
  });

  it('registers its lens-owned slot so a lens can mount its own strip', async () => {
    const { getLensBarSlot } = await import('@/lib/shell/lens-bar-slot');
    const { unmount } = render(<Topbar />, { wrapper: createWrapper() });
    expect(getLensBarSlot()).toBe(screen.getByTestId('lens-bar-slot'));
    unmount();
    expect(getLensBarSlot()).toBeNull();
  });

  it('falls back to the capitalized slug when the lens is not in the registry', () => {
    nav.pathname = '/lenses/custom';
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByText('Custom')).toBeInTheDocument();
  });

  it('keeps routine health and wallet in one disclosure and opens the existing details panel', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { health: { brains: { mode: 'five_brain', onlineCount: 5 } } } });
    const details = vi.fn();
    window.addEventListener('concord:system-status-open', details, { once: true });
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.queryByLabelText(/System health/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Wallet/ })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/api/economy/balance');

    const toggle = screen.getByRole('button', { name: 'Status and tools' });
    fireEvent.click(toggle);
    const health = await screen.findByRole('button', { name: /System health: 5 brains online/ });
    expect(health).toHaveFocus();
    expect(health.title).toContain('Heartbeat is not reported to this account');
    expect(await screen.findByText('Balance unavailable')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Wallet/ })).toHaveAttribute('href', '/lenses/wallet');
    fireEvent.click(health);
    expect(details).toHaveBeenCalledOnce();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('surfaces a real outage before opening the status panel', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { health: { brains: { mode: 'fallback', onlineCount: 0 } } } });
    render(<Topbar />, { wrapper: createWrapper() });
    const toggle = screen.getByRole('button', { name: 'Status and tools' });
    expect(await within(toggle).findByText('Brains offline')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the system health chip ("Brains offline") off the music-only Studio', () => {
    nav.pathname = '/lenses/studio';
    render(<Topbar />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByRole('button', { name: 'Status and tools' }));
    expect(screen.queryByLabelText(/System health/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Brains offline/)).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/api/system/health');
  });

  it('shows "Dashboard" at the root', () => {
    nav.pathname = '/';
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('does not keep the last lens title on a non-lens page', () => {
    mockUIStoreState.activeLens = 'agriculture'; // stale store value
    nav.pathname = '/hub';
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByRole('heading', { name: 'Concord' })).toBeInTheDocument();
    expect(screen.queryByText('Agriculture')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lens-title-chip')).not.toBeInTheDocument();
  });

  it('opens command palette when search button is clicked', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    const searchBtn = screen.getByLabelText('Open command palette');
    expect(searchBtn).toHaveTextContent('⌘K');
    expect(screen.getByRole('link', { name: 'Ask Concord' })).toHaveAttribute('href', '/lenses/chat');
    fireEvent.click(searchBtn);
    expect(mockSetCommandPaletteOpen).toHaveBeenCalledWith(true);
  });

  it('opens recent agent activity and hands the full view to the sidebar', async () => {
    render(<Topbar />, { wrapper: createWrapper() });
    const activity = screen.getByRole('button', { name: 'Agent activity' });
    fireEvent.click(activity);
    expect(await screen.findByRole('dialog', { name: 'Recent agent activity' })).toHaveTextContent('Recent journal actions');
    fireEvent.click(screen.getByRole('button', { name: 'View full trail' }));
    expect(mockSetSidebarOpen).toHaveBeenCalledWith(true, 'activity');
    expect(screen.queryByRole('dialog', { name: 'Recent agent activity' })).toBeNull();
  });

  it('exposes both guest auth controls without a disclosure or member probes', () => {
    nav.pathname = '/hub';
    render(<GuestProvider value><Topbar /></GuestProvider>, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeInTheDocument();
    expect(screen.queryByLabelText('User menu')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Status and tools')).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('renders mobile menu button', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    const menuBtn = screen.getByLabelText('Open navigation menu');
    expect(menuBtn).toBeInTheDocument();

    fireEvent.click(menuBtn);
    expect(mockSetSidebarOpen).toHaveBeenCalledWith(true);
  });

  it('renders user menu button', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    const userMenuBtn = screen.getByLabelText('User menu');
    expect(userMenuBtn).toBeInTheDocument();
  });

  it('shares the signed-in account read between the avatar and account menu', async () => {
    const client = new QueryClient();
    client.setQueryData(['auth-me'], { user: { username: 'River', email: 'river@example.org' } });
    render(<QueryClientProvider client={client}><Topbar /></QueryClientProvider>);
    const trigger = screen.getByRole('button', { name: 'User menu' });
    expect(trigger).toHaveTextContent('R');
    fireEvent.click(trigger);
    expect(await screen.findByText('River')).toBeInTheDocument();
    expect(screen.getByText('river@example.org')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/api/auth/me');
  });

  it('toggles user menu on click', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    const userMenuBtn = screen.getByLabelText('User menu');

    fireEvent.click(userMenuBtn);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByText('System Health')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText('Sign Out')).toBeInTheDocument();
  });

  it('navigates to system health from user menu', () => {
    render(<Topbar />, { wrapper: createWrapper() });

    fireEvent.click(screen.getByLabelText('User menu'));
    fireEvent.click(screen.getByText('System Health'));

    expect(mockPush).toHaveBeenCalledWith('/lenses/resonance');
  });

  it('shows online status on the avatar indicator', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByTitle('Online')).toBeInTheDocument();
  });

  it('keeps trailing controls usable in the header disclosure and restores focus on Escape', () => {
    const extra = vi.fn();
    render(<Topbar trailing={<button onClick={extra}>extra-control</button>} />, { wrapper: createWrapper() });
    const toggle = screen.getByRole('button', { name: 'Status and tools' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const control = screen.getByRole('button', { name: 'extra-control' });
    expect(screen.getByRole('banner')).toContainElement(control);
    fireEvent.keyDown(control, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'extra-control' }));
    expect(extra).toHaveBeenCalledOnce();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('region', { name: 'Status and tools' })).not.toBeInTheDocument();
  });

  it('renders notification bell', () => {
    render(<Topbar />, { wrapper: createWrapper() });
    expect(screen.getByTestId('icon-Bell')).toBeInTheDocument();
  });

  it('closes user menu on Escape key', () => {
    render(<Topbar />, { wrapper: createWrapper() });

    const trigger = screen.getByLabelText('User menu');
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'System Health' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('menuitem', { name: 'Sign Out' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('closes user menu on outside click', () => {
    render(<Topbar />, { wrapper: createWrapper() });

    fireEvent.click(screen.getByLabelText('User menu'));
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
