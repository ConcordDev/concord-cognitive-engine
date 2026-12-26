// World lens: the Unity player is a large download, so it starts only when
// the visitor asks (or chose to load it automatically). Nothing heavy loads
// behind the visitor's back.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/lib/unity-build-url', () => ({ unityPlayerCandidates: () => ['/unity-client/index.html'] }));
vi.mock('@/lib/unity-iframe-config', () => ({
  buildUnityIframeSearch: () => new URLSearchParams('world=concordia-hub'),
  showUnityGatewayDevBadge: () => false,
}));
vi.mock('@/components/world/UnityFrame', () => ({
  UnityFrame: ({ src }: { src: string }) => <iframe data-testid="unity-frame" title="Concordia Unity" src={src} />,
  useReleaseWhenHidden: () => [false, () => {}],
}));

import WorldUnityShell from '@/components/world/WorldUnityShell';
import { WORLD_AUTOLOAD_KEY } from '@/components/world/world-launch-pref';

function gzipBody() {
  const bytes = new Uint8Array(600);
  bytes[0] = 0x1f; bytes[1] = 0x8b;
  let done = false;
  return {
    getReader: () => ({
      read: async () => (done ? { value: undefined, done: true } : ((done = true), { value: bytes, done: false })),
      cancel: async () => undefined,
    }),
  };
}

// jsdom has no WebGL; these cases are about a browser that can run the player.
const realGetContext = HTMLCanvasElement.prototype.getContext;
function setWebGL(on: boolean) {
  HTMLCanvasElement.prototype.getContext = (on
    ? function (this: HTMLCanvasElement, kind: string) { return kind === 'webgl2' || kind === 'webgl' ? ({} as RenderingContext) : null; }
    : () => null) as unknown as typeof realGetContext;
}

beforeEach(() => {
  setWebGL(true);
  localStorage.clear();
  global.fetch = vi.fn(async (url: string) => {
    const isIndex = String(url).endsWith('index.html');
    return {
      ok: true,
      headers: new Headers({ 'content-type': isIndex ? 'text/html' : 'application/octet-stream' }),
      text: async () => '<html></html>',
      body: isIndex ? null : gzipBody(),
    } as unknown as Response;
  }) as unknown as typeof fetch;
});

describe('World launch gate', () => {
  it('asks before starting the download, then mounts the player on Enter', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    expect(screen.getByText(/hundreds of megabytes/)).toBeInTheDocument();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
    fireEvent.click(screen.getByTestId('world-enter'));
    expect(await screen.findByTestId('unity-frame')).toBeInTheDocument();
    expect(localStorage.getItem(WORLD_AUTOLOAD_KEY)).toBeNull();
  });

  it('"load automatically next time" is remembered and skips the question', async () => {
    const first = render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.click(screen.getByLabelText('Load automatically next time'));
    fireEvent.click(screen.getByTestId('world-enter'));
    expect(localStorage.getItem(WORLD_AUTOLOAD_KEY)).toBe('1');
    first.unmount();

    render(<WorldUnityShell />);
    await waitFor(() => expect(screen.getByTestId('unity-frame')).toBeInTheDocument());
    expect(screen.queryByTestId('world-launch-gate')).toBeNull();
  });
});

describe('World launch gate — menu while the world is not loaded', () => {
  it('the menu reads "Back" (not "Back to world") and only closes, still nothing loaded', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.click(screen.getByTestId('world-unity-menu-btn'));
    expect(screen.getByTestId('world-unity-menu')).toBeInTheDocument();
    expect(screen.queryByText('Back to world')).toBeNull();
    expect(screen.queryByText('Ask before loading the world next time')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByTestId('world-unity-menu')).toBeNull();
    expect(screen.getByTestId('world-launch-gate')).toBeInTheDocument();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
  });

  it('"Or open the lighter world tools" opens the advanced tools without the download', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.click(screen.getByText(/lighter world tools/));
    expect(screen.getByTestId('world-advanced-os')).toBeInTheDocument();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
    fireEvent.click(screen.getByTestId('world-back-to-unity'));
    expect(await screen.findByTestId('world-launch-gate')).toBeInTheDocument();
  });

  it('once entered, the menu reads "Back to world"', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.click(screen.getByTestId('world-enter'));
    await screen.findByTestId('unity-frame');
    fireEvent.click(screen.getByTestId('world-unity-menu-btn'));
    expect(screen.getByText('Back to world')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back to world'));
    expect(screen.queryByTestId('world-unity-menu')).toBeNull();
  });
});

describe('World launch gate — turning autoload back off', () => {
  it('"Ask before loading the world next time" clears the choice and the gate returns', async () => {
    localStorage.setItem(WORLD_AUTOLOAD_KEY, '1');
    const first = render(<WorldUnityShell />);
    await screen.findByTestId('unity-frame');
    fireEvent.click(screen.getByTestId('world-unity-menu-btn'));
    fireEvent.click(screen.getByText('Ask before loading the world next time'));
    expect(localStorage.getItem(WORLD_AUTOLOAD_KEY)).toBe('0');
    expect(screen.queryByText('Ask before loading the world next time')).toBeNull();
    first.unmount();

    render(<WorldUnityShell />);
    expect(await screen.findByTestId('world-launch-gate')).toBeInTheDocument();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
  });

  it('Escape outside the player opens the menu; Escape again closes it', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('world-unity-menu')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('world-unity-menu')).toBeNull();
  });
});

describe('World launch gate — a browser that cannot run 3D', () => {
  it('says so on the gate and offers the lighter tools instead of the download', async () => {
    setWebGL(false);
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    expect(await screen.findByTestId('world-no-webgl')).toHaveTextContent(/can.t run the 3D world/);
    expect(screen.queryByTestId('world-enter')).toBeNull();
    fireEvent.click(screen.getByTestId('world-open-lighter'));
    expect(await screen.findByTestId('world-advanced-os')).toBeInTheDocument();
    expect(screen.getByTestId('world-no-3d-note')).toBeInTheDocument();
    expect(screen.queryByTestId('world-back-to-unity')).toBeNull();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
  });

  it('autoload never starts the download without WebGL', async () => {
    setWebGL(false);
    localStorage.setItem(WORLD_AUTOLOAD_KEY, '1');
    render(<WorldUnityShell />);
    expect(await screen.findByTestId('world-no-webgl')).toBeInTheDocument();
    expect(screen.queryByTestId('unity-frame')).toBeNull();
  });

  it('a start failure from the player opens the lighter tools with a plain note, not an alert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    fireEvent.click(screen.getByTestId('world-enter'));
    await screen.findByTestId('unity-frame');
    window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { type: 'concordia-unity-error', message: 'no WebGL' } }));
    expect(await screen.findByTestId('world-no-3d-note')).toHaveTextContent(/couldn.t start the 3D world/);
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('ignores the same message from another origin', async () => {
    render(<WorldUnityShell />);
    await screen.findByTestId('world-launch-gate');
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.example', data: { type: 'concordia-unity-error' } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('world-advanced-os')).toBeNull();
  });
});

