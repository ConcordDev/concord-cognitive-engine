// MeshArtifactView — the viewer's own controls around the 3D canvas: the
// millimetre readout (size / grid / scale bar / mass), Measure, Dims,
// Section with its slider, the standard views, STL / GLB / STEP export of
// the real geometry, the parts panel (collapse, hide, isolate), and the
// GLB loading / failure states. The canvas itself is stubbed (WebGL).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

vi.mock('@react-three/fiber', () => ({ Canvas: () => <div data-testid="canvas" />, useThree: () => ({}), useFrame: () => undefined }));
vi.mock('@react-three/drei', () => ({ Bounds: () => null, Edges: () => null, Grid: () => null, OrbitControls: () => null, ContactShadows: () => null, Environment: () => null, Lightformer: () => null, Line: () => null, Html: () => null }));
const loadAsync = vi.fn();
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class { setWithCredentials() {} loadAsync(u: string) { return loadAsync(u); } },
}));

import MeshArtifactView from '@/components/chat/MeshArtifactView';
import { STEP_EXPORT } from '@/lib/mesh/engineering-view';

// a 100 × 50 × 20 mm box's corners as two triangles is enough geometry
const positions = [0, 0, 0, 100, 0, 0, 0, 50, 0, 100, 50, 20, 0, 50, 20, 100, 0, 20];
const indices = [0, 1, 2, 3, 4, 5];
const MM = { units: 'mm', geometryUnits: 'mm', bbox_mm: { length: 100, width: 50, height: 20 } } as const;

let downloads: Array<{ name: string; type: string; size: number }> = [];
beforeEach(() => {
  downloads = [];
  loadAsync.mockReset();
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
    downloads.push({ name: '', type: b.type, size: b.size });
    return 'blob:x';
  };
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads[downloads.length - 1].name = this.download;
  });
});
afterEach(() => { vi.restoreAllMocks(); cleanup(); });

describe('MeshArtifactView — tools and readout', () => {
  it('renders nothing with no geometry and no media URL', () => {
    const { container } = render(<MeshArtifactView positions={[0, 0, 0]} indices={[0]} />);
    expect(container.innerHTML).toBe('');
  });

  it('the readout states size, grid, scale bar, mass and the STEP note', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} engineering={{ massKg: 1.25 }} />);
    expect(screen.getByTestId('mesh-dimensions').textContent).toMatch(/100/);
    expect(screen.getByTestId('mesh-unit-grid').textContent).toMatch(/^grid \d+(\.\d+)? mm$/);
    expect(screen.getByTestId('mesh-scale-bar').textContent).toMatch(/^\d+(\.\d+)? mm$/);
    expect(screen.getByTestId('mesh-mass').textContent).toMatch(/1\.25/);
    expect(screen.getByTestId('step-note').textContent).toBe(STEP_EXPORT.note);
  });

  it('a unitless mesh says mesh units and draws no dimension lines', () => {
    render(<MeshArtifactView positions={positions} indices={indices} units="unitless" />);
    expect(screen.getByTestId('mesh-dimensions').textContent).toBe('unitless (not to scale)');
    expect(screen.getByTestId('mesh-unit-grid').textContent).toBe('grid (mesh units)');
    expect(screen.getByTestId('mesh-scale-bar').textContent).toBe('mesh units');
    expect(screen.queryByTestId('mesh-dims-toggle')).toBeNull();
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(screen.getByText(/^section x = \d+\.\d{2}$/)).toBeTruthy();
  });

  it('Measure arms the probe with an honest prompt and turns off again', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    const btn = screen.getByTestId('mesh-measure');
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('mesh-measure-readout').textContent).toBe('Click two points on the model.');
    fireEvent.click(btn);
    expect(screen.queryByTestId('mesh-measure-readout')).toBeNull();
  });

  it('Dims toggles the dimension lines measured from the model', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    const dims = screen.getByTestId('mesh-dims-toggle');
    expect(dims.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(dims);
    expect(dims.getAttribute('aria-pressed')).toBe('false');
  });

  it('Section shows a cut position in mm that follows the slider', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(screen.getByText('section x = 50 mm')).toBeTruthy();
    fireEvent.change(screen.getByTestId('mesh-section'), { target: { value: '250' } });
    expect(screen.getByText('section x = 25 mm')).toBeTruthy();
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(screen.queryByTestId('mesh-section')).toBeNull();
  });

  it('the standard views and Orbit are mutually exclusive', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    const orbit = screen.getByTestId('view-orbit');
    expect(orbit.getAttribute('aria-pressed')).toBe('true');
    const views = screen.getAllByRole('button').filter((b) => /^view-/.test(b.getAttribute('data-testid') || '') && b !== orbit);
    expect(views.length).toBeGreaterThan(0);
    fireEvent.click(views[0]);
    expect(views[0].getAttribute('aria-pressed')).toBe('true');
    expect(orbit.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(orbit);
    expect(orbit.getAttribute('aria-pressed')).toBe('true');
  });

  it('exports the real geometry as STL, GLB and STEP files', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM} />);
    fireEvent.click(screen.getByTestId('export-stl'));
    fireEvent.click(screen.getByTestId('export-glb'));
    fireEvent.click(screen.getByTestId('export-step'));
    expect(downloads.map((d) => [d.name, d.type])).toEqual([
      ['model.stl', 'model/stl'],
      ['model.glb', 'model/gltf-binary'],
      ['model.stp', 'application/step'],
    ]);
    for (const d of downloads) expect(d.size).toBeGreaterThan(0);
  });

  it('the parts panel collapses, and hides / isolates a part', () => {
    render(<MeshArtifactView positions={positions} indices={indices} {...MM}
      partList={[{ name: 'lid', size_mm: [100, 50, 2] }, { name: 'base', size_mm: { x: 100, y: 50, z: 18 } }]} />);
    expect(screen.getByText('Parts (2)')).toBeTruthy();
    expect(screen.getByText('100×50×2')).toBeTruthy();
    expect(screen.getByText('100×50×18')).toBeTruthy();
    const hide = screen.getByTestId('part-hide-lid');
    fireEvent.click(hide);
    expect(hide.getAttribute('aria-pressed')).toBe('true');
    expect(hide.getAttribute('aria-label')).toBe('Show lid');
    fireEvent.click(hide);
    expect(hide.getAttribute('aria-label')).toBe('Hide lid');
    const iso = screen.getByTestId('part-isolate-base');
    fireEvent.click(iso);
    expect(iso.getAttribute('aria-pressed')).toBe('true');
    // isolating one part shows the other as hidden
    expect(screen.getByTestId('part-hide-lid').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(iso);
    expect(iso.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByTestId('mesh-parts-toggle'));
    expect(screen.queryByTestId('mesh-parts-tree')).toBeNull();
  });

  it('a host can turn the parts panel off', () => {
    render(<MeshArtifactView positions={positions} indices={indices} partsPanel={false} />);
    expect(screen.queryByTestId('mesh-part-sizes')).toBeNull();
  });

  it('a media URL shows a loading state, then says when the GLB cannot load', async () => {
    let reject: (e: Error) => void = () => {};
    loadAsync.mockReturnValue(new Promise((_, rej) => { reject = rej; }));
    const { container } = render(<MeshArtifactView url="/api/media/abc/stream" />);
    await waitFor(() => expect(loadAsync).toHaveBeenCalledWith('/api/media/abc/stream'));
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    reject(new Error('404'));
    expect(await screen.findByText('This 3D model could not be loaded.')).toBeTruthy();
    // no geometry to export
    expect((screen.getByTestId('export-stl') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a failed GLB with inline positions falls back to drawing the positions', async () => {
    loadAsync.mockRejectedValue(new Error('offline'));
    render(<MeshArtifactView url="/api/media/abc/stream" positions={positions} indices={indices} {...MM} />);
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeTruthy());
    expect(screen.queryByText('This 3D model could not be loaded.')).toBeNull();
    expect((screen.getByTestId('export-stl') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a URL that is not a private media stream is ignored', () => {
    const { container } = render(<MeshArtifactView url="https://evil.example/model.glb" />);
    expect(container.innerHTML).toBe('');
    expect(loadAsync).not.toHaveBeenCalled();
  });
});
