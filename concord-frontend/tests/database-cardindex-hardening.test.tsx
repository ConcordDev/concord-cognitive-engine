/**
 * Database Card Index hardening (lens 24): inlineError on every call,
 * raw error codes humanised inline, dirty-form guard, unsurfaced
 * actions named in the footer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';

const board = {
  viewer: { signedIn: true },
  counts: { connections: 0, datasets: 0, rows: 0, schemas: 0, schemaTables: 0, relations: 0, indexes: 0, history: 0 },
  connections: [], schemas: [], history: [], advice: [],
  monitoring: { total: 0, success: 0, failed: 0, avgDurationMs: null, slow: [], byDay: [], lastRunAt: null },
};

const lensRun = vi.fn(async (spec: { action: string }) => {
  if (spec.action === 'cardindex-board') return { data: { ok: true, result: board } };
  if (spec.action === 'connection-create') return { data: { ok: false, error: 'credential_store_unavailable' } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: { action: string }) => lensRun(spec) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children, subtitle }: { children: React.ReactNode; subtitle?: string }) => (
    <div><p>{subtitle}</p>{children}</div>
  ),
}));

import DatabaseLensPage from '@/app/lenses/database/page';

describe('Database Card Index hardening', () => {
  beforeEach(() => { lensRun.mockClear(); });

  it('every lens call carries inlineError and refusals humanise inline', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText(/No connections yet/);
    fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'Vault TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'File connection' }));
    await waitFor(() => expect(document.body.textContent).toContain('credential store is unavailable'));
    expect(document.body.textContent).not.toContain('credential_store_unavailable');
    for (const call of lensRun.mock.calls) {
      expect((call[0] as { inlineError?: boolean }).inlineError).toBe(true);
    }
  });

  it('dirty form text arms the beforeunload guard', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    render(<DatabaseLensPage />);
    await screen.findByText(/No connections yet/);
    fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'Unsaved TEST' } });
    await waitFor(() => expect(add.mock.calls.some(([type]) => type === 'beforeunload')).toBe(true));
    add.mockRestore();
  });

  it('the Designer room opens the schema designer and the query advice', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText(/No connections yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Designer' }));
    for (const tool of ['Schema designer', 'Schema and query advice']) {
      expect(await screen.findByRole('button', { name: new RegExp(tool) })).toBeTruthy();
    }
    const src = fs.readFileSync(path.join(process.cwd(), 'components/database/CardIndex.tsx'), 'utf8');
    expect(src).toContain('beforeunload');
    expect(src).not.toMatch(/CONCORD_DB_REMOTE_DIAL is not set.*message/);
  });
});
