/**
 * FIX-self-002 (next-ten REOPENED completion) — an empty value is
 * not a zero reading.
 *
 * The range leg of the original cure holds live (an out-of-range
 * value is refused by the server's bounds message), but the log
 * form coerced its field with Number(value): Number('') is 0, so
 * submitting an untouched field silently created a "Water · 0"
 * reading and the server's own "value required" refusal (self.js
 * logMetric refuses "" / null) never fired. Re-walked live
 * 2026-12-01: empty submit created the 0 reading; -5 was refused.
 * The completion refuses an empty/blank value in the form, in the
 * form's own words, before any coercion — on the log path and on
 * the reading-edit path, which shared the same Number('') shape.
 * Pristine control: the empty-log leg fails (logMetric is called
 * with value 0 and no refusal shows).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({
  lensRun: vi.fn(async (_domain: string, name: string, _input?: unknown) => {
    if (name === 'readings') return { data: { ok: true, result: { readings: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun }));

import { LogMetricForm } from '../components/self/LogMetricForm';

describe('LogMetricForm empty-value refusal (FIX-self-002 completion)', () => {
  beforeEach(() => { lensRun.mockClear(); });

  it('an empty value is refused in the form and never reaches logMetric', async () => {
    const view = render(<LogMetricForm onLogged={() => {}} />);
    fireEvent.click(view.getByRole('button', { name: /Log/ }));
    expect(await view.findByText('Enter a value')).toBeInTheDocument();
    const calls = lensRun.mock.calls.filter((c) => c[1] === 'logMetric');
    expect(calls).toHaveLength(0);
  });

  it('a typed value still logs through with its real number', async () => {
    const view = render(<LogMetricForm onLogged={() => {}} />);
    fireEvent.change(view.getByLabelText('Value'), { target: { value: '250' } });
    fireEvent.click(view.getByRole('button', { name: /Log/ }));
    await waitFor(() => {
      const calls = lensRun.mock.calls.filter((c) => c[1] === 'logMetric');
      expect(calls).toHaveLength(1);
      expect((calls[0][2] as { value: number }).value).toBe(250);
    });
    expect(view.queryByText('Enter a value')).not.toBeInTheDocument();
  });
});
