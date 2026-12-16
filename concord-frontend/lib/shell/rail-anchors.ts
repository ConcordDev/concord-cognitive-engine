/**
 * The rail's six anchors (Crystal Lattice, docs/FRONT_DOOR_HARNESS_CONKAY_PLAN.md §2a).
 *
 * Presentation only. Every lens tile points at a real lens page; the other
 * ~250 lenses stay reachable through "Browse all" (the Hub) and ⌘K. Each tile
 * carries its lens's own identity colour, so the chrome previews the product
 * it opens. Colours are plain hex so they survive the Tailwind purge.
 */

import {
  BookOpen, Boxes, Briefcase, Calculator, CalendarDays, Code2, Compass, FileText, Globe2, Hammer,
  HeartPulse, Home, Image as ImageIcon, Library, LineChart, Mail, MessageSquare, Mic, Music,
  Network, Palette, PenLine, PencilRuler, Scale, ShoppingBag, Sparkles, Wallet, type LucideIcon,
} from 'lucide-react';

export interface RailTile {
  /** Real lens id (app/lenses/<id>) or a top-level route id. */
  id: string;
  name: string;
  href: string;
  icon: LucideIcon;
  /** The lens's own accent, as hex. */
  color: string;
  /** One short line: what you do there. */
  blurb: string;
}

export interface RailAnchor {
  id: 'home' | 'chat' | 'create' | 'build' | 'work' | 'library';
  label: string;
  icon: LucideIcon;
  /** A direct link (Home, Chat) — or a flyout of tiles. */
  href?: string;
  tiles?: RailTile[];
  /** Matches the paths this anchor owns, for the active state. */
  match: (pathname: string) => boolean;
}

const lens = (id: string) => `/lenses/${id}`;
const under = (ids: string[]) => (p: string) => ids.some((id) => p === lens(id) || p.startsWith(`${lens(id)}/`));

const CREATE: RailTile[] = [
  { id: 'music', name: 'Music', href: lens('music'), icon: Music, color: '#f472b6', blurb: 'Listen, release, follow artists' },
  { id: 'studio', name: 'Studio', href: lens('studio'), icon: Mic, color: '#fb923c', blurb: 'Record and arrange tracks' },
  { id: 'art', name: 'Art', href: lens('art'), icon: Palette, color: '#c084fc', blurb: 'Paint, draw and exhibit' },
  { id: 'photography', name: 'Photography', href: lens('photography'), icon: ImageIcon, color: '#fbbf24', blurb: 'Rolls, frames and EXIF' },
  { id: 'paper', name: 'Paper', href: lens('paper'), icon: FileText, color: '#e7e5e4', blurb: 'Write long-form documents' },
  { id: 'creative-writing', name: 'Writing', href: lens('creative-writing'), icon: PenLine, color: '#fda4af', blurb: 'Stories, drafts and worlds' },
  { id: 'poetry', name: 'Poetry', href: lens('poetry'), icon: BookOpen, color: '#a5b4fc', blurb: 'Poems, forms and readings' },
  { id: 'podcast', name: 'Podcast', href: lens('podcast'), icon: Mic, color: '#34d399', blurb: 'Shows and episodes' },
];

const BUILD: RailTile[] = [
  { id: 'conkay', name: 'ConKay', href: lens('conkay'), icon: Sparkles, color: '#38bdf8', blurb: 'Describe it; it designs and checks it' },
  { id: 'code', name: 'Code', href: lens('code'), icon: Code2, color: '#4ade80', blurb: 'Editor, terminal and repos' },
  { id: 'engineering', name: 'Engineering', href: lens('engineering'), icon: PencilRuler, color: '#94a3b8', blurb: 'Loads, beams and materials' },
  { id: 'world', name: 'World', href: lens('world'), icon: Globe2, color: '#22d3ee', blurb: 'The 3D world of Concordia' },
  { id: 'whiteboard', name: 'Whiteboard', href: lens('whiteboard'), icon: Boxes, color: '#facc15', blurb: 'Sketch and plan together' },
  { id: 'board', name: 'Board', href: lens('board'), icon: Hammer, color: '#f97316', blurb: 'Tasks and boards' },
];

const WORK: RailTile[] = [
  { id: 'finance', name: 'Finance', href: lens('finance'), icon: Wallet, color: '#10b981', blurb: 'Money, markets and wallet' },
  { id: 'accounting', name: 'Accounting', href: lens('accounting'), icon: Calculator, color: '#2dd4bf', blurb: 'Ledgers, invoices and reports' },
  { id: 'projects', name: 'Projects', href: lens('projects'), icon: Briefcase, color: '#60a5fa', blurb: 'Plans, owners and deadlines' },
  { id: 'calendar', name: 'Calendar', href: lens('calendar'), icon: CalendarDays, color: '#f87171', blurb: 'Your schedule' },
  { id: 'mail', name: 'Mail', href: lens('mail'), icon: Mail, color: '#93c5fd', blurb: 'Your inbox' },
  { id: 'healthcare', name: 'Healthcare', href: lens('healthcare'), icon: HeartPulse, color: '#fb7185', blurb: 'Patients, records and visits' },
  { id: 'legal', name: 'Legal', href: lens('legal'), icon: Scale, color: '#d6d3d1', blurb: 'Matters, contracts and filings' },
  { id: 'marketplace', name: 'Marketplace', href: lens('marketplace'), icon: ShoppingBag, color: '#fcd34d', blurb: 'Buy and sell work' },
  { id: 'analytics', name: 'Analytics', href: lens('analytics'), icon: LineChart, color: '#818cf8', blurb: 'Charts and forecasts' },
];

const LIBRARY: RailTile[] = [
  { id: 'dtus', name: 'My library', href: lens('dtus'), icon: Library, color: '#a78bfa', blurb: 'Everything you saved' },
  { id: 'global', name: 'Global library', href: '/global', icon: Globe2, color: '#67e8f9', blurb: "What others have shared" },
  { id: 'graph', name: 'Graph', href: lens('graph'), icon: Network, color: '#c4b5fd', blurb: 'How your knowledge connects' },
  { id: 'research', name: 'Research', href: lens('research'), icon: Compass, color: '#5eead4', blurb: 'Sources and findings' },
];

export const RAIL_ANCHORS: RailAnchor[] = [
  { id: 'home', label: 'Home', icon: Home, href: '/', match: (p) => p === '/' || p === '/dashboard' },
  { id: 'chat', label: 'Chat', icon: MessageSquare, href: lens('chat'), match: under(['chat']) },
  { id: 'create', label: 'Create', icon: Palette, tiles: CREATE, match: under(CREATE.map((t) => t.id)) },
  { id: 'build', label: 'Build', icon: Hammer, tiles: BUILD, match: under(BUILD.map((t) => t.id)) },
  { id: 'work', label: 'Work', icon: Briefcase, tiles: WORK, match: under(WORK.map((t) => t.id)) },
  {
    id: 'library', label: 'Library', icon: Library, tiles: LIBRARY,
    match: (p) => p === '/global' || under(LIBRARY.filter((t) => t.id !== 'global').map((t) => t.id))(p),
  },
];

/** The anchor that owns a path, if any. */
export function activeAnchor(pathname: string): RailAnchor['id'] | null {
  return RAIL_ANCHORS.find((a) => a.match(pathname))?.id ?? null;
}
