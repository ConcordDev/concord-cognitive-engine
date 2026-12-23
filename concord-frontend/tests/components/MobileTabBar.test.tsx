import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MobileTabBar } from '@/components/mobile/MobileTabBar';

const viewport = vi.hoisted(() => ({ isMobile: true, isTouch: true }));
vi.mock('@/hooks/useViewport', () => ({ useViewport: () => viewport }));

const Icon = ({ className }: { className?: string }) => <svg data-testid="icon" className={className} />;
const tabs = [
  { id: 'list', label: 'List', icon: Icon },
  { id: 'new', label: 'Create', icon: Icon, accent: true },
  { id: 'inbox', label: 'Inbox', icon: Icon, badgeCount: 120 },
  { id: 'done', label: 'Done', icon: Icon, badgeCount: 0 },
  { id: 'todo', label: 'To do', icon: Icon, badgeCount: 7 },
];

describe('MobileTabBar', () => {
  beforeEach(() => { viewport.isMobile = true; viewport.isTouch = true; });

  it('marks the current tab and reports the one tapped', () => {
    const onSelect = vi.fn();
    render(<MobileTabBar tabs={tabs} active="list" onSelect={onSelect} />);
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Create' })).not.toHaveAttribute('aria-current');
    fireEvent.click(screen.getByRole('button', { name: 'Inbox' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('inbox');
  });

  it('caps large badges and hides empty ones', () => {
    render(<MobileTabBar tabs={tabs} active="new" onSelect={() => {}} />);
    expect(screen.getByRole('button', { name: 'Inbox' })).toHaveTextContent('99+');
    expect(screen.getByRole('button', { name: 'To do' })).toHaveTextContent('7');
    expect(screen.getByRole('button', { name: 'Done' })).not.toHaveTextContent('0');
  });

  it('carries the marker the page reserves its bottom space by', () => {
    render(<MobileTabBar tabs={tabs} active="list" onSelect={() => {}} />);
    expect(screen.getByRole('navigation', { name: 'Lens tabs' })).toHaveAttribute('data-lens-tabbar');
  });

  it('stays away on desktop, and when there are no tabs', () => {
    const { container, rerender } = render(<MobileTabBar tabs={[]} active="" onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    viewport.isMobile = false; viewport.isTouch = false;
    rerender(<MobileTabBar tabs={tabs} active="list" onSelect={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
