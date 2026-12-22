/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WorkspaceTabs, type WorkspaceTab } from './WorkspaceTabs';

const TABS: WorkspaceTab[] = [
  'Finance', 'Markets', 'Market', 'Wallet', 'Staking', 'Insurance', 'Billing',
].map((label) => ({ id: label.toLowerCase(), label, path: `/lenses/${label.toLowerCase()}` }));

const props = { tabs: TABS, activePath: '/lenses/finance', label: 'Finance workspace navigation' };
const button = () => screen.getByRole('button', { name: 'More in Finance' });

describe('WorkspaceTabs — one button instead of a tab row', () => {
  it('shows no related-lens links until the button is pressed', () => {
    render(<WorkspaceTabs {...props} />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('link')).toHaveLength(6);
  });

  // FIX-lab-nav-strip-001 / FIX-finance-011: long sets clipped off-screen in the strip.
  it('lists every lens of a long set at once', () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `l${i}`, label: `Lens ${i}`, path: `/lenses/l${i}` }));
    render(<WorkspaceTabs tabs={many} activePath="/lenses/l0" label="Lab workspace navigation" />);
    fireEvent.click(screen.getByRole('button', { name: 'More in Lens 0' }));
    expect(screen.getAllByRole('link')).toHaveLength(20);
  });

  it('FIX-platform-008: the button and every link keep the 44px touch target', () => {
    render(<WorkspaceTabs {...props} />);
    expect(button().className).toContain('h-11');
    fireEvent.click(button());
    for (const link of screen.getAllByRole('link')) expect(link.className).toContain('h-11');
  });

  it('Escape closes and returns focus to the button', () => {
    render(<WorkspaceTabs {...props} />);
    fireEvent.click(button());
    fireEvent.keyDown(screen.getByRole('link', { name: 'Markets' }), { key: 'Escape' });
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(document.activeElement).toBe(button());
  });

  it('closes on an outside press, when focus leaves, and after navigating', () => {
    const { rerender } = render(<><WorkspaceTabs {...props} /><button>Outside</button></>);
    const outside = screen.getByRole('button', { name: 'Outside' });
    fireEvent.click(button());
    fireEvent.mouseDown(outside);
    expect(screen.queryAllByRole('link')).toHaveLength(0);

    fireEvent.click(button());
    fireEvent.blur(screen.getByRole('link', { name: 'Markets' }), { relatedTarget: outside });
    expect(screen.queryAllByRole('link')).toHaveLength(0);

    fireEvent.click(button());
    rerender(<><WorkspaceTabs {...props} activePath="/lenses/markets" /><button>Outside</button></>);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('renders nothing when there is no related lens', () => {
    const { container } = render(<WorkspaceTabs {...props} tabs={TABS.slice(0, 1)} />);
    expect(container).toBeEmptyDOMElement();
  });
});
