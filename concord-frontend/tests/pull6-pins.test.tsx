// Pull-6 FE pin (CB-1451 REOPENED slice, B7):
//  - FIX-hvac-008: the Job form's Save now disables while Labor Hrs or
//    Material $ hold an out-of-range value, and the reason renders
//    inline in the same words the submit-time toast uses. On pristine
//    bytes Save enables as soon as a name exists and no inline reason
//    renders, so both legs fail there. (Mocks follow the panel's own
//    HvacDeskPanel.test.tsx kit.)
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const lensDataState: { items: unknown[]; isLoading: boolean; isError: boolean; error: Error | null } =
  { items: [], isLoading: false, isError: false, error: null };
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: lensDataState.items,
    isLoading: lensDataState.isLoading,
    isError: lensDataState.isError,
    error: lensDataState.error,
    refetch: vi.fn(),
    create: vi.fn(() => Promise.resolve({})),
    update: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve({})),
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(() => Promise.resolve({ ok: true, result: {} })), isPending: false }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(() => Promise.resolve({ data: { ok: true, result: { entries: [], count: 0, total: 0, items: [], priceNote: '' } } })),
}));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
}));

import { HvacDeskPanel } from '@/components/hvac/HvacDeskPanel';

function fieldByLabel(container: HTMLElement, labelText: string): HTMLElement {
  const label = Array.from(container.querySelectorAll('label')).find((l) => l.textContent === labelText);
  if (!label || !label.nextElementSibling) throw new Error(`No field found for label: ${labelText}`);
  return label.nextElementSibling as HTMLElement;
}

describe('FIX-hvac-008 — Job form range gate', () => {
  it('negative labor hours disable Save and render the reason inline', () => {
    const { container } = render(<HvacDeskPanel mode="jobs" />);
    fireEvent.click(screen.getByRole('button', { name: /^New$/i }));
    fireEvent.change(fieldByLabel(container, 'Name'), { target: { value: 'RW HVAC008 probe' } });
    const save = screen.getByRole('button', { name: /^Save$/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.change(fieldByLabel(container, 'Labor Hrs'), { target: { value: '-1' } });
    expect(screen.getByText('Labor hours must be a number from 0 to 1000.')).toBeTruthy();
    expect(save.disabled).toBe(true);
    fireEvent.change(fieldByLabel(container, 'Labor Hrs'), { target: { value: '2' } });
    expect(screen.queryByText('Labor hours must be a number from 0 to 1000.')).toBeNull();
    expect(save.disabled).toBe(false);
  });

  it('a 24-digit material cost disables Save and renders the reason inline', () => {
    const { container } = render(<HvacDeskPanel mode="jobs" />);
    fireEvent.click(screen.getByRole('button', { name: /^New$/i }));
    fireEvent.change(fieldByLabel(container, 'Name'), { target: { value: 'RW HVAC008 probe' } });
    const save = screen.getByRole('button', { name: /^Save$/i }) as HTMLButtonElement;
    fireEvent.change(fieldByLabel(container, 'Material $'), { target: { value: '999999999999999999999999' } });
    expect(screen.getByText('Material cost must be a number from 0 to 1000000000000.')).toBeTruthy();
    expect(save.disabled).toBe(true);
  });
});
