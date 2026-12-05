import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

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
  useUIStore: () => mockUIStore,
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
    if (id === 'ext1') return { id: 'ext1', name: 'Extension 1', path: '/lenses/ext1', category: 'tools', description: 'First extension', keywords: ['tool'], icon: () => <span>E1</span> };
    return undefined;
  },
  isLensVisible: () => true,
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

describe('Sidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUIStore.sidebarCollapsed = false;
    mockUIStore.sidebarOpen = false;
    mockUIStore.userRole = 'sovereign';
    mockPathname.mockReturnValue('/');
  });

  it('renders the Concord logo', () => {
    const { container } = render(<Sidebar />);
    // The orb is a decorative <img> (alt="" aria-hidden) inside the
    // "Concord home" brand link; the wordmark renders as uppercase
    // "CONCORD" when labels are shown.
    const logo = container.querySelector('a[aria-label="Concord home"] img');
    expect(logo).toBeInTheDocument();
    expect(screen.getByText('CONCORD')).toBeInTheDocument();
  });

  it('renders one Hub link (the old Dashboard row duplicated it) and no Dashboard row', () => {
    render(<Sidebar />);
    expect(screen.getByText('Hub').closest('a')?.getAttribute('href')).toBe('/hub');
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
    expect(screen.queryByText('Lens Hub')).not.toBeInTheDocument();
  });

  it('puts search at the top and opens the command palette', () => {
    const open = vi.fn();
    (mockUIStore as Record<string, unknown>).setCommandPaletteOpen = open;
    render(<Sidebar />);
    fireEvent.click(screen.getByTestId('sidebar-search'));
    expect(open).toHaveBeenCalledWith(true);
  });

  it('records the visited lens and lists recent lenses with their identity mark', () => {
    window.localStorage.setItem('concord:recent-lenses', JSON.stringify(['ext1']));
    mockPathname.mockReturnValue('/lenses/ext1');
    render(<Sidebar />);
    const recent = screen.getByTestId('sidebar-recent');
    const link = recent.querySelector('a[href="/lenses/ext1"]');
    expect(link).toBeTruthy();
    expect(link?.getAttribute('aria-current')).toBe('page');
    expect(link?.querySelector('[data-lens-mark]')).toBeTruthy();
    window.localStorage.removeItem('concord:recent-lenses');
  });

  it('renders all 5 core workspace links', () => {
    render(<Sidebar />);
    expect(screen.getByText('Chat')).toBeInTheDocument();
    expect(screen.getByText('Board')).toBeInTheDocument();
    expect(screen.getByText('Graph')).toBeInTheDocument();
    expect(screen.getByText('Code')).toBeInTheDocument();
    expect(screen.getByText('Studio')).toBeInTheDocument();
  });

  it('renders Workspaces section label', () => {
    render(<Sidebar />);
    expect(screen.getByText('Workspaces')).toBeInTheDocument();
  });

  it('has aria-label on main navigation', () => {
    render(<Sidebar />);
    expect(screen.getByRole('navigation', { name: /main navigation/i })).toBeInTheDocument();
  });

  it('has aria-label on lens navigation', () => {
    render(<Sidebar />);
    expect(screen.getByRole('navigation', { name: /lens navigation/i })).toBeInTheDocument();
  });

  it('marks Hub as the current page on /hub', () => {
    mockPathname.mockReturnValue('/hub');
    render(<Sidebar />);
    const hubLink = screen.getByText('Hub').closest('a');
    expect(hubLink?.getAttribute('aria-current')).toBe('page');
  });

  it('highlights Chat when on /lenses/chat route', () => {
    mockPathname.mockReturnValue('/lenses/chat');
    render(<Sidebar />);
    const chatLink = screen.getByText('Chat').closest('a');
    expect(chatLink?.getAttribute('aria-current')).toBe('page');
  });

  describe('Extensions section', () => {
    it('renders Extensions toggle button', () => {
      render(<Sidebar />);
      expect(screen.getByText('Extensions')).toBeInTheDocument();
    });

    it('toggles extensions visibility on click', () => {
      render(<Sidebar />);
      const toggle = screen.getByText('Extensions').closest('button')!;

      // Extensions hidden by default
      expect(screen.queryByText('Extension 1')).not.toBeInTheDocument();

      // Click to show — extensions are grouped by category, need to expand category
      fireEvent.click(toggle);

      // Category header is shown
      expect(screen.getByText('Tools')).toBeInTheDocument();

      // Expand the "Tools" category to see the lens
      const categoryToggle = screen.getByText('Tools').closest('button')!;
      fireEvent.click(categoryToggle);
      expect(screen.getByText('Extension 1')).toBeInTheDocument();

      // Click extensions toggle to hide
      fireEvent.click(toggle);
      expect(screen.queryByText('Extension 1')).not.toBeInTheDocument();
    });

    it('has aria-expanded attribute on extensions toggle', () => {
      render(<Sidebar />);
      const toggle = screen.getByText('Extensions').closest('button')!;
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    it('shows search input when extensions are expanded', () => {
      render(<Sidebar />);
      const toggle = screen.getByText('Extensions').closest('button')!;
      fireEvent.click(toggle);
      expect(screen.getByPlaceholderText('Filter lenses...')).toBeInTheDocument();
    });

    it('filters lenses by search query', () => {
      render(<Sidebar />);
      const toggle = screen.getByText('Extensions').closest('button')!;
      fireEvent.click(toggle);

      const searchInput = screen.getByPlaceholderText('Filter lenses...');
      fireEvent.change(searchInput, { target: { value: 'Extension' } });

      // When searching, categories auto-expand to show results
      expect(screen.getByText('Extension 1')).toBeInTheDocument();
    });

    it('shows empty state when search has no results', () => {
      render(<Sidebar />);
      const toggle = screen.getByText('Extensions').closest('button')!;
      fireEvent.click(toggle);

      const searchInput = screen.getByPlaceholderText('Filter lenses...');
      fireEvent.change(searchInput, { target: { value: 'zzzznonexistent' } });

      expect(screen.queryByText('Extension 1')).not.toBeInTheDocument();
    });
  });

  describe('mobile overlay', () => {
    it('shows overlay when sidebarOpen is true', () => {
      mockUIStore.sidebarOpen = true;
      render(<Sidebar />);
      const overlay = document.querySelector('[aria-hidden="true"]');
      expect(overlay).toBeInTheDocument();
    });

    it('calls setSidebarOpen(false) when overlay clicked', () => {
      mockUIStore.sidebarOpen = true;
      render(<Sidebar />);
      const overlay = document.querySelector('[aria-hidden="true"]');
      fireEvent.click(overlay!);
      expect(mockUIStore.setSidebarOpen).toHaveBeenCalledWith(false);
    });
  });

  describe('collapsed mode', () => {
    it('hides labels when sidebar is collapsed', () => {
      mockUIStore.sidebarCollapsed = true;
      render(<Sidebar />);
      // Label text should not be rendered when collapsed
      expect(screen.queryByText('Workspaces')).not.toBeInTheDocument();
    });
  });

  describe('escape key', () => {
    it('closes mobile sidebar on Escape', () => {
      mockUIStore.sidebarOpen = true;
      render(<Sidebar />);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockUIStore.setSidebarOpen).toHaveBeenCalledWith(false);
    });
  });

  describe('version footer', () => {
    it('renders the account / search footer on the rail', () => {
      render(<Sidebar />);
      expect(screen.getByTestId('rail-account')).toBeInTheDocument();
    });
  });

  describe('sovereign role gating', () => {
    it('reads userRole from UI store', () => {
      mockUIStore.userRole = 'user';
      render(<Sidebar />);
      // Should render without error with non-sovereign role — the brand
      // wordmark still renders, proving the store-driven render path ran.
      expect(screen.getByText('CONCORD')).toBeInTheDocument();
    });
  });

  // Purge-safety regression guard (CLAUDE.md Part 5 #7): Tailwind's JIT only
  // emits class names it can see as complete literals in source. A
  // `bg-${core.color}/20` interpolation is never a literal string, so the
  // active-nav highlight silently vanishes in the PRODUCTION build (it works
  // in dev because dev compiles on-demand). jsdom doesn't purge, so a render
  // test can't catch this — assert on the source instead.
  describe('active-highlight classes are purge-safe literals', () => {
    it('Sidebar.tsx has no interpolated bg-/text-/border- color classes', () => {
      const here = dirname(fileURLToPath(import.meta.url));
      const src = readFileSync(resolve(here, '../../components/shell/Sidebar.tsx'), 'utf8');
      // Strip comments so the doc-comment describing the antipattern doesn't
      // trip the guard.
      const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code).not.toMatch(/(?:bg|text|border)-\$\{/);
    });
  });

  describe('Escape on a sub-lens expander (CB-1271)', () => {
    const expand = () => {
      const btn = screen.getByRole('button', { name: 'Expand Chat sub-lenses' });
      fireEvent.click(btn);
      return screen.getByRole('button', { name: 'Collapse Chat sub-lenses' });
    };

    it('Escape on the expander collapses it and keeps focus on it', async () => {
      render(<Sidebar />);
      const btn = expand();
      expect(btn.getAttribute('aria-expanded')).toBe('true');
      btn.focus();
      fireEvent.keyDown(btn, { key: 'Escape' });
      const collapsed = await screen.findByRole('button', { name: 'Expand Chat sub-lenses' });
      expect(collapsed.getAttribute('aria-expanded')).toBe('false');
      await waitFor(() => expect(document.activeElement).toBe(collapsed));
    });

    it('Escape typed in a lens field outside the sidebar leaves the navigation as it is', () => {
      render(<><Sidebar /><input aria-label="lens field" /></>);
      expand();
      const field = screen.getByLabelText('lens field');
      field.focus();
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(screen.getByRole('button', { name: 'Collapse Chat sub-lenses' }).getAttribute('aria-expanded')).toBe('true');
    });

    it('an Escape another handler already used (a dialog closing) does not also collapse the expander', () => {
      render(<Sidebar />);
      const btn = expand();
      btn.focus();
      const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      e.preventDefault();
      act(() => { btn.dispatchEvent(e); });
      expect(screen.getByRole('button', { name: 'Collapse Chat sub-lenses' }).getAttribute('aria-expanded')).toBe('true');
    });

    it('with nothing expanded, Escape still closes the open mobile sidebar', () => {
      mockUIStore.sidebarOpen = true;
      render(<Sidebar />);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockUIStore.setSidebarOpen).toHaveBeenCalledWith(false);
    });
  });
});
