// ChatWorkspaceMenu — the chat header's Workspace overflow menu. Pins the
// open/close contract, that every item fires its own handler and then
// closes the menu, the active-state dot, and the Pause/Resume label flip.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChatWorkspaceMenu } from '@/components/chat/ChatWorkspaceMenu';

function setup(over: Partial<React.ComponentProps<typeof ChatWorkspaceMenu>> = {}) {
  const handlers = {
    onOpenChange: vi.fn(),
    onViewContext: vi.fn(),
    onToolPalette: vi.fn(),
    onSearchChats: vi.fn(),
    onProjects: vi.fn(),
    onPrompts: vi.fn(),
    onSchedule: vi.fn(),
    onStudio: vi.fn(),
    onToggleAnalysis: vi.fn(),
    onToggleSystems: vi.fn(),
    onToggleInitiativesPaused: vi.fn(),
  };
  const props = {
    open: true,
    initiativesPaused: false,
    systemsPanelOpen: false,
    toolsPanelOpen: false,
    activeProject: null,
    studioOpen: false,
    ...handlers,
    ...over,
  };
  const view = render(<ChatWorkspaceMenu {...props} />);
  return { ...view, handlers: { ...handlers, ...over } as typeof handlers };
}

describe('ChatWorkspaceMenu', () => {
  it('closed: only the toggle renders, and clicking it asks to open', () => {
    const { handlers } = setup({ open: false });
    expect(screen.queryByRole('menu')).toBeNull();
    const toggle = screen.getByRole('button', { name: /Workspace/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(handlers.onOpenChange).toHaveBeenCalledWith(true);
  });

  it('open: lists all ten items; each fires its own handler then closes', () => {
    const { handlers } = setup();
    expect(screen.getAllByRole('menuitem')).toHaveLength(10);
    const pairs: Array<[string, keyof typeof handlers]> = [
      ['View context', 'onViewContext'],
      ['Tool palette', 'onToolPalette'],
      ['Search chats', 'onSearchChats'],
      ['Projects', 'onProjects'],
      ['Prompt library', 'onPrompts'],
      ['Scheduled tasks', 'onSchedule'],
      ['Studio', 'onStudio'],
      ['Analysis & features', 'onToggleAnalysis'],
      ['Systems', 'onToggleSystems'],
      ['Pause Concord', 'onToggleInitiativesPaused'],
    ];
    for (const [label, key] of pairs) {
      handlers.onOpenChange.mockClear();
      fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(label) }));
      expect(handlers[key]).toHaveBeenCalledTimes(1);
      expect(handlers.onOpenChange).toHaveBeenCalledWith(false);
    }
    // the toggle in the open state asks to close
    handlers.onOpenChange.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /^Workspace/ }));
    expect(handlers.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('the backdrop click closes the menu', () => {
    const { handlers, container } = setup();
    const backdrop = container.querySelector('button[aria-hidden="true"]') as HTMLButtonElement;
    fireEvent.click(backdrop);
    expect(handlers.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('paused: the item reads Resume Concord and the toggle shows the active dot', () => {
    const { container } = setup({ initiativesPaused: true, activeProject: { name: 'p' }, studioOpen: true });
    expect(screen.getByRole('menuitem', { name: /Resume Concord/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Pause Concord/ })).toBeNull();
    const toggle = screen.getByRole('button', { name: /^Workspace/ });
    expect(toggle.querySelector('span.rounded-full')).not.toBeNull();
    // Projects, Studio and Resume carry their active dots
    expect(container.querySelectorAll('[role="menuitem"] span.rounded-full')).toHaveLength(3);
  });

  it('idle: no active dot on the toggle', () => {
    setup({ open: false });
    const toggle = screen.getByRole('button', { name: /Workspace/ });
    expect(toggle.querySelector('span.rounded-full')).toBeNull();
  });
});
