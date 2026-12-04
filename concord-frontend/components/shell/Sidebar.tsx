'use client';

/**
 * Sidebar — the app's one navigation rail, in the landing / hub look.
 *
 * Collapsed (default on desktop) it is a slim rail of lens identity marks;
 * expanded it adds names, the lenses you opened recently, and four tucked
 * browse groups (Destinations, More tools, Sub-lenses, Extensions) so the
 * default view stays short. Every lens shows its own artwork / atmosphere
 * through the shared identity component (components/hub/LensIdentityCard),
 * never a look assigned here. Phones get the same content as a drawer.
 */

import { RailAccount } from './RailAccount';
import { useState, useEffect, useMemo, useCallback, useRef, memo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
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
  ChevronLeft, ChevronRight, ChevronDown, X, Compass, Command,
  Puzzle, FlaskConical, Search, Users, Cpu, Building2, Download,
  Globe, Brain, Layers, Star, Wrench,
} from 'lucide-react';
import { getDestinationsByGroup, isDestination, type DestinationDef } from '@/lib/destinations';
import { cn } from '@/lib/utils';
import { useHUDContext } from '@/components/world/concordia-hud/HUDContextProvider';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';
import { LensIdentityMark, lensIdentityVars } from '@/components/hub/LensIdentityCard';
import { lensIdFromPath, recordLensVisit, useRecentLenses } from '@/lib/recent-lenses';

/** Shared item look: quiet until hover, a lit pill + identity-coloured bar when active. */
const itemBase =
  'group relative flex items-center gap-3 rounded-xl text-[13px] font-medium outline-none ' +
  'motion-safe:transition-colors motion-safe:duration-150 ' +
  'focus-visible:ring-2 focus-visible:ring-violet-400/70';
const itemIdle = 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100';
const itemActive = 'bg-white/[0.08] text-white';
/** The active bar takes the lens's own glow (--g) when the item carries identity vars. */
const ActiveBar = () => (
  <span
    aria-hidden="true"
    className="absolute -left-2 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--g,#a78bfa)] shadow-[0_0_10px_var(--g,#a78bfa)]"
  />
);

const SYSTEM_PAGES = [
  { href: '/global', label: 'Global Library', Icon: Globe },
  { href: '/profile', label: 'Profile', Icon: Brain },
  { href: '/hypothesis-lab', label: 'Hypothesis Lab', Icon: FlaskConical },
  { href: '/research', label: 'Research', Icon: Search },
  { href: '/council', label: 'Council', Icon: Users },
  { href: '/agents', label: 'Agents', Icon: Cpu },
  { href: '/cri', label: 'CRI', Icon: Building2 },
  { href: '/ingest', label: 'Ingest', Icon: Download },
];

const CORE_IDS = new Set(CORE_LENSES.map((c) => c.id as string));

export function Sidebar() {
  const pathname = usePathname() ?? '';
  const {
    sidebarCollapsed, setSidebarCollapsed,
    sidebarOpen, setSidebarOpen,
    userRole,
    setCommandPaletteOpen,
  } = useUIStore();
  const [expandedCore, setExpandedCore] = useState<string | null>(null);
  // Browse groups start tucked away so the default rail stays short; each
  // auto-opens when the current page lives inside it.
  const [showDestinations, setShowDestinations] = useState(false);
  const [showSystems, setShowSystems] = useState(false);
  const [showSubLenses, setShowSubLenses] = useState(false);
  const [showExtensions, setShowExtensions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());
  const recent = useRecentLenses();

  // Close mobile sidebar on route change
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname, setSidebarOpen]);

  // Remember the lens being visited (local to this browser).
  useEffect(() => {
    const id = lensIdFromPath(pathname);
    if (id && getLensById(id)) recordLensVisit(id);
  }, [pathname]);

  // Open the browse group that holds the current page.
  useEffect(() => {
    if (!pathname) return;
    if (/^\/lenses\/[^/]+\/[^/]+/.test(pathname)) setShowSubLenses(true);
    if (SYSTEM_PAGES.some((p) => pathname === p.href)) setShowSystems(true);
    const id = lensIdFromPath(pathname);
    if (id && isDestination(id)) setShowDestinations(true);
  }, [pathname]);

  // Auto-expand the category of the currently active lens
  useEffect(() => {
    const activeLensId = lensIdFromPath(pathname);
    if (!activeLensId || isDestination(activeLensId) || CORE_IDS.has(activeLensId)) return;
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
  }, [pathname, userRole]);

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

  // Recent lenses beyond the six workspaces (those are always on the rail).
  const recentLenses = useMemo(
    () =>
      recent
        .filter((id) => !CORE_IDS.has(id))
        .map((id) => getLensById(id))
        .filter((l): l is LensEntry => !!l)
        .slice(0, showLabel ? 5 : 3),
    [recent, showLabel],
  );

  const hubActive = pathname === '/hub' || pathname === '/';

  return (
    <>
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true" role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace} />
      )}

      {/* Sidebar. CB-1261: while the mobile drawer is closed it must also
          leave the accessibility tree and the tab order — translate alone
          left its controls focusable and measurable off-screen on every lens
          at 390 px. visibility:hidden does both; lg:visible keeps the
          desktop rail shown. */}
      <aside
        ref={asideRef}
        role="navigation"
        aria-label="Main navigation"
        data-testid="sidebar"
        data-collapsed={showLabel ? 'false' : 'true'}
        className={cn(
          'fixed left-0 top-0 flex h-screen flex-col border-r border-white/[0.07]',
          'bg-[#06060c] text-zinc-200 motion-safe:transition-[width,transform] motion-safe:duration-300 motion-safe:ease-out',
          sidebarCollapsed ? 'lg:w-16' : 'lg:w-64',
          // Open drawer sits above the phone bottom bar so its footer stays reachable.
          sidebarOpen ? 'z-[60]' : 'z-50',
          sidebarOpen ? 'w-72 translate-x-0 visible' : 'w-72 -translate-x-full invisible lg:translate-x-0 lg:visible',
        )}
      >
        {/* The landing's violet glow + faint stars, behind everything. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-0 opacity-90"
          style={{
            background:
              'radial-gradient(ellipse 120% 40% at 0% 0%, rgba(124,92,255,0.16), transparent 70%),' +
              'radial-gradient(ellipse 100% 30% at 100% 100%, rgba(34,211,238,0.05), transparent 70%)',
          }}
        />

        {/* Brand */}
        <div className={cn('relative flex h-14 flex-shrink-0 items-center', showLabel ? 'justify-between px-3' : 'justify-center px-2')}>
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70"
            aria-label="Concord home"
          >
            <Image src="/brand/orb-o.png" alt="" aria-hidden="true" width={30} height={29} className="drop-shadow-[0_0_10px_rgba(124,92,255,0.55)]" />
            {showLabel && (
              <span className="bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-[13px] font-semibold tracking-[0.28em] text-transparent">
                CONCORD
              </span>
            )}
          </Link>
          {showLabel && (
            <>
              <button
                onClick={() => setSidebarCollapsed(true)}
                className="hidden h-8 w-8 items-center justify-center rounded-lg text-zinc-500 outline-none hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-violet-400/70 lg:flex"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                onClick={() => setSidebarOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 outline-none hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-violet-400/70 lg:hidden"
                aria-label="Close sidebar"
              >
                <X className="h-5 w-5" />
              </button>
            </>
          )}
        </div>

        {/* Search — the ⌘K palette (every lens, page and action). */}
        <div className={cn('relative flex-shrink-0 pb-2', showLabel ? 'px-3' : 'px-2')}>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className={cn(
              'flex h-9 w-full items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] text-zinc-400 outline-none',
              'hover:border-white/[0.16] hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-violet-400/70',
              'motion-safe:transition-colors',
              showLabel ? 'px-3' : 'justify-center',
            )}
            aria-label="Search"
            title="Search or jump to (⌘K)"
            data-testid="sidebar-search"
          >
            <Search className="h-4 w-4 flex-shrink-0" />
            {showLabel && (
              <>
                <span className="flex-1 text-left text-[13px]">Search or jump to…</span>
                <kbd className="hidden items-center gap-0.5 rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 lg:inline-flex">
                  <Command className="h-2.5 w-2.5" />K
                </kbd>
              </>
            )}
          </button>
        </div>

        {/* Navigation */}
        <nav className={cn('relative flex-1 overflow-y-auto pb-4 no-scrollbar', showLabel ? 'px-3' : 'px-2')} aria-label="Lens navigation">
          {/* Hub — home for signed-in people (logo → / → /hub). */}
          <Link
            href="/hub"
            className={cn(itemBase, hubActive ? itemActive : itemIdle, showLabel ? 'px-2 py-1.5' : 'justify-center py-1.5')}
            title={!showLabel ? 'Hub' : undefined}
            aria-label={!showLabel ? 'Hub' : undefined}
            aria-current={pathname === '/hub' ? 'page' : undefined}
          >
            {hubActive && <ActiveBar />}
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/30 to-cyan-400/10 ring-1 ring-inset ring-white/10">
              <Compass className="h-4 w-4 text-violet-200" />
            </span>
            {showLabel && <span className="truncate">Hub</span>}
          </Link>

          {showLabel && <SectionLabel>Workspaces</SectionLabel>}
          {!showLabel && <RailDivider />}
          <div className="space-y-0.5">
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

          {recentLenses.length > 0 && (
            <>
              {showLabel ? <SectionLabel>Recent</SectionLabel> : <RailDivider />}
              <ul className="space-y-0.5" aria-label="Recent lenses" data-testid="sidebar-recent">
                {recentLenses.map((lens) => (
                  <li key={lens.id}>
                    <LensNavLink lens={lens} pathname={pathname} showLabel={showLabel} />
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* Browse — everything else, tucked into four groups. */}
          {showLabel && (
            <div className="mt-5 space-y-0.5">
              <SectionLabel>Browse</SectionLabel>
              <GroupToggle icon={Star} label="Destinations" open={showDestinations} onClick={() => setShowDestinations((v) => !v)} />
              {showDestinations && <DestinationsSection pathname={pathname} />}

              <GroupToggle icon={Wrench} label="More tools" open={showSystems} onClick={() => setShowSystems((v) => !v)} />
              {showSystems && (
                <div className="mb-2 ml-3 space-y-0.5 border-l border-white/[0.07] pl-2">
                  {SYSTEM_PAGES.map(({ href, label, Icon }) => {
                    const active = pathname === href;
                    return (
                      <Link
                        key={href}
                        href={href}
                        className={cn(itemBase, active ? itemActive : itemIdle, 'gap-2.5 px-2 py-1.5 text-xs')}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon className="h-3.5 w-3.5 flex-shrink-0" />
                        <span className="truncate">{label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}

              <GroupToggle icon={Layers} label="Sub-Lenses" open={showSubLenses} onClick={() => setShowSubLenses((v) => !v)} />
              {showSubLenses && <SubLensTreeSection pathname={pathname} />}

              <GroupToggle icon={Puzzle} label="Extensions" open={showExtensions} onClick={() => setShowExtensions((v) => !v)} />
              {showExtensions && (
                <CategoryGroupedExtensions
                  pathname={pathname}
                  userRole={userRole}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  expandedCategories={expandedCategories}
                  onToggleCategory={toggleCategory}
                />
              )}
            </div>
          )}

        </nav>

        {/* Footer — notifications, theme, sessions, help, account (members);
            Log in / Sign up (guests). */}
        <div className={cn('relative flex-shrink-0 border-t border-white/[0.07]', showLabel ? 'p-3' : 'flex flex-col items-center gap-1 py-3')}>
          {/* Collapsed rail: open the full sidebar — pinned here so it never scrolls away. */}
          {!showLabel && (
            <button
              onClick={() => setSidebarCollapsed(false)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 outline-none hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-violet-400/70"
              aria-label="Expand sidebar"
              title="Expand sidebar"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
          <RailAccount expanded={showLabel} />
        </div>
      </aside>
    </>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 mt-5 px-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-zinc-500">{children}</p>
  );
}

function RailDivider() {
  return <div aria-hidden="true" className="mx-auto my-2.5 h-px w-6 bg-white/[0.08]" />;
}

function GroupToggle({
  icon: Icon,
  label,
  open,
  onClick,
}: {
  icon: typeof Star;
  label: string;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(itemBase, itemIdle, 'w-full px-2 py-1.5')}
      aria-expanded={open}
    >
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-white/[0.04] ring-1 ring-inset ring-white/[0.06]">
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="flex-1 truncate text-left">{label}</span>
      <ChevronDown className={cn('h-3.5 w-3.5 text-zinc-500 motion-safe:transition-transform', !open && '-rotate-90')} />
    </button>
  );
}

/** One lens, shown with its identity mark (recent list). */
const LensNavLink = memo(function LensNavLink({
  lens,
  pathname,
  showLabel,
}: {
  lens: LensEntry;
  pathname: string;
  showLabel: boolean;
}) {
  const active = pathname === lens.path || pathname.startsWith(`${lens.path}/`);
  return (
    <Link
      href={lens.path}
      style={lensIdentityVars(lens)}
      className={cn(itemBase, active ? itemActive : itemIdle, showLabel ? 'px-2 py-1' : 'justify-center py-1')}
      title={!showLabel ? lens.name : undefined}
      aria-label={!showLabel ? lens.name : undefined}
      aria-current={active ? 'page' : undefined}
      data-lens-nav={lens.id}
    >
      {active && <ActiveBar />}
      <LensIdentityMark lens={lens} size={showLabel ? 28 : 32} />
      {showLabel && <span className="truncate">{lens.name}</span>}
    </Link>
  );
});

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
  const entry = getLensById(core.id);
  const isActive = pathname === core.path;
  const absorbed = getAbsorbedLenses(core.id);
  const isAbsorbedActive = absorbed.some((l) => pathname === l.path);
  const isHighlighted = isActive || isAbsorbedActive;

  return (
    <div style={entry ? lensIdentityVars(entry) : undefined}>
      <div className="flex items-center">
        <Link
          href={core.path}
          className={cn(
            itemBase,
            'flex-1',
            isHighlighted ? itemActive : itemIdle,
            showLabel ? 'px-2 py-1' : 'justify-center py-1',
          )}
          title={!showLabel ? core.name : undefined}
          aria-label={!showLabel ? core.name : undefined}
          aria-current={isActive ? 'page' : undefined}
          data-lens-nav={core.id}
        >
          {isHighlighted && <ActiveBar />}
          {entry ? (
            <LensIdentityMark lens={entry} size={showLabel ? 28 : 32} />
          ) : (
            <Icon className="h-5 w-5 flex-shrink-0" />
          )}
          {showLabel && <span className="truncate">{core.name}</span>}
        </Link>

        {/* Expand toggle for absorbed lenses */}
        {showLabel && absorbed.length > 0 && (
          <button
            id={`sidebar-expand-${core.id}`}
            onClick={onToggleExpand}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 outline-none hover:bg-white/[0.05] hover:text-zinc-200 focus-visible:ring-2 focus-visible:ring-violet-400/70"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${core.name} sub-lenses`}
            aria-expanded={isExpanded}
          >
            <ChevronRight className={cn('h-3.5 w-3.5 motion-safe:transition-transform', isExpanded && 'rotate-90')} />
          </button>
        )}
      </div>

      {/* Absorbed sub-lenses */}
      {isExpanded && showLabel && absorbed.length > 0 && (
        <div className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-white/[0.07] pl-2">
          {absorbed.map((lens) => {
            const SubIcon = lens.icon;
            const isSubActive = pathname === lens.path;
            return (
              <Link
                key={lens.id}
                href={lens.path}
                className={cn(itemBase, isSubActive ? itemActive : itemIdle, 'gap-2 px-2 py-1.5 text-xs')}
                aria-current={isSubActive ? 'page' : undefined}
              >
                <SubIcon className="h-3.5 w-3.5 flex-shrink-0" />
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
    <div className="mb-2 ml-3 space-y-2 border-l border-white/[0.07] pl-2">
      {groups.map((group) => (
        <div key={group.group}>
          <p className="px-2 pb-0.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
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
        'flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-xs transition-all',
        isActive
          ? 'text-white bg-white/[0.08]'
          : 'text-zinc-300 hover:text-white hover:bg-white/[0.05]',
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
    <div className="mb-2 ml-3 mt-1 space-y-1 border-l border-white/[0.07] pl-2">
      {/* Search input */}
      <div className="px-2 mb-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter lenses..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white/[0.04] border border-white/[0.07] rounded-lg
                       text-zinc-200 placeholder-gray-500 focus:outline-none focus:border-violet-400/50 transition-colors"
            aria-label="Filter extension lenses"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-300"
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
              className="w-full flex items-center gap-2 px-3 py-1 text-xs uppercase tracking-wider hover:bg-white/[0.04] rounded-lg transition-colors"
              aria-expanded={isExpanded}
            >
              <ChevronRight
                className={cn(
                  'w-3 h-3 text-zinc-400 transition-transform',
                  isExpanded && 'rotate-90'
                )}
              />
              <span className="text-zinc-400">{group.category}</span>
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
        <p className="px-3 py-2 text-xs text-zinc-400 italic">
          No lenses match &ldquo;{searchQuery}&rdquo;
        </p>
      )}

      {/* Hub link */}
      <Link
        href="/hub"
        className="flex items-center gap-2 px-3 py-1.5 text-xs text-zinc-400 hover:text-violet-200 transition-colors"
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
      <div className="px-3 py-2 text-xs text-zinc-400 italic">
        Loading tree&hellip;
      </div>
    );
  }

  if (error || !tree || tree.length === 0) {
    return (
      <div className="px-3 py-2 text-xs text-zinc-400 italic">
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
            'flex-1 flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs transition-all',
            isParentActive || isChildActive
              ? 'bg-white/[0.08] text-white'
              : 'text-zinc-400 hover:bg-white/[0.05] hover:text-white',
          )}
          aria-current={isParentActive ? 'page' : undefined}
        >
          <Layers className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">{parentLabel}</span>
        </Link>
        {childCount > 0 && (
          <button
            onClick={onToggle}
            className="p-1.5 text-zinc-400 hover:text-zinc-300 transition-colors rounded"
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
        <div className="ml-5 mt-0.5 mb-1 space-y-0.5 border-l border-white/[0.07] pl-2">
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
                    ? 'text-white bg-white/[0.08]'
                    : 'text-zinc-400 hover:text-zinc-300 hover:bg-white/[0.05]',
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
        'flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs transition-all',
        isActive
          ? 'text-white bg-white/[0.08]'
          : 'text-zinc-400 hover:text-zinc-300 hover:bg-white/[0.05]'
      )}
      title={lens.description}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" />
      <span className="truncate">{lens.name}</span>
    </Link>
  );
});
