/**
 * ConflictsPanel — the sixth room's conflicts home (Chambers).
 *
 * Pins that the panel calls the real macros with the real input shapes:
 *   - legal.conflict-search { name } — searches contacts + matters.
 *   - legal.conflictCheck { client, parties, checkAgainst } — the same
 *     shape LegalActionPanel's conflict action uses (the handler also
 *     searches the workspace and names its scope).
 * And that errors surface instead of rendering an empty "clear".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@testing-library/react';
import React from 'react';

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, { get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]) });
});

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { ConflictsPanel } from '@/components/legal/chambers/ConflictsPanel';

function ok<T>(result: T) {
  return Promise.resolve({ data: { ok: true, result, error: null } });
}

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((domain: string, action: string) => {
    if (action === 'conflict-search') {
      return ok({ query: 'acme', hits: 1, matches: [{ kind: 'contact', contact: { name: 'Acme Corp', organization: 'Acme', email: 'a@acme.example' } }], hasConflict: true });
    }
    if (action === 'conflictCheck') {
      return ok({ hasConflict: true, conflicts: [{ name: 'Acme Corp', conflictType: 'workspace_contact', detail: 'contact c_1 · in MAT-001' }], scope: 'workspace', checkedAt: '2026-12-11T06:00:00.000Z' });
    }
    return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${domain}.${action}` } });
  });
});

describe('ConflictsPanel', () => {
  it('searches a name through legal.conflict-search and lists the match', async () => {
    render(<ConflictsPanel />);
    fireEvent.change(screen.getByLabelText('Name to search for conflicts'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByText('Search'));
    await waitFor(() => expect(screen.getByTestId('chambers-conflict-search-result')).toBeTruthy());
    expect(lensRunMock).toHaveBeenCalledWith('legal', 'conflict-search', { name: 'Acme' });
    expect(screen.getByText(/Acme Corp/)).toBeTruthy();
  });

  it('refuses to search with an empty name instead of calling the macro', async () => {
    render(<ConflictsPanel />);
    fireEvent.click(screen.getByText('Search'));
    expect(screen.getByRole('alert').textContent).toMatch(/Enter a name/);
    expect(lensRunMock).not.toHaveBeenCalled();
  });

  it('runs legal.conflictCheck with the LegalActionPanel input shape and reports CONFLICT', async () => {
    render(<ConflictsPanel />);
    fireEvent.change(screen.getByLabelText('Client party A'), { target: { value: 'Beta LLC' } });
    fireEvent.change(screen.getByLabelText('Party to screen'), { target: { value: 'Acme Corp' } });
    fireEvent.click(screen.getByText('Check'));
    await waitFor(() => expect(screen.getByTestId('chambers-conflict-check-result')).toBeTruthy());
    expect(lensRunMock).toHaveBeenCalledWith('legal', 'conflictCheck', {
      client: 'Beta LLC',
      parties: ['Beta LLC'],
      checkAgainst: ['Acme Corp'],
    });
    expect(screen.getByText(/CONFLICT detected/)).toBeTruthy();
    expect(screen.getByText(/Scope: workspace/)).toBeTruthy();
  });

  it('surfaces a macro error instead of rendering clear', async () => {
    lensRunMock.mockImplementationOnce(() => Promise.resolve({ data: { ok: false, result: null, error: 'STATE unavailable' } }));
    render(<ConflictsPanel />);
    fireEvent.change(screen.getByLabelText('Name to search for conflicts'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByText('Search'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/STATE unavailable/));
  });
});
