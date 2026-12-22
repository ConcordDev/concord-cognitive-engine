// Operations step 12: the route planner says its 10-stop limit up front, stops
// offering more at the limit, and shows the server's refusal instead of nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: vi.fn() } }));
vi.mock('@/components/viz', () => ({ MapView: () => null, ChartKit: () => null }));

import { RouteOptimizer } from '@/components/logistics/RouteOptimizer';

beforeEach(() => lensRun.mockReset());

describe('route planner limit', () => {
  it('says the limit and disables add stop at 10', () => {
    render(<RouteOptimizer />);
    expect(screen.getByText(/Up to 10 stops/)).toBeTruthy();
    const add = screen.getByRole('button', { name: /add stop/i }) as HTMLButtonElement;
    for (let i = 0; i < 8; i++) fireEvent.click(add);
    expect(screen.getAllByRole('textbox').length).toBe(10);
    expect(add.disabled).toBe(true);
  });
  it('shows the refusal when the server says too many stops', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, error: 'too many stops to geocode: 11 > 10' } });
    render(<RouteOptimizer />);
    const boxes = screen.getAllByRole('textbox');
    fireEvent.change(boxes[0], { target: { value: 'Leeds' } });
    fireEvent.change(boxes[1], { target: { value: 'Hull' } });
    fireEvent.click(screen.getByRole('button', { name: /optimi[sz]e/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/too many stops/));
  });
});
