// FIX-engineering-002 pin: a node delete after loading a stored model
// must reach engineering.model-save — including when the page goes away
// inside the save debounce window. The pre-fix provider discarded a
// pending debounced save on unmount, so a fast delete → reload
// resurrected the node (the unmount test below fails on the pre-fix
// provider and passes on the fix). The lone-delete test pins the
// behavior the signature-based skip guarantees by construction: the
// pre-fix boolean skip flag's consumer depended on effect-flush timing
// across the load's second await, and could be consumed by the first
// real edit instead of the load echo (not reproducible in jsdom — the
// echo's pass is not flushed separately there — so that test passes on
// both versions and stands as the behavior spec).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { action: string; input: Record<string, unknown> };
const calls: Call[] = [];
let stored: unknown = null;

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn((_domain: string, action: string, input: Record<string, unknown>) => {
    calls.push({ action, input });
    if (action === 'model-get') {
      return Promise.resolve({ data: { ok: true, result: { model: stored, updatedAt: stored ? '2026-10-05T19:00:00Z' : null } } });
    }
    if (action === 'model-save') {
      stored = input.model;
      return Promise.resolve({ data: { ok: true, result: { updatedAt: 'now' } } });
    }
    if (action === 'workspace-get') {
      // Delayed on purpose: the provider awaits this AFTER setting the
      // loaded model, and a real network round-trip lets React flush
      // the load echo's effect pass before `modelLoaded` flips — the
      // exact timing under which the pre-fix skip flag survived the
      // echo and was instead consumed by the user's first real edit.
      return new Promise((resolve) => setTimeout(
        () => resolve({ data: { ok: true, result: { state: null } } }),
        50,
      ));
    }
    return Promise.resolve({ data: { ok: true, result: { materials: [], categories: [], loadCases: [] } } });
  }),
}));

import { EngineeringFeaProvider } from '@/components/engineering/EngineeringFeaProvider';
import { ModelPanel } from '@/components/engineering/ModelPanel';

// N3 is deliberately unreferenced (no member, load or support), so its
// delete is a clean removal — the exact shape the ticket walks.
const savedModel = {
  nodes: [
    { id: 'N1', x: 0, y: 0, z: 0 },
    { id: 'N2', x: 10, y: 0, z: 0 },
    { id: 'N3', x: 20, y: 0, z: 0 },
  ],
  members: [
    { id: 'M1', nodeI: 'N1', nodeJ: 'N2', area: 8.25, momentI: 82.8, elasticModulus: 29e6, allowableStress: 21600, material: 'A36 Steel' },
  ],
  supports: [{ nodeId: 'N1', type: 'fixed', fixedDOF: ['x', 'y', 'z', 'rx', 'ry', 'rz'] }],
  loads: [{ nodeId: 'N2', Fy: -1000 }],
};

function mount() {
  return render(
    <EngineeringFeaProvider>
      <ModelPanel />
    </EngineeringFeaProvider>,
  );
}

async function loadAndDeleteN3() {
  stored = structuredClone(savedModel);
  const utils = mount();
  await waitFor(() => expect(screen.getByTestId('model-save-state').textContent).toBe('Saved to your account'));
  // Let the load effect finish entirely (workspace-get resolves at
  // 50 ms; `modelLoaded` flips in its finally) before touching the model.
  await new Promise((r) => setTimeout(r, 150));
  fireEvent.click(screen.getByRole('button', { name: 'Delete N3' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete N3' }));
  return utils;
}

const saves = () => calls.filter((c) => c.action === 'model-save');
const savedNodeIds = (c: Call) => (c.input.model as { nodes: { id: string }[] }).nodes.map((n) => n.id);

describe('FIX-engineering-002 — node delete persists', () => {
  beforeEach(() => {
    calls.length = 0;
    stored = null;
  });

  it('saves a lone delete made after loading a stored model', async () => {
    await loadAndDeleteN3();
    await waitFor(() => expect(saves()).toHaveLength(1), { timeout: 2000 });
    expect(savedNodeIds(saves()[0])).toEqual(['N1', 'N2']);
  });

  it('flushes the delete save when the page unmounts inside the debounce window', async () => {
    const utils = await loadAndDeleteN3();
    utils.unmount();
    expect(saves()).toHaveLength(1);
    expect(savedNodeIds(saves()[0])).toEqual(['N1', 'N2']);
  });
});
