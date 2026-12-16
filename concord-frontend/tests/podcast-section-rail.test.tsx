/**
 * FIX-podcast-004 / FIX-podcast-005 (390px leg) — the Transcript Page
 * section rail is one Tab stop: ArrowRight/ArrowLeft move focus and open
 * the sibling section, and the rail carries the phone scroll cue
 * (no native scrollbar, right-edge fade while sections sit off-screen).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('@/components/podcast/press/PressBar', () => ({
  PlayerProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/podcast/press/Reader', () => ({ Reader: () => null }));
vi.mock('@/components/podcast/press/Rooms', () => ({ FrontPage: () => null, ShowsRoom: () => null }));
vi.mock('@/components/podcast/press/Library', () => ({ LibraryRoom: () => null }));
vi.mock('@/components/podcast/press/Studio', () => ({ StudioRoom: () => null }));

import { TranscriptPage } from '@/components/podcast/press/TranscriptPage';

beforeEach(() => {
  window.history.replaceState({}, '', '/lenses/podcast');
});

describe('podcast section rail — keyboard + phone cue', () => {
  it('ArrowRight moves focus and selection to the next section; ArrowLeft returns', () => {
    render(<TranscriptPage />);
    const front = screen.getByRole('button', { name: /Front page/ });
    const shows = screen.getByRole('button', { name: /^Shows/ });
    front.focus();
    fireEvent.keyDown(front, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(shows);
    expect(shows.getAttribute('aria-current')).toBe('page');
    fireEvent.keyDown(shows, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(front);
    expect(front.getAttribute('aria-current')).toBe('page');
  });

  it('the rail is one Tab stop and fades its right edge while sections sit off-screen', () => {
    render(<TranscriptPage />);
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(nav.className).toMatch(/no-scrollbar/);
    const front = screen.getByRole('button', { name: /Front page/ });
    const shows = screen.getByRole('button', { name: /^Shows/ });
    expect(front.tabIndex).toBe(0);
    expect(shows.tabIndex).toBe(-1);
    Object.defineProperty(nav, 'scrollWidth', { value: 500, configurable: true });
    Object.defineProperty(nav, 'clientWidth', { value: 300, configurable: true });
    fireEvent(window, new Event('resize'));
    expect(nav.getAttribute('data-fade-right')).toBe('true');
  });
});
