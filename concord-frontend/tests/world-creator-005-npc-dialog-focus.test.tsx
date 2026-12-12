/**
 * FIX-world-creator-005 — the Place NPC dialog left focus on BODY after
 * Escape and carried role="dialog" without aria-modal. The dialog is
 * NpcPlacementForm (DraftEditor.tsx): Escape called onCancel(), which
 * only cleared pendingNpc — it never returned focus to the opener (the
 * NPC tool button), so the dialog unmounted and focus landed on the
 * page root. The cure captures the opener on mount (same pattern as
 * LensDialog) and returns focus to it when the dialog unmounts, and
 * marks the dialog aria-modal="true".
 *
 * Pins (NpcPlacementForm, exported from DraftEditor.tsx):
 *   1. The dialog carries aria-modal="true".
 *   2. Opening the dialog moves focus to the Name field.
 *   3. Pressing Escape closes the dialog AND returns focus to the
 *      opener (not BODY).
 *   4. Closing via the Close button also returns focus to the opener.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React, { useState } from 'react';
import { NpcPlacementForm } from '@/components/world-creator/DraftEditor';

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        NPC tool
      </button>
      {open && (
        <NpcPlacementForm
          busy={false}
          archetype="villager"
          onCancel={() => setOpen(false)}
          onSubmit={vi.fn(async () => true)}
        />
      )}
    </div>
  );
}

describe('FIX-world-creator-005 Place NPC dialog focus', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('the dialog carries aria-modal="true"', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'NPC tool' }));
    const dialog = screen.getByRole('dialog', { name: 'Place NPC' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });

  it('opening the dialog moves focus to the Name field', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'NPC tool' }));
    expect(document.activeElement).toBe(screen.getByLabelText('NPC name'));
  });

  it('Escape closes the dialog and returns focus to the opener, not BODY', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'NPC tool' });
    opener.focus();
    expect(document.activeElement).toBe(opener);
    // Open the dialog the way the canvas click does: the form mounts
    // and takes focus. (Clicking the opener also opens it here.)
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByLabelText('NPC name'));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Place NPC' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Place NPC' })).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('the Close button also returns focus to the opener', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'NPC tool' });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByLabelText('NPC name'));
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByRole('dialog', { name: 'Place NPC' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
