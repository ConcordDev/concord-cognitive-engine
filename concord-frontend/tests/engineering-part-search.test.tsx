// FIX-engineering-006: search saved parts by name.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@react-three/fiber', () => ({ Canvas: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@react-three/drei', () => ({ OrbitControls: () => null }));

import { GeometryEditor } from '@/components/engineering/GeometryEditor';

const PART = (id: string, name: string, kind: string) => ({
  id, name, kind, params: {}, material: null,
  geometry: { volume: 1, mass: 2, surfaceArea: 3, boundingBox: { x: 1, y: 1, z: 1 }, section: null },
  updatedAt: '2026-11-01',
});

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string) => ({
    data: { ok: true, result: action === 'listParts' ? { parts: [PART('p1', 'Bracket Alpha', 'box'), PART('p2', 'Shaft Beta', 'cylinder')] } : { volume: 1, mass: 2, surfaceArea: 3, boundingBox: { x: 1, y: 1, z: 1 }, section: null } },
  }));
});

describe('engineering part search', () => {
  it('narrows the saved parts list by name and says so when nothing matches', async () => {
    render(<GeometryEditor materials={[]} />);
    expect(await screen.findByText('Bracket Alpha')).toBeTruthy();
    expect(screen.getByText('Shaft Beta')).toBeTruthy();
    const search = screen.getByTestId('engineering-part-search');
    fireEvent.change(search, { target: { value: 'shaft' } });
    expect(screen.queryByText('Bracket Alpha')).toBeNull();
    expect(screen.getByText('Shaft Beta')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No saved parts match your search.')).toBeTruthy();
  });
});
