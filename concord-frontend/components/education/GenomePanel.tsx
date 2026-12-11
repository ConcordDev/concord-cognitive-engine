'use client';

/**
 * Knowledge Genome — the Learning Engine's Genome view (FIX-009).
 *
 * Restored after the Reading Room rework (12093ad79, 2026-11-26) deleted
 * EducationEnginePanels.tsx and with it the only Genome view. The server
 * data survived — GET /api/learning/genome (summary) and
 * GET /api/learning/genome/graph (visualization graph) in
 * server/routes/learning.js — so this is a frontend restore + mount, not a
 * server leg. The panel is adapted to the server's current shape:
 * the summary carries nodeCount / masteredCount (not the older totalKnown /
 * totalMastered), and the graph endpoint wraps its payload in `graph`.
 * The velocity label keeps the 3b8a22d1b fix: the server's calculateVelocity
 * returns an object (mastery gain per minute over the last hour), not a
 * weekly number — render its real per-minute shape, never '[object Object]/wk'.
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dna } from 'lucide-react';
import { api } from '@/lib/api/client';
import { GenomeGraph, type GenomeNode, type GenomeEdge } from './GenomeGraph';

export function PanelShell({ title, subtitle, icon: Icon, accent = 'neon-cyan', children }: {
  title: string; subtitle?: string; icon: React.ComponentType<{ className?: string; size?: number | string }>; accent?: string; children: React.ReactNode;
}) {
  return (
    <section className="bg-lattice-surface border border-lattice-border rounded-xl p-6">
      <div className="flex items-center gap-3 mb-4">
        <Icon className={`w-5 h-5 text-${accent}`} />
        <div>
          <h3 className="text-lg font-semibold text-white">{title}</h3>
          {subtitle && <p className="text-xs text-gray-400">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="p-3 bg-lattice-deep border border-lattice-border rounded-lg">
      <p className="text-xs text-gray-400">{label}</p>
      <p className="text-lg font-semibold text-white mt-1">{value}</p>
    </div>
  );
}

interface GenomeSummary {
  nodeCount?: number;
  masteredCount?: number;
  gapCount?: number;
  strongestDomain?: string | null;
  velocity?: number | { perMinute?: number; windowMinutes?: number; interactions?: number };
  // Older shape (kept as fallback): totalKnown / totalMastered.
  totalKnown?: number;
  totalMastered?: number;
}

// The server's calculateVelocity returns an object — mastery gain per
// minute over the last hour — not a weekly number. Render its real shape
// (FIX-009: the card printed '[object Object]/wk').
export function velocityLabel(v: GenomeSummary['velocity']): string {
  if (v == null) return '—';
  if (typeof v === 'number') return `${v}/min`;
  if ((v.interactions ?? 0) === 0 || (v.perMinute ?? 0) === 0) return '—';
  return `${(v.perMinute ?? 0).toFixed(2)}/min`;
}

interface GenomeApiResponse {
  ok?: boolean;
  summary?: GenomeSummary;
  strongest?: Array<{ id: string; title?: string; domain?: string; mastery?: number }>;
  // Older shape (kept as fallback).
  nodes?: Array<{ id: string; title?: string; domain?: string; mastery?: number; gap?: boolean; tier?: string }>;
  dtus?: Array<{ id: string; title?: string; domain?: string; mastery?: number }>;
}

interface GenomeGraphApiResponse {
  ok?: boolean;
  // Current shape: the graph endpoint wraps its payload in `graph`.
  graph?: {
    nodes?: Array<{ id: string; title?: string; domain?: string; mastery?: number; gap?: boolean; tier?: string }>;
    edges?: Array<{ source: string; target: string }>;
  };
  // Older shape (kept as fallback): nodes / edges at the top level.
  nodes?: Array<{ id: string; title?: string; domain?: string; mastery?: number; gap?: boolean; tier?: string }>;
  edges?: Array<{ source: string; target: string }>;
}

export function GenomePanel() {
  const [selectedNode, setSelectedNode] = useState<GenomeNode | null>(null);

  const genomeQuery = useQuery<GenomeApiResponse | null>({
    queryKey: ['learning', 'genome'],
    queryFn: async () => {
      try {
        const r = await api.get('/api/learning/genome');
        return r.data as GenomeApiResponse;
      } catch {
        return null;
      }
    },
  });

  const graphQuery = useQuery<GenomeGraphApiResponse | null>({
    queryKey: ['learning', 'genome', 'graph'],
    queryFn: async () => {
      try {
        const r = await api.get('/api/learning/genome/graph');
        return r.data as GenomeGraphApiResponse;
      } catch {
        return null;
      }
    },
  });

  const summary: GenomeSummary = genomeQuery.data?.summary ?? {};

  const { nodes, edges } = useMemo<{ nodes: GenomeNode[]; edges: GenomeEdge[] }>(() => {
    const graph = graphQuery.data;
    const graphNodes = graph?.graph?.nodes ?? graph?.nodes;
    const graphEdges = graph?.graph?.edges ?? graph?.edges;
    if (graphNodes && graphNodes.length > 0) {
      return {
        nodes: graphNodes.map(n => ({
          id: n.id,
          title: n.title ?? n.id,
          domain: n.domain,
          mastery: n.mastery ?? 0,
          gap: !!n.gap,
          tier: n.tier,
        })),
        edges: graphEdges ?? [],
      };
    }
    // fall back to genome nodes list if graph not available
    const raw = genomeQuery.data?.nodes ?? genomeQuery.data?.dtus ?? [];
    return {
      nodes: raw.map(n => ({
        id: n.id,
        title: n.title ?? n.id,
        domain: n.domain,
        mastery: (n as { mastery?: number }).mastery ?? 0,
        gap: !!(n as { gap?: boolean }).gap,
        tier: (n as { tier?: string }).tier,
      })),
      edges: [],
    };
  }, [genomeQuery.data, graphQuery.data]);

  const isLoading = genomeQuery.isLoading || graphQuery.isLoading;

  return (
    <PanelShell title="Knowledge Genome" subtitle="Your intellectual DNA, rendered as a living graph" icon={Dna} accent="neon-cyan">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        <StatCard label="Known" value={summary.totalKnown ?? summary.nodeCount ?? nodes.length} />
        <StatCard label="Mastered" value={summary.totalMastered ?? summary.masteredCount ?? 0} />
        <StatCard label="Gaps" value={summary.gapCount ?? nodes.filter(n => n.gap).length} />
        <StatCard label="Strongest" value={summary.strongestDomain ?? '—'} />
        <StatCard label="Velocity" value={velocityLabel(summary.velocity)} />
      </div>

      {isLoading && <p className="text-sm text-gray-400">Loading genome…</p>}

      <GenomeGraph
        nodes={nodes}
        edges={edges}
        height={440}
        selectedId={selectedNode?.id ?? null}
        onSelect={(n) => setSelectedNode(n)}
      />

      {selectedNode && (
        <div className="mt-3 p-3 bg-lattice-bg border border-neon-cyan/30 rounded-lg">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-xs text-gray-400 uppercase">Selected DTU</p>
              <p className="text-sm text-white font-medium truncate">{selectedNode.title}</p>
              <p className="text-xs text-gray-400">
                {selectedNode.domain ?? 'unknown domain'}
                {' · '}
                mastery {Math.round((selectedNode.mastery ?? 0) * 100)}%
                {selectedNode.gap && ' · GAP'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedNode(null)}
              className="text-xs text-gray-400 hover:text-white"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <p className="text-xs text-gray-400 mt-4">
        Mastery updates every time you read, cite, create, test, or teach a DTU. Gaps (red) are inferred by the feasibility manifold as pre-requisites for unreachable frontier nodes.
      </p>
    </PanelShell>
  );
}

export default GenomePanel;
