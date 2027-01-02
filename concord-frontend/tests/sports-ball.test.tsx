// The Sports ball on the main page: swipes to the next choice, opens Sports when
// pressed, and only downloads its animation once it is in the centre.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/hub',
  useSearchParams: () => new URLSearchParams(),
}));

import LensHubPage from '@/app/(public)/hub/page';
import { GuestProvider } from '@/lib/guest';
import { SportsBall } from '@/components/hub/SportsBall';

let asked: string[];
let drawn: string[];
let films: HTMLVideoElement[];
const picture = (box: HTMLElement) => box.querySelector('img')!.getAttribute('src');
const shown = (box: HTMLElement) => box.querySelector('[data-shown]')!.getAttribute('data-shown');
const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const lessMotion = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener() {}, removeEventListener() {} }));

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  drawn = [];
  films = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => { asked.push(String(path)); return { ok: true, blob: async () => path }; }));
  lessMotion(false);
  URL.createObjectURL = vi.fn((b) => `blob:${b}`);
  URL.revokeObjectURL = vi.fn();
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_, name) => name === 'texImage2D' ? (...a: unknown[]) => { drawn.push((a[5] as HTMLVideoElement).src); } : name === 'getProgramParameter' ? () => true : typeof name === 'string' && name === name.toUpperCase() ? 1 : () => 0,
  });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => gl) as never;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLVideoElement) {
    films.push(this);
    let at = 0;
    Object.defineProperties(this, { readyState: { value: 4, configurable: true }, currentTime: { get: () => (at += 0.016), configurable: true } });
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); push.mockClear(); });

describe('the ball', () => {
  it('waits closed at the side without downloading its animation', async () => {
    const { container } = render(<SportsBall centred={false} />);
    await settle(6000);
    expect(picture(container)).toBe('/orrery/sports.webp');
    expect(shown(container)).toBe('closed');
    expect(asked).toEqual([]);
  });

  it('opens in the centre, then loops, and closes again at the side', async () => {
    const { container, rerender } = render(<SportsBall centred />);
    await settle(300);
    expect(asked).toEqual([]);
    await settle(400);
    expect(shown(container)).toBe('moving');
    expect(drawn.at(-1)).toContain('sports-opening.mp4');
    await act(async () => { films[0].dispatchEvent(new Event('ended')); });
    await settle(100);
    expect(drawn.at(-1)).toContain('sports-loop.mp4');
    expect(films[1].loop).toBe(true);
    rerender(<SportsBall centred={false} />);
    const count = drawn.length;
    await settle(500);
    expect(shown(container)).toBe('closed');
    expect(drawn.length).toBe(count);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('downloads nothing when someone only swipes past it', async () => {
    const { rerender } = render(<SportsBall centred />);
    await settle(200);
    rerender(<SportsBall centred={false} />);
    await settle(2000);
    expect(asked).toEqual([]);
  });

  it('waits off screen, pauses when scrolled away and resumes the same film without fetching again', async ({ onTestFinished }) => {
    let visible: (value: boolean) => void;
    const disconnect = vi.fn();
    const observer = window.IntersectionObserver;
    onTestFinished(() => { window.IntersectionObserver = observer; });
    Object.defineProperty(window, 'IntersectionObserver', { value: class {
      constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
        visible = (isIntersecting) => report([{ isIntersecting }]);
      }
      observe() { visible(false); }
      disconnect = disconnect;
    } });
    const { container, unmount } = render(<SportsBall centred />);
    await settle(1000);
    expect(asked).toEqual([]);
    await act(async () => visible(true));
    await settle(100);
    expect(shown(container)).toBe('moving');
    const opening = films[0];
    act(() => visible(false));
    const paused = drawn.length;
    await settle(500);
    expect(opening.pause).toHaveBeenCalled();
    expect(drawn).toHaveLength(paused);
    await act(async () => visible(true));
    await settle(100);
    expect(films.at(-1)).toBe(opening);
    expect(drawn.length).toBeGreaterThan(paused);
    expect(asked).toHaveLength(2);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('switches to the still when reduced motion changes during playback', async () => {
    const preference = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => preference);
    const { container } = render(<SportsBall centred />);
    await settle(1000);
    expect(shown(container)).toBe('moving');
    preference.matches = true;
    act(() => { preference.dispatchEvent(new Event('change')); });
    expect(picture(container)).toBe('/orrery/sports-open.webp');
    const paused = drawn.length;
    await settle(500);
    expect(drawn).toHaveLength(paused);
  });

  it('shows it open and still for people who asked for less motion', async () => {
    lessMotion(true);
    const { container } = render(<SportsBall centred />);
    await settle(1000);
    expect(picture(container)).toBe('/orrery/sports-open.webp');
    expect(shown(container)).toBe('open');
    expect(asked).toEqual([]);
  });

  it('keeps a still on low-memory devices without starting WebGL', async () => {
    vi.stubGlobal('navigator', Object.create(navigator, { deviceMemory: { value: 2 } }));
    const { container } = render(<SportsBall centred />);
    await settle(1000);
    expect(shown(container)).toBe('open');
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it('respects data saving and hidden tabs throughout playback', async () => {
    const connection = Object.assign(new EventTarget(), { saveData: true });
    vi.stubGlobal('navigator', Object.create(navigator, { connection: { value: connection } }));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const { container } = render(<SportsBall centred />);
    await settle(1000);
    expect(asked).toEqual([]);
    connection.saveData = false;
    await act(async () => { connection.dispatchEvent(new Event('change')); });
    await settle(100);
    expect(shown(container)).toBe('moving');
    hidden.mockReturnValue(true);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(shown(container)).toBe('open');
    const count = drawn.length;
    await settle(100);
    expect(drawn).toHaveLength(count);
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle(100);
    expect(shown(container)).toBe('moving');
    expect(asked).toHaveLength(2);
  });

  it.each([
    ['the animation will not download', () => { vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 }))); }],
    ['the browser cannot draw it', () => { HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never; }],
    ['the browser refuses to play it', () => { vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('no')); }],
  ])('shows it open and still when %s', async (_, breakIt) => {
    breakIt();
    const { container } = render(<SportsBall centred />);
    await settle(1000);
    expect(picture(container)).toBe('/orrery/sports-open.webp');
    expect(shown(container)).toBe('open');
  });
});

describe('the ball on the main page', () => {
  const orbit = () => within(screen.getByRole('region', { name: 'Workspaces' }));
  const swipe = (on: HTMLElement, from: number, to: number) => {
    for (const [type, clientX] of [['pointerdown', from], ['pointerup', to]] as const) {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
      Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } });
      fireEvent(on, event);
    }
    fireEvent.click(on, { detail: 1 });
  };
  beforeEach(() => { Element.prototype.setPointerCapture = vi.fn(); });

  it('sits next to ConKay, comes to the centre when pressed, then opens Sports', () => {
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(orbit().getByRole('heading')).toHaveTextContent('ConKay');
    fireEvent.click(orbit().getByLabelText('Focus Sports'));
    expect(orbit().getByRole('heading')).toHaveTextContent('Sports');
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(orbit().getByLabelText('Open artwork for Sports'));
    expect(push).toHaveBeenCalledWith('/lenses/sports');
  });

  it('moves on when swiped, without opening Sports', async () => {
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    fireEvent.click(orbit().getByLabelText('Focus Sports'));
    swipe(orbit().getByLabelText('Open artwork for Sports'), 300, 200);
    expect(orbit().getByRole('heading')).toHaveTextContent('Studio');
    fireEvent.click(orbit().getByLabelText('Previous workspace'));
    swipe(orbit().getByLabelText('Open artwork for Sports'), 200, 300);
    expect(orbit().getByRole('heading')).toHaveTextContent('ConKay');
    await settle(10);
    expect(push).not.toHaveBeenCalled();
  });
});
