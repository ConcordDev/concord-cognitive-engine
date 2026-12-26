/**
 * The Graph page: it stays up and says so when the sky's answer has no stars
 * in it, and its main actions (routes, your own constellations, search) ask
 * the server for the right thing and show what came back.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { pointed } = vi.hoisted(() => ({ pointed: [] as string[] }));
const lensRun = vi.fn();
const search = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), apiHelpers: { graph: { search: (...a: unknown[]) => search(...a) } } }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/dtu/DTUDetailView', () => ({ DTUDetailView: () => null }));
vi.mock('@/components/graph/MindMapBuilder', () => ({ MindMapBuilder: () => null }));
vi.mock('@/components/graph/GraphParityPanel', () => ({ GraphParityPanel: () => null }));
vi.mock('@/components/graph/sky/SkyChart', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  type P = { stars: { id: string; title: string }[]; lines: unknown[]; overlays: { lines: [string, string][] }[]; onSelect: (id: string) => void };
  return {
    SkyChart: forwardRef(function Chart({ stars, lines, overlays, onSelect }: P, ref) {
      useImperativeHandle(ref, () => ({ pointAt: (id: string) => pointed.push(id), reset: () => {}, zoomIn: () => {}, zoomOut: () => {} }));
      return (
        <div data-testid="chart" data-lines={lines.length} data-overlays={JSON.stringify(overlays.map((o) => o.lines))}>
          {stars.map((s) => <button key={s.id} type="button" onClick={() => onSelect(s.id)}>chart {s.title}</button>)}
        </div>
      );
    }),
  };
});

import Observatory from '@/components/graph/sky/Observatory';

const star = (id: string, title: string, magnitude = 1) => ({ id, title, shelf: 'specs', spectral: 'B', colour: '#9db4ff', magnitude, links: 1, citations: 0, constellation: null, x: 0.5, y: 0.5 });
const SKY = { visibleTotal: 3, shown: 2, stars: [star('a', 'Vega', 2), star('b', 'Altair', 1)], constellations: [], lines: [{ a: 'a', b: 'b', within: true }] };
function server(map: Record<string, unknown>) {
  lensRun.mockImplementation(async (_d: string, action: string) => ({ data: { ok: true, ...((map[action] as object) || {}) } }));
}
const asked = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);

beforeEach(() => { lensRun.mockReset(); search.mockReset(); pointed.length = 0; });
afterEach(cleanup);

describe('loading the sky', () => {
  it('says the sky did not load instead of crashing', async () => {
    server({});
    render(<Observatory />);
    expect(await screen.findByText(/The sky did not load/)).toBeTruthy();
  });

  it('shows the reason the server gave', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'Sign in to see your stars.' } });
    render(<Observatory />);
    expect(await screen.findByText('Sign in to see your stars.')).toBeTruthy();
  });

  it('draws a sky that has stars but no lines', async () => {
    server({ sky: { visibleTotal: 1, shown: 1, stars: [star('a', 'Vega')] } });
    render(<Observatory />);
    expect((await screen.findByTestId('chart')).dataset.lines).toBe('0');
    expect(screen.getByTestId('sk-counts').textContent).toBe('1 of 1 stars · 0 constellations');
  });
});

describe('using the sky', () => {
  it('lists the brightest first and points the telescope at the one chosen', async () => {
    server({ sky: SKY });
    render(<Observatory />);
    const names = [...(await screen.findByTestId('sk-brightest')).querySelectorAll('button')];
    expect(names.map((n) => n.textContent)).toEqual(['Altair', 'Vega']);
    fireEvent.click(names[0]);
    expect(pointed).toEqual(['b']);
    expect(await screen.findByTestId('sk-card')).toBeTruthy();
  });

  it('asks for the route between two stars, draws it, and clears it', async () => {
    server({ sky: SKY, route: { path: ['a', 'b'], hops: 1, steps: [], stops: [{ id: 'a', title: 'Vega' }, { id: 'b', title: 'Altair' }] } });
    render(<Observatory />);
    fireEvent.click(await screen.findByText('chart Vega'));
    fireEvent.click(await screen.findByTestId('sk-route-from'));
    expect(screen.getByText('Choose the destination star on the chart.')).toBeTruthy();
    fireEvent.click(screen.getByText('chart Altair'));
    expect(await screen.findByText('Route · 1 jump')).toBeTruthy();
    expect(asked('route')).toEqual([{ from: 'a', to: 'b' }]);
    expect(screen.getByTestId('chart').dataset.overlays).toBe('[[["a","b"]]]');
    fireEvent.click(screen.getByText('Clear route'));
    expect(screen.queryByTestId('sk-route')).toBeNull();
    expect(screen.getByTestId('chart').dataset.overlays).toBe('[]');
  });

  it('draws one of your constellations and asks for its stars', async () => {
    server({ sky: SKY, 'my-constellations': { constellations: [{ id: 'm', title: 'My map', stars: ['a', 'z'], lines: [['a', 'z']], nodes: 2 }] } });
    render(<Observatory />);
    fireEvent.click(await screen.findByText('My map'));
    await waitFor(() => expect((asked('sky').at(-1) as { include: string[] }).include).toEqual(['a', 'z']));
    expect(screen.getByTestId('chart').dataset.overlays).toBe('[[["a","z"]]]');
  });

  it('finds a star by name and brings in one that is not on the chart yet', async () => {
    server({ sky: SKY });
    search.mockResolvedValue({ data: { results: [{ id: 'far', title: 'Deneb' }] } });
    render(<Observatory />);
    fireEvent.change(await screen.findByTestId('sk-search'), { target: { value: 'den' } });
    fireEvent.click(await screen.findByText('Deneb'));
    expect(search).toHaveBeenCalledWith('den', 8);
    await waitFor(() => expect((asked('sky').at(-1) as { include: string[] }).include).toContain('far'));
  });
});
