/**
 * Dec 25 walk: on a browser without WebGL, opening the 3D preview threw
 * "Error creating WebGL context" and took the whole AR lens down. The
 * preview panel now says 3D is off and offers a way back.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

const studio = vi.hoisted(() => ({ props: null as null | { onCountsStale?: () => void; onSceneChange?: (s: { id: string; name: string } | null) => void } }));
vi.mock('@/components/ar/SceneStudio', () => ({
  SceneStudio: (p: { onCountsStale?: () => void; onSceneChange?: (s: { id: string; name: string } | null) => void }) => { studio.props = p; return null; },
}));
vi.mock('@/components/ar/SpatialDiagnostics', () => ({ SpatialDiagnostics: () => null }));
vi.mock('@/components/ar/AssetLibrary', () => ({ AssetLibrary: () => null }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/ui', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/components/ui')>();
  return { ...orig, DensityToggle: () => null };
});
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: [] }) }));

vi.mock('three', () => {
  class Obj {
    children: unknown[] = [];
    position = { set: () => {}, x: 0, y: 0, z: 0 };
    rotation = { x: 0, y: 0, z: 0, set: () => {} };
    scale = { setScalar: () => {}, set: () => {} };
    add(...o: unknown[]) { this.children.push(...o); }
    dispose() {}
  }
  class WebGLRenderer {
    domElement: HTMLCanvasElement;
    xr = { enabled: false, setSession: async () => {}, setAnimationLoop: () => {} };
    constructor() { throw new Error('THREE.WebGLRenderer: Error creating WebGL context.'); }
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
  return {
    Scene: class extends Obj { background = null; },
    Color: class { getHex() { return 0; } },
    PerspectiveCamera: class extends Obj { aspect = 1; updateProjectionMatrix() {}; lookAt() {} },
    WebGLRenderer,
    AmbientLight: class extends Obj {},
    DirectionalLight: class extends Obj {},
    HemisphereLight: class extends Obj {},
    TorusKnotGeometry: class extends Obj {},
    MeshStandardMaterial: class extends Obj {},
    MeshBasicMaterial: class extends Obj {},
    Mesh: class extends Obj {},
    GridHelper: class extends Obj {},
    IcosahedronGeometry: class extends Obj {},
    BoxGeometry: class extends Obj {},
    SphereGeometry: class extends Obj {},
    Clock: class { getElapsedTime() { return 0; } },
  };
});

import ARLensPage from '@/app/lenses/ar/page-client';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ARLensPage /></QueryClientProvider>);
}

describe('AR lens without WebGL', () => {
  beforeEach(() => { lensRun.mockReset(); lensRun.mockResolvedValue({ data: { ok: true, result: {} } }); });

  it('says 3D is off instead of crashing, and Close preview goes back', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('Start preview'));
    const status = await screen.findByText(/3D preview needs WebGL/);
    expect(status).toBeTruthy();
    expect(screen.getByText('No 3D on this browser')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await waitFor(() => expect(screen.queryByText(/3D preview needs WebGL/)).toBeNull());
  });
});
