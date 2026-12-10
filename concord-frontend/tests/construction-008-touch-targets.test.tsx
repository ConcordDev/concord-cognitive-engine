// FIX-construction-008 pin — the shared StructuredArrayEditor's controls
// meet the ticket's 40px tap-target bar (Review 4 re-walk 2026-12-08,
// dossier 8477). The Workbench JSON toggle buttons measured 21px and the
// Add row bars 25px; both are fixed at the shared layer, so every lens
// using this editor (construction, atlas, collab, ...) gets the cure.
// The Export .dtu leg rides open PR #3109 (shared DTUExportButton to
// 44px) and is not built here. B8 cures to 44px — the platform standard,
// which clears the ticket's 40px bar.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';
import { StructuredArrayEditor } from '@/components/panel-polish/StructuredArrayEditor';

afterEach(() => cleanup());

type Row = { description: string; quantity: string };

const COLUMNS = [
  { key: 'description' as const, label: 'Description', type: 'text' as const },
  { key: 'quantity' as const, label: 'Qty', type: 'text' as const },
];

function renderEditor(onChange = vi.fn()) {
  render(
    <StructuredArrayEditor<Row>
      value={[{ description: 'Slab', quantity: '1' }]}
      onChange={onChange}
      template={{ description: '', quantity: '1' }}
      columns={COLUMNS}
      accent="amber"
      label="TAKEOFF LINE ITEMS"
    />,
  );
  return onChange;
}

describe('FIX-construction-008 — 44px tap targets', () => {
  it('JSON toggle button carries a 44px target', () => {
    renderEditor();
    const jsonBtn = screen.getByTitle('Edit as JSON');
    expect(jsonBtn.className).toContain('min-h-[44px]');
  });

  it('Add row button carries a 44px target', () => {
    renderEditor();
    const addBtn = screen.getByRole('button', { name: /Add row/ });
    expect(addBtn.className).toContain('min-h-[44px]');
  });

  it('guard: JSON toggle still switches modes and Add row still adds', () => {
    const onChange = renderEditor();
    // Add row first: switching to JSON mode unmounts the rows UI.
    fireEvent.click(screen.getByRole('button', { name: /Add row/ }));
    expect(onChange).toHaveBeenCalledWith([
      { description: 'Slab', quantity: '1' },
      { description: '', quantity: '1' },
    ]);
    fireEvent.click(screen.getByTitle('Edit as JSON'));
    expect(screen.getByTitle('Edit as rows')).toBeTruthy();
  });
});
