/**
 * FIX-art-009 (remainder) — layer Clear is a total no-op live: clicking
 * Clear changes nothing in either attempt and after reload, and no
 * confirmation ever appears. Root cause: clearLayer gates on a native
 * window.confirm, which never surfaces in the exercised browsers, so the
 * handler returns before the optimistic update and before layer-clear is
 * ever sent. The GB-1538 cure (mutation queue + server macro) is intact
 * and pinned elsewhere; this pin covers the gate itself.
 *
 * Cure: Clear is a two-step in-lens confirm (first click arms
 * "Confirm clear?", second click clears; Cancel disarms) — the same
 * arm/confirm pattern the Agents lens uses for deletes, which a live
 * walk can exercise. No native dialog is involved.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { ArtCanvas } from '@/components/art/ArtCanvas';

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  if (!HTMLElement.prototype.setPointerCapture) {
    HTMLElement.prototype.setPointerCapture = vi.fn() as unknown as (pointerId: number) => void;
  }
  if (!HTMLElement.prototype.releasePointerCapture) {
    HTMLElement.prototype.releasePointerCapture = vi.fn() as unknown as (pointerId: number) => void;
  }
});

function getButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button'))
    .find((b) => b.textContent?.trim() === text);
  if (!btn) throw new Error(`button with text "${text}" not found`);
  return btn as HTMLButtonElement;
}

const STROKES = [
  { id: 'stk_1', kind: 'stroke', points: [[1, 1], [5, 5]], color: '#000000', size: 2, tool: 'brush' },
  { id: 'stk_2', kind: 'stroke', points: [[2, 2], [6, 6]], color: '#000000', size: 2, tool: 'brush' },
];

const ARTWORK_WITH_STROKES = {
  id: 'art_1',
  title: 'Test Piece',
  width: 400,
  height: 300,
  background: '#ffffff',
  layers: [
    { id: 'layer_1', name: 'Layer 1', visible: true, opacity: 1, blendMode: 'normal', strokes: STROKES },
  ],
};

function clearCalls() {
  return lensRunMock.mock.calls.filter((c) => c[1] === 'layer-clear');
}

describe('ArtCanvas — layer Clear is an in-lens two-step confirm (FIX-art-009)', () => {
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    lensRunMock.mockReset();
    confirmSpy = vi.spyOn(window, 'confirm');
    lensRunMock.mockImplementation((_domain: string, name: string) => {
      if (name === 'artwork-get') return Promise.resolve({ data: { ok: true, result: { artwork: ARTWORK_WITH_STROKES } } });
      if (name === 'brush-presets') return Promise.resolve({ data: { ok: true, result: { brushes: [], blendModes: ['normal'] } } });
      if (name === 'palette-list') return Promise.resolve({ data: { ok: true, result: { palettes: [] } } });
      if (name === 'guides-get') return Promise.resolve({ data: { ok: true, result: { guides: null, kinds: [] } } });
      if (name === 'layer-clear') return Promise.resolve({ data: { ok: true, result: { cleared: 'layer_1' } } });
      return Promise.resolve({ data: { ok: false, error: 'unmocked: ' + name } });
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('first click arms the confirm and sends nothing; no native dialog is used', async () => {
    const { container } = render(<ArtCanvas artworkId="art_1" onExit={() => undefined} />);
    await waitFor(() => getButtonByText(container, 'Clear'));

    fireEvent.click(getButtonByText(container, 'Clear'));

    expect(clearCalls()).toHaveLength(0);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(() => getButtonByText(container, 'Confirm clear?')).not.toThrow();
    expect(container.textContent).toContain('2 marks');
  });

  it('second click clears: layer-clear is sent and the counts read 0', async () => {
    const { container } = render(<ArtCanvas artworkId="art_1" onExit={() => undefined} />);
    await waitFor(() => getButtonByText(container, 'Clear'));

    fireEvent.click(getButtonByText(container, 'Clear'));
    fireEvent.click(getButtonByText(container, 'Confirm clear?'));

    await waitFor(() => expect(clearCalls()).toHaveLength(1));
    expect(clearCalls()[0]).toEqual(['art', 'layer-clear', { artworkId: 'art_1', layerId: 'layer_1' }]);
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(container.textContent).toContain('0 marks'));
  });

  it('Cancel disarms without clearing', async () => {
    const { container } = render(<ArtCanvas artworkId="art_1" onExit={() => undefined} />);
    await waitFor(() => getButtonByText(container, 'Clear'));

    fireEvent.click(getButtonByText(container, 'Clear'));
    fireEvent.click(getButtonByText(container, 'Cancel'));

    expect(clearCalls()).toHaveLength(0);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(() => getButtonByText(container, 'Clear')).not.toThrow();
    expect(container.textContent).toContain('2 marks');
  });
});
