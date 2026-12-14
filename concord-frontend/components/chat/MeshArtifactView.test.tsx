import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@react-three/fiber', () => ({
  Canvas: () => <div data-testid="webgl" />,
  useFrame: () => undefined,
  useThree: () => ({ camera: {}, scene: { children: [], traverse() {} }, gl: { domElement: document.createElement('canvas') } }),
}));
vi.mock('@react-three/drei', () => ({
  Bounds: ({ children }: { children?: unknown }) => children,
  Edges: () => null,
  OrbitControls: () => null,
  Grid: () => null,
  ContactShadows: () => null,
  Environment: () => null,
  Lightformer: () => null,
  Line: () => null,
  Html: () => null,
}));

import MeshArtifactView from './MeshArtifactView';

const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const indices = [0, 1, 2];

describe('MeshArtifactView scale chrome', () => {
  it('shows the millimetre bbox, grid and scale bar', () => {
    render(
      <MeshArtifactView
        positions={positions}
        indices={indices}
        units="mm"
        geometryUnits="m"
        bbox_mm={{ length: 405, height: 880, width: 330 }}
        partList={[{ name: 'torso', size_mm: [180, 320, 220] }]}
      />,
    );
    expect(screen.getByTestId('mesh-dimensions').textContent).toBe('405 × 880 × 330 mm (long × tall × wide)');
    expect(screen.getByTestId('mesh-unit-grid').textContent).toBe('grid 100 mm');
    expect(screen.getByTestId('mesh-scale-bar').textContent).toBe('200 mm');
    expect(screen.getByTestId('mesh-part-sizes').textContent).toMatch(/torso/);
    expect(screen.getByTestId('webgl')).toBeTruthy();
  });

  it('measures, sections, hides a part, and exports without inventing a mass', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mesh');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    render(
      <MeshArtifactView
        positions={positions}
        indices={indices}
        units="mm"
        geometryUnits="m"
        bbox_mm={{ length: 405, height: 880, width: 330 }}
        engineering={{ massKg: null, massNote: 'No material is assigned on this layout, so mass is not computed.' }}
        partList={[{ name: 'torso', size_mm: [180, 320, 220] }]}
      />,
    );
    expect(screen.getByTestId('mesh-mass').textContent).toMatch(/No material is assigned/);
    expect(screen.getByTestId('mesh-mass').textContent).not.toMatch(/kg/);
    fireEvent.click(screen.getByTestId('part-hide-torso'));
    expect(screen.getByTestId('part-hide-torso').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('part-isolate-torso'));
    expect(screen.getByTestId('part-isolate-torso').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('mesh-measure'));
    expect(screen.getByTestId('mesh-measure-readout').textContent).toMatch(/Click two points/);
    fireEvent.click(screen.getByTestId('mesh-section-toggle'));
    expect(screen.getByTestId('mesh-section')).toBeTruthy();
    fireEvent.click(screen.getByTestId('view-front'));
    expect(screen.getByTestId('view-front').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('view-front').textContent).toMatch(/Front \(\+Z\)/);
    fireEvent.click(screen.getByTestId('export-stl'));
    expect(create).toHaveBeenCalled();
    expect(screen.getByTestId('step-note').textContent).toMatch(/Not an OpenCascade/);
  });

  it('labels a unitless mesh without inventing millimetres', () => {
    render(
      <MeshArtifactView
        positions={positions}
        indices={indices}
        units="unitless"
        geometryUnits="unitless"
        scaleNote="unitless (not to scale)"
      />,
    );
    expect(screen.getByTestId('mesh-dimensions').textContent).toBe('unitless (not to scale)');
    expect(screen.getByTestId('mesh-scale-bar').textContent).toBe('mesh units');
    expect(screen.getByTestId('mesh-artifact').textContent).not.toMatch(/\d+\s*mm/);
  });
});

describe('MeshArtifactView layout (the Workshop screenshot had text stacked over the model)', () => {
  it('lists each part once, with its size on the same row, in one panel', () => {
    render(
      <MeshArtifactView positions={positions} indices={indices} units="mm" geometryUnits="m"
        bbox_mm={{ length: 800, height: 1200, width: 300 }}
        partList={[{ name: 'side panel left', size_mm: [18, 1200, 300] }, { name: 'shelf 1', size_mm: [764, 18, 300] }]} />,
    );
    const tree = screen.getByTestId('mesh-parts-tree');
    const rows = tree.querySelectorAll('li');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('18×1200×300');
    // The sizes are not repeated in a second list along the bottom.
    expect(screen.getAllByText(/side panel left/)).toHaveLength(1);
  });

  it('the parts panel collapses, and a host with its own parts list can turn it off', () => {
    const { rerender } = render(<MeshArtifactView positions={positions} indices={indices} partList={[{ name: 'board' }]} />);
    fireEvent.click(screen.getByTestId('mesh-parts-toggle'));
    expect(screen.queryByTestId('mesh-parts-tree')).toBeNull();
    rerender(<MeshArtifactView positions={positions} indices={indices} partList={[{ name: 'board' }]} partsPanel={false} />);
    expect(screen.queryByTestId('mesh-part-sizes')).toBeNull();
    expect(screen.getByTestId('mesh-measure')).toBeTruthy();
  });

  it('renders the host control in the parts header', () => {
    render(<MeshArtifactView positions={positions} indices={indices} partList={[{ name: 'board' }]} partsHeader={<button type="button">Back to study</button>} />);
    expect(screen.getByTestId('mesh-part-sizes').textContent).toContain('Back to study');
  });

  it('offers dimension lines measured from a real-size model, on by default, and toggles them', () => {
    render(<MeshArtifactView positions={positions} indices={indices} units="mm" geometryUnits="m" />);
    const dims = screen.getByTestId('mesh-dims-toggle');
    expect(dims.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(dims);
    expect(dims.getAttribute('aria-pressed')).toBe('false');
  });

  it('gives a unitless model no dimension lines', () => {
    render(<MeshArtifactView positions={positions} indices={indices} units="unitless" scaleNote="unitless (not to scale)" />);
    expect(screen.queryByTestId('mesh-dims-toggle')).toBeNull();
  });
});
