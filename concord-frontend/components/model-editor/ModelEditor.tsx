'use client';

/**
 * In-browser 3D model editor. All editing is client-side; the server only
 * stores saved versions and reports optional capabilities. Opened from the
 * 3D viewer / generation result for an owned GLB, or with a local file.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { Bounds, Grid, OrbitControls } from '@react-three/drei';
import { Box3, Box3Helper, Mesh, Vector3, type Texture } from 'three';
import { acceleratedRaycast, MeshBVH } from 'three-mesh-bvh';
import { EditHistory } from '@/lib/model-editor/history';
import {
  boundsDiagonal,
  duplicateOffset,
  laplacianSmooth,
  mirrorNormals,
  mirrorPositions,
  recentreOffset,
  scaleNormals,
  scalePositions,
  sculptBrush,
  splitBySphere,
  translatePositions,
  triangleCount,
  type Axis,
  type BrushMode,
} from '@/lib/model-editor/geometry-ops';
import {
  TEXTURE_SLOTS,
  clonePart,
  colorItemSize,
  declaredSources,
  isLargeModel,
  nextPartId,
  totalTriangles,
  type ModelPart,
  type ModelState,
  type TextureSlot,
} from '@/lib/model-editor/parts';
import { MAX_GLB_BYTES, defaultTextureColorSpace, exportGlb, loadGlbState, loadTexture, partToMesh } from '@/lib/model-editor/scene-io';
import { remapAttribute, simplifyGeometry } from '@/lib/model-editor/simplify';

// BVH-accelerated picking is installed per editor mesh instance only —
// never by monkey-patching Mesh/BufferGeometry prototypes, which would
// leak into every other 3D surface in the app.

export interface ModelEditorProps {
  /** Same-origin GLB URL (owned model / generation result). */
  sourceUrl?: string;
  /** Local GLB bytes (file the user picked). */
  sourceBytes?: ArrayBuffer;
  title?: string;
  parentDtuId?: string;
  parentVersion?: number;
  /** Source bytes came from a local file (licence class unknown). */
  sourceLocalImport?: boolean;
  onClose: () => void;
  onSaved?: (result: { dtuId: string; version: number }) => void;
}

interface OwnedItem { dtuId: string; title: string; url: string; version: number; licenseClass?: string }
interface Capabilities {
  aiRetexture: boolean; aiRemesh: boolean; creditCost: number | null;
  perUserCap: number | null; capWindowDays?: number | null;
  used?: number | null; remaining?: number | null; sparksBalance?: number | null;
}

type ToolTab = 'look' | 'shape' | 'parts' | 'sculpt';

// Double-submit CSRF: cookie-authenticated writes must echo the token.
const csrfHeaders = (): Record<string, string> => {
  const m = document.cookie.match(/csrf_token=([^;]+)/);
  return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {};
};

const btn = 'min-h-11 rounded-md px-3 py-2 text-sm ring-1 ring-white/15 hover:bg-white/10 disabled:opacity-40';
const label = 'block text-xs uppercase tracking-wide text-zinc-400';

export default function ModelEditor(props: ModelEditorProps) {
  const [history, setHistory] = useState<EditHistory<ModelState> | null>(null);
  const [, setTick] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<ToolTab>('look');
  const [status, setStatus] = useState<string>('Loading model…');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [textures, setTextures] = useState<Record<string, Texture>>({});
  const [ownedModels, setOwnedModels] = useState<OwnedItem[] | null>(null);
  const [ownedTextures, setOwnedTextures] = useState<OwnedItem[] | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [aiConfirm, setAiConfirm] = useState<'retexture' | 'remesh' | null>(null);
  const [brushMode, setBrushMode] = useState<BrushMode>('pull');
  // Brush size/strength are percentages of the model's diagonal, so the
  // same settings behave the same on a 2 cm trinket and a 200 m building.
  const [brushRadiusPct, setBrushRadiusPct] = useState(15);
  const [brushStrengthPct, setBrushStrengthPct] = useState(3);
  const [splitRadiusPct, setSplitRadiusPct] = useState(25);
  const [currentParent, setCurrentParent] = useState<{ dtuId: string; version: number } | null>(
    props.parentDtuId ? { dtuId: props.parentDtuId, version: props.parentVersion ?? 1 } : null,
  );
  const [smoothStrength, setSmoothStrength] = useState(0.5);
  const [simplifyRatio, setSimplifyRatio] = useState(0.5);
  const [scaleFactors, setScaleFactors] = useState<[number, number, number]>([1, 1, 1]);
  const sculpting = useRef(false);
  const strokeBase = useRef<ModelState | null>(null);

  const state = history?.state ?? null;
  const selected = state?.parts.find((p) => p.id === selectedId) ?? state?.parts[0] ?? null;

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const commit = useCallback((next: ModelState, coalesceKey?: string) => {
    setHistory((h) => {
      if (!h) return h;
      h.push(next, coalesceKey ? { coalesceKey } : {});
      return h;
    });
    refresh();
  }, [refresh]);

  /** Replace one part (geometry arrays are never mutated in place). */
  const commitPart = useCallback((partId: string, next: ModelPart, coalesceKey?: string) => {
    if (!state) return;
    commit({ parts: state.parts.map((p) => (p.id === partId ? next : p)) }, coalesceKey);
  }, [state, commit]);

  // Load the source model.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let bytes = props.sourceBytes;
        if (!bytes && props.sourceUrl) {
          const res = await fetch(props.sourceUrl, { credentials: 'include' });
          if (!res.ok) throw new Error(`Could not load the model (${res.status}).`);
          bytes = await res.arrayBuffer();
        }
        if (!bytes) throw new Error('No model was provided.');
        const loaded = await loadGlbState(bytes);
        if (props.sourceBytes || props.sourceLocalImport) {
          for (const part of loaded.parts) part.localImport = true;
        }
        if (cancelled) return;
        if (!loaded.parts.length) throw new Error('This file contains no mesh parts.');
        setHistory(new EditHistory(loaded));
        setSelectedId(loaded.parts[0].id);
        setStatus('');
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load the model.');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Optional capabilities + owned pickers. Failures leave honest empty states.
  useEffect(() => {
    fetch('/api/model-editor/capabilities', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => { if (c?.ok) setCapabilities(c); })
      .catch(() => {});
    fetch('/api/model-editor/owned?kind=model', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => setOwnedModels(c?.ok ? c.items : []))
      .catch(() => setOwnedModels([]));
    fetch('/api/model-editor/owned?kind=texture', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => setOwnedTextures(c?.ok ? c.items : []))
      .catch(() => setOwnedTextures([]));
  }, []);

  // Resolve part textures (every slot) for rendering/export. Keyed by
  // slot + channel + colour space: the same image used as a colour map
  // and as a normal map is two different textures.
  const textureKeyFor = (part: ModelPart, slot: TextureSlot) => {
    const url = part.material.textures[slot];
    if (!url) return '';
    const channel = part.material.textureChannels?.[slot] ?? 0;
    const colorSpace = part.material.textureColorSpaces?.[slot] ?? defaultTextureColorSpace(slot);
    return `${slot}|${channel}|${colorSpace}|${url}`;
  };
  useEffect(() => {
    if (!state) return;
    for (const part of state.parts) {
      for (const slot of TEXTURE_SLOTS) {
        const url = part.material.textures[slot];
        const key = textureKeyFor(part, slot);
        if (url && key && !textures[key]) {
          loadTexture(url, {
            channel: part.material.textureChannels?.[slot] ?? 0,
            colorSpace: part.material.textureColorSpaces?.[slot] ?? defaultTextureColorSpace(slot),
          })
            .then((tex) => setTextures((prev) => ({ ...prev, [key]: tex })))
            .catch(() => setError('That texture image could not be loaded.'));
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, textures]);

  const modelDiagonal = useMemo(() => {
    if (!state) return 1;
    const all = state.parts.flatMap((part) => [boundsDiagonal(part.positions)]);
    return Math.max(...all, 1e-6);
  }, [state]);
  const brushRadius = (brushRadiusPct / 100) * modelDiagonal;
  const brushStrength = (brushStrengthPct / 100) * modelDiagonal;

  const [meshCache] = useState(() => new Map<string, { part: ModelPart; textureKey: string; mesh: Mesh }>());
  const meshes = useMemo(() => {
    if (!state) return [];
    const seen = new Set<string>();
    const out = state.parts.map((part) => {
      seen.add(part.id);
      const textureKey = TEXTURE_SLOTS.map((slot) => textureKeyFor(part, slot)).join('|');
      const cached = meshCache.get(part.id);
      const texturesReady = TEXTURE_SLOTS.every(
        (slot) => !part.material.textures[slot] || textures[textureKeyFor(part, slot)],
      );
      // Rebuild (and re-BVH) only the part whose geometry/material/texture
      // actually changed — a sculpt dab on one part must not rebuild all.
      if (cached && cached.part === part && cached.textureKey === textureKey && texturesReady) {
        return cached.mesh;
      }
      // Sculpt/undo path: same topology and material, only positions
      // moved. Update the position attribute in place and refit the BVH
      // instead of rebuilding geometry + BVH from scratch every dab.
      if (cached && cached.textureKey === textureKey && texturesReady
        && cached.part.indices === part.indices
        && cached.part.material === part.material
        && cached.part.positions.length === part.positions.length) {
        const geometry = cached.mesh.geometry;
        const posAttr = geometry.getAttribute('position');
        (posAttr.array as Float32Array).set(part.positions);
        posAttr.needsUpdate = true;
        if (part.normals && part.normals.length === part.positions.length) {
          const normalAttr = geometry.getAttribute('normal');
          if (normalAttr) {
            (normalAttr.array as Float32Array).set(part.normals);
            normalAttr.needsUpdate = true;
          } else {
            geometry.computeVertexNormals();
          }
        } else {
          geometry.computeVertexNormals();
        }
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        (geometry as unknown as { boundsTree?: MeshBVH }).boundsTree?.refit();
        cached.mesh.visible = part.visible;
        cached.mesh.name = part.name;
        meshCache.set(part.id, { part, textureKey, mesh: cached.mesh });
        return cached.mesh;
      }
      if (cached) {
        cached.mesh.geometry.dispose();
        (cached.mesh.material as { dispose?: () => void }).dispose?.();
      }
      const slotTextures: Partial<Record<TextureSlot, Texture | null>> = {};
      for (const slot of TEXTURE_SLOTS) {
        slotTextures[slot] = part.material.textures[slot]
          ? textures[textureKeyFor(part, slot)] ?? null
          : null;
      }
      const mesh = partToMesh(part, slotTextures);
      (mesh.geometry as unknown as { boundsTree: MeshBVH }).boundsTree = new MeshBVH(mesh.geometry);
      mesh.raycast = acceleratedRaycast;
      mesh.userData.partId = part.id;
      meshCache.set(part.id, { part, textureKey, mesh });
      return mesh;
    });
    for (const [id, entry] of meshCache) {
      if (!seen.has(id)) {
        entry.mesh.geometry.dispose();
        (entry.mesh.material as { dispose?: () => void }).dispose?.();
        meshCache.delete(id);
      }
    }
    return out;
  }, [state, textures]);

  // Selection is a bounding-box outline, never a material tint: the
  // part's real colour and emissive stay exactly as authored.
  const selectionBox = useMemo(() => {
    if (!selected) return null;
    const box = new Box3();
    const v = new Vector3();
    for (let i = 0; i < selected.positions.length; i += 3) {
      box.expandByPoint(v.set(selected.positions[i], selected.positions[i + 1], selected.positions[i + 2]));
    }
    if (box.isEmpty()) return null;
    return new Box3Helper(box, 0x38bdf8);
  }, [selected]);

  const undo = () => { history?.undo(); refresh(); };
  const redo = () => { history?.redo(); refresh(); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history]);

  const applyBrush = (event: ThreeEvent<PointerEvent>) => {
    if (!state || !selected) return;
    const partId = (event.object as Mesh).userData.partId as string;
    const part = state.parts.find((p) => p.id === partId);
    if (!part || !event.face) return;
    const normal = event.face.normal;
    const nextPositions = sculptBrush(part.positions, part.indices, {
      mode: brushMode,
      centre: [event.point.x, event.point.y, event.point.z],
      normal: [normal.x, normal.y, normal.z],
      radius: brushRadius,
      strength: brushMode === 'smooth' || brushMode === 'flatten' ? Math.min(1, brushStrengthPct / 10) : brushStrength,
    });
    const nextPart = { ...part, positions: nextPositions, normals: null };
    // Transient during the stroke; one history entry on pointer-up.
    history?.replaceCurrent({ parts: state.parts.map((p) => (p.id === partId ? nextPart : p)) });
    refresh();
  };

  const onMeshPointerDown = (event: ThreeEvent<PointerEvent>) => {
    const partId = (event.object as Mesh).userData.partId as string;
    setSelectedId(partId);
    if (tab === 'sculpt' && state) {
      event.stopPropagation();
      const native = event as unknown as PointerEvent & { target?: Element };
      try { native.target?.setPointerCapture?.(native.pointerId); } catch { /* capture is best-effort */ }
      sculpting.current = true;
      strokeBase.current = state;
      applyBrush(event);
    }
  };

  const onMeshPointerMove = (event: ThreeEvent<PointerEvent>) => {
    if (!sculpting.current || tab !== 'sculpt') return;
    // A release the canvas never saw (pointer cancelled, released
    // outside, window blurred) must not leave a stuck stroke that keeps
    // sculpting on the next hover.
    if ((event as unknown as PointerEvent).buttons === 0) {
      endStroke();
      return;
    }
    applyBrush(event);
  };

  const endStroke = useCallback(() => {
    if (!sculpting.current || !history || !strokeBase.current) return;
    sculpting.current = false;
    const finalState = history.state;
    const base = strokeBase.current;
    strokeBase.current = null;
    if (finalState === base) return;
    // The whole stroke is a single undo step.
    history.replaceCurrent(base);
    history.push(finalState);
    setStatus('Sculpt stroke applied. Undo reverts the whole stroke.');
    refresh();
  }, [history, refresh]);

  // Pointer capture can be lost (cancel, release outside the canvas,
  // focus loss): end the stroke on any of those, wherever they land.
  useEffect(() => {
    const end = () => endStroke();
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
    };
  }, [endStroke]);

  // Every save declares what went into it — merged records, texture
  // records, local-file content — so the server can enforce the most
  // restrictive licence class. The parent advances after each save, so
  // versions chain instead of forking off the original every time.
  const sourceHeaders = (): Record<string, string> => {
    if (!state) return {};
    const declared = declaredSources(state);
    // The server rejects >64 declared sources outright (never truncates,
    // which would drop a licence class); say so before uploading.
    if (declared.mergedSourceIds.length > 64 || declared.textureSourceIds.length > 64) {
      throw new Error('Too many merged/texture sources to declare (over 64). Save in stages instead.');
    }
    const headers: Record<string, string> = {};
    if (currentParent) {
      headers['x-parent-dtu-id'] = currentParent.dtuId;
      headers['x-parent-version'] = String(currentParent.version);
    }
    if (declared.mergedSourceIds.length) headers['x-merged-source-ids'] = declared.mergedSourceIds.join(',');
    if (declared.textureSourceIds.length) headers['x-texture-source-ids'] = declared.textureSourceIds.join(',');
    if (declared.localImport) headers['x-local-import'] = '1';
    return headers;
  };

  const saveVersion = async () => {
    if (!state) return;
    setBusy(true);
    setError(null);
    try {
      const glb = await exportGlb(state);
      const res = await fetch('/api/model-editor/save-version', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'model/gltf-binary',
          ...csrfHeaders(),
          ...sourceHeaders(),
          'x-title': props.title || 'Edited model',
        },
        body: glb,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Save failed (${res.status}).`);
      setCurrentParent({ dtuId: data.dtuId, version: data.version });
      setStatus(currentParent
        ? `Saved as version ${data.version}. The original is unchanged.`
        : 'Saved to your models.');
      props.onSaved?.({ dtuId: data.dtuId, version: data.version });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!state) return;
    const glb = await exportGlb(state);
    const url = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(props.title || 'model').replace(/[^\w-]+/g, '-')}.glb`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const mergeGlb = async (
    bytes: ArrayBuffer,
    name: string,
    source: { dtuId?: string; localImport?: boolean } = {},
  ) => {
    if (!state) return;
    try {
      const loaded = await loadGlbState(bytes);
      if (!loaded.parts.length) { setError('That file contains no mesh parts.'); return; }
      const renamed = loaded.parts.map((p) => ({
        ...p,
        name: `${name}: ${p.name}`,
        sourceDtuId: source.dtuId ?? null,
        localImport: Boolean(source.localImport),
      }));
      commit({ parts: [...state.parts, ...renamed] });
      setStatus(`Merged ${renamed.length} part${renamed.length === 1 ? '' : 's'} from ${name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That model could not be merged.');
    }
  };

  const runAi = async (op: 'retexture' | 'remesh') => {
    if (!state || !capabilities || !currentParent) return;
    setAiConfirm(null);
    setBusy(true);
    setError(null);
    try {
      const glb = await exportGlb(state);
      const res = await fetch(`/api/model-editor/ai/${op}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'model/gltf-binary',
          ...csrfHeaders(),
          ...sourceHeaders(),
          'x-confirm-credit-cost': String(capabilities.creditCost ?? ''),
          'x-title': props.title || 'Edited model',
        },
        body: glb,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Operation failed (${res.status}).`);
      // The saved version is an artifact record; the server returns the
      // stream URL that actually serves it.
      const reload = await fetch(data.url || `/api/artifact/${data.dtuId}/stream`, { credentials: 'include' });
      if (!reload.ok) throw new Error('The result was saved but could not be loaded back.');
      const loaded = await loadGlbState(await reload.arrayBuffer());
      commit(loaded);
      setCurrentParent({ dtuId: data.dtuId, version: data.version });
      setSelectedId(loaded.parts[0]?.id ?? null);
      setStatus(`Done. Saved as version ${data.version}.`);
      props.onSaved?.({ dtuId: data.dtuId, version: data.version });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const triangles = state ? totalTriangles(state) : 0;
  const large = state ? isLargeModel(state) : false;

  return (
    <div role="dialog" aria-label="Edit model" className="fixed inset-0 z-[70] flex flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">Edit model{props.title ? ` — ${props.title}` : ''}</h2>
        <span className="text-xs text-zinc-400" data-testid="triangle-count">{triangles.toLocaleString()} triangles</span>
        <button type="button" className={btn} onClick={undo} disabled={!history?.canUndo}>Undo</button>
        <button type="button" className={btn} onClick={redo} disabled={!history?.canRedo}>Redo</button>
        <button type="button" className={btn} onClick={download} disabled={!state || busy}>Download GLB</button>
        <button type="button" className={`${btn} bg-sky-600 ring-sky-500 hover:bg-sky-500`} onClick={saveVersion} disabled={!state || busy}>
          {currentParent ? 'Save new version' : 'Save to my models'}
        </button>
        <button type="button" className={btn} onClick={props.onClose}>Close</button>
      </header>

      {large && (
        <div className="flex flex-wrap items-center gap-2 bg-amber-950 px-3 py-2 text-sm text-amber-200" role="alert">
          <span>This model has over 500,000 triangles and may be slow on some devices.</span>
          <button type="button" className={btn} onClick={() => setTab('shape')}>Simplify first</button>
        </div>
      )}
      {error && <div className="bg-red-950 px-3 py-2 text-sm text-red-200" role="alert">{error}</div>}
      {status && <div className="px-3 py-1 text-sm text-zinc-300" aria-live="polite">{status}</div>}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-[45vh] flex-1 md:min-h-0" data-testid="editor-canvas-wrap">
          {state ? (
            <Canvas camera={{ position: [2.4, 1.8, 2.4], fov: 45 }} dpr={[1, 2]} onPointerUp={endStroke} onPointerCancel={endStroke} onPointerLeave={endStroke}>
              <ambientLight intensity={0.7} />
              <directionalLight position={[4, 6, 3]} intensity={1.6} />
              <Bounds fit clip observe margin={1.25}>
                <group>
                  {meshes.map((mesh) => (
                    <primitive
                      key={mesh.userData.partId}
                      object={mesh}
                      onPointerDown={onMeshPointerDown}
                      onPointerMove={onMeshPointerMove}
                    />
                  ))}
                  {selectionBox ? <primitive object={selectionBox} /> : null}
                </group>
              </Bounds>
              <Grid args={[10, 10]} cellColor="#3f3f46" sectionColor="#52525b" fadeDistance={30} />
              <OrbitControls makeDefault enabled={tab !== 'sculpt'} />
            </Canvas>
          ) : (
            <p className="p-6 text-sm text-zinc-400">{error ? 'The model could not be opened.' : 'Loading model…'}</p>
          )}
        </div>

        <aside className="min-h-0 w-full flex-1 overflow-y-auto border-t border-white/10 p-3 md:w-80 md:flex-none md:border-l md:border-t-0">
          <div className="mb-3 flex gap-1" role="tablist" aria-label="Editor tools">
            {(['look', 'shape', 'parts', 'sculpt'] as ToolTab[]).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={`${btn} flex-1 capitalize ${tab === t ? 'bg-white/15' : ''}`}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>

          {state && selected && tab === 'look' && (
            <section className="space-y-4">
              <div>
                <span className={label}>Part</span>
                <p className="text-sm">{selected.name} · {triangleCount(selected.indices).toLocaleString()} triangles</p>
              </div>
              <div>
                <label className={label} htmlFor="me-color">Colour</label>
                <input
                  id="me-color"
                  type="color"
                  className="h-11 w-full cursor-pointer rounded bg-transparent"
                  value={selected.material.color}
                  onChange={(e) => commitPart(selected.id, { ...selected, material: { ...selected.material, color: e.target.value } }, `color:${selected.id}`)}
                />
              </div>
              {(['roughness', 'metalness', 'opacity'] as const).map((key) => (
                <div key={key}>
                  <label className={label} htmlFor={`me-${key}`}>{key}: {selected.material[key].toFixed(2)}</label>
                  <input
                    id={`me-${key}`}
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    className="h-11 w-full"
                    value={selected.material[key]}
                    onChange={(e) => commitPart(selected.id, { ...selected, material: { ...selected.material, [key]: Number(e.target.value), ...(key === 'opacity' ? { transparent: Number(e.target.value) < 1 } : {}) } }, `${key}:${selected.id}`)}
                  />
                </div>
              ))}
              <div>
                <label className={label} htmlFor="me-emissive">Emissive</label>
                <input
                  id="me-emissive"
                  type="color"
                  className="h-11 w-full cursor-pointer rounded bg-transparent"
                  value={selected.material.emissive}
                  onChange={(e) => commitPart(selected.id, { ...selected, material: { ...selected.material, emissive: e.target.value } }, `emissive:${selected.id}`)}
                />
                <label className={label} htmlFor="me-side">Side</label>
                <select
                  id="me-side"
                  className="h-11 w-full rounded bg-white/5 px-2 ring-1 ring-white/15"
                  value={selected.material.side}
                  onChange={(e) => commitPart(selected.id, { ...selected, material: { ...selected.material, side: e.target.value as ModelPart['material']['side'] } })}
                >
                  <option value="front">Front</option>
                  <option value="back">Back</option>
                  <option value="double">Double-sided</option>
                </select>
              </div>
              <div>
                <span className={label}>Texture (your uploads)</span>
                {ownedTextures === null && <p className="text-sm text-zinc-400">Loading your images…</p>}
                {ownedTextures !== null && ownedTextures.length === 0 && (
                  <p className="text-sm text-zinc-400">No uploaded images yet. Pick one below.</p>
                )}
                <div className="mt-1 flex flex-wrap gap-1">
                  {(ownedTextures ?? []).map((item) => (
                    <button
                      key={item.dtuId}
                      type="button"
                      className={btn}
                      onClick={() => commitPart(selected.id, { ...selected, material: { ...selected.material,
                        textures: { ...selected.material.textures, map: item.url },
                        textureSourceIds: { ...selected.material.textureSourceIds, map: item.dtuId },
                        textureLocalImport: false } })}
                    >
                      {item.title}{item.licenseClass && item.licenseClass !== 'tradeable' ? ` (${item.licenseClass})` : ''}
                    </button>
                  ))}
                </div>
                <label className={`${btn} mt-2 inline-block cursor-pointer`}>
                  Use an image file
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) commitPart(selected.id, { ...selected, material: { ...selected.material,
                        textures: { ...selected.material.textures, map: URL.createObjectURL(file) },
                        textureSourceIds: { ...selected.material.textureSourceIds, map: null },
                        textureChannels: { ...selected.material.textureChannels, map: 0 },
                        textureColorSpaces: { ...selected.material.textureColorSpaces, map: 'srgb' },
                        textureLocalImport: true } });
                    }}
                  />
                </label>
                {selected.material.textures.map && (
                  <button
                    type="button"
                    className={`${btn} ml-2`}
                    onClick={() => commitPart(selected.id, { ...selected, material: { ...selected.material,
                      textures: { ...selected.material.textures, map: undefined },
                      textureSourceIds: { ...selected.material.textureSourceIds, map: null },
                      textureLocalImport: false } })}
                  >
                    Remove texture
                  </button>
                )}
                {!selected.uvs && <p className="mt-1 text-xs text-zinc-400">This part has no UV map, so a texture cannot be shown on it.</p>}
              </div>
            </section>
          )}

          {state && selected && tab === 'shape' && (
            <section className="space-y-4">
              <div>
                <span className={label}>Scale (x / y / z)</span>
                <div className="flex gap-2">
                  {[0, 1, 2].map((axis) => (
                    <input
                      key={axis}
                      aria-label={`Scale ${'xyz'[axis]}`}
                      type="number"
                      step={0.1}
                      min={0.01}
                      className="h-11 w-full rounded bg-white/5 px-2 ring-1 ring-white/15"
                      value={scaleFactors[axis]}
                      onChange={(e) => {
                        const next = [...scaleFactors] as [number, number, number];
                        next[axis] = Number(e.target.value) || 1;
                        setScaleFactors(next);
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className={`${btn} mt-2`}
                  onClick={() => commitPart(selected.id, { ...selected, positions: scalePositions(selected.positions, scaleFactors), normals: scaleNormals(selected.normals, scaleFactors) })}
                >
                  Apply scale
                </button>
              </div>
              <div>
                <span className={label}>Mirror</span>
                <div className="flex gap-1">
                  {([0, 1, 2] as Axis[]).map((axis) => (
                    <button
                      key={axis}
                      type="button"
                      className={`${btn} flex-1`}
                      onClick={() => {
                        const mirrored = mirrorPositions(selected.positions, selected.indices, axis);
                        commitPart(selected.id, { ...selected, ...mirrored, normals: mirrorNormals(selected.normals, axis) });
                      }}
                    >
                      Mirror {'XYZ'[axis]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  className={`${btn} flex-1`}
                  onClick={() => commitPart(selected.id, { ...selected, positions: translatePositions(selected.positions, recentreOffset(selected.positions, false)) })}
                >
                  Recentre pivot
                </button>
                <button
                  type="button"
                  className={`${btn} flex-1`}
                  onClick={() => commitPart(selected.id, { ...selected, positions: translatePositions(selected.positions, recentreOffset(selected.positions, true)) })}
                >
                  Ground pivot
                </button>
              </div>
              <div>
                <label className={label} htmlFor="me-smooth">Smooth strength: {smoothStrength.toFixed(2)}</label>
                <input id="me-smooth" type="range" min={0} max={1} step={0.05} className="h-11 w-full" value={smoothStrength}
                  onChange={(e) => setSmoothStrength(Number(e.target.value))} />
                <button
                  type="button"
                  className={btn}
                  onClick={() => commitPart(selected.id, { ...selected, positions: laplacianSmooth(selected.positions, selected.indices, smoothStrength, 3), normals: null })}
                >
                  Smooth part
                </button>
              </div>
              <div>
                <label className={label} htmlFor="me-simplify">
                  Simplify to {Math.round(simplifyRatio * 100)}% · about {Math.round(triangleCount(selected.indices) * simplifyRatio).toLocaleString()} triangles
                </label>
                <input id="me-simplify" type="range" min={0.05} max={1} step={0.05} className="h-11 w-full" value={simplifyRatio}
                  onChange={(e) => setSimplifyRatio(Number(e.target.value))} />
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = await simplifyGeometry(selected.positions, selected.indices, simplifyRatio);
                      commitPart(selected.id, {
                        ...selected,
                        positions: result.positions,
                        indices: result.indices,
                        normals: remapAttribute(selected.normals, result.remap, 3),
                        uvs: remapAttribute(selected.uvs, result.remap, 2),
                        uv1s: remapAttribute(selected.uv1s ?? null, result.remap, 2),
                        colors: remapAttribute(selected.colors, result.remap, colorItemSize(selected)),
                      });
                      setStatus(`Simplified to ${triangleCount(result.indices).toLocaleString()} triangles.`);
                    } catch {
                      setError('Simplify could not run on this part.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Simplify part
                </button>
              </div>
            </section>
          )}

          {state && tab === 'parts' && (
            <section className="space-y-3">
              <ul className="space-y-1">
                {state.parts.map((part) => (
                  <li key={part.id} className={`rounded-md p-2 ring-1 ${selected?.id === part.id ? 'ring-sky-500' : 'ring-white/10'}`}>
                    <button type="button" className="min-h-11 w-full text-left text-sm" onClick={() => setSelectedId(part.id)}>
                      {part.name} · {triangleCount(part.indices).toLocaleString()} triangles{part.visible ? '' : ' · hidden'}
                    </button>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={btn} onClick={() => commitPart(part.id, { ...part, visible: !part.visible })}>
                        {part.visible ? 'Hide' : 'Show'}
                      </button>
                      <button
                        type="button"
                        className={btn}
                        onClick={() => {
                          const copy = clonePart(part);
                          copy.id = nextPartId();
                          copy.name = `${part.name} copy`;
                          copy.positions = translatePositions(copy.positions, duplicateOffset(copy.positions));
                          commit({ parts: [...state.parts, copy] });
                          setSelectedId(copy.id);
                        }}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className={btn}
                        disabled={state.parts.length <= 1}
                        onClick={() => commit({ parts: state.parts.filter((p) => p.id !== part.id) })}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {selected && (
                <div>
                  <span className={label}>Split selected part</span>
                  <p className="text-xs text-zinc-400">Splits triangles near the part centre into their own part.</p>
                  <label className={label} htmlFor="me-split-radius">
                    Split radius: {splitRadiusPct}% of model size ({((splitRadiusPct / 100) * modelDiagonal).toFixed(2)})
                  </label>
                  <input id="me-split-radius" type="range" min={1} max={100} step={1} className="h-11 w-full"
                    value={splitRadiusPct} onChange={(e) => setSplitRadiusPct(Number(e.target.value))} />
                  <button
                    type="button"
                    className={`${btn} mt-1`}
                    onClick={() => {
                      const centreOffset = recentreOffset(selected.positions, false);
                      const centre: [number, number, number] = [-centreOffset[0], -centreOffset[1], -centreOffset[2]];
                      const { inside, outside } = splitBySphere(
                        selected.positions, selected.indices, centre,
                        (splitRadiusPct / 100) * modelDiagonal,
                        { normals: selected.normals, uvs: selected.uvs, uv1s: selected.uv1s ?? null, colors: selected.colors, colorItemSize: colorItemSize(selected) },
                      );
                      if (!inside.indices.length || !outside.indices.length) {
                        setError('Nothing split at that radius. Adjust the split radius and try again.');
                        return;
                      }
                      const rest: ModelPart = { ...selected, ...outside };
                      const split: ModelPart = {
                        ...selected,
                        ...inside,
                        id: nextPartId(),
                        name: `${selected.name} (split)`,
                      };
                      commit({ parts: state.parts.flatMap((p) => (p.id === selected.id ? [rest, split] : [p])) });
                      setSelectedId(split.id);
                    }}
                  >
                    Split selection into own part
                  </button>
                </div>
              )}
              <div>
                <span className={label}>Merge another of your models</span>
                {ownedModels === null && <p className="text-sm text-zinc-400">Loading your models…</p>}
                {ownedModels !== null && ownedModels.length === 0 && (
                  <p className="text-sm text-zinc-400">No saved models yet. Pick a GLB file below.</p>
                )}
                <div className="mt-1 flex flex-wrap gap-1">
                  {(ownedModels ?? []).filter((m) => m.dtuId !== currentParent?.dtuId).map((item) => (
                    <button
                      key={item.dtuId}
                      type="button"
                      className={btn}
                      onClick={async () => {
                        const res = await fetch(item.url, { credentials: 'include' });
                        if (!res.ok) { setError('That model could not be loaded.'); return; }
                        await mergeGlb(await res.arrayBuffer(), item.title, { dtuId: item.dtuId });
                      }}
                    >
                      {item.title}{item.licenseClass && item.licenseClass !== 'tradeable' ? ` (${item.licenseClass})` : ''}
                    </button>
                  ))}
                </div>
                <label className={`${btn} mt-2 inline-block cursor-pointer`}>
                  Merge a GLB file
                  <input
                    type="file"
                    accept=".glb,model/gltf-binary"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > MAX_GLB_BYTES) {
                        setError(`That file is larger than ${MAX_GLB_BYTES / (1024 * 1024)} MB and cannot be merged.`);
                        return;
                      }
                      await mergeGlb(await file.arrayBuffer(), file.name.replace(/\.glb$/i, ''), { localImport: true });
                    }}
                  />
                </label>
              </div>
            </section>
          )}

          {state && tab === 'sculpt' && (
            <section className="space-y-4">
              <div className="flex gap-1" role="group" aria-label="Brush mode">
                {(['push', 'pull', 'smooth', 'flatten'] as BrushMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={brushMode === mode}
                    className={`${btn} flex-1 capitalize ${brushMode === mode ? 'bg-white/15' : ''}`}
                    onClick={() => setBrushMode(mode)}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <div>
                <label className={label} htmlFor="me-radius">
                  Brush radius: {brushRadiusPct}% of model size ({brushRadius.toFixed(2)})
                </label>
                <input id="me-radius" type="range" min={1} max={60} step={1} className="h-11 w-full" value={brushRadiusPct}
                  onChange={(e) => setBrushRadiusPct(Number(e.target.value))} />
              </div>
              <div>
                <label className={label} htmlFor="me-strength">
                  Brush strength: {brushStrengthPct}% of model size ({brushStrength.toFixed(3)})
                </label>
                <input id="me-strength" type="range" min={0.5} max={20} step={0.5} className="h-11 w-full" value={brushStrengthPct}
                  onChange={(e) => setBrushStrengthPct(Number(e.target.value))} />
              </div>
              <p className="text-xs text-zinc-400">Drag on the model to sculpt. Orbit is paused while this tab is open; each stroke is one undo step.</p>
            </section>
          )}

          {capabilities && (capabilities.aiRetexture || capabilities.aiRemesh) && currentParent && (
            <section className="mt-6 space-y-2 border-t border-white/10 pt-4">
              <span className={label}>Assisted operations</span>
              <div className="flex gap-1">
                {capabilities.aiRetexture && (
                  <button type="button" className={`${btn} flex-1`} disabled={busy} onClick={() => setAiConfirm('retexture')}>
                    Retexture
                  </button>
                )}
                {capabilities.aiRemesh && (
                  <button type="button" className={`${btn} flex-1`} disabled={busy} onClick={() => setAiConfirm('remesh')}>
                    Remesh
                  </button>
                )}
              </div>
              {aiConfirm && (
                <div className="rounded-md bg-white/5 p-3 text-sm ring-1 ring-white/15" role="alertdialog" aria-label="Confirm credit cost">
                  <p>
                    This {aiConfirm} operation costs {capabilities.creditCost} Sparks
                    {capabilities.sparksBalance !== null && capabilities.sparksBalance !== undefined
                      ? ` (your balance: ${capabilities.sparksBalance})` : ''}
                    {capabilities.perUserCap
                      ? `, limit ${capabilities.perUserCap} per ${capabilities.capWindowDays ?? 30} days${capabilities.remaining !== null && capabilities.remaining !== undefined ? `, ${capabilities.remaining} left` : ''}`
                      : ''}.
                    Charged only if it succeeds. The result is saved as a new version; the original is unchanged.
                  </p>
                  <div className="mt-2 flex gap-1">
                    <button type="button" className={`${btn} bg-sky-600 ring-sky-500`} onClick={() => runAi(aiConfirm)}>
                      Confirm and run
                    </button>
                    <button type="button" className={btn} onClick={() => setAiConfirm(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
