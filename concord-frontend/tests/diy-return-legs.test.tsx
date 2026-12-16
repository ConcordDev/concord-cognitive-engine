/**
 * DIY return legs (R4 re-walk):
 *  - F-cycle-1: tab glyphs never moved after creating a project —
 *    tabs now carry live count pills.
 *  - F-cycle-2: Projects and Workshop kept separate project stores;
 *    each list now bridges the other's projects.
 *  - F-cycle-3: Materials Total Cost read $0 over a $30 material —
 *    the aggregate now counts quantity × unit price.
 *  - F-cycle-4: the four-stat row rendered twice in dashboard mode.
 *  - F-cycle-5: deletes fired unconfirmed — now two-step confirms.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensDataMock = vi.fn();
const removeMock = vi.fn();
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (...args: unknown[]) => lensDataMock(...args),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const lensRunMock = vi.fn();
const apiGetMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  api: { get: (...args: unknown[]) => apiGetMock(...args) },
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
}));

import { DiyLibraryPanel, diyItemCost } from '@/components/diy/DiyLibraryPanel';
import { ProjectWorkshop } from '@/components/diy/ProjectWorkshop';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { diyTabsWithCounts } from '@/components/diy/diy-shared';

function lensDataResult(items: unknown[]) {
  return {
    items, isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: removeMock,
  };
}

const MATERIAL = {
  id: 'mat_1', title: 'Pine board',
  data: {
    name: 'Pine board', type: 'Material', status: 'available', description: '', notes: '',
    quantity: 3, unit: 'boards', unitPrice: 10,
  },
  meta: { tags: [], status: 'available', visibility: 'private' },
  createdAt: '', updatedAt: '', version: 1,
};
const PROJECT_ITEM = {
  id: 'proj_1', title: 'Notebook Chair',
  data: {
    name: 'Notebook Chair', type: 'Project', status: 'idea', description: '', notes: '',
    category: 'Woodworking', difficulty: 'Beginner', cost: 40,
  },
  meta: { tags: [], status: 'idea', visibility: 'private' },
  createdAt: '', updatedAt: '', version: 1,
};

function macroOk(result: unknown) {
  return { data: { ok: true, result: { ok: true, result } } };
}

beforeEach(() => {
  lensDataMock.mockReset();
  removeMock.mockReset();
  lensRunMock.mockReset();
  apiGetMock.mockReset();
  lensDataMock.mockImplementation((_domain: string, type: string) =>
    lensDataResult(type === 'Material' ? [MATERIAL] : type === 'Project' ? [PROJECT_ITEM] : []),
  );
  lensRunMock.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'project-list') return macroOk({ projects: [], count: 0 });
    if (action === 'project-facets') return macroOk({ total: 0, byDifficulty: {}, byCategory: {}, byStatus: {}, costBands: {}, timeBands: {} });
    if (action === 'project-browse-published') return macroOk({ catalog: [] });
    return macroOk({});
  });
  apiGetMock.mockResolvedValue({ data: { artifacts: [] } });
});

describe('DIY F-cycle-3 — Total Cost counts materials', () => {
  it('diyItemCost prices a material at quantity × unit price', () => {
    expect(diyItemCost(MATERIAL.data as never)).toBe(30);
    expect(diyItemCost(PROJECT_ITEM.data as never)).toBe(40);
  });

  it('Materials Total Cost reads $30 over one $30 material', () => {
    render(<DiyLibraryPanel mode="materials" />);
    expect(screen.getByText('$30')).toBeTruthy();
    expect(screen.queryByText('$0')).toBeNull();
  });
});

describe('DIY F-cycle-4 — the stat row renders once', () => {
  it('dashboard mode shows Total Items exactly once', () => {
    render(<DiyLibraryPanel mode="dashboard" />);
    expect(screen.getAllByText('Total Items')).toHaveLength(1);
  });
});

describe('DIY F-cycle-5 — library delete confirms first', () => {
  it('first click arms, confirm fires remove', async () => {
    render(<DiyLibraryPanel mode="projects" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Notebook Chair' }));
    expect(removeMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete Notebook Chair' }));
    expect(removeMock).toHaveBeenCalledWith('proj_1');
  });
});

describe('DIY F-cycle-2 — Projects/Workshop bridge', () => {
  it('a workshop build appears in Projects as a Workshop row', async () => {
    lensRunMock.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'project-list') {
        return macroOk({
          projects: [{
            id: 'wp_1', name: 'Bench Build', category: 'Woodworking', difficulty: 'intermediate',
            description: '', estimatedHours: 5, status: 'in_progress', createdAt: '',
          }],
          count: 1,
        });
      }
      return macroOk({});
    });
    render(<DiyLibraryPanel mode="projects" />);
    expect(await screen.findByText('Bench Build')).toBeTruthy();
    expect(screen.getByText('Workshop')).toBeTruthy();
  });

  it('a notebook project appears in My Builds and can be brought into the workshop', async () => {
    apiGetMock.mockResolvedValue({
      data: {
        artifacts: [{
          id: 'proj_1', title: 'Notebook Chair', createdAt: '',
          data: { name: 'Notebook Chair', category: 'Woodworking', difficulty: 'Beginner', description: 'A chair', estimatedHours: 8 },
        }],
      },
    });
    lensRunMock.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'project-list') return macroOk({ projects: [], count: 0 });
      if (action === 'project-facets') return macroOk({ total: 0, byDifficulty: {}, byCategory: {}, byStatus: {}, costBands: {}, timeBands: {} });
      if (action === 'project-browse-published') return macroOk({ catalog: [] });
      if (action === 'project-create') return macroOk({ project: { id: 'wp_9' } });
      if (action === 'project-get') {
        return macroOk({
          project: {
            id: 'wp_9', name: 'Notebook Chair', category: 'Woodworking', difficulty: 'beginner',
            description: 'A chair', estimatedHours: 8, tags: [], steps: [], bom: [], cutList: null,
            status: 'planning', forkedFrom: null, createdAt: '', stepCount: 0, completeSteps: 0,
            progressPct: 0, bomLineCount: 0, bomOwnedCount: 0, materialsCost: 0, toBuyCost: 0,
          },
        });
      }
      return macroOk({});
    });
    render(<ProjectWorkshop />);
    fireEvent.click(await screen.findByText('Notebook Chair'));
    fireEvent.click(await screen.findByRole('button', { name: 'Bring into workshop' }));
    await waitFor(() => {
      const createCall = lensRunMock.mock.calls.find((c) => c[1] === 'project-create');
      expect(createCall).toBeTruthy();
      expect(createCall?.[2]).toMatchObject({ name: 'Notebook Chair' });
    });
  });
});

describe('DIY F-cycle-1 — tab counts move with the notebook', () => {
  it('diyTabsWithCounts carries the live count onto the tab', () => {
    const tabs = diyTabsWithCounts({ projects: 3, workshop: 1 });
    expect(tabs.find((t) => t.id === 'projects')?.badge).toBe(3);
    expect(tabs.find((t) => t.id === 'workshop')?.badge).toBe(1);
  });

  it('the frame renders the count pill on the tab', () => {
    render(
      <NorthStarFrame
        lensId="diy"
        crumb="DIY"
        tabs={[{ id: 'projects', label: 'Projects', keys: '1', badge: 3 }]}
        activeTab="projects"
        onTab={() => {}}
      >
        <div />
      </NorthStarFrame>,
    );
    expect(screen.getByTestId('tab-badge-projects').textContent).toBe('3');
  });
});
