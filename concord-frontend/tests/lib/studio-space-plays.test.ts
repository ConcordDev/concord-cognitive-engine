/**
 * Space starts and stops the song from anywhere a producer clicks: sliders,
 * clicked checkboxes and clicked buttons included. Text fields keep Space.
 */
import { describe, it, expect, vi } from 'vitest';
import { spacePlaysFrom, blurAfterSpace, isSlider } from '@/lib/daw/space-key';

const mk = (html: string) => { document.body.innerHTML = html; return document.body.firstElementChild as HTMLElement; };

describe('Space always plays', () => {
  it('plays from a focused slider, clicked or tabbed to', () => {
    const fader = mk('<input type="range" min="0" max="1" step="0.01">');
    expect(isSlider(fader)).toBe(true);
    const matches = vi.spyOn(fader, 'matches');
    matches.mockReturnValue(false);
    expect(spacePlaysFrom(fader)).toBe(true);
    matches.mockReturnValue(true);
    expect(spacePlaysFrom(fader)).toBe(true);
    expect(spacePlaysFrom(mk('<div role="slider" tabindex="0"></div>'))).toBe(true);
  });

  it('plays from a clicked checkbox and moves focus off it so key-up does not tick it', () => {
    const box = mk('<input type="checkbox">');
    vi.spyOn(box, 'matches').mockReturnValue(false);
    expect(spacePlaysFrom(box)).toBe(true);
    expect(blurAfterSpace(box)).toBe(true);
  });

  it('moves focus off a clicked button so key-up does not press it too', () => {
    const play = mk('<button>Play</button>');
    const matches = vi.spyOn(play, 'matches');
    matches.mockReturnValue(false); // clicked
    expect(spacePlaysFrom(play)).toBe(true);
    expect(blurAfterSpace(play)).toBe(true);
    matches.mockReturnValue(true); // reached with Tab: keep keyboard focus where it is
    expect(blurAfterSpace(play)).toBe(false);
  });

  it('leaves focus alone on plain page areas and still keeps Space for typing', () => {
    expect(blurAfterSpace(document.body)).toBe(false);
    expect(blurAfterSpace(null)).toBe(false);
    expect(spacePlaysFrom(mk('<input type="text">'))).toBe(false);
    expect(spacePlaysFrom(mk('<textarea></textarea>'))).toBe(false);
  });
});
