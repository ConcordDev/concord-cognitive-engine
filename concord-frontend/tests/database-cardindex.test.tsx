/**
 * Database — The Card Index page contract: rooms once, connections by
 * name only (no host/username/credential fields), read-only state in
 * words, advice checks existing indexes, no invented shop_db figures.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

const board = {
  viewer: { signedIn: true },
  counts: { connections: 1, datasets: 1, rows: 2, schemas: 0, schemaTables: 0, relations: 0, indexes: 1, history: 1 },
  connections: [{
    id: 'conn1', name: 'Shop TEST', engine: 'postgresql', readOnly: true, hasPassword: true,
    datasetCount: 1, rowTotal: 2, createdAt: '2026-12-24T00:00:00Z', lastUsedAt: null,
    datasets: [{ id: 'ds1', name: 'orders', rowCount: 2, sizeBytes: 42,
      columns: [{ name: 'id', type: 'integer', pk: true }, { name: 'status', type: 'text' }] }],
    relations: [],
    indexes: [{ id: 'ix1', name: 'idx_orders_status', dataset: 'orders', columns: ['status'], type: 'btree', unique: false, sizeBytes: 15, rowCount: 2, createdAt: '2026-12-24T00:00:00Z' }],
  }],
  schemas: [],
  history: [{ id: 'h1', connectionId: 'conn1', connectionName: 'Shop TEST',
    sql: "SELECT id FROM orders WHERE status = 'open'", durationMs: 3, rowCount: 1, success: true, error: null, at: '2026-12-24T00:00:00Z' }],
  advice: [{ connectionId: 'conn1', connectionName: 'Shop TEST', dataset: 'orders', column: 'status',
    reason: 'filtered in a WHERE clause in your history', existing: true,
    note: 'idx_orders_status already exists — no new index advised.' }],
  monitoring: { total: 1, success: 1, failed: 0, avgDurationMs: 3, slow: [], byDay: [{ date: '2026-12-24', count: 1, failed: 0 }], lastRunAt: '2026-12-24T00:00:00Z' },
};

const lensRun = vi.fn(async (spec: { action: string }) => {
  if (spec.action === 'cardindex-board') return { data: { ok: true, result: board } };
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

describe('Database Card Index', () => {
  beforeEach(() => { lensRun.mockClear(); });

  it('rooms once, connection by name only, read-only in words, no inventions', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText('Shop TEST');
    for (const room of ['Query', 'Tables', 'Schema map', 'Indexes', 'Monitoring', 'History']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    const text = document.body.textContent || '';
    expect(text).toContain('Read-only — data writes and destructive changes are refused');
    expect(text).toContain('password stored encrypted');
    expect(text).toContain('Credentials are stored encrypted and never shown here');
    expect(text).not.toMatch(/shop_db|PostgreSQL 15\.4|us-east|1,284|All systems normal|v0\.9\.4/);
    expect(text).not.toMatch(/secret-host|secretuser/);
  });

  it('the starting query reads the chosen connection\'s first table', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText('Shop TEST');
    await waitFor(() => expect((screen.getByLabelText('SQL query') as HTMLTextAreaElement).value).toBe('SELECT * FROM orders LIMIT 5'));
  });

  it('advice says already indexed instead of recommending a duplicate', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText('Shop TEST');
    fireEvent.click(screen.getByRole('button', { name: 'Indexes' }));
    await waitFor(() => expect(document.body.textContent).toContain('Already indexed'));
    expect(document.body.textContent).toContain('idx_orders_status already exists');
    expect(screen.queryByRole('button', { name: /Create idx_orders_status/ })).toBeNull();
  });

  it('monitoring derives from slips and claims no live monitor', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText('Shop TEST');
    fireEvent.click(screen.getByRole('button', { name: 'Monitoring' }));
    await waitFor(() => expect(document.body.textContent).toContain('succeeded + failed = 1 of 1 slips'));
    expect(document.body.textContent).toContain('not a live server monitor');
  });
});

describe('Card Index deletes ask first', () => {
  beforeEach(() => { lensRun.mockClear(); });
  it('deleting a connection asks on the page; Keep cancels; the second press deletes', async () => {
    render(<DatabaseLensPage />);
    await screen.findByText('Shop TEST');
    const deletes = () => lensRun.mock.calls.filter(([s]) => s.action === 'connection-delete').length;
    fireEvent.click(screen.getByRole('button', { name: 'Delete connection Shop TEST' }));
    expect(deletes()).toBe(0);
    const ask = screen.getByRole('alertdialog', { name: 'Delete connection Shop TEST?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete connection Shop TEST' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deletes()).toBe(1));
  });
});
