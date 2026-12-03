import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { getLensWorld, FAMILY_BASE, familyFor } from '@/lib/lens-world';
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
      expect(l.identity!.art).toBe(`/lens-identity/${id}.webp`);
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

    const plain = LENS_REGISTRY.find((l) => !l.identity)!;
    const r2 = render(<LensIdentityCard lens={plain} variant="tile" />);
    expect(r2.container.querySelector('img')).toBeNull();
    expect(r2.container.textContent).toContain(plain.name);
  });
});
