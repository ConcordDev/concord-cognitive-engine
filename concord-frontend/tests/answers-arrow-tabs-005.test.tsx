/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-answers-005 — "Workspace tabs don't support arrow-key navigation."
 * B6's live walk (2026-11-29, builder06) exercised the two tab rows on
 * /lenses/answers and found arrow keys move focus in NEITHER:
 *   (a) the lens's own view switcher (Oracle / Q&A / Stack Overflow) —
 *       a hand-rolled <nav> in app/lenses/answers/page.tsx that never
 *       got the fleet's roving-tabs wiring (cf. 51effd8ba);
 *   (b) the workspace domain strip above it (Research / Paper / … /
 *       The Answers / Reasoning), rendered by the shared WorkspaceTabs
 *       component, whose links were all plain Tab stops with no key
 *       handler at all.
 * The fix wires the fleet contract (lib/a11y/roving-tabs) into both:
 * the strip is one Tab stop; Left/Right/Home/End move focus and
 * activate the tab landed on. On the pre-fix tree every assertion
 * below fails (all stops are Tab stops; arrows do nothing).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WorkspaceTabs } from '@/components/common/WorkspaceTabs';

// next/link is a framework primitive; the wiring under test is
// WorkspaceTabs' own (tabIndex + key handler), so render links as
// plain anchors.
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const DOMAIN_TABS = [
  { id: 'research', label: 'Research', path: '/lenses/research' },
  { id: 'paper', label: 'Paper', path: '/lenses/paper' },
  { id: 'answers', label: 'The Answers', path: '/lenses/answers' },
  { id: 'reasoning', label: 'Reasoning', path: '/lenses/reasoning' },
];

// The strip is now a "More in <workspace>" button whose panel lists the related
// lenses. Arrow keys still move between them; in a panel they must not follow
// the link landed on, or a visitor could never reach the second one.
describe('FIX-answers-005 (b) — the related-lens panel is arrow-navigable', () => {
  function open(activePath: string, followed: string[] = []) {
    render(
      <div onClick={(e) => { e.preventDefault(); if ((e.target as HTMLElement).closest('a')) followed.push((e.target as HTMLElement).textContent ?? ''); }}>
        <WorkspaceTabs tabs={DOMAIN_TABS} activePath={activePath} label="Research workspace navigation" />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More in Research' }));
  }

  it('opening focuses the first related lens; the current lens is not listed', () => {
    open('/lenses/answers');
    expect(screen.queryByRole('link', { name: 'The Answers' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Research' }));
  });

  it('arrows wrap and move focus without following a link', () => {
    const followed: string[] = [];
    open('/lenses/answers', followed);
    const nav = screen.getByRole('navigation');
    fireEvent.keyDown(nav, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Reasoning' }));
    fireEvent.keyDown(nav, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Research' }));
    fireEvent.keyDown(nav, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Paper' }));
    expect(followed).toEqual([]);
  });

  it('Home and End jump to the ends', () => {
    open('/lenses/paper');
    const nav = screen.getByRole('navigation');
    fireEvent.keyDown(nav, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Reasoning' }));
    fireEvent.keyDown(nav, { key: 'Home' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Research' }));
  });
});

// --- (a) the answers page's own view switcher -------------------------

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useArtifacts: () => ({ data: undefined }),
  useCreateArtifact: () => ({ mutate: () => {} }),
}));
vi.mock('@/components/answers/AnswersQA', () => ({ requestAskQuestion: () => {} }));
vi.mock('@/components/answers/AnswersOraclePanel', () => ({ AnswersOraclePanel: () => null }));
vi.mock('@/components/answers/QaWorkbenchPanel', () => ({ QaWorkbenchPanel: () => null }));
vi.mock('@/components/answers/StackOverflowPanel', () => ({ StackOverflowPanel: () => null }));
vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
  useReducedMotion: () => true,
}));

import AnswersLensPage from '@/app/lenses/answers/page';

describe('FIX-answers-005 (a) — answers view switcher roves', () => {
  it('only the active view is a Tab stop', () => {
    render(<AnswersLensPage />);
    expect(screen.getByRole('button', { name: /Oracle/ }).tabIndex).toBe(0);
    expect(screen.getByRole('button', { name: /Q&A/ }).tabIndex).toBe(-1);
    expect(screen.getByRole('button', { name: /Stack Overflow/ }).tabIndex).toBe(-1);
  });

  it('ArrowRight focuses and opens the next view; ArrowLeft returns', () => {
    render(<AnswersLensPage />);
    const oracle = screen.getByRole('button', { name: /Oracle/ });
    const qa = screen.getByRole('button', { name: /Q&A/ });
    oracle.focus();
    fireEvent.keyDown(oracle, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(qa);
    expect(qa.getAttribute('aria-current')).toBe('page');
    fireEvent.keyDown(qa, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(oracle);
    expect(oracle.getAttribute('aria-current')).toBe('page');
  });
});
