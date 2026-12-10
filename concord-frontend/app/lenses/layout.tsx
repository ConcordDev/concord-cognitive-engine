'use client';

import { Suspense, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { CoreLensNav } from '@/components/common/CoreLensNav';
import { DestinationNav } from '@/components/common/DestinationNav';
import { HostLensNav } from '@/components/common/HostLensNav';
import { getDestinationForLens } from '@/lib/destinations';
import { getHostChildren, getHostForLens } from '@/lib/lens-hosts';
import { ConKayOverlay } from '@/components/conkay/ConKayOverlay';
import { GlobalPanelHost } from '@/components/panels/GlobalPanelHost';
import { CrossMountedPanels } from '@/components/panels/CrossMountedPanels';
import { LensErrorBoundary } from '@/components/common/LensErrorBoundary';
import { RepairBoundary } from '@/components/RepairBoundary';
import { QuickCapture } from '@/components/common/QuickCapture';
import { LensToolbar } from '@/components/lens/LensToolbar';
import { DepthBadge, DepthBadgeHostContext, DepthTierBanner } from '@/components/lens/DepthBadge';
import { ActivityTimeline } from '@/components/common/ActivityTimeline';
import DomainAssistant from '@/components/common/DomainAssistant';
import { CrossDomainConnections } from '@/components/common/CrossDomainConnections';
import { SkeletonCard } from '@/components/common/Skeleton';
import { LensStateProvider } from '@/components/lens/LensStateProvider';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useDiegetic } from '@/hooks/useDiegetic';
import { LensIdentityMark, lensIdentityVars } from '@/components/hub/LensIdentityCard';
import {
  isCoreLens,
  getParentCoreLens,
  getLensById,
  type CoreLensId,
} from '@/lib/lens-registry';

/**
 * Automatically renders CoreLensNav for any lens in a core workspace.
 * Works for core lenses (chat, board, graph, code, studio) and absorbed sub-lenses.
 */
function CoreLensNavWrapper() {
  const pathname = usePathname();
  const match = pathname.match(/^\/lenses\/([^/]+)/);
  const slug = match?.[1];

  if (!slug) return null;

  if (isCoreLens(slug)) {
    return <CoreLensNav coreLensId={slug as CoreLensId} />;
  }

  const parentId = getParentCoreLens(slug);
  if (parentId) {
    return <CoreLensNav coreLensId={parentId} />;
  }

  // Host lenses (lib/lens-hosts) get the same integrated workspace tab bar:
  // the host + its grouped lenses as tabs, shown on the host and any of its
  // children. A host with no member-facing children shows no bar.
  if (getHostChildren(slug).length > 0) {
    return <HostLensNav hostId={slug} />;
  }
  const hostId = getHostForLens(slug);
  if (hostId) {
    return <HostLensNav hostId={hostId} />;
  }

  // Destinations get the same integrated workspace tab bar: the destination +
  // its grouped lenses as tabs, shown on the destination and any of its members.
  const dest = getDestinationForLens(slug);
  if (dest) {
    return <DestinationNav destinationId={dest.id} />;
  }

  return null;
}

/**
 * The lens's name in its header row, with its identity mark (artwork /
 * atmosphere from lib/lens-world). Below sm the Topbar already shows it.
 */
function LensHeaderTitle({ slug, label, alwaysShow = false }: { slug: string; label: string; alwaysShow?: boolean }) {
  const entry = getLensById(slug);
  return (
    <span
      className={`${alwaysShow ? 'inline-flex' : 'hidden sm:inline-flex'} flex-shrink-0 items-center gap-2 text-[13px] font-semibold tracking-[-0.005em] text-zinc-100`}
      data-testid="lens-header-title"
    >
      {entry && <LensIdentityMark lens={entry} size={22} className="rounded-md" />}
      {label}
    </span>
  );
}

/** A hairline under the lens header, lit in the lens's own colour. */
function LensHeaderGlow({ slug }: { slug: string }) {
  const entry = getLensById(slug);
  return (
    <span
      aria-hidden="true"
      style={entry ? lensIdentityVars(entry) : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-[linear-gradient(90deg,transparent,var(--g,rgba(167,139,250,0.6))_18%,rgba(255,255,255,0.06)_55%,transparent)] opacity-70"
    />
  );
}

/**
 * Derives domain slug and human-readable label from the current pathname.
 */
function useLensMeta() {
  const pathname = usePathname();
  return useMemo(() => {
    const match = pathname.match(/^\/lenses\/([^/]+)/);
    const slug = match?.[1] || '';
    const entry = slug ? getLensById(slug) : undefined;
    const label = entry?.name || slug.charAt(0).toUpperCase() + slug.slice(1);
    return { slug, label };
  }, [pathname]);
}

/**
 * Universal features on every lens page, behind ONE header row:
 *   left  — workspace tabs (core lens / destination) when the lens has any
 *   right — LensToolbar: DTU count, Ask, and one button per mounted tool
 *           (capture ⌘N, assistant ⌘/, agent, connections, cross-lens panels,
 *           activity), share, export
 * The tools render their panels on demand and no floating triggers of their
 * own, so nothing stacks over the lens. System status lives in the Topbar.
 */
function UniversalLensFeatures({ children }: { children: React.ReactNode }) {
  const { slug, label } = useLensMeta();

  // Apply per-lens visual identity (CSS variables)
  useLensIdentity(slug);

  if (!slug) return <>{children}</>;

  const hasWorkspaceNav =
    isCoreLens(slug) ||
    getParentCoreLens(slug) != null ||
    getHostChildren(slug).length > 0 ||
    getHostForLens(slug) != null ||
    getDestinationForLens(slug) != null;

  return (
    <DepthBadgeHostContext.Provider value={true}>
    <div className="flex flex-col h-full min-h-0">
      {/* One quiet header row (lens north stars): lens label + data tier +
          workspace tabs on the left; share / export / ⋯ tools on the right. */}
      <div className="relative flex h-11 flex-shrink-0 items-center gap-2 px-3 sm:h-12 sm:gap-3 sm:px-4" data-testid="lens-header">
        {/* Below sm the Topbar already shows the lens name: one compact row.
            When a workspace pill renders, the page heading already names the
            current lens, so the standalone title would duplicate it. */}
        {!hasWorkspaceNav && <LensHeaderTitle slug={slug} label={label} />}
        <DepthBadge lensId={slug} size="sm" inToolbar />
        <div className="min-w-0 flex-1">
          <CoreLensNavWrapper />
        </div>
        <LensToolbar domain={slug} domainLabel={label} />
        <LensHeaderGlow slug={slug} />
      </div>

      {/* Visible tier banner bar: the pill above shows the tier label;
          this bar prints the tier sentence itself as visible text
          (Pair 2 banner-bar build — the sentence previously reached
          sighted users only as the pill's hover tooltip). */}
      <DepthTierBanner lensId={slug} />

      {/* Main lens content — per-lens Suspense boundary.
          LensStateProvider preserves scroll/filter/draft state across
          lens navigation, keyed by the current domain slug. */}
      <LensStateProvider domain={slug} className="flex-1 min-h-0">
        <Suspense
          fallback={
            <div className="space-y-4 p-6">
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </div>
          }
        >
          {children}
        </Suspense>
      </LensStateProvider>

      {/* Cross-lens panels — curated panels from OTHER lenses that deepen this
          destination (lib/panel-affinity). Renders only on destinations with a
          curated affinity list; null elsewhere. Pure recombination, no new build. */}
      <CrossMountedPanels destination={slug} />

      {/* Bottom: Activity Timeline */}
      <ActivityTimeline domain={slug} />

      {/* Tool panels — opened from LensToolbar, no floating triggers */}
      <QuickCapture domain={slug} />
      <DomainAssistant domain={slug} domainLabel={label} />
      <CrossDomainConnections domain={slug} domainLabel={label} />

    </div>
    </DepthBadgeHostContext.Provider>
  );
}

/**
 * Diegetic layout — a lens opened inside the in-world station frame
 * (LensStationOverlay, ?diegetic=1). Drops the lens chrome (nav, context bar,
 * timeline, floating FABs, command palette) and renders the lens full-bleed,
 * keeping only the error/repair boundaries, state preservation, and per-lens
 * visual identity. The StationOverlayShell already frames it in-world.
 */
function DiegeticLensLayout({ children }: { children: React.ReactNode }) {
  const { slug } = useLensMeta();
  useLensIdentity(slug);
  return (
    <LensErrorBoundary name="Lens">
      <RepairBoundary lens={slug || 'unknown'}>
        <LensStateProvider domain={slug} className="h-full min-h-0">
          <Suspense
            fallback={
              <div className="space-y-4 p-6">
                <SkeletonCard />
                <SkeletonCard />
              </div>
            }
          >
            {children}
          </Suspense>
        </LensStateProvider>
      </RepairBoundary>
    </LensErrorBoundary>
  );
}

/**
 * Full-bleed layout — a lens that owns the whole viewport (its own transport,
 * panels, and chrome) but is still a web landing surface, so the platform
 * chrome rule applies: the data-tier banner paints in the standard header
 * position (S12), fed by the same manifest source as every other lens.
 * Only the header row is added — no toolbar, tool panels, cross-lens panels,
 * or activity timeline. The host context suppresses per-page badges, so the
 * chip appears exactly once, in the header, on the landing and every
 * working surface alike.
 */
function FullBleedLensLayout({ children }: { children: React.ReactNode }) {
  const { slug, label } = useLensMeta();
  useLensIdentity(slug);
  return (
    <LensErrorBoundary name="Lens">
      <RepairBoundary lens={slug || 'unknown'}>
        <DepthBadgeHostContext.Provider value={true}>
          <div className="flex flex-col h-full min-h-0">
            <div className="relative flex h-12 flex-shrink-0 items-center gap-3 px-4" data-testid="lens-header">
              <LensHeaderTitle slug={slug} label={label} alwaysShow />
              <LensHeaderGlow slug={slug} />
              <DepthBadge lensId={slug} size="sm" inToolbar />
            </div>
            <DepthTierBanner lensId={slug} />
            <LensStateProvider domain={slug} className="flex-1 min-h-0">
              <Suspense
                fallback={
                  <div className="space-y-4 p-6">
                    <SkeletonCard />
                    <SkeletonCard />
                    <SkeletonCard />
                  </div>
                }
              >
                {children}
              </Suspense>
            </LensStateProvider>
          </div>
        </DepthBadgeHostContext.Provider>
      </RepairBoundary>
    </LensErrorBoundary>
  );
}

/** Lenses that own the whole viewport and skip the universal lens chrome. */
const FULL_BLEED_LENSES: ReadonlySet<string> = new Set(['studio']);

/**
 * FE-012 + FE-014: Lens layout with loading isolation, error containment,
 * automatic CoreLensNav for core workspace lenses, and universal features
 * (Smart Context Bar, Quick Capture, Domain AI Assistant, Cross-Domain
 * Connections, Brain Monitor, Activity Timeline, Export Menu). Command
 * Palette (Cmd+K) is mounted once, app-wide, by AppShell — not here.
 */
export default function LensLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const lensName = pathname.split('/lenses/')[1]?.split('/')[0] || 'unknown';
  const diegetic = useDiegetic();

  // In-world station frame: render the lens bare (chrome lives in the world).
  if (diegetic) {
    return <DiegeticLensLayout>{children}</DiegeticLensLayout>;
  }

  // Studio is a full-screen music app with its own transport and panels, so
  // it renders without the generic lens chrome (tool panels, cross-lens
  // panels, activity timeline) — but its landing is a web surface, so the
  // tier banner still paints in the standard header position (S12).
  if (FULL_BLEED_LENSES.has(lensName)) {
    return <FullBleedLensLayout>{children}</FullBleedLensLayout>;
  }

  return (
    <>
      {/* CommandPalette is NOT mounted here — AppShell (the app-wide shell
          wrapping every route) already mounts one instance. A second copy
          here double-rendered the whole overlay on every lens page: two
          `[role="dialog"]` trees, duplicate `id="palette-item-*"` DOM ids,
          and two independent Ctrl+K listeners racing on the same shared
          store value (this is what broke keyboard nav — see AppShell.tsx). */}
      {/* ConKay — summonable on ANY lens (⌘/Ctrl+J), operates the host lens'
          real macros. The cross-lens "take over and operate" surface. */}
      {/* @modal-escape-ok: ConKayOverlay manages its own Escape-to-close (ConKayOverlay.tsx:168). */}
      <ConKayOverlay />
      {/* GlobalPanelHost — summon ANY registered panel as a modal over any lens
          (lib/panel-dispatcher openPanel + command palette). The ad-hoc half of
          cross-mounting; the inverse of ConKay (a feature into any lens). */}
      <GlobalPanelHost />
      <LensErrorBoundary name="Lens">
        <RepairBoundary lens={lensName}>
          <Suspense
            fallback={
              <div className="space-y-4 p-6">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            }
          >
            <UniversalLensFeatures>
              {children}
            </UniversalLensFeatures>
          </Suspense>
        </RepairBoundary>
      </LensErrorBoundary>
    </>
  );
}

