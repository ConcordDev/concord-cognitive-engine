// Ctrl+K over the real shelf: 83 apps, older pages by name, operator screens only for whoever runs the site.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/hub' }));
import { CommandPalette } from '@/components/common/CommandPalette';
import { OPERATOR_PAGES, SHELF } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';

Element.prototype.scrollIntoView = vi.fn();
const ids = () => screen.getAllByRole('option').map((o) => o.id.replace('palette-item-', ''));
const open = () => { render(<CommandPalette isOpen onClose={() => {}} />); return screen.getByRole('combobox'); };
beforeEach(() => { push.mockClear(); useUIStore.setState({ userRole: 'user' }); });
afterEach(() => { cleanup(); useUIStore.setState({ userRole: 'user' }); });

describe('Ctrl+K', () => {
  it('lists every app once, and no older page or operator screen', () => {
    open();
    const listed = ids();
    for (const app of SHELF) expect(listed.filter((id) => id === app.id), app.name).toHaveLength(1);
    const others = [...SHELF.flatMap((a) => a.folds), ...OPERATOR_PAGES];
    expect(others.filter((id) => listed.includes(id))).toEqual([]);
  });

  it('the arrow keys go down the list in the order it is shown', () => {
    const input = open();
    const listed = ids();
    for (let i = 0; i < listed.length; i++) {
      expect(input.getAttribute('aria-activedescendant')).toBe(`palette-item-${listed[i]}`);
      fireEvent.keyDown(input, { key: 'ArrowDown' });
    }
  });

  it('typing an older page opens it, shown as the app it belongs to', () => {
    const input = open();
    fireEvent.change(input, { target: { value: 'welding' } });
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('TradesOpens Welding');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/lenses/welding');
  });

  it('offers operator screens to an admin only', () => {
    const search = () => {
      const input = open();
      fireEvent.change(input, { target: { value: 'command center' } });
      const found = screen.queryAllByRole('option').map((o) => o.id);
      cleanup();
      return found;
    };
    expect(search()).not.toContain('palette-item-command-center');
    useUIStore.setState({ userRole: 'admin' });
    expect(search()).toContain('palette-item-command-center');
  });
});
