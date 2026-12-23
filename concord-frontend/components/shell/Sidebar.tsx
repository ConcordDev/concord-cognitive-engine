'use client';

/**
 * Sidebar — Consolidated for Core 5 model with category-grouped extensions.
 *
 * Shows: Dashboard, 5 core lenses (with absorbed lens sub-items),
 * Hub link, system pages, and a collapsible Extensions section grouped
 * by category with search/filter and sovereign role gating.
 */

import { RailAccount } from './RailAccount';
import { AppDrawer } from './AppDrawer';
import { useState, useEffect, useMemo, useCallback, useRef, memo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useUIStore } from '@/store/ui';
import {
  CORE_LENSES,
  getAbsorbedLenses,
  getExtensionsByCategory,
  getLensById,
  getSubLensTree,
  type CoreLensConfig,
  type LensEntry,
  type SubLensTreeNode,
} from '@/lib/lens-registry';
import {
  Home, ChevronLeft, ChevronRight, ChevronDown, X, Compass,
  Puzzle, FlaskConical, Search, Users, Cpu, Building2, Download,
  Globe, Brain, Layers, Star,
} from 'lucide-react';
import { getDestinationsByGroup, isDestination, type DestinationDef } from '@/lib/destinations';
import { cn } from '@/lib/utils';
import { useHUDContext } from '@/components/world/concordia-hud/HUDContextProvider';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

/**
 * Static active-highlight classes per core color.
 *
 * These MUST be complete literal class strings, not `bg-${core.color}/20`
 * template interpolations — Tailwind's JIT scans source for whole class names,
 * so interpolated classes are never generated and get purged in the production
 * build, leaving the active-nav highlight INVISIBLE in prod (it only appeared
 * in dev because the dev server compiles on-demand). See CLAUDE.md Part 5 #7.
 */
const CORE_COLOR_ACTIVE: Record<string, { top: string; sub: string }> = {
  'neon-cyan': { top: 'bg-neon-cyan/20 text-neon-cyan', sub: 'text-neon-cyan bg-neon-cyan/10' },
  'neon-purple': { top: 'bg-neon-purple/20 text-neon-purple', sub: 'text-neon-purple bg-neon-purple/10' },
  'neon-green': { top: 'bg-neon-green/20 text-neon-green', sub: 'text-neon-green bg-neon-green/10' },
  'neon-blue': { top: 'bg-neon-blue/20 text-neon-blue', sub: 'text-neon-blue bg-neon-blue/10' },
  'neon-pink': { top: 'bg-neon-pink/20 text-neon-pink', sub: 'text-neon-pink bg-neon-pink/10' },
};
const DEFAULT_CORE_ACTIVE = { top: 'bg-neon-blue/20 text-neon-blue', sub: 'text-neon-blue bg-neon-blue/10' };
function coreActiveClasses(color: string): { top: string; sub: string } {
  return CORE_COLOR_ACTIVE[color] ?? DEFAULT_CORE_ACTIVE;
}

export function Sidebar({ launcher = false }: { launcher?: boolean } = {}) {
  if (launcher) return <AppDrawer><Directory embedded /></AppDrawer>;
  return <Directory />;
}

function Directory({ embedded = false }: { embedded?: boolean }) {
  const pathname = usePathname();
  const {
    sidebarCollapsed, setSidebarCollapsed,
    sidebarOpen, setSidebarOpen,
    userRole,
  } = useUIStore();
  const [expandedCore, setExpandedCore] = useState<string | null>(null);
  const [showDestinations, setShowDestinations] = useState(true);
  // The 15-root sub-lens tree is a power-user surface — tucked behind a toggle
  // (default collapsed) so the default front door isn't 15 always-on rows deep.
  // Auto-opens below when the active route is a sub-lens.
  const [showSubLenses, setShowSubLenses] = useState(false);
  const [showExtensions, setShowExtensions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());

  // Close mobile sidebar on route change
  useEffect(() => {
    if (!embedded) setSidebarOpen(false);
  }, [pathname, setSidebarOpen, embedded]);

  // Auto-expand the category of the currently active lens
  useEffect(() => {
    if (!pathname) return;
    const match = pathname.match(/^\/lenses\/([^/]+)/);
    const activeLensId = match?.[1];
    if (activeLensId) {
      const categories = getExtensionsByCategory(userRole);
      for (const group of categories) {
        if (group.lenses.some((l) => l.id === activeLensId)) {
          setExpandedCategories((prev) => {
            if (prev.has(group.category)) return prev;
            const next = new Set(prev);
            next.add(group.category);
            return next;
          });
          break;
        }
      }
    }
  }, [pathname, userRole]);

  // Auto-open the Sub-Lenses section when the active route is a sub-lens
  // (/lenses/<parent>/<child>) so a deep link still reveals where you are.
  useEffect(() => {
    if (pathname && /^\/lenses\/[^/]+\/[^/]+/.test(pathname)) {
      setShowSubLenses(true);
    }
  }, [pathname]);

  // Escape closes the innermost open layer (CB-1271): an expanded
  // sub-lens expander first — collapsing it and returning focus to its
  // button, the contract keyboard users expect — then the mobile
  // sidebar itself.
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Only an Escape pressed in the sidebar collapses an expander: Escape in a lens's own
      // field or panel belongs to that lens, and must not fold up the person's navigation.
      const inSidebar = !!(e.target instanceof Node && asideRef.current?.contains(e.target));
      if (expandedCore && inSidebar) {
        e.preventDefault();
        const id = expandedCore;
        setExpandedCore(null);
        requestAnimationFrame(() => {
          document.getElementById(`sidebar-expand-${id}`)?.focus();
        });
      } else if (sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [expandedCore, sidebarOpen, setSidebarOpen]);

  const toggleCategory = useCallback((category: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }, []);

  const showLabel = !sidebarCollapsed || sidebarOpen;

  return (
    <>
      {/* Mobile overlay */}
      {!embedded && sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true" role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
      )}

      {/* Sidebar. CB-1261: while the mobile drawer is closed it must also
          leave the accessibility tree and the tab order — translate alone
          left its controls (Close sidebar + the RailAccount cluster)
          focusable and measurable off-screen on every lens at 390 px.
          visibility:hidden does both; the lg:visible keeps the desktop
          rail (where sidebarOpen is not the governing state) shown. */}
      <aside
        ref={asideRef}
        role="navigation"
        aria-label="Main navigation"
        data-testid="sidebar"
        className={embedded ? 'flex min-h-0 flex-col' : `
          fixed left-0 top-0 h-screen bg-lattice-surface border-r border-lattice-border z-50
          transition-all duration-300 flex flex-col
          ${sidebarCollapsed ? 'lg:w-16' : 'lg:w-64'}
          ${sidebarOpen ? 'w-72 translate-x-0' : 'w-72 -translate-x-full lg:translate-x-0'}
          ${sidebarOpen ? 'visible' : 'invisible lg:visible'}
        `}
      >
        {/* Logo */}
        {!embedded && <div className="h-16 flex items-center justify-between px-4 border-b border-transparent bg-gradient-to-r from-neon-blue/20 via-neon-purple/10 to-transparent bg-[length:100%_1px] bg-bottom bg-no-repeat">
          <Link href="/" className="flex items-center gap-2" aria-label="Go to dashboard">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-cosmic.svg" alt="" aria-hidden="true" width={28} height={28} className="rounded-full brand-glow" />
            {showLabel && (
              <span className="font-display font-bold text-iridescent tracking-[0.18em] text-sm">CONCORD</span>
            )}
          </Link>

          {/* Desktop collapse button */}
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="hidden lg:block p-1.5 rounded-lg hover:bg-lattice-elevated text-gray-400 hover:text-white transition-colors"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>

          {/* Mobile close button */}
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg hover:bg-lattice-elevated text-gray-400 hover:text-white transition-colors"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>}

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-2 no-scrollbar" aria-label="Lens navigation">
          {/* Dashboard link */}
          <div className="mb-4">
            <Link
              href="/hub"
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all',
                pathname === '/' || (embedded && pathname === '/hub')
                  ? 'bg-neon-blue/20 text-neon-blue'
                  : 'text-gray-400 hover:bg-lattice-elevated hover:text-white',
                !showLabel && 'justify-center'
              )}
              title={!showLabel ? 'Dashboard' : undefined}
            >
              <Home className="w-5 h-5 flex-shrink-0" />
              {showLabel && (
                <span className="text-sm font-medium truncate">{embedded ? 'Home' : 'Dashboard'}</span>
              )}
            </Link>
          </div>

          {/* Core 5 Section Label */}
          {showLabel && (
            <p className="px-3 py-1 text-xs uppercase tracking-widest text-gray-400 font-medium mb-1">
              Workspaces
            </p>
          )}

          {/* Core 5 Lenses */}
          <div className="space-y-0.5 mb-4">
            {CORE_LENSES.map((core) => (
              <CoreLensNavItem
                key={core.id}
                core={core}
                pathname={pathname}
                showLabel={showLabel}
                isExpanded={expandedCore === core.id}
                onToggleExpand={() => setExpandedCore(expandedCore === core.id ? null : core.id)}
              />
            ))}
          </div>

          {/* Destinations — the ~19 promoted "full version" lenses beyond the
              Core 6, grouped (Work / Create / Knowledge / Comms). Collapsible so
              the sidebar stays scannable. Everything here is also in the Hub +
              ⌘K; these are the concentrated front doors. */}
          {showLabel && (
            <>
              <button
                onClick={() => setShowDestinations((v) => !v)}
                className="w-full flex items-center gap-2 px-3 py-1 text-xs uppercase tracking-widest text-gray-400 hover:text-gray-300 font-medium mb-1 transition-colors"
                aria-expanded={showDestinations}
              >
                <Star className="w-3.5 h-3.5" />
                <span>Destinations</span>
                <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', !showDestinations && '-rotate-90')} />
              </button>
              {showDestinations && <DestinationsSection pathname={pathname} />}
            </>
          )}

          {/* Sub-Lens Tree — 234 sub-lenses under 15 roots. Collapsible (default
              collapsed) so the default front door stays scannable; auto-opens when
              the active route is a sub-lens. Lazy: the tree only fetches on expand. */}
          {showLabel && (
            <>
              <button
                onClick={() => setShowSubLenses((v) => !v)}
                className="w-full flex items-center gap-2 px-3 py-1 text-xs uppercase tracking-widest text-gray-400 hover:text-gray-300 font-medium mb-1 mt-3 transition-colors"
                aria-expanded={showSubLenses}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Sub-Lenses</span>
                <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', !showSubLenses && '-rotate-90')} />
              </button>
              {showSubLenses && <SubLensTreeSection pathname={pathname} />}
            </>
          )}

          {/* Hub Link */}
          {!embedded && <div className="mb-4">
            <Link
              href="/hub"
              className={cn(
                'flex items-center gap-3 px-3 py-2 rounded-lg transition-all',
                pathname === '/hub'
                  ? 'bg-neon-blue/20 text-neon-blue'
                  : 'text-gray-400 hover:bg-lattice-elevated hover:text-white',
                !showLabel && 'justify-center'
              )}
              title={!showLabel ? 'Lens Hub' : undefined}
            >
              <Compass className="w-5 h-5 flex-shrink-0" />
              {showLabel && (
                <span className="text-sm font-medium truncate">Lens Hub</span>
              )}
            </Link>
          </div>}

          {/* System Pages */}
          {showLabel && (
            <p className="px-3 py-1 text-xs uppercase tracking-widest text-gray-400 font-medium mb-1">
              Systems
            </p>
          )}
          {/* System pages: expanded sidebar only — the rail keeps Core + Hub. */}
          {showLabel && <div className="space-y-0.5 mb-4">
            {[
              { href: '/global', label: 'Global Library', Icon: Globe },
              { href: '/profile', label: 'Profile', Icon: Brain },
              { href: '/hypothesis-lab', label: 'Hypothesis Lab', Icon: FlaskConical },
              { href: '/research', label: 'Research', Icon: Search },
              { href: '/council', label: 'Council', Icon: Users },
              { href: '/agents', label: 'Agents', Icon: Cpu },
              { href: '/cri', label: 'CRI', Icon: Building2 },
              { href: '/ingest', label: 'Ingest', Icon: Download },
            ].map(({ href, label, Icon }) => (
              <Link
                key={href}
                href={href}
                className={cn(
                  'flex items-center gap-3 px-3 py-2 rounded-lg transition-all',
                  pathname === href
                    ? 'bg-neon-blue/20 text-neon-blue'
                    : 'text-gray-400 hover:bg-lattice-elevated hover:text-white',
                  !showLabel && 'justify-center'
                )}
                title={!showLabel ? label : undefined}
              >
                <Icon className="w-4.5 h-4.5 flex-shrink-0" />
                {showLabel && (
                  <span className="text-sm font-medium truncate">{label}</span>
                )}
              </Link>
            ))}
          </div>}

          {/* Extensions Toggle */}
          {showLabel && (
            <button
              onClick={() => setShowExtensions(!showExtensions)}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs uppercase tracking-wider text-gray-400 hover:text-gray-300 transition-colors"
              aria-expanded={showExtensions}
            >
              <Puzzle className="w-3.5 h-3.5" />
              <span>Extensions</span>
              <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', showExtensions && 'rotate-180')} />
            </button>
          )}

          {/* Extension Links — category-grouped with search */}
          {showExtensions && showLabel && (
            <CategoryGroupedExtensions
              pathname={pathname}
              userRole={userRole}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              expandedCategories={expandedCategories}
              onToggleCategory={toggleCategory}
            />
          )}
        </nav>

        {embedded ? (
          <Link href="/settings" className="border-t border-lattice-border p-3">Settings</Link>
        ) : (
          <div className={cn('border-t border-lattice-border', showLabel ? 'p-3' : 'flex justify-center py-3')}>
            <RailAccount expanded={showLabel} />
          </div>
        )}
      </aside>
    </>
  );
}

/** Core lens nav item with expandable absorbed sub-lenses */
const CoreLensNavItem = memo(function CoreLensNavItem({
  core,
  pathname,
  showLabel,
  isExpanded,
  onToggleExpand,
}: {
  core: CoreLensConfig;
  pathname: string;
  showLabel: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
}) {
  const Icon = core.icon;
  const isActive = pathname === core.path;
  const absorbed = getAbsorbedLenses(core.id);
  const isAbsorbedActive = absorbed.some((l) => pathname === l.path);
  const isHighlighted = isActive || isAbsorbedActive;

  return (
    <div>
      <div className="flex items-center">
        <Link
          href={core.path}
          className={cn(
            'flex-1 flex items-center gap-3 px-3 py-2 rounded-lg transition-all',
            isHighlighted
              ? coreActiveClasses(core.color).top
              : 'text-gray-400 hover:bg-lattice-elevated hover:text-white',
            !showLabel && 'justify-center'
          )}
          title={!showLabel ? core.name : undefined}
          aria-current={isActive ? 'page' : undefined}
        >
          <Icon className="w-5 h-5 flex-shrink-0" />
          {showLabel && (
            <span className="text-sm font-medium truncate">{core.name}</span>
          )}
        </Link>

        {/* Expand toggle for absorbed lenses */}
        {showLabel && absorbed.length > 0 && (
          <button
            id={`sidebar-expand-${core.id}`}
            onClick={onToggleExpand}
            className="p-1.5 text-gray-400 hover:text-gray-300 transition-colors rounded"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${core.name} sub-lenses`}
            aria-expanded={isExpanded}
          >
            <ChevronRight className={cn('w-3.5 h-3.5 transition-transform', isExpanded && 'rotate-90')} />
          </button>
        )}
      </div>

      {/* Absorbed sub-lenses */}
      {isExpanded && showLabel && absorbed.length > 0 && (
        <div className="ml-6 mt-0.5 space-y-0.5 border-l border-lattice-border pl-3">
          {absorbed.map((lens) => {
            const SubIcon = lens.icon;
            const isSubActive = pathname === lens.path;
            return (
              <Link
                key={lens.id}
                href={lens.path}
                className={cn(
                  'flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-all',
                  isSubActive
                    ? coreActiveClasses(core.color).sub
                    : 'text-gray-400 hover:text-gray-300 hover:bg-lattice-elevated'
                )}
                aria-current={isSubActive ? 'page' : undefined}
              >
                <SubIcon className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">{lens.tabLabel || lens.name}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
});

/** Grouped list of the ~19 promoted destinations (Work/Create/Knowledge/Comms). */
const DestinationsSection = memo(function DestinationsSection({ pathname }: { pathname: string }) {
  const groups = useMemo(() => getDestinationsByGroup(), []);
  return (
    <div className="space-y-2 mb-4">
      {groups.map((group) => (
        <div key={group.group}>
          <p className={cn('px-3 py-0.5 text-xs uppercase tracking-wider font-semibold', group.color)}>
            {group.label}
          </p>
          <div className="space-y-0.5">
            {group.items.map((dest) => (
              <DestinationLink key={dest.id} dest={dest} pathname={pathname} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});

/** Single destination link. */
const DestinationLink = memo(function DestinationLink({ dest, pathname }: { dest: DestinationDef; pathname: string }) {
  const Icon = dest.icon;
  const href = `/lenses/${dest.id}`;
  const isActive = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-2.5 px-3 py-1.5 rounded-md text-xs transition-all',
        isActive
          ? 'text-neon-cyan bg-neon-cyan/10'
          : 'text-gray-300 hover:text-white hover:bg-lattice-elevated',
      )}
      aria-current={isActive ? 'page' : undefined}
    >
      <Icon className="w-4 h-4 flex-shrink-0" />
      <span className="truncate">{dest.name}</span>
    </Link>
  );
});

/**
 * Category-grouped extensions with search filter and collapsible sections.
 * Respects sovereign role gating — sovereign-only lenses hidden from regular users.
 * World Lens Phase 5 — also respects Sanctum-tier expertise gating
 * (Debug/Admin/Ops Telemetry/Repair Telemetry/Foundry/World Creator hidden
 * below expertiseLevel==='engineering').
 * Destinations (promoted to their own section above) are excluded so they don't
 * appear twice.
 */
const CategoryGroupedExtensions = memo(function CategoryGroupedExtensions({
  pathname,
  userRole,
  searchQuery,
  onSearchChange,
  expandedCategories,
  onToggleCategory,
}: {
  pathname: string;
  userRole: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  expandedCategories: Set<string>;
  onToggleCategory: (category: string) => void;
}) {
  // World Lens Phase 5 (Sanctum tier) — the real, already-live expertise
  // level (newcomer/standard/detailed/engineering), read the same way
  // ConcordiaScene.tsx now reads it for context-sensitive FOV. Entries with
  // `minExpertise` set (Debug/Admin/Ops Telemetry/Repair Telemetry/
  // Foundry/World Creator) only appear once the viewer is at or above that
  // level — see meetsExpertiseGate() in lib/lens-registry.ts.
  const expertiseLevel = useHUDContext((s) => s.expertiseLevel);

  // Get all extension categories filtered by user role, MINUS the promoted
  // destinations (they have their own section — avoid double-listing).
  const categoryGroups = useMemo(
    () =>
      getExtensionsByCategory(userRole, expertiseLevel)
        .map((g) => ({ ...g, lenses: g.lenses.filter((l) => !isDestination(l.id)) }))
        .filter((g) => g.lenses.length > 0),
    [userRole, expertiseLevel]
  );

  // Filter lenses by search query
  const filteredGroups = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return categoryGroups;

    return categoryGroups
      .map((group) => ({
        ...group,
        lenses: group.lenses.filter((lens) => {
          const entry = getLensById(lens.id);
          const haystack = [
            lens.name,
            lens.description,
            ...(entry?.keywords || []),
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(q);
        }),
      }))
      .filter((group) => group.lenses.length > 0);
  }, [categoryGroups, searchQuery]);

  // When searching, all matching categories should appear expanded
  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="mt-2 space-y-1">
      {/* Search input */}
      <div className="px-2 mb-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter lenses..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-lattice-elevated border border-lattice-border rounded-md
                       text-gray-200 placeholder-gray-500 focus:outline-none focus:border-neon-cyan/50 transition-colors"
            aria-label="Filter extension lenses"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-300"
              aria-label="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Category sections */}
      {filteredGroups.map((group) => {
        const isExpanded = isSearching || expandedCategories.has(group.category);

        return (
          <div key={group.category}>
            {/* Category header — clickable to toggle */}
            <button
              onClick={() => onToggleCategory(group.category)}
              className="w-full flex items-center gap-2 px-3 py-1 text-xs uppercase tracking-wider hover:bg-lattice-elevated/50 rounded-md transition-colors"
              aria-expanded={isExpanded}
            >
              <ChevronRight
                className={cn(
                  'w-3 h-3 text-gray-400 transition-transform',
                  isExpanded && 'rotate-90'
                )}
              />
              <span className={group.color}>{group.category}</span>
              <span className="ml-auto text-gray-600 text-xs font-mono">
                {group.lenses.length}
              </span>
            </button>

            {/* Lens items within category */}
            {isExpanded && (
              <div className="mt-0.5 space-y-0.5 ml-2">
                {group.lenses.map((lens) => (
                  <ExtensionLensLink
                    key={lens.id}
                    lens={lens}
                    pathname={pathname}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Empty search state */}
      {filteredGroups.length === 0 && searchQuery && (
        <p className="px-3 py-2 text-xs text-gray-400 italic">
          No lenses match &ldquo;{searchQuery}&rdquo;
        </p>
      )}

      {/* Hub link */}
      <Link
        href="/hub"
        className="flex items-center gap-2 px-3 py-1.5 text-xs text-gray-400 hover:text-neon-cyan transition-colors"
      >
        <span>View all in Hub</span>
        <ChevronRight className="w-3 h-3" />
      </Link>
    </div>
  );
});

/**
 * Sub-Lens Tree Section — lazy-loads the hierarchical sub-lens registry
 * from /api/sub-lens/tree and renders expandable parent → child links.
 *
 * Each parent row has a chevron; children are only rendered after the first
 * expand (lazy hydration). Expanded state persists in localStorage under
 * `concord:sidebar:sub-lens:expanded`.
 */
const SUBLENS_STORAGE_KEY = 'concord:sidebar:sub-lens:expanded';

const SubLensTreeSection = memo(function SubLensTreeSection({
  pathname,
}: {
  pathname: string;
}) {
  const [tree, setTree] = useState<SubLensTreeNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [hydrated, setHydrated] = useState(false);

  // Hydrate expanded state from localStorage (client-only).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(SUBLENS_STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) setExpanded(new Set(arr));
      }
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  // Persist expanded state to localStorage.
  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        SUBLENS_STORAGE_KEY,
        JSON.stringify(Array.from(expanded)),
      );
    } catch {
      /* ignore quota / privacy errors */
    }
  }, [expanded, hydrated]);

  // Fetch the tree once on first mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const t = await getSubLensTree();
        if (!cancelled) {
          setTree(t);
          setError(t.length === 0);
        }
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-expand the parent of the currently active sub-lens route.
  useEffect(() => {
    if (!pathname) return;
    const match = pathname.match(/^\/lenses\/([^/]+)\/([^/]+)/);
    if (match) {
      const [, parent] = match;
      setExpanded((prev) => {
        if (prev.has(parent)) return prev;
        const next = new Set(prev);
        next.add(parent);
        return next;
      });
    }
  }, [pathname]);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  if (loading && !tree) {
    return (
      <div className="px-3 py-2 text-xs text-gray-400 italic">
        Loading tree&hellip;
      </div>
    );
  }

  if (error || !tree || tree.length === 0) {
    return (
      <div className="px-3 py-2 text-xs text-gray-400 italic">
        Sub-lens tree unavailable
      </div>
    );
  }

  return (
    <div className="space-y-0.5 mb-4">
      {tree.map((node) => (
        <SubLensTreeNodeItem
          key={node.id}
          node={node}
          pathname={pathname}
          isExpanded={expanded.has(node.id)}
          onToggle={() => toggle(node.id)}
        />
      ))}
    </div>
  );
});

/** Single parent row + its children, rendered only when expanded. */
const SubLensTreeNodeItem = memo(function SubLensTreeNodeItem({
  node,
  pathname,
  isExpanded,
  onToggle,
}: {
  node: SubLensTreeNode;
  pathname: string;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const parentHref = `/lenses/${node.id}`;
  const isParentActive = pathname === parentHref;
  const activeSubMatch = pathname.match(/^\/lenses\/([^/]+)\/([^/]+)/);
  const isChildActive =
    activeSubMatch && activeSubMatch[1] === node.id;
  const childCount = node.children?.length ?? 0;

  const parentLabel = node.id.charAt(0).toUpperCase() + node.id.slice(1);

  return (
    <div>
      <div className="flex items-center">
        <Link
          href={parentHref}
          className={cn(
            'flex-1 flex items-center gap-2 px-3 py-1.5 rounded-md text-xs transition-all',
            isParentActive || isChildActive
              ? 'bg-neon-purple/10 text-neon-purple'
              : 'text-gray-400 hover:bg-lattice-elevated hover:text-white',
          )}
          aria-current={isParentActive ? 'page' : undefined}
        >
          <Layers className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">{parentLabel}</span>
          <span className="ml-auto text-xs font-mono text-gray-400">
            {childCount}
          </span>
        </Link>
        {childCount > 0 && (
          <button
            onClick={onToggle}
            className="p-1.5 text-gray-400 hover:text-gray-300 transition-colors rounded"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${parentLabel} sub-lenses`}
            aria-expanded={isExpanded}
          >
            <ChevronDown
              className={cn(
                'w-3 h-3 transition-transform',
                isExpanded && 'rotate-180',
              )}
            />
          </button>
        )}
      </div>

      {isExpanded && childCount > 0 && (
        <div className="ml-5 mt-0.5 mb-1 space-y-0.5 border-l border-lattice-border pl-2">
          {node.children.map((child) => {
            const parts = child.id.split('.');
            const leaf = parts.slice(1).join('.') || parts[0];
            const href = `/lenses/${parts[0]}/${parts.slice(1).join('.')}`;
            const isActive = pathname === href;
            const label = leaf
              .replace(/-/g, ' ')
              .replace(/\b\w/g, (c) => c.toUpperCase());
            return (
              <Link
                key={child.id}
                href={href}
                className={cn(
                  'block px-2 py-1 rounded text-xs truncate transition-all',
                  isActive
                    ? 'text-neon-purple bg-neon-purple/10'
                    : 'text-gray-400 hover:text-gray-300 hover:bg-lattice-elevated',
                )}
                title={child.id}
                aria-current={isActive ? 'page' : undefined}
              >
                {label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
});

/** Single extension lens link inside a category group */
const ExtensionLensLink = memo(function ExtensionLensLink({
  lens,
  pathname,
}: {
  lens: LensEntry;
  pathname: string;
}) {
  const Icon = lens.icon;
  const isActive = pathname === lens.path;

  return (
    <Link
      href={lens.path}
      className={cn(
        'flex items-center gap-2 px-3 py-1.5 rounded-md text-xs transition-all',
        isActive
          ? 'text-neon-blue bg-neon-blue/10'
          : 'text-gray-400 hover:text-gray-300 hover:bg-lattice-elevated'
      )}
      title={lens.description}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" />
      <span className="truncate">{lens.name}</span>
    </Link>
  );
});
