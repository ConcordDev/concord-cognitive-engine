import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { DESTINATIONS } from '@/lib/destinations';
import { SHELF, SHELF_CATEGORIES, PLATFORM_PAGES, OPERATOR_PAGES, getShelfApp, homeLens, parentApp } from '@/lib/shell/shelf';

const pages = readdirSync(join(process.cwd(), 'app/lenses'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('['))
  .map((d) => d.name);
const repeats = (ids: readonly string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);

describe('the shelf', () => {
  it('lists each of the 83 apps exactly once', () => {
    expect(SHELF).toHaveLength(83);
    expect(repeats(SHELF.map((a) => a.id))).toEqual([]);
    expect(repeats(SHELF.map((a) => a.name))).toEqual([]);
    expect(SHELF.map((a) => a.n)).toEqual(SHELF.map((_, i) => i + 1));
    for (const app of SHELF) expect(SHELF_CATEGORIES[app.category]).toBeTruthy();
  });

  it('gives every lens page exactly one place', () => {
    const placed = [
      ...SHELF.filter((a) => !a.inside).map((a) => a.id),
      ...SHELF.flatMap((a) => a.folds),
      ...PLATFORM_PAGES,
      ...OPERATOR_PAGES,
    ];
    expect(repeats(placed)).toEqual([]);
    expect([...placed].sort()).toEqual([...pages].sort());
  });

  it('opens every app on a page that exists', () => {
    for (const app of SHELF) expect(pages, app.name).toContain(homeLens(app));
  });

  it('drops "inside" once an app has its own page', () => {
    expect(SHELF.filter((a) => a.inside && pages.includes(a.id)).map((a) => a.id)).toEqual([]);
  });

  it('sends an older page to its parent, and never lists it as an app', () => {
    for (const app of SHELF) for (const lens of app.folds) {
      expect(parentApp(lens)?.id, lens).toBe(app.id);
      expect(getShelfApp(lens), lens).toBeUndefined();
    }
    expect(parentApp('settings')).toBeUndefined();
  });

  it('has a registry entry, and so a working address, for every app', () => {
    const known = new Set(LENS_REGISTRY.map((l) => l.id));
    expect(SHELF.map(homeLens).filter((id) => !known.has(id))).toEqual([]);
  });

  it('files Housing under Concordia with Careers and Garage, not under Real estate', () => {
    // Housing is the game's claim-build-decorate screen, so its header, tab
    // title and side menu all name Concordia; Real estate no longer holds it.
    for (const lens of ['housing', 'careers', 'garage']) expect(parentApp(lens)?.id).toBe('world');
    expect(getShelfApp('realestate')?.folds).not.toContain('housing');
    expect(DESTINATIONS.filter((d) => d.absorbs?.includes('housing')).map((d) => d.id)).toEqual([]);
  });

  it('matches docs/SHELF_LIST.md', () => {
    expect(() => execFileSync('node', [join(process.cwd(), '../scripts/generate-shelf-doc.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});
