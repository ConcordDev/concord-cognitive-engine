// crafting-palette-piece-search.test.tsx
//
// FIX-crafting-007: typing a standing piece's exact name in Ctrl+K
// returned no match — the command palette indexed lens entries only,
// never the bench's pieces. The crafting lens now registers one
// keyless lens command per piece (description = the piece title),
// and the palette renders the current lens's commands as a "Lens
// actions" section, merged by fuzzy score so an exact piece-name
// match sorts first and Enter opens the piece.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

Element.prototype.scrollIntoView = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/lens-registry', () => ({
  getCommandPaletteLenses: () => [],
  getParentCoreLens: () => null,
  getCoreLensConfig: () => null,
  LENS_CATEGORIES: { core: { label: 'Core' }, governance: { label: 'Governance' }, system: { label: 'System' }, world: { label: 'World' } },
}));
vi.mock('@/lib/panel-registry', () => ({ allPanels: () => [] }));
vi.mock('@/lib/panel-dispatcher', () => ({ openPanel: vi.fn() }));
vi.mock('@/components/world/concordia-hud/HUDContextProvider', () => ({ useHUDContext: () => null }));
vi.mock('lucide-react', () => {
  const createIcon = (name: string) => {
    const Component = (props: Record<string, unknown>) => React.createElement('span', { 'data-testid': `icon-${name}`, ...props });
    Component.displayName = name;
    return Component;
  };
  return {
    Search: createIcon('Search'), CornerDownLeft: createIcon('CornerDownLeft'), ArrowUp: createIcon('ArrowUp'),
    ArrowDown: createIcon('ArrowDown'), Sparkles: createIcon('Sparkles'), LayoutPanelLeft: createIcon('LayoutPanelLeft'),
    Dice5: createIcon('Dice5'), Zap: createIcon('Zap'), Crosshair: createIcon('Crosshair'), Ghost: createIcon('Ghost'),
    Hourglass: createIcon('Hourglass'), Swords: createIcon('Swords'), Skull: createIcon('Skull'), Wrench: createIcon('Wrench'),
    ScrollText: createIcon('ScrollText'), Ruler: createIcon('Ruler'), Layers: createIcon('Layers'), Radar: createIcon('Radar'),
    Coins: createIcon('Coins'), Eye: createIcon('Eye'), Link2: createIcon('Link2'),
  };
});
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...p }: Record<string, unknown>) => React.createElement('div', p, children as React.ReactNode),
  },
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import { CommandPalette } from '@/components/common/CommandPalette';
import { KeyboardProvider } from '@/lib/keyboard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useUIStore } from '@/store/ui';

const openKeepsake = vi.fn();
const openSpoon = vi.fn();

function BenchHarness() {
  useLensCommand(
    [
      { id: 'start-piece', keys: 'n', description: 'Start a piece', category: 'actions' as const, action: () => {} },
      { id: 'open-piece-keepsake', description: 'Zqxford Keepsake', category: 'actions' as const, action: openKeepsake },
      { id: 'open-piece-spoon', description: 'Cedar Spoon', category: 'actions' as const, action: openSpoon },
    ],
    { lensId: 'crafting' },
  );
  return null;
}

function renderPalette() {
  // The palette reads the current lens from window.location (the
  // crafting lens), so put the test there before render.
  window.history.pushState({}, '', '/lenses/crafting');
  // Open the store BEFORE render so the palette mounts open (a store
  // update after render would need an act() wrap to flush here).
  useUIStore.setState({ commandPaletteOpen: true });
  render(
    React.createElement(KeyboardProvider, null,
      React.createElement(BenchHarness, null),
      React.createElement(CommandPalette, {}),
    ),
  );
}

describe('FIX-crafting-007: piece names in the Ctrl+K palette', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUIStore.setState({ commandPaletteOpen: false });
  });
  afterEach(() => cleanup());

  it('shows standing pieces as lens actions on open', () => {
    renderPalette();
    expect(screen.getByText('Lens actions')).toBeTruthy();
    expect(screen.getByText('Zqxford Keepsake')).toBeTruthy();
    expect(screen.getByText('Cedar Spoon')).toBeTruthy();
  });

  it('typing a piece exact name finds it and Enter opens it', () => {
    renderPalette();
    const input = screen.getByLabelText('Search apps, actions and your work') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Zqxford Keepsake' } });
    expect(screen.getByText('Zqxford Keepsake')).toBeTruthy();
    expect(screen.queryByText('Cedar Spoon')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(openKeepsake).toHaveBeenCalledTimes(1);
    expect(openSpoon).not.toHaveBeenCalled();
    expect(useUIStore.getState().commandPaletteOpen).toBe(false);
  });

  it('clicking a piece row opens that piece', () => {
    renderPalette();
    const input = screen.getByLabelText('Search apps, actions and your work') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Cedar Spoon' } });
    fireEvent.click(screen.getByText('Cedar Spoon'));
    expect(openSpoon).toHaveBeenCalledTimes(1);
    expect(openKeepsake).not.toHaveBeenCalled();
  });

  it('a non-matching name shows no piece', () => {
    renderPalette();
    const input = screen.getByLabelText('Search apps, actions and your work') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'No Such Piece At All' } });
    expect(screen.queryByText('Zqxford Keepsake')).toBeNull();
    expect(screen.queryByText('Cedar Spoon')).toBeNull();
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });
});
