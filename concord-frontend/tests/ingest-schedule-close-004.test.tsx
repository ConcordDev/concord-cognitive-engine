/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-ingest-004 — "Esc doesn't close the inline New Sync Schedule
 * form and there's no Cancel" (expected: Esc or Cancel closes the
 * form). An earlier in-tree pass added Cancel and Escape as field
 * RESETS; B6's live walk (2026-11-29, builder06; evidence-ingest4/
 * ingest5) measured the residue: after Esc x2 the form still stood
 * (3 fields), and after Cancel it still stood. The form now has a
 * real lifecycle — Cancel and Escape reset AND close it, and a
 * 'New Sync Schedule' button reopens it; it starts open so the
 * tab's first paint is unchanged. On the pristine panel both close
 * cases fail: the form never leaves.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, macro: string) => {
    const result =
      macro === 'listConnectors' ? { connectors: [] }
      : macro === 'listConnections' ? { connections: [] }
      : macro === 'listSchedules' ? { schedules: [] }
      : macro === 'listSyncRuns' ? { runs: [], totalRecordsLoaded: 0, totalByteVolume: 0, totalFailures: 0 }
      : {};
    return { data: { ok: true, result } };
  }),
}));

import { PipelinePanel } from '@/components/ingest/PipelinePanel';

async function openSchedulesTab() {
  render(<PipelinePanel />);
  fireEvent.click(await screen.findByRole('button', { name: /Schedules/ }));
  expect(await screen.findByLabelText('Schedule connection')).toBeTruthy();
}

describe('FIX-ingest-004 — the New Sync Schedule form closes', () => {
  it('Escape (with focus inside the form) closes it and offers the reopen button', async () => {
    await openSchedulesTab();
    fireEvent.keyDown(screen.getByLabelText('Schedule cadence'), { key: 'Escape' });
    expect(screen.queryByLabelText('Schedule connection')).toBeNull();
    expect(screen.getByRole('button', { name: 'New Sync Schedule' })).toBeTruthy();
  });

  it('Cancel closes it; the reopen button brings it back', async () => {
    await openSchedulesTab();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Schedule connection')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New Sync Schedule' }));
    expect(await screen.findByLabelText('Schedule connection')).toBeTruthy();
  });
});
