import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { lensIdentity, GEM_ACCENT } from '@/lib/shell/lens-identity';
import { setLensBarSlot } from '@/lib/shell/lens-bar-slot';
import { LensBarSlot } from '@/components/shell/LensBarSlot';
import { checksCell } from '@/components/conkay/workshop/ConKayBarStrip';
import type { BuildReport } from '@/lib/conkay/build-report';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

afterEach(() => { cleanup(); setLensBarSlot(null); });

describe('lensIdentity', () => {
  it('takes the accent and family from the rail tile that owns the path', () => {
    expect(lensIdentity('/lenses/music')).toEqual({ color: '#f472b6', family: 'Create' });
    expect(lensIdentity('/lenses/conkay/anything')).toEqual({ color: '#38bdf8', family: 'Build' });
    expect(lensIdentity('/lenses/finance')).toEqual({ color: '#10b981', family: 'Work' });
  });
  it('gives a lens off the rail its own lens-world colour, and two such lenses differ', () => {
    const a = lensIdentity('/lenses/astronomy');
    const b = lensIdentity('/lenses/agriculture');
    expect(a.family).toBeNull();
    expect(a.color).toMatch(/^hsl\(/);
    expect(a.color).not.toBe(GEM_ACCENT);
    expect(a.color).not.toBe(b.color);
  });
  it('falls back to the gem violet with no family off the lenses', () => {
    expect(lensIdentity('/hub')).toEqual({ color: GEM_ACCENT, family: null });
    expect(lensIdentity('/lenses/not-a-real-lens')).toEqual({ color: GEM_ACCENT, family: null });
    expect(lensIdentity(null)).toEqual({ color: GEM_ACCENT, family: null });
    // A prefix that is not a path segment does not match.
    expect(lensIdentity('/lenses/musically')).toEqual({ color: GEM_ACCENT, family: null });
  });
});

describe('LensBarSlot', () => {
  it('renders nothing while no bar is mounted', () => {
    render(<LensBarSlot><span data-testid="strip">x</span></LensBarSlot>);
    expect(screen.queryByTestId('strip')).toBeNull();
  });
  it('portals into the bar slot once it registers, and leaves when it goes', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(<LensBarSlot><span data-testid="strip">x</span></LensBarSlot>);
    act(() => setLensBarSlot(host));
    expect(host.querySelector('[data-testid="strip"]')).not.toBeNull();
    act(() => setLensBarSlot(null));
    expect(screen.queryByTestId('strip')).toBeNull();
    host.remove();
  });
});

describe('ConKay title block: checks cell', () => {
  const report = (verdict: BuildReport['verdict'], n = 0) => ({ verdict, checked: Array.from({ length: n }) } as unknown as BuildReport);
  it('reads a build report verdict', () => {
    expect(checksCell(report('passes_checked', 3), null, false)).toEqual({ text: 'Passes · 3 checked', tone: 'go' });
    expect(checksCell(report('fails'), null, false)).toEqual({ text: 'Fails', tone: 'fail' });
    expect(checksCell(report('unchecked'), null, false)).toEqual({ text: 'Not checked', tone: 'idle' });
  });
  it('reads a fresh solve, and lets a stated safety factor govern', () => {
    expect(checksCell(null, { pass: true }, false).text).toBe('Passes');
    expect(checksCell(null, { pass: true, safetyCheck: { stated: true, pass: false } }, false).text).toBe('Fails');
  });
  it('never calls a stale or missing solve a pass', () => {
    expect(checksCell(null, { pass: true }, true)).toEqual({ text: 'Out of date', tone: 'idle' });
    expect(checksCell(null, null, false)).toEqual({ text: 'Not run', tone: 'idle' });
  });
});

describe('MobileNav gem', () => {
  it('raises the gem as the centre "All lenses" tab and marks the active tab', async () => {
    nav.pathname = '/lenses/chat';
    const { MobileNav } = await import('@/components/shell/MobileNav');
    render(<MobileNav />);
    const gem = screen.getByTestId('mobile-nav-gem');
    expect(gem.getAttribute('href')).toBe('/lenses');
    expect(gem.getAttribute('aria-label')).toBe('All lenses');
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/', '/lenses/chat', '/lenses', '/lenses/wallet', '/profile']);
    expect(screen.getByRole('link', { name: 'Chat' }).getAttribute('aria-current')).toBe('page');
  });
});
