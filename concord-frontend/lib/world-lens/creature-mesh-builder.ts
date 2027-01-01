// concord-frontend/lib/world-lens/creature-mesh-builder.ts
//
// Turns a creature's body plan (creature-anatomy.ts) into a skinned mesh with
// a per-frame gait. Walking legs are solved from where the foot should be, so
// feet plant and lift instead of sliding. The world, the creature maker and
// ConKay all draw through here.

import type * as THREE_NS from 'three';
import {
  ARM_SEGMENTS, BLOBS, FISH_SEGMENTS, SNAKE_SEGMENTS,
  buildBodyGeometry, buildLeafGeometry, planFor, type Pattern, type Plan, type V3,
} from './creature-anatomy';

export type CreatureTopology =
  | 'quadruped' | 'winged_quadruped' | 'winged_biped' | 'serpentine'
  | 'eel' | 'fish' | 'shark' | 'cephalopod' | 'polyped' | 'amorphous' | 'humanoid';

export interface CreatureMeshResult {
  group: THREE_NS.Group;
  tick: (dt: number, speed?: number) => void;
  dispose: () => void;
}

export interface CreatureMeshOpts {
  topology: CreatureTopology;
  coatColor?: string;
  scale?: number;
  variant?: string | null;
  /** 'high' for a creature seen up close; the default suits a populated world. */
  detail?: 'world' | 'high';
}

interface SharedBody { plan: Plan; body: THREE_NS.BufferGeometry; leaves: THREE_NS.BufferGeometry | null }
/** One mesh per plan, pattern and detail, shared by every creature that uses it. */
const shared = new Map<string, SharedBody>();

function hashText(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

function bodyFor(THREE: typeof THREE_NS, topology: CreatureTopology, pattern: Pattern, detail: 'world' | 'high'): SharedBody {
  const key = `${topology}:${pattern}:${detail}`;
  let hit = shared.get(key);
  if (!hit) {
    const plan = planFor(topology);
    hit = { plan, body: buildBodyGeometry(THREE, plan, pattern, detail === 'high' ? 0.02 : 0.036), leaves: buildLeafGeometry(THREE, plan) };
    shared.set(key, hit);
  }
  return hit;
}

export function createCreatureMesh(THREE: typeof THREE_NS, opts: CreatureMeshOpts): CreatureMeshResult {
  const color = new THREE.Color(opts.coatColor || '#8b5e3c');
  const topology = opts.topology;
  // A named variant always gets the same markings: stripes, spots or patches.
  const pattern = (opts.variant ? 1 + (hashText(opts.variant) % 3) : 0) as Pattern;
  const { plan, body, leaves } = bodyFor(THREE, topology, pattern, opts.detail ?? 'world');

  const group = new THREE.Group();
  group.name = 'creature';
  group.scale.setScalar(opts.scale ?? 1);

  const wet = topology === 'cephalopod' || topology === 'amorphous' || topology === 'fish' || topology === 'shark' || topology === 'eel';
  const skin = new THREE.MeshStandardMaterial({
    color, vertexColors: true, roughness: wet ? 0.38 : 0.82, metalness: 0,
    // A reacted variant reads faintly lit (steam, magma, storm).
    emissive: color, emissiveIntensity: opts.variant ? 0.12 : 0,
  });
  const thin = new THREE.MeshStandardMaterial({
    color, vertexColors: true, roughness: wet ? 0.45 : 0.85, metalness: 0, side: THREE.DoubleSide,
    emissive: color, emissiveIntensity: opts.variant ? 0.12 : 0,
  });

  const bones = plan.joints.map((j) => { const b = new THREE.Bone(); b.name = j.name; return b; });
  const byName = new Map(plan.joints.map((j, i) => [j.name, i]));
  const root = new THREE.Bone();
  root.name = 'root';
  plan.joints.forEach((j, i) => {
    const p = j.parent ? byName.get(j.parent)! : -1;
    const o = p >= 0 ? plan.joints[p].at : ([0, 0, 0] as V3);
    bones[i].position.set(j.at[0] - o[0], j.at[1] - o[1], j.at[2] - o[2]);
    (p >= 0 ? bones[p] : root).add(bones[i]);
  });
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const meshes: THREE_NS.SkinnedMesh[] = [];
  for (const [geometry, material] of [[body, skin], [leaves, thin]] as const) {
    if (!geometry) continue;
    const m = new THREE.SkinnedMesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    // Limbs move past the resting bounds, so never cull on them.
    m.frustumCulled = false;
    if (meshes.length === 0) m.add(root);
    group.add(m);
    m.bind(skeleton, new THREE.Matrix4());
    meshes.push(m);
  }

  const ballGeometry = new THREE.SphereGeometry(1, 14, 10);
  const ballMaterials = {
    eye: new THREE.MeshStandardMaterial({ color: opts.variant ? color.clone().lerp(new THREE.Color('#ffffff'), 0.45) : new THREE.Color('#c98a2b'), roughness: 0.15, emissive: color, emissiveIntensity: opts.variant ? 0.9 : 0 }),
    pupil: new THREE.MeshStandardMaterial({ color: 0x0a0806, roughness: 0.08 }),
    glint: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    dark: new THREE.MeshStandardMaterial({ color: 0x17110f, roughness: 0.35 }),
    horn: new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.45 }),
  };
  for (const b of plan.balls) {
    const i = byName.get(b.joint)!, o = plan.joints[i].at, q = b.squash ?? [1, 1, 1];
    const m = new THREE.Mesh(ballGeometry, ballMaterials[b.kind]);
    m.position.set(b.at[0] - o[0], b.at[1] - o[1], b.at[2] - o[2]);
    m.scale.set(b.r * q[0], b.r * q[1], b.r * q[2]);
    bones[i].add(m);
  }

  // ── Movement ───────────────────────────────────────────────────────────────
  const bone = (n: string) => bones[byName.get(n)!];
  const rest = (n: string) => plan.joints[byName.get(n)!].at;
  const has = (n: string) => byName.has(n);
  const wave = (x: number) => Math.sin(x * Math.PI * 2);

  /** Bends upper and lower leg so the ankle sits at its resting place plus (dx, dy). */
  function legSolver(a: string, b: string, c: string) {
    const A = rest(a), B = rest(b), C = rest(c);
    const l1 = Math.hypot(B[0] - A[0], B[1] - A[1]), l2 = Math.hypot(C[0] - B[0], C[1] - B[1]);
    const r1 = Math.atan2(B[1] - A[1], B[0] - A[0]), r2 = Math.atan2(C[1] - B[1], C[0] - B[0]);
    const bend = Math.sign((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) || 1;
    const up = bone(a), low = bone(b), foot = bone(c);
    return (dx: number, dy: number, tip: number) => {
      const x = C[0] + dx - A[0], y = C[1] + dy - A[1];
      const d = Math.min(l1 + l2 - 1e-3, Math.max(Math.abs(l1 - l2) + 1e-3, Math.hypot(x, y)));
      const reach = Math.atan2(y, x);
      const w1 = reach - bend * Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
      const kx = Math.cos(w1) * l1, ky = Math.sin(w1) * l1;
      const w2 = Math.atan2(Math.sin(reach) * d - ky, Math.cos(reach) * d - kx);
      up.rotation.z = w1 - r1;
      low.rotation.z = w2 - r2 - up.rotation.z;
      foot.rotation.z = -(up.rotation.z + low.rotation.z) + tip;
    };
  }
  const biped = topology === 'humanoid' || topology === 'winged_biped';
  const legs = [['f', 'L', 0], ['f', 'R', 0.5], ['h', 'L', biped ? 0 : 0.5], ['h', 'R', biped ? 0.5 : 0]]
    .filter(([l, s]) => has(`${l}3${s}`))
    .map(([l, s, phase]) => ({ solve: legSolver(`${l}1${s}`, `${l}2${s}`, `${l}3${s}`), phase: phase as number }));

  let t = 0;
  let walk = 0;
  let breath = 0;
  function tick(dt: number, speed = 1) {
    const step = Math.min(dt, 0.1);
    const pace = Math.min(Math.max(speed, 0), 6);
    walk += (Math.min(1, pace) - walk) * Math.min(1, step * 5);
    t += step * (0.55 + pace * 0.35);
    breath += step;
    const idle = Math.sin(breath * 1.7);

    if (legs.length) {
      const stride = (biped ? 0.13 : 0.15) * walk;
      for (const l of legs) {
        const p = (t + l.phase) % 1;
        const lifting = p > 0.6;
        const q = lifting ? (p - 0.6) / 0.4 : p / 0.6;
        const dx = lifting ? -Math.cos(q * Math.PI) * stride : stride * (1 - 2 * q);
        const lift = lifting ? Math.sin(q * Math.PI) : 0;
        l.solve(dx, lift * 0.1 * walk, -lift * 0.7 * walk);
      }
      // Only ever dip: the legs are already near full reach.
      bone('body').position.y = rest('body')[1] - (0.012 + 0.012 * wave(t * 2)) * walk - 0.004 * (1 - idle);
      bone('chest').rotation.z = 0.02 * wave(t * 2 + 0.2) * walk + idle * 0.008;
      bone('neck').rotation.z = -0.03 * wave(t * 2 + 0.3) * walk - idle * 0.012;
      bone('head').rotation.z = 0.03 * wave(t * 2 + 0.45) * walk;
      bone('head').rotation.y = 0.22 * Math.sin(breath * 0.5) * Math.sin(breath * 0.23);
      for (const [n, a] of [['tail1', 0.16], ['tail2', 0.24], ['tail3', 0.3]] as const) {
        if (has(n)) bone(n).rotation.y = a * Math.sin(breath * 2.1 - a * 6);
      }
      for (const [s, ph] of [['L', 0.5], ['R', 0]] as const) if (has(`a1${s}`)) {
        bone(`a1${s}`).rotation.z = 0.42 * wave(t + ph) * walk;
        bone(`a2${s}`).rotation.z = 0.22 + 0.2 * wave(t + ph) * walk;
      }
    }

    for (const [s, sgn] of [['L', 1], ['R', -1]] as const) if (has(`wing1${s}`)) {
      const w = breath * (2.6 + pace * 0.5);
      bone(`wing1${s}`).rotation.x = sgn * (-0.1 - 0.42 * Math.sin(w));
      bone(`wing2${s}`).rotation.x = sgn * (0.05 - 0.3 * Math.sin(w - 0.7));
      bone(`wing3${s}`).rotation.x = sgn * (0.05 - 0.34 * Math.sin(w - 1.3));
    }

    if (topology === 'serpentine' || topology === 'eel') {
      // The wave travels tail-ward, which is what pushes a snake forward.
      const len = 2.1 / SNAKE_SEGMENTS, k = 6.2, w = breath * (1.6 + pace * 1.4);
      for (let i = 0; i < SNAKE_SEGMENTS; i++) {
        const s = i / SNAKE_SEGMENTS, amp = 0.05 + 0.13 * Math.min(1, s * 2.4);
        const b = bone(`s${i}`);
        b.position.z = amp * Math.sin(k * i * len - w);
        b.rotation.y = Math.atan(amp * k * Math.cos(k * i * len - w)) * (i === 0 ? 0.35 : 1);
      }
      if (topology === 'serpentine') bone('s0').rotation.z = 0.06 * idle;
    }

    if (topology === 'fish' || topology === 'shark') {
      const w = breath * (2.2 + pace * 1.6);
      for (let i = 0; i < FISH_SEGMENTS; i++) bone(`s${i}`).rotation.y = (0.03 + i * 0.055) * Math.sin(w - i * 0.75);
      bone('s0').position.y = rest('s0')[1] + 0.02 * idle;
    }

    if (topology === 'cephalopod') {
      bone('body').position.y = rest('body')[1] + 0.035 * idle;
      for (let arm = 0; arm < 8; arm++) {
        const a = ((arm + 0.5) / 8) * Math.PI * 2;
        for (let i = 0; i < ARM_SEGMENTS; i++) {
          const r = 0.13 * Math.sin(breath * (1.2 + pace * 0.5) - i * 0.8 + arm * 1.9) + i * 0.035;
          bone(`t${arm}_${i}`).rotation.set(-Math.sin(a) * r, 0, Math.cos(a) * r);
        }
      }
    }

    if (topology === 'polyped') {
      bone('body').position.y = rest('body')[1] + 0.006 * idle;
      for (const [s, sgn] of [['L', 1], ['R', -1]] as const) for (let i = 0; i < 3; i++) {
        // Three legs down, three moving, the way insects walk.
        const p = (t * 1.6 + ((i + (sgn > 0 ? 0 : 1)) % 2) * 0.5) % 1;
        const lifting = p > 0.55, q = lifting ? (p - 0.55) / 0.45 : p / 0.55;
        bone(`p${i}a${s}`).rotation.y = sgn * -0.2 * walk * (lifting ? -Math.cos(q * Math.PI) : 1 - 2 * q);
        bone(`p${i}a${s}`).rotation.x = lifting ? -sgn * 0.22 * Math.sin(q * Math.PI) * walk : 0;
      }
      bone('head').rotation.y = 0.12 * Math.sin(breath * 1.1);
    }

    if (topology === 'amorphous') {
      const s = 1 + 0.045 * Math.sin(breath * 2);
      bone('body').scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
      for (let i = 0; i < BLOBS; i++) bone(`b${i}`).position.y = rest(`b${i}`)[1] + 0.05 * Math.sin(breath * 1.5 + i * 1.3);
    }
  }
  tick(0, 0);

  function dispose() {
    // The body geometry is shared with other creatures and stays cached.
    skin.dispose();
    thin.dispose();
    ballGeometry.dispose();
    for (const m of Object.values(ballMaterials)) m.dispose();
    skeleton.dispose();
  }

  return { group, tick, dispose };
}
