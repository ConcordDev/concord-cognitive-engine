'use client';

/**
 * CreaturePreview: a small lit stage showing the creature being made, built by
 * the same createCreatureMesh() the world and ConKay use. Drag to turn it,
 * scroll or pinch to zoom; it walks on the spot until then. Nothing here is
 * random, and if 3D is unavailable it says so instead of showing a blank box.
 */

import { useEffect, useRef, useState } from 'react';
import { Rabbit, Loader2, AlertTriangle } from 'lucide-react';
import type { CreatureMeshResult, CreatureTopology } from '@/lib/world-lens/creature-mesh-builder';

export interface CreaturePreviewProps {
  topology: CreatureTopology | null;
  coatColor: string;
  /** Optional bred/reacted variant: gives markings and lit eyes. */
  variant?: string | null;
  className?: string;
}

interface Stage { show: (topology: CreatureTopology, coatColor: string, variant: string | null) => void; dispose: () => void }

const SWIMS = new Set<CreatureTopology>(['fish', 'shark', 'eel', 'cephalopod']);

async function openStage(canvas: HTMLCanvasElement, container: HTMLElement): Promise<Stage> {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
  const { createCreatureMesh } = await import('@/lib/world-lens/creature-mesh-builder');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  // Backdrop and floor fade into one colour, so there is no hard horizon.
  const haze = new THREE.Color('#b9c4cc');
  scene.background = haze;
  scene.fog = new THREE.Fog(haze, 7, 15);
  scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x8a8074, 1.5));
  const sun = new THREE.DirectionalLight(0xfff6ea, 2.3);
  sun.position.set(2.6, 4.6, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -2.2;
  sun.shadow.camera.right = sun.shadow.camera.top = 2.2;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0xcfe3ff, 1.4);
  rim.position.set(-3, 2.5, -3.5);
  scene.add(sun, rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(16, 48), new THREE.MeshStandardMaterial({ color: 0xa8aca6, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.autoRotate = !still;
  controls.autoRotateSpeed = 1.1;
  controls.addEventListener('start', () => { controls.autoRotate = false; });

  let creature: CreatureMeshResult | null = null;
  let shown: CreatureTopology | null = null;

  const frame = (reset: boolean) => {
    if (!creature) return;
    const box = new THREE.Box3().setFromObject(creature.group);
    const centre = box.getCenter(new THREE.Vector3());
    const b = box.getSize(new THREE.Vector3());
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // Room for its height, and for its length or wingspan at any turn.
    const fit = Math.max(b.y * 0.72 / half, Math.max(b.x, b.z * 0.8) * 0.66 / (half * camera.aspect)) + Math.min(b.x, b.z) * 0.4;
    const dir = reset ? new THREE.Vector3(0.78, 0.3, 0.9).normalize() : camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(centre);
    camera.position.copy(centre).addScaledVector(dir, fit);
    controls.minDistance = fit * 0.45;
    controls.maxDistance = fit * 1.5;
    controls.update();
  };
  const size = () => {
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    frame(false);
  };
  size();
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
  resize?.observe(container);

  const timer = new THREE.Timer();
  let raf = requestAnimationFrame(function draw(now) {
    raf = requestAnimationFrame(draw);
    timer.update(now);
    const dt = timer.getDelta();
    creature?.tick(dt, still ? 0 : 1);
    controls.update(dt);
    renderer.render(scene, camera);
  });

  return {
    show(topology, coatColor, variant) {
      if (creature) { scene.remove(creature.group); creature.dispose(); }
      creature = createCreatureMesh(THREE, { topology, coatColor, variant, detail: 'high' });
      floor.position.y = SWIMS.has(topology) ? -0.12 : 0;
      scene.add(creature.group);
      if (shown !== topology) { shown = topology; frame(true); }
    },
    dispose() {
      cancelAnimationFrame(raf);
      resize?.disconnect();
      controls.dispose();
      creature?.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
    },
  };
}

export function CreaturePreview({ topology, coatColor, variant, className }: CreaturePreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const open = topology !== null;

  useEffect(() => {
    const box = containerRef.current;
    if (!open || !box) return;
    // A closed drawing surface cannot be reopened, so each stage gets its own canvas.
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing';
    canvas.style.touchAction = 'pan-y';
    box.prepend(canvas);
    let gone = false;
    let made: Stage | null = null;
    openStage(canvas, box).then(
      (s) => { if (gone) s.dispose(); else { made = s; setStage(s); } },
      (e) => { if (!gone) setPreviewError(e instanceof Error ? e.message : 'WebGL is not available.'); },
    );
    return () => { gone = true; made?.dispose(); canvas.remove(); setStage(null); };
  }, [open]);

  useEffect(() => {
    if (stage && topology) stage.show(topology, coatColor, variant ?? null);
  }, [stage, topology, coatColor, variant]);

  if (!topology) {
    return (
      <div className={className}>
        <div className="h-72 flex flex-col items-center justify-center gap-2 text-zinc-500 border border-dashed border-zinc-700 rounded-xl bg-zinc-950/40 sm:h-96">
          <Rabbit className="w-7 h-7" />
          <p className="text-xs px-4 text-center">Pick a body plan to see the creature.</p>
        </div>
      </div>
    );
  }

  if (previewError) {
    return (
      <div className={className}>
        <div className="h-72 flex flex-col items-center justify-center gap-2 text-amber-400/80 border border-dashed border-amber-900/50 rounded-xl bg-zinc-950/40 px-4 text-center sm:h-96">
          <AlertTriangle className="w-6 h-6" />
          <p className="text-xs">3D is not available in this browser.</p>
          <p className="text-[11px] text-zinc-500">{previewError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={className}>
      <div
        ref={containerRef}
        role="img"
        aria-label={`${topology.replace(/_/g, ' ')} in ${coatColor}${variant ? `, ${variant} variant` : ''}. Drag to turn.`}
        className="relative h-72 rounded-xl overflow-hidden border border-zinc-800 sm:h-96"
        style={{ background: '#b9c4cc' }}
      >
        {!stage && (
          <div className="absolute inset-0 flex items-center justify-center text-zinc-500">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}

export default CreaturePreview;
