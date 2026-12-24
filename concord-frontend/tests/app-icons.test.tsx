import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import { getLensById, LENS_REGISTRY } from '@/lib/lens-registry';
import { buildAppDirectory, resolveApp } from '@/lib/shell/app-directory';
import { APP_ICONS } from '@/lib/shell/app-icons';
import { SHELF } from '@/lib/shell/shelf';

afterEach(cleanup);
const apps = buildAppDirectory(LENS_REGISTRY);

describe('app icons', () => {
  it('every app has one, and no two share a symbol', () => {
    expect(Object.keys(APP_ICONS).sort()).toEqual(SHELF.map((app) => app.id).sort());
    const glyphs = Object.values(APP_ICONS).map(([glyph]) => glyph);
    expect(glyphs.every(Boolean)).toBe(true);
    expect(new Set(glyphs).size).toBe(SHELF.length);
  });

  it('an app reached through an older page wears the app icon; the page on its own keeps its look', () => {
    const { container, rerender } = render(<LensIdentityMark lens={resolveApp('welding', apps)!} />);
    expect(container.querySelector('[data-app-icon="trades"] svg')).toBeTruthy();
    rerender(<LensIdentityMark lens={getLensById('welding')!} />);
    expect(container.querySelector('[data-app-icon]')).toBeNull();
    expect(container.querySelector('[data-lens-mark="welding"]')).toBeTruthy();
  });

  it('a sculpted icon that fails to load becomes the drawn one', () => {
    const { container } = render(<LensIdentityMark lens={apps.find((app) => app.id === 'conkay')!} />);
    expect(container.querySelector('[data-app-icon]')).toBeNull();
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('[data-app-icon="conkay"] svg')).toBeTruthy();
  });
});
