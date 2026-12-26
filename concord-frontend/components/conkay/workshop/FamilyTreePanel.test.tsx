/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { FamilyTreePanel, type FamilyTree } from './FamilyTreePanel';

// TEST fixtures: shapes copied from the server family-tree view; the panel
// must render what the server returned, including its redactions, unchanged.
const checks = { state: 'passed', label: 'passed the 3 checks we ran', passed: 3, failed: 0, total: 3 };
const baseTree: FamilyTree = {
  root: {
    private: false, buildId: 'bld_test', name: 'TEST wall shelf', owner: 'you', mine: true,
    shared: false, allowVersions: false, relation: 'this design', depth: 0, checks,
  },
  cameFrom: null,
  ancestors: [],
  ancestorsTruncated: false,
  ancestorsOmitted: 0,
  ancestorCap: 50,
  creditLine: [],
  privateAncestors: 0,
  deletedAncestors: 0,
  descendants: [],
  omittedDescendants: 0,
  omittedByDepth: 0,
  omittedByNodeCap: 0,
  descendantDepthCap: 6,
  descendantNodeCap: 120,
  mine: true,
  shared: false,
  allowVersions: false,
  canCopy: false,
  myCopyBuildId: null,
  myCopyDeleted: false,
  empty: true,
  note: 'Credit only — this tree never shows amounts.',
};

let tree: FamilyTree;
let sharedList: Array<Record<string, unknown>>;

beforeEach(() => {
  tree = structuredClone(baseTree);
  sharedList = [];
  lensRun.mockReset();
  lensRun.mockImplementation(async (_domain: string, action: string, input: Record<string, unknown>) => {
    if (action === 'family-tree') return { data: { ok: true, result: tree } };
    if (action === 'family-shared-list') return { data: { ok: true, result: { shared: sharedList, total: sharedList.length, truncated: false, nextOffset: null } } };
    if (action === 'family-share') {
      tree = { ...tree, shared: !!input.shared, allowVersions: !!input.allowVersions,
        root: { ...tree.root, shared: !!input.shared, allowVersions: !!input.allowVersions } };
      return { data: { ok: true, result: { note: 'Sharing updated.' } } };
    }
    if (action === 'family-shared-view') {
      return { data: { ok: true, result: {
        buildId: input.buildId, name: 'TEST view shelf', owner: 'TEST-maker-three',
        mine: false, shared: true, allowVersions: false, canCopy: false, checks,
        note: 'Shared for viewing: this is the design itself. The brief, answers and report text are not included, and versions are not allowed.',
        design: {
          parts: [
            { id: 'part-1', kind: 'Assembly', props: { frameModel: {
              loadCases: [{ id: 'case-1', udl: [{ member: 'member-1', w: [0, 0, '-24.3 lbf/ft'] }] }],
              factorOfSafety: { value: 2 } } } },
            { id: 'part-2', kind: 'Part', material: 'material-1',
              geometry: { shape: 'box', length: '3 ft', width: '10 in', height: '3/4 in' },
              props: { environment: 'outdoor-urban', designLifeYears: 25, fatigueCategory: 'C' } },
          ],
          materials: { 'material-1': { label: 'material-1', density: { value: '350 kg/m3' } } },
          loadCases: [{ id: 'case-1', loads: [{ target: 'part-2', pointLoad: '50 lbf' }] }],
          requirements: [{ id: 'requirement-1', max: { si: 20, dim: 'mass' } }],
        },
      } } };
    }
    if (action === 'family-copy') {
      return { data: { ok: true, result: { buildId: 'bld_my_version', name: 'My version', alreadyCopied: false, message: 'Your own version is saved in your work.', credits: [], creditSummary: { total: 1, recorded: 1, failed: 0, complete: true } } } };
    }
    return { data: { ok: false, error: 'unknown_action', message: `unknown ${action}` } };
  });
});
afterEach(() => cleanup());

const calls = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action);

describe('FamilyTreePanel', () => {
  it('private by default: honest empty tree, share then allow are separate presses', async () => {
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByText(/No line yet/)).toBeInTheDocument();
    expect(screen.getByText(/Private\. Nobody else can see it/)).toBeInTheDocument();
    expect(screen.getByTestId('family-allow-toggle')).toBeDisabled();
    fireEvent.click(screen.getByTestId('family-share-toggle'));
    await waitFor(() => expect(calls('family-share')).toHaveLength(1));
    expect(calls('family-share')[0][2]).toMatchObject({ buildId: 'bld_test', shared: true, allowVersions: false });
    await waitFor(() => expect(screen.getByTestId('family-allow-toggle')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('family-allow-toggle'));
    await waitFor(() => expect(calls('family-share')).toHaveLength(2));
    expect(calls('family-share')[1][2]).toMatchObject({ shared: true, allowVersions: true });
    expect(screen.getByText(/never shows amounts/)).toBeInTheDocument();
  });

  it('private parent renders only "a private design"; credit line names visible ancestors', async () => {
    tree = {
      ...structuredClone(baseTree),
      root: { ...baseTree.root, name: 'My version', sourceKind: 'manual_copy' },
      cameFrom: { sourceKind: 'manual_copy', overnightRunId: null, changes: null, parentPrivate: true },
      ancestors: [
        { private: true, label: 'a private design', relation: 'parent', depth: 1 },
        { private: false, buildId: 'bld_grand', name: 'TEST first shelf', owner: 'TEST-maker-one', mine: false, shared: true, allowVersions: true, relation: 'ancestor', depth: 2, checks },
      ],
      creditLine: [{ name: 'TEST first shelf', owner: 'TEST-maker-one', generation: 2 }],
      privateAncestors: 1,
      empty: false,
    };
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByTestId('family-private-node')).toHaveTextContent('a private design');
    expect(screen.getByTestId('family-credit-line')).toHaveTextContent('TEST first shelf');
    expect(screen.getByTestId('family-credit-line')).toHaveTextContent('1 private design in the line');
    expect(document.body.textContent).not.toMatch(/secret/i);
  });

  it('overnight derivation shows source, changes and passed checks from the server', async () => {
    tree = {
      ...structuredClone(baseTree),
      root: { ...baseTree.root, name: 'TEST wall shelf — overnight winner', sourceKind: 'overnight_winner' },
      cameFrom: {
        sourceKind: 'overnight_winner', overnightRunId: 'ovn_1', parentPrivate: false,
        changes: ['board height: 3/4 in → 8.2 mm'],
      },
      ancestors: [{
        private: false, buildId: 'bld_parent', name: 'TEST wall shelf', owner: 'you', mine: true,
        shared: false, allowVersions: false, relation: 'parent', depth: 1, checks,
        changes: ['board height: 3/4 in → 8.2 mm'],
      }],
      empty: false,
    };
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByText(/What the overnight run changed/)).toBeInTheDocument();
    expect(screen.getAllByText(/board height: 3\/4 in → 8.2 mm/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/passed the 3 checks we ran/).length).toBeGreaterThanOrEqual(2);
  });

  it('shared list: make my own version presses once, opens the copy; view-only has no copy button', async () => {
    const onOpenBuild = vi.fn();
    sharedList = [
      { buildId: 'bld_shared', name: 'TEST shared shelf', owner: 'TEST-maker-two', allowVersions: true, checks, myCopyBuildId: null },
      { buildId: 'bld_viewonly', name: 'TEST view shelf', owner: 'TEST-maker-three', allowVersions: false, checks, myCopyBuildId: null },
    ];
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    const copyBtn = await screen.findByTestId('family-copy-shared');
    expect(screen.getByText(/Shared for viewing — versions not allowed/)).toBeInTheDocument();
    fireEvent.click(copyBtn);
    fireEvent.click(copyBtn);
    await waitFor(() => expect(onOpenBuild).toHaveBeenCalledWith('bld_my_version'));
    expect(calls('family-copy')).toHaveLength(1);
    expect(calls('family-copy')[0][2]).toMatchObject({ buildId: 'bld_shared', another: false });
  });

  it('existing copy: open mine or make another, never a silent second copy', async () => {
    sharedList = [
      { buildId: 'bld_shared', name: 'TEST shared shelf', owner: 'TEST-maker-two', allowVersions: true, checks, myCopyBuildId: 'bld_mine' },
    ];
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={vi.fn()} />);
    expect(await screen.findByTestId('family-open-my-copy-shared')).toBeInTheDocument();
    expect(screen.queryByTestId('family-copy-shared')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('family-copy-another-shared'));
    await waitFor(() => expect(calls('family-copy')).toHaveLength(1));
    expect(calls('family-copy')[0][2]).toMatchObject({ buildId: 'bld_shared', another: true });
  });

  it('quiet shared list says nobody has shared yet', async () => {
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByText(/Nobody has shared a design yet/)).toBeInTheDocument();
  });
});

describe('FamilyTreePanel pass 2', () => {
  it('shared-list failure is an error state, never a false empty', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'family-tree') return { data: { ok: true, result: tree } };
      if (action === 'family-shared-list') return { data: { ok: false, error: 'boom', message: 'TEST list failed' } };
      return { data: { ok: false, message: 'unknown' } };
    });
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByTestId('family-shared-error')).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByText(/Nobody has shared a design yet/)).not.toBeInTheDocument();
    expect(screen.getByTestId('family-shared-retry')).toBeInTheDocument();
  });

  it('heading is accurate for view-only rows; truncation shown with pagination press', async () => {
    const page1 = Array.from({ length: 30 }, (_, i) => ({
      buildId: `bld_s${i}`, name: `TEST shared ${i}`, owner: 'TEST-maker-two',
      allowVersions: i % 2 === 0, checks, myCopyBuildId: null,
    }));
    const page2 = [{ buildId: 'bld_s30', name: 'TEST shared 30', owner: 'TEST-maker-two', allowVersions: false, checks, myCopyBuildId: null }];
    lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      if (action === 'family-tree') return { data: { ok: true, result: tree } };
      if (action === 'family-shared-list') {
        return input.offset === 30
          ? { data: { ok: true, result: { shared: page2, total: 31, truncated: false, nextOffset: null } } }
          : { data: { ok: true, result: { shared: page1, total: 31, truncated: true, nextOffset: 30 } } };
      }
      return { data: { ok: false, message: 'unknown' } };
    });
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findByText('Shared designs')).toBeInTheDocument();
    expect(screen.queryByText(/Shared designs you can build on/)).not.toBeInTheDocument();
    expect(screen.getByTestId('family-shared-count')).toHaveTextContent('Showing 30 of 31');
    fireEvent.click(screen.getByTestId('family-shared-more'));
    await waitFor(() => expect(screen.getByTestId('family-shared-count')).toHaveTextContent('Showing 31 of 31'));
    expect(screen.getByText('TEST shared 30')).toBeInTheDocument();
    expect(calls('family-shared-list').at(-1)?.[2]).toMatchObject({ limit: 30, offset: 30 });
  });

  it('root open-my-version survives revoke; deleted copy offers fresh press', async () => {
    tree = {
      ...structuredClone(baseTree), mine: false, shared: true, allowVersions: false,
      canCopy: false, myCopyBuildId: 'bld_mine', empty: false,
      root: { ...baseTree.root, mine: false, owner: 'TEST-maker-two', shared: true, allowVersions: false },
    };
    const onOpenBuild = vi.fn();
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    const open = await screen.findByTestId('family-open-my-copy');
    expect(screen.getByText(/stopped new versions; your existing version stays yours/)).toBeInTheDocument();
    fireEvent.click(open);
    expect(onOpenBuild).toHaveBeenCalledWith('bld_mine');
    cleanup();
    tree = {
      ...structuredClone(baseTree), mine: false, shared: true, allowVersions: true,
      canCopy: true, myCopyBuildId: null, myCopyDeleted: true, empty: false,
      root: { ...baseTree.root, mine: false, owner: 'TEST-maker-two', shared: true, allowVersions: true },
    };
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    expect(await screen.findByTestId('family-copy')).toHaveTextContent(/earlier copy was deleted — make a fresh version/);
  });

  it('partial credit is shown who/why and navigation waits for the person', async () => {
    const onOpenBuild = vi.fn();
    sharedList = [{ buildId: 'bld_shared', name: 'TEST shared shelf', owner: 'TEST-maker-two', allowVersions: true, checks, myCopyBuildId: null }];
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'family-tree') return { data: { ok: true, result: tree } };
      if (action === 'family-shared-list') return { data: { ok: true, result: { shared: sharedList, total: 1, truncated: false, nextOffset: null } } };
      if (action === 'family-copy') return { data: { ok: true, result: {
        buildId: 'bld_my_version', name: 'My version', alreadyCopied: false,
        message: 'Your own version is saved in your work. The original was not changed. Credit recorded for 1 of 2; 1 could not be recorded — the credit list says who and why. Credit only — nothing is paid.',
        credits: [
          { generation: 1, ok: true, name: 'TEST shared shelf', owner: 'TEST-maker-two', basis: 'allow_versions', reason: 'allowed versions, so credit was recorded' },
          { generation: 2, ok: false, label: 'a private design', reason: 'a private design whose owner has not allowed citation, so no credit record was made' },
        ],
        creditSummary: { total: 2, recorded: 1, failed: 1, complete: false },
      } } };
      return { data: { ok: false, message: 'unknown' } };
    });
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={onOpenBuild} />);
    fireEvent.click(await screen.findByTestId('family-copy-shared'));
    const list = await screen.findByTestId('family-credit-result');
    expect(list).toHaveTextContent(/TEST shared shelf by TEST-maker-two.*credit was recorded/);
    expect(list).toHaveTextContent(/a private design \(generation 2\).*has not allowed citation/);
    expect(onOpenBuild).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('family-open-after-credit'));
    expect(onOpenBuild).toHaveBeenCalledWith('bld_my_version');
  });

  it('private siblings and deleted descendant render distinctly with server keys', async () => {
    tree = {
      ...structuredClone(baseTree), empty: false,
      descendants: [
        { private: true, label: 'a private design', relation: 'version', depth: 1, key: 'private-1' },
        { private: true, label: 'a private design', relation: 'version', depth: 1, key: 'private-2' },
        { private: false, deleted: true, label: 'a version that is no longer there', relation: 'version', depth: 1, key: 'deleted-3' },
      ],
    };
    render(<FamilyTreePanel buildId="bld_test" />);
    expect(await screen.findAllByTestId('family-private-node')).toHaveLength(2);
    expect(screen.getByTestId('family-deleted-node')).toHaveTextContent(/no longer there/);
    expect(screen.getByTestId('family-deleted-node')).not.toHaveTextContent(/^a private design/);
  });

  it('shared tree has credit/private/truncation/came-from parity; truncation wording distinguishes caps', async () => {
    const sharedTree: FamilyTree = {
      ...structuredClone(baseTree), mine: false, shared: true, allowVersions: true, canCopy: true, empty: false,
      root: { ...baseTree.root, buildId: 'bld_shared', name: 'TEST shared shelf', owner: 'TEST-maker-two', mine: false, shared: true, allowVersions: true },
      cameFrom: { sourceKind: 'manual_copy', overnightRunId: null, changes: ['board height: 3/4 in → 1 in'], changesTotal: 1, parentPrivate: false },
      ancestors: [{ private: true, label: 'a private design', relation: 'parent', depth: 1, key: 'private-ancestor-1' }],
      ancestorsTruncated: true, ancestorsOmitted: 5,
      creditLine: [], privateAncestors: 1, deletedAncestors: 0,
      omittedDescendants: 145, omittedByDepth: 4, omittedByNodeCap: 141,
    };
    sharedList = [{ buildId: 'bld_shared', name: 'TEST shared shelf', owner: 'TEST-maker-two', allowVersions: true, checks, myCopyBuildId: null }];
    lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
      if (action === 'family-tree') return { data: { ok: true, result: input.buildId === 'bld_shared' ? sharedTree : tree } };
      if (action === 'family-shared-list') return { data: { ok: true, result: { shared: sharedList, total: 1, truncated: false, nextOffset: null } } };
      return { data: { ok: false, message: 'unknown' } };
    });
    render(<FamilyTreePanel buildId="bld_test" />);
    fireEvent.click(await screen.findByTestId('family-view-shared-tree'));
    const view = await screen.findByTestId('family-shared-tree');
    expect(view).toHaveTextContent(/1 private design in the line/);
    expect(view).toHaveTextContent(/What changed from the design it came from/);
    expect(view).toHaveTextContent(/board height/);
    expect(view).toHaveTextContent(/5 earlier designs in the line are not shown/);
    expect(view).toHaveTextContent(/4 more versions deeper than 6 generations are not shown/);
    expect(view).toHaveTextContent(/141 more versions are not shown \(the tree shows up to 120 versions\)/);
  });

  it('30 changes show 20 with true-total expand marker', async () => {
    const changes = Array.from({ length: 30 }, (_, i) => `part${i} height: 1 in → 2 in`);
    tree = {
      ...structuredClone(baseTree), empty: false,
      cameFrom: { sourceKind: 'manual_copy', overnightRunId: null, changes, changesTotal: 30, parentPrivate: false },
      ancestors: [{
        private: false, buildId: 'bld_parent', name: 'TEST parent', owner: 'TEST-maker-two', mine: false,
        shared: true, allowVersions: true, relation: 'parent', depth: 1, checks,
      }],
    };
    render(<FamilyTreePanel buildId="bld_test" />);
    const expand = await screen.findByTestId('family-changes-expand');
    expect(expand).toHaveTextContent('+10 more changes — showing 20 of 30');
    expect(screen.queryByText('part29 height: 1 in → 2 in')).not.toBeInTheDocument();
    fireEvent.click(expand);
    expect(await screen.findByText('part29 height: 1 in → 2 in')).toBeInTheDocument();
  });
});

describe('FamilyTreePanel pass 3', () => {
  it('shared view: view-only design renders parts/material/loads/limits read-only, no copy press', async () => {
    sharedList = [
      { buildId: 'bld_viewonly', name: 'TEST view shelf', owner: 'TEST-maker-three', allowVersions: false, checks, myCopyBuildId: null },
    ];
    render(<FamilyTreePanel buildId="bld_test" onOpenBuild={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('family-view-shared-design'));
    const view = await screen.findByTestId('family-shared-view');
    expect(calls('family-shared-view')).toHaveLength(1);
    expect(calls('family-shared-view')[0][2]).toMatchObject({ buildId: 'bld_viewonly' });
    expect(view).toHaveTextContent(/read-only/);
    expect(view).toHaveTextContent(/viewing only/);
    expect(view).toHaveTextContent(/part-2/);
    expect(view).toHaveTextContent(/height 3\/4 in/);
    expect(view).toHaveTextContent(/density 350 kg\/m3/);
    expect(view).toHaveTextContent(/-24\.3 lbf\/ft/);
    expect(view).toHaveTextContent(/50 lbf on part-2/);
    expect(view).toHaveTextContent(/at most 20/);
    expect(view).toHaveTextContent(/environment outdoor-urban/);
    expect(view).toHaveTextContent(/fatigueCategory C/);
    expect(view).toHaveTextContent(/brief, answers and report text are not included/);
    expect(screen.queryByTestId('family-copy-shared')).not.toBeInTheDocument();
    expect(screen.getByText(/no global shared-designs surface yet/)).toBeInTheDocument();
  });
});
