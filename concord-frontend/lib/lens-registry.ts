/**
 * Canonical Lens Registry — single source of truth for all lens metadata.
 *
 * Fixes FE-001 (discoverability), FE-007 (command palette), FE-008 (sidebar drift).
 * Implements FE-030: Core Lens Consolidation.
 *
 * Every lens route MUST have an entry here. The sidebar, command palette,
 * and route validation script all read from this registry.
 *
 * CONSOLIDATION MODEL:
 * Five core lenses (Chat, Board, Graph, Code, Studio) serve as primary
 * workspaces. Related lenses are "absorbed" into a core lens as sub-tabs,
 * keeping their routes but being navigable from within the parent.
 * Everything else is an Extension — hidden by default, discoverable on demand.
 */

import {
  MessageSquare,
  MessageCircle,
  Inbox,
  Mail,
  Code,
  FlaskConical,
  Store,
  FileText,
  Book,
  Layout,
  Calendar,
  Share2,
  Sparkles,
  BarChart3,
  Target,
  Activity,
  Users,
  User,
  Dna,
  Atom,
  Orbit,
  DollarSign,
  Gamepad2,
  Glasses,
  Newspaper,
  Music,
  Brain,
  Wand2,
  Hash,
  Rss,
  FolderGit2,
  Heart,
  Shield,
  Database,
  FileCode,
  Globe,
  Cpu,
  GitFork,
  Scale,
  Lock,
  Layers,
  Lightbulb,
  Microscope,
  Beaker,
  Compass,
  Terminal,
  Wallet,
  Eye,
  Workflow,
  BookOpen,
  Network,
  Headphones,
  Vote,
  PenTool,
  Boxes,
  Clock,
  Zap,
  Upload,
  Download,
  AlertTriangle,
  Rocket,
  Puzzle,
  Stethoscope,
  Wrench,
  UtensilsCrossed,
  ShoppingCart,
  Home,
  Megaphone,
  Calculator,
  Wheat,
  Truck,
  GraduationCap,
  Briefcase,
  HeartHandshake,
  Building2,
  Dumbbell,
  Palette,
  Factory,
  TreePine,
  Landmark,
  Plane,
  PartyPopper,
  FlaskRound,
  ShieldCheck,
  Scissors,
  Umbrella,
  Shirt,
  ChefHat,
  Baby,
  PawPrint,
  Trophy,
  Gavel,
  ScrollText,
  Hammer,
  Swords,
  BadgeCheck,
  HardHat,
  Plug,
  Mountain,
  Radio,
  Play,
  Camera,
  TrendingUp,
  Bot,
  Pill,
  Map as MapIcon,
  Search,
  Gem,
  Link2,
  Waves,
  Wind,
  MapPin,
  Cog,
  Fish,
  Car,
  Radar,
  type LucideIcon,
} from 'lucide-react';

import type { LensIdentityMeta } from './lens-world';

export type LensCategory =
  | 'core'
  | 'knowledge'
  | 'science'
  | 'creative'
  | 'governance'
  | 'ai'
  | 'system'
  | 'specialized'
  | 'superlens'
  | 'progression'
  | 'economy'
  | 'social'
  | 'world';

export interface LensEntry {
  /** Optional visual identity (artwork, palette, atmosphere, mood). See lib/lens-world.ts. */
  identity?: LensIdentityMeta;
  /** Unique identifier matching the route directory name */
  id: string;
  /** Display name */
  name: string;
  /** Lucide icon component */
  icon: LucideIcon;
  /** Short description for command palette / tooltips */
  description: string;
  /** Grouping category */
  category: LensCategory;
  /** Whether to show in sidebar navigation */
  showInSidebar: boolean;
  /** Whether to show in command palette */
  showInCommandPalette: boolean;
  /** Route path */
  path: string;
  /** Sort order within category (lower = higher) */
  order: number;
  /** Keywords for search */
  keywords?: string[];
  /** If set, this lens is absorbed into the specified core lens as a sub-tab */
  coreLens?: CoreLensId;
  /** Display label when shown as a sub-tab inside a core lens */
  tabLabel?: string;

  // ── Capability contract (optional — added incrementally; most of the
  // 260+ existing entries below don't populate these yet, which is fine,
  // they're additive metadata, not an enforcement gate) ─────────────────

  /**
   * Data domains/capabilities this lens needs (e.g. `'dtu:read'`,
   * `'wallet:read'`, `'world:write'`). Informational only for now — there
   * is no runtime enforcement engine reading this field yet. Populate it
   * as a lens's real data dependencies are known so a future gate can be
   * built on real declarations instead of guesses.
   */
  permissions?: string[];

  /**
   * DTU `kind` values (e.g. `'note'`, `'recipe'`, `'spell_recipe'`,
   * `'photo'`) this lens can meaningfully ingest — i.e. a DTU of this kind
   * dropped/pasted/cited into this lens will do something lens-specific
   * with it rather than being treated as generic text. Consumed by the DTU
   * Clipboard / cross-lens drag-drop work to decide which lenses to offer
   * as drop targets for a given DTU. `kind` is a free-form string across
   * the backend (no fixed enum — see `server/domains/*.js` `kind:` writes),
   * so this field is free-form too; keep values lowercase/snake_case to
   * match what's actually written to `dtus.kind`.
   */
  supportedDtuSchemas?: string[];

  /**
   * The primary backend macro domain this lens calls via
   * `POST /api/lens/run { domain, name, input }` (the string registered
   * server-side via `register(domain, ...)` / `registerLensAction(domain,
   * ...)` in `server/domains/*.js` or `server/server.js`). Many lenses call
   * more than one domain (core lenses absorb several); this names only the
   * dominant/primary one. Verified against the live macro registry by
   * `scripts/validate-lens-contract.mjs` — don't hand-assert a value that
   * script would flag as unregistered.
   */
  macroDomain?: string;

  /**
   * Contract shape version for this entry. Absent means version 1 — bump
   * only when the *meaning* of the fields above changes for this entry in
   * a way old consumers must not assume (e.g. permissions strings switch
   * from domain names to scoped `domain:verb` form).
   */
  version?: number;

  /**
   * World Lens plan Phase 5 (Panels: Glance → Summon → Sanctum). The
   * "Sanctum" tier — a full immersive-takeover surface (Builder, World
   * Editor, admin/ops tooling) that a newcomer or standard player never
   * needs and shouldn't stumble into via search. When set, the Sidebar and
   * CommandPalette hide this entry unless the viewer's
   * `useHUDContext().expertiseLevel` (types.ts's ExpertiseLevel:
   * 'newcomer' | 'standard' | 'detailed' | 'engineering') is at or above
   * this value, per `meetsExpertiseGate()` below. Absent means no gate —
   * the overwhelming majority of the ~260 entries are player-facing and
   * must stay reachable regardless of expertise level; only set this on
   * entries whose OWN description is unambiguously developer/admin/
   * world-building tooling (verified individually, not inferred from
   * `category: 'system'` alone — that bucket also holds normal
   * account-management entries like Sessions/Sync/API-Keys that must stay
   * reachable by every player).
   */
  minExpertise?: 'newcomer' | 'standard' | 'detailed' | 'engineering';
}

const EXPERTISE_RANK: Record<'newcomer' | 'standard' | 'detailed' | 'engineering', number> = {
  newcomer: 0,
  standard: 1,
  detailed: 2,
  engineering: 3,
};

/**
 * True when `viewerLevel` satisfies `entry.minExpertise` (or the entry has
 * no gate at all). The Sidebar and CommandPalette both filter through this
 * single function so the gate can't drift between the two surfaces.
 */
export function meetsExpertiseGate(
  entry: Pick<LensEntry, 'minExpertise'>,
  viewerLevel: 'newcomer' | 'standard' | 'detailed' | 'engineering',
): boolean {
  if (!entry.minExpertise) return true;
  return EXPERTISE_RANK[viewerLevel] >= EXPERTISE_RANK[entry.minExpertise];
}

// ── Core Lens Consolidation ──────────────────────────────────────

/** The five primary workspace lenses */
export type CoreLensId = 'chat' | 'board' | 'graph' | 'code' | 'studio' | 'world';

export interface CoreLensConfig {
  id: CoreLensId;
  name: string;
  icon: LucideIcon;
  description: string;
  path: string;
  color: string;
  /** IDs of lenses absorbed into this core lens */
  absorbedLensIds: string[];
}

/**
 * The 5 core lenses and their consolidation mapping.
 * Each core lens absorbs related lenses as sub-tabs/modes.
 */
export const CORE_LENSES: CoreLensConfig[] = [
  {
    id: 'chat',
    name: 'Chat',
    icon: MessageSquare,
    description: 'AI conversations, forums, governance discussions, and daily notes',
    path: '/lenses/chat',
    color: 'neon-cyan',
    absorbedLensIds: ['thread', 'forum', 'daily', 'council', 'anon', 'voice', 'feed', 'news'],
  },
  {
    id: 'board',
    name: 'Board',
    icon: Layout,
    description: 'Tasks, goals, timeline, and spaced repetition',
    path: '/lenses/board',
    color: 'neon-purple',
    absorbedLensIds: ['goals', 'timeline', 'srs', 'whiteboard'], // calendar stands alone (The Almanac, 2026-12-18)
  },
  {
    id: 'graph',
    name: 'Graph',
    icon: Share2,
    description: 'Knowledge graph, schemas, entities, and ecosystem mapping',
    path: '/lenses/graph',
    color: 'neon-green',
    absorbedLensIds: ['schema', 'entity', 'temporal', 'eco', 'meta'],
  },
  {
    id: 'code',
    name: 'Code',
    icon: Code,
    description: 'Editor, debugger, database explorer, and repository browser',
    path: '/lenses/code',
    color: 'neon-blue',
    absorbedLensIds: ['debug', 'database', 'repos'],
  },
  {
    id: 'studio',
    name: 'Studio',
    icon: Music,
    description: 'Music production, visual art, game dev, and creative tools',
    path: '/lenses/studio',
    color: 'neon-pink',
    absorbedLensIds: ['music', 'art', 'fractal', 'game', 'sim', 'ar', 'podcast'],
  },
  {
    id: 'world',
    name: 'World',
    icon: Globe,
    description: 'Concordia — the 3D world: enter via the Concord Link, live events, quests, inventory anywhere',
    path: '/lenses/world',
    color: 'neon-cyan',
    absorbedLensIds: ['ledger'],
  },
];

/** Set of all core lens IDs for quick lookup */
const CORE_LENS_IDS = new Set<string>(CORE_LENSES.map((c) => c.id));

/** Map from absorbed lens ID to its parent core lens ID */
const ABSORPTION_MAP = new Map<string, CoreLensId>();
for (const core of CORE_LENSES) {
  for (const absorbedId of core.absorbedLensIds) {
    ABSORPTION_MAP.set(absorbedId, core.id);
  }
}

/**
 * Complete lens registry. Every lens under app/lenses/ must be listed here.
 * New lenses should be added to this array — sidebar and command palette
 * are generated automatically.
 */
export const LENS_REGISTRY: LensEntry[] = [
  // ── Platform ────────────────────────────────────────────────────
  {
    id: 'global',
    name: 'Global',
    icon: Globe,
    description: 'Browse all DTUs, artifacts, jobs, marketplace',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/global',
    order: 0,
    keywords: ['browse', 'all', 'truth', 'global', 'everything'],
  },
  {
    id: 'hub',
    name: 'Lens Hub',
    icon: Compass,
    description: 'Discover all lenses',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/hub',
    order: 0,
    keywords: ['all', 'lenses', 'discover', 'hub', 'browse'],
  },

  // ── Core 5 ──────────────────────────────────────────────────────
  {
    id: 'chat',
    name: 'Chat',
    icon: MessageSquare,
    description: 'AI conversations, forums, and daily notes',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/chat',
    identity: { mood: 'Ask anything, brainstorm, get unstuck.' },
    order: 1,
    keywords: ['message', 'talk', 'ai', 'forum', 'daily'],
  },
  {
    id: 'board',
    name: 'Board',
    icon: Layout,
    description: 'Tasks, goals, calendar, and planning',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/board',
    order: 2,
    keywords: ['kanban', 'tasks', 'project', 'goals', 'calendar'],
  },
  {
    id: 'graph',
    name: 'Graph',
    icon: Share2,
    description: 'Knowledge graph and entity exploration',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/graph',
    order: 3,
    keywords: ['network', 'nodes', 'edges', 'knowledge', 'schema'],
  },
  {
    id: 'code',
    name: 'Code',
    icon: Code,
    description: 'Editor, debugger, and repository browser',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/code',
    identity: { mood: 'Write a change and watch it run.' },
    order: 4,
    keywords: ['editor', 'programming', 'dev', 'debug', 'database'],
    permissions: ['dtu:read', 'dtu:write', 'code:execute'],
    supportedDtuSchemas: ['snippet', 'repo_summary'],
    macroDomain: 'code',
    version: 1,
  },
  {
    id: 'studio',
    name: 'Studio',
    icon: Music,
    description: 'Music, art, game dev, and creative production',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/studio',
    order: 5,
    keywords: ['production', 'audio', 'mix', 'master', 'art', 'music'],
  },
  {
    id: 'dtus',
    name: 'DTU Browser',
    icon: Database,
    description: 'Browse, search, and manage Discrete Thought Units',
    category: 'knowledge',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/dtus',
    order: 6,
    keywords: ['dtu', 'browse', 'search', 'thoughts', 'knowledge', 'units'],
    permissions: ['dtu:read', 'dtu:write'],
    supportedDtuSchemas: ['*'],
    macroDomain: 'dtu',
    version: 1,
  },
  {
    id: 'literary',
    name: 'Literary',
    icon: BookOpen,
    description: 'Hybrid search over the public-domain literary corpus with provenance + resonance graph',
    category: 'knowledge',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/literary',
    order: 7,
    keywords: ['literature', 'book', 'poem', 'classic', 'shakespeare', 'semantic', 'resonance', 'provenance', 'gutenberg'],
    permissions: ['dtu:read'],
    supportedDtuSchemas: ['literary_work', 'literary_passage'],
    macroDomain: 'literary',
    version: 1,
  },

  // ── Absorbed into Chat ──────────────────────────────────────────
  {
    id: 'thread',
    name: 'Threads',
    icon: MessageCircle,
    description: 'Threaded conversations',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/thread',
    order: 10,
    keywords: ['conversation', 'discussion'],
    coreLens: 'chat',
    tabLabel: 'Threads',
  },
  {
    id: 'forum',
    name: 'Forum',
    icon: Hash,
    description: 'Discussion forum',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/forum',
    order: 11,
    keywords: ['discuss', 'community'],
    coreLens: 'chat',
    tabLabel: 'Forum',
  },
  {
    id: 'daily',
    name: 'Daily',
    icon: BookOpen,
    description: 'Daily notes and journal',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/daily',
    order: 12,
    keywords: ['journal', 'notes', 'diary', 'todo'],
    coreLens: 'chat',
    tabLabel: 'Daily',
  },
  {
    id: 'council',
    name: 'Council',
    icon: Users,
    description: 'DTU governance council',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/council',
    order: 13,
    keywords: ['vote', 'governance', 'decisions'],
    coreLens: 'chat',
    tabLabel: 'Governance',
  },
  {
    id: 'world-creator/anomalies',
    name: 'Anomaly Review',
    icon: AlertTriangle,
    description: 'Inventory anomaly transparency log + per-world creator review',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/world-creator/anomalies',
    order: 13.5,
    keywords: ['anomaly', 'audit', 'transparency', 'world creator', 'inventory'],
  },
  {
    id: 'anon',
    name: 'Anon',
    icon: User,
    description: 'Anonymous messaging',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/anon',
    order: 14,
    keywords: ['anonymous', 'private'],
    coreLens: 'chat',
    tabLabel: 'Anonymous',
  },
  {
    id: 'voice',
    name: 'Voice',
    icon: Headphones,
    description: 'Voice input and TTS',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/voice',
    order: 15,
    keywords: ['audio', 'speech', 'microphone'],
    coreLens: 'chat',
    tabLabel: 'Voice',
  },
  {
    id: 'feed',
    name: 'Feed',
    icon: Rss,
    description: 'RSS and content feed',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/feed',
    order: 16,
    keywords: ['rss', 'news', 'content'],
    coreLens: 'chat',
    tabLabel: 'Feed',
  },
  {
    id: 'news',
    name: 'News',
    icon: Newspaper,
    description: 'News aggregation',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/news',
    order: 17,
    keywords: ['articles', 'headlines'],
    coreLens: 'chat',
    tabLabel: 'News',
  },

  // ── Absorbed into Board ─────────────────────────────────────────
  {
    id: 'goals',
    name: 'Goals',
    icon: Target,
    description: 'Goal tracking and planning',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/goals',
    order: 20,
    keywords: ['objectives', 'planning', 'targets', 'habits'],
    coreLens: 'board',
    tabLabel: 'Goals',
  },
  {
    id: 'calendar',
    name: 'Calendar',
    icon: Calendar,
    description: 'Calendar and scheduling',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/calendar',
    order: 21,
    keywords: ['schedule', 'events', 'dates', 'appointment', 'reminder', 'meeting'],
    coreLens: 'board',
    tabLabel: 'Calendar',
  },
  {
    id: 'timeline',
    name: 'Timeline',
    icon: Heart,
    description: 'Chronological timeline',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/timeline',
    order: 22,
    keywords: ['history', 'chronological'],
    coreLens: 'board',
    tabLabel: 'Timeline',
  },
  {
    id: 'srs',
    name: 'SRS',
    icon: Layers,
    description: 'Spaced repetition study',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/srs',
    order: 23,
    keywords: ['study', 'flashcards', 'memory'],
    coreLens: 'board',
    tabLabel: 'Study',
  },
  {
    id: 'whiteboard',
    name: 'Whiteboard',
    icon: PenTool,
    description: 'Freeform whiteboard',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/whiteboard',
    order: 24,
    keywords: ['draw', 'diagram', 'sketch', 'drawing'],
    coreLens: 'board',
    tabLabel: 'Whiteboard',
  },

  // ── Absorbed into Graph ─────────────────────────────────────────
  {
    id: 'schema',
    name: 'Schema',
    icon: FileCode,
    description: 'Schema management',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/schema',
    order: 30,
    keywords: ['types', 'validation', 'structure'],
    coreLens: 'graph',
    tabLabel: 'Schema',
  },
  {
    id: 'entity',
    name: 'Entity',
    icon: Boxes,
    description: 'World model entity browser',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/entity',
    order: 31,
    keywords: ['world', 'model', 'object'],
    coreLens: 'graph',
    tabLabel: 'Entities',
  },
  {
    id: 'temporal',
    name: 'Temporal',
    icon: Clock,
    description: 'Temporal reasoning',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/temporal',
    order: 32,
    keywords: ['time', 'chronology', 'sequence'],
    coreLens: 'graph',
    tabLabel: 'Temporal',
  },
  {
    id: 'eco',
    name: 'Eco',
    icon: Globe,
    description: 'Ecosystem overview',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/eco',
    order: 33,
    keywords: ['ecosystem', 'environment'],
    coreLens: 'graph',
    tabLabel: 'Ecosystem',
  },
  {
    id: 'meta',
    name: 'Meta',
    icon: Eye,
    description: 'System meta-information',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/meta',
    order: 34,
    keywords: ['about', 'info', 'system'],
    coreLens: 'graph',
    tabLabel: 'Meta',
  },

  // ── Absorbed into Code ──────────────────────────────────────────
  {
    id: 'debug',
    name: 'Debug',
    icon: Terminal,
    description: 'Debug console',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/debug',
    order: 40,
    keywords: ['console', 'logs', 'troubleshoot'],
    coreLens: 'code',
    tabLabel: 'Debug',
    // World Lens Phase 5 (Sanctum tier) — this hides it from top-level
    // Sidebar/CommandPalette discovery for non-engineering viewers; the
    // Code core lens's own internal sub-tab switcher isn't gated by this
    // (out of this pass's scope — a separate, smaller follow-up).
    minExpertise: 'engineering',
  },
  {
    id: 'database',
    name: 'Database',
    icon: Database,
    description: 'Database explorer',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/database',
    order: 41,
    keywords: ['sql', 'data', 'tables'],
    coreLens: 'code',
    tabLabel: 'Database',
  },
  {
    id: 'repos',
    name: 'Repos',
    icon: FolderGit2,
    description: 'Repository browser',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/repos',
    order: 42,
    keywords: ['git', 'repository', 'source'],
    coreLens: 'code',
    tabLabel: 'Repos',
  },

  // ── Absorbed into Studio ────────────────────────────────────────
  {
    id: 'music',
    name: 'Music',
    icon: Music,
    description: 'Music creation tools',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/music',
    identity: { mood: 'Start a track, or listen to one.' },
    order: 50,
    keywords: ['audio', 'composition', 'sound', 'song', 'songs', 'playlist', 'listen'],
    coreLens: 'studio',
    tabLabel: 'Music',
    permissions: ['dtu:read', 'dtu:write'],
    supportedDtuSchemas: ['track', 'playlist', 'soundscape'],
    macroDomain: 'music',
    version: 1,
  },
  {
    id: 'art',
    name: 'Art',
    icon: Palette,
    description: 'Visual art creation and gallery',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/art',
    identity: { mood: 'Make a picture, or show one off.' },
    order: 51,
    keywords: ['artwork', 'gallery', 'visual', 'illustration'],
    coreLens: 'studio',
    tabLabel: 'Art',
  },
  {
    id: 'fractal',
    name: 'Fractal',
    icon: Sparkles,
    description: 'Fractal explorer',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/fractal',
    order: 52,
    keywords: ['visualization', 'patterns', 'generative'],
    coreLens: 'studio',
    tabLabel: 'Visuals',
  },
  {
    id: 'game',
    name: 'Game',
    icon: Gamepad2,
    description: 'Game development',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/game',
    order: 53,
    keywords: ['gaming', 'development'],
    coreLens: 'studio',
    tabLabel: 'Game',
  },
  {
    id: 'sim',
    name: 'Sim',
    icon: Boxes,
    description: 'Simulation sandbox',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/sim',
    order: 54,
    keywords: ['simulation', 'sandbox', 'worldmodel'],
    coreLens: 'studio',
    tabLabel: 'Simulation',
  },
  {
    id: 'ar',
    name: 'AR',
    icon: Glasses,
    description: 'Augmented reality',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ar',
    order: 55,
    keywords: ['augmented reality', 'webxr', '3d'],
    coreLens: 'studio',
    tabLabel: 'AR',
  },
  {
    id: 'podcast',
    name: 'Podcast',
    icon: Headphones,
    description: 'Podcast creation and distribution',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/podcast',
    identity: { mood: 'Start a show and keep every episode.' },
    order: 56,
    keywords: ['podcast', 'audio', 'episode', 'rss', 'show'],
    coreLens: 'studio',
    tabLabel: 'Podcast',
  },

  // ── Extensions: Platform & System ───────────────────────────────
  {
    id: 'resonance',
    name: 'Resonance',
    icon: Activity,
    description: 'System health dashboard',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/resonance',
    order: 100,
    keywords: ['health', 'metrics', 'status'],
  },
  {
    id: 'docs',
    name: 'Docs',
    icon: Book,
    description: 'Documentation viewer',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/docs',
    order: 101,
    keywords: ['documentation', 'reference', 'help'],
  },
  {
    id: 'paper',
    name: 'Paper',
    icon: FileText,
    description: 'Research paper editor',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/paper',
    identity: { mood: 'Write something and keep it.' },
    order: 102,
    keywords: ['research', 'writing', 'academic'],
  },
  {
    id: 'platform',
    name: 'Platform',
    icon: Activity,
    description: 'Mega platform dashboard',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/platform',
    order: 103,
    keywords: [
      'pipeline',
      'empirical',
      'bridge',
      'beacon',
      'scope',
      'nerve',
      'monitor',
      'dashboard',
      'platform',
    ],
  },
  {
    id: 'admin',
    name: 'Admin',
    icon: Shield,
    description: 'System administration',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/admin',
    order: 104,
    keywords: ['settings', 'configuration', 'manage'],
    minExpertise: 'engineering', // World Lens Phase 5 (Sanctum tier)
  },
  {
    id: 'audit',
    name: 'Audit',
    icon: Eye,
    description: 'Audit log viewer',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/audit',
    order: 105,
    keywords: ['log', 'history', 'trail'],
  },
  {
    id: 'integrations',
    name: 'Integrations',
    icon: Puzzle,
    description: 'Third-party integrations',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/integrations',
    order: 106,
    keywords: ['connect', 'api', 'external'],
  },
  {
    id: 'queue',
    name: 'Queue',
    icon: Layers,
    description: 'Job queue monitor',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/queue',
    order: 107,
    keywords: ['jobs', 'workers', 'background'],
  },
  {
    id: 'tick',
    name: 'Tick',
    icon: Clock,
    description: 'System tick monitor',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/tick',
    order: 108,
    keywords: ['heartbeat', 'pulse', 'cycle'],
  },
  {
    id: 'lock',
    name: 'Lock',
    icon: Lock,
    description: 'Sovereignty lock status',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/lock',
    order: 109,
    keywords: ['sovereignty', '70%', 'control'],
  },
  {
    id: 'offline',
    name: 'Offline',
    icon: Download,
    description: 'Offline data manager',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/offline',
    order: 110,
    keywords: ['local', 'sync', 'cache'],
  },

  // ── Extensions: Governance & Economy ────────────────────────────
  {
    id: 'market',
    name: 'Market',
    icon: Store,
    description: 'DTU marketplace',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/market',
    order: 120,
    keywords: ['trade', 'exchange'],
  },
  {
    id: 'marketplace',
    name: 'Marketplace',
    icon: Store,
    description: 'Plugin marketplace',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/marketplace',
    identity: { mood: "Browse what's made here. Selling isn't on yet." },
    order: 121,
    keywords: ['plugins', 'extensions', 'store'],
  },
  {
    id: 'questmarket',
    name: 'Questmarket',
    icon: Target,
    description: 'Bounty and quest system',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/questmarket',
    order: 122,
    keywords: ['bounty', 'quest', 'rewards'],
  },
  {
    id: 'vote',
    name: 'Vote',
    icon: Vote,
    description: 'Voting system',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/vote',
    order: 123,
    keywords: ['poll', 'election', 'ballot'],
  },
  {
    id: 'ethics',
    name: 'Ethics',
    icon: Scale,
    description: 'Ethics and alignment review',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ethics',
    order: 124,
    keywords: ['alignment', 'values', 'moral'],
  },
  {
    id: 'alliance',
    name: 'Alliance',
    icon: Users,
    description: 'Alliance management',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/alliance',
    order: 125,
    keywords: ['group', 'collaboration', 'team'],
  },
  {
    id: 'billing',
    name: 'Billing',
    icon: Wallet,
    description: 'Billing and credits',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/billing',
    order: 126,
    keywords: ['payment', 'credits', 'wallet'],
  },
  {
    id: 'crypto',
    name: 'Crypto',
    icon: Lock,
    description: 'Cryptography tools',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/crypto',
    order: 127,
    keywords: ['encryption', 'keys', 'security'],
  },

  // ── Extensions: Science ─────────────────────────────────────────
  {
    id: 'bio',
    name: 'Bio',
    icon: Dna,
    description: 'Biology tools',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/bio',
    order: 130,
    keywords: ['biology', 'genetics', 'life'],
  },
  {
    id: 'chem',
    name: 'Chem',
    icon: Atom,
    description: 'Chemistry tools',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/chem',
    order: 131,
    keywords: ['chemistry', 'molecules', 'elements'],
  },
  {
    id: 'physics',
    name: 'Physics',
    icon: Orbit,
    description: 'Physics simulations',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/physics',
    order: 132,
    keywords: ['simulation', 'mechanics', 'quantum'],
  },
  {
    id: 'math',
    name: 'Math',
    icon: Compass,
    description: 'Mathematics tools',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/math',
    order: 133,
    keywords: ['calculation', 'algebra', 'geometry'],
  },
  {
    id: 'root',
    name: 'Refusal Algebra',
    icon: Hash,
    description:
      'Base-6 Refusal Algebra numeral system — convert, compute, and explore semantic number theory',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/root',
    order: 134,
    keywords: ['base-6', 'refusal algebra', 'glyphs', 'numeral', 'semantic', 'pivot', 'bridge'],
  },
  {
    id: 'quantum',
    name: 'Quantum',
    icon: Cpu,
    description: 'Quantum computing explorer',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/quantum',
    order: 134,
    keywords: ['qubit', 'quantum computing'],
  },
  {
    id: 'neuro',
    name: 'Neuro',
    icon: Network,
    description: 'Neuroscience tools',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/neuro',
    order: 135,
    keywords: ['brain', 'neuroscience', 'neural'],
  },

  // ── Extensions: AI & Cognition ──────────────────────────────────
  {
    id: 'genesis',
    name: 'Genesis',
    icon: Zap,
    description:
      'Real-time emergent activity — named entities, artifacts, inter-emergent communications, and the live substrate feed',
    category: 'ai',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/genesis',
    order: 139,
    keywords: [
      'emergents',
      'genesis',
      'entities',
      'feed',
      'activity',
      'naming',
      'artifacts',
      'communications',
    ],
  },
  {
    id: 'translation',
    name: 'Translation',
    icon: Globe,
    description: 'Machine translation on your own hardware — local LLM, no data egress',
    category: 'ai',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/translation',
    order: 142,
    keywords: ['translate', 'translation', 'language', 'languages', 'localize', 'i18n', 'detect language'],
  },
  {
    id: 'ml',
    name: 'ML',
    icon: Brain,
    description: 'Machine learning tools',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ml',
    order: 140,
    keywords: ['machine learning', 'training', 'models'],
  },
  {
    id: 'agents',
    name: 'Agents',
    icon: Cpu,
    description: 'AI agent management',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/agents',
    order: 141,
    keywords: ['autonomous', 'bot', 'agent'],
  },
  {
    id: 'reasoning',
    name: 'Reasoning',
    icon: Lightbulb,
    description: 'Reasoning chain builder',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/reasoning',
    order: 142,
    keywords: ['logic', 'inference', 'chain'],
  },
  {
    id: 'hypothesis',
    name: 'Hypothesis',
    icon: Beaker,
    description: 'Hypothesis testing',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/hypothesis',
    order: 143,
    keywords: ['test', 'experiment', 'theory'],
  },
  {
    id: 'research',
    name: 'Research',
    icon: BookOpen,
    description: 'Full-text search across DTUs',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/research',
    order: 115,
    keywords: ['search', 'find', 'query', 'explore'],
  },
  {
    id: 'answers',
    name: 'The Answers',
    icon: Sparkles,
    description: 'Browse the 30 hard-problem/answer pairs of STSVK + Concord',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/answers',
    order: 116,
    keywords: ['stsvk', 'framework', 'fixed point', 'manifold', 'oracle', 'hard problems'],
  },
  {
    id: 'cri',
    name: 'CRI',
    icon: Activity,
    description: 'CRETI score analysis',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/cri',
    order: 116,
    keywords: ['score', 'quality', 'creti', 'metrics'],
  },
  {
    id: 'ingest',
    name: 'Ingest',
    icon: Upload,
    description: 'Document ingestion & chunking',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ingest',
    order: 171,
    keywords: ['upload', 'chunk', 'import', 'document'],
  },
  {
    id: 'inference',
    name: 'Inference',
    icon: Workflow,
    description: 'Inference engine',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/inference',
    order: 144,
    keywords: ['deduce', 'rules', 'facts'],
  },
  {
    id: 'metacognition',
    name: 'Metacognition',
    icon: Eye,
    description: 'Self-awareness monitoring',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/metacognition',
    order: 145,
    keywords: ['awareness', 'introspection', 'calibration'],
  },
  {
    id: 'metalearning',
    name: 'Metalearning',
    icon: Rocket,
    description: 'Learning strategy optimization',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/metalearning',
    order: 146,
    keywords: ['strategy', 'optimization', 'learning'],
  },
  {
    id: 'reflection',
    name: 'Reflection',
    icon: Microscope,
    description: 'Self-reflection engine',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/reflection',
    order: 147,
    keywords: ['reflect', 'introspect', 'insight'],
  },
  {
    id: 'affect',
    name: 'Affect',
    icon: Heart,
    description: 'Affect translation spine',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/affect',
    order: 148,
    keywords: ['emotion', 'sentiment', 'feeling'],
  },
  {
    id: 'attention',
    name: 'Attention',
    icon: Zap,
    description: 'Attention management',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/attention',
    order: 149,
    keywords: ['focus', 'priority', 'thread'],
  },
  {
    id: 'commonsense',
    name: 'Commonsense',
    icon: Lightbulb,
    description: 'Commonsense knowledge base',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/commonsense',
    order: 150,
    keywords: ['facts', 'knowledge', 'common'],
  },
  {
    id: 'transfer',
    name: 'Transfer',
    icon: Share2,
    description: 'Transfer learning',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/transfer',
    order: 151,
    keywords: ['analogy', 'pattern', 'domain'],
  },
  {
    id: 'grounding',
    name: 'Grounding',
    icon: Globe,
    description: 'Embodied cognition grounding',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/grounding',
    order: 152,
    keywords: ['sensor', 'embodied', 'real-world'],
  },
  {
    id: 'experience',
    name: 'Experience',
    icon: BookOpen,
    description: 'Experience learning',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/experience',
    order: 153,
    keywords: ['learn', 'memory', 'pattern'],
  },

  // ── Extensions: Specialized ─────────────────────────────────────
  {
    id: 'lab',
    name: 'Lab',
    icon: FlaskConical,
    description: 'Experimentation sandbox & adjacent reality explorer',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/lab',
    order: 160,
    keywords: ['experiment', 'test', 'sandbox', 'explore', 'adjacent', 'reality'],
  },
  {
    id: 'finance',
    name: 'Finance',
    icon: DollarSign,
    description: 'Financial tools',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/finance',
    order: 161,
    keywords: ['money', 'investment', 'portfolio', 'budget', 'budgeting', 'spending', 'expenses', 'savings', 'stocks'],
  },
  {
    id: 'frontier',
    name: 'Frontier',
    icon: Rocket,
    description: 'Ten frontier compute engines — materials degradation, non-Newtonian FSI, safety-envelope compiler, QEC, ledger model checking, Byzantine consensus, economic equilibrium, constant-time analysis, homomorphic aggregation, spiking neural nets',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/frontier',
    order: 172,
    keywords: ['frontier', 'engine', 'physics', 'materials', 'degradation', 'fsi', 'fluid', 'safety envelope', 'reachability', 'qec', 'quantum', 'consensus', 'equilibrium', 'constant-time', 'paillier', 'homomorphic', 'spiking', 'neural', 'compute', 'verify'],
  },
  {
    id: 'collab',
    name: 'Collab',
    icon: Users,
    description: 'Real-time collaboration',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/collab',
    order: 162,
    keywords: ['collaborate', 'share', 'teamwork'],
  },
  {
    id: 'suffering',
    name: 'Suffering',
    icon: AlertTriangle,
    description: 'Suffering detection monitor',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/suffering',
    order: 163,
    keywords: ['harm', 'pain', 'wellbeing'],
  },
  {
    id: 'invariant',
    name: 'Invariant',
    icon: Shield,
    description: 'System invariant checker',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/invariant',
    order: 164,
    keywords: ['constraint', 'rule', 'check'],
  },
  {
    id: 'fork',
    name: 'Fork',
    icon: GitFork,
    description: 'DTU fork manager',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/fork',
    order: 165,
    keywords: ['branch', 'version', 'copy'],
  },
  {
    id: 'law',
    name: 'Law',
    icon: Scale,
    description: 'Law — folded into Chambers (Legal); this route opens Chambers at Contracts',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/law',
    order: 166,
    keywords: ['legal', 'compliance', 'regulation'],
  },
  {
    id: 'legacy',
    name: 'Legacy',
    icon: Clock,
    description: 'Legacy data viewer',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/legacy',
    order: 167,
    keywords: ['old', 'archive', 'historical'],
    coreLens: 'code',
    tabLabel: 'Legacy',
  },
  {
    id: 'organ',
    name: 'Organ',
    icon: Workflow,
    description: 'Organization tools',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/organ',
    order: 168,
    keywords: ['organize', 'structure'],
  },
  {
    id: 'export',
    name: 'Export',
    icon: Upload,
    description: 'Data export',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/export',
    order: 169,
    keywords: ['download', 'backup'],
  },
  {
    id: 'import',
    name: 'Import',
    icon: Download,
    description: 'Data import',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/import',
    order: 170,
    keywords: ['upload', 'ingest'],
  },
  {
    id: 'custom',
    name: 'Custom',
    icon: Wand2,
    description: 'Custom lens builder',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/custom',
    order: 999,
    keywords: ['build', 'create', 'configure'],
  },

  // ── Extensions: Super-Lenses (industry domains) ────────────────
  {
    id: 'healthcare',
    name: 'Healthcare',
    icon: Stethoscope,
    description: 'Healthcare & clinical management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/healthcare',
    order: 200,
    keywords: ['medical', 'clinical', 'patient', 'health', 'doctor', 'medicine', 'symptoms'],
  },
  {
    id: 'trades',
    name: 'Trades',
    icon: Wrench,
    description: 'Trades & construction',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/trades',
    order: 201,
    keywords: ['construction', 'plumbing', 'electrical', 'contractor'],
  },
  {
    id: 'food',
    name: 'Food',
    icon: UtensilsCrossed,
    description: 'Food & hospitality',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/food',
    order: 202,
    keywords: ['restaurant', 'recipe', 'catering', 'kitchen', 'cooking', 'dinner', 'meal'],
  },
  {
    id: 'retail',
    name: 'Retail',
    icon: ShoppingCart,
    description: 'Retail & commerce',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/retail',
    order: 203,
    keywords: ['store', 'inventory', 'pos', 'ecommerce'],
  },
  {
    id: 'household',
    name: 'Household',
    icon: Home,
    description: 'Home & family management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/household',
    order: 204,
    keywords: ['family', 'home', 'chores', 'maintenance', 'groceries', 'cleaning'],
  },
  {
    id: 'accounting',
    name: 'Accounting',
    icon: Calculator,
    description: 'Accounting & finance',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/accounting',
    order: 205,
    keywords: ['bookkeeping', 'invoicing', 'tax', 'payroll', 'budget', 'expenses', 'invoice', 'bills'],
    permissions: ['dtu:read', 'dtu:write', 'wallet:read'],
    supportedDtuSchemas: ['invoice', 'ledger_entry', 'financial_report'],
    macroDomain: 'accounting',
    version: 1,
  },
  {
    id: 'agriculture',
    name: 'Agriculture',
    icon: Wheat,
    description: 'Agriculture & farming',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/agriculture',
    order: 206,
    keywords: ['farming', 'crops', 'livestock', 'harvest'],
  },
  {
    id: 'logistics',
    name: 'Logistics',
    icon: Truck,
    description: 'Transportation & logistics',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/logistics',
    order: 207,
    keywords: ['shipping', 'fleet', 'warehouse', 'route'],
  },
  {
    id: 'education',
    name: 'Education',
    icon: GraduationCap,
    description: 'Education & learning',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/education',
    order: 208,
    keywords: ['school', 'student', 'course', 'teaching', 'genome', 'knowledge', 'learning engine', 'learn', 'study', 'homework'],
  },
  {
    id: 'legal',
    name: 'Legal',
    icon: Briefcase,
    description: 'Chambers — run a legal practice end to end: matters, time and trust, contracts, research, docket',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/legal',
    order: 209,
    keywords: ['case', 'contract', 'compliance', 'filing', 'lawyer', 'law'],
  },
  {
    id: 'nonprofit',
    name: 'Nonprofit',
    icon: HeartHandshake,
    description: 'Nonprofit & community',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/nonprofit',
    order: 210,
    keywords: ['donor', 'grant', 'volunteer', 'charity'],
  },
  {
    id: 'realestate',
    name: 'Real Estate',
    icon: Building2,
    description: 'Real estate management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/realestate',
    order: 211,
    keywords: ['property', 'listing', 'tenant', 'mortgage', 'house', 'apartment', 'rent'],
  },
  {
    id: 'fitness',
    name: 'Fitness',
    icon: Dumbbell,
    description: 'Fitness & wellness',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/fitness',
    order: 212,
    keywords: ['training', 'workout', 'gym', 'wellness', 'exercise', 'running', 'weight', 'diet'],
  },
  {
    id: 'creative',
    name: 'Creative Production',
    icon: Palette,
    description: 'Creative production',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/creative',
    order: 213,
    keywords: ['photography', 'video', 'design', 'production'],
  },
  {
    id: 'manufacturing',
    name: 'Manufacturing',
    icon: Factory,
    description: 'Manufacturing & production',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/manufacturing',
    order: 214,
    keywords: ['factory', 'assembly', 'quality', 'bom'],
  },
  {
    id: 'environment',
    name: 'Environment',
    icon: TreePine,
    description: 'Environmental & outdoors',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/environment',
    order: 215,
    keywords: ['ecology', 'wildlife', 'conservation', 'sustainability'],
  },
  {
    id: 'government',
    name: 'Government',
    icon: Landmark,
    description: 'Government & public service',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/government',
    order: 216,
    keywords: ['permit', 'public', 'emergency', 'records'],
  },
  {
    id: 'aviation',
    name: 'Aviation',
    icon: Plane,
    description: 'Aviation & maritime',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/aviation',
    order: 217,
    keywords: ['flight', 'pilot', 'vessel', 'charter'],
  },
  {
    id: 'events',
    name: 'Events',
    icon: PartyPopper,
    description: 'Events & entertainment',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/events',
    order: 218,
    keywords: ['venue', 'festival', 'concert', 'production'],
  },
  {
    id: 'science',
    name: 'Science',
    icon: FlaskRound,
    description: 'Science & field work',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/science',
    order: 219,
    keywords: ['expedition', 'lab', 'sample', 'research'],
  },
  {
    id: 'security',
    name: 'Security',
    icon: ShieldCheck,
    description: 'Security operations',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/security',
    order: 220,
    keywords: ['patrol', 'incident', 'surveillance', 'investigation'],
  },
  {
    id: 'services',
    name: 'Services',
    icon: Scissors,
    description: 'Personal services',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/services',
    order: 221,
    keywords: ['salon', 'cleaning', 'daycare', 'appointment'],
  },
  {
    id: 'insurance',
    name: 'Insurance',
    icon: Umbrella,
    description: 'Insurance & risk management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/insurance',
    order: 222,
    keywords: ['policy', 'claim', 'premium', 'coverage'],
  },

  // ── Lifestyle Lenses (61-68) ─────────────────────────────────────
  {
    id: 'travel',
    name: 'Travel',
    icon: Compass,
    description: 'Trip planning & travel management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/travel',
    order: 261,
    keywords: ['trip', 'itinerary', 'flight', 'hotel', 'vacation', 'destination', 'holiday', 'flights', 'hotels'],
  },
  {
    id: 'fashion',
    name: 'Fashion',
    icon: Shirt,
    description: 'Wardrobe & style management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/fashion',
    order: 262,
    keywords: ['outfit', 'wardrobe', 'style', 'clothing', 'accessories'],
  },
  {
    id: 'cooking',
    name: 'Cooking',
    icon: ChefHat,
    description: 'Now part of Food: recipes, the week, the list and the pantry',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/cooking',
    order: 263,
    keywords: ['recipe', 'meal', 'ingredient', 'kitchen', 'baking', 'dinner', 'groceries'],
  },
  {
    id: 'home-improvement',
    name: 'Home Improvement',
    icon: Hammer,
    description: 'Home renovation & improvement projects',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/home-improvement',
    order: 264,
    keywords: ['renovation', 'repair', 'project', 'contractor', 'remodel'],
  },
  {
    id: 'parenting',
    name: 'Parenting',
    icon: Baby,
    description: 'Parenting, childcare & family',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/parenting',
    order: 265,
    keywords: ['child', 'baby', 'family', 'milestone', 'school'],
  },
  {
    id: 'pets',
    name: 'Pets',
    icon: PawPrint,
    description: 'Pet care & management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/pets',
    order: 266,
    keywords: ['pet', 'dog', 'cat', 'vet', 'animal', 'care'],
  },
  {
    id: 'sports',
    name: 'Sports',
    icon: Trophy,
    description: 'Sports tracking & team management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/sports',
    order: 267,
    keywords: ['team', 'game', 'score', 'fitness', 'league', 'training'],
  },
  {
    id: 'diy',
    name: 'DIY',
    icon: Wrench,
    description: 'DIY projects & crafts',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/diy',
    order: 268,
    keywords: ['project', 'craft', 'build', 'tool', 'maker', 'handmade'],
  },

  // ── Social & Community Lenses (76-77) ────────────────────────────
  {
    id: 'debate',
    name: 'Debate',
    icon: Swords,
    description: 'Structured debates & argumentation',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/debate',
    order: 276,
    keywords: ['argument', 'debate', 'pro', 'con', 'discussion', 'position'],
  },
  {
    id: 'mentorship',
    name: 'Mentorship',
    icon: BadgeCheck,
    description: 'Mentorship matching & tracking',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/mentorship',
    order: 277,
    keywords: ['mentor', 'mentee', 'coaching', 'guidance', 'learning'],
  },

  // ── New Cognitive System Lenses ──────────────────────────────────
  {
    id: 'app-maker',
    name: 'App Maker',
    icon: Boxes,
    description: 'Compose apps from existing primitives',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/app-maker',
    order: 231,
    keywords: ['app', 'maker', 'compose', 'primitives', 'builder'],
  },

  // ── New Cognitive & Meta Lenses ─────────────────────────────────
  {
    id: 'analytics',
    name: 'Analytics',
    icon: TrendingUp,
    description: 'Platform analytics & usage insights',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/analytics',
    order: 232,
    keywords: ['metrics', 'usage', 'insights', 'statistics'],
  },
  {
    id: 'bridge',
    name: 'Bridge',
    icon: Link2,
    description: 'Cross-lens bridge connections',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/bridge',
    order: 233,
    keywords: ['connection', 'link', 'cross-lens'],
  },
  {
    id: 'disputes',
    name: 'Disputes',
    icon: Scale,
    description: 'Dispute resolution & mediation',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/disputes',
    order: 278,
    keywords: ['conflict', 'resolution', 'mediation', 'arbitration'],
  },
  {
    id: 'privacy',
    name: 'Privacy',
    icon: ShieldCheck,
    description: 'Privacy controls & data management',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/privacy',
    order: 279,
    keywords: ['gdpr', 'data', 'consent', 'privacy'],
  },
  {
    id: 'wallet',
    name: 'Wallet',
    icon: Wallet,
    description: 'Concord Coin wallet & transactions',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/wallet',
    order: 280,
    keywords: ['coins', 'balance', 'transactions', 'credits'],
  },
  {
    id: 'world',
    name: 'World Lens',
    icon: Globe,
    description:
      'Simulation sandbox — design, validate, and publish physics-bound creations in shared districts',
    category: 'core',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/world',
    order: 5,
    keywords: [
      'world',
      'simulation',
      'physics',
      'building',
      'district',
      'concordia',
      'materials',
      'engineering',
      'validation',
      'construction',
      'infrastructure',
    ],
  },
  {
    id: 'all',
    name: 'All DTUs',
    icon: Search,
    description: 'Universal search across all lenses',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/all',
    order: 234,
    keywords: ['search', 'browse', 'all', 'universal'],
  },

  // ── Unregistered Industry & Professional Lenses ────────────────
  {
    id: 'automotive',
    name: 'Automotive',
    icon: Wrench,
    description: 'Automotive repair & fleet management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/automotive',
    order: 300,
    keywords: ['car', 'vehicle', 'repair', 'fleet'],
  },
  {
    id: 'carpentry',
    name: 'Carpentry',
    icon: Hammer,
    description: 'Woodworking & carpentry projects',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/carpentry',
    order: 301,
    keywords: ['wood', 'furniture', 'carpentry', 'build'],
  },
  {
    id: 'construction',
    name: 'Construction',
    icon: HardHat,
    description: 'Construction project management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/construction',
    order: 302,
    keywords: ['building', 'contractor', 'project', 'site'],
  },
  {
    id: 'consulting',
    name: 'Consulting',
    icon: Briefcase,
    description: 'Consulting engagement management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/consulting',
    order: 303,
    keywords: ['consulting', 'client', 'engagement', 'advisory'],
  },
  {
    id: 'defense',
    name: 'Defense',
    icon: Shield,
    description: 'Defense planning workspace — authored records, not live operations',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/defense',
    order: 304,
    keywords: ['military', 'defense', 'security', 'intelligence'],
  },
  {
    id: 'electrical',
    name: 'Electrical',
    icon: Plug,
    description: 'Electrical work & systems',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/electrical',
    order: 305,
    keywords: ['electrical', 'wiring', 'power', 'circuits'],
  },
  {
    id: 'emergency-services',
    name: 'Emergency Services',
    icon: AlertTriangle,
    description: 'Emergency response & dispatch',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/emergency-services',
    order: 306,
    keywords: ['emergency', 'fire', 'ems', 'dispatch', 'rescue'],
  },
  {
    id: 'energy',
    name: 'Energy',
    icon: Zap,
    description: 'Energy production & management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/energy',
    order: 307,
    keywords: ['power', 'solar', 'wind', 'electricity', 'grid'],
  },
  {
    id: 'conkay',
    name: 'ConKay workspace',
    icon: Bot,
    description: 'ConKay engineering workspace: parametric models, FEA, voice',
    category: 'core',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/conkay',
    identity: { mood: 'Describe what you want to build.' },
    order: 2,
    keywords: ['conkay', 'kay', 'assistant', 'cad', 'fea', 'beam', 'structural', 'voice', 'workspace'],
  },
  {
    id: 'engineering',
    name: 'Engineering',
    icon: Cog,
    description: 'Engineering design & analysis',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/engineering',
    order: 308,
    keywords: ['engineering', 'design', 'cad', 'structural'],
  },
  {
    id: 'forestry',
    name: 'Forestry',
    icon: TreePine,
    description: 'Forestry & land management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/forestry',
    order: 309,
    keywords: ['forest', 'timber', 'wildlife', 'conservation'],
  },
  {
    id: 'geology',
    name: 'Geology',
    icon: Mountain,
    description: 'Geological surveys & analysis',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/geology',
    order: 310,
    keywords: ['rocks', 'minerals', 'survey', 'earth'],
  },
  {
    id: 'hr',
    name: 'HR',
    icon: Users,
    description: 'Human resources management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/hr',
    order: 311,
    keywords: ['hiring', 'employees', 'payroll', 'benefits'],
  },
  {
    id: 'hvac',
    name: 'HVAC',
    icon: Wind,
    description: 'Heating, ventilation & air conditioning',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/hvac',
    order: 312,
    keywords: ['heating', 'cooling', 'ventilation', 'climate'],
  },
  {
    id: 'landscaping',
    name: 'Landscaping',
    icon: TreePine,
    description: 'Landscaping & garden design',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/landscaping',
    order: 313,
    keywords: ['garden', 'landscape', 'plants', 'outdoor'],
  },
  {
    id: 'law-enforcement',
    name: 'Law Enforcement',
    icon: Shield,
    description: 'Law enforcement operations',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/law-enforcement',
    order: 314,
    keywords: ['police', 'investigation', 'patrol', 'crime'],
  },
  {
    id: 'masonry',
    name: 'Masonry',
    icon: Building2,
    description: 'Masonry & stonework',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/masonry',
    order: 315,
    keywords: ['brick', 'stone', 'concrete', 'masonry'],
  },
  {
    id: 'materials',
    name: 'Materials',
    icon: Gem,
    description: 'Materials science & engineering',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/materials',
    order: 316,
    keywords: ['materials', 'composite', 'alloy', 'testing'],
  },
  {
    id: 'mining',
    name: 'Mining',
    icon: Hammer,
    description: 'Mining operations & exploration',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/mining',
    order: 317,
    keywords: ['mine', 'ore', 'extraction', 'drilling'],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    icon: Waves,
    description: 'Marine & ocean sciences',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ocean',
    order: 318,
    keywords: ['marine', 'ocean', 'maritime', 'nautical'],
  },
  {
    id: 'pharmacy',
    name: 'Pharmacy',
    icon: Pill,
    description: 'Pharmacy & medication management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/pharmacy',
    order: 319,
    keywords: ['medication', 'prescription', 'drug', 'pharmacy'],
  },
  {
    id: 'plumbing',
    name: 'Plumbing',
    icon: Wrench,
    description: 'Plumbing systems & repair',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/plumbing',
    order: 320,
    keywords: ['pipes', 'plumbing', 'water', 'drainage'],
  },
  {
    id: 'supplychain',
    name: 'Supply Chain',
    icon: Truck,
    description: 'Supply chain management',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/supplychain',
    order: 321,
    keywords: ['supply', 'procurement', 'vendor', 'inventory'],
  },
  {
    id: 'telecommunications',
    name: 'Telecom',
    icon: Radio,
    description: 'Telecommunications & networks',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/telecommunications',
    order: 322,
    keywords: ['telecom', 'network', 'wireless', 'fiber'],
  },
  {
    id: 'urban-planning',
    name: 'Urban Planning',
    icon: MapPin,
    description: 'City planning & zoning',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/urban-planning',
    order: 323,
    keywords: ['city', 'zoning', 'planning', 'infrastructure'],
  },
  {
    id: 'veterinary',
    name: 'Veterinary',
    icon: PawPrint,
    description: 'Veterinary medicine & animal care',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/veterinary',
    order: 324,
    keywords: ['vet', 'animal', 'pet', 'clinic'],
  },
  {
    id: 'welding',
    name: 'Welding',
    icon: Zap,
    description: 'Welding & metalwork',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/welding',
    order: 325,
    keywords: ['weld', 'metal', 'fabrication', 'steel'],
  },
  {
    id: 'desert',
    name: 'Desert',
    icon: Mountain,
    description: 'Desert ecology & arid environments',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/desert',
    order: 326,
    keywords: ['desert', 'arid', 'climate', 'ecology'],
  },

  // ── Unregistered Creative & Knowledge Lenses ───────────────────
  {
    id: 'animation',
    name: 'Animation',
    icon: Play,
    description: 'Animation & motion graphics',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/animation',
    order: 350,
    keywords: ['animate', 'motion', 'video', '2d', '3d'],
  },
  {
    id: 'artistry',
    name: 'Artistry',
    icon: Palette,
    description: 'Advanced artistic techniques',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/artistry',
    order: 351,
    keywords: ['art', 'technique', 'style', 'craft'],
  },
  {
    id: 'creative-writing',
    name: 'Creative Writing',
    icon: PenTool,
    description: 'Fiction, poetry & storytelling',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/creative-writing',
    order: 352,
    keywords: ['writing', 'fiction', 'story', 'narrative'],
  },
  {
    id: 'film-studios',
    name: 'Film Studios',
    icon: Play,
    description: 'Film production & post-production',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/film-studios',
    order: 353,
    keywords: ['film', 'movie', 'production', 'director'],
  },
  {
    id: 'game-design',
    name: 'Game Design',
    icon: Gamepad2,
    description: 'Game design & level editing',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/game-design',
    order: 354,
    keywords: ['gamedev', 'level', 'mechanics', 'design'],
  },
  {
    id: 'photography',
    name: 'Photography',
    icon: Camera,
    description: 'Photography & image editing',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/photography',
    order: 355,
    keywords: ['photo', 'camera', 'edit', 'lightroom'],
  },
  {
    id: 'poetry',
    name: 'Poetry',
    icon: PenTool,
    description: 'Poetry composition & analysis',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/poetry',
    order: 356,
    keywords: ['poem', 'verse', 'rhyme', 'meter'],
  },

  // ── Unregistered Knowledge & Science Lenses ────────────────────
  {
    id: 'astronomy',
    name: 'Astronomy',
    icon: Orbit,
    description: 'Astronomy & celestial observation',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/astronomy',
    order: 360,
    keywords: ['stars', 'planets', 'telescope', 'celestial'],
  },
  {
    id: 'atlas',
    name: 'Atlas',
    icon: MapIcon,
    description: 'Geographic atlas & mapping',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/atlas',
    order: 361,
    keywords: ['map', 'geography', 'location', 'terrain'],
    permissions: ['dtu:read'],
    supportedDtuSchemas: ['place', 'route'],
    macroDomain: 'atlas',
    version: 1,
  },
  {
    id: 'history',
    name: 'History',
    icon: FileText,
    description: 'Historical records & timelines',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/history',
    order: 362,
    keywords: ['history', 'event', 'era', 'timeline'],
  },
  {
    id: 'linguistics',
    name: 'Linguistics',
    icon: Globe,
    description: 'Language analysis & translation',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/linguistics',
    order: 363,
    keywords: ['language', 'translation', 'grammar', 'syntax'],
  },
  {
    id: 'philosophy',
    name: 'Philosophy',
    icon: Lightbulb,
    description: 'Philosophical frameworks & arguments',
    category: 'knowledge',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/philosophy',
    order: 364,
    keywords: ['philosophy', 'logic', 'argument', 'ethics'],
  },
  {
    id: 'robotics',
    name: 'Robotics',
    icon: Bot,
    description: 'Robotics design & control systems',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/robotics',
    order: 365,
    keywords: ['robot', 'automation', 'control', 'servo'],
  },
  {
    id: 'space',
    name: 'Space',
    icon: Rocket,
    description: 'Space exploration & aerospace',
    category: 'science',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/space',
    order: 366,
    keywords: ['space', 'nasa', 'rocket', 'orbit', 'satellite'],
  },

  // ── Unregistered Professional & Social Lenses ──────────────────
  {
    id: 'marketing',
    name: 'Marketing',
    icon: TrendingUp,
    description: 'Marketing campaigns & analytics',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/marketing',
    order: 370,
    keywords: ['campaign', 'seo', 'social', 'brand'],
  },
  {
    id: 'mental-health',
    name: 'Mental Health',
    icon: Heart,
    description: 'Mental wellness & therapy tools',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/mental-health',
    order: 371,
    keywords: ['therapy', 'wellness', 'anxiety', 'counseling'],
  },
  {
    id: 'projects',
    name: 'Projects',
    icon: Layout,
    description: 'Project management & tracking',
    category: 'superlens',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/projects',
    order: 372,
    keywords: ['project', 'task', 'milestone', 'gantt', 'todo', 'tasks'],
  },

  // ── Command Center (sovereign dashboard) ───────────────────────
  {
    id: 'command-center',
    name: 'Command Center',
    icon: Shield,
    description: 'Sovereign command center — brains, repair, attention, forgetting, promotions',
    category: 'system',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/command-center',
    order: 6,
    keywords: ['sovereign', 'admin', 'control', 'command', 'center', 'brains', 'repair'],
  },

  // ── Concordia v2.0 ──────────────────────────────────────────────
  {
    id: 'crafting',
    name: 'Crafting',
    icon: Hammer,
    description: 'Personal recipes — fighting styles, spells, blueprints. Publish to marketplace.',
    category: 'creative',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/crafting',
    order: 10,
    keywords: ['crafting', 'recipes', 'fighting style', 'spell', 'blueprint'],
    permissions: ['dtu:read', 'dtu:write', 'wallet:read'],
    supportedDtuSchemas: ['fighting_style_recipe', 'spell_recipe', 'blueprint'],
    macroDomain: 'crafting',
    version: 1,
  },
  {
    id: 'understanding',
    name: 'Understanding',
    icon: Lightbulb,
    description: 'Compounding-knowledge substrate. Parse, compose, evolve, consolidate.',
    category: 'knowledge',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/understanding',
    order: 12,
    keywords: ['understanding', 'compose', 'parse', 'evolution', 'lineage', 'consolidate'],
  },
  {
    id: 'message',
    name: 'Messages',
    icon: Inbox,
    description: 'Direct messaging — Gmail-shape inbox over the social DM substrate.',
    category: 'system',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/message',
    order: 14,
    keywords: ['message', 'dm', 'inbox', 'mail', 'chat', 'text'],
  },
  {
    id: 'ux-suite',
    name: 'UX Suite',
    icon: Sparkles,
    description: '19 absorbed UX components in a tabbed suite (settings / progress / world / ops / shell).',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ux-suite',
    order: 90,
    keywords: ['ux', 'suite', 'absorbed', 'components'],
  },
  {
    id: 'ops-telemetry',
    name: 'Ops Telemetry',
    icon: BarChart3,
    description: 'Heartbeat module timings, worker pool utilisation, and brain endpoint inflight counts (admin).',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/ops-telemetry',
    order: 91,
    keywords: ['ops', 'telemetry', 'heartbeat', 'worker', 'brain', 'concurrency', 'shard'],
    minExpertise: 'engineering', // World Lens Phase 5 (Sanctum tier)
  },
  {
    id: 'world-observatory',
    name: 'World Observatory',
    icon: Radar,
    description: 'Simulation-scale mission control — population, faction relations, realm legitimacy/treasury, and district density across every world (read-only).',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/world-observatory',
    order: 92,
    keywords: ['world', 'observatory', 'simulation', 'faction', 'realm', 'district', 'population', 'mission control'],
    macroDomain: 'worldstate',
    minExpertise: 'engineering', // World Lens Phase 5 (Sanctum tier) — same posture as ops-telemetry
  },
  {
    id: 'concord-link-frontier',
    name: 'Concord Link Frontier',
    icon: Globe,
    description: 'The news layer of the federation — notable cross-world events and cross-world citation royalty flow, live, for logged-in players (was pre-login-only via /explore).',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/concord-link-frontier',
    order: 93,
    keywords: ['concord link', 'frontier', 'cross-world', 'federation', 'royalty', 'feed', 'news'],
    // REST-backed by design (no macro domain — /api/cross-world/feed and
    // /api/cross-world/royalty-flow are direct HTTP routes), same posture as
    // ops-telemetry: macroDomain intentionally omitted.
  },
  {
    id: 'plugins',
    name: 'Plugin Gallery',
    icon: Boxes,
    description: 'Browse, install, and rate signed plugin packages — real capability disclosure before every install (server/lib/plugin-gallery.js).',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/plugins',
    order: 94,
    keywords: ['plugins', 'gallery', 'marketplace', 'install', 'sandbox', 'capability', 'signed'],
    // REST-backed by design (no macro domain — /api/plugins/gallery/* are
    // direct HTTP routes), same posture as concord-link-frontier. NOT the
    // same subsystem as the older /api/plugins loader behind the "system"
    // lens's LensPluginSystem — macroDomain intentionally omitted.
  },
  {
    id: 'quests',
    name: 'Quests',
    icon: ScrollText,
    description: 'Active, completed, and available quests. Share with your party.',
    category: 'progression',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/quests',
    order: 17,
    keywords: ['quest', 'quests', 'objectives', 'questlog'],
  },
  {
    id: 'auction',
    name: 'Auction House',
    icon: Gavel,
    description: 'Time-bound bidding on DTUs and inventory items with 60s snipe protection.',
    category: 'economy',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/auction',
    order: 19,
    keywords: ['auction', 'bid', 'bidding', 'buyout', 'auctionhouse'],
  },
  {
    id: 'lfg',
    name: 'LFG',
    icon: Users,
    description: 'Looking For Group — post requests + browse open party openings across worlds.',
    category: 'social',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/lfg',
    order: 18,
    keywords: ['lfg', 'looking for group', 'party', 'matchmaking', 'raid'],
  },
  {
    id: 'achievements',
    name: 'Achievements',
    icon: Trophy,
    description: 'Your earned achievements + the catalog of what\'s available.',
    category: 'progression',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/achievements',
    order: 16,
    keywords: ['achievement', 'achievements', 'trophy', 'unlock', 'rewards'],
  },
  {
    id: 'training-room',
    name: 'Training Room',
    icon: Target,
    description: 'Controlled dojo — pick a skill, see frame data, replay the hit.',
    category: 'progression',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/training-room',
    order: 20,
    keywords: ['training', 'dojo', 'frame', 'parry', 'combo', 'practice'],
  },
  {
    id: 'housing',
    name: 'Housing',
    icon: Home,
    description: 'Claim a plot, place a building, decorate, lock the door. Houses are destructible and pickable.',
    category: 'world',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/housing',
    order: 21,
    keywords: ['house', 'housing', 'home', 'plot', 'furniture', 'decorate', 'lock'],
  },
  {
    id: 'announcements',
    name: 'Announcements',
    icon: Megaphone,
    description: 'Feature drops, balance changes, events, and roadmap from Concord operators.',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/announcements',
    order: 22,
    keywords: ['news', 'announcements', 'roadmap', 'patch', 'changelog'],
  },
  {
    id: 'detective',
    name: 'Detective board',
    icon: Search,
    description: 'Open crimes, evidence trails, three-fact lock-in to solve. Obra Dinn style.',
    category: 'world',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/detective',
    order: 25,
    keywords: ['detective', 'crime', 'deduction', 'mystery', 'evidence'],
  },
  {
    id: 'narrative-walk',
    name: 'Narrative trail',
    icon: BookOpen,
    description: 'Authored story beats. A written walk through the turning points of Concordia.',
    category: 'creative',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/narrative-walk',
    order: 24,
    keywords: ['cinematic', 'cutscene', 'narrative', 'walking sim', 'film'],
  },
  {
    id: 'photos',
    name: 'Photos',
    icon: Camera,
    description: 'Your Concordia photo gallery — saved screenshots with optional public sharing.',
    category: 'creative',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/photos',
    order: 23,
    keywords: ['photos', 'screenshot', 'gallery', 'camera', 'share'],
  },
  {
    id: 'mail',
    name: 'Mail',
    icon: Mail,
    description: 'Async player-to-player mail with attachments and cash-on-delivery.',
    category: 'social',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/mail',
    order: 15,
    keywords: ['mail', 'inbox', 'compose', 'attachment', 'cod'],
  },
  {
    id: 'spectate',
    name: 'Spectate',
    icon: Eye,
    description: 'Watch any sub-world live — faction wars, election night, PvP tournaments. Read-only.',
    category: 'world',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/spectate',
    order: 17,
    keywords: ['spectate', 'watch', 'live', 'tournament', 'twitch', 'stream'],
  },

  // ── System pages ───────────────────────────────────────────────
  {
    id: 'settings',
    name: 'Settings',
    icon: Cog,
    description: 'Quality preset, mouse sensitivity, and other client preferences',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/settings',
    order: 99,
    keywords: ['preferences', 'options', 'config', 'configure'],
  },
  {
    id: 'creator',
    name: 'Creator',
    icon: User,
    description: 'Creator dashboard — DTUs, royalties, citations, audience',
    category: 'system',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/creator',
    order: 7,
    keywords: ['creator', 'dashboard', 'royalty', 'audience'],
  },
  {
    id: 'federation',
    name: 'Federation',
    icon: Network,
    description: 'Cross-instance federation — peers, trust graph, shared events',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/federation',
    order: 8,
    keywords: ['federation', 'peers', 'trust', 'cross-instance'],
  },
  {
    id: 'black-market',
    name: 'Black Market',
    icon: ShoppingCart,
    description: 'Underground bazaar for rare goods and gray-area trades',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/black-market',
    order: 50,
    keywords: ['black market', 'underground', 'rare', 'bazaar'],
  },
  // Phase Z1 — Phase D sidebar lenses (in-world primary, lens secondary).
  {
    id: 'courtship',
    name: 'Courtship',
    icon: Heart,
    description: 'Track affinity, propose, wed, raise children',
    category: 'specialized',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/courtship',
    order: 310,
    keywords: ['romance', 'marriage', 'children', 'bloodline', 'affinity', 'wedding', 'propose'],
  },
  {
    id: 'fishing',
    name: 'Fishing',
    icon: Fish,
    description: 'Catch log, fish catalog, cast lines',
    category: 'specialized',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/fishing',
    order: 311,
    keywords: ['fish', 'cast', 'bait', 'catch', 'water', 'reel'],
  },
  {
    id: 'creatures',
    name: 'Creatures',
    icon: Dna,
    description: 'Populations, crossbreeding, lineage browser',
    category: 'specialized',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/creatures',
    order: 312,
    keywords: ['breeding', 'crossbreed', 'lineage', 'fauna', 'hybrid', 'species'],
  },
  {
    id: 'garage',
    name: 'Garage',
    icon: Car,
    description: 'Vehicles, horses, mounts, spawn',
    category: 'specialized',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/garage',
    order: 313,
    keywords: ['vehicle', 'horse', 'cart', 'glider', 'mount', 'spawn', 'carriage'],
  },
  {
    id: 'repair-telemetry',
    name: 'Repair Telemetry',
    icon: Activity,
    description: 'The autonomic nervous system — what the world healed + the escalation inbox',
    category: 'specialized',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/repair-telemetry',
    order: 364,
    keywords: ['repair', 'telemetry', 'health', 'autonomic', 'escalation', 'maintenance', 'ops', 'homeostasis'],
    minExpertise: 'engineering', // World Lens Phase 5 (Sanctum tier)
  },
  {
    id: 'move-builder',
    name: 'Move Builder',
    icon: Zap,
    description: 'Compose a move — element + kind + a diminishing-returns budget — preview how it animates, mint it',
    category: 'specialized',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/move-builder',
    order: 365,
    keywords: ['move', 'builder', 'skill', 'spell', 'create', 'mint', 'system', 'ability'],
  },
  {
    id: 'codex',
    name: 'Codex',
    icon: BookOpen,
    description: 'The cosmology & canon — Three Pillars, the Concord Link, every world’s history',
    category: 'knowledge',
    showInSidebar: true,
    showInCommandPalette: true,
    path: '/lenses/codex',
    order: 363,
    keywords: ['codex', 'lore', 'cosmology', 'canon', 'pillars', 'concord', 'concordia', 'sovereign', 'history', 'myth'],
  },
  {
    id: 'reasoning-traces',
    name: 'HLR Traces',
    icon: Brain,
    description: 'Recent reasoning traces across 7 modes',
    category: 'ai',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/reasoning/traces',
    order: 99,
    keywords: ['hlr', 'reasoning', 'trace', 'deductive', 'inductive', 'abductive', 'adversarial', 'temporal', 'counterfactual'],
  },
  {
    id: 'civic-bonds',
    name: 'Civic Bonds',
    icon: Landmark,
    description: 'Voluntary micro-bonds — fund your realm’s projects (sparks), 110% pre-funding gate, public ledger',
    category: 'governance',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/civic-bonds',
    order: 14,
    keywords: ['civic', 'bond', 'microbond', 'fund', 'pledge', 'treasury', 'realm', 'infrastructure', 'sparks', 'ledger'],
  },
  {
    id: 'careers',
    name: 'Careers',
    icon: Briefcase,
    description: 'Jobs = sports = one career system — pick a profession, play a shift (skill drives pay + XP), negotiate contracts (sparks)',
    category: 'economy',
    showInSidebar: false,
    showInCommandPalette: true,
    path: '/lenses/careers',
    order: 15,
    keywords: ['career', 'job', 'profession', 'work', 'shift', 'wage', 'sport', 'athlete', 'contract', 'promotion', 'sparks'],
  },

  // ── Reachability sweep (WAVE SCAN+) ─────────────────────────────────
  // These lens routes shipped a page.tsx but had no registry entry, so they
  // were unreachable from the Ctrl+K palette/sidebar (lens-reachability gate
  // orphans). Registered here into the command palette so every built page is
  // navigable. Sidebar stays curated; palette is the discovery surface.
  { id: 'bounties', name: 'Bounties', icon: Target, description: 'Bounty board — post and claim contracts', category: 'economy', showInSidebar: false, showInCommandPalette: true, path: '/lenses/bounties', order: 90, keywords: ['bounty', 'contract', 'wanted', 'reward'] },
  { id: 'byo-keys', name: 'API Keys', icon: Lock, description: 'Bring-your-own LLM API keys', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/byo-keys', order: 90, keywords: ['api', 'keys', 'byo', 'llm', 'brain'] },
  { id: 'classroom', name: 'Classroom', icon: GraduationCap, description: 'Teach and learn in live sessions', category: 'knowledge', showInSidebar: false, showInCommandPalette: true, path: '/lenses/classroom', order: 90, keywords: ['class', 'teach', 'learn', 'lesson', 'school'] },
  { id: 'code-quality', name: 'Code Quality', icon: BadgeCheck, description: 'Lint, audits, and code health', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/code-quality', order: 90, keywords: ['lint', 'quality', 'audit', 'health', 'code'], coreLens: 'code', tabLabel: 'Quality' },
  { id: 'cognition', name: 'Cognition', icon: Brain, description: 'Cognitive substrate inspector', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/cognition', order: 90, keywords: ['cognition', 'mind', 'substrate', 'thought'], coreLens: 'graph', tabLabel: 'Cognition' },
  { id: 'cognitive-replay', name: 'Cognitive Replay', icon: Activity, description: 'Replay reasoning traces', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/cognitive-replay', order: 90, keywords: ['replay', 'trace', 'reasoning', 'cognition'] },
  { id: 'crisis-ops', name: 'Crisis Ops', icon: AlertTriangle, description: 'Crisis response operations', category: 'governance', showInSidebar: false, showInCommandPalette: true, path: '/lenses/crisis-ops', order: 90, keywords: ['crisis', 'ops', 'response', 'emergency'] },
  { id: 'death-insurance', name: 'Death Insurance', icon: ShieldCheck, description: 'Insure against in-world death loss', category: 'economy', showInSidebar: false, showInCommandPalette: true, path: '/lenses/death-insurance', order: 90, keywords: ['death', 'insurance', 'protect', 'loss'] },
  { id: 'deities', name: 'Deities', icon: Sparkles, description: 'The pantheon and divine lore', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/deities', order: 90, keywords: ['deity', 'god', 'pantheon', 'divine', 'lore'] },
  { id: 'dreams', name: 'Dreams', icon: Sparkles, description: 'Your composed dream DTUs', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/dreams', order: 90, keywords: ['dream', 'sleep', 'compose', 'dtu'] },
  { id: 'dx-platform', name: 'DX Platform', icon: Wrench, description: 'Developer experience tools', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/dx-platform', order: 90, keywords: ['dx', 'developer', 'platform', 'tools'] },
  { id: 'event-timeline', name: 'Event Timeline', icon: Clock, description: 'Substrate event firehose — combat, quests, NPCs, cognition, searchable + exportable', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/event-timeline', order: 90, keywords: ['event', 'timeline', 'history', 'world', 'firehose', 'log', 'search', 'export'] },
  { id: 'expedition-journal', name: 'Expedition Journal', icon: BookOpen, description: 'Log your expeditions', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/expedition-journal', order: 90, keywords: ['expedition', 'journal', 'log', 'explore'] },
  { id: 'expert-mode', name: 'Expert Mode', icon: Lightbulb, description: 'Deep expert reasoning mode', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/expert-mode', order: 90, keywords: ['expert', 'reasoning', 'deep', 'mode'] },
  { id: 'forecast', name: 'Forecast', icon: TrendingUp, description: 'Predictions and forward-sim', category: 'knowledge', showInSidebar: false, showInCommandPalette: true, path: '/lenses/forecast', order: 90, keywords: ['forecast', 'predict', 'forward', 'sim'] },
  { id: 'forge', name: 'Forge', icon: Hammer, description: 'Single-file app generator', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/forge', order: 90, keywords: ['forge', 'app', 'generate', 'build', 'template'] },
  { id: 'ledger', name: 'Concordia world ledger (game world)', icon: Scale, description: 'Concordia game-world economy — faction funding and extraction liens, read from the world books', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/ledger', order: 91, keywords: ['ledger', 'concordia', 'world', 'game', 'sere', 'corruption', 'flows', 'parity', 'lien', 'tessera', 'mercy fund', 'satire'], coreLens: 'world', tabLabel: 'Concordia world ledger (game world)' },
  { id: 'foundry', name: 'Foundry', icon: Factory, description: 'World-builder substrate', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/foundry', order: 90, keywords: ['foundry', 'world', 'build', 'create'], minExpertise: 'engineering' /* World Lens Phase 5 (Sanctum tier) */ },
  { id: 'gallery', name: 'Gallery', icon: Landmark, description: 'Multi-museum art browsing, deep-zoom, curated exhibits & virtual rooms', category: 'creative', showInSidebar: false, showInCommandPalette: true, path: '/lenses/gallery', order: 90, keywords: ['gallery', 'art', 'museum', 'painting', 'artwork', 'exhibit', 'image'] },
  { id: 'ghost-tracker', name: 'Ghost Tracker', icon: Eye, description: 'Track ghosts in horror mode', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/ghost-tracker', order: 90, keywords: ['ghost', 'tracker', 'horror', 'haunt'] },
  { id: 'goddess', name: 'Goddess', icon: Sparkles, description: 'Commune with Concordia', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/goddess', order: 90, keywords: ['goddess', 'concordia', 'commune', 'divine'] },
  { id: 'inheritance', name: 'Inheritance', icon: ScrollText, description: 'Dynasty inheritance ledger', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/inheritance', order: 90, keywords: ['inheritance', 'dynasty', 'legacy', 'heir'] },
  { id: 'kingdoms', name: 'Kingdoms', icon: Landmark, description: 'Realms and decrees', category: 'governance', showInSidebar: false, showInCommandPalette: true, path: '/lenses/kingdoms', order: 90, keywords: ['kingdom', 'realm', 'decree', 'ruler'] },
  { id: 'lattice', name: 'Lattice', icon: Network, description: 'The reasoning lattice', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/lattice', order: 90, keywords: ['lattice', 'reasoning', 'drift', 'federation'], coreLens: 'graph', tabLabel: 'Lattice' },
  { id: 'maker', name: 'Maker', icon: PenTool, description: 'Make and publish creations', category: 'creative', showInSidebar: false, showInCommandPalette: true, path: '/lenses/maker', order: 90, keywords: ['maker', 'create', 'publish', 'craft'] },
  { id: 'markets', name: 'Markets', icon: TrendingUp, description: 'Live markets', category: 'economy', showInSidebar: false, showInCommandPalette: true, path: '/lenses/markets', order: 90, keywords: ['market', 'trade', 'price', 'economy'] },
  { id: 'meditation', name: 'Meditation', icon: Waves, description: 'Meditation and focus', category: 'progression', showInSidebar: false, showInCommandPalette: true, path: '/lenses/meditation', order: 90, keywords: ['meditate', 'focus', 'calm', 'mindful'] },
  { id: 'mesh', name: 'Mesh', icon: Network, description: 'Seven-layer mesh network', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/mesh', order: 90, keywords: ['mesh', 'network', 'p2p', 'layer'] },
  { id: 'observe', name: 'Observe', icon: Eye, description: 'Observability surfaces', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/observe', order: 90, keywords: ['observe', 'monitor', 'metrics', 'telemetry'] },
  { id: 'ops', name: 'Ops', icon: Cog, description: 'Operations dashboard', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/ops', order: 90, keywords: ['ops', 'operations', 'admin', 'dashboard'] },
  { id: 'personas', name: 'Personas', icon: Users, description: 'Persona library', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/personas', order: 90, keywords: ['persona', 'character', 'voice', 'agent'] },
  { id: 'productivity', name: 'Productivity', icon: Briefcase, description: 'Productivity tools', category: 'knowledge', showInSidebar: false, showInCommandPalette: true, path: '/lenses/productivity', order: 90, keywords: ['productivity', 'task', 'todo', 'work'] },
  { id: 'psyops', name: 'PsyOps', icon: Brain, description: 'Influence operations', category: 'governance', showInSidebar: false, showInCommandPalette: true, path: '/lenses/psyops', order: 90, keywords: ['psyops', 'influence', 'propaganda', 'ops'] },
  { id: 'sandbox', name: 'Sandbox', icon: Boxes, description: 'Experimentation sandbox', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sandbox', order: 90, keywords: ['sandbox', 'experiment', 'test', 'play'] },
  { id: 'saved', name: 'Saved', icon: FileText, description: 'Saved items', category: 'core', showInSidebar: false, showInCommandPalette: true, path: '/lenses/saved', order: 90, keywords: ['saved', 'bookmark', 'favorite', 'pin'] },
  // TheVault — a curated archive. Open submission, closed admission: work is
  // admitted by a named human curator with a written statement, or not at all.
  // Distinct from `gallery`, which is a viewer over OTHER institutions' images
  // (Met/AIC/CMA IIIF); TheVault is a canon of admitted works with provenance.
  { id: 'vault', name: 'TheVault', icon: Landmark, description: 'A curated archive of work that outlives trends', category: 'creative', showInSidebar: false, showInCommandPalette: true, path: '/lenses/vault', order: 90, keywords: ['vault', 'archive', 'curated', 'canon', 'preservation', 'recognition', 'museum', 'induction'] },
  { id: 'self', name: 'Self', icon: User, description: 'Your self model', category: 'progression', showInSidebar: false, showInCommandPalette: true, path: '/lenses/self', order: 90, keywords: ['self', 'profile', 'identity', 'model'] },
  { id: 'sentinel', name: 'Sentinel', icon: Shield, description: 'Security sentinel', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sentinel', order: 90, keywords: ['sentinel', 'security', 'guard', 'watch'] },
  { id: 'sessions', name: 'Sessions', icon: Clock, description: 'Active sessions', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sessions', order: 90, keywords: ['session', 'active', 'login', 'device'] },
  { id: 'social', name: 'Social', icon: Share2, description: 'Social timeline', category: 'social', showInSidebar: false, showInCommandPalette: true, path: '/lenses/social', order: 90, keywords: ['social', 'timeline', 'feed', 'post'] },
  { id: 'society', name: 'Society', icon: Users, description: 'Society and civic bonds', category: 'social', showInSidebar: false, showInCommandPalette: true, path: '/lenses/society', order: 90, keywords: ['society', 'civic', 'bond', 'community'] },
  { id: 'sponsorship', name: 'Sponsorship', icon: HeartHandshake, description: 'Sponsor creators', category: 'economy', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sponsorship', order: 90, keywords: ['sponsor', 'support', 'patron', 'fund'] },
  { id: 'staking', name: 'Staking', icon: Gem, description: 'Stake and earn', category: 'economy', showInSidebar: false, showInCommandPalette: true, path: '/lenses/staking', order: 90, keywords: ['stake', 'earn', 'yield', 'lock'] },
  { id: 'strategic-adds', name: 'Strategic Adds', icon: Layers, description: 'Productized hub for high-leverage next adds', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/strategic-adds', order: 90, keywords: ['strategic', 'roadmap', 'launchpad', 'productization', 'roi'], coreLens: 'board', tabLabel: 'Next Bets' },
  { id: 'sub-worlds', name: 'Sub-Worlds', icon: Globe, description: 'Browse sub-worlds', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sub-worlds', order: 90, keywords: ['subworld', 'world', 'browse', 'realm'] },
  { id: 'sync', name: 'Sync', icon: Upload, description: 'Sync and portability', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/sync', order: 90, keywords: ['sync', 'export', 'import', 'portability'] },
  { id: 'system', name: 'System', icon: Cog, description: 'System internals', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/system', order: 90, keywords: ['system', 'internal', 'config', 'admin'] },
  { id: 'tools', name: 'Tools', icon: Wrench, description: 'Utility tools', category: 'system', showInSidebar: false, showInCommandPalette: true, path: '/lenses/tools', order: 90, keywords: ['tools', 'utility', 'helper'] },
  { id: 'tournaments', name: 'Tournaments', icon: Trophy, description: 'Competitive tournaments', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/tournaments', order: 90, keywords: ['tournament', 'compete', 'bracket', 'match'] },
  { id: 'wellness', name: 'Wellness', icon: Heart, description: 'Health and wellness', category: 'progression', showInSidebar: false, showInCommandPalette: true, path: '/lenses/wellness', order: 90, keywords: ['wellness', 'health', 'fitness', 'care'] },
  { id: 'world-creator', name: 'World Creator', icon: Globe, description: 'Create a new world', category: 'world', showInSidebar: false, showInCommandPalette: true, path: '/lenses/world-creator', order: 90, keywords: ['world', 'create', 'builder', 'new'], minExpertise: 'engineering' /* World Lens Phase 5 (Sanctum tier) */ },
  { id: 'worldmodel', name: 'World Model', icon: Network, description: 'The world model', category: 'ai', showInSidebar: false, showInCommandPalette: true, path: '/lenses/worldmodel', order: 90, keywords: ['world', 'model', 'sim', 'state'] },
];

/** Category display configuration */
export const LENS_CATEGORIES: Record<LensCategory, { label: string; color: string }> = {
  core: { label: 'Core', color: 'text-neon-blue' },
  knowledge: { label: 'Knowledge', color: 'text-neon-cyan' },
  science: { label: 'Science', color: 'text-neon-green' },
  creative: { label: 'Creative', color: 'text-neon-pink' },
  governance: { label: 'Governance', color: 'text-neon-purple' },
  ai: { label: 'AI & Cognition', color: 'text-yellow-400' },
  system: { label: 'System', color: 'text-gray-400' },
  specialized: { label: 'Specialized', color: 'text-neon-cyan' },
  superlens: { label: 'Industry Domains', color: 'text-orange-400' },
  progression: { label: 'Progression', color: 'text-amber-400' },
  economy: { label: 'Economy', color: 'text-green-400' },
  social: { label: 'Social', color: 'text-pink-400' },
  world: { label: 'World', color: 'text-emerald-400' },
};

// ── Derived accessors ──────────────────────────────────────────

/** The 5 core lenses for sidebar display. */
export function getCoreLenses(): LensEntry[] {
  return LENS_REGISTRY.filter((l) => CORE_LENS_IDS.has(l.id)).sort((a, b) => a.order - b.order);
}

/** Lenses absorbed into a specific core lens, ordered. */
export function getAbsorbedLenses(coreLensId: CoreLensId): LensEntry[] {
  return LENS_REGISTRY.filter((l) => l.coreLens === coreLensId).sort((a, b) => a.order - b.order);
}

/** Extension lenses — not core and not absorbed into a core lens. */
export function getExtensionLenses(): LensEntry[] {
  return LENS_REGISTRY.filter(
    (l) => !CORE_LENS_IDS.has(l.id) && !l.coreLens && l.id !== 'hub' && l.id !== 'global'
  ).sort((a, b) => a.order - b.order);
}

/** Check if a lens is a core lens */
export function isCoreLens(id: string): boolean {
  return CORE_LENS_IDS.has(id);
}

/** Get the parent core lens for an absorbed lens */
export function getParentCoreLens(lensId: string): CoreLensId | undefined {
  return ABSORPTION_MAP.get(lensId);
}

/** Get core lens config by ID */
export function getCoreLensConfig(id: CoreLensId): CoreLensConfig | undefined {
  return CORE_LENSES.find((c) => c.id === id);
}

/** Lenses visible in the sidebar, ordered. */
export function getSidebarLenses(): LensEntry[] {
  return LENS_REGISTRY.filter((l) => l.showInSidebar).sort((a, b) => a.order - b.order);
}

/**
 * Lenses available in the command palette, ordered. World Lens Phase 5
 * (Sanctum tier) — `viewerExpertise` additionally filters out entries
 * whose `minExpertise` the viewer doesn't meet (Debug/Admin/Ops Telemetry/
 * Repair Telemetry/Foundry/World Creator), so a newcomer or standard
 * player can't stumble into developer/admin/world-builder tooling by
 * searching for it. Defaults to `'engineering'` (the most permissive
 * level) so callers that don't pass it reproduce the exact prior
 * behavior. `userRole` additionally filters out sovereign lenses
 * (`admin`/`command-center`) via `isLensVisible` for non-admin/sovereign
 * viewers — Ctrl+K search must not be a bypass around the sidebar's
 * `getExtensionsByCategory` hiding the same lenses. Defaults to `'user'`
 * (least-privileged — fails closed) rather than `'engineering'`'s
 * permissive default, since an omitted role has no safe permissive
 * reading the way an omitted expertise level does.
 */
export function getCommandPaletteLenses(
  viewerExpertise: 'newcomer' | 'standard' | 'detailed' | 'engineering' = 'engineering',
  userRole: string = 'user',
): LensEntry[] {
  return LENS_REGISTRY
    .filter((l) => l.showInCommandPalette && meetsExpertiseGate(l, viewerExpertise) && isLensVisible(l.id, userRole))
    .sort((a, b) => a.order - b.order);
}

/** All lens IDs — used for build-time route validation. */
export function getAllLensIds(): string[] {
  return LENS_REGISTRY.map((l) => l.id);
}

/** Lookup a lens by id. */
export function getLensById(id: string): LensEntry | undefined {
  return LENS_REGISTRY.find((l) => l.id === id);
}

/** Lenses grouped by category, ordered. */
export function getLensesByCategory(): Record<LensCategory, LensEntry[]> {
  const grouped = {} as Record<LensCategory, LensEntry[]>;
  for (const cat of Object.keys(LENS_CATEGORIES) as LensCategory[]) {
    grouped[cat] = LENS_REGISTRY.filter((l) => l.category === cat).sort(
      (a, b) => a.order - b.order
    );
  }
  return grouped;
}

// ── Sovereign visibility & sidebar category grouping ──────────

/**
 * Lens IDs restricted to admin/sovereign roles. Mirrors the `Sovereign`
 * sidebar category below and the backend's own `requireRole("admin",
 * "sovereign")` gates on the routes these two lenses call
 * (`/api/quality/thresholds`, `/api/loaf/status`, `/api/dtus/shadow/pending`,
 * plus the rest of admin/command-center's already-safe user-scoped or
 * shared routes) — the frontend hide is defense-in-depth, not the
 * security boundary; the backend `requireRole` middleware is.
 */
export const SOVEREIGN_LENSES = ['admin', 'command-center'] as const;

/** Set for fast lookup. */
const SOVEREIGN_LENS_SET = new Set<string>(SOVEREIGN_LENSES);

/**
 * Sidebar category grouping for the "All Lenses" browsable view.
 * Maps human-readable category labels to arrays of lens IDs.
 * This is a flattened presentation-layer grouping, distinct from the
 * data-model `LensCategory` used by LENS_REGISTRY entries.
 */
export const SIDEBAR_CATEGORIES: Record<string, string[]> = {
  Knowledge: [
    'research',
    'hypothesis',
    'reasoning',
    'metacognition',
    'graph',
    'education',
    'science',
    'grounding',
    'commonsense',
    'inference',
    'metalearning',
    'reflection',
    'meta',
    'history',
    'linguistics',
    'philosophy',
    'astronomy',
    'atlas',
    'space',
    'robotics',
    'geology',
    'answers',
    'srs',
    'temporal',
  ],
  Creative: [
    'art',
    'music',
    'creative',
    'studio',
    'whiteboard',
    'game',
    'sim',
    'voice',
    'podcast',
    'animation',
    'artistry',
    'creative-writing',
    'film-studios',
    'game-design',
    'photography',
    'poetry',
    'ar',
    'fractal',
    'genesis',
  ],
  Lifestyle: [
    'food',
    'fitness',
    'healthcare',
    'realestate',
    'travel',
    'daily',
    'calendar',
    'household',
    'insurance',
    'fashion',
    'cooking',
    'home-improvement',
    'parenting',
    'pets',
    'sports',
    'diy',
    'mental-health',
    'eco',
  ],
  Professional: [
    'finance',
    'legal',
    'law',
    'code',
    'database',
    'accounting',
    'billing',
    'logistics',
    'manufacturing',
    'retail',
    'hr',
    'consulting',
    'marketing',
    'projects',
    'engineering',
    'supplychain',
  ],
  'Industry & Trades': [
    'trades',
    'construction',
    'carpentry',
    'electrical',
    'plumbing',
    'hvac',
    'welding',
    'masonry',
    'landscaping',
    'automotive',
    'energy',
    'mining',
    'forestry',
    'materials',
    'ocean',
    'desert',
    'telecommunications',
    'urban-planning',
    'agriculture',
  ],
  'Public & Safety': [
    'government',
    'defense',
    'law-enforcement',
    'emergency-services',
    'veterinary',
    'pharmacy',
    'aviation',
    'environment',
    'nonprofit',
    'events',
    'security',
    'services',
  ],
  Social: [
    'feed',
    'forum',
    'marketplace',
    'collab',
    'vote',
    'global',
    'alliance',
    'debate',
    'mentorship',
    'disputes',
    'privacy',
    'world',
  ],
  'AI & Cognition': [
    'ml',
    'agents',
    'affect',
    'attention',
    'experience',
    'transfer',
    'bio',
    'chem',
    'physics',
    'math',
    'quantum',
    'neuro',
  ],
  Tools: [
    'export',
    'import',
    'fork',
    'analytics',
    'custom',
    'ingest',
    'wallet',
    'bridge',
    'all',
    'app-maker',
    'integrations',
    'repos',
    'schema',
    'debug',
  ],
  System: [
    'chat',
    'entity',
    'council',
    'organ',
    'tick',
    'timeline',
    'queue',
    'resonance',
    'docs',
    'paper',
    'platform',
    'offline',
    'lab',
    'legacy',
    'crypto',
    'invariant',
    'suffering',
    'cri',
    'market',
    'questmarket',
    'ethics',
    'audit',
    'lock',
    'root',
  ],
  Sovereign: ['admin', 'command-center'],
};

/**
 * Returns sidebar categories visible to the given user role.
 * All categories visible to all authenticated users.
 */
export function getVisibleSidebarCategories(_userRole: string): Record<string, string[]> {
  return { ...SIDEBAR_CATEGORIES };
}

/**
 * Determines which sidebar category a lens ID belongs to.
 * Returns 'Other' if the lens isn't in any explicit category.
 */
export function getSidebarCategory(lensId: string): string {
  for (const [category, lenses] of Object.entries(SIDEBAR_CATEGORIES)) {
    if (lenses.includes(lensId)) return category;
  }
  return 'Other';
}

/**
 * Checks if a lens is visible to the given user role.
 * Every lens is visible to all authenticated users EXCEPT the sovereign
 * lenses (`SOVEREIGN_LENSES` — currently `admin` + `command-center`),
 * which require `role === 'admin' || role === 'sovereign'`. An
 * unrecognized/missing role is treated as the least-privileged case
 * (fails closed on sovereign lenses, not open).
 */
export function isLensVisible(lensId: string, userRole: string): boolean {
  if (!SOVEREIGN_LENS_SET.has(lensId)) return true;
  return userRole === 'admin' || userRole === 'sovereign';
}

// ── Convenience aliases ─────────────────────────────────────────

/**
 * Lightweight config shape for consumers that only need id/label/category.
 * Compatible with the full LensEntry but smaller surface area.
 */
export interface LensConfig {
  id: string;
  label: string;
  category: string;
  icon?: string;
  sovereignOnly?: boolean;
}

/**
 * Alias for SIDEBAR_CATEGORIES — used by components that reference the
 * "LENS_CATEGORIES" constant name directly.
 */
export { SIDEBAR_CATEGORIES as LENS_CATEGORIES_MAP };

/**
 * Alias for getSidebarCategory — determines which sidebar category a lens belongs to.
 */
export function getLensCategory(lensId: string): string {
  return getSidebarCategory(lensId);
}

/**
 * Alias for getVisibleSidebarCategories — returns categories visible to the role.
 */
export function getVisibleCategories(userRole: string): Record<string, string[]> {
  return getVisibleSidebarCategories(userRole);
}

/**
 * Converts a LensEntry to the lightweight LensConfig shape.
 */
export function toLensConfig(entry: LensEntry): LensConfig {
  return {
    id: entry.id,
    label: entry.name,
    category: getSidebarCategory(entry.id),
    sovereignOnly: SOVEREIGN_LENS_SET.has(entry.id),
  };
}

/**
 * Returns extension lenses grouped by sidebar category for display.
 * Filters by user role via `isLensVisible` (hides sovereign lenses —
 * `admin`/`command-center` — for non-admin/sovereign users). World Lens
 * Phase 5 (Sanctum tier) additionally filters by `viewerExpertise` via
 * `meetsExpertiseGate` — kept as a separate filter since it gates a
 * different axis (developer/world-builder tooling by expertise level,
 * not admin-only data by role) and callers may want one without the
 * other. Defaults to `'engineering'` (the most permissive expertise
 * level) so omitting the argument reproduces prior expertise-gating
 * behavior for any caller that doesn't pass it; `userRole` has no
 * equivalent permissive default — callers MUST pass the real role, or
 * sovereign lenses stay hidden (fail closed).
 * Each category entry contains resolved LensEntry objects.
 */
export function getExtensionsByCategory(
  userRole: string = 'user',
  viewerExpertise: 'newcomer' | 'standard' | 'detailed' | 'engineering' = 'engineering',
): { category: string; color: string; lenses: LensEntry[] }[] {
  const extensions = getExtensionLenses();
  const visibleCategories = getVisibleSidebarCategories(userRole);

  const result: { category: string; color: string; lenses: LensEntry[] }[] = [];
  const categorized = new Set<string>();

  const categoryColors: Record<string, string> = {
    Knowledge: 'text-neon-cyan',
    Creative: 'text-neon-pink',
    Lifestyle: 'text-neon-green',
    Professional: 'text-neon-blue',
    'Industry & Trades': 'text-amber-400',
    'Public & Safety': 'text-red-300',
    Social: 'text-neon-purple',
    'AI & Cognition': 'text-yellow-400',
    Tools: 'text-emerald-400',
    System: 'text-gray-400',
    Sovereign: 'text-red-400',
    Other: 'text-orange-400',
  };

  for (const [category, lensIds] of Object.entries(visibleCategories)) {
    const idSet = new Set(lensIds);
    const lenses = extensions.filter((l) => {
      if (idSet.has(l.id) && isLensVisible(l.id, userRole) && meetsExpertiseGate(l, viewerExpertise)) {
        categorized.add(l.id);
        return true;
      }
      return false;
    });
    if (lenses.length > 0) {
      result.push({ category, color: categoryColors[category] || 'text-gray-400', lenses });
    }
  }

  // Collect uncategorized extensions into "Other"
  const uncategorized = extensions.filter(
    (l) => !categorized.has(l.id) && isLensVisible(l.id, userRole) && meetsExpertiseGate(l, viewerExpertise)
  );
  if (uncategorized.length > 0) {
    result.push({ category: 'Other', color: categoryColors['Other'], lenses: uncategorized });
  }

  return result;
}

// ── Sub-Lens Hierarchy ─────────────────────────────────────────
//
// Mirror of the server-side hierarchical registry (see
// server/lib/sub-lens-registry.js). These helpers proxy to the
// /api/sub-lens/* endpoints and are safe to import in client code.

/** A node in the sub-lens tree as returned by /api/sub-lens/tree. */
export interface SubLensTreeNode {
  id: string;
  description?: string;
  children: SubLensTreeNode[];
}

/**
 * Fetches the full sub-lens hierarchy tree from the backend.
 * Returns `[]` on network errors so callers can render gracefully.
 */
export async function getSubLensTree(): Promise<SubLensTreeNode[]> {
  try {
    const r = await fetch('/api/sub-lens/tree');
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data?.tree) ? (data.tree as SubLensTreeNode[]) : [];
  } catch {
    return [];
  }
}

/**
 * Fetches the children of a given lens id from /api/sub-lens/:lensId/children.
 * Returns `[]` on failure.
 */
export async function getSubLensChildren(lensId: string): Promise<string[]> {
  if (!lensId) return [];
  try {
    const r = await fetch(`/api/sub-lens/${encodeURIComponent(lensId)}/children`);
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data?.children) ? (data.children as string[]) : [];
  } catch {
    return [];
  }
}
