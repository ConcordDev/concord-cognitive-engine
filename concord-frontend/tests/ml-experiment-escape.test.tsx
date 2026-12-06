// FIX-ml-006: Escape closes the New Experiment form.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { ExperimentTracker } from '@/components/ml/ExperimentTracker';

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: { experiments: [] } } });
});

describe('new experiment escape', () => {
  it('Escape dismisses the New Experiment form', async () => {
    render(<ExperimentTracker />);
    fireEvent.click(await screen.findByRole('button', { name: 'New' }));
    expect(await screen.findByRole('heading', { name: 'New Experiment' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'New Experiment' })).toBeNull();
  });
});
