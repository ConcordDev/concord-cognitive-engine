import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({ usePathname: () => '/lenses/settings' }));
let level = 'newcomer';
vi.mock('@/components/world/concordia-hud/HUDContextProvider', () => ({
  useHUDContext: (pick: (s: { expertiseLevel: string }) => unknown) => pick({ expertiseLevel: level }),
}));
import { Sidebar } from '@/components/shell/Sidebar';
import { LENS_REGISTRY, meetsExpertiseGate } from '@/lib/lens-registry';
import { OPERATOR_PAGES, PLATFORM_PAGES, SEPARATE_PAGES, SHELF, homeLens } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';

beforeEach(() => {
  level = 'newcomer';
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
  useUIStore.setState({ sidebarOpen: false, sidebarView: 'apps', userRole: 'user', pinnedApps: [] });
});
afterEach(cleanup);

const openDrawer = () => { render(<Sidebar />); act(() => useUIStore.setState({ sidebarOpen: true })); };
const places = () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: 'Account and data' }));
  return screen.getAllByRole('link').map((a) => a.getAttribute('href'));
};
const allApps = () => {
  openDrawer();
  fireEvent.click(screen.getByRole('button', { name: /^All apps/ }));
  return screen.getAllByRole('link').map((a) => a.getAttribute('href')).sort();
};
const pathOf = (id: string) => LENS_REGISTRY.find((lens) => lens.id === id)!;

describe('the app drawer', () => {
  it('shows nothing until it is opened', () => {
    render(<Sidebar />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists each app once and no older page, short of the ones this person has not unlocked', () => {
    const home = SHELF.map((app) => pathOf(homeLens(app)));
    expect(allApps()).toEqual(home.filter((lens) => meetsExpertiseGate(lens, 'newcomer')).map((lens) => lens.path).sort());
    cleanup();
    level = 'engineering';
    expect(allApps()).toEqual(home.filter((lens) => meetsExpertiseGate(lens, 'engineering')).map((lens) => lens.path).sort());
  });

  it('keeps account and data pages, marks the open one, and lists no app among them', () => {
    const hrefs = places();
    expect(hrefs).toEqual(expect.arrayContaining(['/profile', '/global', '/lenses/settings', '/lenses/byo-keys', '/lenses/export']));
    const apps = new Set(SHELF.map((app) => pathOf(homeLens(app)).path));
    expect(hrefs.filter((href) => apps.has(href!))).toEqual([]);
    expect(within(screen.getByRole('navigation')).getByRole('link', { name: /^Settings/ })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the site controls only to whoever runs the site', () => {
    const control = pathOf(OPERATOR_PAGES[0]).path;
    expect(places()).not.toContain(control);
    cleanup();
    level = 'engineering';
    useUIStore.setState({ userRole: 'sovereign' });
    expect(places()).toEqual(expect.arrayContaining([...PLATFORM_PAGES, ...OPERATOR_PAGES].map((id) => pathOf(id).path)));
  });

  it('files each separately addressed screen under a real app', () => {
    for (const id of Object.keys(SEPARATE_PAGES)) expect(SHELF.some((app) => app.id === id)).toBe(true);
  });
});
