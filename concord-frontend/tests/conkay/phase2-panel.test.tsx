import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { Phase2Panel } from '@/components/conkay/workshop/Phase2Panel';

describe('Phase2Panel', () => {
  beforeEach(() => lensRun.mockReset());

  it("shows the server's result, unwrapped from the lensRun envelope", async () => {
    lensRun.mockResolvedValue({ data: { ok: true, error: null, result: { engines: [{ id: 'occ', present: false, status: 'NOT_COMPUTED' }] } } });
    render(<Phase2Panel />);
    fireEvent.click(screen.getByRole('button', { name: 'Check engines' }));
    expect(await screen.findByText(/"id": "occ"/)).toBeInTheDocument();
    expect(screen.getByText('Check engines — server result')).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('conkay_design', 'engines.check', {});
  });

  it('shows a refusal and a dropped request as what they are', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'pack_unknown', message: 'No such pack', result: null } });
    render(<Phase2Panel />);
    fireEvent.click(screen.getByRole('button', { name: 'List packs' }));
    expect(await screen.findByText(/pack_unknown/)).toBeInTheDocument();
    lensRun.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Store status' }));
    expect(await screen.findByText('offline')).toBeInTheDocument();
  });

  it('the drag edit sends the chosen thickness', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, error: null, result: {} } });
    render(<Phase2Panel />);
    fireEvent.change(screen.getByRole('slider'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply drag edit' }));
    await screen.findByText('Apply drag edit — server result');
    expect(JSON.stringify(lensRun.mock.calls[0][2])).toContain('PLATE:geometry.length');
  });

  it('the camera preview moves and resets; a wall stops it', () => {
    render(<Phase2Panel />);
    const pose = () => screen.getByText(/Pose x/).textContent;
    const start = pose();
    fireEvent.click(screen.getByRole('button', { name: 'Step in' }));
    expect(pose()).not.toBe(start);
    fireEvent.click(screen.getByRole('button', { name: 'Strafe left' }));
    fireEvent.click(screen.getByRole('button', { name: 'Strafe right' }));
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByRole('button', { name: 'Step in' }));
    expect(pose()).toMatch(/blocked by north wall/);
    fireEvent.click(screen.getByRole('button', { name: 'Step back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Strafe right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset spawn' }));
    expect(pose()).toBe(start);
  });

  it('a guest cannot run solvers', () => {
    render(<Phase2Panel guest />);
    expect(screen.getByRole('button', { name: 'Run optimization' })).toBeDisabled();
  });
});
