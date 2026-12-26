/// <reference types="@testing-library/jest-dom/vitest" />
/** Forestry with no stand opens on fire activity and a cruise card, not three zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const calls: Array<[string, Record<string, unknown>]> = [];
let stands: unknown[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: async (_d: string, name: string, input: Record<string, unknown>) => {
    calls.push([name, input]);
    if (name === 'stand-list') return { data: { ok: true, result: { stands } } };
    if (name === 'stand-add') { stands = [{ id: 'n1', name: input.name, species: input.species, acres: 12, ageYears: 0, treesPerAcre: 0, estimatedTrees: 0, activities: [], activityCount: 0 }]; return { data: { ok: true, result: {} } }; }
    return { data: { ok: true, result: { stands: stands.length, totalAcres: 0, activities: 0 } } };
  },
}));
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: ({ label }: { label: string }) => <button type="button">{label}</button> }));

import { StandManager } from '@/components/forestry/StandManager';

describe('Forestry first screen', () => {
  beforeEach(() => { stands = []; calls.length = 0; });

  it('leads with fire activity and a labelled first-stand form, no counters', async () => {
    render(<StandManager />);
    expect(await screen.findByTestId('forestry-first-stand')).toBeInTheDocument();
    expect(screen.getByText('Fire activity')).toBeInTheDocument();
    expect(screen.queryByText('Activities')).toBeNull();
    fireEvent.change(screen.getByLabelText('Stand name'), { target: { value: 'North ridge' } });
    fireEvent.change(screen.getByLabelText('Acres'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add stand' }));
    await waitFor(() => expect(calls.some(([n, i]) => n === 'stand-add' && i.name === 'North ridge')).toBe(true));
    expect(await screen.findByText('North ridge')).toBeInTheDocument();
  });
});
