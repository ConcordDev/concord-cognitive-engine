/**
 * The 3D beam: jsdom has no WebGL, so the canvas is a stand-in that mounts
 * the scene, keeps a real three.js camera, and lets the test step frames.
 * What is checked is what the person sees: which numbers appear, when, in
 * what colour, and where the camera looks.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PerspectiveCamera } from 'three';

const scene = vi.hoisted(() => ({ frames: new Set<{ current: (s: unknown) => void }>(), three: {} as Record<string, unknown>, edges: [] as string[] }));
vi.mock('@react-three/fiber', async () => {
  const R = await import('react');
  return {
    Canvas: ({ children, ...p }: { children: React.ReactNode; 'aria-label'?: string }) => <div role="img" aria-label={p['aria-label']}>{children}</div>,
    useThree: () => scene.three,
    useFrame: (fn: (s: unknown) => void) => {
      const ref = R.useRef(fn);
      R.useEffect(() => { ref.current = fn; });
      R.useEffect(() => { scene.frames.add(ref); return () => { scene.frames.delete(ref); }; }, []);
    },
  };
});
vi.mock('@react-three/drei', () => ({
  Edges: ({ color }: { color: string }) => <i data-edge={color} />,
  Line: ({ color }: { color: string }) => <i data-line={color} />,
  Grid: () => null, OrbitControls: () => null, GizmoHelper: () => null, GizmoViewport: () => null,
}));
vi.mock('@react-three/postprocessing', () => ({ Bloom: () => null, EffectComposer: () => null }));

import BeamViewport from '@/components/conkay/workspace/BeamViewport';

const dims = { length: 4000, height: 200, flangeWidth: 100, flangeThickness: 10, webThickness: 6 };
const callouts = { maxStressMPa: 181.26, maxDeflectionMm: 7.4567, safetyFactor: 1.379, pass: true, solveKey: 's1' };
const base = { dims, support: 'cantilever', utilization: null, view: 'isometric', display: 'stress', showDims: false } as React.ComponentProps<typeof BeamViewport>;
let camera: PerspectiveCamera;
let target: ReturnType<typeof vi.fn>;
const step = () => act(() => { camera.updateMatrixWorld(); for (const f of scene.frames) f.current({ clock: { getElapsedTime: () => 0.7 } }); });
const edges = (c: HTMLElement, colour: string) => c.querySelectorAll(`[data-edge="${colour}"]`).length;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // jsdom doesn't know <mesh>
  scene.frames.clear();
  camera = new PerspectiveCamera(38, 1.6, 0.01, 200);
  target = vi.fn();
  scene.three = { camera, size: { width: 800, height: 500 }, controls: { target: { set: target }, update: vi.fn() } };
});

describe('The beam view', () => {
  it('shows no results before a solve', () => {
    const { container } = render(<BeamViewport {...base} />);
    expect(screen.getByRole('img', { name: /hologram of the I-beam/ })).toBeTruthy();
    expect(container.textContent).not.toMatch(/MPa|SF|δ/);
    expect(edges(container, '#ff4f61')).toBe(0);
    expect(container.querySelectorAll('mesh').length).toBeGreaterThan(24); // three parts for each of eight sections
  });

  it('shows the solver\'s own numbers after one, at the worst section', () => {
    const { container } = render(<BeamViewport {...base} utilization={[0.725, 0.4, 0.2, 0.1]} callouts={callouts} />);
    expect(container.textContent).toContain('σ max 181.3 MPa · util 72.5%');
    expect(container.textContent).toContain('δ max 7.457 mm');
    expect(container.textContent).toContain('SF 1.38 · PASS');
    expect(container.querySelector('[data-tone]')).toBeNull();
  });

  it('marks an overloaded section and a failed check in red', () => {
    const { container } = render(<BeamViewport {...base} utilization={[1.2, 0.4]} callouts={{ ...callouts, pass: false, safetyFactor: 0.83 }} />);
    expect(container.textContent).toContain('SF 0.83 · FAIL');
    expect(container.querySelectorAll('[data-tone="fail"]')).toHaveLength(2);
    expect(edges(container, '#ff4f61')).toBe(3); // only the overloaded section's three parts
  });

  it('warns above 80 percent, and drops the colours outside the stress view', () => {
    const { container, rerender } = render(<BeamViewport {...base} utilization={[0.9]} callouts={callouts} />);
    expect(container.querySelectorAll('[data-tone="warn"]')).toHaveLength(1);
    rerender(<BeamViewport {...base} display="solid" utilization={[1.4]} callouts={callouts} />);
    expect(edges(container, '#ff4f61')).toBe(0);
  });

  it('puts each size on the model and opens its field when clicked', () => {
    const onDimFocus = vi.fn();
    render(<BeamViewport {...base} showDims onDimFocus={onDimFocus} />);
    for (const t of ['L = 4000 mm', 'D = 200 mm', 'W = 100 mm', 't_f = 10 mm', 't_w = 6 mm']) fireEvent.click(screen.getByText(t));
    expect(onDimFocus.mock.calls.map((c) => c[0])).toEqual(['length', 'height', 'flangeWidth', 'flangeThickness', 'webThickness']);
  });

  it('places labels over the model once a frame is drawn', () => {
    render(<BeamViewport {...base} showDims />);
    const label = screen.getByText('L = 4000 mm');
    expect(label.style.opacity).toBe('0');
    step();
    expect(label.style.opacity).toBe('1');
    const [, x, y] = label.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/)!.map(Number);
    expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(400); // the left half of the view
    expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(250); // above the beam
  });

  it('looks from the chosen side, clear of the panel on the left', () => {
    const { rerender } = render(<BeamViewport {...base} view="front" leftInset={0.25} />);
    expect(camera.position.x).toBeCloseTo(-1); expect(camera.position.y).toBeCloseTo(0); expect(camera.position.z).toBeGreaterThan(3);
    expect(target).toHaveBeenLastCalledWith(-1, 0, 0);
    rerender(<BeamViewport {...base} view="top" />);
    expect(camera.position.y).toBeGreaterThan(3);
    rerender(<BeamViewport {...base} view="end" leftInset={0.25} />);
    expect(camera.position.x).toBeGreaterThan(3); expect(target).toHaveBeenLastCalledWith(0, 0, 0);
  });

  it('shows the scan only while a solve is running, and draws each kind of support', () => {
    const count = (p: Partial<typeof base>) => { const v = render(<BeamViewport {...base} {...p} />); const n = v.container.querySelectorAll('mesh').length; step2(v.container); v.unmount(); return n; };
    const step2 = (c: HTMLElement) => { for (const m of c.querySelectorAll('mesh')) Object.assign(m, { position: { x: 0 } }); step(); };
    const idle = count({});
    expect(count({ solving: true })).toBe(idle + 1);
    expect(count({ support: 'fixed' })).toBe(idle + 1);
    expect(count({ support: 'simply-supported' })).toBe(idle + 1);
  });
});
