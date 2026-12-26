'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api, lensRun } from '@/lib/api/client';
import {
  Target, TrendingUp, Plus, Loader2, ChevronDown, ChevronUp,
  Clock,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface Future {
  id: string;
  question: string;
  domain: string;
  options: { id: string; label: string; stakes: number; stakers: unknown[] }[];
  status: string;
  resolution: string | null;
  totalStaked: number;
  resolveBy: string;
  createdAt: string;
}

function BountiesAndFutures({ className }: { className?: string }) {
  const [tab, setTab] = useState<'bounties' | 'futures'>('bounties');
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={cn('bg-lattice-surface border border-lattice-border rounded-xl overflow-hidden', className)}>
      {/* Header with tabs */}
      <div className="flex items-center justify-between p-4 border-b border-lattice-border">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-yellow-500/20 rounded-lg">
            {tab === 'bounties' ? (
              <Target className="w-5 h-5 text-yellow-400" />
            ) : (
              <TrendingUp className="w-5 h-5 text-yellow-400" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab('bounties')}
              className={cn(
                'px-2 py-1 text-sm rounded-lg transition-colors',
                tab === 'bounties' ? 'bg-yellow-500/20 text-yellow-400' : 'text-gray-400 hover:text-white'
              )}
            >
              Bounties
            </button>
            <button
              onClick={() => setTab('futures')}
              className={cn(
                'px-2 py-1 text-sm rounded-lg transition-colors',
                tab === 'futures' ? 'bg-yellow-500/20 text-yellow-400' : 'text-gray-400 hover:text-white'
              )}
            >
              Futures
            </button>
          </div>
        </div>
        <button
          onClick={() => setExpanded(!expanded)}
          className="p-1.5 rounded-lg hover:bg-lattice-deep text-gray-400 hover:text-white transition-colors"
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {tab === 'bounties' ? (
        <BountiesTab expanded={expanded} />
      ) : (
        <FuturesTab expanded={expanded} />
      )}
    </div>
  );
}

// The bounty board is the commission board in Bounties (server/lib/commission-board.js).
// This card shows what is open there and sends people to Bounties to post or take one;
// the older XP-bounty routes it used to call are retired.
interface Commission { id: string; title: string; kind?: string; level?: string; due?: string | null; poster?: string | null; mine?: boolean }

function BountiesTab({ expanded }: { expanded: boolean }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['bounties-board-find'],
    queryFn: async () => {
      const r = await lensRun<{ commissions?: Commission[]; total?: number }>('bounties', 'board-find', {});
      if (r.data?.ok === false) throw new Error(r.data?.error || 'board_unavailable');
      return r.data?.result || {};
    },
  });
  const open: Commission[] = data?.commissions || [];

  return (
    <div className="p-4 space-y-3">
      <Link href="/lenses/bounties" className="flex w-fit items-center gap-2 text-xs text-yellow-400 hover:text-yellow-300 transition-colors">
        <Plus className="w-3.5 h-3.5" />
        Post a commission
      </Link>

      {isLoading ? (
        <div className="flex justify-center py-4 text-gray-400"><Loader2 className="w-4 h-4 animate-spin" aria-label="Loading" /></div>
      ) : isError ? (
        <p className="text-sm text-gray-400 text-center py-4">The board could not be read. <Link href="/lenses/bounties" className="text-yellow-400 hover:text-yellow-300">Open Bounties</Link></p>
      ) : open.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-4">Nothing open on the board right now.</p>
      ) : (
        open.slice(0, expanded ? 20 : 5).map((c) => (
          <Link key={c.id} href={`/lenses/bounties?commission=${encodeURIComponent(c.id)}`} className="block p-3 bg-lattice-deep rounded-lg hover:bg-lattice-deep/70">
            <div className="flex items-center gap-2">
              {c.kind && <span className="px-1.5 py-0.5 rounded text-[10px] text-yellow-300 bg-yellow-500/10">{c.kind}</span>}
              <p className="text-sm text-white flex-1 truncate">{c.title}</p>
              {c.due && (
                <span className="flex items-center gap-0.5 text-[10px] text-gray-400">
                  <Clock className="w-2.5 h-2.5" />
                  {new Date(c.due).toLocaleDateString()}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between mt-1 text-[10px] text-gray-400">
              <span>{c.mine ? 'Yours' : c.poster ? `From ${c.poster}` : ''}{c.level ? ` · ${c.level}` : ''}</span>
              <span className="text-neon-cyan">Open</span>
            </div>
          </Link>
        ))
      )}
      {(data?.total ?? 0) > open.length && <p className="text-[11px] text-gray-400">{data?.total} open in all. <Link href="/lenses/bounties" className="text-yellow-400 hover:text-yellow-300">See the board</Link></p>}
    </div>
  );
}

function FuturesTab({ expanded }: { expanded: boolean }) {
  const [creating, setCreating] = useState(false);
  const [question, setQuestion] = useState('');
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ['futures'],
    queryFn: () => api.get('/api/futures').then(r => r.data),
  });

  const createMutation = useMutation({
    mutationFn: () => api.post('/api/futures', { question: question.trim() }),
    onSuccess: () => {
      setQuestion('');
      setCreating(false);
      queryClient.invalidateQueries({ queryKey: ['futures'] });
    },
  });

  const stakeMutation = useMutation({
    mutationFn: ({ futureId, optionId }: { futureId: string; optionId: string }) =>
      api.post(`/api/futures/${futureId}/stake`, { optionId, amount: 10 }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['futures'] }),
  });

  const futures: Future[] = data?.futures || [];

  return (
    <div className="p-4 space-y-3">
      <button
        onClick={() => setCreating(!creating)}
        className="flex items-center gap-2 text-xs text-yellow-400 hover:text-yellow-300 transition-colors"
      >
        <Plus className="w-3.5 h-3.5" />
        Create a Prediction
      </button>

      {creating && (
        <div className="flex gap-2">
          <input
            type="text"
            value={question}
            onChange={e => setQuestion(e.target.value)}
            placeholder="What will happen?"
            className="flex-1 bg-lattice-deep border border-lattice-border rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-yellow-400"
          />
          <button
            onClick={() => question.trim() && createMutation.mutate()}
            disabled={!question.trim() || createMutation.isPending}
            className="px-3 py-2 bg-yellow-500/20 text-yellow-400 rounded-lg hover:bg-yellow-500/30 text-sm disabled:opacity-50"
          >
            {createMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Create'}
          </button>
        </div>
      )}

      {futures.length === 0 ? (
        <p className="text-sm text-gray-400 text-center py-4">No predictions yet.</p>
      ) : (
        futures.slice(0, expanded ? 20 : 5).map(future => (
          <div key={future.id} className="p-3 bg-lattice-deep rounded-lg">
            <p className="text-sm text-white">{future.question}</p>
            <div className="flex items-center gap-2 mt-2">
              {future.options.map(opt => {
                const total = future.totalStaked || 1;
                const pct = Math.round((opt.stakes / total) * 100);
                return (
                  <button
                    key={opt.id}
                    onClick={() => future.status === 'open' && stakeMutation.mutate({ futureId: future.id, optionId: opt.id })}
                    disabled={future.status !== 'open'}
                    className={cn(
                      'flex-1 p-2 rounded-lg border text-center transition-colors',
                      future.resolution === opt.id
                        ? 'border-green-500/50 bg-green-500/10'
                        : 'border-lattice-border hover:border-yellow-500/30'
                    )}
                  >
                    <p className="text-xs text-white font-medium">{opt.label}</p>
                    <p className="text-[10px] text-gray-400">{opt.stakes} XP ({pct}%)</p>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between mt-1">
              <span className={cn(
                'text-[10px]',
                future.status === 'open' ? 'text-green-400' : future.status === 'resolved' ? 'text-neon-cyan' : 'text-gray-400'
              )}>
                {future.status}
              </span>
              <span className="text-[10px] text-gray-400">{future.totalStaked} XP staked</span>
            </div>
          </div>
        ))
      )}
    </div>
  );
}


import { withErrorBoundary } from '@/components/common/ErrorBoundary';
const _BountiesAndFutures = withErrorBoundary(BountiesAndFutures);
export { _BountiesAndFutures as BountiesAndFutures };
