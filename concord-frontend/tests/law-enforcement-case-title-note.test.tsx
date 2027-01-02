// FIX-law-enforcement-008 completion (CB-1451) — the case Title speaks
// its TITLE bound on both the create and edit forms.
//
// The sweep fix validated the title server-side (checkTitle refuses
// over 200 by name), but both Title fields carried maxLength={200}, so
// a 300-char title truncated SILENTLY — the ticket's expected offers
// rejection or truncation "with a visible maxlength or inline error",
// and a silent cap is neither visible nor an error (the office read
// "visible" strictly when naming this completion). The caps are gone:
// the fields hold what was typed, a role=note at each field names the
// bound per render, and create/save refuse in the same words before
// anything is sent (the server refusal stands behind them).
//
// Pristine control: on the pre-completion panel the over-limit legs
// fail — the fields cap the value at 200, no note renders, and create
// proceeds with the truncated title.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
const T = '2026-03-01T10:00:00.000Z';
const CASE = { id: 'c1', caseNumber: 'CS-26-001', title: 'Burglary Elm St', synopsis: 'Forced entry', status: 'open', assignedDetective: 'Det. Hale', openedAt: T, closedAt: null, closureReason: null, createdAt: T, updatedAt: T };

vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: { post: vi.fn(async () => ({ data: {} })), get: vi.fn(async () => ({ data: {} })), delete: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
}));
vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn(), subscribe: vi.fn(), items: [] }),
  useRecallableAction: () => ({ run: vi.fn(async (fn: () => Promise<unknown>) => fn()), recall: vi.fn(), state: null, armed: false, slot: null }),
  RecallSlot: () => null,
}));
vi.mock('@/components/dtu/ContentClassLicenseFields', () => ({ withContentLicense: (x: unknown) => x }));

import { CaseManagementPanel } from '@/components/law-enforcement/CaseManagementPanel';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const callsFor = (action: string) => lensRunMock.mock.calls.filter((c) => c[1] === action);

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_d: string, action: string) => {
    if (action === 'caseList') return { data: { ok: true, result: { cases: [CASE] }, error: null } };
    if (action === 'caseLinked') return { data: { ok: true, result: { case: CASE, reports: [], evidence: [], bookings: [], warrants: [], counts: { reports: 0, evidence: 0, bookings: 0, warrants: 0 } }, error: null } };
    return { data: { ok: true, result: { case: CASE }, error: null } };
  });
});
afterEach(() => cleanup());

describe('case title note (FIX-law-enforcement-008 completion)', () => {
  it('create: a 250-char title is held whole, noted at the field, and Open Case refuses without calling caseCreate', async () => {
    render(<CaseManagementPanel />);
    await settle();
    const input = screen.getByPlaceholderText('Oak St burglary series') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'x'.repeat(250) } });
    expect(input.value.length).toBe(250);
    expect(screen.getByRole('note').textContent).toContain('Case title must be at most 200 characters.');

    fireEvent.click(screen.getByRole('button', { name: /Open a case/ }));
    await waitFor(() => expect(document.body.textContent).toContain('Case title must be at most 200 characters.'));
    expect(callsFor('caseCreate').length).toBe(0);
  });

  it('edit: a 250-char title is noted and Save refuses without calling caseUpdate', async () => {
    render(<CaseManagementPanel />);
    await settle();
    fireEvent.click(await screen.findByText('Burglary Elm St'));
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: /Edit title \/ synopsis/ }));
    const input = await screen.findByPlaceholderText('Case title') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'y'.repeat(250) } });
    expect(input.value.length).toBe(250);
    expect(screen.getByRole('note').textContent).toContain('Case title must be at most 200 characters.');

    lensRunMock.mockClear();
    // Re-arm the implementations cleared by mockClear.
    lensRunMock.mockImplementation(async (_d: string, action: string) => {
      if (action === 'caseList') return { data: { ok: true, result: { cases: [CASE] }, error: null } };
      return { data: { ok: true, result: { case: CASE }, error: null } };
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(document.body.textContent).toContain('Case title must be at most 200 characters.'));
    expect(callsFor('caseUpdate').length).toBe(0);
  });

  it('a 200-char title creates cleanly (boundary control)', async () => {
    render(<CaseManagementPanel />);
    await settle();
    const input = screen.getByPlaceholderText('Oak St burglary series') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'z'.repeat(200) } });
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Open a case/ }));
    await waitFor(() => expect(callsFor('caseCreate').length).toBe(1));
  });
});
