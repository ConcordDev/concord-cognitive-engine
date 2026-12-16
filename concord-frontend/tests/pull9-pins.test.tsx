// Pull-9 FE pin (CB-1451 REOPENED slice, B7):
//  - FIX-materials-004: the Materials editor surfaces a save refusal —
//    an over-long name is named up front ('Name must be 200 characters
//    or fewer.'), and a server refusal renders its message with the
//    editor staying open. On pristine bytes both legs are silent.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const createImpl: { current: (input: unknown) => Promise<unknown> } = { current: () => Promise.resolve({}) };
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], isLoading: false, isError: false, error: null, refetch: vi.fn(),
    create: (input: unknown) => createImpl.current(input),
    update: () => Promise.resolve({}), remove: () => Promise.resolve({}),
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: ({ initial, onValueChange }: { initial?: string; onValueChange?: (v: string) => void }) => (
    <textarea defaultValue={initial || ''} onChange={(e) => onValueChange?.(e.target.value)} />
  ),
}));

import { MaterialsLibraryPanel } from '@/components/materials/MaterialsLibraryPanel';

function nameField(container: HTMLElement) {
  const labels = Array.from(container.querySelectorAll('label'));
  const nameLabel = labels.find((l) => (l.textContent || '').trim() === 'Name')!;
  const all = Array.from(container.querySelectorAll('input, textarea'));
  return all.filter((el) => nameLabel.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)[0] as HTMLInputElement;
}

describe('FIX-materials-004 — Materials save surfaces refusals', () => {

  it('a server refusal renders its message and the editor stays open', async () => {
    createImpl.current = () => Promise.reject({ response: { data: { error: 'Input too long', violations: ['title: 300 chars (max 200)'] } } });
    const { container } = render(<MaterialsLibraryPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Create First/i }));
    fireEvent.change(nameField(container), { target: { value: 'RW MAT004 Probe' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('title: 300 chars (max 200)');
    expect(screen.getByRole('button', { name: /^Save$/i })).toBeTruthy();
  });
});
