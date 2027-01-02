'use client';

import { useGuest } from '@/lib/guest';
import { isLensPath, showsLegalFooter, showsPlayerBar } from '@/lib/lens-chrome';
import { TOGGLE_SESSIONS_EVENT } from './RailAccount';
import { PanelRight } from 'lucide-react';
import { useState, useEffect } from 'react';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import { usePathname } from 'next/navigation';
import { installOverlayKeyboard } from '@/lib/a11y/overlay-keyboard';
import { installAwayMark } from '@/lib/away-mark';
import dynamic from 'next/dynamic';
import { useDiegetic } from '@/hooks/useDiegetic';
import { useWorldHudHidden } from '@/hooks/useWorldHudHidden';
import { Rail } from './Rail';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { useUIStore } from '@/store/ui';
import { Toasts } from '@/components/common/Toasts';
import { OperatorErrorBanner } from '@/components/common/OperatorErrorBanner';
import { SystemStatus, SYSTEM_STATUS_OPEN_EVENT } from '@/components/common/SystemStatus';
import { LensErrorBoundary } from '@/components/common/LensErrorBoundary';
import { InstallPrompt } from '@/components/pwa/InstallPrompt';
import { PWA_SERVICE_WORKER_SCOPE, PWA_SERVICE_WORKER_URL } from '@/lib/pwa/registration';
import { CookieConsent } from '@/components/common/CookieConsent';
import { TrainingConsentPrompt } from '@/components/common/TrainingConsent';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { OfflineBanner } from '@/components/ui/OfflineBanner';
import SyncIndicator from '@/components/pwa/SyncIndicator';
import { ConnectionStatus } from '@/components/common/ConnectionStatus';
import { MobileNav } from '@/components/shell/MobileNav';
// State-only hooks are kept as static imports (they gate whether the heavy
// UI below is ever needed at all — QuickCapture/OnboardingWizard's hooks
// also own global keyboard shortcuts that must always be live). Each hook
// now lives in its own small module, split out of the same file as its
// heavy component (shell-diet pass) — importing the hook here no longer
// drags the component's render tree into the initial bundle.
import { useQuickCapture } from '@/components/capture/useQuickCapture';
import { useEverTrue } from '@/hooks/useEverTrue';
import { useRouter } from 'next/navigation';
import { useSessionStore } from '@/store/sessions';
import { useMusicStore } from '@/lib/music/store';
import { isAudible } from '@/lib/music/now-playing-visibility';
import { useEventRouter } from '@/lib/event-router';
import { useSocialNotificationToast } from '@/hooks/useSocialNotificationToast';
import { useChannelInboundToast } from '@/hooks/useChannelInboundToast';
import { api } from '@/lib/api/client';

/**
 * Shell-diet lazy imports (see docs/NEXT_ARC_PLAN.md perf backlog).
 *
 * These components were previously static imports, meaning all of their
 * code (and transitive deps — framer-motion trees, icon sets, the full
 * lens/panel registries for CommandPalette) parsed and evaluated on every
 * single page load for every user, regardless of whether the surface was
 * ever opened. `next/dynamic(..., { ssr: false })` code-splits each into
 * its own chunk that only loads on the client, off the critical initial-
 * render path.
 *
 * CommandPalette, SystemGuidePanel, FirstWinWizard, HelpButton and
 * LegalFooter are still mounted unconditionally (same as before) — they're
 * genuinely global chrome — but their CODE no longer ships in the main
 * bundle; it streams in as a separate chunk right after first paint. An
 * idle-time prefetch below warms the CommandPalette chunk specifically, so
 * Cmd/Ctrl+K still feels instant for the overwhelming majority of sessions
 * (that don't press it in the first second of a page load).
 */
const CommandPalette = dynamic(
  () => import('@/components/common/CommandPalette').then((m) => ({ default: m.CommandPalette })),
  { ssr: false }
);
const SystemGuidePanel = dynamic(
  () => import('@/components/guidance/SystemGuidePanel').then((m) => ({ default: m.SystemGuidePanel })),
  { ssr: false }
);
const FirstWinWizard = dynamic(
  () => import('@/components/guidance/FirstWinWizard').then((m) => ({ default: m.FirstWinWizard })),
  { ssr: false }
);
const HelpButton = dynamic(
  () => import('@/components/help/HelpButton').then((m) => ({ default: m.HelpButton })),
  { ssr: false }
);
const LegalFooter = dynamic(
  () => import('@/components/legal/LegalFooter').then((m) => ({ default: m.LegalFooter })),
  { ssr: false }
);
// ConKay widget shell (V1.1 unit CK1) — ambient, always-present, dismissible
// ConKay presence above lens content. Unconditionally mounted like the five
// above (its own internal hidden-state check, not this gate, governs
// visibility) but code-split the same way so it doesn't cost anything on
// pages nobody ever interacts with it from.
const ConKayWidgetLayer = dynamic(
  () => import('@/components/conkay/widget/ConKayWidgetLayer').then((m) => ({ default: m.ConKayWidgetLayer })),
  { ssr: false }
);

// These four are additionally GATED — not just code-split but never even
// mounted — until the state that governs their visibility first goes true
// (a session-sidebar toggle, a quick-capture shortcut, the onboarding tour,
// or the user actually starting music playback). Each stays mounted for the
// rest of the session once first needed (see `useEverTrue` below) so their
// own internal state (search query, draft text, exit animations) behaves
// exactly as it did when they were always-mounted.
const SessionSidebar = dynamic(
  () => import('@/components/chat/SessionSidebar').then((m) => ({ default: m.SessionSidebar })),
  { ssr: false }
);
const QuickCapture = dynamic(
  () => import('@/components/capture/QuickCapture').then((m) => ({ default: m.QuickCapture })),
  { ssr: false }
);
const NowPlayingBar = dynamic(
  () => import('@/components/music/NowPlayingBar').then((m) => ({ default: m.NowPlayingBar })),
  { ssr: false }
);

/** Routes that render their own chrome and should skip the AppShell layout. */
// '/welding-portal/' is the public, no-account customer portal (view/approve
// a welding estimate or invoice via an emailed token link) — it must not
// show Concord's app sidebar/nav to a visitor who was never asked to sign up.
// '/share/animation/' is the public, no-account animation share viewer (view
// a shared animation via a token link) — same reasoning: a logged-out
// visitor should never see Concord's authenticated app chrome.
// '/onboarding' (bare page + every /onboarding/* step — brain-mode,
// character, location, confirm-age) is a brand-new account's very first
// screen. Rendering it inside the full AppShell exposed the entire
// 60+-destination sidebar, topbar, NotificationBell, SystemGuidePanel, and
// FirstWinWizard around a single yes/no onboarding question — overwhelming
// for a first-time visitor (real feedback: "regular apps are simple," this
// one required dodging unrelated UI to find the actual next step) and, on
// the resilience side, those chrome widgets each fire their own fetch
// (guidance/first-win, guidance/suggestions, tutorial/first-cycle,
// events/paginated, NotificationBell's poll) the instant they mount — a
// burst of ~6 simultaneous calls on top of onboarding's own auth/wizard
// checks, at exactly the moment a fresh signup's session is most fragile.
// Standalone here stops all of that chrome (and its fetch burst) from
// mounting during onboarding; the onboarding pages' own hooks (useOnboarding,
// the confirm-age redirect effect) still run identically either way, since
// hooks execute regardless of which JSX branch AppShell returns.
// /register + /login (2026-08-24, found live during a concurrent real-browser
// load test): these are pre-auth pages — the visitor has no session yet, so
// the full authenticated-app <Sidebar/> (every app and account page) was
// rendering there anyway and Next.js eagerly prefetches every visible Link,
// firing dozens of `_rsc` GETs that each redirect through /login?from=... on
// the unauthenticated request. Under concurrent load (several real signups
// sharing one page-load burst) that prefetch storm measurably delayed the
// actual register/login POST — up to several seconds before it even left
// the browser, well past what reads as "the button works" to a real user.
// Same fix, same reasoning as the /onboarding entry above: standalone here
// stops that chrome (and its fetch/prefetch burst) from mounting at exactly
// the moment the page has the least reason to show it.
const STANDALONE_PREFIXES = ['/about', '/proof', '/legal/', '/welding-portal/', '/meet/', '/invite/', '/share/animation/', '/onboarding/confirm-age', '/onboarding/brain-mode', '/register', '/login', '/forgot-password', '/reset-password', '/conkay/demo', '/portal/', '/book/', '/e/', '/w/'];

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  // GB-1536: a guest renders the NORMAL shell (guest ≠ standalone) —
  // the flag switches the Topbar to its auth buttons.
  const guest = useGuest();
  // Central event-router — subscribes to every namespaced CustomEvent
  // dispatched across the app and routes it to the right macro /
  // navigation / toast. See lib/event-router.ts for the table.
  useEventRouter();
  useEffect(() => installOverlayKeyboard(), []);
  useEffect(() => installAwayMark(), []);
  useEffect(() => {
    // Only Home and the app root opt in. The destination's accessibility
    // store may not have hydrated at first paint, so check before leaving.
    const guardTransition = (event: PageSwapEvent) => {
      if (!event.viewTransition) return;
      const url = event.activation?.entry.url;
      const path = url && new URL(url).pathname;
      if ((path !== '/hub' && !isLensPath(path)) || document.documentElement.classList.contains('a11y-reduce-motion')) {
        event.viewTransition.skipTransition();
      }
    };
    window.addEventListener('pageswap', guardTransition);
    return () => window.removeEventListener('pageswap', guardTransition);
  }, []);

  // Phase 11 (Item 4) — pan-social notification toasts. Subscribes
  // to the social:notification socket event so reactions / comments /
  // follows / shares / mentions / DMs surface within ~500ms instead
  // of waiting on the NotificationBell 60s poll.
  useSocialNotificationToast();

  // DET-C batch 10 — Telegram/Discord/email inbound-webhook bridge
  // (server/routes/channels.js) toast; see the hook's own header for the
  // full "this had zero frontend consumer" history.
  useChannelInboundToast();

  const commandPaletteOpen = useUIStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUIStore((s) => s.setCommandPaletteOpen);
  const fullPageMode = useUIStore((s) => s.fullPageMode);
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const [railTools, setRailTools] = useState<HTMLDivElement | null>(null);
  const [drawerTools, setDrawerTools] = useState<HTMLDivElement | null>(null);
  // The PWA install banner publishes its measured viewport footprint while
  // it is showing (0 when dismissed). <main> reserves it as bottom padding
  // so page content and the legal footer scroll fully into view instead of
  // hiding behind the fixed banner. The footprint already includes the
  // bottom-bar + safe-area clearance the banner sits above, so it is >= the
  // .mobile-nav-pad offset at every width; when it clears to 0 the inline
  // style goes away and the class padding takes over again.
  const installBannerFootprint = useUIStore((s) => s.installBannerFootprint);
  const pathname = usePathname();
  // Lens-as-Station: a lens opened inside the in-world station frame (?diegetic=1)
  // renders without the global sidebar/topbar chrome.
  const diegetic = useDiegetic();
  // World Lens's manual "hide HUD" toggle (H key) — see the hook doc
  // comment. No effect on any lens other than World.
  const worldHudHidden = useWorldHudHidden();
  const mounted = useHydrated();
  const [sessionSidebarOpen, setSessionSidebarOpen] = useState(false);
  const quickCapture = useQuickCapture();
  const router = useRouter();
  const activeSessionTitle = useSessionStore((s) => {
    const active = s.sessions.find((sess) => sess.id === s.activeSessionId);
    return active?.title || null;
  });

  // Gate the four lazily-mounted overlays (see useEverTrue above) on the
  // same conditions that already governed whether they rendered anything.
  const sessionSidebarEverOpened = useEverTrue(sessionSidebarOpen);
  const quickCaptureEverOpened = useEverTrue(quickCapture.isOpen);
  // NowPlayingBar renders null until a track is loaded — gate its mount the
  // same way so non-music sessions never pay for lucide icons + the
  // waveform/canvas visualizer code.
  const hasNowPlayingTrack = useMusicStore((s) => !!s.nowPlaying.track);
  const nowPlayingEverActive = useEverTrue(hasNowPlayingTrack);
  // Inside a lens (Studio included), a paused track left over from earlier
  // listening is noise over the lens's own work, so the bar shows there
  // only while music is actually playing. The music lens itself and the
  // pages outside the lenses keep it whenever a track is loaded
  // (lib/lens-chrome.ts).
  const nowPlayingAudible = useMusicStore((s) => isAudible(s.nowPlaying.playbackState));
  const showNowPlaying = nowPlayingEverActive && showsPlayerBar(pathname, nowPlayingAudible);
  // While the bar is hidden it is unmounted, so its player-event sync is
  // gone. Music can still start without it (a headphone or lock-screen play
  // key goes straight to the player), so keep listening for 'play' here and
  // flip the store to playing; that brings the bar back, and its own sync
  // takes over from there. Imported lazily so the shell never pulls in the
  // player for sessions that have not played anything.
  const setNowPlayingState = useMusicStore((s) => s.setPlaybackState);
  useEffect(() => {
    if (!nowPlayingEverActive || showNowPlaying) return;
    let unsub: (() => void) | undefined;
    let cancelled = false;
    void import('@/lib/music/player').then(({ getPlayer }) => {
      if (cancelled) return;
      const player = getPlayer();
      if (player.getPlaybackState() === 'playing') setNowPlayingState('playing');
      unsub = player.on('play', () => setNowPlayingState('playing'));
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [nowPlayingEverActive, showNowPlaying, setNowPlayingState]);

  useEffect(() => {
    // WebSocket is connected in Providers.tsx — no duplicate connectSocket() here.

    // Register service worker for PWA support
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register(PWA_SERVICE_WORKER_URL, { scope: PWA_SERVICE_WORKER_SCOPE })
        .catch(() => {
          // SW registration failed — offline caching won't work
        });
    }

    // Start auto-flush for offline queue
    import('@/lib/offline/offline-queue').then(({ startAutoFlush }) => {
      startAutoFlush();
    });

    // Initialize session store from IndexedDB
    useSessionStore.getState().init();
  }, []);

  // Warm the CommandPalette chunk once the browser is idle so Cmd/Ctrl+K
  // still feels instant even though it's now code-split out of the initial
  // bundle. requestIdleCallback runs after first paint/interaction settle;
  // the setTimeout fallback covers Safari (no rIC support as of writing).
  useEffect(() => {
    const warm = () => { import('@/components/common/CommandPalette'); };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warm);
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warm, 2000);
    return () => window.clearTimeout(id);
  }, []);

  // Post-OAuth age gate (18+). OAuth sign-ups land with no date of birth and
  // the callback redirects them to /onboarding/confirm-age, but a DOB-less user
  // who navigates straight to the app shell must still be sent back. One cheap
  // status check per shell mount: if the signed-in account owes a DOB, route to
  // the confirm step. Silent on 401 (unauthenticated) — that's the login flow's job.
  useEffect(() => {
    if (pathname?.startsWith('/onboarding/confirm-age')) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/api/auth/age-status');
        if (!cancelled && res.data?.ok && res.data?.needsDob) {
          router.push('/onboarding/confirm-age');
        }
      } catch {
        // 401 (not signed in) or network error — nothing to gate.
      }
    })();
    return () => { cancelled = true; };
  }, [pathname, router]);

  // The sessions command toggles the same sidebar as Status and tools.
  useEffect(() => {
    const toggle = () => setSessionSidebarOpen((prev) => !prev);
    window.addEventListener(TOGGLE_SESSIONS_EVENT, toggle);
    return () => window.removeEventListener(TOGGLE_SESSIONS_EVENT, toggle);
  }, []);

  useEffect(() => {
    if (!drawerTools) return;
    const closeDrawer = () => setSidebarOpen(false);
    window.addEventListener(SYSTEM_STATUS_OPEN_EVENT, closeDrawer);
    return () => window.removeEventListener(SYSTEM_STATUS_OPEN_EVENT, closeDrawer);
  }, [drawerTools, setSidebarOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Mod+K is NOT handled here — CommandPalette.tsx owns that binding
      // (its own document-level listener toggles the same store value).
      // A second toggle handler racing on the same keydown event over a
      // shared external store can flip-then-flip-back within one keypress
      // (each handler reads a stale pre-render snapshot of `commandPaletteOpen`
      // while React's useSyncExternalStore forces a synchronous re-render
      // between them) — net result: the palette silently fails to open.
      if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
      // Ctrl/Cmd+Shift+S: toggle session sidebar
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'S') {
        e.preventDefault();
        setSessionSidebarOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  // Standalone routes are known on the server. Switching wrappers after
  // hydration would remount the account form and discard early input.
  const isStandalone = pathname === '/auth' || STANDALONE_PREFIXES.some((p) => pathname.startsWith(p));
  if (isStandalone || (mounted && (fullPageMode || diegetic))) {
    return <>{children}</>;
  }

  // During hydration (mounted === false) this renders the SAME tree with the
  // chrome left out, so the page keeps its place when the chrome arrives.
  // An earlier version returned a different wrapper before mount, and the
  // flip to the full shell remounted the whole page. When that happened
  // while streamed Suspense content was still arriving, the E2E suite saw
  // the page twice in the DOM (one copy hidden, later in document order,
  // which matches a streamed segment left behind in <body>), and strict-mode
  // locators broke (bd-new on Binder, the chat composer). Keep every
  // chrome element behind `mounted &&` in its own slot, never as an early
  // return with a different wrapper.
  return (
    <div className="flex app-viewport-h overflow-hidden bg-lattice-void">
      {mounted && (
      <>
      {/*
        FE-013: Skip-to-content link for keyboard navigation.
        `focus:z-[100]` corresponds to Z_INDEX.SKIP_LINK in lib/ui/z-index.ts —
        the single documented stacking-order scale for every globally-mounted
        fixed-position component below (see that file for the full pair-by-
        pair collision writeup). Kept as a literal Tailwind class here (not an
        inline style) because it only applies on `:focus`, which inline styles
        can't express without a synthetic focus handler.
      */}
      <a
        href="#main-content"
        onClick={(e) => {
          // The anchor jump alone only scrolls — sequential focus stays
          // wherever it was, so the next Tab walks the sidebar anyway.
          // Move focus into main (it carries tabIndex={-1} for exactly
          // this) so the skip actually bypasses the chrome: FIX-mining-012
          // · FIX-eco-010 · FIX-dx-platform-008 · FIX-schema-013.
          const main = document.getElementById('main-content');
          if (main) {
            e.preventDefault();
            main.focus();
          }
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:top-4 focus:left-4 focus:px-4 focus:py-2 focus:bg-neon-blue focus:text-white focus:rounded-lg focus:outline-none focus:shadow-2xl focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-black"
      >
        Skip to main content
      </a>

      {/* The rail and the phone controls open the same app drawer. */}
      <Rail toolsRef={setRailTools} />
      <Sidebar toolsRef={setDrawerTools} />
      {sessionSidebarEverOpened && (
        <SessionSidebar isOpen={sessionSidebarOpen} onClose={() => setSessionSidebarOpen(false)} />
      )}
      </>
      )}

      <div className={`flex-1 flex flex-col min-w-0 motion-safe:transition-[margin] ${mounted && !collapsed ? 'lg:ml-44' : ''}`}>
        {/* The lens bar, at every width (concept A + B, 2026-12-10): the
            rail navigates, the bar carries the open lens's identity, its
            own strip (LensBarSlot), ask/jump, and the account. */}
        <div className="h-14 shrink-0">
          {mounted && <Topbar
            railTools={railTools}
            drawerTools={drawerTools}
            trailing={
              <>
                <div className="hidden sm:block">
                  <ThemeToggle />
                </div>
                <button
                  onClick={() => {
                    if (drawerTools) setSidebarOpen(false);
                    setSessionSidebarOpen(!sessionSidebarOpen);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
                  title={activeSessionTitle ? `Sessions — ${activeSessionTitle} (Ctrl+Shift+S)` : 'Sessions (Ctrl+Shift+S)'}
                  aria-label="Open sessions"
                >
                  <PanelRight className="h-4 w-4" />
                </button>
              </>
            }
          />}
        </div>
        <div className={`shrink-0 has-[.notice]:bg-[#211c18] text-amber-100 lg:ml-16 ${pathname === '/hub' ? 'min-h-11' : ''} ${pathname === '/lenses/world' ? 'max-lg:pl-14' : ''}`}>
          <div className="relative mx-auto flex max-w-[26rem] items-center justify-end [&>.notice]:flex-1">
            {mounted && <>
              <OfflineBanner />
              <ConnectionStatus />
              {!worldHudHidden && <SystemStatus />}
            </>}
          </div>
        </div>
        {/* CB-1594: the guest banner duplicated the Topbar's Log in / Sign up
            and was clipped by the sidebar; the Topbar carries them alone. */}
        {mounted && <OperatorErrorBanner />}

        <main
          id="main-content"
          data-workspace={pathname === '/hub' ? 'home' : isLensPath(pathname) ? 'app' : undefined}
          role="main"
          tabIndex={-1}
          className={`flex-1 overflow-auto transition-all duration-300 mobile-nav-pad ${isLensPath(pathname) ? 'mobile-nav-pad--lens ' : ''}focus-visible:ring-inset focus-visible:ring-offset-0 lg:ml-16`}
          style={mounted && installBannerFootprint > 0 ? { paddingBottom: `${installBannerFootprint + 16}px` } : undefined}
        >
          <LensErrorBoundary name="Main Content">{children}</LensErrorBoundary>
          {/* Phase P — shared legal footer (Terms / Privacy / DMCA).
              Shown on the pages outside the lenses; inside a lens the
              lens owns the screen (lib/lens-chrome.ts). */}
          {mounted && showsLegalFooter(pathname) && <LegalFooter />}
        </main>
      </div>

      {mounted && (
      <>
      <CommandPalette />
      <Toasts />
      <SystemGuidePanel />
      <FirstWinWizard />
      <HelpButton />
      {/* CK1 — ambient ConKay widget, top-right (the one corner not already
          claimed by FirstWinWizard/CookieConsent bottom-left or
          HelpButton/SyncIndicator/InstallPrompt/ConKayOverlay's own summon
          button bottom-right — see ConKayWidgetLayer.tsx's position note). */}
      {!guest && <ConKayWidgetLayer />}
      {/* The 7-step "Welcome to Concord" platform tour was removed (Dutch,
          2026-10-07): a forced modal walkthrough is cumbersome on a platform
          this large. The cookie notice is now the only first-run gate. */}
      <InstallPrompt />
      <SyncIndicator />
      <CookieConsent />
      <TrainingConsentPrompt />
      {quickCaptureEverOpened && (
        <QuickCapture isOpen={quickCapture.isOpen} onClose={quickCapture.close} />
      )}
      {showNowPlaying && <NowPlayingBar />}
      <MobileNav member={!guest} />
      </>
      )}
    </div>
  );
}
