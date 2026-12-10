import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

// FIX-home-improvement-015: New Home Project form placeholders measured
// 4.0:1 on both passes (WCAG AA needs 4.5:1 for normal text). Root cause:
// `.input-lattice` (globals.css) sets `placeholder:text-gray-500` (#6b7280)
// on `bg-lattice-deep` (#0d0d14) — 4.00:1. Cure: the panel's placeholder
// inputs carry `placeholder:text-gray-400` (#9ca3af), 7.63:1 on the same
// background (light-theme override #52525b on #f5f5f7 is 7.10:1).
// The graded leg is the New Home Project create form; the per-project edit
// form and the task/expense inputs in the same panel carry the identical
// token, so they are cured in the same pass.

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
  api: { post: vi.fn(), delete: vi.fn(), get: vi.fn() },
  apiHelpers: { lens: { runDomain: vi.fn() } },
}));

import { ProjectsPanel } from '@/components/home-improvement/ProjectsPanel';

const GRAY: Record<string, string> = {
  '300': '#d1d5db',
  '400': '#9ca3af',
  '500': '#6b7280',
};
const LATTICE_DEEP_DARK = '#0d0d14';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG contrast of an input's placeholder, read off its Tailwind class. */
function placeholderContrast(el: HTMLElement): number {
  const match = el.className.match(/placeholder:text-gray-(\d+)/);
  expect(match, `expected an AA placeholder class on ${el.getAttribute('placeholder')}`).not.toBeNull();
  const hex = GRAY[match![1]];
  expect(hex, `unknown gray step ${match![1]}`).toBeDefined();
  return contrastRatio(hex, LATTICE_DEEP_DARK);
}

function assertAaPlaceholders(els: HTMLElement[]) {
  expect(els.length).toBeGreaterThan(0);
  for (const el of els) {
    expect(el.className).toContain('placeholder:text-gray-400');
    expect(placeholderContrast(el)).toBeGreaterThanOrEqual(4.5);
  }
}

function ok(result: unknown) {
  return Promise.resolve({ data: { ok: true, result } });
}

const PROJECT = {
  id: 'p1',
  name: 'Kitchen',
  room: 'kitchen',
  budget: 1000,
  status: 'in_progress' as const,
  notes: '',
  tasks: [],
  expenses: [],
  createdAt: '',
  taskCount: 0,
  tasksDone: 0,
  spent: 0,
  budgetRemaining: 1000,
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'project-list') return ok({ projects: [PROJECT] });
    return ok({});
  });
});

describe('FIX-home-improvement-015 placeholder contrast', () => {
  it('New Home Project form placeholders carry the AA class (7.63:1)', async () => {
    render(<ProjectsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    const name = await screen.findByPlaceholderText('Project name...');
    const budget = await screen.findByPlaceholderText('Budget...');
    const notes = await screen.findByPlaceholderText('Notes (optional)...');
    assertAaPlaceholders([name, budget, notes]);
  });

  it('edit, task and expense placeholders in the same panel carry the AA class', async () => {
    render(<ProjectsPanel />);
    const edit = await screen.findByRole('button', { name: 'Edit Kitchen' });
    fireEvent.click(edit);
    const name = await screen.findByLabelText('Project name');
    const budget = await screen.findByLabelText('Budget');
    const notes = await screen.findByLabelText('Notes');
    assertAaPlaceholders([name, budget, notes]);
    // Task / expense inputs live in the expanded card, not the edit form.
    const headerBtn = screen
      .getAllByRole('button')
      .find((b) => !b.getAttribute('aria-label') && b.textContent?.includes('Kitchen'));
    expect(headerBtn).toBeDefined();
    fireEvent.click(headerBtn!);
    const task = await screen.findByPlaceholderText('Add a task...');
    const item = await screen.findByPlaceholderText('Item');
    const amount = await screen.findByPlaceholderText('$');
    assertAaPlaceholders([task, item, amount]);
  });

  it('documents the defect: gray-500 on lattice-deep is 4.0:1, gray-400 is 7.63:1', () => {
    expect(contrastRatio('#6b7280', LATTICE_DEEP_DARK)).toBeLessThan(4.5);
    expect(contrastRatio('#6b7280', LATTICE_DEEP_DARK)).toBeCloseTo(4.0, 1);
    expect(contrastRatio('#9ca3af', LATTICE_DEEP_DARK)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#9ca3af', LATTICE_DEEP_DARK)).toBeCloseTo(7.63, 1);
  });
});
