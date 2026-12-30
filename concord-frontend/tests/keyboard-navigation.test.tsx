import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Modal } from '@/components/common/Modal';
import { SkipLink } from '@/components/common/SkipLink';
import { shelfTabs } from '@/components/common/ShelfAppNav';
import { LENS_REGISTRY, getLensById } from '@/lib/lens-registry';
import { SHELF, getShelfApp, shelfHref } from '@/lib/shell/shelf';

describe('skip links', () => {
  it('moves focus to its target instead of only scrolling', () => {
    render(
      <>
        <SkipLink targetId="example-content">Skip to example content</SkipLink>
        <div id="example-content" tabIndex={-1}>Content</div>
      </>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Skip to example content' }));
    expect(document.activeElement).toBe(document.getElementById('example-content'));
  });

  // A skip link rendered after the content, or pointing at an id that does
  // not exist, is a dead keyboard control. These pages each carry one.
  const pages: [string, string][] = [
    ['app/lenses/analytics/page.tsx', 'analytics-skip'],
    ['app/lenses/anon/page.tsx', 'anon-skip'],
    ['app/lenses/inference/page.tsx', 'inference-skip'],
    ['app/lenses/markets/page.tsx', 'markets-skip'],
    ['app/lenses/questmarket/page.tsx', 'questmarket-skip'],
    ['app/lenses/urban-planning/page.tsx', 'urban-planning-skip'],
    ['components/council/CouncilChamber.tsx', 'council-skip'],
    ['components/sim/SimConsole.tsx', 'sim-skip'],
  ];
  it.each(pages)('%s skip link precedes an existing focusable target', (file, id) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8');
    const linkAt = source.indexOf(`targetId="${id}"`);
    const targetAt = source.indexOf(`id="${id}"`);
    expect(linkAt, `${file} renders a skip link to #${id}`).toBeGreaterThan(-1);
    expect(targetAt, `${file} renders the #${id} target`).toBeGreaterThan(-1);
    expect(linkAt).toBeLessThan(targetAt);
    expect(source.slice(targetAt, targetAt + 200)).toContain('tabIndex={-1}');
  });
});

describe('Modal keyboard behaviour', () => {
  it('keeps the backdrop out of the tab order', () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Example">
        <button type="button">Inside</button>
      </Modal>,
    );
    const backdrop = document.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    expect(backdrop).not.toHaveAttribute('tabindex');
    expect(backdrop).not.toHaveAttribute('role', 'button');
  });

  it('does not steal focus back when the close handler identity changes', () => {
    const { rerender } = render(
      <>
        <button type="button">Opener</button>
        <Modal isOpen onClose={() => {}} title="Example">
          <input aria-label="Name" />
        </Modal>
      </>,
    );
    const input = screen.getByLabelText('Name');
    input.focus();
    expect(document.activeElement).toBe(input);
    // Callers pass inline handlers, so identity changes on re-render.
    rerender(
      <>
        <button type="button">Opener</button>
        <Modal isOpen onClose={() => {}} title="Example">
          <input aria-label="Name" />
        </Modal>
      </>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(document.body.style.overflow).toBe('hidden');
  });
});

describe('lens registry reachability', () => {
  it('registers every shelf app and folded page', () => {
    const known = new Set(LENS_REGISTRY.map((lens) => lens.id));
    const missing = SHELF.flatMap((app) => [app.id, ...app.folds]).filter((id) => !known.has(id));
    expect(missing).toEqual([]);
  });

  it('keeps the council entry reachable from the shelf and its workspace tabs', () => {
    const council = getShelfApp('council');
    expect(council).toBeDefined();
    expect(shelfHref(council!)).toBe('/lenses/council');
    expect(getLensById('council')?.path).toBe('/lenses/council');
    const nav = shelfTabs('council');
    expect(nav?.tabs.map((tab) => tab.path)).toEqual([
      '/lenses/council',
      '/lenses/alliance',
      '/lenses/vote',
    ]);
  });
});

describe('council dialogs', () => {
  it('exposes each council form as a modal dialog, not a clickable panel', () => {
    const source = readFileSync(
      join(process.cwd(), 'components/council/CouncilChamber.tsx'),
      'utf8',
    );
    expect(source.match(/modalPanel[^\n]*role="dialog" aria-modal="true"/g)).toHaveLength(4);
    expect(source).not.toMatch(/modal(?:Backdrop|Panel)[^\n]*role="button"/);
  });

  it('disables Call Vote instead of silently doing nothing', () => {
    const source = readFileSync(
      join(process.cwd(), 'components/council/CouncilChamber.tsx'),
      'utf8',
    );
    expect(source).toContain(
      "disabled={!proposals.some((p) => p.status === 'discussion')}",
    );
  });
});
