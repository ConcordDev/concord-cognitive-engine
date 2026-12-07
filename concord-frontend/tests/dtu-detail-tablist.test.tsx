// FIX-dtus-002: arrow keys move between the DTU detail tabs.
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DTUDetailModal } from '@/components/dtu/DTUDetailModal';

const DTU = {
  id: 'dtu_1', tier: 'regular' as const, summary: 's', content: 'body text',
  timestamp: '2026-11-01T00:00:00Z', tags: [], metadata: {},
};

describe('DTU detail tablist', () => {
  it('ArrowRight moves from Content to Lineage and selects it', () => {
    render(<DTUDetailModal dtu={DTU} isOpen onClose={() => {}} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Content', 'Lineage', 'Metadata']);
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Lineage' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Lineage' }));
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Lineage' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true');
  });
});
