import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const subLensTree = vi.fn();

// Mock next/navigation
const mockPathname = vi.fn().mockReturnValue('/');
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
}));

// Mock next/link
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [key: string]: unknown }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

// Mock UI store
const mockUIStore = {
  sidebarCollapsed: false,
  setSidebarCollapsed: vi.fn(),
  sidebarOpen: false,
  setSidebarOpen: vi.fn(),
  userRole: 'sovereign' as 'sovereign' | 'user',
};

vi.mock('@/store/ui', () => ({
  useUIStore: (pick?: (s: typeof mockUIStore) => unknown) => (pick ? pick(mockUIStore) : mockUIStore),
}));

// Mock lens-registry
vi.mock('@/lib/lens-registry', () => ({
  CORE_LENSES: [
    { id: 'chat', name: 'Chat', path: '/lenses/chat', icon: () => <span data-testid="icon-chat">C</span>, color: 'neon-cyan', absorbedLensIds: ['finance'] },
    { id: 'board', name: 'Board', path: '/lenses/board', icon: () => <span data-testid="icon-board">B</span>, color: 'neon-blue', absorbedLensIds: [] },
    { id: 'graph', name: 'Graph', path: '/lenses/graph', icon: () => <span data-testid="icon-graph">G</span>, color: 'neon-purple', absorbedLensIds: [] },
    { id: 'code', name: 'Code', path: '/lenses/code', icon: () => <span data-testid="icon-code">Co</span>, color: 'neon-yellow', absorbedLensIds: [] },
    { id: 'studio', name: 'Studio', path: '/lenses/studio', icon: () => <span data-testid="icon-studio">S</span>, color: 'neon-green', absorbedLensIds: [] },
  ],
  getAbsorbedLenses: (coreId: string) => {
    if (coreId === 'chat') {
      return [{ id: 'finance', name: 'Finance', path: '/lenses/finance', tabLabel: 'Finance', icon: () => <span>F</span> }];
    }
    return [];
  },
  getExtensionLenses: () => [
    { id: 'ext1', name: 'Extension 1', path: '/lenses/ext1', category: 'tools', icon: () => <span>E1</span>, description: 'First extension', keywords: [] },
  ],
  getExtensionsByCategory: () => [
    {
      category: 'Tools',
      color: 'text-neon-cyan',
      lenses: [
        { id: 'ext1', name: 'Extension 1', path: '/lenses/ext1', category: 'tools', icon: () => <span>E1</span>, description: 'First extension', keywords: [] },
      ],
    },
  ],
  getLensById: (id: string) => {
    if (id === 'ext1') return { id: 'ext1', name: 'Extension 1', path: '/lenses/ext1', category: 'tools', description: 'First extension', keywords: ['tool'] };
    return undefined;
  },
  isLensVisible: () => true,
  getSubLensTree: () => subLensTree(),
  type: { CoreLensConfig: {}, LensEntry: {} },
}));

// Mock cn utility
vi.mock('@/lib/utils', () => ({
  cn: (...args: (string | boolean | undefined | null)[]) => args.filter(Boolean).join(' '),
}));

// RailAccount (search / bell / theme / sessions / avatar) has its own data
// hooks; stub it here — the sidebar test covers navigation.
vi.mock('@/components/shell/RailAccount', () => ({
  RailAccount: ({ expanded }: { expanded: boolean }) => <div data-testid="rail-account" data-expanded={String(expanded)} />,
  TOGGLE_SESSIONS_EVENT: 'concord:toggle-sessions',
}));

import { Sidebar } from '@/components/shell/Sidebar';

const TREE = [
  { id: 'trades', children: [{ id: 'trades.electrical' }, { id: 'trades.hvac-service' }] },
  { id: 'lonely', children: [] },
];

function openSubLenses() {
  fireEvent.click(screen.getByRole('button', { name: /Sub-Lenses/ }));
}

describe('Sidebar — sub-lens tree and launcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockUIStore.sidebarCollapsed = false;
    mockUIStore.sidebarOpen = false;
    mockUIStore.userRole = 'sovereign';
    mockPathname.mockReturnValue('/');
    subLensTree.mockResolvedValue(TREE);
  });

  it('launcher shows nothing until the app drawer is opened; without it the full directory is on the page', () => {
    const { unmount } = render(<Sidebar launcher />);
    expect(screen.queryByLabelText('Main navigation')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    render(<Sidebar />);
    expect(screen.getByLabelText('Main navigation')).toBeTruthy();
  });

  it('the Sub-Lenses section is collapsed by default and loads the tree on open', async () => {
    render(<Sidebar />);
    expect(subLensTree).not.toHaveBeenCalled();
    openSubLenses();
    expect(screen.getByText(/Loading tree/)).toBeTruthy();
    await screen.findByText('Trades');
    expect(subLensTree).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Lonely')).toBeTruthy();
    // a parent with no children has no expander
    expect(screen.queryByRole('button', { name: /Lonely sub-lenses/ })).toBeNull();
    // children are lazy: hidden until expanded
    expect(screen.queryByText('Hvac Service')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Trades sub-lenses' }));
    const child = screen.getByText('Hvac Service');
    expect(child.closest('a')?.getAttribute('href')).toBe('/lenses/trades/hvac-service');
    expect(screen.getByText('Electrical').closest('a')?.getAttribute('href')).toBe('/lenses/trades/electrical');
    await waitFor(() => expect(localStorage.getItem('concord:sidebar:sub-lens:expanded')).toBe('["trades"]'));
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Trades sub-lenses' }));
    expect(screen.queryByText('Hvac Service')).toBeNull();
    await waitFor(() => expect(localStorage.getItem('concord:sidebar:sub-lens:expanded')).toBe('[]'));
  });

  it('a sub-lens route auto-opens the section, expands its parent and marks the child current', async () => {
    mockPathname.mockReturnValue('/lenses/trades/electrical');
    render(<Sidebar />);
    const child = await screen.findByText('Electrical');
    expect(child.closest('a')?.getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('Hvac Service').closest('a')?.getAttribute('aria-current')).toBeNull();
  });

  it('remembered expansion is restored from localStorage', async () => {
    localStorage.setItem('concord:sidebar:sub-lens:expanded', JSON.stringify(['trades']));
    render(<Sidebar />);
    openSubLenses();
    await screen.findByText('Hvac Service');
  });

  it('an empty or failed tree reads as unavailable, not as an empty list', async () => {
    subLensTree.mockResolvedValue([]);
    const { unmount } = render(<Sidebar />);
    openSubLenses();
    await screen.findByText('Sub-lens tree unavailable');
    unmount();

    subLensTree.mockRejectedValue(new Error('offline'));
    render(<Sidebar />);
    openSubLenses();
    await screen.findByText('Sub-lens tree unavailable');
  });
});
