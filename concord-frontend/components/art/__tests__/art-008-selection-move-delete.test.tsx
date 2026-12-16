// FIX-art-008 — Lasso and Select tools select but can't move or delete.
// Premise 2026-12-09 19:50-20:01 ET (Review 5 SPLIT, dossier L8281):
//   - Lasso move FAILS, Select move FAILS (drag starts a new selection);
//   - Lasso delete passes; Select delete needs two clicks (first only
//     clears the selection);
//   - Undo after a delete removes a different mark (23->22) instead of
//     restoring the deleted one.
// Root causes, all in ArtCanvas.tsx (+ the server history in art.js):
//   (1) commit() never writes the server-minted strokeId back onto the
//       optimistic stroke, so the local stroke keeps its tmp_ id forever.
//       Every later operation that matches local ids against server ids
//       breaks: the move hit test (lasso-selected strokes carry server
//       ids) and Select-delete (element-delete receives tmp_ ids and
//       deletes nothing server-side, so the first click only clears the
//       selection locally and reloads).
//   (2) The move-drag path exists only for the select tool; lasso has none.
//   (3) stroke-undo was a blind pop (server) + an optimistic slice
//       (frontend); undo never reloaded, so it showed the wrong stroke
//       gone. The server now keeps a typed undo/redo history.
//   (4) The selection tray renders above the canvas grid, so its
//       appearance shifts the canvas ~52px down under the cursor — a drag
//       from the stroke's draw-time position starts ~52px above the
//       stroke. The tray now renders below the grid, so the canvas never
//       moves when a selection appears.
//
// Red-first: the lasso-move, select-delete-first-click, undo-reload and
// tray-order assertions fail before the cure; the select-move assertion
// passes in jsdom (exact coordinates, no layout shift) and stands as a
// guard for the move machinery end to end.
//
// Idiom follows art-002-save-confirmation.test.tsx: lensRun mocked,
// getContext('2d') stubbed to null, pointer events as MouseEvents,
// canvas rect stubbed to the artwork size (client == canvas coords).

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen, cleanup } from '@testing-library/react';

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

function firePointer(el: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number) {
  const evt = new MouseEvent(type, { clientX, clientY, bubbles: true, cancelable: true });
  fireEvent(el, evt);
}

function getCanvas(container: HTMLElement, width: number, height: number): HTMLCanvasElement {
  const canvas = container.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => ({
    width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  return canvas;
}

const EMPTY_ARTWORK = {
  id: 'art_mxbkobqc_306hqn',
  title: 'PR2ART3 probe',
  width: 1280,
  height: 800,
  background: '#ffffff',
  layers: [
    { id: 'layer_1', name: 'Layer 1', visible: true, opacity: 1, blendMode: 'normal', strokes: [] },
  ],
};

function calls(name: string) {
  return lensRunMock.mock.calls.filter((c) => c[1] === name).map((c) => c[2]);
}

async function mount() {
  const v = render(<ArtCanvas artworkId="art_mxbkobqc_306hqn" onExit={() => undefined} />);
  await waitFor(() => expect(screen.getByTestId('at-title')).toHaveTextContent('PR2ART3 probe'));
  return v;
}

async function drawStroke(container: HTMLElement) {
  const canvas = getCanvas(container, 1280, 800);
  firePointer(canvas, 'pointerdown', 100, 100);
  firePointer(canvas, 'pointermove', 150, 120);
  firePointer(canvas, 'pointerup', 150, 120);
  await waitFor(() => expect(screen.getByTestId('at-save-state')).toHaveTextContent('Saved'));
}

describe('art-008 selection move / delete / undo', () => {
  beforeEach(() => {
    lensRunMock.mockReset();
    lensRunMock.mockImplementation((_domain: string, name: string) => {
      if (name === 'artwork-get') return Promise.resolve({ data: { ok: true, result: { artwork: EMPTY_ARTWORK } } });
      if (name === 'brush-presets') return Promise.resolve({ data: { ok: true, result: { brushes: [], blendModes: ['normal'] } } });
      if (name === 'palette-list') return Promise.resolve({ data: { ok: true, result: { palettes: [] } } });
      if (name === 'guides-get') return Promise.resolve({ data: { ok: true, result: { guides: null } } });
      if (name === 'stroke-commit') return Promise.resolve({ data: { ok: true, result: { strokeId: 'srv_1', strokeCount: 1 } } });
      if (name === 'selection-lasso') return Promise.resolve({ data: { ok: true, result: { selection: { ids: ['srv_1'] } } } });
      if (name === 'layer-transform') return Promise.resolve({ data: { ok: true, result: {} } });
      if (name === 'element-delete') return Promise.resolve({ data: { ok: true, result: { deleted: 1 } } });
      if (name === 'stroke-undo') return Promise.resolve({ data: { ok: true, result: { undone: 'delete', strokeCount: 1 } } });
      return Promise.resolve({ data: { ok: false, error: 'unmocked: ' + name } });
    });
  });

  it('select move: dragging a marquee-selected stroke moves it (server id, dx/dy)', async () => {
    const { container } = await mount();
    await drawStroke(container);
    const canvas = getCanvas(container, 1280, 800);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    // Marquee around the stroke (bbox 100-150 x 100-120).
    firePointer(canvas, 'pointerdown', 90, 90);
    firePointer(canvas, 'pointermove', 160, 130);
    firePointer(canvas, 'pointerup', 160, 130);
    await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
    // Drag from 2px below the stroke's bottom edge: the grab tolerance
    // must still catch it (a hairline stroke's bbox is ~0px tall).
    firePointer(canvas, 'pointerdown', 120, 122);
    firePointer(canvas, 'pointermove', 220, 122);
    firePointer(canvas, 'pointerup', 220, 122);
    await waitFor(() => expect(calls('layer-transform').length).toBe(1));
    const args = calls('layer-transform')[0] as { dx: number; dy: number; ids: string[] };
    expect(args.ids).toEqual(['srv_1']);
    expect(args.dx).toBe(100);
    expect(args.dy).toBe(0);
    cleanup();
  });

  it('lasso move: dragging a lasso-selected stroke moves it', async () => {
    const { container } = await mount();
    await drawStroke(container);
    const canvas = getCanvas(container, 1280, 800);
    fireEvent.click(screen.getByRole('button', { name: 'Lasso' }));
    // Tight loop around the stroke.
    firePointer(canvas, 'pointerdown', 90, 90);
    firePointer(canvas, 'pointermove', 160, 90);
    firePointer(canvas, 'pointermove', 160, 130);
    firePointer(canvas, 'pointermove', 90, 130);
    firePointer(canvas, 'pointerup', 90, 90);
    await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
    firePointer(canvas, 'pointerdown', 120, 110);
    firePointer(canvas, 'pointermove', 220, 110);
    firePointer(canvas, 'pointerup', 220, 110);
    await waitFor(() => expect(calls('layer-transform').length).toBe(1));
    const args = calls('layer-transform')[0] as { dx: number; dy: number; ids: string[] };
    expect(args.ids).toEqual(['srv_1']);
    expect(args.dx).toBe(100);
    expect(args.dy).toBe(0);
    cleanup();
  });

  it('select delete: the first Delete click deletes (server id, not a tmp id)', async () => {
    const { container } = await mount();
    await drawStroke(container);
    const canvas = getCanvas(container, 1280, 800);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    firePointer(canvas, 'pointerdown', 90, 90);
    firePointer(canvas, 'pointermove', 160, 130);
    firePointer(canvas, 'pointerup', 160, 130);
    await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls('element-delete').length).toBe(1));
    const args = calls('element-delete')[0] as { ids: string[] };
    expect(args.ids).toEqual(['srv_1']);
    cleanup();
  });

  it('undo: Undo calls stroke-undo and reloads (no blind local slice)', async () => {
    const { container } = await mount();
    await drawStroke(container);
    const canvas = getCanvas(container, 1280, 800);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    firePointer(canvas, 'pointerdown', 90, 90);
    firePointer(canvas, 'pointermove', 160, 130);
    firePointer(canvas, 'pointerup', 160, 130);
    await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls('element-delete').length).toBe(1));
    const getsBefore = calls('artwork-get').length;
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls('stroke-undo').length).toBe(1));
    // The server is the source of truth for what Undo did: the component
    // must re-fetch after undo (as redo already does).
    await waitFor(() => expect(calls('artwork-get').length).toBeGreaterThan(getsBefore));
    cleanup();
  });

  it('selection tray renders below the canvas grid (canvas never shifts)', async () => {
    const { container } = await mount();
    await drawStroke(container);
    const canvas = getCanvas(container, 1280, 800);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    firePointer(canvas, 'pointerdown', 90, 90);
    firePointer(canvas, 'pointermove', 160, 130);
    firePointer(canvas, 'pointerup', 160, 130);
    await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
    const tray = screen.getByText('1 selected').closest('div')!;
    // The tray must follow the canvas in the document: before the cure it
    // preceded the grid, so its appearance pushed the canvas ~52px down
    // and a drag from the stroke's draw-time position missed it.
    expect(canvas.compareDocumentPosition(tray) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
  });
});
