'use client';

/**
 * ─────────────────────────────────────────────────────────────────────────
 * CONCORD // AR STUDIO — Wave 2 rebuild (Frontend Rebuild Program,
 * docs/FRONTEND_REBUILD_PROGRAM.md)
 * ─────────────────────────────────────────────────────────────────────────
 * Reference-parity target: Adobe Aero / 8th Wall Studio-class WebXR AR
 * scene authoring (see docs/lens-specs/ar-capability-map.md step-1.5
 * checklist). This lens is a genuine augmented-reality FEATURE-AUTHORING
 * tool (scenes, spatial anchors, 3D model placement, WebXR sessions,
 * marker/image targets) — not Concord's in-game world (that's the
 * separate "Concordia" / world lens).
 *
 * Honest-by-construction — every surface traces to a real macro:
 *   • Scene Studio         → ar.sceneSave/sceneList/sceneGet/sceneDelete,
 *                            ar.behaviorValidate, ar.animationTimeline,
 *                            ar.imageTargetCompile/imageTargetList,
 *                            ar.publishScene, ar.webxrPreview (all
 *                            DB-backed via migration 332 ar_scenes/
 *                            ar_image_targets/ar_publishes) — was ALREADY
 *                            real and complete (components/ar/SceneStudio.tsx,
 *                            904 LOC); untouched here beyond re-mounting.
 *   • Spatial Diagnostics  → ar.spatialMapping / ar.markerDetection /
 *                            ar.sceneGraph — three pure-compute macros with
 *                            ZERO frontend callers before this rebuild
 *                            (confirmed by grep). Now a real workbench.
 *   • Asset Library        → a real "My Models" catalog (generic
 *                            lens-artifact CRUD, Model3D type only) +
 *                            live Sketchfab search (components/ar/
 *                            SketchfabModels.tsx, real Sketchfab v3
 *                            search via the Concord server, no key) — was ALREADY real, kept.
 *   • AR Preview viewport   → ar.render (deterministic drawList + WebXR
 *                            session plan) driving a real Three.js
 *                            viewport, with an honest `navigator.xr
 *                            .isSessionSupported('immersive-ar')`
 *                            feature-detect gate before offering
 *                            immersive-ar — was already real, kept as-is.
 *
 * RESOLVED the SceneStudio-vs-generic-CRUD duplication flagged in the
 * rebuild brief: the old page's "Scenes" tab was a flat, disconnected
 * generic-artifact CRUD (useLensData('ar','Scene')) with NO relationship to
 * SceneStudio's real ar_scenes-backed authoring model (objects + behaviors
 * + audio + settings) — a strictly worse duplicate. RETIRED. The old
 * "Layers"/"Configs" tabs carried fields (`dtuDensity`, disconnected
 * `trackingMode`/`renderQuality`/`resolution`/`fps`) that no macro
 * anywhere reads — sliders that went nowhere, a real instance of the
 * "control presented as functional but wired to nothing" pattern this
 * program's audits were built to catch. RETIRED. "Anchors" is now a real
 * workbench input inside Spatial Diagnostics instead of a disconnected
 * catalog record. "Captures" had no backing capture pipeline (no macro,
 * no getUserMedia code anywhere) — honestly scoped as a future build
 * rather than shipped as an empty-looking feature; see the capability map.
 * "3D Models" survives, narrowed to real self-reported asset metadata,
 * folded into the new Asset Library tab alongside the (already-real)
 * Sketchfab search.
 *
 * RETIRED the entire generated-scaffold surface: ManifestActionBar,
 * AutoActionStrip, RecentMineCard, CrossLensRecentsPanel, LensVerticalHero,
 * UniversalActions, LensFeaturePanel. Also dropped the dead
 * `useRealtimeLens('ar')` panel/live-indicator — `ar` has no registered
 * realtime socket channel (`DOMAIN_EVENTS` in useRealtimeLens.ts has no
 * `ar` entry and the server never emits `ar:update`), so `isLive` was
 * permanently false and `realtimeData` permanently null — the same
 * dead-panel anti-pattern already fixed in the `history` lens rebuild.
 *
 * Full capability map + reference-parity checklist:
 * docs/lens-specs/ar-capability-map.md
 * ─────────────────────────────────────────────────────────────────────────
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import { Glasses, Camera, Boxes, ScanEye, Library, X } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { DensityToggle, StatTile, StatTileGrid } from '@/components/ui';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { useQuery } from '@tanstack/react-query';
import { lensRun } from '@/lib/api/client';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import { SceneStudio } from '@/components/ar/SceneStudio';
import { SpatialDiagnostics } from '@/components/ar/SpatialDiagnostics';
import { AssetLibrary, type ArRenderPlan } from '@/components/ar/AssetLibrary';

type Tab = 'studio' | 'diagnostics' | 'library';

const TABS: { id: Tab; label: string; hotkey: string; icon: typeof Boxes; description: string }[] = [
  { id: 'studio', label: 'Scene Studio', hotkey: '1', icon: Boxes, description: 'Author objects, behaviors, animation, image targets, and publish AR scenes' },
  { id: 'diagnostics', label: 'Spatial Diagnostics', hotkey: '2', icon: ScanEye, description: 'Analyze spatial anchors, fiducial markers, and scene-graph hierarchies' },
  { id: 'library', label: 'Asset Library', hotkey: '3', icon: Library, description: 'Catalog reference models and search Sketchfab' },
];

export default function ARLensPage() {
  useLensNav('ar');

  const [tab, setTab] = useState<Tab>('studio');
  useLensCommand(
    TABS.map((t) => ({
      id: `tab-${t.id}`,
      keys: t.hotkey,
      description: t.label,
      category: 'navigation' as const,
      action: () => setTab(t.id),
    })),
    { lensId: 'ar' },
  );

  // Real, cheap header counts — deduped with AssetLibrary's own useLensData
  // call by react-query's shared cache (same queryKey), so this costs no
  // extra network round-trip beyond what the Asset Library tab already
  // fetches when mounted.
  const { items: models } = useLensData('ar', 'Model3D', { seed: [] });
  // Header counts ride a react-query read of the SAME list calls the
  // Scene Studio renders (sceneList / imageTargetList return
  // count = list length). SceneStudio reports every list reload
  // through onCountsStale → refreshCounts, so the header can no longer
  // sit at a stale mount-time snapshot while the list beside it has
  // already moved (FIX-ar-003 / FIX-ar-010).
  const countsQuery = useQuery({
    queryKey: ['ar', 'counts'],
    queryFn: async () => {
      const [s, t] = await Promise.all([
        lensRun('ar', 'sceneList', {}),
        lensRun('ar', 'imageTargetList', {}),
      ]);
      return {
        scenes: (s.data?.result as { count?: number } | null)?.count ?? 0,
        targets: (t.data?.result as { count?: number } | null)?.count ?? 0,
      };
    },
  });
  const sceneCount = countsQuery.data?.scenes ?? null;
  const targetCount = countsQuery.data?.targets ?? null;
  const countsRefetchRef = useRef(countsQuery.refetch);
  countsRefetchRef.current = countsQuery.refetch;
  const refreshCounts = useCallback(() => { void countsRefetchRef.current(); }, []);

  const switchTab = useCallback((next: Tab) => {
    setTab((prev) => {
      if (prev !== next) refreshCounts();
      return next;
    });
  }, [refreshCounts]);

  // ── Live AR preview viewport (Three.js) ──────────────────────────────
  const viewportRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number>(0);
  const [arEnabled, setArEnabled] = useState(false);
  const [renderPlan, setRenderPlan] = useState<ArRenderPlan | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string | null>(null);
  const [arSupported, setArSupported] = useState(false);
  // A browser or device without WebGL can't run the 3D preview. Building
  // the renderer threw and took the whole lens down; now the panel says so.
  const [noWebGL, setNoWebGL] = useState(false);
  const renderPlanRef = useRef<ArRenderPlan | null>(null);
  renderPlanRef.current = renderPlan;
  // Generation of the live viewport init. initThree is async (dynamic
  // three import); a re-run while an earlier init is still in flight
  // must orphan that init, or the two race to own the container and the
  // stale one can win — the saved scene never renders, or a previous
  // scene stays up (FIX-ar-004).
  const initGenRef = useRef(0);

  // Feature-detect immersive-ar once (WebXR needs a secure context; defaults to `self`).
  useEffect(() => {
    const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr;
    if (!xr?.isSessionSupported) return;
    xr.isSessionSupported('immersive-ar').then((ok) => setArSupported(!!ok)).catch(() => setArSupported(false));
  }, []);

  useEffect(() => {
    if (!arEnabled || !viewportRef.current) return;

    const container = viewportRef.current;
    let disposed = false;
    const gen = ++initGenRef.current;

    interface RenderDrawItem { id?: string; kind?: string; model?: string | null; transform?: { position?: { x: number; y: number; z: number }; rotation?: { x: number; y: number; z: number }; scale?: number }; opacity?: number; color?: string }

    const initThree = async () => {
      const THREE = await import('three');
      if (disposed || gen !== initGenRef.current || !container) return;

      const width = container.clientWidth;
      const height = container.clientHeight;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0d0d14);

      const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 100);
      camera.position.set(0, 1.5, 4);
      camera.lookAt(0, 0, 0);

      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      } catch {
        if (!disposed && gen === initGenRef.current) setNoWebGL(true);
        return;
      }
      setNoWebGL(false);
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const ambient = new THREE.AmbientLight(0x404060, 0.6);
      scene.add(ambient);
      const dirLight = new THREE.DirectionalLight(0xa855f7, 1.2);
      dirLight.position.set(3, 5, 4);
      scene.add(dirLight);
      const fillLight = new THREE.DirectionalLight(0x00d4ff, 0.4);
      fillLight.position.set(-3, 2, -2);
      scene.add(fillLight);

      // Renderables: when ar.render produced a drawList, render those real
      // objects; otherwise show an idle demo torus-knot — a decorative
      // "nothing previewed yet" visual, never mistakable for real scene
      // content (no data/labels attached to it).
      const disposables: { dispose: () => void }[] = [];
      const spin: { obj: { rotation: { x: number; y: number } }; sx: number; sy: number }[] = [];
      const plan = renderPlanRef.current;
      const drawList = Array.isArray(plan?.drawList) ? (plan!.drawList as RenderDrawItem[]) : [];
      if (drawList.length > 0) {
        for (const d of drawList) {
          const isSphere = typeof d.model === 'string' && /sphere/i.test(d.model);
          const geo = isSphere ? new THREE.SphereGeometry(0.5, 32, 24) : new THREE.BoxGeometry(0.9, 0.9, 0.9);
          let color = 0xa855f7;
          try { color = new THREE.Color(d.color || '#a855f7').getHex(); } catch { /* default */ }
          const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.3, transparent: (d.opacity ?? 1) < 1, opacity: d.opacity ?? 1 });
          const mesh = new THREE.Mesh(geo, mat);
          const p = d.transform?.position; if (p) mesh.position.set(p.x || 0, p.y || 0, p.z || 0);
          const rot = d.transform?.rotation; if (rot) mesh.rotation.set((rot.x || 0) * Math.PI / 180, (rot.y || 0) * Math.PI / 180, (rot.z || 0) * Math.PI / 180);
          const s = d.transform?.scale; if (s) mesh.scale.setScalar(s);
          scene.add(mesh);
          disposables.push(geo, mat);
          spin.push({ obj: mesh, sx: 0.1, sy: 0.2 });
        }
      } else {
        const geometry = new THREE.TorusKnotGeometry(1, 0.35, 128, 32);
        const material = new THREE.MeshStandardMaterial({ color: 0xa855f7, emissive: 0x4a1a8a, emissiveIntensity: 0.3, metalness: 0.6, roughness: 0.25 });
        const torusKnot = new THREE.Mesh(geometry, material);
        scene.add(torusKnot);
        disposables.push(geometry, material);
        spin.push({ obj: torusKnot, sx: 0.3, sy: 0.5 });
      }

      const gridHelper = new THREE.GridHelper(10, 20, 0x2a2a3a, 0x1a1a24);
      gridHelper.position.y = -1.5;
      scene.add(gridHelper);

      const sphereGeo = new THREE.IcosahedronGeometry(3, 1);
      const wireframeMat = new THREE.MeshBasicMaterial({ color: 0x00fff7, wireframe: true, transparent: true, opacity: 0.06 });
      const wireSphere = new THREE.Mesh(sphereGeo, wireframeMat);
      scene.add(wireSphere);

      let mouseX = 0;
      let mouseY = 0;
      const onPointerMove = (e: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        mouseX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
        mouseY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      };
      container.addEventListener('pointermove', onPointerMove);

      const clock = new THREE.Clock();
      const animate = () => {
        if (disposed) return;
        animFrameRef.current = requestAnimationFrame(animate);
        const elapsed = clock.getElapsedTime();
        for (const s of spin) { s.obj.rotation.x = elapsed * s.sx; s.obj.rotation.y = elapsed * s.sy; }
        wireSphere.rotation.y = elapsed * 0.1;
        wireSphere.rotation.x = elapsed * 0.05;
        camera.position.x = 4 * Math.sin(elapsed * 0.2) + mouseX * 1.5;
        camera.position.y = 1.5 + mouseY * -0.8;
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      };
      animate();

      const onResize = () => {
        if (disposed || !container) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(container);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (container as any).__threeCleanup = () => {
        disposed = true;
        cancelAnimationFrame(animFrameRef.current);
        container.removeEventListener('pointermove', onPointerMove);
        resizeObserver.disconnect();
        for (const d of disposables) d.dispose();
        sphereGeo.dispose();
        wireframeMat.dispose();
        renderer.dispose();
        if (container.contains(renderer.domElement)) container.removeChild(renderer.domElement);
      };
    };

    initThree();
    return () => {
      disposed = true;
      const cleanup = (container as unknown as Record<string, unknown>).__threeCleanup as (() => void) | undefined;
      if (cleanup) cleanup();
    };
  }, [arEnabled, renderPlan]);

  const enterAR = useCallback(async () => {
    const plan = renderPlan;
    const xr = (navigator as Navigator & { xr?: { requestSession?: (m: string, o?: Record<string, unknown>) => Promise<unknown> } }).xr;
    if (!plan || !xr?.requestSession) return;
    try {
      const THREE = await import('three');
      const session = await xr.requestSession('immersive-ar', {
        requiredFeatures: (plan.requiredFeatures as string[]) || ['local-floor'],
        optionalFeatures: ['dom-overlay'],
      }) as unknown;
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { xrCompatible: true }) as WebGLRenderingContext;
      const renderer = new THREE.WebGLRenderer({ canvas, context: gl });
      renderer.xr.enabled = true;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await renderer.xr.setSession(session as any);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera();
      for (const d of (plan.drawList as { color?: string; transform?: { position?: { x: number; y: number; z: number } } }[]) || []) {
        const geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
        let color = 0xa855f7; try { color = new THREE.Color(d.color || '#a855f7').getHex(); } catch { /* default */ }
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
        const p = d.transform?.position; if (p) mesh.position.set(p.x || 0, p.y || 0, (p.z || 0) - 1);
        scene.add(mesh);
      }
      scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 1));
      renderer.setAnimationLoop(() => renderer.render(scene, camera));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (session as any).addEventListener?.('end', () => renderer.setAnimationLoop(null));
    } catch (err) { console.error('Enter AR failed:', err); }
  }, [renderPlan]);

  const handlePreview = useCallback((plan: ArRenderPlan, title: string) => {
    setRenderPlan(plan);
    setPreviewTitle(title);
    setArEnabled(true);
  }, []);

  // FIX-ar-004: the selected scene, reported by SceneStudio. The page
  // previously had no reference to it, so its fixed "Start preview"
  // button could only toggle the viewport and the saved scene never
  // rendered.
  const [selectedScene, setSelectedScene] = useState<{ id: string; name: string } | null>(null);
  const handleSceneChange = useCallback((s: { id: string; name: string } | null) => setSelectedScene(s), []);

  // FIX-ar-004: Start preview renders the saved scene. Previously the
  // button only toggled arEnabled and never set renderPlan, so the
  // viewport showed the demo torus knot and the idle message even with
  // a scene selected. With a scene selected, the button now builds the
  // scene's plan through the existing ar.render macro and hands it to
  // handlePreview — the same path the Asset Library's "Preview in AR"
  // uses. With no scene selected it keeps the toggle-only behaviour:
  // the demo torus and idle message are the honest
  // nothing-previewed-yet state. A failed render falls through to the
  // toggle-only path below — no plan, no claim.
  const startPreview = useCallback(async () => {
    if (arEnabled) { setArEnabled(false); return; }
    if (selectedScene) {
      const res = await lensRun('ar', 'render', { sceneId: selectedScene.id });
      const plan = res.data?.result as ArRenderPlan | null;
      if (res.data?.ok && plan && Array.isArray(plan.drawList)) {
        handlePreview(plan, selectedScene.name);
        return;
      }
    }
    setArEnabled(true);
  }, [arEnabled, selectedScene, handlePreview]);

  return (
    <LensShell lensId="ar" asMain={false}>

      <div data-lens-theme="ar" className="relative min-h-full space-y-5 px-8 pb-28 pt-6">
        <header className="space-y-4">
          <div className="flex items-start justify-between gap-4 max-sm:flex-wrap max-sm:gap-y-0 max-sm:pb-3">
            <div className="min-w-0">
              <h1 className="mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Augmented reality</h1>
              <p className="mt-2 max-w-2xl text-[14px] text-zinc-500">
                WebXR scene authoring — spatial anchors, 3D placement, behaviors, and publish-to-phone.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3 pt-2">
              <DepthBadge lensId="ar" size="sm" />
              <DensityToggle variant="dropdown" />
              <DTUExportButton domain="ar" data={{ scenes: sceneCount, models: models.length, imageTargets: targetCount }} compact />
            </div>
          </div>

          <nav className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="AR workspace sections">
            {TABS.map((t) => {
              const on = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => switchTab(t.id)}
                  aria-current={on ? 'page' : undefined}
                  title={`${t.description} (${t.hotkey})`}
                  className={cn(
                    'inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                    on ? 'bg-white/10 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                  )}
                >
                  <t.icon className="h-3.5 w-3.5" />
                  {t.label}
                  <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{t.hotkey}</kbd>
                </button>
              );
            })}
          </nav>

          <StatTileGrid columns={4}>
            <StatTile label="Scenes authored" value={sceneCount ?? '—'} icon={<Boxes className="w-4 h-4" />} />
            <StatTile label="Image targets" value={targetCount ?? '—'} icon={<ScanEye className="w-4 h-4" />} />
            <StatTile label="Cataloged models" value={models.length} icon={<Library className="w-4 h-4" />} />
            <StatTile label="Immersive-AR" value={arSupported ? 'Supported' : 'Screen-only'} caption={arSupported ? 'ARCore/ARKit detected' : 'no XR device — inline preview'} />
          </StatTileGrid>

          {/* AR preview viewport — driven by ar.render, either from a Model3D
              catalog preview (Asset Library) or a published scene link opened
              on-device. Not a scene editor viewport (SceneStudio has its own). */}
          {arEnabled && (
            <div className={ds.panel}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm text-gray-300">{previewTitle ? `Previewing: ${previewTitle}` : 'AR preview'}</span>
                {previewTitle && (
                  <button onClick={() => { setRenderPlan(null); setPreviewTitle(null); }} className={ds.btnGhost} aria-label="Clear preview">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="h-64 relative overflow-hidden rounded-lg bg-lattice-deep">
                <div ref={viewportRef} className="w-full h-full" />
                {noWebGL && (
                  <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
                    <p className="text-sm text-gray-200">3D preview needs WebGL, which this browser or device has turned off.</p>
                    <p className="text-xs text-gray-400">Your scenes and assets are still here. Open this scene on a phone, or a browser with 3D graphics on, to see it.</p>
                    <button onClick={() => { setArEnabled(false); setNoWebGL(false); }} className={cn(ds.btnGhost, ds.btnSmall)}>Close preview</button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 mt-2 px-1 flex-wrap">
                <div className="w-2 h-2 rounded-full bg-neon-green animate-pulse" />
                <span className="text-xs text-neon-cyan">{noWebGL ? 'No 3D on this browser' : renderPlan ? '3D viewport active' : 'Idle viewport — select "Preview in AR" on a model, or publish a scene'}</span>
                {renderPlan && <span className="text-xs text-gray-400">· {renderPlan.objectCount ?? (renderPlan.drawList as unknown[] | undefined)?.length ?? 0} object(s)</span>}
                {renderPlan && (
                  arSupported ? (
                    <button onClick={() => void enterAR()} className={cn(ds.btnPrimary, ds.btnSmall, 'ml-auto')}>
                      <Glasses className="w-3.5 h-3.5" /> Enter AR
                    </button>
                  ) : (
                    <span className="text-xs text-gray-500 ml-auto" title="immersive-ar requires an AR-capable device (ARCore/ARKit) over HTTPS">Inline preview · immersive-ar unavailable on this device</span>
                  )
                )}
                {!renderPlan && <span className="text-xs text-gray-400 ml-auto">Move pointer to orbit</span>}
              </div>
            </div>
          )}
        </header>

        {/* Workspace body */}
        <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
          {tab === 'studio' && (
            <section className="rounded-xl border border-lattice-border bg-zinc-950/40 p-4">
              <SceneStudio onCountsStale={refreshCounts} onSceneChange={handleSceneChange} />
            </section>
          )}
          {tab === 'diagnostics' && (
            <section className="rounded-xl border border-lattice-border bg-zinc-950/40 p-4">
              <SpatialDiagnostics />
            </section>
          )}
          {tab === 'library' && <AssetLibrary onPreview={handlePreview} />}
        </div>

        <button
          type="button"
          onClick={() => void startPreview()}
          title="Toggle the AR preview"
          className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300"
        >
          {arEnabled ? <Camera className="h-4 w-4" /> : <Glasses className="h-4 w-4" />}
          {arEnabled ? 'Stop preview' : 'Start preview'}
        </button>
      </div>
    </LensShell>
  );
}
