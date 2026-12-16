/**
 * FIX-translation-009 — at 390px the floating Translate FAB covered
 * the input's lower-right (measured live 2026-12-04: 137x51px overlap,
 * input corner hit-test landed on the FAB) and the Copy action sat
 * under the bottom edge at scroll end. The FAB is a focus shortcut
 * only (the panel carries its own Translate button), so on small
 * screens it is hidden and the page carries extra bottom padding so
 * input and actions scroll clear of the bottom nav.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], create: vi.fn(), remove: vi.fn(), update: vi.fn(() => Promise.resolve()) }),
}));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'tester' } }) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));

import TranslationLens from '@/app/lenses/translation/page';

const CATALOG = {
  languages: [
    { code: 'en', name: 'English' },
    { code: 'es', name: 'Spanish' },
  ],
  formalities: ['neutral', 'formal', 'informal'],
  count: 2,
};

beforeEach(() => {
  lensRunMock.mockReset();
  localStorage.clear();
  lensRunMock.mockImplementation((_d: string, action: string) => {
    if (action === 'languages') return Promise.resolve({ data: { ok: true, result: CATALOG, error: null } });
    return Promise.resolve({ data: { ok: true, result: {}, error: null } });
  });
});

describe('FIX-translation-009 FAB clearance at 390px', () => {
  it('the floating Translate FAB is hidden on small screens', async () => {
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<TranslationLens />); });
    await waitFor(() => expect(view!.getByLabelText('Text to translate')).toBeInTheDocument());
    const fab = view!.container.querySelector('button.fixed');
    expect(fab).not.toBeNull();
    expect(fab!.className).toContain('hidden');
    expect(fab!.className).toContain('sm:inline-flex');
  });

  it('the page wrapper carries mobile bottom padding so actions clear the bottom nav', async () => {
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<TranslationLens />); });
    await waitFor(() => expect(view!.getByLabelText('Text to translate')).toBeInTheDocument());
    const wrap = view!.container.querySelector('[data-lens-theme="translation"]');
    expect(wrap).not.toBeNull();
    expect(wrap!.className).toContain('pb-40');
    expect(wrap!.className).toContain('sm:pb-28');
  });
});
