/** The 3D view of a shape: which pieces are drawn, where the joints and "take apart" put them, and what shows without WebGL. */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import * as THREE from 'three';
import type { Joint } from '@/components/conkay/workshop/sculpt/solid';

const gl = vi.hoisted(() => ({ on: true, drawn: [] as { geometry?: THREE.BufferGeometry; matrix?: THREE.Matrix4 }[], camera: null as { position: number[]; far: number } | null }));
vi.mock('@/lib/maplibre/webgl', () => ({ hasWebGL2: () => gl.on }));
// jsdom has no WebGL. The scene is read straight off the elements handed to the canvas.
vi.mock('@react-three/fiber', () => ({ Canvas: ({ children, camera }: { children: ReactNode; camera: typeof gl.camera }) => { gl.camera = camera; return <div data-testid="canvas">{children}</div>; } }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));
vi.mock('react/jsx-dev-runtime', async (real) => {
  const r = await real<{ jsxDEV: (...a: unknown[]) => unknown }>();
  return { ...r, jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
    if (type === 'mesh' && props.matrix) { gl.drawn.push(props); return r.jsxDEV('div', { 'data-testid': 'piece', children: props.children }, ...rest); }
    if (type === 'meshStandardMaterial') return r.jsxDEV('i', { 'data-colour': props.color, 'data-opacity': props.opacity }, ...rest);
    return typeof type === 'string' && /^(mesh|group|gridHelper|circleGeometry|shadowMaterial|hemisphereLight|directionalLight)$/.test(type) ? r.jsxDEV('div', { children: props.children }, ...rest) : r.jsxDEV(type, props, ...rest);
  } };
});
import SculptStage from '@/components/conkay/workshop/sculpt/SculptStage';

const block = (x: number) => ({ positions: Float32Array.from([x, 0, 0, x + 10, 0, 0, x, 10, 0, x, 0, 10]), indices: Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) });
const PIECES = [{ name: 'Body', colour: '#ff8800', solid: block(0) }, { name: 'Lid', colour: null, solid: block(40) }];
const SLIDE: Joint = { name: 'out', kind: 'slide', from: 0, to: 30, moves: [{ piece: 'Lid', axis: [1, 0, 0], at: [0, 0, 0], ratio: 1 }] };
const show = (more: Partial<Parameters<typeof SculptStage>[0]> = {}) => { gl.drawn = []; render(<SculptStage pieces={PIECES} joints={[SLIDE]} at={{ out: 0 }} apart={0} only={null} {...more} />); return gl.drawn.slice(-2).map((m) => new THREE.Vector3().setFromMatrixPosition(m.matrix!)); };
afterEach(() => { cleanup(); gl.on = true; });

describe('the 3D view', () => {
  it('draws every piece in its color, at rest where it was made, with the camera far enough back', () => {
    const [body, lid] = show(); expect(screen.getAllByTestId('piece')).toHaveLength(2);
    expect(body.length()).toBe(0); expect(lid.length()).toBe(0);
    const looks = [...document.querySelectorAll('i')].map((e) => [e.dataset.colour, e.dataset.opacity]); expect(looks[0]).toEqual(['#ff8800', '1']); expect(looks[1][0]).toMatch(/^#/);
    expect(new THREE.Vector3(...(gl.camera!.position as [number, number, number])).length()).toBeGreaterThan(50); // the shape is 50 long
    expect(gl.drawn[0].geometry!.getAttribute('position').count).toBe(12); // four faces, three corners each
  });
  it('moves only the piece the joint moves', () => { const [body, lid] = show({ at: { out: 12 } }); expect(body.length()).toBe(0); expect(lid.toArray()).toEqual([12, 0, 0]); });
  it('takes pieces apart away from the middle', () => { const [body, lid] = show({ apart: 1 }); expect(body.x).toBeLessThan(0); expect(lid.x).toBeGreaterThan(0); });
  it('fades the others when one is picked', () => { show({ only: 'Lid' }); expect([...document.querySelectorAll('i')].map((e) => e.dataset.opacity)).toEqual(['0.14', '1']); });
  it('says what still works when there is no WebGL, and draws nothing', () => { gl.on = false; show(); expect(screen.getByTestId('no-webgl').textContent).toMatch(/print files still work/); expect(screen.queryByTestId('canvas')).toBeNull(); });
});
