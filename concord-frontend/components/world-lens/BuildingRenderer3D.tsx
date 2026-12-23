'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import { TextureForge } from '@/lib/world-lens/texture-forge';
import { makeStandardLOD } from '@/lib/world-lens/lod';
import {
  ART_STYLE,
  CONCORDIA_THEMES,
  DEFAULT_THEME_ID,
} from '@/lib/world-lens/concordia-theme';
import { applyCelShade, toonGradientTextureFromPalette } from '@/lib/world-lens/cel-shade';

// ── Types ──────────────────────────────────────────────────────────

export type BuildingMaterialType =
  | 'usb'       // Universal Standard Brick: smooth matte
  | 'brick'     // Red brick with mortar
  | 'stone'     // Rough gray stone
  | 'wood'      // Warm wood grain
  | 'steel'     // Metallic steel
  | 'concrete'  // Gray rough concrete
  | 'glass';    // Transparent / fresnel

export type ViewMode = 'normal' | 'stress_heatmap' | 'validation';

export interface BuildingDTU {
  id: string;
  name: string;
  position: { x: number; y: number; z: number };
  dimensions: { width: number; height: number; depth: number };
  floors: number;
  material: BuildingMaterialType;
  style: 'colonial' | 'federal' | 'industrial' | 'modern' | 'mixed';
  /** World/seed/station building type — drives the procedural archetype + iconic
   *  silhouette feature (lib/world-lens/building-silhouette.ts). Absent for
   *  player-designed structural DTUs, which keep the legacy structural render. */
  building_type?: string;
  /** Per-design ConKay spawn (inhabit.spawn): the design's own GLB,
   * served hash-verified at glbUrl, 1 GLB unit = 1 mm
   * (glbMetersPerUnit 0.001). When present this outranks every
   * archetype/procedural path — a spawned design renders as itself,
   * never as a tavern substitute. Load failure falls back to the
   * envelope box, labelled in userData. */
  conkay?: {
    designId?: string; artifactId?: string; revision?: number;
    manifestHash?: string; engineeringVerdictStatus?: string;
    verdictLabel?: string; glbUrl?: string | null;
    glbMetersPerUnit?: number | null;
  };
  /** Structural elements specification */
  structure: {
    columns: { count: number; spacing: number; radius: number };
    beams: { count: number; height: number };
    roofType: 'flat' | 'gable' | 'hip' | 'mansard' | 'gambrel';
    roofPitch?: number; // degrees
    hasBasement: boolean;
    windowRows: number;
    windowsPerRow: number;
  };
  /** Optional interior definition */
  interior?: {
    rooms: { name: string; floor: number; width: number; depth: number }[];
  };
}

export interface ValidationData {
  buildingId: string;
  /** Stress ratio: 0 = no load, 1.0 = at capacity, >1.0 = overstressed */
  stressRatio: number;
  /** Per-element stress for heatmap */
  elementStress?: {
    elementId: string;
    type: 'column' | 'beam' | 'wall' | 'foundation';
    stress: number;
  }[];
  /** Whether this building has a structural failure */
  hasFailure: boolean;
  failureType?: 'buckling' | 'bowing' | 'separation' | 'collapse';
}

interface BuildingRenderer3DProps {
  buildings: BuildingDTU[];
  materials?: Record<string, BuildingMaterialType>;
  validationData?: ValidationData[];
  viewMode: ViewMode;
  renderStyle?: 'pbr' | 'toon';
  toonGradient?: [string, string, string];
  onBuildingClick?: (buildingId: string) => void;
  /** T3.3 — per-world building silhouette spec (from buildingStyleForWorld).
   * Overrides material emissive/roughness/metalness so each world reads
   * distinct. Unset → warm default glow (back-compat). */
  buildingStyle?: import('@/lib/world-lens/concordia-theme').BuildingStyleSpec;
}

// ── Material Configuration ──────────────────────────────────────

const PBR_MATERIAL_CONFIG: Record<BuildingMaterialType, {
  color: number;
  roughness: number;
  metalness: number;
  transparent: boolean;
  opacity: number;
}> = {
  usb:      { color: 0xd4c5a9, roughness: 0.6,  metalness: 0.0,  transparent: false, opacity: 1.0 },
  brick:    { color: 0x8b3a2a, roughness: 0.75, metalness: 0.0,  transparent: false, opacity: 1.0 },
  stone:    { color: 0x7a7a7a, roughness: 0.85, metalness: 0.0,  transparent: false, opacity: 1.0 },
  wood:     { color: 0xa0724a, roughness: 0.7,  metalness: 0.0,  transparent: false, opacity: 1.0 },
  steel:    { color: 0xb0b0b8, roughness: 0.3,  metalness: 0.85, transparent: false, opacity: 1.0 },
  concrete: { color: 0x999999, roughness: 0.9,  metalness: 0.0,  transparent: false, opacity: 1.0 },
  glass:    { color: 0xaaddff, roughness: 0.1,  metalness: 0.2,  transparent: true,  opacity: 0.35 },
};

// ── Stress Color Mapping ────────────────────────────────────────

function stressToColor(stress: number): number {
  // blue(0) -> green(0.25) -> yellow(0.5) -> orange(0.75) -> red(1.0+)
  if (stress <= 0.25) {
    // Blue to green
    const t = stress / 0.25;
    const r = 0;
    const g = Math.floor(t * 255);
    const b = Math.floor((1 - t) * 255);
    return (r << 16) | (g << 8) | b;
  } else if (stress <= 0.5) {
    const t = (stress - 0.25) / 0.25;
    const r = Math.floor(t * 255);
    const g = 255;
    const b = 0;
    return (r << 16) | (g << 8) | b;
  } else if (stress <= 0.75) {
    const t = (stress - 0.5) / 0.25;
    const r = 255;
    const g = Math.floor((1 - t * 0.5) * 255);
    const b = 0;
    return (r << 16) | (g << 8) | b;
  } else {
    const t = Math.min(1, (stress - 0.75) / 0.25);
    const r = 255;
    const g = Math.floor((1 - t) * 128);
    const b = 0;
    return (r << 16) | (g << 8) | b;
  }
}

function validationEmissiveColor(stressRatio: number): { color: number; intensity: number; pulse: boolean } {
  if (stressRatio <= 0.5) return { color: 0x000000, intensity: 0, pulse: false };
  if (stressRatio <= 0.7) return { color: 0x00ff00, intensity: 0.3, pulse: false };
  if (stressRatio <= 0.9) return { color: 0xffff00, intensity: 0.5, pulse: false };
  if (stressRatio <= 1.0) return { color: 0xff8800, intensity: 0.7, pulse: false };
  return { color: 0xff0000, intensity: 1.0, pulse: true };
}

// ── Component ────────────────────────────────────────────────────

export default function BuildingRenderer3D({
  buildings,
  validationData,
  viewMode,
  // Defaults follow the locked anti-photoreal direction (docs/ART_STYLE_GUIDE.md):
  // toon is the house style, PBR is the opt-out. The fallback ramp is the registry's
  // own DEFAULT_THEME_ID palette rather than the hardcoded blue-grey that used to sit
  // here — that triple matched no authored world, so a caller omitting toonGradient
  // was rendering an invented palette. Callers that know their world should still
  // pass its gradient; this is only the un-themed fallback.
  renderStyle = 'toon',
  toonGradient = CONCORDIA_THEMES[DEFAULT_THEME_ID].toonGradient,
  onBuildingClick,
  buildingStyle,
}: BuildingRenderer3DProps) {
  const buildingGroupRef = useRef<unknown>(null);
  const instancedMeshesRef = useRef<Map<string, unknown>>(new Map());

  // ── Render a single building from DTU ─────────────────────────

  const renderFromDTU = useCallback(async (
    dtu: BuildingDTU,
    THREE: typeof import('three'),
    validation?: ValidationData,
  ) => {
    // ART DIRECTION — the shared cel-shade pass, applied to whichever of the
    // three build paths below produced this building.
    //
    // Before 2026-07-25 the ONLY toon handling in this file lived in the legacy
    // box-composite path's material factory, so the two paths that actually
    // build most world buildings — the real-GLB path and the procedural
    // `createBuilding` path — returned MeshStandardMaterial and returned EARLY,
    // i.e. they could not be cel-shaded at all no matter what `renderStyle`
    // said. And no building of any kind had an ink outline: `applyCelShade` had
    // exactly two call sites, both on avatars, so the player was outlined and
    // the entire world around them was not (docs/ART_DIRECTION_AUDIT.md §3.4).
    //
    // MUST be called AFTER the group's final `scale.set(...)` — applyCelShade
    // solves outline width against the accumulated scale from the root down, so
    // scaling afterwards would re-introduce size-proportional ink.
    //
    // Skipped for the engineering view modes: stress_heatmap / validation drive
    // material.emissive / roughness / metalness to read out FEA results, which
    // is a diagnostic surface, not an art surface.
    const celShadeBuilding = (g: unknown) => {
      if (renderStyle !== 'toon' || viewMode !== 'normal') return;
      try {
        applyCelShade(g, THREE, { palette: toonGradient });
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] cel-shade skipped, building still renders', err);
      }
    };

    // Per-design ConKay GLB first: a spawned artifact is its own mesh
    // at true scale. No archetype substitution, ever; failure renders
    // the envelope box below with the fallback labelled.
    const conkayGlbUrl = (dtu as { conkay?: { glbUrl?: string | null; glbMetersPerUnit?: number | null } }).conkay?.glbUrl;
    if (conkayGlbUrl) {
      try {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        const scene = await new Promise<InstanceType<typeof THREE.Group>>((resolve, reject) => {
          loader.load(conkayGlbUrl, (gltf: { scene: InstanceType<typeof THREE.Group> }) => resolve(gltf.scene),
            undefined, (err: unknown) => reject(err));
        });
        const mpu = (dtu as { conkay?: { glbMetersPerUnit?: number | null } }).conkay?.glbMetersPerUnit ?? 0.001;
        scene.scale.setScalar(mpu);
        scene.name = `building_${dtu.id}`;
        scene.userData = { buildingId: dtu.id, dtuName: dtu.name, conkayDesignGlb: true,
          verdictStatus: (dtu as { conkay?: { engineeringVerdictStatus?: string } }).conkay?.engineeringVerdictStatus ?? null };
        celShadeBuilding(scene);
        return scene;
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] per-design ConKay GLB failed, envelope fallback (labelled)', err);
        const fallback = new THREE.Group();
        fallback.name = `building_${dtu.id}`;
        fallback.userData = { buildingId: dtu.id, dtuName: dtu.name,
          conkayGlbFallback: 'envelope box — per-design GLB failed to load; no archetype substituted' };
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(dtu.dimensions.width, dtu.dimensions.height, dtu.dimensions.depth),
          new THREE.MeshStandardMaterial({ color: 0x8a7a68, roughness: 0.85, transparent: true, opacity: 0.55 }),
        );
        box.position.y = dtu.dimensions.height / 2;
        fallback.add(box);
        return fallback;
      }
    }

    // Phase A2: if the DTU has a recognised archetype (tavern / archive /
    // forge / market / tower / restaurant) AND faction visual heraldry,
    // take the procedural-buildings path which builds richer silhouettes
    // per architecture style (fortified / gracile / crystalline / organic /
    // industrial). Falls through to the legacy box-composite path when
    // archetype isn't in the procgen registry.
    const knownArchetypes = ['tavern', 'archive', 'forge', 'market', 'tower', 'restaurant'] as const;
    type ProcArch = typeof knownArchetypes[number];
    const explicitArch = (dtu as { archetype?: string }).archetype;
    const buildingType = (dtu as { building_type?: string }).building_type;
    // Take the rich procedural path for any building with an explicit archetype
    // OR a building_type (seed / lens-station buildings) — the latter derives its
    // archetype + iconic landmark feature (dome / spire / colonnade / belfry) from
    // the type. Player-designed DTUs with neither keep the structural legacy path.
    const hasExplicit = !!explicitArch && (knownArchetypes as readonly string[]).includes(explicitArch);
    if (hasExplicit || buildingType) {
      try {
        const { createBuilding } = await import('@/lib/world-lens/procedural-buildings');
        const { silhouetteForBuildingType } = await import('@/lib/world-lens/building-silhouette');
        const sil = silhouetteForBuildingType(buildingType);
        const dtuArch: ProcArch = hasExplicit ? (explicitArch as ProcArch) : sil.archetype;
        const feature = (dtu as { feature?: import('@/lib/world-lens/procedural-buildings').IconicFeature }).feature ?? sil.feature;
        const factionVisual = (dtu as { faction_visual?: { primary_color?: string; secondary_color?: string; accent_color?: string } }).faction_visual;

        // Real-asset-first: try a real GLB keyed by archetype (CC0-sourced,
        // dropped at /public/models/building/{archetype}.glb) before falling
        // through to the procedural generator below. Same fallback-chain
        // shape as hero-mesh-registry.ts for characters — loadAsset()
        // resolves via the evo-asset registry first, then the filesystem
        // convention, and returns null (never throws) when nothing is
        // available, so a missing archetype silently keeps the existing
        // procedural building exactly as it rendered before this change.
        try {
          const { loadAsset } = await import('@/lib/world-lens/asset-loader');
          const real = await loadAsset({ kind: 'building', id: dtuArch }, THREE);
          if (real) {
            const group = real as InstanceType<typeof THREE.Group>;
            const cloned = group.clone(true) as InstanceType<typeof THREE.Group>;
            cloned.name = `building_${dtu.id}`;
            cloned.userData = { buildingId: dtu.id, dtuName: dtu.name, realAsset: true };
            const box = new THREE.Box3().setFromObject(cloned);
            const size = box.getSize(new THREE.Vector3());
            // A real GLB is the SAME asset for every building of this
            // archetype — previously the ONLY differentiation was a uniform
            // per-axis rescale to the DTU's declared dimensions, so every
            // player-authored tavern/archive/market looked identical
            // regardless of the iconic feature (dome/spire/colonnade/belfry)
            // they actually chose when publishing it. Composite the same
            // addIconicFeature() geometry the procedural fallback already
            // uses. addIconicFeature's own geometry (dome radius, spire
            // height, etc.) AND its roofline position are both derived from
            // its single `scale` param on the assumption that the base
            // archetype is ~8 units tall at scale=1 (see BuildingRenderer3D's
            // own procedural-path rescale a few lines down: height/8) — so
            // passing `scale=1` here would size the feature for an 8-unit
            // building while sitting it on this GLB's real roofline,
            // producing a toy-sized dome on a much taller real building.
            // Deriving scale from the GLB's own measured height keeps both
            // proportion AND position consistent, and this all happens
            // BEFORE the group-wide rescale below carries the feature along
            // with the rest of the mesh — mirrors createBuilding's own
            // build-at-base-scale-then-rescale pipeline exactly.
            if (feature && size.y > 0) {
              try {
                const { addIconicFeature } = await import('@/lib/world-lens/procedural-buildings');
                const roofMat = new THREE.MeshStandardMaterial({
                  color: factionVisual?.secondary_color ?? '#8a7a68', roughness: 0.8,
                });
                const trimMat = new THREE.MeshStandardMaterial({
                  color: factionVisual?.accent_color ?? '#5c5044', roughness: 0.7, metalness: 0.1,
                });
                addIconicFeature(THREE, cloned, feature, size.y / 8, roofMat, trimMat);
              } catch (featErr) {
                if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] iconic-feature compositing failed, real asset still renders', featErr);
              }
            }
            if (size.x > 0 && size.y > 0 && size.z > 0) {
              cloned.scale.set(dtu.dimensions.width / size.x, dtu.dimensions.height / size.y, dtu.dimensions.depth / size.z);
            }
            // Evo-asset material_upgrade: if the asset has a promoted PBR spec,
            // upgrade the loaded GLB's materials in place. Honest floor —
            // roughness/metalness apply to any Standard/Physical material, but
            // clearcoat/sheen apply ONLY when the material instance can express
            // them (MeshPhysicalMaterial), never faked onto a class that can't.
            try {
              const { resolveMaterialUpgrade } = await import('@/lib/evo-asset/loader');
              const matUpgrade = await resolveMaterialUpgrade('concordia', dtuArch);
              if (matUpgrade) {
                cloned.traverse((child: InstanceType<typeof THREE.Object3D>) => {
                  const asMesh = child as InstanceType<typeof THREE.Mesh>;
                  if (!asMesh.isMesh || !asMesh.material) return;
                  const mats = Array.isArray(asMesh.material) ? asMesh.material : [asMesh.material];
                  for (const mat of mats) {
                    const m = mat as InstanceType<typeof THREE.MeshStandardMaterial> & Record<string, unknown>;
                    if (typeof matUpgrade.roughness === 'number' && 'roughness' in m) m.roughness = matUpgrade.roughness;
                    if (typeof matUpgrade.metalness === 'number' && 'metalness' in m) m.metalness = matUpgrade.metalness;
                    // clearcoat/sheen only on MeshPhysicalMaterial instances.
                    if (typeof matUpgrade.clearcoat === 'number' && 'clearcoat' in m) m.clearcoat = matUpgrade.clearcoat;
                    if (typeof matUpgrade.clearcoatRoughness === 'number' && 'clearcoatRoughness' in m) m.clearcoatRoughness = matUpgrade.clearcoatRoughness;
                    if (typeof matUpgrade.sheen === 'number' && 'sheen' in m) m.sheen = matUpgrade.sheen;
                    (m as { needsUpdate?: boolean }).needsUpdate = true;
                  }
                });
                cloned.userData.evoMaterialUpgrade = true;
              }
            } catch (matErr) {
              if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] material_upgrade skipped, real asset still renders', matErr);
            }
            celShadeBuilding(cloned);
            return cloned;
          }
        } catch (err) {
          if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] real-asset lookup failed, falling back to procedural', err);
        }
        const archStyleByArch: Record<ProcArch, 'fortified' | 'gracile' | 'crystalline' | 'organic' | 'industrial'> = {
          tavern: 'organic', archive: 'gracile', forge: 'fortified',
          market: 'gracile', tower: 'fortified', restaurant: 'organic',
        };
        // WAVE WD — World Density: attach a lazy interior so the building's
        // door can open (the decor stays invisible until setInteriorVisible is
        // called by the in-scene reveal trigger). Flag-gated; off == today.
        const { getClientConfigSync } = await import('@/hooks/useClientConfig');
        const worldDensityOn = getClientConfigSync().flags.worldDensity;
        const result = createBuilding(THREE, {
          archetype: dtuArch,
          feature,
          seed: dtu.id,
          withInterior: worldDensityOn ? 'lazy' : false,
          factionStyle: factionVisual ? {
            primary_color: factionVisual.primary_color,
            secondary_color: factionVisual.secondary_color,
            accent_color: factionVisual.accent_color,
            architecture_style: archStyleByArch[dtuArch],
          } : { architecture_style: archStyleByArch[dtuArch] },
        });
        result.name = `building_${dtu.id}`;
        // Merge (not overwrite) so createBuilding's archetype + _interiorMode
        // survive — setInteriorVisible() reads them to lazy-attach the decor.
        result.userData = { ...result.userData, buildingId: dtu.id, dtuName: dtu.name };
        result.scale.set(dtu.dimensions.width / 10, dtu.dimensions.height / 8, dtu.dimensions.depth / 8);
        celShadeBuilding(result);
        return result;
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[BuildingRenderer3D] procedural-buildings failed, falling back to legacy', err);
      }
    }
    const group = new THREE.Group();
    group.name = `building_${dtu.id}`;
    group.userData = { buildingId: dtu.id, dtuName: dtu.name };

    const { width, height, depth } = dtu.dimensions;
    const matType = dtu.material;
    const matConfig = PBR_MATERIAL_CONFIG[matType];

    // normalScale per material type — brick joints deep, glass barely perceptible
    const NORMAL_SCALE: Record<BuildingMaterialType, [number, number]> = {
      brick:    [1.0, 1.0],
      stone:    [0.8, 0.8],
      concrete: [0.8, 0.8],
      usb:      [0.6, 0.6],
      wood:     [0.5, 0.5],
      steel:    [0.4, 0.4],
      glass:    [0.2, 0.2],
    };

    const getProceduralTextures = (type: BuildingMaterialType) => {
      try {
        let pair;
        if (type === 'brick')         pair = TextureForge.getBrick('red');
        else if (type === 'stone')    pair = TextureForge.getConcrete(0.3);
        else if (type === 'concrete') pair = TextureForge.getConcrete(0.6);
        else if (type === 'usb')      pair = TextureForge.getConcrete(0.15);
        else if (type === 'wood')     pair = TextureForge.getWood('oak');
        else if (type === 'steel')    pair = TextureForge.getMetal('brushed');
        else if (type === 'glass')    pair = TextureForge.getGlass('#aaddff');
        if (!pair) return {};
        const [ns0, ns1] = NORMAL_SCALE[type];
        return {
          map: new THREE.CanvasTexture(pair.map),
          roughnessMap: new THREE.CanvasTexture(pair.roughnessMap),
          normalMap: new THREE.CanvasTexture(pair.normalMap),
          normalScale: new THREE.Vector2(ns0, ns1),
        };
      } catch {
        return {};
      }
    };

    const createMaterial = (overrides?: Partial<typeof matConfig>) => {
      const cfg = { ...matConfig, ...overrides };
      // T3.3 — per-world silhouette: when a buildingStyle spec is supplied, its
      // emissive / roughness / metalness override the defaults so cyber reads
      // neon-emissive and crime reads matte-noir. Falls back to the warm
      // default glow when no style is active (back-compat).
      const styleEmissive = buildingStyle && buildingStyle.emissive
        ? new THREE.Color(buildingStyle.emissive) : new THREE.Color(0xffcc88);
      const styleEmissiveIntensity = buildingStyle ? buildingStyle.emissiveIntensity : 0.08;

      if (renderStyle === 'toon') {
        // Previously gated on `!overrides`, which left the foundation, columns,
        // beams and roof PBR while only the walls went toon — one building in
        // two shading languages. The ramp is now the SHARED
        // toonGradientTextureFromPalette (sampled at ART_STYLE.RAMP_BANDS)
        // instead of a local 3-stop texture builder, so band count comes from
        // the one locked constant rather than a hardcoded 3 in this file.
        return new THREE.MeshToonMaterial({
          color: cfg.color,
          transparent: cfg.transparent,
          opacity: cfg.opacity,
          emissive: styleEmissive,
          emissiveIntensity: styleEmissiveIntensity,
          gradientMap: toonGradientTextureFromPalette(THREE, toonGradient, ART_STYLE.RAMP_BANDS),
        });
      }

      const textures = overrides ? {} : getProceduralTextures(matType);
      return new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: buildingStyle ? buildingStyle.roughness : cfg.roughness,
        metalness: buildingStyle ? buildingStyle.metalness : cfg.metalness,
        transparent: cfg.transparent,
        opacity: cfg.opacity,
        emissive: styleEmissive,
        emissiveIntensity: styleEmissiveIntensity,
        ...textures,
      });
    };

    // ── Foundation ──────────────────────────────────────────────
    const foundationHeight = dtu.structure.hasBasement ? 3 : 0.5;
    const foundationGeom = new THREE.BoxGeometry(width + 0.4, foundationHeight, depth + 0.4);
    const foundationMat = createMaterial({ color: 0x555555, roughness: 0.9 });
    const foundation = new THREE.Mesh(foundationGeom, foundationMat);
    foundation.position.y = foundationHeight / 2;
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    foundation.userData = { elementType: 'foundation' };
    group.add(foundation);

    // ── Walls (one box per floor for LOD-friendliness) ──────────
    // EvoAsset hook: resolve the canonical texture for this DTU. When the
    // server has promoted a higher-quality version through the Atlas
    // pipeline, the resolved URL points to that version's diffuse map;
    // otherwise resolveAssetUrl returns null and the wall keeps its
    // procedural texture pair.
    let evoTexture: import('three').Texture | null = null;
    try {
      const m = await import('@/lib/evo-asset/loader');
      const url = await m.resolveAssetUrl({ source: 'authored', sourceId: dtu.id });
      if (url) {
        evoTexture = await new Promise<import('three').Texture | null>((resolve) => {
          const loader = new THREE.TextureLoader();
          loader.load(url, (tex) => {
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            resolve(tex);
          }, undefined, () => resolve(null));
        });
      }
    } catch { /* fall through to procedural */ }

    const floorHeight = height / dtu.floors;
    for (let f = 0; f < dtu.floors; f++) {
      const wallGeom = new THREE.BoxGeometry(width, floorHeight, depth);
      const wallMat = createMaterial();
      if (evoTexture && 'map' in wallMat) {
        (wallMat as InstanceType<typeof THREE.MeshStandardMaterial>).map = evoTexture;
        (wallMat as InstanceType<typeof THREE.MeshStandardMaterial>).needsUpdate = true;
      }
      const wall = new THREE.Mesh(wallGeom, wallMat);
      wall.position.y = foundationHeight + f * floorHeight + floorHeight / 2;
      wall.castShadow = true;
      wall.receiveShadow = true;
      wall.userData = { elementType: 'wall', floor: f, evoTextureApplied: !!evoTexture };
      group.add(wall);
    }

    // ── Columns ──────────────────────────────────────────────────
    const { columns } = dtu.structure;
    if (columns.count > 0) {
      const colGeom = new THREE.CylinderGeometry(
        columns.radius, columns.radius, height, 8,
      );

      // Use instanced mesh for repeated columns
      const colMat = createMaterial({
        color: matType === 'steel' ? 0xa0a0a8 : 0x888888,
        metalness: matType === 'steel' ? 0.9 : 0.1,
      });
      const instancedColumns = new THREE.InstancedMesh(colGeom, colMat, columns.count);
      instancedColumns.castShadow = true;

      const dummy = new THREE.Object3D();
      for (let c = 0; c < columns.count; c++) {
        const angle = (c / columns.count) * Math.PI * 2;
        const cx = Math.cos(angle) * (width / 2 - columns.radius);
        const cz = Math.sin(angle) * (depth / 2 - columns.radius);
        dummy.position.set(cx, foundationHeight + height / 2, cz);
        dummy.updateMatrix();
        instancedColumns.setMatrixAt(c, dummy.matrix);
      }
      instancedColumns.instanceMatrix.needsUpdate = true;
      instancedColumns.userData = { elementType: 'columns' };
      group.add(instancedColumns);
      instancedMeshesRef.current.set(`${dtu.id}_columns`, instancedColumns);
    }

    // ── Beams (horizontal structural members per floor) ──────────
    const { beams } = dtu.structure;
    if (beams.count > 0) {
      const beamGeom = new THREE.BoxGeometry(width, beams.height, 0.3);
      const beamMat = createMaterial({
        color: matType === 'steel' ? 0xa0a0a8 : 0x7a6040,
        metalness: matType === 'steel' ? 0.85 : 0.0,
      });
      const instancedBeams = new THREE.InstancedMesh(beamGeom, beamMat, beams.count);

      const dummy = new THREE.Object3D();
      for (let b = 0; b < beams.count; b++) {
        const floor = Math.floor(b / Math.max(1, beams.count / dtu.floors));
        const beamZ = (b % 3 - 1) * (depth / 3);
        dummy.position.set(0, foundationHeight + (floor + 1) * floorHeight, beamZ);
        dummy.updateMatrix();
        instancedBeams.setMatrixAt(b, dummy.matrix);
      }
      instancedBeams.instanceMatrix.needsUpdate = true;
      instancedBeams.userData = { elementType: 'beams' };
      group.add(instancedBeams);
      instancedMeshesRef.current.set(`${dtu.id}_beams`, instancedBeams);
    }

    // ── Windows (instanced quads) ────────────────────────────────
    const { windowRows, windowsPerRow } = dtu.structure;
    const windowCount = windowRows * windowsPerRow * 2; // front + back
    if (windowCount > 0) {
      const winGeom = new THREE.PlaneGeometry(1.2, 1.5);
      const winMat = new THREE.MeshStandardMaterial({
        color: 0xaaddff,
        roughness: 0.1,
        metalness: 0.2,
        transparent: true,
        opacity: 0.4,
      });
      const instancedWindows = new THREE.InstancedMesh(winGeom, winMat, windowCount);

      const dummy = new THREE.Object3D();
      let wIdx = 0;
      for (let row = 0; row < windowRows; row++) {
        for (let col = 0; col < windowsPerRow; col++) {
          const wx = (col / (windowsPerRow - 1 || 1) - 0.5) * (width - 2);
          const wy = foundationHeight + (row + 0.5) * floorHeight;

          // Front face
          dummy.position.set(wx, wy, depth / 2 + 0.01);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          instancedWindows.setMatrixAt(wIdx++, dummy.matrix);

          // Back face
          dummy.position.set(wx, wy, -depth / 2 - 0.01);
          dummy.rotation.set(0, Math.PI, 0);
          dummy.updateMatrix();
          instancedWindows.setMatrixAt(wIdx++, dummy.matrix);
        }
      }
      instancedWindows.instanceMatrix.needsUpdate = true;
      instancedWindows.userData = { elementType: 'windows' };
      group.add(instancedWindows);
      instancedMeshesRef.current.set(`${dtu.id}_windows`, instancedWindows);
    }

    // ── Roof ─────────────────────────────────────────────────────
    const roofY = foundationHeight + height;
    const { roofType, roofPitch = 30 } = dtu.structure;
    const roofMat = createMaterial({ color: 0x6a4a3a, roughness: 0.8 });

    switch (roofType) {
      case 'gable': {
        const roofHeight = Math.tan((roofPitch * Math.PI) / 180) * (width / 2);
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-width / 2, 0);
        roofShape.lineTo(0, roofHeight);
        roofShape.lineTo(width / 2, 0);
        roofShape.closePath();

        const extrudeSettings = { depth: depth, bevelEnabled: false };
        const roofGeom = new THREE.ExtrudeGeometry(roofShape, extrudeSettings);
        const roof = new THREE.Mesh(roofGeom, roofMat);
        roof.position.set(0, roofY, -depth / 2);
        roof.castShadow = true;
        roof.userData = { elementType: 'roof' };
        group.add(roof);
        break;
      }
      case 'hip': {
        const roofHeight = Math.tan((roofPitch * Math.PI) / 180) * Math.min(width, depth) / 2;
        const roofGeom = new THREE.ConeGeometry(
          Math.sqrt(width * width + depth * depth) / 2,
          roofHeight,
          4,
        );
        const roof = new THREE.Mesh(roofGeom, roofMat);
        roof.position.y = roofY + roofHeight / 2;
        roof.rotation.y = Math.PI / 4;
        roof.castShadow = true;
        roof.userData = { elementType: 'roof' };
        group.add(roof);
        break;
      }
      case 'mansard': {
        // Two-slope roof: steep lower, shallow upper
        const lowerH = 2;
        const upperH = 1;
        const inset = 1;
        // Lower steep section
        const lowerGeom = new THREE.BoxGeometry(width - inset, lowerH, depth - inset);
        const lower = new THREE.Mesh(lowerGeom, roofMat);
        lower.position.y = roofY + lowerH / 2;
        lower.castShadow = true;
        group.add(lower);
        // Upper shallow section
        const upperGeom = new THREE.BoxGeometry(width - inset * 3, upperH, depth - inset * 3);
        const upper = new THREE.Mesh(upperGeom, roofMat);
        upper.position.y = roofY + lowerH + upperH / 2;
        upper.castShadow = true;
        upper.userData = { elementType: 'roof' };
        group.add(upper);
        break;
      }
      case 'gambrel': {
        // Barn-style: two slopes per side
        const roofHeight = 3;
        const roofGeom = new THREE.BoxGeometry(width + 0.5, roofHeight, depth + 0.5);
        const roof = new THREE.Mesh(roofGeom, roofMat);
        roof.position.y = roofY + roofHeight / 2;
        roof.castShadow = true;
        roof.userData = { elementType: 'roof' };
        group.add(roof);
        break;
      }
      case 'flat':
      default: {
        const roofGeom = new THREE.BoxGeometry(width + 0.3, 0.3, depth + 0.3);
        const roof = new THREE.Mesh(roofGeom, roofMat);
        roof.position.y = roofY + 0.15;
        roof.castShadow = true;
        roof.receiveShadow = true;
        roof.userData = { elementType: 'roof' };
        group.add(roof);
        break;
      }
    }

    // ── Validation overlay (emissive glow based on stress) ──────
    if (viewMode === 'validation' && validation) {
      const glow = validationEmissiveColor(validation.stressRatio);
      group.traverse((child) => {
        const mesh = child as unknown as {
          material?: InstanceType<typeof import('three').MeshStandardMaterial>;
          isMesh?: boolean;
        };
        if (mesh.isMesh && mesh.material) {
          mesh.material.emissive = new THREE.Color(glow.color);
          mesh.material.emissiveIntensity = glow.intensity;
        }
      });

      // Pulsing animation for critical stress
      if (glow.pulse) {
        group.userData.update = (_delta: number, elapsed: number) => {
          const pulseIntensity = 0.5 + Math.sin(elapsed * 4) * 0.5;
          group.traverse((child) => {
            const mesh = child as unknown as {
              material?: InstanceType<typeof import('three').MeshStandardMaterial>;
              isMesh?: boolean;
            };
            if (mesh.isMesh && mesh.material) {
              mesh.material.emissiveIntensity = pulseIntensity;
            }
          });
        };
      }
    }

    // ── Stress heatmap mode ─────────────────────────────────────
    if (viewMode === 'stress_heatmap' && validation) {
      group.traverse((child) => {
        const mesh = child as unknown as {
          material?: InstanceType<typeof import('three').MeshStandardMaterial>;
          isMesh?: boolean;
          userData?: { elementType?: string };
        };
        if (mesh.isMesh && mesh.material && mesh.userData?.elementType) {
          // Find per-element stress or use overall
          const elementStress = validation.elementStress?.find(
            (e) => e.type === mesh.userData!.elementType,
          );
          const stress = elementStress?.stress ?? validation.stressRatio;
          mesh.material.color = new THREE.Color(stressToColor(stress));
          mesh.material.emissive = new THREE.Color(stressToColor(stress));
          mesh.material.emissiveIntensity = 0.3;
          mesh.material.roughness = 1.0;
          mesh.material.metalness = 0.0;
        }
      });
    }

    // ── Failure deformation animation ───────────────────────────
    if (validation?.hasFailure && validation.failureType) {
      group.userData.update = (_delta: number, elapsed: number) => {
        const t = Math.min(1, elapsed * 0.1); // Slow deformation over time

        group.traverse((child) => {
          const mesh = child as unknown as {
            userData?: { elementType?: string };
            position?: { y: number; x: number };
            scale?: { set: (x: number, y: number, z: number) => void };
            rotation?: { z: number };
          };
          if (!mesh.userData?.elementType) return;

          switch (validation.failureType) {
            case 'bowing':
              if (mesh.userData.elementType === 'beams') {
                const bowAmount = Math.sin(t * Math.PI) * 0.3;
                if (mesh.scale) mesh.scale.set(1, 1 - bowAmount, 1);
              }
              break;
            case 'buckling':
              if (mesh.userData.elementType === 'columns') {
                if (mesh.rotation) mesh.rotation.z = Math.sin(elapsed * 2) * t * 0.1;
              }
              break;
            case 'separation':
              if (mesh.userData.elementType === 'wall') {
                if (mesh.position) mesh.position.x += Math.sin(elapsed) * t * 0.02;
              }
              break;
            case 'collapse':
              if (mesh.position) {
                mesh.position.y -= t * 0.5;
              }
              if (mesh.rotation) {
                mesh.rotation.z += t * 0.02;
              }
              break;
          }
        });
      };
    }

    // ── Position in world ────────────────────────────────────────
    group.position.set(dtu.position.x, dtu.position.y, dtu.position.z);

    // Materials on this path were already built toon-or-PBR by createMaterial;
    // this call is what adds the ink outline the path never had (and is a no-op
    // on the material swap, since applyCelShade skips MeshToonMaterial).
    celShadeBuilding(group);

    return group;
  }, [viewMode, renderStyle, toonGradient, buildingStyle]);

  // ── Build all buildings ────────────────────────────────────────

  useEffect(() => {
    let disposed = false;

    // EvoAsset: passive presence interaction. Each building rendered into
    // the scene gets a low-weight (0.1) interaction signal so the registry
    // accumulates a baseline of which buildings exist + are visible. Active
    // engagements (click, combat near, NPC interaction) layer on top with
    // higher weights elsewhere.
    void (async () => {
      try {
        const m = await import('@/lib/evo-asset/loader');
        for (const b of (buildings || [])) {
          if (b?.id) m.recordAssetInteraction('authored', b.id, 'render', 0.1);
        }
      } catch { /* best-effort */ }
    })();

    async function buildAllBuildings() {
      const THREE = await import('three');
      if (disposed) return;

      const parentGroup = new THREE.Group();
      parentGroup.name = 'building_renderer';

      const validationMap = new Map<string, ValidationData>();
      if (validationData) {
        for (const v of validationData) {
          validationMap.set(v.buildingId, v);
        }
      }

      // Render each building from DTU
      for (const dtu of buildings) {
        const validation = validationMap.get(dtu.id);
        const buildingGroup = await renderFromDTU(dtu, THREE, validation);
        if (disposed) return;

        // Phase O — LOD via the standard-LOD helper.
        const simplifiedGeom = new THREE.BoxGeometry(
          dtu.dimensions.width,
          dtu.dimensions.height,
          dtu.dimensions.depth,
        );
        // LOD coherence: the medium/low proxies must speak the same shading
        // language as the high-detail mesh, or a building visibly pops from
        // cel-shaded to smooth-shaded as the camera pulls back — the exact
        // per-component drift ART_STYLE exists to prevent. (Billboard LOD is
        // already MeshBasicMaterial, i.e. flat/unlit, which reads correctly
        // under either style.)
        const simplifiedMat = renderStyle === 'toon' && viewMode === 'normal'
          ? new THREE.MeshToonMaterial({
              color: PBR_MATERIAL_CONFIG[dtu.material].color,
              gradientMap: toonGradientTextureFromPalette(THREE, toonGradient, ART_STYLE.RAMP_BANDS),
            })
          : new THREE.MeshStandardMaterial({
              color: PBR_MATERIAL_CONFIG[dtu.material].color,
              roughness: 0.8,
            });
        const simplified = new THREE.Mesh(simplifiedGeom, simplifiedMat);
        simplified.position.y = dtu.dimensions.height / 2;
        simplified.castShadow = true;
        const simplifiedGroup = new THREE.Group();
        simplifiedGroup.add(simplified);

        const proxyGeom = new THREE.BoxGeometry(
          dtu.dimensions.width,
          dtu.dimensions.height,
          dtu.dimensions.depth,
        );
        const proxyMat = renderStyle === 'toon' && viewMode === 'normal'
          ? new THREE.MeshToonMaterial({
              color: PBR_MATERIAL_CONFIG[dtu.material].color,
              gradientMap: toonGradientTextureFromPalette(THREE, toonGradient, ART_STYLE.RAMP_BANDS),
            })
          : new THREE.MeshLambertMaterial({
              color: PBR_MATERIAL_CONFIG[dtu.material].color,
            });
        const proxy = new THREE.Mesh(proxyGeom, proxyMat);
        proxy.position.y = dtu.dimensions.height / 2;
        const proxyGroup = new THREE.Group();
        proxyGroup.add(proxy);

        const billboardGeom = new THREE.PlaneGeometry(
          dtu.dimensions.width,
          dtu.dimensions.height,
        );
        const billboardMat = new THREE.MeshBasicMaterial({
          color: PBR_MATERIAL_CONFIG[dtu.material].color,
          transparent: true,
          opacity: 0.6,
        });
        const billboard = new THREE.Mesh(billboardGeom, billboardMat);
        billboard.position.y = dtu.dimensions.height / 2;
        const billboardGroup = new THREE.Group();
        billboardGroup.add(billboard);

        const lod = makeStandardLOD(THREE, {
          high: buildingGroup,
          medium: simplifiedGroup,
          low: proxyGroup,
          billboard: billboardGroup,
        });

        lod.position.set(dtu.position.x, dtu.position.y, dtu.position.z);
        lod.userData = { buildingId: dtu.id, buildingName: dtu.name };

        parentGroup.add(lod);
      }

      // ── Shadow casting optimization: only within 100m ────────
      parentGroup.userData.update = (_delta: number, _elapsed: number) => {
        // Could implement distance-based shadow toggle here
        // using camera position from scene context
      };

      buildingGroupRef.current = parentGroup;

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('concordia:buildings-ready', {
          detail: { buildingGroup: parentGroup, onBuildingClick },
        }));
      }
    }

    buildAllBuildings();

    const instancedMeshes = instancedMeshesRef.current;
    return () => {
      disposed = true;
      instancedMeshes.clear();
      if (buildingGroupRef.current) {
        const group = buildingGroupRef.current as {
          traverse: (cb: (obj: unknown) => void) => void;
        };
        group.traverse((obj) => {
          const mesh = obj as {
            geometry?: { dispose: () => void };
            material?:
              | {
                  dispose: () => void;
                  map?: { dispose: () => void } | null;
                  normalMap?: { dispose: () => void } | null;
                  roughnessMap?: { dispose: () => void } | null;
                  gradientMap?: ({ dispose: () => void; userData?: { __celShared?: boolean } }) | null;
                }
              | {
                  dispose: () => void;
                  map?: { dispose: () => void } | null;
                  normalMap?: { dispose: () => void } | null;
                  roughnessMap?: { dispose: () => void } | null;
                  gradientMap?: ({ dispose: () => void; userData?: { __celShared?: boolean } }) | null;
                }[];
          };
          if (mesh.geometry) mesh.geometry.dispose();
          if (mesh.material) {
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => {
              // Material.dispose() does NOT cascade to its texture maps —
              // each CanvasTexture/DataTexture allocated in createMaterial()
              // (procedural map/normalMap/roughnessMap, toon gradientMap)
              // must be disposed explicitly or every rebuild leaks GPU
              // texture memory. Mirrors SkyWeatherRenderer.tsx's pattern.
              if (m.map) m.map.dispose();
              if (m.normalMap) m.normalMap.dispose();
              if (m.roughnessMap) m.roughnessMap.dispose();
              // EXCEPT the shared toon ramp: toonGradientTextureFromPalette
              // caches one DataTexture per (palette, band count) and hands the
              // same instance to every material that asks. Disposing it here
              // would destroy a texture the cache still owns, so the NEXT mount
              // would receive a disposed handle and render untextured. Anything
              // flagged __celShared is cache-owned and must outlive us.
              if (m.gradientMap && !m.gradientMap.userData?.__celShared) m.gradientMap.dispose();
              m.dispose();
            });
          }
        });
      }
    };
    // `renderStyle` / `toonGradient` are read DIRECTLY in this effect now (the
    // medium/low LOD proxy materials pick toon-vs-standard from them), not only
    // through `renderFromDTU`. They were already covered transitively —
    // `renderFromDTU` lists both in its own deps, so its identity changes when
    // they do and this effect re-ran anyway — but leaving them implicit meant
    // the LOD path's correctness depended on an unrelated callback's dep list.
    // Naming them is behaviourally a no-op and makes the dependency real.
  }, [buildings, validationData, viewMode, renderFromDTU, onBuildingClick, renderStyle, toonGradient]);

  return (
    <div
      data-component="building-renderer-3d"
      data-building-count={buildings.length}
      data-view-mode={viewMode}
      style={{ display: 'none' }}
      aria-hidden
    />
  );
}

export { PBR_MATERIAL_CONFIG, stressToColor, validationEmissiveColor };
