'use client';

import { useState } from 'react';
import { Database, Search, Loader2, Copy } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { InlineNotice, type Notice } from './InlineNotice';

interface Match { code: string; description: string }

export function CodeLookup() {
  const [notice, setNotice] = useState<Notice>(null);
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState<string>('');
  // FIX-healthcare-012: the lookup was ICD-10 only — no procedure-code
  // search existed. The system toggle switches the macro: icd10-search
  // (diagnoses) or cpt-search (the NLM HCPCS table claims codes live
  // in; Level I CPT descriptions are AMA-licensed and not in the free
  // table, which the note under the header states).
  const [system, setSystem] = useState<'icd' | 'cpt'>('icd');

  async function search() {
    if (q.length < 2) return;
    setLoading(true);
    try {
      const r = await lensRun({ domain: 'healthcare', action: system === 'icd' ? 'icd10-search' : 'cpt-search', input: { q } });
      if (r.data?.ok === false) { setNotice({ text: String(r.data?.error || 'That did not work.'), tone: 'error' }); return; }
      setMatches((r.data?.result?.matches || []) as Match[]);
      setSource(r.data?.result?.source || '');
    } catch (e) { console.error('[CodeLookup] failed', e); }
    finally { setLoading(false); }
  }

  async function copy(code: string) {
    try { await navigator.clipboard.writeText(code); } catch {}
  }

  return (
    <div className="bg-lattice-deep border border-cyan-500/15 rounded-lg overflow-hidden">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <header className="px-4 py-2.5 border-b border-white/10 flex items-center gap-2">
        <Database className="w-4 h-4 text-cyan-400" />
        <span className="text-sm font-semibold text-gray-200">{system === 'icd' ? 'ICD-10-CM lookup' : 'CPT/HCPCS lookup'}</span>
        <span className="text-[10px] text-gray-400">live NLM Clinical Tables</span>
        <span className="ml-auto flex gap-1" role="group" aria-label="Code system">
          <button type="button" onClick={() => { setSystem('icd'); setMatches([]); setSource(''); }} aria-pressed={system === 'icd'} className={`px-2 py-1 text-[10px] rounded ${system === 'icd' ? 'bg-cyan-500 text-black font-bold' : 'bg-white/5 text-gray-300'}`}>ICD-10-CM</button>
          <button type="button" onClick={() => { setSystem('cpt'); setMatches([]); setSource(''); }} aria-pressed={system === 'cpt'} className={`px-2 py-1 text-[10px] rounded ${system === 'cpt' ? 'bg-cyan-500 text-black font-bold' : 'bg-white/5 text-gray-300'}`}>CPT/HCPCS</button>
        </span>
      </header>
      {system === 'cpt' && <div className="px-4 py-1 text-[10px] text-gray-400 border-b border-white/10">Searches the NLM HCPCS table. Level I CPT descriptions are AMA-licensed and are not in the free table.</div>}
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="p-3 border-b border-white/10 flex items-center gap-2">
        <Search className="w-3.5 h-3.5 text-gray-400" />
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder={system === 'icd' ? "Search by code or description (e.g. 'diabetes' or 'E11.9')" : "Search by code or description (e.g. 'wheelchair' or 'K0001')"}
          className="flex-1 px-2 py-1.5 text-xs bg-lattice-deep border border-lattice-border rounded text-white"
        />
        <button type="submit" disabled={loading || q.length < 2} className="px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400 disabled:opacity-40 inline-flex items-center gap-1">
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}Search
        </button>
      </form>
      {source && <div className="px-4 py-1 text-[10px] text-gray-400 border-b border-white/10">Source: {source}</div>}
      <div className="max-h-[32rem] overflow-y-auto">
        {matches.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400">Run a search to see {system === 'icd' ? 'ICD-10' : 'CPT/HCPCS'} matches.</div>
        ) : (
          <ul className="divide-y divide-white/5">
            {matches.map(m => (
              <li key={m.code} className="px-4 py-2 hover:bg-white/[0.02] flex items-center gap-3 group">
                <span className="font-mono text-cyan-300 w-24 text-sm">{m.code}</span>
                <span className="flex-1 text-sm text-white truncate">{m.description}</span>
                <button onClick={() => copy(m.code)} className="opacity-0 group-hover:opacity-100 p-1.5 text-gray-400 hover:text-cyan-300" title="Copy code">
                  <Copy className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default CodeLookup;
