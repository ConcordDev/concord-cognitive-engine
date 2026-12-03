/**
 * Lens worlds — the visual identity a lens carries everywhere it appears.
 *
 * The identity is metadata keyed by lens id: the registry entry's `identity`
 * (mood, palette, overrides) plus the imported art map
 * (lib/lens-identity-art.generated.ts, written by scripts/import-lens-art.mjs).
 * Anything not supplied there is derived: an atmosphere family from the lens's
 * category/id, a palette from that family. Surfaces never hand-assign looks;
 * they render <LensIdentityCard lens={entry} /> and inherit this.
 */

import type { LensEntry } from './lens-registry';
import { LENS_ART } from './lens-identity-art.generated';

export type AtmosphereFamily =
  | 'industrial' | 'nature' | 'lab' | 'studio' | 'architectural' | 'mythic'
  | 'market' | 'community' | 'civic' | 'medical' | 'cosmic' | 'ocean';

export interface LensPalette {
  primary: string;
  secondary: string;
  glow: string;
}

/** Optional per-lens identity, authored with the lens in the registry. */
export interface LensIdentityMeta {
  /** Stable identity id. Defaults to the lens id. */
  id?: string;
  /** Path/url of the artwork (~640px wide webp), stored once under /public/lens-identity. */
  art?: string;
  alt?: string;
  palette?: Partial<LensPalette>;
  atmosphere?: AtmosphereFamily;
  /** One-line mood / what you can do. */
  mood?: string;
}

export interface LensWorld {
  id: string;
  art?: string;
  alt: string;
  palette: LensPalette;
  atmosphere: AtmosphereFamily;
  mood: string;
}

/** Family base palettes (HSL hue, sat, light) — each family also has its own pattern in CSS. */
export const FAMILY_BASE: Record<AtmosphereFamily, { h: number; s: number; label: string }> = {
  industrial: { h: 24, s: 78, label: 'Industrial' },
  nature: { h: 140, s: 52, label: 'Nature' },
  lab: { h: 188, s: 70, label: 'Lab' },
  studio: { h: 312, s: 68, label: 'Studio' },
  architectural: { h: 218, s: 46, label: 'Architectural' },
  mythic: { h: 268, s: 64, label: 'Mythic' },
  market: { h: 46, s: 78, label: 'Market' },
  community: { h: 8, s: 72, label: 'Community' },
  civic: { h: 226, s: 56, label: 'Civic' },
  medical: { h: 168, s: 56, label: 'Medical' },
  cosmic: { h: 252, s: 64, label: 'Cosmic' },
  ocean: { h: 204, s: 74, label: 'Ocean' },
};

/** Category → family: the default for every lens. */
export const CATEGORY_FAMILY: Record<string, AtmosphereFamily> = {
  core: 'cosmic',
  knowledge: 'architectural',
  science: 'lab',
  creative: 'studio',
  governance: 'civic',
  ai: 'cosmic',
  system: 'industrial',
  specialized: 'industrial',
  superlens: 'architectural',
  progression: 'mythic',
  economy: 'market',
  social: 'community',
  world: 'nature',
};

/** Finer routing by what the lens is called. First match wins. */
const KEYWORD_FAMILY: Array<[RegExp, AtmosphereFamily]> = [
  [/health|medic|clinic|pharm|patient|nurs|therap|dental|wellness|surg|care/, 'medical'],
  [/ocean|marine|aqua|water|ship|fish|sea|naval|harbor|boat/, 'ocean'],
  [/space|astro|orbit|cosmo|planet|aero|aviation|rocket|satellite/, 'cosmic'],
  [/farm|garden|plant|forest|agri|animal|weather|nature|eco|wild|soil|climate/, 'nature'],
  [/build|construct|arch|civil|real-?estate|housing|survey|urban|interior/, 'architectural'],
  [/game|quest|magic|myth|fantasy|spell|dragon|realm|legend|guild/, 'mythic'],
  [/chem|physic|lab|math|quantum|atom|genom|biolog|science|neuro/, 'lab'],
  [/music|art|design|film|photo|paint|studio|poem|write|paper|podcast|video|draw|craft/, 'studio'],
  [/market|trade|financ|bank|stock|invest|auction|shop|pay|bounty|career|commerce|econom/, 'market'],
  [/vote|law|legal|court|gov|policy|council|ethic|justice|civic|election/, 'civic'],
  [/weld|machin|factory|mfg|manufact|engine|mech|electric|power|energy|nuclear|mining|plumb|hvac|robot/, 'industrial'],
  [/social|people|friend|communit|forum|chat|team|family|event|dating/, 'community'],
];

/** Hand overrides for the odd lens; id → family. Easy to extend. */
export const ATMOSPHERE_OVERRIDES: Record<string, AtmosphereFamily> = {
  chat: 'cosmic',
  code: 'lab',
  conkay: 'industrial',
  marketplace: 'market',
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function familyFor(lens: Pick<LensEntry, 'id' | 'name' | 'category' | 'identity'>): AtmosphereFamily {
  if (lens.identity?.atmosphere) return lens.identity.atmosphere;
  if (ATMOSPHERE_OVERRIDES[lens.id]) return ATMOSPHERE_OVERRIDES[lens.id];
  const artFam = LENS_ART[lens.id]?.atmosphere;
  if (artFam && FAMILY_BASE[artFam]) return artFam;
  const hay = `${lens.id} ${lens.name}`.toLowerCase();
  for (const [re, fam] of KEYWORD_FAMILY) if (re.test(hay)) return fam;
  return CATEGORY_FAMILY[lens.category] ?? 'cosmic';
}

/** Resolve the world for a lens: its own identity metadata, then derived defaults. */
export function getLensWorld(lens: Pick<LensEntry, 'id' | 'name' | 'category' | 'description' | 'identity'>): LensWorld {
  const id = lens.identity?.id ?? lens.id;
  const atmosphere = familyFor(lens);
  const base = FAMILY_BASE[atmosphere];
  // A small per-lens hue drift keeps neighbours in one family from being identical.
  const drift = (hash(id) % 29) - 14;
  const h = (base.h + drift + 360) % 360;
  const derived: LensPalette = {
    primary: `hsl(${h} ${base.s}% 52%)`,
    secondary: `hsl(${(h + 38) % 360} ${Math.max(base.s - 10, 30)}% 30%)`,
    glow: `hsl(${h} ${Math.min(base.s + 14, 95)}% 64%)`,
  };
  // Art: the lens's own identity first, then the imported art map (one source:
  // public/lens-identity/<lensId>.webp, recorded by scripts/import-lens-art.mjs).
  const imported = LENS_ART[lens.id];
  return {
    id,
    art: lens.identity?.art ?? imported?.art,
    alt: lens.identity?.alt ?? imported?.alt ?? `${lens.name} artwork`,
    palette: { ...derived, ...(lens.identity?.palette ?? {}) },
    atmosphere,
    mood: lens.identity?.mood ?? lens.description,
  };
}
