/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { ChatArtifacts } from './ChatArtifacts';

beforeEach(() => { lensRun.mockReset(); localStorage.clear(); });
const card = { kind: 'approval', id: 'ask_1', title: 'Record this payment', about: 'INV-00001, Sam: $120.00', domain: 'trades', action: 'invoices-record-payment', input: { id: 'inv_x', amount: 120, method: 'cash' } };

describe('ApprovalCard', () => {
  it('runs nothing until pressed, shows what will be sent, and stays done when reopened', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: {} } });
    const first = render(<ChatArtifacts artifacts={[card]} />);
    expect(screen.getByTestId('approval-card')).toHaveTextContent('INV-00001, Sam: $120.00');
    expect(screen.getByTestId('approval-card')).toHaveTextContent('Amount120');
    expect(screen.getByTestId('approval-card')).not.toHaveTextContent('inv_x');
    expect(lensRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, do it' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Done');
    expect(lensRun).toHaveBeenCalledExactlyOnceWith({ domain: 'trades', action: 'invoices-record-payment', input: card.input, inlineError: true });
    first.unmount();
    render(<ChatArtifacts artifacts={[card]} />);
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
  });
  it('says why it was refused and can be tried again', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, result: null, message: 'Mark this job completed first, then invoice it.' } });
    render(<ChatArtifacts artifacts={[card]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, do it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mark this job completed first');
    expect(screen.getByRole('button', { name: 'Yes, do it' })).toBeEnabled();
  });
  it('can be left undone', () => {
    render(<ChatArtifacts artifacts={[card]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('status')).toHaveTextContent('Nothing was changed');
    expect(lensRun).not.toHaveBeenCalled();
  });
});
