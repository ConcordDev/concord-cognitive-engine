'use client';

/**
 * MhFactorsPanel — your own factors (things you tag a check-in with). The
 * tagged check-in form and the correlation list moved: tagging happens in
 * the one check-in on Today, and the sentences live in Patterns.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Tags } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/ui';

interface Factor { id: string; name: string; group: string; icon: string | null }

export function MhFactorsPanel({ onChange }: { onChange: () => void }) {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newFactor, setNewFactor] = useState('');
  const [newGroup, setNewGroup] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    const f = await lensRun('mental-health', 'factor-list', {});
    if (f.data?.ok === false) {
      setLoadError(f.data?.error || 'Could not load your factors.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setFactors(f.data?.result?.factors || []);
    setLoading(false);
    onChange();
  }, [onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  const addFactor = async () => {
    const name = newFactor.trim();
    if (!name) { setError('Enter a factor name.'); return; }
    const r = await lensRun('mental-health', 'factor-create', { name, group: newGroup.trim() || 'activity' });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setNewFactor(''); setNewGroup(''); setError(null);
    await refresh();
  };

  const deleteFactor = async (id: string) => {
    await lensRun('mental-health', 'factor-delete', { id });
    await refresh();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-4">
      {error && <div className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {/* Define factors */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300 mb-2">
          <Tags className="w-3.5 h-3.5 text-sky-400" /> Your factors
        </h3>
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 space-y-2">
          <div className="flex gap-1">
            <input aria-label="New factor" value={newFactor} onChange={(e) => setNewFactor(e.target.value)} placeholder="Factor (e.g. Exercise)"
              className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <input aria-label="Factor group" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="Group"
              className="w-24 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
            <button aria-label="Add" type="button" onClick={addFactor}
              className="px-3 py-1.5 text-xs bg-sky-600 hover:bg-sky-500 text-white rounded-lg"><Plus className="w-3.5 h-3.5" /></button>
          </div>
          {factors.length === 0 ? (
            <p className="text-[11px] text-zinc-400 italic">No factors yet. Add the activities you want to track against mood.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {factors.map((f) => (
                <span key={f.id} className="flex items-center gap-1 bg-zinc-800 border border-zinc-700 rounded-full pl-2.5 pr-1 py-0.5 text-[11px] text-zinc-200">
                  {f.name}<span className="text-zinc-400">·{f.group}</span>
                  <button type="button" onClick={() => deleteFactor(f.id)} className="text-zinc-400 hover:text-rose-400" aria-label="Delete factor">
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {/* FIX-mental-health-004 — factors and their tagged check-ins are owner-only by construction; the panel says so on its face. */}
          <p className="text-[11px] text-zinc-400">Your factors, and the mood check-ins tagged with them, are private — visible only to you.</p>
        </div>
      </section>
    </div>
  );
}
