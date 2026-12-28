/**
 * The shelf: every Concord app, once. This file is the source of truth.
 *
 * Home, the app menu, search, categories and the table in docs/SHELF_LIST.md
 * all read from here, so an app is added, renamed or moved in this one place.
 * After an edit run `node scripts/generate-shelf-doc.mjs`; CI checks both the
 * document and that every lens page has exactly one home (tests/shelf.test.ts).
 *
 * No icons or components here: this stays plain data so scripts and the
 * server can read it.
 */

export type ShelfCategory =
  | 'everyday' | 'health' | 'connect' | 'create' | 'learn'
  | 'build' | 'work' | 'public' | 'money' | 'play';

export const SHELF_CATEGORIES: Record<ShelfCategory, string> = {
  everyday: 'Everyday',
  health: 'Health',
  connect: 'Talk and meet',
  create: 'Create',
  learn: 'Learn and explore',
  build: 'Build and analyse',
  work: 'Work',
  public: 'Public service',
  money: 'Money',
  play: 'Play',
};

export interface ShelfApp {
  /** Place in the owner's list. */
  n: number;
  /** Stable id. The app's own lens page, unless `inside` is set. */
  id: string;
  name: string;
  /** The redesign's own name, such as The Stall. */
  nickname?: string;
  category: ShelfCategory;
  /** Set while the app has no page of its own yet: the lens it opens in today. */
  inside?: string;
  /** Older lens pages that belong to this app. Their addresses keep working. */
  folds: readonly string[];
}

export const SHELF: readonly ShelfApp[] = [
  { n: 1, id: 'healthcare', name: 'Healthcare', category: 'health', folds: ['pharmacy', 'veterinary'] },
  { n: 2, id: 'mental-health', name: 'Mind', category: 'health', folds: ['meditation', 'mind', 'wellness'] },
  { n: 3, id: 'legal', name: 'Legal', nickname: 'Chambers', category: 'work', folds: ['disputes', 'ethics', 'law', 'tools'] },
  { n: 4, id: 'hr', name: 'HR', nickname: 'The Punch Clock', category: 'work', folds: ['organ', 'strategic-adds'] },
  { n: 5, id: 'creative-writing', name: 'Writing', category: 'create', folds: ['literary', 'poetry'] },
  { n: 6, id: 'trades', name: 'Trades', category: 'work', folds: ['carpentry', 'construction', 'electrical', 'hvac', 'landscaping', 'masonry', 'plumbing', 'welding'] },
  { n: 7, id: 'projects', name: 'Projects', category: 'work', folds: ['consulting', 'services', 'suffering'] },
  { n: 8, id: 'manufacturing', name: 'Operations', category: 'work', folds: ['logistics', 'supplychain'] },
  { n: 9, id: 'research', name: 'Research', category: 'learn', folds: ['commonsense', 'debate', 'grounding', 'inference', 'paper', 'philosophy', 'reasoning'] },
  { n: 10, id: 'lab', name: 'Lab', category: 'learn', folds: ['bio', 'chem', 'frontier', 'materials', 'math', 'neuro', 'physics', 'quantum', 'science'] },
  { n: 11, id: 'calendar', name: 'Calendar', category: 'everyday', folds: ['timeline'] },
  { n: 12, id: 'message', name: 'Messages', category: 'connect', folds: ['anon', 'mail'] },
  { n: 13, id: 'social', name: 'Social', category: 'connect', folds: ['answers', 'artistry', 'feed', 'forum', 'thread'] },
  { n: 14, id: 'household', name: 'Home', category: 'everyday', folds: ['diy', 'energy', 'home-improvement', 'maker', 'parenting', 'pets'] },
  { n: 15, id: 'food', name: 'Food', category: 'everyday', folds: ['cooking'] },
  { n: 16, id: 'environment', name: 'Earth', category: 'learn', folds: ['desert', 'forestry', 'geology', 'ocean'] },
  { n: 17, id: 'carbon', name: 'Carbon', category: 'work', folds: [] },
  { n: 18, id: 'mining', name: 'Mine', category: 'work', folds: [] },
  { n: 19, id: 'astronomy', name: 'Sky', category: 'learn', folds: ['space'] },
  { n: 20, id: 'engineering', name: 'Engineering', category: 'build', folds: ['robotics'] },
  { n: 21, id: 'linguistics', name: 'Language', category: 'learn', folds: ['srs', 'translation'] },
  { n: 22, id: 'council', name: 'Council', category: 'connect', folds: ['alliance', 'vote'] },
  { n: 23, id: 'analytics', name: 'Analytics', category: 'build', folds: ['global', 'hypothesis', 'ml', 'temporal'] },
  { n: 24, id: 'restaurant', name: 'Restaurant', nickname: 'The Pass', category: 'work', folds: [] },
  { n: 25, id: 'productivity', name: 'Productivity', category: 'everyday', folds: ['attention', 'goals'] },
  { n: 26, id: 'docs', name: 'Docs', category: 'work', folds: ['collab'] },
  { n: 27, id: 'daily', name: 'Daily', category: 'everyday', folds: ['cognitive-replay', 'reflection', 'self'] },
  { n: 28, id: 'fitness', name: 'Fitness', nickname: 'The Platform', category: 'health', folds: [] },
  { n: 29, id: 'travel', name: 'Travel', nickname: 'The Steamer Trunk', category: 'everyday', folds: [] },
  { n: 30, id: 'atlas', name: 'Atlas', category: 'everyday', folds: [] },
  { n: 31, id: 'whiteboard', name: 'Whiteboard', category: 'create', folds: [] },
  { n: 32, id: 'sports', name: 'Sports', category: 'play', folds: [] },
  { n: 33, id: 'fashion', name: 'Fashion', category: 'everyday', folds: [] },
  { n: 34, id: 'agents', name: 'Agents', category: 'connect', folds: ['bot-builder', 'personas'] },
  { n: 35, id: 'game-design', name: 'Game Design', category: 'create', folds: [] },
  { n: 36, id: 'cognition', name: 'Mind of Concord', category: 'learn', folds: ['affect', 'cri', 'dreams', 'genesis', 'metacognition', 'metalearning', 'resonance', 'root', 'understanding'] },
  { n: 37, id: 'chat', name: 'Chat', nickname: 'The Notebook', category: 'connect', folds: ['expert-mode'] },
  { n: 38, id: 'photos', name: 'Darkroom', category: 'create', folds: ['gallery', 'photography'] },
  { n: 39, id: 'code', name: 'Code', nickname: 'Proof', category: 'build', folds: ['code-quality', 'dx-platform', 'fork', 'legacy', 'repos'] },
  { n: 40, id: 'education', name: 'Education', nickname: 'The Reading Room', category: 'learn', folds: ['classroom', 'mentorship'] },
  { n: 41, id: 'graph', name: 'Graph', nickname: 'The Star Chart', category: 'learn', folds: ['entity'] },
  { n: 42, id: 'film-studios', name: 'Film Studios', nickname: 'The Production Office', category: 'create', folds: ['creative'] },
  { n: 43, id: 'art', name: 'Art', nickname: 'The Atelier', category: 'create', folds: ['fractal'] },
  { n: 44, id: 'events', name: 'Events', nickname: 'The Box Office', category: 'connect', folds: [] },
  { n: 45, id: 'voice', name: 'Voice', category: 'connect', folds: [] },
  { n: 46, id: 'creator', name: 'Creator', category: 'create', folds: [] },
  { n: 47, id: 'marketing', name: 'Marketing', category: 'work', folds: [] },
  { n: 48, id: 'automotive', name: 'Automotive', category: 'everyday', folds: [] },
  { n: 49, id: 'app-maker', name: 'App Maker', category: 'build', folds: ['custom', 'forge'] },
  { n: 50, id: 'database', name: 'Database', category: 'build', folds: ['schema'] },
  { n: 51, id: 'security', name: 'Security', category: 'build', folds: ['sentinel'] },
  { n: 52, id: 'government', name: 'Government', category: 'public', folds: ['urban-planning'] },
  { n: 53, id: 'nonprofit', name: 'Nonprofit', category: 'work', folds: [] },
  { n: 54, id: 'agriculture', name: 'Agriculture', category: 'work', folds: [] },
  { n: 55, id: 'aviation', name: 'Aviation', category: 'public', folds: [] },
  { n: 56, id: 'law-enforcement', name: 'Public Safety', category: 'public', folds: ['emergency-services'] },
  { n: 57, id: 'defense', name: 'Defense', category: 'public', folds: [] },
  { n: 58, id: 'eco', name: 'Eco', category: 'everyday', folds: [] },
  { n: 59, id: 'sim', name: 'Sim', category: 'build', folds: ['worldmodel'] },
  { n: 60, id: 'experience', name: 'Experience', category: 'build', folds: [] },
  { n: 61, id: 'history', name: 'History', category: 'learn', folds: [] },
  { n: 62, id: 'ar', name: 'AR', category: 'create', folds: [] },
  { n: 63, id: 'observe', name: 'Observe', category: 'build', folds: [] },
  { n: 64, id: 'board', name: 'Board', nickname: 'The Cork Wall', category: 'create', folds: [] },
  { n: 65, id: 'music', name: 'Music', nickname: 'Liner Notes', category: 'create', folds: [] },
  { n: 66, id: 'news', name: 'News', nickname: 'The Situation Room', category: 'learn', folds: [] },
  { n: 67, id: 'podcast', name: 'Podcast', nickname: 'The Transcript Page', category: 'create', folds: [] },
  { n: 68, id: 'retail', name: 'Retail', nickname: 'The Stall', category: 'work', folds: ['local-business'] },
  { n: 69, id: 'studio', name: 'Studio', nickname: 'The Booth', category: 'create', folds: [] },
  { n: 70, id: 'animation', name: 'Animation', nickname: 'The Light Table', category: 'create', folds: [] },
  { n: 71, id: 'dtus', name: 'DTUs', nickname: 'The Binder', category: 'learn', folds: [] },
  { n: 72, id: 'conkay', name: 'ConKay', category: 'build', folds: [] },
  { n: 73, id: 'world', name: 'Concordia', category: 'play', folds: ['achievements', 'black-market', 'careers', 'civic-bonds', 'codex', 'concord-link-frontier', 'courtship', 'crafting', 'creatures', 'crisis-ops', 'deities', 'detective', 'expedition-journal', 'fishing', 'forecast', 'foundry', 'game', 'garage', 'ghost-tracker', 'goddess', 'housing', 'kingdoms', 'lfg', 'move-builder', 'narrative-walk', 'questmarket', 'quests', 'sandbox', 'society', 'spectate', 'sub-worlds', 'tournaments', 'training-room', 'world-creator'] },
  { n: 74, id: 'finance', name: 'Finance', category: 'money', folds: ['billing', 'markets', 'staking', 'wallet'] },
  { n: 75, id: 'accounting', name: 'Accounting', category: 'money', folds: ['ledger'] },
  { n: 76, id: 'insurance', name: 'Insurance', category: 'money', folds: ['death-insurance', 'inheritance'] },
  { n: 77, id: 'realestate', name: 'Real estate', category: 'money', folds: [] },
  { n: 78, id: 'market', name: 'Auction House', category: 'money', folds: ['auction'] },
  { n: 79, id: 'marketplace', name: 'Marketplace', category: 'money', folds: ['sponsorship'] },
  { n: 80, id: 'crypto', name: 'Crypto', category: 'money', folds: [] },
  { n: 81, id: 'bounties', name: 'Bounties', category: 'money', folds: [] },
  { n: 82, id: 'vault', name: 'Vault', category: 'learn', folds: [] },
  { n: 83, id: 'telecommunications', name: 'Telecom', category: 'public', folds: [] },
];

/** Account and data pages. Reached from the account menu, never listed as apps. */
export const PLATFORM_PAGES: readonly string[] = [
  'admin', 'all', 'announcements', 'audit', 'byo-keys', 'event-timeline', 'export', 'federation', 'import', 'ingest', 'integrations', 'offline', 'ops', 'plugins', 'privacy', 'saved', 'sessions', 'settings', 'sync', 'transfer',
];

/** Screens that belong to an app but live at an address of their own. */
export const SEPARATE_PAGES: Readonly<Record<string, readonly { path: string; name: string; description: string }[]>> = {
  research: [
    { path: '/research', name: 'Research Jobs', description: 'Set a long search running and follow it' },
    { path: '/cri', name: 'CRI Dashboard', description: 'Research institutes, their members, programs and summits' },
  ],
  council: [{ path: '/council', name: 'Council Console', description: 'Five voices weigh each decision' }],
  agents: [{ path: '/agents', name: 'Agent Monitor', description: 'Watch, pause and stop running agents' }],
};

/** Screens for whoever runs the site. Never listed as apps. */
export const OPERATOR_PAGES: readonly string[] = [
  'bridge', 'command-center', 'debug', 'invariant', 'lattice', 'lock', 'mesh', 'meta', 'model-editor-walk', 'ops-telemetry', 'platform', 'psyops', 'queue', 'repair-telemetry', 'system', 'tick', 'ux-suite', 'world-observatory',
];

const BY_ID = new Map(SHELF.map((app) => [app.id, app]));
const BY_LENS = new Map<string, ShelfApp>();
for (const app of SHELF) {
  if (!app.inside) BY_LENS.set(app.id, app);
  for (const lens of app.folds) BY_LENS.set(lens, app);
}

export function getShelfApp(id: string): ShelfApp | undefined {
  return BY_ID.get(id);
}

/** The app a lens page belongs to; undefined for platform and operator pages. */
export function parentApp(lensId: string): ShelfApp | undefined {
  return BY_LENS.get(lensId);
}

/** The lens page an app opens on today. */
export function homeLens(app: ShelfApp): string {
  return app.inside ?? app.id;
}

export function shelfHref(app: ShelfApp): string {
  return `/lenses/${homeLens(app)}`;
}
