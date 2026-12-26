/**
 * What the 3D views actually draw. Only the graphics card is replaced: the
 * geometry, the camera and the hit test are three.js itself, and the scene is
 * written out as elements so it can be read and clicked.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import * as THREE from 'three';

const views = vi.hoisted(() => ({ camera: null as unknown, canvas: null as HTMLCanvasElement | null, target: { set: vi.fn() } }));
vi.mock('three', async (original) => {
  const three = await original<typeof THREE>();
  class WebGLRenderer {
    domElement = document.createElement('canvas');
    constructor() { views.canvas = this.domElement; }
    setPixelRatio() {} setSize() {} dispose() {}
    render(scene: THREE.Scene, camera: THREE.Camera) { views.camera = camera; scene.updateMatrixWorld(); camera.updateMatrixWorld(); }
  }
  class PMREMGenerator { fromScene() { return { texture: { dispose() {} }, dispose() {} }; } fromEquirectangular() { return { texture: { dispose() {} }, dispose() {} }; } dispose() {} }
  return { ...three, WebGLRenderer, PMREMGenerator };
});
vi.mock('@react-three/fiber', async () => {
  const three = await vi.importActual<typeof THREE>('three');
  const state = { gl: {}, scene: {}, camera: new three.PerspectiveCamera(), controls: { target: views.target, update: () => {} } };
  return { Canvas: ({ children }: { children: ReactNode }) => <div data-testid="scene">{children}</div>, useThree: (pick?: (s: unknown) => unknown) => (pick ? pick(state) : state) };
});
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null, ContactShadows: () => null }));
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({ RoomEnvironment: class { dispose() {} } }));
vi.mock('three/examples/jsm/loaders/HDRLoader.js', () => ({ HDRLoader: class { load() {} } }));
vi.mock('@/lib/maplibre/webgl', () => ({ hasWebGL2: () => true }));

import StlViewer from '@/components/conkay/designs/StlViewer';
import { AssemblyViewer, type VehicleAssembly } from '@/components/conkay/designs/AssemblyViewer';
import { SandboxArena3D } from '@/components/sandbox/SandboxArena3D';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('a part model', () => {
  const stl = `solid p\n${'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 4\nendloop\nendfacet\n'}endsolid p\n`;
  it('is drawn once it loads', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(stl).buffer })));
    const { container } = render(<StlViewer url="/part.stl" />);
    await waitFor(() => expect(container.querySelector('mesh')).toBeTruthy());
  });
  it('a missing file is reported, not drawn', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const onError = vi.fn();
    const { container } = render(<StlViewer url="/none.stl" onError={onError} />);
    await waitFor(() => expect(onError).toHaveBeenCalledWith('model request failed (404)'));
    expect(container.querySelector('mesh')).toBeNull();
  });
});

describe('the practice arena', () => {
  it('a click lands on the dummy under it, and nowhere else', () => {
    let frame: () => void = () => {};
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const onHit = vi.fn();
    const props = { timeScale: 1, flashId: null, onHitDummy: onHit };
    const { rerender } = render(<SandboxArena3D {...props} dummies={[{ id: 'd1', hp: 80, maxHp: 100 }]} />);
    const canvas = views.canvas!;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    act(() => { frame(); });
    const at = new THREE.Vector3(0, 1.3, -5).project(views.camera as THREE.Camera);
    const spot = { clientX: (at.x + 1) * 100, clientY: (1 - at.y) * 100 };
    fireEvent.click(canvas, spot); fireEvent.contextMenu(canvas, spot);
    expect(onHit.mock.calls).toEqual([['d1', false], ['d1', true]]);
    fireEvent.click(canvas, { clientX: 2, clientY: 2 });
    expect(onHit).toHaveBeenCalledTimes(2);
    rerender(<SandboxArena3D {...props} flashId="d1" dummies={[]} />);
    act(() => { frame(); });
    fireEvent.click(canvas, spot);
    expect(onHit).toHaveBeenCalledTimes(2);
  });
});

describe('the assembled car', () => {
  const tri = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], indices: [0, 1, 2] };
  const part = (id: string, role: string, group: string, extra = {}) => ({ id, name: id, group, role, placement: { x: 1, y: -0.8, z: 0.3 }, half: [0.3, 0.1, 0.3], geometry: { kind: 'envelope', label: role }, explode: { axis: 'y', sign: -1, rank: 2 }, ...extra });
  const car = {
    components: [part('BODY_SHELL', 'body', 'exterior'), part('TIRE_FL', 'wheel', 'wheels'), part('SEAT_1', 'seat', 'interior'), part('TAIL_L', 'lamp', 'exterior'), part('MIRROR_L', 'mirror', 'exterior'), part('DOOR_L', 'opening', 'exterior', { mesh: { side: 'L', outline: [[0, 0], [1, 0], [1, 1]] } })],
    checks: [{ id: 'ingress', status: 'fail', detail: 'short', parts: ['SEAT_1'] }],
    surface: { source: 'cad.body', mesh: { positions: tri.positions, normals: tri.normals, paint: tri.indices, glass: tri, bounds: { min: [0, -1, 0], max: [4, 1, 1.2] } },
      overlays: { source: 'cad.design-surface', onSolid: 'cad.body', skinTrimmed: false, panelLines: [{ id: 'l', kind: 'door', polylines: [[0, 0, 0, 1, 0, 0]], samples: 2, missed: 0 }], glass: [{ id: 'g', kind: 'screen', ...tri, samples: 3, missed: 0 }], lamps: [] } },
    wheel: { tire: tri, rim: tri, disc: tri, caliper: tri },
  } as unknown as VehicleAssembly;
  const wheels = () => screen.getByTestId('scene').querySelectorAll('mesh[name="tyre"]').length;

  it('draws each wheel, shows the cabin in engineering, and selects what is clicked', async () => {
    render(<AssemblyViewer assembly={car} />);
    await screen.findByTestId('scene');
    expect(wheels()).toBe(1);
    const count = () => screen.getByTestId('scene').querySelectorAll('mesh').length;
    const studio = count();
    fireEvent.click(screen.getByText('Engineering'));
    expect(count()).toBeGreaterThan(studio);
    fireEvent.click(screen.getByTestId('checks-overlay'));
    expect(screen.getByTestId('scene').innerHTML).toContain('#fb7185');
    fireEvent.click(screen.getByTestId('scene').querySelector('mesh')!);
    expect(screen.getByTestId('inspector').textContent).toMatch(/BODY_SHELL/);
  });
  it('hides a hidden part, isolates one, and moves the camera to a preset', async () => {
    render(<AssemblyViewer assembly={car} />);
    await screen.findByTestId('scene');
    fireEvent.click(screen.getByTestId('part-TIRE_FL'));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(wheels()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(wheels()).toBe(1);
    fireEvent.click(screen.getByTestId('part-SEAT_1'));
    fireEvent.click(screen.getByRole('button', { name: 'Isolate' }));
    expect(wheels()).toBe(0);
    fireEvent.click(screen.getByTestId('section-x'));
    fireEvent.click(screen.getByTestId('cam-side'));
    expect(views.target.set).toHaveBeenCalled();
  });
});
