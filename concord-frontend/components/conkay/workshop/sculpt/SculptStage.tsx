'use client';

/**
 * SculptStage — the pieces of a shape, solid, turning under the mouse. Joints
 * and "take apart" only move what is drawn; the pieces are the same ones that
 * go into the print files.
 */

import { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hasWebGL2 } from '@/lib/maplibre/webgl';
import { placeOf, type Joint, type Solid } from './solid';

export interface StagePiece { name: string; colour: string | null; solid: Solid }
const PLAIN = ['#c9d1dc', '#e0863c', '#7f8fa6', '#5fa58c', '#d6b25e'];

function Piece({ piece, n, joints, at, apart, middle, size, faded }: { piece: StagePiece; n: number; joints: Joint[]; at: Record<string, number>; apart: number; middle: THREE.Vector3; size: number; faded: boolean }) {
  const { geometry, out } = useMemo(() => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(piece.solid.positions, 3)); g.setIndex(new THREE.BufferAttribute(piece.solid.indices, 1));
    g.computeBoundingBox(); const from = new THREE.Vector3(); g.boundingBox?.getCenter(from); from.sub(middle);
    const crisp = toCreasedNormals(g, 0.6); g.dispose();
    return { geometry: crisp, out: from.length() > size * 0.01 ? from.normalize() : new THREE.Vector3(0, 0, 1) };
  }, [piece, middle, size]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const matrix = useMemo(() => {
    const m = new THREE.Matrix4(); m.set(...(placeOf(piece.name, joints, at) as Parameters<THREE.Matrix4['set']>));
    return m.premultiply(new THREE.Matrix4().makeTranslation(out.x * apart * size * 0.35, out.y * apart * size * 0.35, out.z * apart * size * 0.35));
  }, [piece.name, joints, at, apart, out, size]);
  return (
    <mesh geometry={geometry} matrix={matrix} matrixAutoUpdate={false} castShadow receiveShadow>
      <meshStandardMaterial color={piece.colour ?? PLAIN[n % PLAIN.length]} roughness={0.55} metalness={0.08} transparent={faded} opacity={faded ? 0.14 : 1} depthWrite={!faded} />
    </mesh>
  );
}

export default function SculptStage({ pieces, joints, at, apart, only }: { pieces: StagePiece[]; joints: Joint[]; at: Record<string, number>; apart: number; only: string | null }) {
  const { middle, size, low } = useMemo(() => {
    const box = new THREE.Box3(), p = new THREE.Vector3();
    for (const { solid } of pieces) for (let i = 0; i < solid.positions.length; i += 3) box.expandByPoint(p.fromArray(solid.positions, i));
    const s = new THREE.Vector3(); box.getSize(s); const c = new THREE.Vector3(); box.getCenter(c);
    return { middle: c, size: Math.max(s.x, s.y, s.z, 1), low: box.min.z };
  }, [pieces]);
  // Without WebGL the Canvas throws and takes the page down. This file only ever loads in the browser.
  const [gl] = useState(hasWebGL2);
  if (!gl) return <p role="status" data-testid="no-webgl" className="flex h-full items-center justify-center px-6 text-center text-sm text-[color:var(--ws-muted)]">The 3D view needs WebGL, which this browser has turned off. The sizes, checks and print files still work.</p>;
  return (
    // A new size means a new shape: start the camera again at the right distance.
    <Canvas key={`${size}`} shadows camera={{ position: [size * 1.25, size * 0.75, size * 1.7], fov: 32, near: size / 100, far: size * 40 }} dpr={[1, 2]}>
      <hemisphereLight args={['#eef3ff', '#2a2320', 1.1]} />
      <directionalLight position={[size * 1.2, size * 2.2, size * 1.4]} intensity={2.1} castShadow shadow-mapSize={[1024, 1024]} shadow-normalBias={size * 0.004}
        shadow-camera-left={-size} shadow-camera-right={size} shadow-camera-top={size} shadow-camera-bottom={-size} shadow-camera-near={size * 0.1} shadow-camera-far={size * 6} />
      <directionalLight position={[-size * 1.5, size, -size]} intensity={0.7} color="#ffd9bd" />
      {/* Drawn z up, as it is made; three has y up. */}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <group position={[-middle.x, -middle.y, -low]}>
          {pieces.map((p, n) => <Piece key={p.name} piece={p} n={n} joints={joints} at={at} apart={apart} middle={middle} size={size} faded={only !== null && only !== p.name} />)}
        </group>
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -size * 0.002, 0]} receiveShadow><circleGeometry args={[size * 1.5, 64]} /><shadowMaterial opacity={0.45} /></mesh>
      <gridHelper args={[size * 3, 30, '#3a4252', '#20262f']} position={[0, -size * 0.004, 0]} />
      <OrbitControls makeDefault enableDamping target={[0, (middle.z - low) * 0.95, 0]} maxDistance={size * 8} minDistance={size * 0.4} />
    </Canvas>
  );
}
