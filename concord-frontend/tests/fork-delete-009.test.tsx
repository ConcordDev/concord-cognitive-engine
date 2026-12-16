/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-fork-009 (delete element) — B10's filed text names that the
 * Fork lens "offers no unfork/delete": a fork record, once listed,
 * could never be removed from the surface (the details panel carried
 * only Merge and Fork). The cure wires useLensData's remove into the
 * details panel as a Delete button with the fleet's arm/confirm
 * idiom — first click arms ('Confirm delete'), second click removes
 * the record and clears the selection; changing the selection disarms.
 * On pristine main there is no remove wiring and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'app/lenses/fork/page.tsx'),
  'utf8',
);

describe('FIX-fork-009 delete element — a listed fork can be removed from the surface', () => {
  it('the page holds the lens-data remove', () => {
    expect(src).toContain('create, update, remove } = useLensData<ForkData>');
  });

  it('the delete handler arms first, then removes and clears the selection', () => {
    const handler = src.match(/const handleDelete = useCallback\(async \(\) => \{[\s\S]{0,700}/)?.[0] ?? '';
    expect(handler).toContain('if (!confirmingDelete) { setConfirmingDelete(true); return; }');
    expect(handler).toContain('await remove(forkItem.id)');
    expect(handler).toContain('setSelectedFork(null)');
  });

  it('changing the selection disarms the confirm', () => {
    expect(src).toContain('useEffect(() => { setConfirmingDelete(false); }, [selectedFork]);');
  });

  it('the details panel renders the Delete button beside Merge and Fork', () => {
    expect(src).toContain("{confirmingDelete ? 'Confirm delete' : 'Delete'}");
    expect(src).toContain('aria-label={confirmingDelete ? \'Confirm delete fork\' : \'Delete fork\'}');
  });
});
