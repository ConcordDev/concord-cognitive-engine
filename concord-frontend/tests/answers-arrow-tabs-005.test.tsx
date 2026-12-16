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

// WorkspaceTabs omits the active lens from the strip (FIX-staking-001: the
// page heading names it once), so no tab is active and the FIRST visible tab
// is the single Tab stop (roving-tabs: first when none is active).
describe('FIX-answers-005 (b) — WorkspaceTabs domain strip roves', () => {
  it('only the first visible tab is a Tab stop; the active lens is not in the strip', () => {
    render(<WorkspaceTabs tabs={DOMAIN_TABS} activePath="/lenses/answers" label="Research workspace navigation" />);
    expect(screen.queryByRole('link', { name: 'The Answers' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Research' }).tabIndex).toBe(0);
    expect(screen.getByRole('link', { name: 'Paper' }).tabIndex).toBe(-1);
    expect(screen.getByRole('link', { name: 'Reasoning' }).tabIndex).toBe(-1);
  });

  it('ArrowRight wraps focus to the first tab and follows it; ArrowLeft wraps back', () => {
    const followed: string[] = [];
    render(
      <div onClick={(e) => { e.preventDefault(); followed.push((e.target as HTMLElement).textContent ?? ''); }}>
        <WorkspaceTabs tabs={DOMAIN_TABS} activePath="/lenses/answers" label="Research workspace navigation" />
      </div>,
    );
    const last = screen.getByRole('link', { name: 'Reasoning' });
    last.focus();
    fireEvent.keyDown(last, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Research' }));
    expect(followed).toEqual(['Research']);
    const first = screen.getByRole('link', { name: 'Research' });
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Reasoning' }));
    expect(followed).toEqual(['Research', 'Reasoning']);
  });

  it('Home and End jump to the ends', () => {
    render(<WorkspaceTabs tabs={DOMAIN_TABS} activePath="/lenses/paper" label="Research workspace navigation" />);
    const mid = screen.getByRole('link', { name: 'The Answers' });
    mid.focus();
    fireEvent.keyDown(mid, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Reasoning' }));
    fireEvent.keyDown(mid, { key: 'Home' });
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
