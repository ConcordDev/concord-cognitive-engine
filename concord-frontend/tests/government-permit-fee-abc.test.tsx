/**
 * FIX-government-007 — the Fee field was type="number", and a number input
 * swallows non-numeric typing to '' — 'abc' never reached the fee
 * validation, so Apply stored $0 in silence. The field is now a text
 * input with the decimal keyboard, so the existing regex speaks:
 * 'Fee must be a number that is 0 or more.' The -5 leg is the control —
 * it already spoke before this fix and must keep speaking.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ domain: string; action: string; input: Record<string, unknown> }> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (args: { domain: string; action: string; input: Record<string, unknown> }) => {
    calls.push(args);
    if (args.action === 'permits-list') return { data: { result: { permits: [] } } };
    return { data: { ok: true, result: { permit: { id: 'p1' } } } };
  }),
}));

import { PermitsPanel } from '@/components/government/PermitsPanel';

beforeEach(() => { calls.length = 0; });

async function renderReady() {
  render(<PermitsPanel />);
  await waitFor(() => expect(screen.queryByText(/Loading/i)).not.toBeInTheDocument());
  fireEvent.change(screen.getByLabelText('Applicant name'), { target: { value: 'Ada' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
}

function applyCalls() {
  return calls.filter((c) => c.action === 'permits-apply');
}

describe('government permit fee (FIX-government-007)', () => {
  it('typing abc into Fee speaks instead of silently storing $0', async () => {
    await renderReady();
    fireEvent.change(screen.getByLabelText('Fee $'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply for permit/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Fee must be a number/);
    expect(applyCalls()).toHaveLength(0);
  });

  it('Fee -5 speaks and does not submit', async () => {
    await renderReady();
    fireEvent.change(screen.getByLabelText('Fee $'), { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply for permit/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Fee must be a number/);
    expect(applyCalls()).toHaveLength(0);
  });

  it('a valid fee still submits', async () => {
    await renderReady();
    fireEvent.change(screen.getByLabelText('Fee $'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply for permit/i }));
    await waitFor(() => expect(applyCalls()).toHaveLength(1));
    expect(applyCalls()[0].input.feeUsd).toBe(25);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
