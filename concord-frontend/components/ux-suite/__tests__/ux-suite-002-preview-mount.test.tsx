// FIX-ux-suite-002: the Preview tab mounts the component itself,
// interactive — not only an inspector shell (tag + state + JSON props).
// Red-first: before the cure the Preview pane shows only the inspector,
// so the mounted component's own heading and controls are absent.

import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { actionOf } from '../../../tests/helpers/exercise';

const lensRunMock = vi.fn();
const apiGetMock = vi.fn(async (..._a: unknown[]) => ({ data: { catalog: [], earned: [] } }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: {
    get: (...a: unknown[]) => apiGetMock(...a),
    post: vi.fn(async () => ({ data: {} })),
  },
}));

const COMP = (name: string, group: string, extra: Record<string, unknown> = {}) => ({
  name, group,
  description: `${name} component`,
  homePath: `/lenses/${name.toLowerCase()}`,
  homeLabel: `${name} home`,
  importPath: `@/components/world-lens/${name}`,
  icon: 'box',
  states: ['default', 'loading', 'error', 'empty'],
  propCount: 2,
  ...extra,
});

function resultFor(action: string, input?: Record<string, unknown>): unknown {
  const component = String(input?.component ?? '');
  switch (action) {
    case 'catalog': return {
      components: [
        COMP('AccessibilityPanel', 'settings', { propCount: 3 }),
        COMP('AchievementSystem', 'progress'),
        COMP('Button', 'inputs', { importPath: '@/components/Button', states: ['default', 'loading', 'error'] }),
      ],
      groups: [
        { id: 'settings', label: 'Settings', count: 1 },
        { id: 'progress', label: 'Progress', count: 1 },
        { id: 'inputs', label: 'Inputs', count: 1 },
      ],
      source: 'auto-generated',
    };
    case 'favourites-list': return { favourites: [] };
    case 'search': return { results: [{ name: 'AccessibilityPanel' }] };
    case 'preview': return {
      availableStates: ['default', 'loading', 'error', 'empty'],
      liveMount: `/lenses/${component.toLowerCase()}`,
      props: component === 'AccessibilityPanel'
        ? { fontScale: 1, reduceMotion: false, highContrast: false }
        : component === 'AchievementSystem'
          ? { showLocked: true, tier: 'all' }
          : { size: 'md' },
      state: input?.state ?? 'default',
      sandbox: { isolated: true, note: 'Mounted live in this sandbox.' },
    };
    case 'props-schema': return {
      schema: component === 'AccessibilityPanel'
        ? [
          { key: 'fontScale', label: 'Font scale', type: 'range', min: 0.75, max: 2, step: 0.05, default: 1 },
          { key: 'reduceMotion', label: 'Reduce motion', type: 'boolean', default: false },
          { key: 'highContrast', label: 'High contrast', type: 'boolean', default: false },
        ]
        : component === 'AchievementSystem'
          ? [
            { key: 'showLocked', label: 'Show locked', type: 'boolean', default: true },
            { key: 'tier', label: 'Filter tier', type: 'enum', options: ['all', 'bronze', 'silver', 'gold'], default: 'all' },
          ]
          : [{ key: 'size', label: 'Size', type: 'enum', options: ['sm', 'md', 'lg'], default: 'md' }],
      defaults: {},
      current: component === 'AccessibilityPanel'
        ? { fontScale: 1, reduceMotion: false, highContrast: false }
        : component === 'AchievementSystem'
          ? { showLocked: true, tier: 'all' }
          : { size: 'md' },
      hasOverrides: false,
    };
    case 'usage-snippet': return { usage: `<${component} />`, propsInterface: `interface ${component}Props {}`, importLine: `import { ${component} } from '@/components/${component}'` };
    case 'variant-gallery': return { variants: [{ state: 'default', label: 'Default', tone: 'emerald', description: 'Idle' }, { state: 'loading', label: 'Loading', tone: 'amber', description: 'Busy' }] };
    case 'a11y-check': return { score: 80, summary: { passes: 4, warnings: 0, errors: 0 }, scoreFormula: '100 - 0', standard: 'WCAG 2.2 AA', findings: [], responsive: [] };
    case 'save-props': return { saved: {} };
    case 'reset-props': return { defaults: {} };
    case 'favourite-toggle': return { favourited: true };
    default: return { ok: true };
  }
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const click = async (el: Element) => { await act(async () => { fireEvent.click(el); await new Promise((r) => setTimeout(r, 40)); }); };
const mount = async () => {
  const { ComponentWorkbench } = await import('../ComponentWorkbench');
  const v = render(<ComponentWorkbench />);
  await settle();
  return v;
};
afterEach(() => cleanup());
beforeEach(() => {
  lensRunMock.mockReset();
  apiGetMock.mockClear();
  lensRunMock.mockImplementation(async (...a: unknown[]) => ({ data: { ok: true, result: resultFor(actionOf(a), a[2] as Record<string, unknown>) } }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
});

describe('ux-suite-002 preview mount', () => {
  it('mounts AccessibilityPanel in the Preview tab with its own controls', { timeout: 60000 }, async () => {
    const v = await mount();
    // The mounted panel's own heading and sections — not the inspector.
    expect(screen.getByText('Accessibility Settings')).toBeTruthy();
    expect(screen.getByText('Colorblind Mode')).toBeTruthy();
    expect(v.container.textContent).not.toMatch(/component inspector/i);
    // Its controls are interactive: picking a colorblind mode selects it.
    const protanopia = screen.getByRole('button', { name: /Protanopia/ });
    await click(protanopia);
    expect(protanopia.className).toMatch(/border-cyan-500/);
    expect(screen.getByText('Accessibility Settings')).toBeTruthy();
  });

  it('mounts AchievementSystem and keeps the inspector for unmountable names', { timeout: 60000 }, async () => {
    const v = await mount();
    const achievementBtn = screen.getAllByRole('button').find((b) => (b.textContent || '').includes('AchievementSystem'));
    expect(achievementBtn).toBeTruthy();
    await click(achievementBtn!);
    await settle();
    expect(screen.getByText('Achievements')).toBeTruthy();
    expect(v.container.textContent).not.toMatch(/component inspector/i);
    // A name with no mount adapter keeps the honest inspector shell.
    const buttonBtn = screen.getAllByRole('button').find((b) => (b.textContent || '').startsWith('Button'));
    expect(buttonBtn).toBeTruthy();
    await click(buttonBtn!);
    await settle();
    expect(v.container.textContent).toMatch(/component inspector/i);
  });
});
