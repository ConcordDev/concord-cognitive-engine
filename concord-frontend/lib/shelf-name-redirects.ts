/**
 * Permanent aliases from a shelf app's name to its home lens.
 *
 * People type the name they see: `/lenses/writing`, `/lenses/home`,
 * `/lenses/mind-of-concord`. Those aren't lens ids (Writing lives at
 * `/lenses/creative-writing`, Home at `/lenses/household`), so 15 shelf apps
 * gave "Page not found" for their own name. A 308 sends them to the lens.
 *
 * Built from lib/shell/shelf.ts, which is plain data, so middleware can
 * import it without the icon registry.
 */
import { SHELF, type ShelfApp } from './shell/shelf';

export interface ShelfNameRedirect {
  source: string;
  destination: string;
}

/** URL slug for an app name: "Mind of Concord" → "mind-of-concord". */
export function shelfNameSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Name slugs that aren't already a lens id or a folded lens, each sent to
 * the app's own page (or the lens it opens in today).
 */
export function redirectsForShelfNames(shelf: readonly ShelfApp[]): ShelfNameRedirect[] {
  const taken = new Set<string>();
  for (const app of shelf) {
    taken.add(app.id);
    if (app.inside) taken.add(app.inside);
    for (const f of app.folds) taken.add(f);
  }
  const out: ShelfNameRedirect[] = [];
  const seen = new Set<string>();
  for (const app of shelf) {
    const slug = shelfNameSlug(app.name);
    if (!slug || taken.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ source: `/lenses/${slug}`, destination: `/lenses/${app.inside ?? app.id}` });
  }
  return out;
}

export const SHELF_NAME_REDIRECT_MAP: Record<string, string> = Object.fromEntries(
  redirectsForShelfNames(SHELF).map((r) => [r.source, r.destination]),
);
