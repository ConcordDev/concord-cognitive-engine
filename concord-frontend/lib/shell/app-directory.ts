import { useMemo } from 'react';
import { useHUDContext } from '@/components/world/concordia-hud/HUDContextProvider';
import { LENS_REGISTRY, isLensVisible, meetsExpertiseGate, type LensEntry } from '@/lib/lens-registry';
import { scoreEntry, WEAK_MATCH } from '@/lib/palette-search';
import { PLATFORM_PAGES, SEPARATE_PAGES, SHELF, homeLens, parentApp, type ShelfApp } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';

/** One app on the shelf, carrying the look and address of the page it opens on. */
export interface AppEntry extends LensEntry {
  shelf?: ShelfApp;
  /** Set when this points at one page inside the app, by that page's name ("Pharmacy"). */
  page?: string;
}

export interface AppDirectory extends ReadonlyArray<AppEntry> {
  /** Every page this person may open, by id: older pages and account pages included. */
  pages: ReadonlyMap<string, LensEntry>;
}

/** Pass only the pages this person may open. */
export function buildAppDirectory(allowed: readonly LensEntry[]): AppDirectory {
  const pages = new Map(allowed.map((lens) => [lens.id, lens]));
  const apps = SHELF.flatMap((shelf): AppEntry[] => {
    const lens = pages.get(homeLens(shelf));
    return lens ? [{ ...lens, id: shelf.id, name: shelf.name, shelf }] : [];
  });
  return Object.assign(apps, { pages });
}

export function useAppDirectory(): AppDirectory {
  const role = useUIStore((s) => s.userRole);
  const level = useHUDContext((s) => s.expertiseLevel);
  return useMemo(() => buildAppDirectory(LENS_REGISTRY.filter((lens) =>
    isLensVisible(lens.id, role) && meetsExpertiseGate(lens, level)
  )), [role, level]);
}

/**
 * The app a page belongs to, still pointing at that page. Someone who pinned
 * or last used Pharmacy sees Healthcare and lands back on Pharmacy.
 */
export function resolveApp(id: string, apps: AppDirectory): AppEntry | undefined {
  const own = apps.find((app) => app.id === id);
  if (own) return own;
  const app = apps.find((a) => a.id === parentApp(id)?.id);
  const page = apps.pages.get(id);
  return app && page && { ...app, path: page.path, page: page.name };
}

/** Each app once, in the order given; the first page named for an app wins. */
export function resolveApps(ids: readonly string[], apps: AppDirectory): AppEntry[] {
  const out = new Map<string, AppEntry>();
  for (const id of ids) {
    const app = resolveApp(id, apps);
    if (app && !out.has(app.id)) out.set(app.id, app);
  }
  return [...out.values()];
}

/** The older pages kept inside an app that this person may open, each followed by its own sub-pages. */
export function pagesInside(app: AppEntry, apps: AppDirectory): LensEntry[] {
  const separate = (SEPARATE_PAGES[app.id] ?? []).map((page) => ({ ...app, ...page, keywords: [] }));
  const older = (app.shelf?.folds ?? []).flatMap((id) => {
    const under = [...apps.pages.values()].filter((page) => page.path.startsWith(`/lenses/${id}/`));
    return [...(apps.pages.get(id) ? [apps.pages.get(id)!] : []), ...under];
  });
  return [...older, ...separate];
}

export function appName(app: { name: string }) {
  return app.name;
}

/**
 * Search over the 83 apps, everything inside them, and the account pages.
 * An app appears once. When something inside it is the better match, the
 * result opens that page and says which one.
 */
export function scoreApps(apps: AppDirectory, query: string): { app: AppEntry; score: number }[] {
  if (!query.trim()) return [];
  const hits: { app: AppEntry; score: number; order: number }[] = [];
  for (const app of apps) {
    const own = apps.pages.get(homeLens(app.shelf!))!;
    const names = [app.name, app.shelf?.nickname, app.shelf?.inside ? undefined : own.name].filter((n): n is string => !!n);
    const scores = names.map((name) => scoreEntry({ ...own, name }, query)).filter((s) => s !== -1);
    let best: { app: AppEntry; score: number } | undefined = scores.length ? { app, score: Math.min(...scores) } : undefined;
    for (const page of pagesInside(app, apps)) {
      const score = scoreEntry(page, query);
      if (score !== -1 && (!best || score < best.score)) best = { app: { ...app, path: page.path, page: page.name }, score };
    }
    if (best) hits.push({ ...best, order: app.shelf!.n });
  }
  PLATFORM_PAGES.forEach((id, i) => {
    const page = apps.pages.get(id);
    const score = page ? scoreEntry(page, query) : -1;
    if (page && score !== -1) hits.push({ app: page, score, order: 1000 + i });
  });
  return hits.sort((a, b) => a.score - b.score || a.order - b.order);
}

/** Best first. Guesses are listed only when nothing matched on real words. */
export function searchApps(apps: AppDirectory, query: string): AppEntry[] {
  const hits = scoreApps(apps, query);
  const strong = hits.filter(({ score }) => score < WEAK_MATCH);
  return (strong.length ? strong : hits).map(({ app }) => app);
}
