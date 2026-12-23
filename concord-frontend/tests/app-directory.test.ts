import { describe, expect, it } from 'vitest';
import { LENS_REGISTRY, isLensVisible } from '@/lib/lens-registry';
import { OPERATOR_PAGES, PLATFORM_PAGES, SHELF } from '@/lib/shell/shelf';
import { buildAppDirectory, pagesInside, resolveApps, searchApps } from '@/lib/shell/app-directory';

const apps = buildAppDirectory(LENS_REGISTRY.filter((lens) => isLensVisible(lens.id, 'user')));
const find = (q: string) => searchApps(apps, q);

describe('the app menu', () => {
  it('lists each shelf app once and no older page', () => {
    expect(apps.map((a) => a.id)).toEqual(SHELF.map((a) => a.id));
    const folded = new Set(SHELF.flatMap((a) => a.folds));
    expect(apps.filter((a) => folded.has(a.id))).toEqual([]);
  });

  it('keeps every older page reachable from its app, at the same address', () => {
    const inside = apps.flatMap((app) => pagesInside(app, apps).map((p) => p.path));
    // /lenses/mind is a second address for the Mind app itself, so it has no entry of its own.
    const expected = SHELF.flatMap((a) => a.folds).filter((id) => id !== 'mind').map((id) => LENS_REGISTRY.find((l) => l.id === id)!.path);
    expect(inside).toEqual(expect.arrayContaining(expected));
    expect(new Set(inside).size).toBe(inside.length);
  });

  it('leaves nothing in the registry without a place', () => {
    const placed = new Set([
      ...apps.map((a) => a.path), ...apps.flatMap((a) => pagesInside(a, apps).map((p) => p.path)),
      ...[...PLATFORM_PAGES, ...OPERATOR_PAGES].map((id) => `/lenses/${id}`), '/hub',
    ]);
    expect(LENS_REGISTRY.filter((l) => !placed.has(l.path)).map((l) => l.id)).toEqual([]);
  });

  it('shows an old pin or recent as its app, opening the same page', () => {
    const out = resolveApps(['pharmacy', 'music', 'veterinary', 'healthcare', 'gone', 'debug'], apps);
    expect(out.map((a) => [a.name, a.path, a.page])).toEqual([
      ['Healthcare', '/lenses/pharmacy', 'Pharmacy'],
      ['Music', '/lenses/music', undefined],
    ]);
  });
});

describe('search', () => {
  it.each(SHELF.map((a) => [a.name, a.id]))('finds %s by name', (name, id) => {
    expect(find(name).slice(0, 3).map((a) => a.id)).toContain(id);
  });

  it.each(SHELF.filter((a) => a.nickname).map((a) => [a.nickname!, a.id]))('finds %s by the name on its door', (name, id) => {
    expect(find(name)[0].id).toBe(id);
  });

  it('opens an older page inside its app, and finds every one by name', () => {
    const [hit] = find('pharmacy');
    expect([hit.name, hit.page, hit.path]).toEqual(['Healthcare', 'Pharmacy', '/lenses/pharmacy']);
    const lost = apps.flatMap((app) => pagesInside(app, apps).map((page) => ({ name: page.name, parent: app.id })))
      .filter(({ name, parent }) => !find(name).some((a) => a.id === parent));
    expect(lost).toEqual([]);
  });

  it('lists an app once, finds account pages, and leaves operator screens out', () => {
    const ids = find('health').map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(find('settings').map((a) => a.path)).toContain('/lenses/settings');
    for (const id of OPERATOR_PAGES) expect(find(id).map((a) => a.id)).not.toContain(id);
  });

  it('says nothing when nothing matches', () => {
    expect(find('zzqqxx')).toEqual([]);
    expect(find('  ')).toEqual([]);
  });
});
