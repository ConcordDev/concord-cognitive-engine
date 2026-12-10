/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-canvas-006 — work drawn but not explicitly kept was LOST on
 * reload (checker, live: 2 elements -> 0, repeated 1 -> 0) despite
 * the lens's "Boards save as you draw" tagline; the explicit Keep
 * path, which writes immediately, always worked. Mechanism: the
 * autosave debounces 2s and its effect cleanup cancels the timer on
 * unmount — a reload or board switch inside the window dropped the
 * pending save without a word. The cure tracks the pending save and
 * flushes it on pagehide and before a board switch, as a keepalive
 * PUT in the same shape as the normal save. On pristine main there
 * is no pending-save tracking and no flush, and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/whiteboard/WhiteboardStudio.tsx'),
  'utf8',
);

describe('FIX-canvas-006 — a pending autosave survives reload and board switch', () => {
  it('the autosave records its pending save and clears it when the save fires', () => {
    expect(src).toContain('pendingSaveRef.current = { id: selectedWbId, elements }');
    const timer = src.match(/autoSaveTimerRef\.current = setTimeout\(\(\) => \{[\s\S]{0,220}/)?.[0] ?? '';
    expect(timer).toContain('pendingSaveRef.current = null');
    expect(timer).toContain('saveMutation.mutate({ elements })');
  });

  it('a flush sends the pending save as a keepalive PUT in the save shape', () => {
    const flush = src.match(/const flushPendingSave = useCallback\(\(\) => \{[\s\S]{0,900}/)?.[0] ?? '';
    expect(flush).toContain("method: 'PUT'");
    expect(flush).toContain('keepalive: true');
    expect(flush).toContain('/api/whiteboard/${encodeURIComponent(pending.id)}');
    expect(flush).toContain('JSON.stringify({ elements: pending.elements })');
  });

  it('the flush is wired to pagehide and to board switches', () => {
    expect(src).toContain("window.addEventListener('pagehide', flushPendingSave)");
    expect(src).toContain('prevBoardIdRef.current !== selectedWbId) flushPendingSave()');
  });
});
