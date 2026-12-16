import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { getLensWorld, FAMILY_BASE, familyFor } from '@/lib/lens-world';
import { LENS_ART } from '@/lib/lens-identity-art.generated';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LensIdentityCard } from '@/components/hub/LensIdentityCard';

const ART = ['chat', 'music', 'art', 'podcast', 'paper', 'code', 'conkay', 'marketplace'];

describe('lens worlds', () => {
  it('every lens resolves a family, palette and mood; art ids carry registry metadata', () => {
    const families = new Set<string>();
    for (const l of LENS_REGISTRY) {
      const w = getLensWorld(l);
      expect(w.id).toBe(l.id);
      expect(FAMILY_BASE[w.atmosphere]).toBeTruthy();
      expect(w.palette.primary && w.palette.glow).toBeTruthy();
      families.add(w.atmosphere);
    }
    expect(families.size).toBeGreaterThanOrEqual(8);
    for (const id of ART) {
      const l = LENS_REGISTRY.find((x) => x.id === id && x.identity)!;
      expect(LENS_ART[id].art).toBe(`/lens-identity/${id}.webp`);
      expect(getLensWorld(l).art).toBe(`/lens-identity/${id}.webp`);
    }
    // every art record points at a real registry lens and a file in public/lens-identity
    const ids = new Set(LENS_REGISTRY.map((l) => l.id));
    for (const [id, rec] of Object.entries(LENS_ART)) {
      expect(ids.has(id), id).toBe(true);
      expect(existsSync(join(process.cwd(), 'public', rec.art)), rec.art).toBe(true);
    }
  });

  it('identity metadata overrides derived defaults, and the family can be overridden', () => {
    const base = LENS_REGISTRY.find((l) => l.id === 'music')!;
    const w = getLensWorld({ ...base, identity: { atmosphere: 'ocean', palette: { glow: '#fff' }, mood: 'x' } });
    expect(w.atmosphere).toBe('ocean');
    expect(w.palette.glow).toBe('#fff');
    expect(w.mood).toBe('x');
    expect(familyFor({ ...base, identity: undefined })).toBeTruthy();
  });

  it('renders art, and falls back to the generated atmosphere when the art fails or is absent', () => {
    const chat = LENS_REGISTRY.find((l) => l.id === 'chat' && l.identity)!;
    const { container } = render(<LensIdentityCard lens={chat} variant="card" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('sizes')).toBeTruthy();
    fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-atmosphere]')).toBeTruthy();
    expect(container.querySelector('a')!.getAttribute('data-art')).toBe('generated');

    const plain = { ...LENS_REGISTRY.find((l) => !LENS_ART[l.id])!, identity: undefined };
    const r2 = render(<LensIdentityCard lens={plain} variant="tile" />);
    expect(r2.container.querySelector('img')).toBeNull();
    expect(r2.container.textContent).toContain(plain.name);
  });
});

describe('lens art import', () => {
  it('normalizes family names and round-trips the generated map', async () => {
    const m = await import('../scripts/import-lens-art.mjs');
    expect(m.normalizeFamily('Organic/Nature')).toBe('nature');
    expect(m.normalizeFamily('cosmic/space')).toBe('cosmic');
    expect(m.normalizeFamily('nonsense')).toBeUndefined();
    const map = { b: { art: '/lens-identity/b.webp' }, a: { art: '/lens-identity/a.webp', atmosphere: 'lab' } };
    const text = m.renderGenerated(map);
    expect(Object.keys(m.readGenerated(text))).toEqual(['a', 'b']);
    expect(m.registryIds("    id: 'music',\n    id: 'art',\n  { id: 'vault', name: 'V' },")).toEqual(new Set(['music', 'art', 'vault']));
  });
});
