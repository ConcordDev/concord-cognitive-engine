import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, fireEvent } from '@testing-library/react';

// --- next/navigation -------------------------------------------------------
const mockPush = vi.fn();
let mockPathname = '/lenses/dashboard';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => mockPathname,
}));

// --- api client ------------------------------------------------------------
const mockApiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: (...args: unknown[]) => mockApiGet(...args) },
  default: { get: (...args: unknown[]) => mockApiGet(...args) },
  // Lens macros the shell/panels load on mount answer 'not available'.
  lensRun: vi.fn(async () => ({ data: { ok: false } })),
}));

// --- offline queue (dynamic import in the mount effect) --------------------
const mockStartAutoFlush = vi.fn();
vi.mock('@/lib/offline/offline-queue', () => ({
  startAutoFlush: () => mockStartAutoFlush(),
}));

// --- hooks / event router --------------------------------------------------
const mockUseEventRouter = vi.fn();
vi.mock('@/lib/event-router', () => ({
  useEventRouter: () => mockUseEventRouter(),
}));

const mockUseSocialToast = vi.fn();
vi.mock('@/hooks/useSocialNotificationToast', () => ({
  useSocialNotificationToast: () => mockUseSocialToast(),
}));

// --- ui store (selector-aware) --------------------------------------------
let mockUiState: Record<string, unknown>;
const setCommandPaletteOpen = vi.fn();
function resetUiState() {
  mockUiState = {
    sidebarCollapsed: false,
    commandPaletteOpen: false,
    setCommandPaletteOpen,
    fullPageMode: false,
    installBannerFootprint: 0,
  };
}
resetUiState();
vi.mock('@/store/ui', () => ({
  useUIStore: Object.assign(
    (selector?: (s: typeof mockUiState) => unknown) =>
      typeof selector === 'function' ? selector(mockUiState) : mockUiState,
    { getState: () => mockUiState, setState: vi.fn(), subscribe: vi.fn() }
  ),
}));

// --- session store (selector-aware + getState().init) ----------------------
const mockSessionInit = vi.fn();
const mockSessionState = {
  sessions: [{ id: 's1', title: 'My Session' }],
  activeSessionId: 's1',
  init: mockSessionInit,
};
vi.mock('@/store/sessions', () => ({
  useSessionStore: Object.assign(
    (selector?: (s: typeof mockSessionState) => unknown) =>
      typeof selector === 'function' ? selector(mockSessionState) : mockSessionState,
    { getState: () => mockSessionState, setState: vi.fn(), subscribe: vi.fn() }
  ),
}));

// --- onboarding / quick-capture ---------------------------------------------
// Shell-diet split each state hook into its own module (imported statically
// by AppShell, so the gate logic runs synchronously) from its heavy
// component (imported via next/dynamic, only mounted once the hook's state
// first goes true) — mock the two paths separately to match.
const mockOnboarding = { isOpen: false, complete: vi.fn(), close: vi.fn() };
vi.mock('@/components/onboarding/useOnboarding', () => ({
  useOnboarding: () => mockOnboarding,
}));
vi.mock('@/components/onboarding/OnboardingWizard', () => ({
  OnboardingWizard: () => <div data-testid="onboarding-wizard" />,
}));

const mockQuickCapture = { isOpen: false, close: vi.fn() };
vi.mock('@/components/capture/useQuickCapture', () => ({
  useQuickCapture: () => mockQuickCapture,
}));
vi.mock('@/components/capture/QuickCapture', () => ({
  QuickCapture: () => <div data-testid="quick-capture" />,
}));

// AppShell now reads whether a track is loaded (to gate NowPlayingBar's lazy
// mount) via useMusicStore((s) => !!s.nowPlaying.track).
// The music state is mutable so the hidden-bar play bridge can be tested.
const musicState: {
  nowPlaying: { track: { id: string } | null; playbackState: string };
  setPlaybackState: (s: string) => void;
} = {
  nowPlaying: { track: null, playbackState: 'stopped' },
  setPlaybackState: vi.fn(),
};
vi.mock('@/lib/music/store', () => ({
  useMusicStore: (selector?: (s: typeof musicState) => unknown) =>
    typeof selector === 'function' ? selector(musicState) : musicState,
}));
const playerHandlers: Record<string, Array<() => void>> = {};
vi.mock('@/lib/music/player', () => ({
  getPlayer: () => ({
    getPlaybackState: () => 'paused',
    on: (evt: string, h: () => void) => {
      (playerHandlers[evt] ||= []).push(h);
      return () => {
        playerHandlers[evt] = (playerHandlers[evt] || []).filter((x) => x !== h);
      };
    },
  }),
}));

// --- trivial child-component stubs ----------------------------------------
vi.mock('./Sidebar', () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock('@/components/shell/Sidebar', () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock('./Topbar', () => ({ Topbar: ({ trailing }: { trailing?: React.ReactNode }) => <div data-testid="topbar">{trailing}</div> }));
vi.mock('@/components/shell/Topbar', () => ({ Topbar: ({ trailing }: { trailing?: React.ReactNode }) => <div data-testid="topbar">{trailing}</div> }));
vi.mock('@/components/common/CommandPalette', () => ({
  CommandPalette: () => <div data-testid="command-palette" />,
}));
vi.mock('@/components/common/Toasts', () => ({ Toasts: () => <div data-testid="toasts" /> }));
vi.mock('@/components/common/OperatorErrorBanner', () => ({
  OperatorErrorBanner: () => <div data-testid="operator-error-banner" />,
}));
vi.mock('@/components/common/SystemStatus', () => ({ SystemStatus: () => <div data-testid="system-status" /> }));
vi.mock('@/components/guidance/SystemGuidePanel', () => ({ SystemGuidePanel: () => <div /> }));
vi.mock('@/components/guidance/FirstWinWizard', () => ({ FirstWinWizard: () => <div /> }));
vi.mock('@/components/help/HelpButton', () => ({ HelpButton: () => <div /> }));
vi.mock('@/components/common/LensErrorBoundary', () => ({
  LensErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/pwa/InstallPrompt', () => ({ InstallPrompt: () => <div /> }));
vi.mock('@/components/common/CookieConsent', () => ({ CookieConsent: () => <div /> }));
vi.mock('@/components/common/ThemeToggle', () => ({ ThemeToggle: () => <div data-testid="theme-toggle" /> }));
vi.mock('@/components/pwa/OfflineFallback', () => ({ OfflineFallback: () => <div /> }));
vi.mock('@/components/pwa/SyncIndicator', () => ({ default: () => <div /> }));
vi.mock('@/components/common/ConnectionStatus', () => ({ ConnectionStatus: () => <div data-testid="connection-status" /> }));
vi.mock('@/components/music/NowPlayingBar', () => ({ NowPlayingBar: () => <div /> }));
vi.mock('@/components/shell/MobileNav', () => ({ MobileNav: () => <div data-testid="mobile-nav" /> }));
vi.mock('@/components/chat/SessionSidebar', () => ({
  SessionSidebar: ({ isOpen }: { isOpen: boolean }) => (
    <div data-testid="session-sidebar" data-open={isOpen ? 'true' : 'false'} />
  ),
}));
vi.mock('@/components/legal/LegalFooter', () => ({ LegalFooter: () => <div data-testid="legal-footer" /> }));

import { AppShell } from '@/components/shell/AppShell';

describe('AppShell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = '/lenses/dashboard';
    musicState.nowPlaying = { track: null, playbackState: 'stopped' };
    for (const k of Object.keys(playerHandlers)) delete playerHandlers[k];
    resetUiState();
    mockOnboarding.isOpen = false;
    mockApiGet.mockResolvedValue({ data: { ok: true, needsDob: false } });
  });

  it('keeps the same scrollport across workspace changes and skips motion before leaving in reduced mode', () => {
    mockPathname = '/hub';
    const { getByRole, rerender } = render(<AppShell><div>Home</div></AppShell>);
    const main = getByRole('main');
    expect(main).toHaveAttribute('data-workspace', 'home');
    const skipTransition = vi.fn();
    const swap = (path: string) => window.dispatchEvent(Object.assign(new Event('pageswap'), {
      activation: { entry: { url: new URL(path, window.location.href).href } },
      viewTransition: { skipTransition },
    }));
    swap('/register?from=%2Flenses%2Fcalendar');
    expect(skipTransition).toHaveBeenCalledOnce();
    skipTransition.mockClear();
    swap('/lenses/calendar');
    expect(skipTransition).not.toHaveBeenCalled();
    mockPathname = '/lenses/calendar';
    rerender(<AppShell><div>Calendar</div></AppShell>);
    expect(getByRole('main')).toBe(main);
    expect(main).toHaveAttribute('data-workspace', 'app');
    document.documentElement.classList.add('a11y-reduce-motion');
    try {
      swap('/hub');
      expect(skipTransition).toHaveBeenCalledOnce();
    } finally {
      document.documentElement.classList.remove('a11y-reduce-motion');
    }
  });

  it('renders full chrome once mounted', async () => {
    const { getByTestId, getByText } = render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(getByTestId('sidebar')).toBeInTheDocument());
    expect(getByTestId('topbar')).toBeInTheDocument();
    // CommandPalette is now next/dynamic({ ssr: false }) — it's still
    // unconditionally mounted (same as before), but the mock module now
    // resolves asynchronously through the loadable-runtime, so this needs
    // its own wait instead of being available on the same tick as `sidebar`.
    await waitFor(() => expect(getByTestId('command-palette')).toBeInTheDocument());
    expect(getByTestId('connection-status')).toBeInTheDocument();
    expect(getByTestId('mobile-nav')).toBeInTheDocument();
    expect(getByText('Body')).toBeInTheDocument();
    // mount-effect side effects fired
    await waitFor(() => expect(mockSessionInit).toHaveBeenCalled());
    await waitFor(() => expect(mockStartAutoFlush).toHaveBeenCalled());
    expect(mockUseEventRouter).toHaveBeenCalled();
    expect(mockUseSocialToast).toHaveBeenCalled();
  });

  it('shows active session title in the session toggle', async () => {
    const { getByTitle } = render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(getByTitle('Sessions — My Session (Ctrl+Shift+S)')).toBeInTheDocument());
  });

  it('age guard redirects when account owes a DOB', async () => {
    mockApiGet.mockResolvedValue({ data: { ok: true, needsDob: true } });
    render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith('/api/auth/age-status'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/onboarding/confirm-age'));
  });

  it('age guard does NOT redirect when DOB already present', async () => {
    mockApiGet.mockResolvedValue({ data: { ok: true, needsDob: false } });
    render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith('/api/auth/age-status'));
    expect(mockPush).not.toHaveBeenCalledWith('/onboarding/confirm-age');
  });

  it('age guard is silent on api failure', async () => {
    mockApiGet.mockRejectedValue(new Error('401'));
    render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith('/api/auth/age-status'));
    expect(mockPush).not.toHaveBeenCalledWith('/onboarding/confirm-age');
  });

  it('skips the age check on the confirm-age route itself', async () => {
    mockPathname = '/onboarding/confirm-age';
    render(<AppShell><div>Body</div></AppShell>);
    // give effects a tick
    await waitFor(() => {});
    expect(mockApiGet).not.toHaveBeenCalledWith('/api/auth/age-status');
  });

  it('renders children only for standalone /legal routes', async () => {
    mockPathname = '/legal/terms';
    const { getByText, queryByTestId } = render(<AppShell><div>Legal Body</div></AppShell>);
    await waitFor(() => expect(getByText('Legal Body')).toBeInTheDocument());
    expect(queryByTestId('sidebar')).toBeNull();
    expect(queryByTestId('command-palette')).toBeNull();
  });

  it('renders children only in fullPageMode', async () => {
    mockUiState.fullPageMode = true;
    const { getByText, queryByTestId } = render(<AppShell><div>Full Body</div></AppShell>);
    await waitFor(() => expect(getByText('Full Body')).toBeInTheDocument());
    expect(queryByTestId('sidebar')).toBeNull();
  });

  it('omits the legal footer on the world lens', async () => {
    mockPathname = '/lenses/world';
    const { queryByTestId } = render(<AppShell><div>World</div></AppShell>);
    await waitFor(() => expect(queryByTestId('sidebar')).toBeInTheDocument());
    expect(queryByTestId('legal-footer')).toBeNull();
  });

  it('omits the legal footer inside every lens, not just full-height ones', async () => {
    // The 2026-12-17 lens walks (docs/lens-walks/) found the footer making
    // Code and Darkroom scroll; inside a lens the lens owns the screen.
    for (const path of ['/lenses/code', '/lenses/photos', '/lenses/dashboard']) {
      mockPathname = path;
      const { queryByTestId, unmount } = render(<AppShell><div>Lens</div></AppShell>);
      await waitFor(() => expect(queryByTestId('sidebar')).toBeInTheDocument());
      expect(queryByTestId('legal-footer')).toBeNull();
      unmount();
    }
  });

  it('keeps the legal footer on pages outside the lenses', async () => {
    mockPathname = '/hub';
    const { findByTestId } = render(<AppShell><div>Hub</div></AppShell>);
    expect(await findByTestId('legal-footer')).toBeInTheDocument();
  });

  it('does not handle Cmd/Ctrl+K itself (CommandPalette owns that binding)', async () => {
    // Regression pin for the double-mount race fixed in eecb0bec: AppShell
    // used to duplicate CommandPalette's own Mod+K toggle, and the two
    // handlers raced on the shared UI store (each reading a stale
    // pre-render snapshot while useSyncExternalStore forced a synchronous
    // re-render between them), which could net-cancel the open. AppShell
    // must stay silent on this key combo — CommandPalette's own listener
    // is the single source of truth.
    const { getByTestId } = render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(getByTestId('sidebar')).toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(setCommandPaletteOpen).not.toHaveBeenCalled();
  });

  it('closes the command palette on Escape when open', async () => {
    mockUiState.commandPaletteOpen = true;
    const { getByTestId } = render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(getByTestId('sidebar')).toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(setCommandPaletteOpen).toHaveBeenCalledWith(false);
  });

  it('toggles the session sidebar via the topbar button', async () => {
    const { getByLabelText, getByTestId, queryByTestId } = render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(getByTestId('sidebar')).toBeInTheDocument());
    // Shell-diet: SessionSidebar is lazily mounted the first time it's
    // opened (useEverTrue-gated) rather than always-mounted-but-hidden, so
    // it's genuinely absent from the DOM until the toggle is first clicked.
    expect(queryByTestId('session-sidebar')).toBeNull();
    fireEvent.click(getByLabelText('Open sessions'));
    await waitFor(() => expect(getByTestId('session-sidebar').getAttribute('data-open')).toBe('true'));
  });

  it('reserves bottom padding on <main> equal to the install banner\u2019s footprint while it is showing', () => {
    // Real defect (oc-social-3afix item 2): at phone width the fixed install
    // banner covered the bottom of the page — the footer could not scroll
    // into view. The banner publishes its measured footprint; <main> pads
    // by footprint + 16px so all content clears it. The footprint already
    // includes the bottom-bar + safe-area clearance the banner sits above,
    // so the inline padding replaces (and is >=) the .mobile-nav-pad
    // offset at every width.
    mockUiState.installBannerFootprint = 244;
    const { container } = render(<AppShell><div>Body</div></AppShell>);
    const main = container.querySelector('main#main-content') as HTMLElement;
    expect(main.style.paddingBottom).toBe('260px'); // 244 + 16
    // The class padding (bottom bar clearance) is still declared — the
    // inline style only wins while the banner is showing.
    expect(main.classList.contains('mobile-nav-pad')).toBe(true);
  });

  it('removes the reserved padding once the banner is dismissed', () => {
    mockUiState.installBannerFootprint = 244;
    const { container, rerender } = render(<AppShell><div>Body</div></AppShell>);
    const main = container.querySelector('main#main-content') as HTMLElement;
    expect(main.style.paddingBottom).toBe('260px');
    // The banner cleared its footprint to 0 (InstallPrompt does this on
    // dismiss) — the inline padding goes away with it.
    mockUiState.installBannerFootprint = 0;
    rerender(<AppShell><div>Body</div></AppShell>);
    expect(main.style.paddingBottom).toBe('');
  });

  it('skip link precedes the sidebar in DOM order and moves focus into main on activation (FIX-mining-012 · FIX-eco-010 · FIX-dx-platform-008 · FIX-schema-013)', () => {
    const { container } = render(<AppShell><div>Body</div></AppShell>);
    const skip = container.querySelector('a[href="#main-content"]') as HTMLElement;
    expect(skip).not.toBeNull();
    // First tabbable of the shell chrome: nothing focusable may sit before
    // it in document order outside <main> itself.
    const tabbables = Array.from(
      container.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')
    ).filter((el) => !el.hasAttribute('disabled') && (el.getAttribute('tabindex') ?? '0') !== '-1');
    expect(tabbables[0]).toBe(skip);
    // Activation moves sequential focus into main, not just the scroll.
    const main = container.querySelector('main#main-content') as HTMLElement;
    fireEvent.click(skip);
    expect(document.activeElement).toBe(main);
  });
  it('keeps listening for play while the music bar is hidden in a lens', async () => {
    // A paused track inside a lens hides (unmounts) the bar, so the shell
    // listens for the player's own play event and flips the store back.
    mockPathname = '/lenses/code';
    musicState.nowPlaying = { track: { id: 't1' }, playbackState: 'paused' };
    render(<AppShell><div>Body</div></AppShell>);
    await waitFor(() => expect(playerHandlers.play?.length ?? 0).toBe(1));
    playerHandlers.play[0]();
    expect(musicState.setPlaybackState).toHaveBeenCalledWith('playing');
  });

  it('leaves the play sync to the bar when the bar is showing', async () => {
    mockPathname = '/hub';
    musicState.nowPlaying = { track: { id: 't1' }, playbackState: 'paused' };
    render(<AppShell><div>Body</div></AppShell>);
    await new Promise((r) => setTimeout(r, 20));
    expect(playerHandlers.play?.length ?? 0).toBe(0);
  });
});
