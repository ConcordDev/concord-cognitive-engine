import * as THREE from 'three';
import { describe, it, expect } from 'vitest';
import { createCreatureMesh, type CreatureTopology } from '@/lib/world-lens/creature-mesh-builder';
import { planFor } from '@/lib/world-lens/creature-anatomy';

const ALL: CreatureTopology[] = ['quadruped', 'winged_quadruped', 'winged_biped', 'serpentine', 'eel', 'fish', 'shark', 'cephalopod', 'polyped', 'amorphous', 'humanoid'];
const skinOf = (g: THREE.Group) => g.children.find((c) => (c as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh;
const jointAt = (g: THREE.Group, name: string) => { g.updateMatrixWorld(true); return g.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()); };

describe('creature bodies', () => {
  it.each(ALL)('%s is one closed skin that points outward and follows its joints', (topology) => {
    const c = createCreatureMesh(THREE, { topology });
    const g = skinOf(c.group).geometry;
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), w = g.getAttribute('skinWeight'), idx = g.getIndex()!;
    expect(pos.count).toBeGreaterThan(400);
    expect(pos.count).toBeLessThan(12000);
    const edges = new Map<string, number>();
    const [a, b, d, n] = [0, 1, 2, 3].map(() => new THREE.Vector3());
    let outward = 0, volume = 0;
    for (let i = 0; i < idx.count; i += 3) {
      const t = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
      for (let e = 0; e < 3; e++) { const p = t[e], q = t[(e + 1) % 3]; const k = p < q ? `${p}_${q}` : `${q}_${p}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
      a.fromBufferAttribute(pos, t[0]); b.fromBufferAttribute(pos, t[1]); d.fromBufferAttribute(pos, t[2]); n.fromBufferAttribute(nor, t[0]);
      volume += a.dot(b.clone().cross(d)) / 6;
      if (b.clone().sub(a).cross(d.clone().sub(a)).dot(n) > 0) outward++;
    }
    expect(volume).toBeGreaterThan(0);
    expect(outward / (idx.count / 3)).toBeGreaterThan(0.95);
    // Every edge is shared: no holes in the skin.
    expect([...edges.values()].filter((x) => x % 2 === 1)).toHaveLength(0);
    for (let i = 0; i < w.count; i++) expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 3);
    c.dispose();
  });

  it.each(ALL)('%s moves smoothly and stays finite', (topology) => {
    const c = createCreatureMesh(THREE, { topology, variant: 'storm' });
    const names = planFor(topology).joints.map((j) => j.name);
    let last = names.map((n) => jointAt(c.group, n)), moved = 0;
    for (let f = 0; f < 120; f++) {
      c.tick(1 / 60, 1);
      const now = names.map((n) => jointAt(c.group, n));
      now.forEach((p, i) => { const d = p.distanceTo(last[i]); expect(Number.isFinite(d)).toBe(true); expect(d).toBeLessThan(0.06); moved += d; });
      last = now;
    }
    expect(moved).toBeGreaterThan(0.2);
    c.dispose();
  });

  it('keeps a standing foot on the ground while walking', () => {
    const c = createCreatureMesh(THREE, { topology: 'quadruped' });
    const rest = planFor('quadruped').joints.find((j) => j.name === 'f3L')!.at[1];
    for (let f = 0; f < 90; f++) c.tick(1 / 60, 1);
    let lowest = 9, planted = 0;
    for (let f = 0; f < 120; f++) { c.tick(1 / 60, 1); const y = jointAt(c.group, 'f3L').y; lowest = Math.min(lowest, y); if (Math.abs(y - rest) < 0.03) planted++; }
    expect(lowest).toBeGreaterThan(rest - 0.035);
    expect(planted).toBeGreaterThan(50);
  });

  it('shares one body between creatures, and marks a variant', () => {
    const a = createCreatureMesh(THREE, { topology: 'fish', coatColor: '#ff0000' });
    const b = createCreatureMesh(THREE, { topology: 'fish', coatColor: '#00ff00' });
    const v = createCreatureMesh(THREE, { topology: 'fish', variant: 'magma' });
    expect(skinOf(a.group).geometry).toBe(skinOf(b.group).geometry);
    expect(skinOf(v.group).geometry).not.toBe(skinOf(a.group).geometry);
    expect((skinOf(a.group).material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff0000');
  });
});
