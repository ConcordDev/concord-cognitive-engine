/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-ingest-005 — "subview tablist has no arrow nav; palette Esc
 * drops focus to the page root". B6's live walk (2026-11-29,
 * builder06; evidence-ingest4) split it: the palette leg HOLDS
 * (after Ctrl+K + Esc, focus stood on the Search trigger, as it
 * should), but the Pipeline sub-tab strip did not rove — focus
 * stayed on 'Schedules' through ArrowRight. The strip now follows
 * the fleet tablist contract (lib/a11y/roving-tabs, the
 * answers-005 form): one Tab stop (the active tab), arrows move
 * focus and open the tab they land on. On the pristine panel
 * every button is a Tab stop and ArrowRight changes nothing.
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

describe('FIX-ingest-005 — the Pipeline sub-tab strip roves', () => {
  it('keeps one Tab stop on the strip: the active tab is 0, the rest -1', async () => {
    render(<PipelinePanel />);
    const connectors = await screen.findByRole('button', { name: /Connectors/ });
    expect(connectors.tabIndex).toBe(0);
    expect(screen.getByRole('button', { name: /Schedules/ }).tabIndex).toBe(-1);
    expect(screen.getByRole('button', { name: /Transforms/ }).tabIndex).toBe(-1);
  });

  it('ArrowRight moves focus to the next tab and opens it', async () => {
    render(<PipelinePanel />);
    const connectors = await screen.findByRole('button', { name: /Connectors/ });
    connectors.focus();
    fireEvent.keyDown(connectors, { key: 'ArrowRight' });
    const schedules = screen.getByRole('button', { name: /Schedules/ });
    expect(document.activeElement).toBe(schedules);
    // the Schedules tab opened: its form's heading is on the page
    expect(screen.getByText('New Sync Schedule')).toBeTruthy();
    expect(schedules.tabIndex).toBe(0);
  });

  it('ArrowLeft from the first tab wraps to the last', async () => {
    render(<PipelinePanel />);
    const connectors = await screen.findByRole('button', { name: /Connectors/ });
    connectors.focus();
    fireEvent.keyDown(connectors, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Webhook/ }));
  });
});
