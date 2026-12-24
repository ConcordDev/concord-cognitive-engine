/** The wax seal's lamp leans toward the pointer, stays within reach, and holds still for people who ask for less motion. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import Wax from '@/components/death-insurance/envelope/Wax';

const lamps = (root: HTMLElement) => [...root.querySelectorAll('*')].filter((n) => n.tagName.toLowerCase() === 'fepointlight').map((n) => [Number(n.getAttribute('x')), Number(n.getAttribute('y'))]);
const point = (clientX: number, clientY: number) => fireEvent(window, new MouseEvent('pointermove', { clientX, clientY }));
function seal(width = 100) {
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { run(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const view = render(<Wax />);
  view.container.querySelector('svg')!.getBoundingClientRect = () => ({ left: 200, top: 200, width, height: width }) as DOMRect;
  return view;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('the wax seal', () => {
  it('is lit from the upper left, and both lamps lean the way the pointer goes', () => {
    const { container } = seal();
    const rest = lamps(container);
    expect(rest).toEqual([[38, 20], [38, 20]]);
    point(460, 460); // right of and below the seal, half the lamp's reach away
    expect(lamps(container)).toEqual([[55, 35], [55, 35]]);
  });
  it('never swings past its reach, however far the pointer is', () => {
    const { container } = seal();
    point(9000, -9000);
    expect(lamps(container)).toEqual([[72, -10], [72, -10]]);
  });
  it('leaves the lamp alone while the seal is not on the page', () => {
    const { container } = seal(0);
    point(460, 460);
    expect(lamps(container)).toEqual([[38, 20], [38, 20]]);
  });
  it('holds still when the person has asked for less motion, and lets go when it leaves', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { container } = seal();
    point(460, 460);
    expect(lamps(container)).toEqual([[38, 20], [38, 20]]);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const off = vi.spyOn(window, 'removeEventListener');
    seal().unmount();
    expect(off.mock.calls.map((c) => c[0])).toContain('pointermove');
  });
});
