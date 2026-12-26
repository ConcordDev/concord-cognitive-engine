/** The Graph page stays up and says so when the sky's answer has no stars in it. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), apiHelpers: { graph: { search: vi.fn() } } }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/dtu/DTUDetailView', () => ({ DTUDetailView: () => null }));
vi.mock('@/components/graph/MindMapBuilder', () => ({ MindMapBuilder: () => null }));
vi.mock('@/components/graph/GraphParityPanel', () => ({ GraphParityPanel: () => null }));
vi.mock('@/components/graph/sky/SkyChart', () => ({ SkyChart: ({ stars }: { stars: unknown[] }) => <p>{stars.length} star drawn</p> }));

import Observatory from '@/components/graph/sky/Observatory';

afterEach(cleanup);

it('says the sky did not load instead of crashing', async () => {
  lensRun.mockResolvedValue({ data: { ok: true } });
  render(<Observatory />);
  expect(await screen.findByText(/The sky did not load/)).toBeTruthy();
});

it('draws a sky that has stars but no lines', async () => {
  const star = { id: 'a', title: 'Vega', shelf: 'specs', spectral: 'B', colour: '#9db4ff', magnitude: 1, links: 0, citations: 0, constellation: null, x: 0.5, y: 0.5 };
  lensRun.mockImplementation(async (_d: string, action: string) => ({ data: action === 'sky' ? { ok: true, visibleTotal: 1, shown: 1, stars: [star] } : { ok: true } }));
  render(<Observatory />);
  expect(await screen.findByText('1 star drawn')).toBeTruthy();
});
