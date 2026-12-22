/**
 * Legal dossier step 14 — intake to matter (conflict check shown before convert,
 * draft starter form with preview) and Legal Q&A (jurisdiction from the open
 * matter, Save to matter).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { LegalQA, jurisdictionCode } from '@/components/legal/LegalQA';
import { IntakeFormsPanel } from '@/components/legal/IntakeFormsPanel';
import { setOpenMatter, __resetMatterContext } from '@/components/legal/chambers/matterContext';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });

beforeEach(() => { lensRunMock.mockReset(); window.history.replaceState({}, '', '/'); __resetMatterContext(); });
afterEach(cleanup);

describe('jurisdictionCode', () => {
  it('maps a matter jurisdiction to a Q&A code', () => {
    expect(jurisdictionCode('California')).toBe('US-CA');
    expect(jurisdictionCode('ny')).toBe('US-NY');
    expect(jurisdictionCode('US Federal court')).toBe('US-Federal');
    expect(jurisdictionCode('Narnia')).toBeNull();
    expect(jurisdictionCode('')).toBeNull();
  });
});

describe('LegalQA with an open matter', () => {
  it('starts on the matter jurisdiction and saves the answer to the matter', async () => {
    lensRunMock.mockImplementation((arg: { action: string }) => {
      if (arg.action === 'matters-detail') return ok({ matter: { id: 'm1', name: 'Harbour', jurisdiction: 'Texas' } });
      if (arg.action === 'legal-question') return ok({ answer: 'Twenty days.', jurisdiction: 'US-TX', citations: [], caveats: [] });
      if (arg.action === 'matter-research-save') return ok({ count: 1 });
      return ok({});
    });
    act(() => setOpenMatter('m1'));
    render(<LegalQA />);
    await waitFor(() => expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('US-TX'));
    fireEvent.change(screen.getByPlaceholderText(/Ask a legal question/), { target: { value: 'When is the answer due?' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Save to matter: Harbour/ }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'matter-research-save', input: expect.objectContaining({ matterId: 'm1', question: 'When is the answer due?', answer: 'Twenty days.', jurisdiction: 'US-TX' }),
    })));
    expect(await screen.findByText('Saved to matter')).toBeTruthy();
  });

  it('offers no Save button when no matter is open', async () => {
    lensRunMock.mockImplementation((arg: { action: string }) => (arg.action === 'legal-question' ? ok({ answer: 'x', jurisdiction: 'US-CA', citations: [], caveats: [] }) : ok({})));
    render(<LegalQA />);
    fireEvent.change(screen.getByPlaceholderText(/Ask a legal question/), { target: { value: 'q' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask/ }));
    await screen.findByText('x');
    expect(screen.queryByRole('button', { name: /Save to matter/ })).toBeNull();
  });
});

describe('IntakeFormsPanel', () => {
  const sub = { id: 's1', number: 'IS-1', formId: 'f1', formName: 'Intake', contactName: 'Pat Roe', contactEmail: '', status: 'new', convertedMatterId: null };
  it('shows conflicts before converting and converts only after "Convert anyway"', async () => {
    lensRunMock.mockImplementation((arg: { action: string; input: Record<string, unknown> }) => {
      if (arg.action === 'intake-forms-list') return ok({ forms: [] });
      if (arg.action === 'intake-submissions-list') return ok({ submissions: [sub] });
      if (arg.action === 'intake-convert') {
        if (!arg.input.acknowledgeConflicts) return Promise.resolve({ data: { ok: false, error: 'conflicts_found', conflicts: [{ searched: 'Pat Roe', name: 'Pat Rowe', reason: 'sounds the same' }] } });
        return ok({});
      }
      return ok({});
    });
    render(<IntakeFormsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /^Convert$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Convert' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Pat Rowe.*sounds the same/);
    fireEvent.click(screen.getByRole('button', { name: 'Convert anyway' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'intake-convert', input: { id: 's1', acknowledgeConflicts: true } })));
  });

  it('a starter form opens as a draft preview that sends test submissions until published', async () => {
    const draft = { id: 'f1', number: 'IF-1', name: 'New client intake', matterType: 'other', description: '', status: 'draft', createdAt: '',
      fields: [{ key: 'name', label: 'Full name', type: 'text', required: true, options: [] }] };
    lensRunMock.mockImplementation((arg: { action: string }) => {
      if (arg.action === 'intake-forms-list') return ok({ forms: [] });
      if (arg.action === 'intake-submissions-list') return ok({ submissions: [] });
      if (arg.action === 'intake-starter-create') return ok({ form: draft });
      if (arg.action === 'intake-submit') return ok({ submission: {} });
      return ok({});
    });
    render(<IntakeFormsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start from a starter form' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test submission' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'intake-submit', input: expect.objectContaining({ test: true }) })));
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
  });
});
