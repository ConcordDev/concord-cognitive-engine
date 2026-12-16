// §6-flagged fixer-authored gate for FIX-plugins-002 (B6).
// B3 SPLIT: Lens tools Tab focus escapes to "Skip to main content"
// (the menu closes on keydown, the focused item unmounts, and the
// browser's default Tab lands on the first page control), and the
// Export dialog lets Tab escape to "Search plugins" while it stays
// open (a role=dialog aria-modal surface with no Tab trap).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { list: vi.fn(async () => ({ data: { items: [], total: 0 } })), exportList: vi.fn() } },
  lensRun: vi.fn(),
}));
vi.mock('@/components/conkay/conkayInitiativeStore', () => ({ useConkayInitiativeStore: (sel: (s: { pending: unknown[] }) => unknown) => sel({ pending: [] }) }));
vi.mock('@/components/lens/ContentPublisher', () => ({ ContentPublisher: () => <button type="button">publish</button> }));
vi.mock('@/lib/lens-publish-target', () => ({ useLensPublishTarget: () => null }));

import { LensToolbar } from '@/components/lens/LensToolbar';
import { ExportMenu } from '@/components/common/ExportMenu';
import { useLensTool } from '@/lib/lens-dock';

afterEach(cleanup);

function Tools() {
  useLensTool('capture', () => {});
  return <LensToolbar domain="plugins" domainLabel="Plugins" />;
}

describe('FIX-plugins-002 Tab focus', () => {
  it('Lens tools Tab closes the menu and lands on the next control, not the skip link', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <a href="#main">Skip to main content</a>
        <Tools />
        <button type="button">Search plugins</button>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByTestId('lens-tools-menu'));
    const items = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    await act(async () => { fireEvent.keyDown(items[0], { key: 'Tab' }); });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search plugins' }));
  });

  it('Export dialog traps Tab and Shift+Tab while it stays open', () => {
    render(
      <>
        <ExportMenu domain="plugins" />
        <input aria-label="Search plugins" />
      </>,
    );
    fireEvent.click(screen.getByTitle('Export (Ctrl+E)'));
    expect(screen.getByRole('dialog', { name: 'Export' })).toBeTruthy();
    const json = screen.getByRole('button', { name: /Export as JSON/ });
    const csv = screen.getByRole('button', { name: /Export as CSV/ });
    csv.focus();
    fireEvent.keyDown(csv, { key: 'Tab' });
    expect(document.activeElement).toBe(json);
    expect(screen.getByRole('dialog', { name: 'Export' })).toBeTruthy();
    fireEvent.keyDown(json, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(csv);
    expect(document.activeElement).not.toBe(screen.getByLabelText('Search plugins'));
  });
});
