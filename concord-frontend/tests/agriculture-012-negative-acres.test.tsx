// FIX-agriculture-012 pin — a negative acres/sample value is
// refused with error wording instead of silently losing its
// minus sign. Numeric state turned a typed "-" into NaN (the
// input emptied), so "-1" arrived as 1 and generated a grid.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

const lensRunMock = vi.fn(async (_lens: string, _action: string) => ({
  data: { ok: true, result: { grids: [] } },
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...(args as [string, string])),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { SoilGridPanel } from '@/components/agriculture/SoilGridPanel';

const fields = [{ id: 'f1', name: 'North Field', acreage: 36 }] as never[];

describe('FIX-agriculture-012 — negative acres/sample refused', () => {
  beforeEach(() => lensRunMock.mockClear());

  it('typing -1 keeps the minus sign and Generate refuses with wording', async () => {
    render(<SoilGridPanel fields={fields} fieldsLoading={false} />);
    const input = await screen.findByLabelText('Acres per sample') as HTMLInputElement;
    // Type char by char the way a keyboard delivers it: "-" first,
    // then "1" appended to whatever the field still shows.
    fireEvent.change(input, { target: { value: '-' } });
    fireEvent.change(input, { target: { value: `${input.value}1` } });
    expect(input.value).toBe('-1');
    fireEvent.click(screen.getByRole('button', { name: /Generate grid/ }));
    expect(await screen.findByText('Acres per sample must be between 0.5 and 40.')).toBeTruthy();
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'soil-grid-generate')).toBe(false);
  });
});
