/**
 * Inheritance Estate Box — rooms, lanes, honesty copy, wishes stamp.
 * Mocked lensRun in the exact { ok, result } shape box_* macros return.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import InheritancePage from '@/app/lenses/inheritance/page';

function overview(over: Record<string, unknown> = {}) {
  return {
    honestyNote: 'Your own record. This is not legal advice. Nothing moves or is paid here. Recording wishes or executors here is not a will, appoints nobody, and transfers nothing.',
    documents: [
      { id: 'd1', name: 'TEST will copy', state: 'gathered', source: 'Scanned copy', signedDate: null, storageLocation: null, notes: '', addedAt: 1 },
      { id: 'd2', name: 'TEST deed', state: 'signed', source: 'Original at home', signedDate: '2026-12-01', storageLocation: null, notes: '', addedAt: 2 },
    ],
    documentTotal: 2,
    laneCounts: { gathered: 1, needs_check: 0, signed: 1, stored: 0 },
    missing: [{ id: 'm1', name: 'executor contact sheet' }],
    missingCountsInLanes: false,
    assets: [{ id: 'a1', label: 'TEST house', category: 'Home and property', location: '', notes: '' }],
    assetTotal: 1, assetsByCategory: { 'Home and property': { count: 1 } },
    assetsAggregateBasis: 'Asset counts are a different aggregate from document counts. Counts only — no values recorded here.',
    executors: [{ id: 'e1', name: 'TEST Person', role: 'executor', status: 'confirmed', contactMasked: 't•••@example.test', hasContact: true }],
    executorCounts: { total: 1, confirmed: 1, needsCheck: 0 },
    beneficiaries: [], beneficiaryTotal: 0,
    wishes: { versions: [{ version: 2, title: 'My wishes', status: 'recorded', recordedAt: 3 }], latestVersion: 2, legacyVersions: [], stampBasis: 'A new version is stamped only when you record it.' },
    review: { date: null, calendarEventId: null, reminderStatus: 'none' },
    timeline: [{ id: 't1', kind: 'document', label: 'TEST will copy added to your box', time: 1 }],
    sealedEnvelopeSummary: null,
    ...over,
  };
}
function setup(ov = overview()) {
  lensRun.mockImplementation((...args: any[]) => {
    const name = typeof args[0] === 'string' ? args[1] : args[0]?.action;
    if (name === 'box_overview') return Promise.resolve({ data: { ok: true, result: ov } });
    if (name === 'list_notices') return Promise.resolve({ data: { ok: true, result: { notices: [], unreadCount: 0 } } });
    if (name === 'intestacy-states-list') return Promise.resolve({ data: { ok: true, result: { statesCovered: [] } } });
    if (name === 'box_add_document') return Promise.resolve({ data: { ok: true, result: { document: {}, overview: ov } } });
    return Promise.resolve({ data: { ok: true, result: {} } });
  });
}
beforeEach(() => lensRun.mockReset());

describe('Estate Box', () => {
  it('renders five rooms, four lanes, missing separate, honesty note, no values', async () => {
    setup();
    const { findByText, getByText, getByRole, queryByText } = render(<InheritancePage />);
    expect(await findByText('TEST will copy')).toBeTruthy();
    for (const r of ['Estate', 'Wishes', 'Executors', 'Assets', 'Timeline']) expect(getByRole('button', { name: r })).toBeTruthy();
    for (const l of ['Gathered', 'Needs a check', 'Signed and recorded', 'Stored safely']) expect(getByText(l)).toBeTruthy();
    expect(getByText(/Missing: executor contact sheet/)).toBeTruthy();
    expect(getByText(/not counted in lane totals/)).toBeTruthy();
    expect(queryByText(/aggregate here|A different aggregate|never counted in lanes|Paid heir slots/)).toBeNull();
    expect(getByText(/This is not legal advice\. Nothing moves or is paid here/)).toBeTruthy();
    expect(getByText(/Version 2 — recorded/)).toBeTruthy();
    expect(queryByText(/\$|CC\b|payout|buy|sell/i)).toBeNull();
    // Executor name not in rail aggregate (only in Executors room).
    expect(queryByText('TEST Person')).toBeNull();
  });

  it('wishes room stamps only recorded version and keeps body out until opened', async () => {
    setup();
    const { findByText, getByRole, getAllByText, queryByText } = render(<InheritancePage />);
    await findByText('TEST will copy');
    fireEvent.click(getByRole('button', { name: 'Wishes' }));
    expect((await findByText('Record wishes'))).toBeTruthy();
    expect(getAllByText(/A new version is stamped only when you record it/).length).toBeGreaterThan(0);
    expect(queryByText(/private wishes body/)).toBeNull();
  });

  it('add document posts to box_add_document and shows confirmation', async () => {
    setup();
    const { findByText, getAllByText, getByLabelText } = render(<InheritancePage />);
    await findByText('TEST will copy');
    fireEvent.click(getAllByText('+ Add document')[0]);
    fireEvent.change(getByLabelText('Document name'), { target: { value: 'TEST title' } });
    fireEvent.click(getAllByText('Add to box')[0]);
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({
      domain: 'inheritance', action: 'box_add_document', inlineError: true,
      input: expect.objectContaining({ name: 'TEST title' }),
    })));
    expect(await findByText(/Document added to your box/)).toBeTruthy();
  });

  it('one sole Add document and a contextual next step (Figma refine pin)', async () => {
    setup();
    const { findByText, getAllByText, getByText, getByLabelText } = render(<InheritancePage />);
    await findByText('TEST will copy');
    expect(getAllByText('+ Add document')).toHaveLength(1);
    fireEvent.click(getByText('Do this next'));
    expect((getByLabelText('Document name') as HTMLInputElement).value).toBe('executor contact sheet');
  });

  it('empty box is honest', async () => {
    setup(overview({
      documents: [], documentTotal: 0, laneCounts: { gathered: 0, needs_check: 0, signed: 0, stored: 0 },
      missing: [], assets: [], assetTotal: 0, assetsByCategory: {}, executors: [],
      executorCounts: { total: 0, confirmed: 0, needsCheck: 0 },
      wishes: { versions: [], latestVersion: null, legacyVersions: [], stampBasis: 'A new version is stamped only when you record it.' },
      timeline: [],
    }));
    const { findByText, getAllByText } = render(<InheritancePage />);
    expect(await findByText(/No version recorded yet/)).toBeTruthy();
    expect(getAllByText(/Nothing in this lane yet/).length).toBe(4);
  });
});

describe('Estate Box — AUDIT-1 toast seam', () => {
  it('P2 refusal shows human message inline, raw code never rendered, shell toast suppressed via inlineError', async () => {
    const ov = overview();
    lensRun.mockImplementation((...args: any[]) => {
      const name = typeof args[0] === 'string' ? args[1] : args[0]?.action;
      if (name === 'box_overview') return Promise.resolve({ data: { ok: true, result: ov } });
      if (name === 'list_notices') return Promise.resolve({ data: { ok: true, result: { notices: [], unreadCount: 0 } } });
      if (name === 'intestacy-states-list') return Promise.resolve({ data: { ok: true, result: { statesCovered: [] } } });
      if (name === 'box_move_document') return Promise.resolve({ data: { ok: false, error: 'missing_record_detail', message: 'To mark signed and recorded, add the date you recorded it signed. Concord does not verify signatures.' } });
      return Promise.resolve({ data: { ok: true, result: {} } });
    });
    const { findByText, getByRole, getByLabelText, queryByText } = render(<InheritancePage />);
    await findByText('TEST will copy');
    fireEvent.click(getByRole('button', { name: /TEST will copy/ }));
    fireEvent.change(getByLabelText('Move to lane'), { target: { value: 'signed' } });
    fireEvent.click(getByRole('button', { name: 'Move document' }));
    expect(await findByText(/add the date you recorded it signed/)).toBeTruthy();
    expect(queryByText(/missing record detail|missing_record_detail/)).toBeNull();
    // Every lens call opts into inline errors so the shell interceptor
    // does not also toast the raw refusal code.
    for (const call of lensRun.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ domain: 'inheritance', inlineError: true }));
    }
  });
});

describe('Estate Box — removing a record asks first', () => {
  it('asks on the page, Keep leaves the record, Remove record calls the server once', async () => {
    const ov = overview();
    const confirmSpy = vi.spyOn(window, 'confirm');
    lensRun.mockImplementation((spec: any) => {
      const name = spec?.action;
      if (name === 'box_overview') return Promise.resolve({ data: { ok: true, result: ov } });
      if (name === 'list_notices') return Promise.resolve({ data: { ok: true, result: { notices: [], unreadCount: 0 } } });
      if (name === 'intestacy-states-list') return Promise.resolve({ data: { ok: true, result: { statesCovered: [] } } });
      return Promise.resolve({ data: { ok: true, result: {} } });
    });
    const { findByText, getByRole, findByRole, queryByRole } = render(<InheritancePage />);
    await findByText('TEST will copy');
    fireEvent.click(getByRole('button', { name: /TEST will copy/ }));
    fireEvent.click(getByRole('button', { name: 'Remove record' }));
    const ask = await findByRole('alertdialog', { name: /Remove TEST will copy from your box record\?/ });
    expect(ask).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Keep' }));
    expect(queryByRole('alertdialog')).toBeNull();
    expect(lensRun.mock.calls.some((c) => c[0]?.action === 'box_remove_document')).toBe(false);
    fireEvent.click(getByRole('button', { name: 'Remove record' }));
    await findByRole('alertdialog');
    fireEvent.click(getByRole('button', { name: 'Remove record' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ action: 'box_remove_document', input: { documentId: 'd1' } })));
    expect(lensRun.mock.calls.filter((c) => c[0]?.action === 'box_remove_document')).toHaveLength(1);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
