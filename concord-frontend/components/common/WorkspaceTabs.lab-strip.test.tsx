// §6-flagged fixer-authored gate for FIX-lab-nav-strip-001 (B6).
/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { WorkspaceTabs, type WorkspaceTab } from './WorkspaceTabs';

// The 21 Lab workspace tabs as live (CoreLensNav: Lab + absorbed lenses).
const LAB_TABS: WorkspaceTab[] = [
  'Lab', 'Physics', 'Chem', 'Quantum', 'Materials', 'Math', 'Engineering',
  'Robotics', 'Astronomy', 'Space', 'Geology', 'Ocean', 'Environment',
  'Energy', 'Aviation', 'Mining', 'Forestry', 'Agriculture', 'Landscaping',
  'Desert', 'Telecom',
].map((label) => ({ id: label.toLowerCase(), label, path: `/lenses/${label.toLowerCase()}` }));

function setMetrics(el: HTMLElement, clientWidth: number, scrollWidth: number, scrollLeft: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => scrollLeft });
}

describe('WorkspaceTabs Lab strip (Review 4 finding: Telecom clipped to Te at desktop width)', () => {
  let resolveFonts: () => void;
  let fontsReady: Promise<void>;
  let roCallback: (() => void) | null;

  beforeEach(() => {
    fontsReady = new Promise<void>((resolve) => { resolveFonts = resolve; });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontsReady },
    });
    roCallback = null;
    // jsdom ships a ResizeObserver that never fires (no layout); replace it
    // with a controllable mock so the test can fire its callback.
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
      constructor(cb: () => void) { roCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the right-edge fade when the strip overflows after mount (font swap)', async () => {
    render(<WorkspaceTabs tabs={LAB_TABS} activePath="/lenses/lab" label="Lab workspace navigation" />);
    const nav = screen.getByRole('navigation', { name: 'Lab workspace navigation' });

    // Mount: fallback font, strip fits (21 tabs in 1563px of 1563px visible).
    setMetrics(nav, 1563, 1563, 0);
    expect(nav).not.toHaveAttribute('data-fade-right');

    // DM Sans swaps in: the same 21 tabs widen to 1800px in a 1470px strip.
    // No resize, no scroll, no tab change — only the font load settles.
    setMetrics(nav, 1470, 1800, 0);
    await act(async () => { resolveFonts(); });
    expect(nav).toHaveAttribute('data-fade-right', 'true');
  });

  it('shows the right-edge fade when the nav box resizes into overflow', async () => {
    render(<WorkspaceTabs tabs={LAB_TABS} activePath="/lenses/lab" label="Lab workspace navigation" />);
    const nav = screen.getByRole('navigation', { name: 'Lab workspace navigation' });
    setMetrics(nav, 1563, 1563, 0);
    expect(nav).not.toHaveAttribute('data-fade-right');

    // Sidebar margin transition narrows the strip: same tabs, less room.
    setMetrics(nav, 1470, 1800, 0);
    await act(async () => { roCallback?.(); });
    expect(nav).toHaveAttribute('data-fade-right', 'true');
  });
});
