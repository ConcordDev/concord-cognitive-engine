// The ConKay Workshop shows a model on its table. Kay's reply then carries a compact card that
// puts the model back on the table, not a second, smaller 3D viewer squeezed into the chat column.

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="inline-viewer" /> }));
vi.mock('@/store/media', () => ({ useMediaStore: { getState: () => ({ play: vi.fn() }) } }));

import { ChatArtifacts } from '@/components/chat/ChatArtifacts';

const mesh = {
  kind: 'mesh', title: 'Shelf', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2],
  bbox_mm: { length: 900, height: 1800, width: 300 },
};

describe('ChatArtifacts mesh in the Workshop', () => {
  it('shows a compact card that puts the model on the table', () => {
    const onShowMesh = vi.fn();
    render(<ChatArtifacts artifacts={[mesh]} onShowMesh={onShowMesh} />);
    expect(screen.queryByTestId('inline-viewer')).toBeNull();
    expect(screen.getByTestId('mesh-table-card').textContent).toContain('900 × 1800 × 300 mm');
    fireEvent.click(screen.getByTestId('mesh-show-on-table'));
    expect(onShowMesh).toHaveBeenCalledWith(mesh);
  });

  it('keeps the inline viewer in ordinary chat', () => {
    render(<ChatArtifacts artifacts={[mesh]} />);
    expect(screen.getByTestId('inline-viewer')).toBeTruthy();
    expect(screen.queryByTestId('mesh-table-card')).toBeNull();
  });
});
