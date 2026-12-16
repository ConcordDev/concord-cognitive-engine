'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import { motion } from 'framer-motion';
import { GitFork, GitBranch, GitMerge, Layers, Loader2, ArrowLeftRight, RefreshCw, Network, Eye, FlaskConical, Trash2 } from 'lucide-react';
import { ConnectiveTissueBar } from '@/components/lens/ConnectiveTissueBar';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { ErrorState } from '@/components/common/EmptyState';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { ForkNetworkExplorer } from '@/components/fork/ForkNetworkExplorer';
import { RepoWatchlist } from '@/components/fork/RepoWatchlist';
import { ForkInsights } from '@/components/fork/ForkInsights';
import { ForkAnalysisLab } from '@/components/fork/ForkAnalysisLab';

interface ForkData {
  parentId: string | null;
  entityId: string;
  entityName: string;
  workspace: string;
  status: 'active' | 'merged' | 'abandoned';
  depth: number;
  children: number;
  lastActivity: string;
}

const FORKS_FALLBACK: {
  title: string;
  data: Record<string, unknown>;
}[] = [];

type ForkView = 'lineage' | 'lab' | 'insights' | 'network' | 'watchlist';
type ForkStatusFilter = 'all' | 'active' | 'merged' | 'abandoned';

const FORK_TABS: { id: ForkView; label: string; icon: typeof GitFork; keys: string; hint: string }[] = [
  { id: 'lineage', label: 'Lineage', icon: GitFork, keys: 'g', hint: 'Fork tree, merge status and details' },
  { id: 'lab', label: 'Lab', icon: FlaskConical, keys: 'a', hint: 'Fork analysis lab' },
  { id: 'insights', label: 'Insights', icon: Eye, keys: 'i', hint: 'Fork insights' },
  { id: 'network', label: 'Network', icon: Network, keys: 'n', hint: 'Fork network explorer' },
  { id: 'watchlist', label: 'Watchlist', icon: Layers, keys: 'w', hint: 'Repository watchlist' },
];

export default function ForkLensPage() {
  useLensNav('fork');
  const { latestData: realtimeData, alerts: realtimeAlerts, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('fork');
  const [selectedFork, setSelectedFork] = useState<string | null>(null);
  // Tab state lives in the URL (?tab=lab) so a reload, a shared link, or
  // a back/forward hop lands on the same view instead of resetting to
  // Lineage (FIX-fork-003). Read once at first render; written back with
  // history.replaceState — the AssemblyViewer's pattern — so other
  // params survive and no navigation or remount is triggered.
  const [activeView, setActiveView] = useState<ForkView>(() => {
    if (typeof window === 'undefined') return 'lineage';
    const t = new URLSearchParams(window.location.search).get('tab');
    return FORK_TABS.some((tab) => tab.id === t) ? (t as ForkView) : 'lineage';
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (activeView === 'lineage') url.searchParams.delete('tab');
    else url.searchParams.set('tab', activeView);
    window.history.replaceState(window.history.state, '', url.toString());
  }, [activeView]);
  const [layout, setLayout] = useState<'tree' | 'list'>('tree');
  const [forkSearch, setForkSearch] = useState('');
  const [forkStatusFilter, setForkStatusFilter] = useState<ForkStatusFilter>('all');
  const forkSearchInputRef = useRef<HTMLInputElement>(null);

  // One view union; tree/list is a layout toggle inside Lineage.
  useLensCommand(
    [
      { id: 'tab-lineage', keys: 'g', description: 'Lineage', category: 'navigation', action: () => setActiveView('lineage') },
      { id: 'tab-lab', keys: 'a', description: 'Analysis lab', category: 'navigation', action: () => setActiveView('lab') },
      { id: 'tab-insights', keys: 'i', description: 'Fork insights', category: 'navigation', action: () => setActiveView('insights') },
      { id: 'tab-network', keys: 'n', description: 'Network explorer', category: 'navigation', action: () => setActiveView('network') },
      { id: 'tab-watchlist', keys: 'w', description: 'Repo watchlist', category: 'navigation', action: () => setActiveView('watchlist') },
      { id: 'fork-tree',    keys: 't', description: 'Tree layout', category: 'view', action: () => { setActiveView('lineage'); setLayout('tree'); } },
      { id: 'fork-list',    keys: 'l', description: 'List layout', category: 'view', action: () => { setActiveView('lineage'); setLayout('list'); } },
      { id: 'fork-clear',   keys: 'esc', description: 'Clear selection', category: 'navigation', action: () => setSelectedFork(null) },
      { id: 'focus-search', keys: '/', description: 'Search forks', category: 'navigation', action: () => forkSearchInputRef.current?.focus() },
      { id: 'filter-all',     keys: '0', description: 'All statuses', category: 'view', action: () => setForkStatusFilter('all') },
      { id: 'filter-active',  keys: '1', description: 'Active',       category: 'view', action: () => setForkStatusFilter('active') },
      { id: 'filter-merged',  keys: '2', description: 'Merged',       category: 'view', action: () => setForkStatusFilter('merged') },
      { id: 'filter-abandoned', keys: '3', description: 'Abandoned',  category: 'view', action: () => setForkStatusFilter('abandoned') },
    ],
    { lensId: 'fork' }
  );

  const { items: forkItems, isLoading, isError: isError, error: error, refetch: refetch, create, update, remove } = useLensData<ForkData>('fork', 'fork', {
    seed: FORKS_FALLBACK,
  });

  const forks = useMemo(() => forkItems.map((item) => ({
    id: item.title || item.id,
    _artifactId: item.id,
    parentId: item.data.parentId,
    entityId: item.data.entityId,
    entityName: item.data.entityName,
    workspace: item.data.workspace,
    status: item.data.status,
    depth: item.data.depth,
    children: item.data.children,
    createdAt: item.createdAt,
    lastActivity: item.data.lastActivity,
  })), [forkItems]);

  const statusColors = {
    active: 'text-neon-green bg-neon-green/20',
    merged: 'text-neon-blue bg-neon-blue/20',
    abandoned: 'text-gray-400 bg-gray-500/20',
  };

  const handleMerge = useCallback(async () => {
    if (!selectedFork) return;
    const forkItem = forkItems.find((f) => (f.title || f.id) === selectedFork);
    if (!forkItem) return;
    await update(forkItem.id, { data: { ...forkItem.data, status: 'merged' as const } });
  }, [selectedFork, forkItems, update]);

  // FIX-fork-009 (delete element): the lens offered no unfork/delete
  // at all — a fork record, once listed, could never be removed from
  // the surface. Delete sits beside Merge/Fork in the details panel
  // with the fleet's arm/confirm idiom: the first click arms, the
  // second removes the record and clears the selection.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => { setConfirmingDelete(false); }, [selectedFork]);
  const handleDelete = useCallback(async () => {
    if (!selectedFork) return;
    const forkItem = forkItems.find((f) => (f.title || f.id) === selectedFork);
    if (!forkItem) return;
    if (!confirmingDelete) { setConfirmingDelete(true); return; }
    await remove(forkItem.id);
    setConfirmingDelete(false);
    setSelectedFork(null);
  }, [selectedFork, forkItems, remove, confirmingDelete]);

  const [forkNote, setForkNote] = useState<string | null>(null);

  const handleFork = useCallback(async () => {
    if (!selectedFork) {
      setForkNote(forks.length === 0
        ? 'There is no fork in Lineage yet.'
        : 'Pick a fork in Lineage, then branch it.');
      setActiveView('lineage');
      return;
    }
    setForkNote(null);
    const parent = forks.find((f) => f.id === selectedFork);
    if (!parent) return;
    await create({
      title: `f-${Date.now().toString(36)}`,
      data: {
        parentId: parent.id,
        entityId: parent.entityId,
        entityName: parent.entityName,
        workspace: `${parent.workspace}-fork-${Date.now().toString(36).slice(-4)}`,
        status: 'active',
        depth: parent.depth + 1,
        children: 0,
        lastActivity: new Date().toISOString(),
      },
    });
  }, [selectedFork, forks, create]);

  const renderTreeNode = (fork: typeof forks[0], level: number = 0) => {
    const children = forks.filter((f) =>
      f.parentId === fork.id && (!visibleForkIds || visibleForkIds.has(f.id))
    );
    const isSelected = selectedFork === fork.id;

    return (
      <div key={fork.id} style={{ marginLeft: `${level * 24}px` }}>
        <button
          onClick={() => setSelectedFork(isSelected ? null : fork.id)}
          className={`w-full flex items-center gap-3 p-3 rounded-lg mb-2 transition-colors ${
            isSelected
              ? 'bg-neon-cyan/20 border border-neon-cyan'
              : 'bg-lattice-deep hover:bg-lattice-surface'
          }`}
        >
          {level > 0 && <GitBranch className="w-4 h-4 text-gray-400" />}
          {level === 0 && <GitFork className="w-4 h-4 text-neon-purple-bright" />}
          <div className="flex-1 text-left">
            <p className="font-medium">{fork.workspace}</p>
            <p className="text-xs text-gray-400">{fork.entityName}</p>
          </div>
          <span className={`text-xs px-2 py-0.5 rounded ${statusColors[fork.status]}`}>
            {fork.status}
          </span>
          {fork.children > 0 && (
            <span className="text-xs text-gray-400">+{fork.children}</span>
          )}
        </button>
        {children.map((child) => renderTreeNode(child, level + 1))}
      </div>
    );
  };

  // Filter forks by search + status.  In tree view we keep ancestors of
  // any matched fork visible so the tree structure stays coherent —
  // otherwise filtering can hide a parent and orphan its children
  // visually.  In list view we just show the matched leaves.
  const visibleForkIds = (() => {
    const q = forkSearch.trim().toLowerCase();
    if (!q && forkStatusFilter === 'all') return null; // no filter
    const direct = new Set<string>();
    for (const f of forks) {
      const matchSearch = !q || (f.workspace || '').toLowerCase().includes(q) || (f.entityName || '').toLowerCase().includes(q);
      const matchStatus = forkStatusFilter === 'all' || f.status === forkStatusFilter;
      if (matchSearch && matchStatus) direct.add(f.id);
    }
    if (layout === 'list') return direct;
    // For tree, expand to include ancestors so the tree renders coherently.
    const out = new Set(direct);
    const byId = new Map(forks.map((f) => [f.id, f]));
    for (const id of direct) {
      let cur = byId.get(id);
      while (cur?.parentId) {
        out.add(cur.parentId);
        cur = byId.get(cur.parentId) ?? undefined;
        if (!cur) break;
      }
    }
    return out;
  })();

  const rootForks = forks.filter((f) =>
    f.parentId === null && (!visibleForkIds || visibleForkIds.has(f.id))
  );
  const visibleListForks = visibleForkIds ? forks.filter((f) => visibleForkIds.has(f.id)) : forks;
  const selectedForkData = forks.find((f) => f.id === selectedFork);

  if (isLoading) {
    return (
      <div className="p-6 flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-neon-purple" />
        <span className="ml-3 text-gray-400">Loading fork tree...</span>
      </div>
    );
  }


  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message} onRetry={refetch} />
      </div>
    );
  }

  return (
    <LensShell lensId="fork" asMain={false}>

      <DepthBadge lensId="fork" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="fork"
        crumb="Fork"
        subtitle="Visualize entity forks and workspace lineages."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="fork" data={realtimeData || {}} compact />
            {realtimeAlerts.length > 0 && (
              <span className="rounded-full bg-yellow-500/10 px-2 py-0.5 text-xs text-yellow-400">
                {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
              </span>
            )}
          </div>
        }
        tabs={FORK_TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon, keys: t.keys, hint: t.hint }))}
        activeTab={activeView}
        onTab={(id) => setActiveView(id as ForkView)}
        tabsLabel="Fork views"
        cta={{
          label: selectedForkData ? 'Fork selected' : 'Select a fork to branch',
          icon: GitFork,
          onClick: () => { void handleFork(); },
          title: selectedForkData ? 'Create a child fork of the selected fork' : 'Pick a fork in Lineage first',
        }}
      >
      {forkNote && (
        <p role="status" className="mb-3 text-sm text-amber-200">{forkNote}</p>
      )}
      <div data-lens-theme="fork" className="space-y-5">
      {activeView === 'lineage' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={forkSearchInputRef}
            id="fork-search"
            name="forkSearch"
            aria-label="Search forks"
            type="text"
            value={forkSearch}
            onChange={(e) => setForkSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { setForkSearch(''); forkSearchInputRef.current?.blur(); } }}
            placeholder="Search forks…  / focuses"
            className="w-56 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-sm"
          />
          <select
            value={forkStatusFilter}
            onChange={(e) => setForkStatusFilter(e.target.value as typeof forkStatusFilter)}
            aria-label="Filter by status"
            className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-sm"
          >
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="merged">Merged</option>
            <option value="abandoned">Abandoned</option>
          </select>
          <button
            onClick={() => setLayout('tree')}
            className={`rounded-full px-3 py-1.5 text-sm ${layout === 'tree' ? 'bg-neon-purple/20 text-neon-purple-bright' : 'bg-white/[0.03] text-gray-400'}`}
          >
            Tree
          </button>
          <button
            onClick={() => setLayout('list')}
            className={`rounded-full px-3 py-1.5 text-sm ${layout === 'list' ? 'bg-neon-purple/20 text-neon-purple-bright' : 'bg-white/[0.03] text-gray-400'}`}
          >
            List
          </button>
        </div>
      )}

      {activeView === 'lab' && (
        <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <ForkAnalysisLab />
        </div>
      )}

      {activeView === 'lineage' && (<>
      {/* Stat Cards Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: GitFork, color: 'text-neon-purple', value: forks.length, label: 'Total Forks' },
          { icon: GitBranch, color: 'text-neon-green', value: forks.filter((f) => f.status === 'active').length, label: 'Active' },
          { icon: GitMerge, color: 'text-neon-blue', value: forks.filter((f) => f.status === 'merged').length, label: 'Merged' },
          { icon: Layers, color: 'text-neon-cyan', value: forks.length > 0 ? Math.max(...forks.map((f) => f.depth)) + 1 : 0, label: 'Max Depth' },
        ].map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.08 }}
            className="lens-card"
          >
            <stat.icon className={`w-5 h-5 ${stat.color} mb-2`} />
            <p className="text-2xl font-bold">{stat.value}</p>
            <p className="text-sm text-gray-400">{stat.label}</p>
          </motion.div>
        ))}
      </div>

      {/* Fork Lineage depth & merge status */}
      {forks.length > 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35 }}
          className="rounded-2xl border border-white/10 bg-[#111] p-4"
        >
          <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-neon-cyan" />
            Lineage depth & merge status
          </h3>
          <div className="space-y-2">
            {forks.filter(f => f.parentId !== null).slice(0, 5).map((fork) => {
              const divergence = Math.min(100, fork.depth * 25 + fork.children * 10); // lineage weight from depth and child count, not a content diff
              const synced = fork.status === 'merged';
              return (
                <div key={fork.id} className="flex items-center gap-3">
                  <GitBranch className="w-3 h-3 text-gray-400 flex-shrink-0" />
                  <span className="text-xs text-gray-400 w-36 truncate font-mono">{fork.workspace}</span>
                  <div className="flex-1 h-2 bg-lattice-deep rounded-full overflow-hidden">
                    <motion.div
                      className={`h-full rounded-full ${divergence > 70 ? 'bg-red-400' : divergence > 40 ? 'bg-amber-400' : 'bg-neon-green'}`}
                      initial={{ width: 0 }}
                      animate={{ width: `${divergence}%` }}
                      transition={{ duration: 0.6, delay: 0.4 }}
                    />
                  </div>
                  <span className="text-xs font-mono w-10 text-right text-gray-300">{divergence}%</span>
                  <span className={`text-xs px-1.5 py-0.5 rounded-full flex items-center gap-1 ${synced ? 'bg-neon-green/20 text-neon-green' : 'bg-amber-400/20 text-amber-400'}`}>
                    <RefreshCw className="w-2.5 h-2.5" />
                    {synced ? 'Merged' : 'Unmerged'}
                  </span>
                </div>
              );
            })}
          </div>
        </motion.div>
      ) : (
        <div className="text-center py-6 text-gray-400 text-sm border border-dashed border-white/10 rounded-lg">
          <p>No forks created yet. Fork a DTU to see version branches here.</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Fork Tree / List */}
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#111] p-4">
          <h2 className="font-semibold mb-4 flex items-center gap-2">
            <GitFork className="w-4 h-4 text-neon-purple" />
            Fork {layout === 'tree' ? 'Tree' : 'List'}
            {(forkSearch || forkStatusFilter !== 'all') && (
              <span className="text-xs text-gray-400 font-normal ml-2">
                ({visibleListForks.length} of {forks.length})
              </span>
            )}
          </h2>
          {forks.length === 0 ? (
            <p className="text-sm text-gray-400 py-4 text-center">No forks yet.</p>
          ) : layout === 'tree' ? (
            rootForks.length === 0 ? (
              <p className="text-sm text-gray-400 py-4 text-center">No forks match the current filters.</p>
            ) : (
              <div className="space-y-1">
                {rootForks.map((fork) => renderTreeNode(fork))}
              </div>
            )
          ) : visibleListForks.length === 0 ? (
            <p className="text-sm text-gray-400 py-4 text-center">No forks match the current filters.</p>
          ) : (
            <div className="space-y-1">
              {visibleListForks.map((fork) => {
                const isSelected = selectedFork === fork.id;
                return (
                  <button
                    key={fork.id}
                    onClick={() => setSelectedFork(isSelected ? null : fork.id)}
                    className={`w-full flex items-center gap-3 p-3 rounded-lg transition-colors ${
                      isSelected
                        ? 'bg-neon-cyan/20 border border-neon-cyan'
                        : 'bg-lattice-deep hover:bg-lattice-surface'
                    }`}
                  >
                    <GitBranch className={`w-4 h-4 ${fork.parentId ? 'text-gray-400' : 'text-neon-purple'}`} />
                    <div className="flex-1 text-left">
                      <p className="font-medium">{fork.workspace}</p>
                      <p className="text-xs text-gray-400">{fork.entityName}{fork.depth > 0 ? ` · depth ${fork.depth}` : ''}</p>
                    </div>
                    <span className={`text-xs px-2 py-0.5 rounded ${statusColors[fork.status]}`}>
                      {fork.status}
                    </span>
                    {fork.children > 0 && (
                      <span className="text-xs text-gray-400">+{fork.children}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Fork Details */}
        <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <h2 className="font-semibold mb-4 flex items-center gap-2">
            <Layers className="w-4 h-4 text-neon-cyan" />
            Fork Details
          </h2>
          {selectedForkData ? (
            <div className="space-y-4">
              <div className="lens-card">
                <p className="text-xs text-gray-400">Workspace</p>
                <p className="font-mono">{selectedForkData.workspace}</p>
              </div>
              <div className="lens-card">
                <p className="text-xs text-gray-400">Entity</p>
                <p>{selectedForkData.entityName}</p>
                <p className="text-xs text-gray-400 font-mono">{selectedForkData.entityId}</p>
              </div>
              <div className="lens-card">
                <p className="text-xs text-gray-400">Status</p>
                <span className={`text-sm px-2 py-0.5 rounded ${statusColors[selectedForkData.status]}`}>
                  {selectedForkData.status}
                </span>
              </div>
              <div className="lens-card">
                <p className="text-xs text-gray-400">Depth</p>
                <p className="text-xl font-bold text-neon-purple">{selectedForkData.depth}</p>
              </div>
              <div className="lens-card">
                <p className="text-xs text-gray-400">Created</p>
                <p>{new Date(selectedForkData.createdAt).toLocaleDateString()}</p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleMerge}
                  disabled={selectedForkData.status === 'merged'}
                  className="btn-neon flex-1 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <GitMerge className="w-3 h-3 mr-1 inline" />
                  Merge
                </button>
                <button onClick={handleFork} className="btn-neon purple flex-1 text-sm">
                  <GitFork className="w-3 h-3 mr-1 inline" />
                  Fork
                </button>
                <button
                  onClick={handleDelete}
                  aria-label={confirmingDelete ? 'Confirm delete fork' : 'Delete fork'}
                  className="btn-neon flex-1 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                >
                  <Trash2 className="w-3 h-3 mr-1 inline" />
                  {confirmingDelete ? 'Confirm delete' : 'Delete'}
                </button>
              </div>
            </div>
          ) : (
            <div className="text-center py-8 text-gray-400">
              <GitFork className="w-12 h-12 mx-auto mb-2 opacity-50" />
              <p>Select a fork to view details</p>
            </div>
          )}
        </div>
      </div>
      </>)}

      {activeView === 'insights' && (
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <ForkInsights />
        </section>
      )}
      {activeView === 'network' && (
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <ForkNetworkExplorer />
        </section>
      )}
      {activeView === 'watchlist' && (
        <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
          <RepoWatchlist />
        </section>
      )}

      {realtimeData && (
        <RealtimeDataPanel
          domain="fork"
          data={realtimeData}
          isLive={isLive}
          lastUpdated={lastUpdated}
          insights={realtimeInsights}
          compact
        />
      )}

      <ConnectiveTissueBar lensId="fork" />
      </div>
      </NorthStarFrame>
    </LensShell>
  );
}
