// GRAPH-008-RENAME pin: a child node carries a Rename control; saving the
// new name rides graph.node-update's label leg.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { MindMapBuilder } from '@/components/graph/MindMapBuilder';

const MAP = {
  id: 'mp1', title: 'Probe Map',
  nodes: [
    { id: 'root', label: 'Probe Map', notes: '', central: true },
    { id: 'kid', label: 'Alpha Node', notes: '', central: false },
  ],
  edges: [{ id: 'e1', from: 'root', to: 'kid', label: '' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    switch (action) {
      case 'map-list': return { data: { ok: true, result: { maps: [{ id: 'mp1', title: 'Probe Map', nodeCount: 2, edgeCount: 1 }] } } };
      case 'graph-dashboard': return { data: { ok: true, result: { maps: 1, totalNodes: 2, totalEdges: 1 } } };
      case 'map-detail': return { data: { ok: true, result: { map: MAP } } };
      case 'map-metrics': return { data: { ok: true, result: { nodeCount: 2, edgeCount: 1, avgDegree: 1, mostConnected: null, isolatedNodes: 0 } } };
      case 'node-update': return { data: { ok: true, result: { node: { ...MAP.nodes[1], label: 'Renamed Node' } } } };
      default: return { data: { ok: true, result: {} } };
    }
  });
});

describe('node rename (GRAPH-008-RENAME)', () => {
  it('renames a child node through node-update', async () => {
    render(<MindMapBuilder />);
    fireEvent.click(await screen.findByText('Probe Map'));
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Alpha Node' }));
    const input = await screen.findByLabelText('Node name');
    fireEvent.change(input, { target: { value: 'Renamed Node' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('graph', 'node-update', { mapId: 'mp1', nodeId: 'kid', label: 'Renamed Node' }));
  });
});
