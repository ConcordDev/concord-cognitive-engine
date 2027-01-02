'use client';

/**
 * FE-007: Global Command Palette — Cmd/Ctrl+K to search the 83 apps, the
 * pages inside them, and the things you can do from here.
 *
 * - Reads lens list from the canonical lens registry via getCommandPaletteLenses()
 * - Open/close state managed by Zustand UI store (commandPaletteOpen)
 * - Fuzzy matching on name + keywords + description
 * - Arrow key navigation, Enter to select, Escape to close
 * - framer-motion for smooth open/close animation
 * - Tailwind + lattice dark theme styling
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { shouldIgnoreLensHotkey } from '@/lib/a11y/editable-target';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Search, CornerDownLeft, ArrowUp, ArrowDown, Sparkles, LayoutPanelLeft,
  Dice5, Zap, Crosshair, Ghost, Hourglass, Swords, Skull, Wrench,
  ScrollText, Ruler, Layers, Radar, Coins, Eye, Link2,
} from 'lucide-react';
import { useUIStore } from '@/store/ui';
import {
  getCommandPaletteLenses,
  LENS_CATEGORIES,
  type LensEntry,
} from '@/lib/lens-registry';
import { useHUDContext } from '@/components/world/concordia-hud/HUDContextProvider';
import { allPanels } from '@/lib/panel-registry';
import { openPanel } from '@/lib/panel-dispatcher';
import { cn } from '@/lib/utils';
// FIX-crafting-007: the palette renders the current lens's registered
// commands as findable actions (see lensActions below).
import { useKeyboardOptional, type Shortcut } from '@/lib/keyboard';
import { scoreEntry, WEAK_MATCH } from '@/lib/palette-search';
import { buildAppDirectory, scoreApps, type AppEntry } from '@/lib/shell/app-directory';
import { safeGetItem } from '@/lib/safe-storage';
import { useFoundWork, type FoundWork } from '@/lib/threads';
import { OPERATOR_PAGES, SHELF_CATEGORIES } from '@/lib/shell/shelf';

const AppMark = dynamic(() => import('@/components/threads/AppMark').then((m) => m.AppMark), { ssr: false, loading: () => <span className="h-8 w-8" /> });
/** Providers sets this once the account answers; a guest has no work to search. */
const signedIn = () => typeof window !== 'undefined' && !!safeGetItem(window.localStorage, 'concord_entered');

// ── Fuzzy matching ──────────────────────────────────────────────

/**
 * Score a lens entry against a query over name, keywords and description
 * (lib/palette-search). Real words win; fuzzyScore (every query letter in order
 * inside one word) is only the fallback for typos. Returns the best (lowest) score, or -1 if no match.
 */
function scoreLens(lens: LensEntry, query: string): number {
  const s = scoreEntry(lens, query);
  // Panels are pieces of a lens: list them after the lenses that match as well.
  return s !== -1 && query && lens.id.startsWith('panel:') ? s + 6 : s;
}

interface PaletteGroup { category: string; label: string; color: string; lenses: LensEntry[] }

const SHELF_ORDER = Object.keys(SHELF_CATEGORIES);

/** Apps under their shelf category, everything else under its own, first seen first. */
function byGroup(lenses: readonly LensEntry[]): PaletteGroup[] {
  const groups = new Map<string, PaletteGroup>();
  const shelfRank = (lens: AppEntry) => (lens.shelf ? SHELF_ORDER.indexOf(lens.shelf.category) : 0);
  const apps = lenses.filter((l: AppEntry) => l.shelf).sort((a, b) => shelfRank(a) - shelfRank(b));
  let next = 0;
  for (const entry of lenses) {
    const lens: AppEntry = (entry as AppEntry).shelf ? apps[next++] : entry;
    const key = lens.shelf ? `shelf-${lens.shelf.category}` : lens.category;
    let group = groups.get(key);
    if (!group) {
      group = lens.shelf
        ? { category: key, label: SHELF_CATEGORIES[lens.shelf.category], color: 'text-gray-400', lenses: [] }
        : { category: key, label: LENS_CATEGORIES[lens.category].label, color: LENS_CATEGORIES[lens.category].color, lenses: [] };
      groups.set(key, group);
    }
    group.lenses.push(lens);
  }
  return [...groups.values()];
}

/** A lens action has only its description to match on. */
function scoreAction(description: string, query: string): number {
  return scoreEntry({ name: description, description: '' }, query);
}

// ── Component ───────────────────────────────────────────────────

/**
 * Optional controlled-mode props. When omitted, the palette mirrors
 * the UI store's `commandPaletteOpen` flag (default behaviour). When
 * supplied, the consumer owns open/close — useful inside modals,
 * fullscreen world experiences, or tests that want explicit control.
 */
export interface CommandPaletteProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export function CommandPalette({ isOpen: isOpenProp, onClose }: CommandPaletteProps = {}) {
  const router = useRouter();
  const storeIsOpen = useUIStore((s) => s.commandPaletteOpen);
  const setStoreOpen = useUIStore((s) => s.setCommandPaletteOpen);
  const isControlled = isOpenProp !== undefined;
  const isOpen = isControlled ? isOpenProp : storeIsOpen;
  const setOpen = useCallback((next: boolean) => {
    if (isControlled) {
      if (!next) onClose?.();
    } else {
      setStoreOpen(next);
    }
  }, [isControlled, onClose, setStoreOpen]);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // World Lens Phase 5 (Sanctum tier) — real, already-live expertise level;
  // Debug/Admin/Ops Telemetry/Repair Telemetry/Foundry/World Creator are
  // hidden from search results below expertiseLevel==='engineering'.
  const expertiseLevel = useHUDContext((s) => s.expertiseLevel);
  // Real user role (synced in Providers.tsx from /api/auth/me) — gates
  // sovereign lenses (admin/command-center) out of search results for
  // non-admin/sovereign users, the same as the app drawer.
  const userRole = useUIStore((s) => s.userRole);

  // The apps, from the pages this person may open.
  const apps = useMemo(
    () => buildAppDirectory(getCommandPaletteLenses(expertiseLevel, userRole)),
    [expertiseLevel, userRole],
  );

  // Everything that is not an app: actions, panels, modes, and, for whoever
  // runs the site, the operator screens. ConKay — Kay, Concord's
  // voice-native AI majordomo — is prepended as a "hidden staple" so it
  // can be summoned from anywhere; selecting it opens the ⌘J overlay here.
  const extras = useMemo(() => {
    const conkay: LensEntry = {
      // Distinct from the 'conkay' registry lens (the full workspace): this
      // entry summons the ⌘J overlay on the current lens.
      id: 'conkay:summon',
      name: 'ConKay — Summon Kay',
      icon: Sparkles,
      description: 'Voice-native AI majordomo · your archives + research + live visualizations',
      category: 'core',
      showInSidebar: false,
      showInCommandPalette: true,
      path: '/lenses/conkay',
      order: 0,
      keywords: ['conkay', 'kay', 'jarvis', 'friday', 'assistant', 'majordomo', 'voice', 'ai', 'brief'],
    };
    // Cross-lens panels — every registered panel is summonable from anywhere as
    // a modal (GlobalPanelHost). Surfaced as `panel:<id>` pseudo-entries so the
    // same fuzzy search finds them; selecting one calls openPanel (see below).
    const panelEntries: LensEntry[] = allPanels().map((p) => ({
      id: `panel:${p.id}`,
      name: `Panel — ${p.label}`,
      icon: LayoutPanelLeft,
      description: p.description || 'Cross-lens panel',
      category: 'system',
      showInSidebar: false,
      showInCommandPalette: true,
      path: '',
      order: 900,
      keywords: ['panel', ...(p.keywords ?? [])],
    }));
    // Run-mode entries (DA4) — pseudo-entries `mode:<id>` that dispatch
    // `concordia:start-mode` instead of navigating (see navigateToLens
    // below). ids/labels mirror GameModesHotbarGroup.tsx's MODES exactly —
    // that component is the one real consumer of the dispatched event.
    const modeEntries: LensEntry[] = [
      {
        id: 'mode:roguelite',
        name: 'Start Mode — Roguelite',
        icon: Dice5,
        description: 'Enter a procgen region. Die or extract — meta-currency banks.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 910,
        keywords: ['mode', 'roguelite', 'run', 'procgen'],
      },
      {
        id: 'mode:horde',
        name: 'Start Mode — Horde',
        icon: Zap,
        description: 'Bullet heaven. Auto-attack. Wave scaling.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 911,
        keywords: ['mode', 'horde', 'wave', 'survival'],
      },
      {
        id: 'mode:extraction',
        name: 'Start Mode — Extraction',
        icon: Crosshair,
        description: 'Tarkov-lite. Pickup loot. Reach the extract zone before timer.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 912,
        keywords: ['mode', 'extraction', 'loot', 'raid'],
      },
      {
        id: 'mode:horror-ghost',
        name: 'Start Mode — Horror (Ghost)',
        icon: Ghost,
        description: 'Host an asymmetric horror session as the ghost.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 913,
        keywords: ['mode', 'horror', 'ghost', 'asymmetric'],
      },
      {
        id: 'mode:time-loop',
        name: 'Start Mode — Time Loop',
        icon: Hourglass,
        description: 'Enter a looped world. 22-min cycles. Memories survive.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 914,
        keywords: ['mode', 'time-loop', 'loop'],
      },
      {
        id: 'mode:brawl',
        name: 'Start Mode — Brawl',
        icon: Swords,
        description: 'Fist-only 1v1. Sifu profile. Open the matchmaker.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 915,
        keywords: ['mode', 'brawl', 'pvp', 'matchmaker'],
      },
      // Wave 4 gap-closure — dungeon instances (server/lib/dungeon-instance.js)
      // need an encounter picker rather than a single confirm-and-POST flow,
      // so this doesn't reuse GameModesHotbarGroup's single-`start()` shape.
      // It opens DungeonHUD's own encounter browser instead (see the
      // `mode:dungeon` special-case in navigateToLens below).
      {
        id: 'mode:dungeon',
        name: 'Dungeons — browse encounters',
        icon: Skull,
        description: 'Phased boss instances. Party damage share + loot by contribution.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 916,
        keywords: ['mode', 'dungeon', 'raid', 'boss', 'instance'],
      },
    ];
    // System-surface deep links — pseudo-entries `system:<id>` that navigate
    // to a lens and then scroll/focus a specific in-page anchor, for real
    // surfaces that already exist but are easy to miss buried in a longer
    // page (see `system:repair-cortex` handling in navigateToLens below).
    const systemEntries: LensEntry[] = [
      {
        id: 'system:repair-cortex',
        name: 'Repair Cortex — status',
        icon: Wrench,
        description: 'Self-healing loop status + force a repair cycle (Attention lens).',
        category: 'system',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '/lenses/attention',
        order: 920,
        keywords: ['repair', 'cortex', 'self-healing', 'prophet-check', 'fix', 'attention'],
      },
    ];
    // Wave-continuation dead-event-listener fix (DET-C batch 2) — these six
    // world HUDs each already listen for a `concordia:open-*` / `*-toggle`
    // window event (StatusWindowHUD's own header comment says so
    // explicitly: "Discoverable via the command palette, matching the
    // concordia:open-* dispatch idiom other palette-launched HUDs (e.g.
    // DungeonHUD) use") but the palette-side half of that idiom was never
    // added for any of them — verified via the runtime dead-event-listener
    // detector (dead_event_listener findings), not grep. RogueliteUnlockShop
    // had ZERO other way to open it (no button, no keybind) — a fully
    // unreachable feature; the other five already have a fallback (a
    // visible button, or a keybind: V for link-scan, K for the curtain) so
    // this closes the discoverability gap the code comments promised for
    // all of them, following `mode:dungeon`'s exact dispatch shape.
    const hudEntries: LensEntry[] = [
      {
        id: 'hud:roguelite-shop',
        name: 'Roguelite Shop — spend meta-currency',
        icon: Coins,
        description: 'Permanent unlocks bought with banked roguelite_meta_currency gems.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 930,
        keywords: ['roguelite', 'shop', 'unlock', 'meta-currency', 'gems'],
      },
      {
        id: 'hud:status-window',
        name: 'Status Window',
        icon: ScrollText,
        description: 'Isekai-style stat/skill/title panel (worlds with the Foundry system enabled).',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 931,
        keywords: ['status', 'window', 'stats', 'titles', 'foundry'],
      },
      {
        id: 'hud:size-scaling',
        name: 'Size Scaling',
        icon: Ruler,
        description: 'Ant-Man/Giant-style size systems (worlds with the Foundry system enabled).',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 932,
        keywords: ['size', 'scaling', 'giant', 'shrink', 'foundry'],
      },
      {
        id: 'hud:skill-affinity',
        name: 'Skill Affinity',
        icon: Layers,
        description: 'Per-player skill affinity panel (worlds with the Foundry system enabled).',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 933,
        keywords: ['skill', 'affinity', 'foundry'],
      },
      {
        id: 'hud:link-scan',
        name: 'Concord Link — scan surroundings',
        icon: Radar,
        description: 'Reveal the embodied-signal substrate at your position (temp/humidity/light/noise). Keybind: V.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 934,
        keywords: ['link', 'scan', 'environment', 'signals'],
      },
      {
        id: 'hud:curtain',
        name: 'The Curtain — declassified secrets dossier',
        icon: Eye,
        description: 'The world’s secret catalog, redacted until investigated. Keybind: K.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 935,
        keywords: ['curtain', 'secrets', 'dossier', 'declassify'],
      },
      // DET-C batch 4 — LinkShell (components/world/concord-link/LinkShell.tsx,
      // the Status/Inventory/Effects "Concord Link" summon shell — distinct
      // from the cross-world-messaging ConcordLinkPanel) is mounted bare with
      // no `open` prop and its ONLY toggle (`concordia:concord-link-summon`)
      // had zero dispatchers anywhere — a fully unreachable feature, same
      // shape as RogueliteUnlockShop above before DET-C batch 2 fixed it.
      {
        id: 'hud:concord-link-shell',
        name: 'Concord Link — status, inventory & effects',
        icon: Link2,
        description: 'Live resource bars, personal-locker inventory, and active effects for your current world.',
        category: 'world',
        showInSidebar: false,
        showInCommandPalette: true,
        path: '',
        order: 936,
        keywords: ['concord', 'link', 'status', 'inventory', 'effects', 'bars'],
      },
    ];
    const operator = userRole === 'admin' || userRole === 'sovereign'
      ? OPERATOR_PAGES.flatMap((id) => apps.pages.get(id) ?? [])
      : [];
    return [conkay, ...operator, ...panelEntries, ...modeEntries, ...systemEntries, ...hudEntries];
  }, [apps, userRole]);

  // FIX-crafting-007: the current lens's registered commands are
  // palette actions. A lens registers data items as keyless commands
  // (useLensCommand, keys omitted) so typing an item's exact name
  // finds it here; Enter invokes the command's action instead of
  // navigating. Outside a KeyboardProvider (bare palette tests) there
  // are no lens actions and the palette behaves exactly as before.
  // The lens is read from window.location (same precedent as
  // navigateToLens's system: branch below); it is a plain render-time
  // read, so it tracks the route the palette opened on without a
  // memo dependency.
  const keyboard = useKeyboardOptional();
  const lensId = (() => {
    if (typeof window === 'undefined') return undefined;
    const segments = window.location.pathname.split('/');
    return segments[1] === 'lenses' ? segments[2] : undefined;
  })();
  // The current lens's commands, scored the same way as lenses so the
  // best match — a piece's exact name scores 0 — sorts first across
  // both kinds (see flatItems below).
  const allScoredActions = useMemo(() => {
    if (!lensId) return [] as { shortcut: Shortcut; score: number }[];
    const q = query.trim();
    const prefix = `lens:${lensId}:`;
    const scored: { shortcut: Shortcut; score: number }[] = [];
    for (const shortcut of keyboard?.shortcuts ?? []) {
      if (!shortcut.id.startsWith(prefix)) continue;
      const s = q ? scoreAction(shortcut.description, q) : 0;
      if (s !== -1) scored.push({ shortcut, score: s });
    }
    scored.sort((a, b) => a.score - b.score);
    return scored;
  }, [keyboard, lensId, query]);
  // Filtered + scored results
  // FIX-crafting-007: keep the scores — flatItems merges lenses and
  // lens actions by score so an exact piece-name match sorts first.
  const allScoredResults = useMemo(() => {
    // Unfiltered, the list order is the order on screen, so the arrow keys
    // move to the row you can see next.
    if (!query.trim()) return byGroup([...extras.slice(0, 1), ...apps, ...extras.slice(1)]).flatMap((g) => g.lenses).map((lens) => ({ lens, score: 0 }));

    const scored: { lens: LensEntry; score: number }[] = scoreApps(apps, query)
      .map(({ app, score }) => ({ lens: app, score }));
    for (const lens of extras) {
      const s = scoreLens(lens, query.trim());
      if (s !== -1) {
        scored.push({ lens, score: s });
      }
    }

    scored.sort((a, b) => a.score - b.score);
    return scored;
  }, [query, apps, extras]);
  // Their own records, from any connected app.
  const work = useFoundWork(query, isOpen && signedIn());
  // Loose letter matches are guesses: list them only when nothing — lens,
  // action or their own work — matched on real words.
  const [scoredResults, scoredActions] = useMemo(() => {
    const anyReal = work.found.length > 0 || [...allScoredResults, ...allScoredActions].some((m) => m.score < WEAK_MATCH);
    if (!anyReal) return [allScoredResults, allScoredActions];
    return [
      allScoredResults.filter((m) => m.score < WEAK_MATCH),
      allScoredActions.filter((m) => m.score < WEAK_MATCH),
    ];
  }, [allScoredResults, allScoredActions, work.found]);
  const lensActions = useMemo(
    () => scoredActions.map((s) => s.shortcut),
    [scoredActions],
  );
  const results = useMemo(
    () => scoredResults.map((s) => s.lens),
    [scoredResults],
  );

  // Group results by category for display
  const groupedResults = useMemo(() => {
    // While searching, one best-first list: grouping by category put a weak
    // match above a better one, and made the arrow keys jump around.
    if (query.trim()) {
      return results.length
        ? [{ category: 'search', label: 'Best matches', color: 'text-gray-400', lenses: results }]
        : [];
    }
    return byGroup(results);
  }, [query, results]);

  // FIX-crafting-007: one flat list drives selection — lenses and the
  // current lens's actions merged by score, so ArrowUp/Down and Enter
  // work across both kinds and the best match (an exact piece name
  // scores 0) is selected first. Ties keep lenses before actions.
  type PaletteItem =
    | { kind: 'lens'; lens: LensEntry }
    | { kind: 'action'; shortcut: Shortcut }
    | { kind: 'work'; work: FoundWork };
  const flatItems = useMemo<PaletteItem[]>(() => {
    const merged: { item: PaletteItem; score: number }[] = [
      ...scoredResults.map(({ lens, score }) => ({
        item: { kind: 'lens', lens } as PaletteItem,
        score,
      })),
      ...scoredActions.map(({ shortcut, score }) => ({
        item: { kind: 'action', shortcut } as PaletteItem,
        score,
      })),
    ];
    merged.sort((a, b) => a.score - b.score);
    // Their work arrives a moment later, so it goes last and moves nothing.
    return [...merged.map((m) => m.item), ...work.found.map((w): PaletteItem => ({ kind: 'work', work: w }))];
  }, [scoredResults, scoredActions, work.found]);

  // ── Global Cmd/Ctrl+K listener ──────────────────────────────

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        // A search or label field keeps Ctrl/Cmd+K.
        if (shouldIgnoreLensHotkey(e)) return;
        e.preventDefault();
        setOpen(!isOpen);
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen, setOpen]);

  // ── Focus input when opened, reset state ────────────────────

  // FIX-engineering-015 / FIX-ingest-005 (shared palette leg): closing
  // the palette used to drop focus to the page root — the input unmounts
  // and nothing hands focus back to the control the user was on. Capture
  // the focused element as the palette opens and restore it on close.
  const prevFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (isOpen) {
      const a = document.activeElement;
      if (a instanceof HTMLElement && a !== document.body && !inputRef.current?.contains(a)) {
        prevFocusRef.current = a;
      }
    } else if (prevFocusRef.current) {
      const target = prevFocusRef.current;
      prevFocusRef.current = null;
      requestAnimationFrame(() => { if (target.isConnected) target.focus(); });
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      // Small delay to let animation start before focusing
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [isOpen]);

  // ── Scroll selected item into view ──────────────────────────

  useEffect(() => {
    if (!listRef.current) return;
    const items = listRef.current.querySelectorAll('[data-palette-item]');
    const activeItem = items[selectedIndex] as HTMLElement | undefined;
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  // Reset selection when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);
  useEffect(() => {
    setSelectedIndex((now) => (now < flatItems.length ? now : 0));
  }, [flatItems.length]);

  // ── Navigation handler ──────────────────────────────────────

  const navigateToLens = useCallback(
    (lens: LensEntry) => {
      setOpen(false);
      // A `panel:<id>` entry summons that panel as a modal over the current lens
      // (GlobalPanelHost) instead of navigating away.
      if (lens.id.startsWith('panel:') && typeof window !== 'undefined') {
        openPanel(lens.id.slice('panel:'.length));
        return;
      }
      // `mode:dungeon` opens DungeonHUD's own encounter browser (multiple
      // encounters to pick from, not a single confirm-and-POST) rather than
      // going through the DA4 hotbar's single-`start()` shape.
      if (lens.id === 'mode:dungeon' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('concordia:open-dungeon-hud'));
        return;
      }
      // `hud:<id>` entries (DET-C batch 2) each dispatch the exact window
      // event that HUD's own useEffect already listens for — same shape as
      // `mode:dungeon` above, just table-driven since there's no per-entry
      // special casing needed (every one is a bare toggle/open, none take
      // a detail payload).
      const HUD_DISPATCH_EVENTS: Record<string, string> = {
        'hud:roguelite-shop': 'concordia:open-roguelite-shop',
        'hud:status-window': 'concordia:open-status-window',
        'hud:size-scaling': 'concordia:open-size-scaling',
        'hud:skill-affinity': 'concordia:open-skill-affinity',
        'hud:link-scan': 'concordia:link-scan-toggle',
        'hud:curtain': 'concordia:open-curtain',
        'hud:concord-link-shell': 'concordia:concord-link-summon',
      };
      if (HUD_DISPATCH_EVENTS[lens.id] && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(HUD_DISPATCH_EVENTS[lens.id]));
        return;
      }
      // A `mode:<id>` entry (DA4 run modes) dispatches the same
      // `concordia:start-mode` event the hotbar's own buttons trigger
      // (GameModesHotbarGroup.tsx) instead of navigating away.
      if (lens.id.startsWith('mode:') && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('concordia:start-mode', {
          detail: { mode: lens.id.slice('mode:'.length) },
        }));
        return;
      }
      // "Summon Kay" opens the cross-lens ConKay overlay ON the current lens
      // (operates the host lens' real macros) rather than navigating away.
      if (lens.id === 'conkay:summon' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('conkay:summon'));
        return;
      }
      // `system:<id>` entries navigate to a lens, then scroll to + focus a
      // specific in-page anchor (`id="<anchorId>"`) rather than just landing
      // on the lens generically. Mirrors the precedent in
      // `components/mobile/MobileSectionJump.tsx` (getElementById +
      // scrollIntoView), retried briefly since the anchor may not be
      // mounted yet immediately after a client-side navigation.
      if (lens.id.startsWith('system:') && typeof window !== 'undefined') {
        const anchorId = lens.id.slice('system:'.length);
        const focusAnchor = (attempt = 0) => {
          const el = document.getElementById(anchorId);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            if (typeof (el as HTMLElement).focus === 'function') {
              (el as HTMLElement).focus({ preventScroll: true });
            }
          } else if (attempt < 20) {
            setTimeout(() => focusAnchor(attempt + 1), 100);
          }
        };
        if (window.location.pathname === lens.path) {
          focusAnchor();
        } else {
          router.push(lens.path);
          focusAnchor();
        }
        return;
      }
      // Paths carrying a query (e.g. a deep link) use a full navigation so the
      // destination's mount effect reliably picks up the param even when we're
      // already on that pathname.
      if (lens.path.includes('?') && typeof window !== 'undefined') {
        window.location.href = lens.path;
      } else {
        router.push(lens.path);
      }
    },
    [setOpen, router],
  );

  // FIX-crafting-007: invoke a palette item — a lens action runs its
  // command and closes; a lens entry navigates as before.
  const runPaletteItem = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      if (item.kind === 'action') {
        setOpen(false);
        item.shortcut.action();
        return;
      }
      if (item.kind === 'work') {
        setOpen(false);
        router.push(item.work.href);
        return;
      }
      navigateToLens(item.lens);
    },
    [navigateToLens, setOpen, router],
  );

  // ── Keyboard navigation within palette ──────────────────────

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setSelectedIndex((prev) =>
            prev < flatItems.length - 1 ? prev + 1 : 0,
          );
          break;

        case 'ArrowUp':
          e.preventDefault();
          setSelectedIndex((prev) =>
            prev > 0 ? prev - 1 : flatItems.length - 1,
          );
          break;

        case 'Enter':
          e.preventDefault();
          if (flatItems[selectedIndex]) {
            runPaletteItem(flatItems[selectedIndex]);
          }
          break;

        case 'Escape':
          e.preventDefault();
          setOpen(false);
          break;
      }
    },
    [flatItems, selectedIndex, runPaletteItem, setOpen],
  );

  // Item currently highlighted by keyboard/mouse, for the combobox.
  const selectedItem = flatItems[selectedIndex];
  const selectedItemId = selectedItem
    ? `palette-item-${selectedItem.kind === 'lens' ? selectedItem.lens.id : selectedItem.kind === 'work' ? selectedItem.work.ref : selectedItem.shortcut.id}`
    : undefined;

  // ── Render ──────────────────────────────────────────────────

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            key="command-palette-backdrop"
            className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          {/* Palette container */}
          <motion.div
            key="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="fixed inset-0 z-[61] flex items-end sm:items-start justify-center sm:pt-[15vh] sm:px-4 pointer-events-none"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <motion.div
              className="flex flex-col w-full max-w-xl max-h-[90dvh] pb-[env(safe-area-inset-bottom)] sm:pb-0 bg-lattice-surface border border-lattice-border rounded-t-2xl sm:rounded-xl shadow-2xl shadow-black/50 overflow-hidden pointer-events-auto"
              initial={{ scale: 0.95, y: -10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: -10 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              onKeyDown={handleKeyDown}
            >
              {/* Search input */}
              <div className="flex items-center gap-3 px-4 py-3 border-b border-lattice-border">
                <Search className="w-5 h-5 text-gray-400 shrink-0" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search apps, actions and your work"
                  className="min-w-0 min-h-11 rounded-md flex-1 bg-transparent text-white text-base sm:text-sm placeholder:text-gray-400 outline-none"
                  aria-label="Search apps, actions and your work"
                  aria-activedescendant={selectedItemId}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="command-palette-list"
                  aria-haspopup="listbox"
                />
                <button type="button" data-overlay-close="" aria-label="Close" onClick={() => setOpen(false)} className="min-h-11 min-w-11 text-xs text-gray-300 hover:text-white">Close</button>
                <kbd className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-gray-400 bg-lattice-elevated border border-lattice-border rounded">
                  ESC
                </kbd>
              </div>

              {/* Results list */}
              <div
                ref={listRef}
                id="command-palette-list"
                role="listbox"
                className="max-h-[50vh] overflow-y-auto overscroll-contain"
              >
                {flatItems.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <p className="text-sm text-gray-400">
                      {work.looking ? 'Looking through your work…' : <>Nothing matches &ldquo;{query}&rdquo;</>}
                    </p>
                  </div>
                ) : (
                  groupedResults.map((group) => (
                    <div key={group.category}>
                      {/* Category header */}
                      <div className="px-4 pt-3 pb-1">
                        <span
                          className={cn(
                            'text-[11px] font-semibold uppercase tracking-wider',
                            group.color,
                          )}
                        >
                          {group.label}
                        </span>
                      </div>

                      {/* Lens items */}
                      {group.lenses.map((lens) => {
                        const globalIndex = flatItems.findIndex(
                          (it) => it.kind === 'lens' && it.lens === lens,
                        );
                        const isSelected = globalIndex === selectedIndex;
                        const Icon = lens.icon;

                        return (
                          <button
                            key={lens.id}
                            id={`palette-item-${lens.id}`}
                            data-palette-item
                            role="option"
                            aria-selected={isSelected}
                            className={cn(
                              'flex items-center gap-3 w-full px-4 py-2.5 text-left transition-colors',
                              isSelected
                                ? 'bg-neon-cyan/10 text-white'
                                : 'text-gray-300 hover:bg-lattice-elevated hover:text-white',
                            )}
                            onClick={() => navigateToLens(lens)}
                            onMouseEnter={() => setSelectedIndex(globalIndex)}
                          >
                            {/* Icon */}
                            <div
                              className={cn(
                                'flex items-center justify-center w-8 h-8 rounded-lg shrink-0',
                                isSelected
                                  ? 'bg-neon-cyan/20 text-neon-cyan'
                                  : 'bg-lattice-elevated text-gray-400',
                              )}
                            >
                              <Icon className="w-4 h-4" />
                            </div>

                            {/* Name + description */}
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium truncate">
                                {lens.name}
                              </div>
                              <div className="text-xs text-gray-400 truncate">
                                {(lens as AppEntry).page ? `Opens ${(lens as AppEntry).page}` : lens.description}
                              </div>
                            </div>

                            {/* Navigation hint on selected item */}
                            {isSelected && (
                              <CornerDownLeft className="w-4 h-4 text-neon-cyan shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
                {/* FIX-crafting-007: the current lens's actions — a
                    standing piece, found by its exact name. */}
                {lensActions.length > 0 && (
                  <div>
                    <div className="px-4 pt-3 pb-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-neon-cyan">
                        Lens actions
                      </span>
                    </div>
                    {lensActions.map((shortcut) => {
                      const globalIndex = flatItems.findIndex(
                        (it) => it.kind === 'action' && it.shortcut === shortcut,
                      );
                      const isSelected = globalIndex === selectedIndex;
                      return (
                        <button
                          key={shortcut.id}
                          id={`palette-item-${shortcut.id}`}
                          data-palette-item
                          role="option"
                          aria-selected={isSelected}
                          className={cn(
                            'flex items-center gap-3 w-full px-4 py-2.5 text-left transition-colors',
                            isSelected
                              ? 'bg-neon-cyan/10 text-white'
                              : 'text-gray-300 hover:bg-lattice-elevated hover:text-white',
                          )}
                          onClick={() => runPaletteItem({ kind: 'action', shortcut })}
                          onMouseEnter={() => setSelectedIndex(globalIndex)}
                        >
                          <div
                            className={cn(
                              'flex items-center justify-center w-8 h-8 rounded-lg shrink-0',
                              isSelected
                                ? 'bg-neon-cyan/20 text-neon-cyan'
                                : 'bg-lattice-elevated text-gray-400',
                            )}
                          >
                            <Zap className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium truncate">
                              {shortcut.description}
                            </div>
                            <div className="text-xs text-gray-400 truncate">
                              Lens action
                            </div>
                          </div>
                          {isSelected && (
                            <CornerDownLeft className="w-4 h-4 text-neon-cyan shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {work.found.length > 0 && (
                  <div role="group" aria-label="Your work">
                    <div className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400" aria-hidden="true">Your work</div>
                    {work.found.map((w, i) => {
                      const index = flatItems.length - work.found.length + i;
                      return (
                        <button key={w.ref} id={`palette-item-${w.ref}`} data-palette-item role="option" aria-selected={index === selectedIndex}
                          className={cn('flex items-center gap-3 w-full px-4 py-2.5 text-left transition-colors', index === selectedIndex ? 'bg-neon-cyan/10 text-white' : 'text-gray-300')}
                          onClick={() => runPaletteItem({ kind: 'work', work: w })} onMouseEnter={() => setSelectedIndex(index)}>
                          <AppMark app={w.app} size={32} />
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm font-medium truncate">{w.title}</span>
                            <span className="block text-xs text-gray-400 truncate">{[w.name, w.who, w.status].filter(Boolean).join(' · ')}</span>
                          </span>
                          {index === selectedIndex && <CornerDownLeft className="w-4 h-4 text-neon-cyan shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
                {work.failed && <p role="status" className="px-4 py-3 text-xs text-gray-400">Your work couldn’t be searched just now.</p>}
              </div>

              {/* Footer hints */}
              <div className="hidden sm:flex items-center gap-4 px-4 py-2 border-t border-lattice-border text-[11px] text-gray-400">
                <span className="inline-flex items-center gap-1">
                  <ArrowUp className="w-3 h-3" />
                  <ArrowDown className="w-3 h-3" />
                  navigate
                </span>
                <span className="inline-flex items-center gap-1">
                  <CornerDownLeft className="w-3 h-3" />
                  open
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-lattice-elevated border border-lattice-border rounded text-[10px]">
                    esc
                  </kbd>
                  close
                </span>
                <span className="ml-auto inline-flex items-center gap-1">
                  <kbd className="px-1 py-0.5 bg-lattice-elevated border border-lattice-border rounded text-[10px]">
                    {typeof navigator !== 'undefined' &&
                    /Mac|iPhone|iPad/.test(navigator.userAgent)
                      ? '\u2318'
                      : 'Ctrl'}
                  </kbd>
                  <kbd className="px-1 py-0.5 bg-lattice-elevated border border-lattice-border rounded text-[10px]">
                    K
                  </kbd>
                  toggle
                </span>
              </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
