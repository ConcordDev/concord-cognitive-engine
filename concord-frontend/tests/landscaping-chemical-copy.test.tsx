// Landscaping F3 pin — chemical limitation copy stands at
// the three chemical surfaces: the maintenance calendar
// (timed pre-emergent/fertilize guidance), the bed care
// log's chemical kinds, and the pesticide-applicator
// licence option in Certifications.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, cleanup } from '@testing-library/react';

afterEach(() => cleanup());
import React from 'react';

const bed = {
  id: 'bed1',
  name: 'Front bed',
  sizeSqft: 600,
  sunExposure: 'full',
  soilType: 'loam',
  plantings: [],
  careLog: [],
  plantingCount: 0,
  careCount: 0,
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string) => {
    if (action === 'bed-list') return { data: { ok: true, result: { beds: [bed] } } };
    if (action === 'landscaping-dashboard')
      return { data: { ok: true, result: { beds: 1, totalSqft: 600, plantings: 0, careEvents: 0 } } };
    if (action === 'maintenance-calendar')
      return {
        data: {
          ok: true,
          result: { generic: [{ monthIndex: 2, month: 'March', tasks: ['Apply pre-emergent'] }] },
        },
      };
    if (action === 'cert-list')
      return { data: { ok: true, result: { certifications: [], roster: [], expiredCount: 0, expiringSoonCount: 0 } } };
    return { data: { ok: true, result: {} } };
  }),
}));

vi.mock('@/components/viz', () => ({
  ChartKit: () => null,
  TimelineView: () => null,
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/landscaping/ClientAutocomplete', () => ({
  ClientAutocomplete: () => null,
}));

import { GardenBeds } from '@/components/landscaping/GardenBeds';
import { GardenStudio } from '@/components/landscaping/GardenStudio';

describe('landscaping chemical limitation copy', () => {
  it('care log shows the limitation copy for chemical kinds', async () => {
    const { container } = render(<GardenBeds />);
    await waitFor(() => expect(screen.getByText('Front bed')).toBeTruthy());
    fireEvent.click(screen.getByText('Front bed'));
    expect(container.textContent).not.toContain('the label is the law');
    const select = Array.from(container.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === 'pest_treat'),
    );
    expect(select).toBeTruthy();
    fireEvent.change(select!, { target: { value: 'pest_treat' } });
    await waitFor(() => expect(container.textContent).toContain('the label is the law'));
  });

  it('calendar shows the limitation copy beside chemical tasks', async () => {
    const { container } = render(<GardenStudio />);
    fireEvent.click(screen.getByRole('button', { name: /Calendar/ }));
    await waitFor(() => expect(container.textContent).toContain('Apply pre-emergent'));
    expect(container.textContent).toContain('the label is the law');
  });

  it('applicator licence option shows the verification limitation', async () => {
    const { container } = render(<GardenStudio />);
    fireEvent.click(screen.getByRole('button', { name: /Certifications|Certs/ }));
    const select = await screen.findByLabelText('Certification type');
    fireEvent.change(select, { target: { value: 'State Pesticide / Herbicide Applicator License' } });
    await waitFor(() => expect(container.textContent).toContain('does not verify it'));
  });
});
