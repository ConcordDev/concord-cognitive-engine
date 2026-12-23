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

import LensHubPage from '@/app/hub/page';
import { GuestProvider } from '@/lib/guest';
import { SportsBall } from '@/components/hub/SportsBall';

let asked: string[];
const picture = (box: HTMLElement) => box.querySelector('img')!.getAttribute('src');
const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => { asked.push(String(path)); return { ok: true, blob: async () => path }; }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  URL.createObjectURL = vi.fn((b) => `blob:${b}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); push.mockClear(); });

describe('the ball', () => {
  it('waits closed at the side without downloading its animation', async () => {
    const { container } = render(<SportsBall centred={false} />);
    await settle(6000);
    expect(picture(container)).toBe('/orrery/sports.webp');
    expect(asked).toEqual([]);
  });

  it('opens once in the centre, then loops, and closes again at the side', async () => {
    const { container, rerender } = render(<SportsBall centred />);
    await settle(10);
    expect(picture(container)).toBe('blob:/orrery/sports-opening.avif');
    await settle(4600);
    expect(picture(container)).toBe('blob:/orrery/sports-loop.avif');
    rerender(<SportsBall centred={false} />);
    expect(picture(container)).toBe('/orrery/sports.webp');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('shows it open and still for people who asked for less motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const { container } = render(<SportsBall centred />);
    await settle(6000);
    expect(picture(container)).toBe('/orrery/sports-open.webp');
    expect(asked).toEqual([]);
  });

  it('shows it open and still when the animation will not download', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const { container } = render(<SportsBall centred />);
    await settle(6000);
    expect(picture(container)).toBe('/orrery/sports-open.webp');
  });

  it('shows it open and still in a browser that cannot play the animation', async () => {
    const { container } = render(<SportsBall centred />);
    await settle(10);
    fireEvent.error(container.querySelector('img')!);
    await settle(6000);
    expect(picture(container)).toBe('/orrery/sports-open.webp');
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
