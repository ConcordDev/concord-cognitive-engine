// FIX-art-002: the artwork's auto-save is silent — a brush stroke saves
// (it persists across a hard reload) but no "Saved" confirmation ever
// appears. The canvas header must show a visible save state: "Saving…"
// while the stroke commit is in flight, "Saved · just now" once it lands,
// and a "Couldn't save" notice when the commit is rejected (with the
// optimistic stroke rolled back, as today).
//
// Red-first: before the cure there is no save indicator at all — no
// element, no "Saving…", no "Saved" — so all three assertions fail.
//
// The Dec 7 walk also noted the "Save brush" click produces no dialog,
// toast, or preset. That is a separate observation (saveBrush prompts via
// window.prompt, which never surfaces in the exercised browsers) and is
// NOT charged to this ticket; it is recorded in the PR body, not fixed
// here.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, screen, cleanup, act } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { ArtCanvas } from '@/components/art/ArtCanvas';

// jsdom has no real canvas 2D context; ArtCanvas already null-checks
// getContext('2d') and early-returns from its draw paths, so stubbing it
// to null keeps the run clean. Pattern matches
// tests/components/ArtCanvasSymmetryClipboard.test.tsx.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // jsdom doesn't implement the Pointer Events capture API ArtCanvas's
  // onPointerDown calls (`e.currentTarget.setPointerCapture`).
  if (!HTMLElement.prototype.setPointerCapture) {
    HTMLElement.prototype.setPointerCapture = vi.fn() as unknown as (pointerId: number) => void;
  }
  if (!HTMLElement.prototype.releasePointerCapture) {
    HTMLElement.prototype.releasePointerCapture = vi.fn() as unknown as (pointerId: number) => void;
  }
});

// jsdom has no PointerEvent constructor, so fireEvent.pointerDown/Up fall
// back to a bare Event that drops clientX/clientY. Dispatching a real
// MouseEvent typed as the pointer event name gives React's synthetic-event
// dispatch real clientX/clientY while the pointer-only fields read back
// `undefined` — the "not a pen, flat pressure" default path.
function firePointer(el: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number) {
  const evt = new MouseEvent(type, { clientX, clientY, bubbles: true, cancelable: true });
  fireEvent(el, evt);
}

function getCanvas(container: HTMLElement, width: number, height: number): HTMLCanvasElement {
  const canvas = container.querySelector('canvas')!;
  // jsdom's default getBoundingClientRect is an all-zero rect, which makes
  // ArtCanvas's toPoint() divide by a zero width/height. Give it a real,
  // artwork-matching rect so pointer coordinates map onto canvas coordinates.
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

function baseImpl() {
  return (_domain: string, name: string) => {
    if (name === 'artwork-get') return Promise.resolve({ data: { ok: true, result: { artwork: EMPTY_ARTWORK } } });
    if (name === 'brush-presets') return Promise.resolve({ data: { ok: true, result: { brushes: [], blendModes: ['normal'] } } });
    if (name === 'palette-list') return Promise.resolve({ data: { ok: true, result: { palettes: [] } } });
    if (name === 'guides-get') return Promise.resolve({ data: { ok: true, result: { guides: null } } });
    return Promise.resolve({ data: { ok: false, error: 'unmocked: ' + name } });
  };
}

async function mount() {
  const v = render(<ArtCanvas artworkId="art_mxbkobqc_306hqn" onExit={() => undefined} />);
  await waitFor(() => expect(screen.getByTestId('at-title')).toHaveTextContent('PR2ART3 probe'));
  return v;
}

function drawStroke(container: HTMLElement) {
  const canvas = getCanvas(container, 1280, 800);
  firePointer(canvas, 'pointerdown', 100, 100);
  firePointer(canvas, 'pointermove', 150, 120);
  firePointer(canvas, 'pointerup', 150, 120);
}

describe('art-002 auto-save confirmation', () => {
  beforeEach(() => { lensRunMock.mockReset(); });
  afterEach(() => cleanup());

  it('shows no save indicator before any stroke', async () => {
    lensRunMock.mockImplementation(baseImpl());
    const { container } = await mount();
    expect(container.querySelector('[data-testid="at-save-state"]')).toBeNull();
  });

  it('shows Saving… while the stroke commit is in flight, then Saved · just now once it lands', async () => {
    let resolveCommit!: (v: unknown) => void;
    const commitPromise = new Promise((resolve) => { resolveCommit = resolve; });
    lensRunMock.mockImplementation((domain: string, name: string) => {
      if (name === 'stroke-commit') return commitPromise;
      return baseImpl()(domain, name);
    });
    const { container } = await mount();
    await act(async () => { drawStroke(container); });
    await waitFor(() => expect(screen.getByTestId('at-save-state')).toHaveTextContent('Saving'));
    await act(async () => { resolveCommit({ data: { ok: true, result: { strokeId: 'stk_new_1' } } }); });
    await waitFor(() => expect(screen.getByTestId('at-save-state')).toHaveTextContent('Saved'));
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'stroke-commit')).toBe(true);
  });

  it('shows a Couldn’t save notice and rolls the stroke back when the commit is rejected', async () => {
    lensRunMock.mockImplementation((domain: string, name: string) => {
      if (name === 'stroke-commit') return Promise.resolve({ data: { ok: false, error: 'locked' } });
      return baseImpl()(domain, name);
    });
    const { container } = await mount();
    await act(async () => { drawStroke(container); });
    await waitFor(() => expect(screen.getByTestId('at-save-state')).toHaveTextContent('Couldn’t save'));
    // the optimistic stroke is rolled back, so the header is back to 0 marks
    await waitFor(() => expect(container.textContent).toContain('0 marks'));
  });
});
