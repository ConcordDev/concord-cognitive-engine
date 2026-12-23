import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { KayRing, type KayState } from './KayRing';

/** A canvas that only remembers what was drawn on it. */
type Arc = { r: number; from: number; to: number; style: string; width: number };
let frames: Array<(t: number) => void>;
let arcs: Arc[];
let reduced: boolean;

beforeEach(() => {
  frames = []; arcs = []; reduced = false;
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', vi.fn(() => { frames = []; }));
  window.matchMedia = vi.fn(() => ({ matches: reduced })) as unknown as typeof window.matchMedia;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    let last: Arc | null = null;
    const g = {
      strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: '',
      clearRect: () => { arcs = []; }, save: vi.fn(), restore: vi.fn(), translate: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
      beginPath: () => { last = null; },
      arc: (_x: number, _y: number, r: number, from: number, to: number) => { last = { r, from, to, style: '', width: 0 }; },
      stroke: () => { if (last) arcs.push({ ...last, style: g.strokeStyle, width: g.lineWidth }); },
      fill: vi.fn(),
    };
    return g;
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const frame = (t: number) => { const f = frames.pop(); frames = []; f?.(t); return arcs; };
const show = (state: KayState, level = 0) => render(<KayRing state={state} levelRef={{ current: level }} />);
const turning = (a: Arc[]) => a.find((x) => x.to - x.from < Math.PI);
const core = (a: Arc[]) => a[1].width;

describe('KayRing shows only what is really happening', () => {
  it('idle holds still: the same picture at any time', () => {
    show('idle');
    const first = frame(0);
    expect(turning(first)).toBeUndefined();
    expect(frame(9000)).toEqual(first);
  });

  it('listening follows the measured microphone level', () => {
    show('listening', 0);
    const quiet = core(frame(0));
    cleanup();
    show('listening', 0.3);
    expect(core(frame(0))).toBeGreaterThan(quiet);
  });

  it('working turns one arc; speaking breathes; both hold still when the person asks for less motion', () => {
    show('working');
    expect(turning(frame(0))?.from).not.toBe(turning(frame(260))?.from);
    cleanup();
    show('speaking');
    expect(core(frame(0))).not.toBe(core(frame(600)));
    cleanup();
    reduced = true;
    show('working');
    expect(turning(frame(0))?.from).toBe(turning(frame(260))?.from);
    cleanup();
    show('speaking');
    expect(core(frame(0))).toBe(core(frame(600)));
  });

  it('stops drawing when it leaves the page', () => {
    const { unmount } = show('idle');
    unmount();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });
});
