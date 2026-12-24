// MeshArtifactView — the scene inside the canvas. @react-three/fiber is
// replaced by a pass-through Canvas (its children render as plain DOM
// nodes, no WebGL), so the scene graph the viewer builds can be checked:
// one mesh per build part with its check colour, blueprint parts drawn as
// a wireframe that reveals to solid only when that part's real check
// arrives (driven by the frame clock, not a timer), the selection glow,
// clicking a part to pick it, a click on empty space clearing the pick,
// the section clip applied to the scene, and the dimension lines.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { PerspectiveCamera } from 'three';

type FrameCb = (s: { clock: { elapsedTime: number }; camera: PerspectiveCamera; size: { width: number; height: number } }) => void;
const frames = new Set<FrameCb>();
const sceneMats: Array<{ clippingPlanes?: unknown[] }> = [{}];
const fakeScene = {
  traverse(fn: (o: unknown) => void) { fn({ isMesh: true, material: sceneMats[0] }); },
  children: [],
};
const domEl = document.createElement('div');
const threeState = { size: { width: 800, height: 600 }, invalidate: () => undefined, scene: fakeScene, camera: {}, gl: { domElement: domEl } };
let missed: (() => void) | undefined;

// React warns about the three.js intrinsic tags (<mesh>, <group>, …) when
// they reach react-dom; that noise is expected here and silenced.
const realError = console.error;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    const m = String(a[0]);
    if (/unrecognized in this browser|is using incorrect casing|React does not recognize|Received `(true|false)` for a non-boolean|Invalid value for prop|non-boolean attribute/.test(m)) return;
    realError(...(a as []));
  });
  frames.clear();
  sceneMats[0] = {};
  missed = undefined;
});
afterEach(() => { vi.restoreAllMocks(); cleanup(); });

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children, onPointerMissed }: { children: React.ReactNode; onPointerMissed?: () => void }) => {
    missed = onPointerMissed;
    return <div data-testid="canvas">{children}</div>;
  },
  useThree: (sel?: (s: unknown) => unknown) => (sel ? sel(threeState) : threeState),
  useFrame: (cb: FrameCb) => {
    React.useEffect(() => { frames.add(cb); return () => { frames.delete(cb); }; });
  },
}));
vi.mock('@react-three/drei', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    Bounds: Pass,
    Environment: Pass,
    Edges: React.forwardRef<unknown, { color?: string }>(function Edges({ color }, ref) {
      React.useImperativeHandle(ref, () => ({ material: { opacity: 0.9 } }));
      return <i data-edges={color} />;
    }),
    Grid: () => <i data-testid="grid" />,
    OrbitControls: () => null,
    ContactShadows: () => <i data-testid="contact-shadows" />,
    Lightformer: () => null,
    Line: () => <i data-line="" />,
    Html: Pass,
  };
});

import MeshArtifactView from '@/components/chat/MeshArtifactView';
import { PART_STATUS_COLOR } from '@/lib/mesh/engineering-view';

const positions = [0, 0, 0, 100, 0, 0, 0, 50, 0, 100, 50, 20, 0, 50, 20, 100, 0, 20];
const indices = [0, 1, 2, 3, 4, 5];
const MM = { units: 'mm', geometryUnits: 'mm', bbox_mm: { length: 100, width: 50, height: 20 } } as const;
const partRanges = [{ id: 'LID', name: 'lid', nodeName: 'lid', i0: 0, i1: 3 }, { id: 'BASE', name: 'base', nodeName: 'base', i0: 3, i1: 6 }];

const meshByName = (c: HTMLElement, n: string) => c.querySelector(`mesh[name="${n}"]`) as HTMLElement | null;
// What a real frame carries: the clock, and a camera 300 mm in front of the model.
const camera = new PerspectiveCamera(40, 800 / 600, 1, 1000);
const tick = (t: number, z = 300) => act(() => {
  camera.position.set(50, 25, z);
  camera.updateMatrixWorld();
  for (const f of [...frames]) f({ clock: { elapsedTime: t }, camera, size: threeState.size });
});

describe('MeshArtifactView — scene', () => {
  it('a plain model draws one mesh, the stage, the grid and dimension lines', () => {
    const { container } = render(<MeshArtifactView positions={positions} indices={indices} {...MM} color="#ff0000" />);
    expect(container.querySelectorAll('mesh').length).toBe(1);
    expect(container.querySelector('meshstandardmaterial')?.getAttribute('color')).toBe('#ff0000');
    expect(screen.getByTestId('grid')).toBeTruthy();
    expect(screen.getByTestId('contact-shadows')).toBeTruthy();
    // three axes, each a dimension line + two extension lines, each labelled
    expect(container.querySelectorAll('[data-line]').length).toBe(9);
    expect(screen.getByTestId('mesh-dim-x').textContent).toMatch(/mm/);
    fireEvent.click(screen.getByTestId('mesh-dims-toggle'));
    expect(container.querySelectorAll('[data-line]').length).toBe(0);
  });

  it('each size label follows its line on screen, and hides once the line is behind the camera', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    const label = screen.getByTestId('mesh-dim-x');
    expect(label.style.opacity).toBe('0'); // not shown in a wrong place before the first frame
    tick(0);
    const [x, y] = label.style.transform.match(/-?[\d.]+(?=px)/g)!.map(Number);
    expect(label.style.opacity).toBe('1');
    expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(800);
    expect(y).toBeGreaterThan(300); expect(y).toBeLessThan(600); // the length runs along the bottom edge
    expect(screen.getByTestId('mesh-dim-y').style.transform).not.toBe(label.style.transform);
    tick(1, -300);
    expect(label.style.opacity).toBe('0');
  });

  it('a build draws one mesh per part in its check colour; the picked part glows', () => {
    const { container } = render(<MeshArtifactView positions={positions} indices={indices} {...MM} partRanges={partRanges}
      partStatus={{ LID: 'fail', BASE: 'pass' }} selectedPart="BASE" onPickPart={vi.fn()} />);
    const lid = meshByName(container, 'part-mesh-LID')!;
    const base = meshByName(container, 'part-mesh-BASE')!;
    expect(lid.querySelector('meshstandardmaterial')?.getAttribute('color')).toBe(PART_STATUS_COLOR.fail);
    expect(base.querySelector('meshstandardmaterial')?.getAttribute('color')).toBe(PART_STATUS_COLOR.pass);
    expect(base.querySelector('meshstandardmaterial')?.getAttribute('emissive')).toBe('#38bdf8');
    expect(lid.querySelector('meshstandardmaterial')?.getAttribute('emissive')).toBe('#000000');
  });

  it('clicking a part picks it, clicking the picked part clears it, empty space clears it', () => {
    const onPick = vi.fn();
    const { container, rerender } = render(<MeshArtifactView positions={positions} indices={indices} {...MM} partRanges={partRanges}
      partStatus={{ LID: 'fail' }} selectedPart={null} onPickPart={onPick} />);
    fireEvent.click(meshByName(container, 'part-mesh-LID')!);
    expect(onPick).toHaveBeenLastCalledWith('LID');
    rerender(<MeshArtifactView positions={positions} indices={indices} {...MM} partRanges={partRanges}
      partStatus={{ LID: 'fail' }} selectedPart="LID" onPickPart={onPick} />);
    fireEvent.click(meshByName(container, 'part-mesh-LID')!);
    expect(onPick).toHaveBeenLastCalledWith(null);
    onPick.mockClear();
    missed?.();
    expect(onPick).toHaveBeenCalledWith(null);
    // while measuring, a click on the model is a measure point, not a pick
    fireEvent.click(screen.getByTestId('mesh-measure'));
    expect(missed).toBeUndefined();
  });

  it('a hidden part and an over-short range are not drawn', () => {
    const { container } = render(<MeshArtifactView positions={positions} indices={indices} {...MM}
      partRanges={[...partRanges, { id: 'NUB', name: 'nub', nodeName: 'nub', i0: 0, i1: 2 }]}
      partStatus={{ LID: 'pass', BASE: 'pass', NUB: 'pass' }} onPickPart={vi.fn()} />);
    expect(meshByName(container, 'part-mesh-NUB')).toBeNull();
    fireEvent.click(screen.getByTestId('part-hide-lid'));
    expect(meshByName(container, 'part-mesh-LID')).toBeNull();
    expect(meshByName(container, 'part-mesh-BASE')).not.toBeNull();
  });

  it('blueprint: unchecked parts are wireframes; a part reveals to solid when its check arrives, on the frame clock', () => {
    const props = { positions, indices, ...MM, partRanges, blueprint: true, onPickPart: vi.fn() };
    const { container, rerender } = render(<MeshArtifactView {...props} partStatus={{}} />);
    const lid0 = meshByName(container, 'part-mesh-LID')!;
    expect(lid0.querySelector('meshbasicmaterial')).not.toBeNull();
    expect(lid0.querySelector('meshstandardmaterial')).toBeNull();

    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
    rerender(<MeshArtifactView {...props} partStatus={{ LID: 'pass' }} />);
    const solid = meshByName(container, 'part-mesh-LID')!;
    const mat = solid.querySelector('meshstandardmaterial')!;
    expect(mat.getAttribute('color')).toBe(PART_STATUS_COLOR.pass);
    expect(mat.getAttribute('opacity')).toBe('0'); // reveal starts transparent
    // the outline stays over it while it reveals
    expect(container.querySelectorAll('meshbasicmaterial').length).toBe(2);
    tick(10); // first frame stamps the start
    tick(10.3);
    tick(11); // past the reveal duration → done
    expect(meshByName(container, 'part-mesh-LID')!.querySelector('meshstandardmaterial')!.getAttribute('opacity')).toBe('1');
    // only BASE (still unchecked) keeps a blueprint outline
    expect(container.querySelectorAll('meshbasicmaterial').length).toBe(1);
  });

  it('blueprint with reduced motion: the part goes straight to solid', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    const props = { positions, indices, ...MM, partRanges, blueprint: true };
    const { container, rerender } = render(<MeshArtifactView {...props} partStatus={{}} />);
    rerender(<MeshArtifactView {...props} partStatus={{ LID: 'warn' }} />);
    expect(meshByName(container, 'part-mesh-LID')!.querySelector('meshstandardmaterial')!.getAttribute('opacity')).toBe('1');
  });

  it('Section clips the scene materials; turning it off clears the clip', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    expect(sceneMats[0].clippingPlanes).toEqual([]);
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(sceneMats[0].clippingPlanes).toHaveLength(1);
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(sceneMats[0].clippingPlanes).toEqual([]);
  });

  it('Measure listens for clicks on the canvas only while armed', () => {
    const add = vi.spyOn(domEl, 'addEventListener');
    const remove = vi.spyOn(domEl, 'removeEventListener');
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    expect(add).not.toHaveBeenCalledWith('pointerdown', expect.any(Function));
    fireEvent.click(screen.getByTestId('mesh-measure'));
    expect(add).toHaveBeenCalledWith('pointerdown', expect.any(Function));
    // a press on a zero-size canvas is ignored, not a crash
    domEl.dispatchEvent(new Event('pointerdown'));
    expect(screen.getByTestId('mesh-measure-readout').textContent).toBe('Click two points on the model.');
    fireEvent.click(screen.getByTestId('mesh-measure'));
    expect(remove).toHaveBeenCalledWith('pointerdown', expect.any(Function));
  });
});
