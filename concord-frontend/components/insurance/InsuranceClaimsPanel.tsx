'use client';

/**
 * InsuranceClaimsPanel — file claims, advance their status and record
 * payouts.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { ClientAutocomplete } from './ClientAutocomplete';
import type { ClientRecord } from './ClientAutocomplete';

interface Claim {
  id: string; carrier: string; description: string; kind: string;
  status: string; claimAmount: number; payoutAmount?: number;
  submittedDate: string; daysSinceSubmit?: number; clientId?: string | null;
  policyId?: string; policyNumber?: string | null; claimantName?: string | null;
  fnolId?: string | null;
}
interface PolicyLite { id: string; carrier: string; policyNumber: string; kind: string }

const STATUS_FLOW: Record<string, string> = {
  submitted: 'under_review', under_review: 'approved', approved: 'paid',
};
const STATUS_COLOR: Record<string, string> = {
  submitted: 'text-sky-400', under_review: 'text-amber-400', approved: 'text-blue-400',
  denied: 'text-rose-400', paid: 'text-emerald-400', closed: 'text-zinc-400',
};

interface InsuranceClaimsPanelProps {
  onChange: () => void;
  clients?: ClientRecord[];
  onClientCreated?: (client: ClientRecord) => void;
}

export function InsuranceClaimsPanel({ onChange, clients = [], onClientCreated }: InsuranceClaimsPanelProps) {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ carrier: '', description: '', kind: 'collision', claimAmount: '', policyId: '' });
  const [clientText, setClientText] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);
  const [policies, setPolicies] = useState<PolicyLite[]>([]);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // FIX-insurance-005: Escape closes the open dialog. Focus stays on the
  // trigger after a click, so a handler on the dialog alone never sees the
  // key — listen on the document while a dialog is open.
  useEffect(() => {
    if (!showAdd && confirmId == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setShowAdd(false); setConfirmId(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAdd, confirmId]);

  useEffect(() => {
    void (async () => {
      const r = await lensRun('insurance', 'policy-list', {});
      if (r.data?.ok !== false) setPolicies((r.data?.result?.policies as PolicyLite[]) || []);
    })();
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const r = await lensRun('insurance', 'claim-list', {});
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load claims.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setClaims(r.data?.result?.claims || []);
    setLoading(false);
    onChange();
  }, [onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  const fileClaim = async () => {
    if (!form.carrier.trim() || !form.description.trim()) { setError('Carrier and description are required.'); return; }
    const r = await lensRun('insurance', 'claim-file', {
      carrier: form.carrier.trim(), description: form.description.trim(),
      kind: form.kind, claimAmount: Number(form.claimAmount) || 0,
      clientId: clientId || undefined,
      policyId: form.policyId || undefined,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ carrier: '', description: '', kind: 'collision', claimAmount: '', policyId: '' });
    setClientText(''); setClientId(null);
    setShowAdd(false); setError(null);
    await refresh();
  };
  const selectClient = (client: ClientRecord | null, text: string) => {
    setClientId(client ? client.id : null);
    setClientText(text);
  };
  const advance = async (c: Claim) => {
    const next = STATUS_FLOW[c.status];
    if (!next) return;
    // FIX-insurance-001: never pass payoutAmount here — the server computes
    // the payout as claimAmount minus the linked policy's deductible when a
    // claim is marked paid with no payout given. Passing the full claim
    // amount used to override that computation and pay the deductible too.
    await lensRun('insurance', 'claim-update', { id: c.id, status: next });
    await refresh();
  };
  const deny = async (c: Claim) => { await lensRun('insurance', 'claim-update', { id: c.id, status: 'denied' }); await refresh(); };
  const del = async (id: string) => { await lensRun('insurance', 'claim-delete', { id }); setConfirmId(null); await refresh(); };
  const pickPolicy = (policyId: string) => {
    const p = policies.find((x) => x.id === policyId);
    setForm((f) => ({ ...f, policyId, carrier: p ? p.carrier : f.carrier }));
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-zinc-400"><span className="text-zinc-100 font-semibold">{claims.length}</span> claims</span>
        <button type="button" onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg">
          <Plus className="w-3.5 h-3.5" /> File claim
        </button>
      </div>

      {error && <div className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {showAdd && (
        <div className="grid grid-cols-2 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
          <input placeholder="Carrier" value={form.carrier} onChange={(e) => setForm({ ...form, carrier: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100">
            {['collision', 'comprehensive', 'property', 'health', 'life', 'liability', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <select aria-label="Policy (optional)" value={form.policyId} onChange={(e) => pickPolicy(e.target.value)}
            className="col-span-2 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100">
            <option value="">No linked policy</option>
            {policies.map((p) => <option key={p.id} value={p.id}>{p.carrier} · {p.policyNumber} · {p.kind}</option>)}
          </select>
          {/* FIX-insurance-006: the claim Description accepts 301 characters
              with no bound — cap it at 300, the platform's short-text limit
              (the server already refuses over 5,000 as a backstop). */}
          <input placeholder="Description" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="col-span-2 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <ClientAutocomplete clients={clients} value={clientText} clientId={clientId} onSelect={selectClient} onCreated={onClientCreated} placeholder="Claimant (optional)" />
          <input placeholder="Claim amount ($)" inputMode="decimal" value={form.claimAmount} onChange={(e) => setForm({ ...form, claimAmount: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <button type="button" onClick={fileClaim}
            className="col-span-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg px-2 py-1.5">Submit claim</button>
        </div>
      )}

      {loadError ? (
        <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>
      ) : claims.length === 0 ? (
        <div className="text-center text-zinc-400 text-sm italic py-10 border border-zinc-800 rounded-xl">
          No claims filed.
        </div>
      ) : (
        <ul className="space-y-2">
          {claims.map((c) => (
            <li key={c.id} className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-zinc-100">{c.description}</p>
                  <p className="text-[11px] text-zinc-400 capitalize">
                    {c.carrier} · {c.kind} · ${c.claimAmount}
                    {c.payoutAmount != null ? ` · paid $${c.payoutAmount}` : ''}
                    {c.daysSinceSubmit != null ? ` · ${c.daysSinceSubmit}d ago` : ''}
                  </p>
                  {(c.policyNumber || c.claimantName) && (
                    <p className="text-[11px] text-zinc-500">
                      {c.policyNumber ? `Policy ${c.policyNumber}` : ''}
                      {c.policyNumber && c.claimantName ? ' · ' : ''}
                      {c.claimantName ? `Claimant ${c.claimantName}` : ''}
                    </p>
                  )}
                </div>
                <span className={cn('text-[10px] uppercase', STATUS_COLOR[c.status] || 'text-zinc-400')}>
                  {c.status.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="flex items-center gap-1 mt-2">
                {STATUS_FLOW[c.status] && (
                  <button type="button" onClick={() => advance(c)}
                    className="text-[11px] px-2 py-0.5 bg-blue-700/30 text-blue-300 rounded-lg capitalize">
                    → {STATUS_FLOW[c.status].replace(/_/g, ' ')}
                  </button>
                )}
                {['submitted', 'under_review'].includes(c.status) && (
                  <button type="button" onClick={() => deny(c)}
                    className="text-[11px] px-2 py-0.5 bg-zinc-800 text-zinc-400 rounded-lg">Deny</button>
                )}
                {confirmId === c.id ? (
                  <span className="ml-auto inline-flex items-center gap-1">
                    <button type="button" onClick={() => void del(c.id)}
                      className="text-[11px] px-2 py-0.5 bg-rose-600/80 text-white rounded-lg">
                      {/* FIX-insurance-004: the cascade is explicit — deleting
                          a claim filed from an FNOL also deletes that FNOL. */}
                      {c.fnolId ? 'Delete claim + FNOL?' : 'Delete claim?'}
                    </button>
                    <button type="button" onClick={() => setConfirmId(null)}
                      className="text-[11px] px-2 py-0.5 bg-zinc-800 text-zinc-300 rounded-lg">Keep</button>
                  </span>
                ) : (
                  <button aria-label="Delete" type="button" onClick={() => setConfirmId(c.id)} className="ml-auto text-zinc-600 hover:text-rose-400">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
