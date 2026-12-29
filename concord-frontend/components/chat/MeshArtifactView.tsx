'use client';

/**
 * MeshArtifactView — the 3D model a ConKay design or generate_3d returns.
 * CAD layouts are 1 unit = 1 mm. A media URL is a GLB already in those
 * units. Inline positions that are still metres are scaled for display.
 * A TRELLIS mesh with no requested size stays unitless.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Boxes, ChevronDown, ChevronUp, Crosshair, Eye, EyeOff } from 'lucide-react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bounds, ContactShadows, Edges, Environment, Grid, Lightformer, Line, OrbitControls, type EdgesRef } from '@react-three/drei';
import { Box3, BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Plane, Raycaster, Vector2, Vector3, type Group, type Material, type MeshBasicMaterial, PerspectiveCamera } from 'three';
import { boundsOf, dimensionCallouts, revealProgress, type Bounds3, type DimensionCallout } from '@/lib/mesh/dimension-callouts';
import { dimensionLabel, displayScale, gridStep, isUnitless, scaleBarLength, spanMm, type MeshSize } from '@/lib/mesh/scale-readout';
import {
  applySectionClip, massLabel, measureDistance, partVisibility, pushMeasurePoint, sectionAt, STEP_EXPORT, VIEW_DIRECTION, visibleIndices,
  PART_STATUS_COLOR, type ClipObject, type PartCheckStatus, type PartRange, type StandardView, type Vec3,
} from '@/lib/mesh/engineering-view';
import { meshToGlb, meshToStep, meshToStl } from '@/lib/mesh/mesh-export';
import { boundsSpan, distanceToFrame, fitCameraToBounds, modelIdentityKey } from '@/lib/conkay/camera-fit';
import dynamic from 'next/dynamic';

const ModelEditor = dynamic(() => import('@/components/model-editor/ModelEditor'), { ssr: false });

export interface MeshArtifact extends MeshSize {
  positions?: number[];
  indices?: number[];
  /** Private media stream, `/api/media/:id/stream`. Cookies go with the GLB fetch. */
  url?: string;
  color?: string | null;
  title?: string;
  partList?: Array<{ name: string; size_mm?: number[] | { x?: number; y?: number; z?: number }; nodeName?: string }>;
  partRanges?: PartRange[];
  engineering?: { massKg?: number | null; massNote?: string | null };
  /** A ConKay build: each part's worst check (by node id) colours it, and parts can be picked. */
  partStatus?: Record<string, PartCheckStatus>;
  /**
   * The build is planned and its solvers are still running: parts with no
   * status yet draw as a wireframe blueprint, and each part takes its colour
   * when its check arrives (a real `checked` stage, never a timer).
   */
  blueprint?: boolean;
  /** Small screens: the model alone, as large as it fits; no toolbar, sizes or dimension lines over it. */
  bare?: boolean;
  /** Dimension lines on from the start (the Dims button turns them on and off). */
  startWithDims?: boolean;
  selectedPart?: string | null;
  onPickPart?: (id: string | null) => void;
  /** Container classes; defaults to the chat card size. */
  className?: string;
  testId?: string;
  /** Show the viewer's own parts panel (hide / isolate / pick). A host that docks its own parts list turns it off. */
  partsPanel?: boolean;
  /** Extra control for the parts panel header, e.g. the Workshop's "Back to study". */
  partsHeader?: ReactNode;
  /** Owned model record behind `url`; enables saving edited versions. */
  dtuId?: string;
  version?: number;
}

const MEDIA_URL = /^\/api\/media\/[^/]+\/stream$/;

function sizeText(size: number[] | { x?: number; y?: number; z?: number } | undefined): string {
  if (Array.isArray(size)) return size.join('×');
  if (size && typeof size === 'object' && size.x != null && size.y != null && size.z != null) {
    return `${size.x}×${size.y}×${size.z}`;
  }
  return '';
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function Part({ positions, indices, color, scale, clip, selected, onPick, testId, wire, offset }: {
  positions: number[]; indices: number[]; color?: string | null; scale: number; clip: Plane[]; offset?: [number, number, number];
  selected?: boolean; onPick?: () => void; testId?: string;
  /** Blueprint: planned but not yet checked, drawn as outline edges over a faint fill. */
  wire?: boolean;
}) {
  const geometry = useMemo(() => {
    const src = scale === 1 ? positions : positions.map((n) => n * scale);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(src), 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [positions, indices, scale]);
  // Blueprint → solid: the reveal starts only when this part's real check
  // arrives (wire flips to false). The frame loop just reads revealProgress.
  const [revealing, setRevealing] = useState(false);
  const wasWire = useRef(!!wire);
  const start = useRef<number | null>(null);
  const solidMat = useRef<MeshStandardMaterial>(null);
  const wireMat = useRef<MeshBasicMaterial>(null);
  const wireEdges = useRef<EdgesRef>(null);
  useEffect(() => {
    if (wasWire.current && !wire && !prefersReducedMotion()) {
      start.current = null;
      setRevealing(true);
    }
    wasWire.current = !!wire;
  }, [wire]);
  useFrame((state) => {
    if (!revealing) return;
    if (start.current == null) start.current = state.clock.elapsedTime;
    const p = revealProgress(state.clock.elapsedTime - start.current);
    if (solidMat.current) solidMat.current.opacity = p;
    if (wireMat.current) wireMat.current.opacity = 0.08 * (1 - p);
    if (wireEdges.current?.material) wireEdges.current.material.opacity = 0.9 * (1 - p);
    if (p >= 1) setRevealing(false);
  });
  const showWire = !!wire || revealing;
  return (
    <group position={offset}>
      {!wire && (
        <mesh geometry={geometry} name={testId} castShadow
          onClick={onPick ? (e) => { e.stopPropagation(); onPick(); } : undefined}>
          <meshStandardMaterial ref={solidMat} color={color || '#94a3b8'} metalness={0.35} roughness={0.42} clippingPlanes={clip}
            transparent={revealing} opacity={revealing ? 0 : 1}
            emissive={selected ? '#38bdf8' : '#000000'} emissiveIntensity={selected ? 0.35 : 0} />
          <Edges threshold={20} color={selected ? '#e0f2fe' : '#0f172a'} />
        </mesh>
      )}
      {showWire && (
        <mesh geometry={geometry} name={wire ? testId : undefined}
          onClick={wire && onPick ? (e) => { e.stopPropagation(); onPick(); } : undefined}>
          {/* Blueprint: a faint fill with the part's feature edges, not every triangle. */}
          <meshBasicMaterial ref={wireMat} color="#7dd3fc" transparent opacity={0.08} depthWrite={false} clippingPlanes={clip} />
          <Edges ref={wireEdges} threshold={20} color="#7dd3fc" transparent opacity={0.9} />
        </mesh>
      )}
    </group>
  );
}

/** A lit studio stage: local light panels (no HDR download), key and rim lights, and a soft shadow under the model. */
function StudioStage({ bounds, span }: { bounds: Bounds3 | null; span: number }) {
  const s = Math.max(span, 1);
  const floorY = bounds ? bounds.min[1] - s * 0.002 : 0;
  const cx = bounds ? (bounds.min[0] + bounds.max[0]) / 2 : 0;
  const cz = bounds ? (bounds.min[2] + bounds.max[2]) / 2 : 0;
  return (
    <>
      <hemisphereLight args={['#e0f2fe', '#0b1220', 0.55]} />
      <directionalLight position={[s, s * 1.6, s * 1.2]} intensity={1.35} />
      <directionalLight position={[-s, s * 0.6, -s]} intensity={0.4} color="#a5b4fc" />
      <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={2} position={[0, 5, -5]} scale={[10, 5, 1]} />
        <Lightformer form="rect" intensity={0.8} position={[-5, 1, 1]} rotation-y={Math.PI / 2} scale={[10, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} position={[5, 1, 1]} rotation-y={-Math.PI / 2} scale={[10, 2, 1]} />
      </Environment>
      {bounds ? (
        <ContactShadows position={[cx, floorY, cz]} scale={s * 2.4} far={s} blur={2.4} opacity={0.5} resolution={512} color="#020617" />
      ) : null}
    </>
  );
}

/** CAD-style dimension lines with extension lines, and the frame-by-frame place of each one's label. */
function DimensionLines({ callouts, labels }: { callouts: DimensionCallout[]; labels: RefObject<HTMLDivElement> }) {
  const at = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    callouts.forEach((d, i) => {
      const el = labels.current?.children[i] as HTMLElement | undefined;
      if (!el) return;
      at.set(...d.labelAt).project(camera);
      el.style.opacity = at.z > -1 && at.z < 1 ? '1' : '0';
      el.style.transform = `translate(${((at.x + 1) / 2) * size.width}px, ${((1 - at.y) / 2) * size.height}px) translate(-50%, -50%)`;
    });
  });
  return (
    <group>
      {callouts.map((d) => (
        <group key={d.axis}>
          <Line points={[d.from, d.to]} color="#fbbf24" lineWidth={1.25} />
          <Line points={d.extFrom} color="#fbbf24" lineWidth={0.75} transparent opacity={0.6} />
          <Line points={d.extTo} color="#fbbf24" lineWidth={0.75} transparent opacity={0.6} />
        </group>
      ))}
    </group>
  );
}

/**
 * The labels themselves: plain elements over the canvas. drei's Html gives each its own React root and takes it
 * down in the middle of React's commit, which threw every time someone left the page with a model on it.
 */
function DimensionLabels({ callouts, labels }: { callouts: DimensionCallout[]; labels: RefObject<HTMLDivElement> }) {
  return (
    <div ref={labels} className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
      {callouts.map((d) => (
        <span key={d.axis} data-testid={`mesh-dim-${d.axis}`} style={{ opacity: 0 }}
          className="absolute left-0 top-0 whitespace-nowrap rounded bg-black/70 px-1 py-px font-mono text-[10px] tabular-nums text-amber-200 ring-1 ring-amber-300/40">
          {d.label}
        </span>
      ))}
    </div>
  );
}

function hasOwnMaterial(material: Material | Material[] | undefined): boolean {
  if (Array.isArray(material)) return material.length > 0;
  return !!material;
}

function useGlbScene(url: string | undefined, color?: string | null) {
  const [scene, setScene] = useState<Group | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) return;
    let cancel = false;
    setFailed(false);
    setScene(null);
    (async () => {
      try {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        // img tags send cookies. FileLoader does not, and this media is private.
        loader.setWithCredentials(true);
        const gltf = await loader.loadAsync(url);
        if (cancel) return;
        gltf.scene.traverse((obj) => {
          if (!(obj instanceof Mesh)) return;
          // A CAD GLB already carries one material per part. Retinting it
          // would erase that.
          if (hasOwnMaterial(obj.material)) return;
          obj.material = new MeshStandardMaterial({ color: color || '#94a3b8', metalness: 0.3, roughness: 0.5 });
        });
        setScene(gltf.scene);
      } catch {
        if (!cancel) setFailed(true);
      }
    })();
    return () => { cancel = true; };
  }, [url, color]);
  return { scene, failed };
}

// One quiet line along the bottom: overall size, grid, a real scale bar, the mass note and
// the STEP note. Everything is laid out in a row so nothing stacks over anything else.
function Readout({ mesh, massText, stepNote }: { mesh: MeshSize; massText: string; stepNote: string | null }) {
  const label = dimensionLabel(mesh);
  const span = spanMm(mesh);
  const unitless = isUnitless(mesh);
  const step = span > 0 ? gridStep(span) : 0;
  const bar = span > 0 ? scaleBarLength(span) : 0;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex min-w-0 items-end gap-3 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-[10.5px] leading-tight text-zinc-300">
      <div className="flex min-w-0 shrink items-center gap-2 rounded-md bg-black/45 px-2 py-1 ring-1 ring-white/10 backdrop-blur-sm">
        {label ? <span data-testid="mesh-dimensions" className="truncate font-medium text-zinc-100 tabular-nums">{label}</span> : null}
        {unitless ? (
          <span data-testid="mesh-unit-grid" className="shrink-0 text-zinc-400">grid (mesh units)</span>
        ) : step > 0 ? (
          <span data-testid="mesh-unit-grid" className="shrink-0 text-zinc-400 tabular-nums">grid {step} mm</span>
        ) : null}
        {unitless ? (
          <span data-testid="mesh-scale-bar" className="shrink-0 text-zinc-400">mesh units</span>
        ) : bar > 0 ? (
          <span className="flex shrink-0 items-center gap-1 text-zinc-400 tabular-nums">
            <span aria-hidden className="inline-block h-1.5 w-10 border-x border-b border-zinc-300/80" />
            <span data-testid="mesh-scale-bar">{bar} mm</span>
          </span>
        ) : null}
      </div>
      {massText ? <span data-testid="mesh-mass" title={massText} className="min-w-0 max-w-[16rem] truncate pb-1 text-zinc-400">{massText}</span> : null}
      {stepNote ? <span data-testid="step-note" title={stepNote} className="ml-auto min-w-0 max-w-[14rem] truncate pb-1 text-right text-[10px] text-zinc-500">{stepNote}</span> : null}
    </div>
  );
}

function SectionApplier({ planes }: { planes: Plane[] }) {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    applySectionClip(scene as unknown as ClipObject, planes);
  }, [scene, planes]);
  return null;
}

/** Keeps the whole model in frame, and as large as it goes, when the view changes size. The angle stays the person's. */
function FillFrame({ bounds, fill }: { bounds: Bounds3; fill: number }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || !size.width || !size.height) return;
    const mid = new Vector3(...bounds.min).add(new Vector3(...bounds.max)).multiplyScalar(0.5);
    const dir = camera.position.clone().sub(mid);
    if (!(dir.length() > 0)) return;
    dir.normalize();
    const d = distanceToFrame(bounds, [dir.x, dir.y, dir.z], camera.fov, size.width / size.height, fill);
    if (!(d > 0) || !Number.isFinite(d)) return;
    camera.position.copy(mid).addScaledVector(dir, d);
    camera.near = d / 1000; camera.far = d * 20;
    camera.updateProjectionMatrix();
    invalidate();
  }, [bounds, camera, fill, invalidate, size.width, size.height]);
  return null;
}

function MeasureProbe({ enabled, onPoint }: { enabled: boolean; onPoint: (p: Vec3) => void }) {
  const { camera, scene, gl } = useThree();
  useEffect(() => {
    if (!enabled) return;
    const ray = new Raycaster();
    const ndc = new Vector2();
    let downAt: [number, number] | null = null;
    const onDown = (ev: PointerEvent) => { downAt = [ev.clientX, ev.clientY]; };
    const onUp = (ev: PointerEvent) => {
      // A click, not an orbit drag; and only model meshes count — grid,
      // dimension lines and helpers used to swallow the first point.
      if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 6) return;
      const rect = gl.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const meshes: Mesh[] = [];
      scene.traverse((o) => { if (o instanceof Mesh && o.visible && o.geometry?.getAttribute?.('position')) meshes.push(o); });
      const hit = ray.intersectObjects(meshes, false)[0];
      if (hit) onPoint([hit.point.x, hit.point.y, hit.point.z]);
    };
    gl.domElement.addEventListener('pointerdown', onDown);
    gl.domElement.addEventListener('pointerup', onUp);
    return () => { gl.domElement.removeEventListener('pointerdown', onDown); gl.domElement.removeEventListener('pointerup', onUp); };
  }, [enabled, camera, scene, gl, onPoint]);
  return null;
}

function textEncoderBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function downloadBytes(bytes: ArrayBuffer | Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(href);
}

export default function MeshArtifactView({
  positions, indices, url, color, title, className, testId,
  units, geometryUnits, bbox_mm, scaleNote, extents_mm, partList, partRanges, engineering,
  partStatus, selectedPart, onPickPart, partsPanel = true, partsHeader, blueprint = false, bare = false, startWithDims = true, dtuId, version,
}: MeshArtifact) {
  const hasPositions = Array.isArray(positions) && positions.length >= 9 && Array.isArray(indices) && indices.length >= 3;
  const mediaUrl = typeof url === 'string' && MEDIA_URL.test(url) ? url : '';
  const { scene, failed } = useGlbScene(mediaUrl || undefined, color);
  const showPositions = hasPositions && (!mediaUrl || failed);
  const scale = displayScale({ usingPositions: showPositions, geometryUnits, units });
  // A caller that positions the view (absolute / fixed, e.g. the Workshop table) keeps that position;
  // appending `relative` after it collapsed the view to a strip.
  const positioned = /\b(?:absolute|fixed)\b/.test(className ?? '');
  const shell = `${className ?? 'h-56 w-full overflow-hidden rounded-lg bg-[radial-gradient(ellipse_at_center,#0b2340_0%,#050b14_70%)] ring-1 ring-sky-400/20'}${positioned ? '' : ' relative'}`;
  const size: MeshSize = { units, geometryUnits, bbox_mm, scaleNote, extents_mm };
  // Bounds of what is actually drawn: the inline geometry, or the loaded GLB.
  // Camera/grid span comes from these, not bbox metadata (which can be
  // missing or stale against the geometry); metadata is only a fallback
  // while a GLB is still loading.
  const drawnBounds = useMemo<Bounds3 | null>(() => {
    if (showPositions && positions) return boundsOf(positions, scale);
    if (scene) {
      const box = new Box3().setFromObject(scene);
      if (box.isEmpty()) return null;
      return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
    }
    return null;
  }, [showPositions, positions, scale, scene]);
  const span = boundsSpan(drawnBounds) || spanMm(size);
  const step = span > 0 ? gridStep(span) : 0;
  const unitless = isUnitless(size);
  const [view, setView] = useState<StandardView | 'orbit'>('orbit');
  const [sectionOn, setSectionOn] = useState(false);
  const [sectionT, setSectionT] = useState(0.5);
  const [measuring, setMeasuring] = useState(false);
  const [measurePts, setMeasurePts] = useState<Vec3[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [isolated, setIsolated] = useState<string | null>(null);
  const [partsOpen, setPartsOpen] = useState(true);
  const [dimsOn, setDimsOn] = useState(startWithDims);
  const dimLabels = useRef<HTMLDivElement>(null);
  const [explode, setExplode] = useState(0);
  const [editing, setEditing] = useState(false);
  // A rebuilt model starts clean: section/measure/hidden state from the
  // previous model must not hide or annotate the new one (audit step 7/8).
  const modelKey = modelIdentityKey({ url, title, positions, indices, bbox_mm });
  const seenModel = useRef(modelKey);
  useEffect(() => {
    if (seenModel.current === modelKey) return;
    seenModel.current = modelKey;
    setSectionOn(false); setMeasuring(false); setMeasurePts([]); setHidden([]); setIsolated(null); setExplode(0); setView('orbit');
  }, [modelKey]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const xMax = bbox_mm?.length && bbox_mm.length > 0 ? bbox_mm.length : (extents_mm?.x && extents_mm.x > 0 ? extents_mm.x : span);
  const cut = sectionAt(0, xMax || 1, sectionT);
  const planes = useMemo(() => (sectionOn ? [new Plane(new Vector3(1, 0, 0), -cut)] : []), [sectionOn, cut]);
  const shownIndices = useMemo(
    () => (hasPositions && indices ? visibleIndices(indices, partRanges, hiddenSet, isolated) : []),
    [hasPositions, indices, partRanges, hiddenSet, isolated],
  );
  const onPoint = useCallback((p: Vec3) => setMeasurePts((cur) => pushMeasurePoint(cur, p)), []);
  const distance = measurePts.length === 2 ? measureDistance(measurePts[0], measurePts[1]) : null;
  const sizeOf = (name: string | undefined, nodeName?: string) => {
    const hit = partList?.find((q) => (nodeName && q.nodeName === nodeName) || q.name === name);
    return hit ? sizeText(hit.size_mm) : '';
  };
  const parts: Array<{ id: string; label: string; pick?: string; size?: string }> = (partStatus || blueprint) && partRanges?.length
    ? partRanges.map((r, i) => ({ id: r.nodeName || r.name || String(i), label: r.name || r.id || `part ${i + 1}`, pick: r.id || r.nodeName || r.name || String(i), size: sizeOf(r.name, r.nodeName) }))
    : (partList && partList.length > 0 ? partList : [{ name: 'model' } as { name: string; size_mm?: number[]; nodeName?: string }]).map((p, i) => ({
      id: p.nodeName || partRanges?.[i]?.nodeName || p.name,
      label: p.name,
      size: sizeText(p.size_mm),
    }));
  const exportPositions = hasPositions ? (scale === 1 ? positions! : positions!.map((n) => n * scale)) : null;
  const exportIndices = hasPositions ? indices! : null;
  const save = (kind: 'stl' | 'glb' | 'step') => {
    if (!exportPositions || !exportIndices) return;
    if (kind === 'stl') downloadBytes(meshToStl(exportPositions, exportIndices), 'model.stl', 'model/stl');
    else if (kind === 'glb') downloadBytes(meshToGlb(exportPositions, exportIndices, 'model'), 'model.glb', 'model/gltf-binary');
    else downloadBytes(textEncoderBytes(meshToStep(exportPositions, exportIndices)), 'model.stp', 'application/step');
  };
  // Frame the drawn bounds on every build/load: the Canvas remounts per
  // model (key below), so this fit is the opening camera, centred on the
  // model wherever it sits — not on the origin at a metadata span.
  const fit = fitCameraToBounds(drawnBounds, { fovDeg: 40 });
  const camPosition: [number, number, number] = view === 'orbit'
    ? fit.position
    : [
      fit.target[0] + VIEW_DIRECTION[view].position[0] * fit.distance,
      fit.target[1] + VIEW_DIRECTION[view].position[1] * fit.distance,
      fit.target[2] + VIEW_DIRECTION[view].position[2] * fit.distance,
    ];
  // A unitless mesh has no real size, so it gets no dimension lines.
  const callouts = useMemo(() => (unitless ? [] : dimensionCallouts(drawnBounds)), [unitless, drawnBounds]);
  if (!hasPositions && !mediaUrl) return null;
  return (
    <div className={shell} data-testid={testId ?? 'mesh-artifact'}>
      {mediaUrl && !scene && !failed ? (
        <div className="h-full w-full animate-pulse bg-[var(--nb-wash,rgba(255,255,255,0.05))]" />
      ) : mediaUrl && failed && !hasPositions ? (
        <div className="flex h-full items-center justify-center px-4 text-center text-xs text-[color:var(--nb-muted,#a1a1aa)]">
          This 3D model could not be loaded.
        </div>
      ) : (
        <>
        <Canvas
          key={`${modelKey}-${view}-${scene ? 'glb' : 'inline'}`}
          onPointerMissed={onPickPart && !measuring ? () => onPickPart(null) : undefined}
          orthographic={view !== 'orbit'}
          camera={view === 'orbit'
            ? { position: camPosition, fov: 40, near: fit.near, far: fit.far }
            : { position: camPosition, zoom: span > 0 ? 200 / span : 1, near: fit.near, far: fit.far }}
          dpr={1}
          gl={{ localClippingEnabled: true }}
        >
          <StudioStage bounds={drawnBounds} span={span || (drawnBounds ? Math.max(...drawnBounds.max.map((m, i) => m - drawnBounds.min[i])) : 1)} />
          {step > 0 ? (
            <Grid
              args={[span * 2, span * 2]}
              cellSize={step}
              sectionSize={step * 5}
              cellColor="#334155"
              sectionColor="#64748b"
              infiniteGrid={false}
              fadeDistance={span * 4}
            />
          ) : null}
          <SectionApplier planes={planes} />
          <MeasureProbe enabled={measuring} onPoint={onPoint} />
          <Bounds fit={view !== 'orbit'} clip={view !== 'orbit'} observe={view !== 'orbit'} margin={1.3}>
            {showPositions && (partStatus || blueprint) && partRanges?.length ? (
              // A build: one mesh per part, coloured by its worst check; click to inspect it.
              partRanges.map((r, i) => {
                const pid = r.id || r.nodeName || r.name || String(i);
                if (!partVisibility(r.nodeName || r.name || '', hiddenSet, isolated)) return null;
                if (!Number.isFinite(r.i0) || !Number.isFinite(r.i1) || (r.i1 as number) - (r.i0 as number) < 3) return null;
                const off = ((): [number, number, number] | undefined => {
                  if (!explode || !drawnBounds) return undefined;
                  const mn = [Infinity, Infinity, Infinity]; const mx = [-Infinity, -Infinity, -Infinity];
                  const idx = indices!.slice(r.i0, r.i1);
                  for (const vi of idx) for (let a = 0; a < 3; a++) { const v = positions![vi * 3 + a] * scale; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
                  const c = mn.map((v, a) => (v + mx[a]) / 2);
                  const oc = drawnBounds.min.map((v, a) => (v + drawnBounds.max[a]) / 2);
                  const d = c.map((v, a) => v - oc[a]);
                  const len = Math.hypot(...d) || 1;
                  const k = (explode * Math.max(span, 1) * 0.45) / len;
                  return [d[0] * k, d[1] * k, d[2] * k];
                })();
                return (
                  <Part key={pid} offset={off} positions={positions!} indices={indices!.slice(r.i0, r.i1)} scale={scale} clip={planes}
                    color={PART_STATUS_COLOR[partStatus?.[pid] || 'unchecked']} selected={selectedPart === pid}
                    wire={!!blueprint && !partStatus?.[pid]}
                    onPick={onPickPart && !measuring ? () => onPickPart(selectedPart === pid ? null : pid) : undefined} testId={`part-mesh-${pid}`} />
                );
              })
            ) : showPositions && shownIndices.length >= 3 ? <Part positions={positions!} indices={shownIndices} color={color} scale={scale} clip={planes} /> : scene ? <primitive object={scene} /> : null}
          </Bounds>
          {dimsOn && !bare && callouts.length ? <DimensionLines callouts={callouts} labels={dimLabels} /> : null}
          {drawnBounds && view === 'orbit' ? <FillFrame bounds={drawnBounds} fill={bare ? 0.92 : dimsOn && callouts.length ? 0.74 : 0.84} /> : null}
          <OrbitControls key={`${modelKey}-${view}`} makeDefault enableDamping enableRotate={view === 'orbit'} target={fit.target} />
        </Canvas>
        {dimsOn && !bare && callouts.length ? <DimensionLabels callouts={callouts} labels={dimLabels} /> : null}
        </>
      )}
      {bare ? null : <Readout mesh={size} massText={massLabel(engineering) || ''} stepNote={partStatus ? null : STEP_EXPORT.note} />}
      <div className={`${bare ? 'hidden' : 'flex'} pointer-events-auto absolute inset-x-0 top-0 z-10 items-center gap-1 overflow-x-auto border-b border-white/10 bg-black/50 px-2 py-1 text-[11px] backdrop-blur-sm [scrollbar-width:none]`}>
        <div role="group" aria-label="Tools" className="flex shrink-0 items-center gap-0.5">
          <button type="button" data-testid="mesh-measure" aria-pressed={measuring} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => { setMeasuring((v) => !v); setMeasurePts([]); }}>Measure</button>
          {callouts.length ? (
            <button type="button" data-testid="mesh-dims-toggle" aria-pressed={dimsOn} title="Dimension lines measured from the model" className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-amber-400/20 aria-pressed:text-amber-200" onClick={() => setDimsOn((v) => !v)}>Dims</button>
          ) : null}
          <button type="button" data-testid="mesh-section-toggle" aria-pressed={sectionOn} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => setSectionOn((v) => !v)}>Section</button>
          {(partRanges?.length ?? 0) > 1 ? (
            <label className="flex items-center gap-1 whitespace-nowrap text-zinc-300">Explode
              <input data-testid="mesh-explode" type="range" min={0} max={100} value={Math.round(explode * 100)} onChange={(e) => setExplode(Number(e.target.value) / 100)} className="w-16" />
            </label>
          ) : null}
        </div>
        <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-white/15" />
        <div role="group" aria-label="View" className="flex shrink-0 items-center gap-0.5">
          {(Object.keys(VIEW_DIRECTION) as StandardView[]).map((id) => (
            <button key={id} type="button" data-testid={`view-${id}`} aria-pressed={view === id} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => setView(id)}>{VIEW_DIRECTION[id].label}</button>
          ))}
          <button type="button" data-testid="view-orbit" aria-pressed={view === 'orbit'} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => setView('orbit')}>Orbit</button>
        </div>
        <div role="group" aria-label="Export" className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
          {mediaUrl ? (
            <button type="button" data-testid="mesh-edit-model" className="rounded px-1.5 py-0.5 whitespace-nowrap text-sky-200 ring-1 ring-sky-400/40 hover:bg-sky-400/15" onClick={() => setEditing(true)}>Edit model</button>
          ) : null}
          <button type="button" data-testid="export-stl" disabled={!exportPositions} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => save('stl')}>STL</button>
          <button type="button" data-testid="export-glb" disabled={!exportPositions} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => save('glb')}>GLB</button>
          <button type="button" data-testid="export-step" title={STEP_EXPORT.note} disabled={!exportPositions} className="rounded px-1.5 py-0.5 whitespace-nowrap text-zinc-300 hover:bg-white/10 hover:text-white aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200 disabled:opacity-40" onClick={() => save('step')}>{STEP_EXPORT.label}</button>
        </div>
      </div>
      {sectionOn ? (
        <label className="pointer-events-auto absolute left-2 top-9 z-10 flex items-center gap-2 rounded-md bg-black/55 px-2 py-1 text-[11px] text-zinc-200 ring-1 ring-white/10 backdrop-blur-sm">
          <span className="tabular-nums">section x = {unitless ? cut.toFixed(2) : `${Math.round(cut)} mm`}</span>
          <input data-testid="mesh-section" type="range" min={0} max={1000} value={Math.round(sectionT * 1000)} onChange={(e) => setSectionT(Number(e.target.value) / 1000)} />
        </label>
      ) : null}
      {measuring ? (
        <div data-testid="mesh-measure-readout" className="pointer-events-none absolute left-1/2 top-9 z-10 -translate-x-1/2 rounded-md bg-black/55 px-2 py-1 text-[11px] text-zinc-100 ring-1 ring-white/10 backdrop-blur-sm tabular-nums">
          {distance == null ? 'Click two points on the model.' : `${Math.round(distance * 1000) / 1000} ${unitless ? 'mesh units' : 'mm'}`}
        </div>
      ) : null}
      {partsPanel ? (
        <div data-testid="mesh-part-sizes" className="pointer-events-auto absolute right-2 top-9 z-10 flex max-h-[calc(100%-5.25rem)] w-[min(15rem,calc(100%-1rem))] flex-col overflow-hidden rounded-lg bg-black/55 text-[11px] text-zinc-200 ring-1 ring-white/10 backdrop-blur-md">
          <div className="flex items-center gap-1.5 border-b border-white/10 px-2.5 py-1.5">
            <button type="button" data-testid="mesh-parts-toggle" aria-expanded={partsOpen} onClick={() => setPartsOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-zinc-100">
              <Boxes className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden />
              <span className="truncate">Parts ({parts.length})</span>
              {partsOpen ? <ChevronUp className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden /> : <ChevronDown className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden />}
            </button>
            {partsHeader}
          </div>
          {partsOpen ? (
            <ul data-testid="mesh-parts-tree" className="min-h-0 overflow-y-auto py-1">
              {parts.map((p) => {
                const shown = partVisibility(p.id, hiddenSet, isolated);
                const picked = Boolean(p.pick && selectedPart === p.pick);
                return (
                  <li key={p.id} className={`group flex items-center gap-1.5 px-2.5 py-1 ${picked ? 'bg-sky-400/15' : 'hover:bg-white/5'} ${shown ? '' : 'opacity-50'}`}>
                    {p.pick && onPickPart ? (
                      <button type="button" data-testid={`part-pick-${p.pick}`} aria-pressed={picked}
                        onClick={() => onPickPart(picked ? null : p.pick!)}
                        className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${picked ? 'font-semibold text-sky-200' : ''}`}>
                        <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: PART_STATUS_COLOR[partStatus?.[p.pick] || 'unchecked'] }} />
                        <span className="truncate capitalize">{p.label}</span>
                      </button>
                    ) : <span className="min-w-0 flex-1 truncate capitalize">{p.label}</span>}
                    {p.size ? <span className="shrink-0 text-[10px] text-zinc-400 tabular-nums">{p.size}</span> : null}
                    <button type="button" data-testid={`part-hide-${p.id}`} aria-pressed={!shown} aria-label={`${shown ? 'Hide' : 'Show'} ${p.label}`} title={shown ? 'Hide' : 'Show'}
                      onClick={() => setHidden((cur) => cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id])}
                      className="shrink-0 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white">
                      {shown ? <Eye className="h-3 w-3" aria-hidden /> : <EyeOff className="h-3 w-3" aria-hidden />}
                    </button>
                    <button type="button" data-testid={`part-isolate-${p.id}`} aria-pressed={isolated === p.id} aria-label={`Isolate ${p.label}`} title="Isolate"
                      onClick={() => setIsolated((cur) => cur === p.id ? null : p.id)}
                      className={`shrink-0 rounded p-0.5 hover:bg-white/10 ${isolated === p.id ? 'text-sky-300' : 'text-zinc-400 hover:text-white'}`}>
                      <Crosshair className="h-3 w-3" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
      {editing && mediaUrl ? (
        <ModelEditor
          sourceUrl={mediaUrl}
          title={title}
          parentDtuId={dtuId || mediaUrl.split('/')[3]}
          parentVersion={version ?? 1}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}
