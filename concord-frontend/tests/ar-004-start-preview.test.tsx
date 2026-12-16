/**
 * FIX-ar-004 — Start preview renders the saved scene (Review 5 SPLIT,
 * dossier 8402, 2026-12-07; lens-review ar.md:104). Premise 2026-12-10,
 * Tester, two independent live walks (09:16-09:22 ET and 16:37-16:42 ET,
 * both methods, both agree exactly): REPRODUCED — Start preview showed
 * the demo model + idle status and the saved cubes never rendered, while
 * Publish PASSed (the published /ar/view link resolved with both
 * objects). Root cause: the fixed "Start preview" button only toggled
 * arEnabled and never set renderPlan, and SceneStudio held the only
 * reference to the selected scene — the page had no path from the scene
 * to the preview. Pins:
 *   1. With a saved scene selected, Start preview builds the scene's
 *      plan through the existing ar.render macro and the viewport shows
 *      "3D viewport active" with the scene's object count.
 *   2. With no scene selected, Start preview keeps the honest idle
 *      state (demo torus + idle message) and never calls ar.render.
 *   3. A failed render falls back to the idle viewport, not a false
 *      active state.
 *   4. Stop preview hides the viewport after a scene preview.
 *
 * Harness mirrors tests/counts-that-lie-c.test.tsx (the page is rendered
 * whole with SceneStudio mocked and its props captured) plus the three
 * stub from tests/sandbox-arena-context-restore.test.tsx (the contract
 * under test is the page's wiring, not WebGL itself).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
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
    constructor() { this.domElement = document.createElement('canvas'); }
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

const SCENE_PLAN = {
  drawList: [
    { id: 'o1', kind: 'object', model: 'cube', transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: 1 }, opacity: 1, color: '#a855f7' },
    { id: 'o2', kind: 'object', model: 'cube', transform: { position: { x: 0.8, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: 1 }, opacity: 1, color: '#00d4ff' },
  ],
  objectCount: 2,
  requiredFeatures: ['local-floor'],
};

function renderPage() {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} disconnect() {} };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ARLensPage /></QueryClientProvider>);
}

beforeEach(() => {
  studio.props = null;
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'sceneList') return { data: { ok: true, result: { scenes: [], count: 1 }, error: null } };
    if (action === 'imageTargetList') return { data: { ok: true, result: { targets: [], count: 1 }, error: null } };
    if (action === 'render') return { data: { ok: true, result: SCENE_PLAN, error: null } };
    return { data: { ok: true, result: {}, error: null } };
  });
});

describe('FIX-ar-004 — Start preview renders the saved scene', () => {
  it('with a saved scene selected, Start preview renders the scene', async () => {
    renderPage();
    expect(await screen.findByText('Start preview')).toBeTruthy();
    expect(typeof studio.props?.onSceneChange).toBe('function');

    // The studio reports the selected scene (the premise's 2-object probe).
    act(() => { studio.props?.onSceneChange?.({ id: 'scn_probe', name: 'B8-ar-004 probe' }); });

    fireEvent.click(screen.getByText('Start preview'));

    expect(lensRun).toHaveBeenCalledWith('ar', 'render', { sceneId: 'scn_probe' });
    expect(await screen.findByText('3D viewport active')).toBeTruthy();
    expect(await screen.findByText(/2 object\(s\)/)).toBeTruthy();
    expect(screen.getByText('Stop preview')).toBeTruthy();
  });

  it('with no scene selected, Start preview keeps the honest idle state', async () => {
    renderPage();
    expect(await screen.findByText('Start preview')).toBeTruthy();

    fireEvent.click(screen.getByText('Start preview'));

    expect(lensRun).not.toHaveBeenCalledWith('ar', 'render', expect.anything());
    expect(await screen.findByText(/Idle viewport/)).toBeTruthy();
    expect(screen.queryByText('3D viewport active')).toBeNull();
  });

  it('a failed render falls back to the idle viewport, not a false active state', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'sceneList') return { data: { ok: true, result: { scenes: [], count: 1 }, error: null } };
      if (action === 'imageTargetList') return { data: { ok: true, result: { targets: [], count: 1 }, error: null } };
      if (action === 'render') return { data: { ok: false, result: null, error: 'scene not found' } };
      return { data: { ok: true, result: {}, error: null } };
    });
    renderPage();
    expect(await screen.findByText('Start preview')).toBeTruthy();
    act(() => { studio.props?.onSceneChange?.({ id: 'scn_probe', name: 'B8-ar-004 probe' }); });

    fireEvent.click(screen.getByText('Start preview'));

    expect(await screen.findByText(/Idle viewport/)).toBeTruthy();
    expect(screen.queryByText('3D viewport active')).toBeNull();
  });

  it('Stop preview hides the viewport after a scene preview', async () => {
    renderPage();
    expect(await screen.findByText('Start preview')).toBeTruthy();
    act(() => { studio.props?.onSceneChange?.({ id: 'scn_probe', name: 'B8-ar-004 probe' }); });

    fireEvent.click(screen.getByText('Start preview'));
    expect(await screen.findByText('3D viewport active')).toBeTruthy();

    fireEvent.click(screen.getByText('Stop preview'));

    await waitFor(() => expect(screen.queryByText('3D viewport active')).not.toBeInTheDocument());
    expect(screen.getByText('Start preview')).toBeTruthy();
  });
});
