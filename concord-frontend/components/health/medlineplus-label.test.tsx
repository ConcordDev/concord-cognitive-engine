/**
 * FIX-mental-health-008 (label leg): the MedlinePlus search box in the
 * mental-health Support view was the one control in the lens with no label
 * and no accessible name — placeholder text only. It now carries an
 * aria-label, so assistive tech (and the Lighthouse label check) can name it.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  api: { post: vi.fn(async () => ({ data: null })) },
}));

import { MedlinePlusPanel } from './MedlinePlusPanel';

describe('MedlinePlusPanel — search box labelling (FIX-mental-health-008)', () => {
  it('the search input has an accessible name', () => {
    render(<MedlinePlusPanel initialQuery="" />);
    expect(screen.getByRole('searchbox', { name: 'Search MedlinePlus health topics' })).toBeInTheDocument();
  });

  it('the search input keeps its placeholder hint', () => {
    render(<MedlinePlusPanel initialQuery="" />);
    expect(screen.getByPlaceholderText(/depression, sleep, anxiety/)).toBeInTheDocument();
  });
});
