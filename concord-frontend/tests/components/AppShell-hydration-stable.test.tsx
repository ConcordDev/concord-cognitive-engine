// Pins that the page inside the shell is NOT remounted when the shell's
// client-mounted flag flips right after hydration. A remount there, while
// streamed Suspense content is still arriving, left a hidden second copy of
// the page in the DOM and broke strict-mode locators in the E2E suite.
// Mocks copied from tests/components/AppShell.test.tsx.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from "@testing-library/react";
import { useEffect } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";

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
vi.mock('@/lib/music/store', () => ({
  useMusicStore: (selector?: (s: { nowPlaying: { track: null } }) => unknown) => {
    const state = { nowPlaying: { track: null } };
    return typeof selector === 'function' ? selector(state) : state;
  },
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

let pageMounts = 0;
function Page() {
  useEffect(() => {
    pageMounts += 1;
  }, []);
  return <p data-testid="page">page body</p>;
}

describe('AppShell hydration', () => {
  beforeEach(() => {
    pageMounts = 0;
    resetUiState();
    mockApiGet.mockResolvedValue({ data: { ok: true, needsDob: false } });
  });

  it.each([
    ['/lenses/dashboard', true],
    ['/register', false],
  ] as const)('hydrates %s without remounting the page', async (path, withChrome) => {
    mockPathname = path;
    const html = renderToString(<AppShell><Page /></AppShell>);
    // Server output carries the page and no chrome yet.
    expect(html).toContain('page body');
    expect(html).not.toContain('data-testid="topbar"');

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    const serverPage = container.querySelector('[data-testid="page"]');

    await act(async () => {
      hydrateRoot(container, <AppShell><Page /></AppShell>);
    });

    expect(!!container.querySelector('[data-testid="topbar"]')).toBe(withChrome);
    // …and the page was hydrated in place, not torn down and rebuilt.
    expect(pageMounts).toBe(1);
    expect(container.querySelectorAll('[data-testid="page"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="page"]')).toBe(serverPage);
    container.remove();
  });
});
